import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildPack,parsePackFile} from '../src/benchmark-import';
import {benchmarkRows,benchmarkPairs,benchmarkRowsWithSamples,compareSavedRows,sameBenchmarkQuestions} from '../src/benchmarks';
import {defaultConfig,defaultSettings} from '../src/defaults';
import type {Run,Sample,TestCase} from '../src/types';
import {objectiveScore} from '../electron/scoring';
import {exportText} from '../electron/export';
import {runEngine,type Adapter} from '../electron/engine';
import {Store} from '../electron/store';

const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const alerts=parsePackFile('id,prompt,answer,category\na,examine alert A,Attack,endpoint\nb,examine alert B,Non-Attack,network\n','alerts.csv');
const draft={name:'Alert triage',scoring:'classification' as const,labels:'Attack\nNon-Attack',positiveLabel:'Attack',instruction:''};
const pack=buildPack(draft,alerts,'alerts.csv',hash,'',hash('raw'));
const [a,b]=pack.tests;
const makeSample=(item:TestCase,key:string,output:string,status:Sample['status']='completed',possibleTruncation=false):Sample=>({
 id:key+item.id,testId:item.id,modelKey:key,modelName:key,concurrency:1,wave:0,slot:0,status,output,possibleTruncation,
 runId:'r',waveId:key+item.id,warmup:false,testName:item.name,prompt:item.prompt,reasoning:'',created:'',rawStats:{},
 metrics:{generationTps:20,inputTokens:10,outputTokens:2,reasoningTokens:null,prefillTps:null,prefillMs:null,ttftMs:null,durationMs:100,firstContentMs:null,prefillMethod:'unknown',cacheNote:''},grades:[],objective:status==='completed'?objectiveScore(output,item,possibleTruncation):{score:null,checks:[]}
});
const makeRun=(samples:Sample[]):Run=>({id:'r',created:'',updated:'',status:'completed',tests:pack.tests,samples,waves:[],
 config:{...defaultConfig,modelKeys:['base','tuned'],concurrency:[1],waves:1},environment:{},logs:[],modelInfo:{}});

test('declared labels are exact, preserve case, score invalid output and reject truncation',()=>{
 assert.equal(a.category,'endpoint');
 assert.equal(a.benchmark?.rawFileHash,hash('raw'));
 assert.equal(objectiveScore('Non-Attack',a).score,0);
 assert.equal(objectiveScore('Attack',a).score,100);
 assert.equal(objectiveScore('attack',a).classification?.outcome,'invalid');
 assert.equal(objectiveScore('Abstain',a).classification?.prediction,null);
 assert.equal(objectiveScore('Attack',a,true).classification?.outcome,'truncated');
 assert.throws(()=>buildPack({...draft,labels:'Other\nNon-Attack',positiveLabel:'Other'},alerts,'alerts.csv',hash,''),/outside/);
});

test('JSON validity, field extraction and structural equality measure different things',()=>{
 const [item]=buildPack({...draft,predictionField:'alert.disposition'},alerts,'alerts.csv',hash,'').tests;
 assert.equal(objectiveScore('{"alert":{"disposition":"Attack"}}',item).score,100);
 const invalid=objectiveScore('{"alert":{"disposition":"Abstain"}}',item).classification!;
 assert.equal(invalid.outcome,'invalid');
 assert.equal(invalid.jsonValid,true);
 assert.equal(objectiveScore('{',item).classification?.jsonValid,false);
 const [json]=buildPack({name:'JSON',scoring:'json',instruction:''},[{...alerts[0],answer:'{"n":1,"a":[2]}'}],'x.json',hash,'').tests;
 assert.equal(objectiveScore(' { "a": [2], "n": 1 } ',json).score,100);
 assert.equal(objectiveScore('{"a":[2],"n":"1"}',json).score,0);
});

test('missing identities and duplicate slots remain visible even when the sample count matches',()=>{
 const first=makeSample(a,'base','Attack');
 const row=benchmarkRows(makeRun([first,{...first,id:'duplicate'}]))[0];
 assert.deepEqual([row.attempted,row.missing,row.duplicates,row.provisional],[1,1,1,true]);
});

test('engine persists classifications for successful and timed-out requests',async()=>{
 const run=makeRun([]);
 run.config.modelKeys.push('third');
 const store=new Store(':memory:');
 store.savePack(pack);
 run.tests=store.packs()[0].tests;
 store.saveRun(run);
 const adapter:Adapter={
  models:async()=>run.config.modelKeys.map(key=>({key,display_name:key,loaded_instances:[],size_bytes:0,quantization:null,max_context_length:8192,type:'llm'})),
  cli:async()=>{throw Error('Unexpected CLI call');},
  api:async()=>{throw Error('Unexpected native request');},
  infer:async(_settings,id,prompt)=>{
   const item=run.tests.find(t=>t.prompt===prompt);
   const timedOut=id==='base'&&item?.id===b.id;
   const sample=makeSample(item??a,id,timedOut?'':item?.answerKey??'ready',timedOut?'timeout':'completed');
   return {output:sample.output,reasoning:'',status:sample.status,possibleTruncation:false,metrics:sample.metrics,rawStats:{}};
  },
 };
 try{
  await runEngine(run,{...defaultSettings,provider:'openai'},new AbortController().signal,event=>{
   if(event.type==='sample')store.saveSample(event.sample);
   if(event.type==='wave')store.saveWave(event.wave);
   if(event.type==='finish'){run.status=event.status;store.saveRun(run);}
  },adapter);
  const saved=store.getRun(run.id);
  const samples=saved.samples.filter(sample=>!sample.warmup);
  assert.equal(samples.length,6);
  assert.equal(saved.status,'failed');
  assert.equal(benchmarkRows(saved)[0].provisional,false);
  assert.deepEqual(samples.find(sample=>sample.status==='timeout')?.objective.classification,
   {gold:'Non-Attack',prediction:null,outcome:'failed',jsonValid:null,version:1});
  assert.deepEqual(benchmarkRows(saved).map(row=>row.score),[50,100,100]);
  assert.deepEqual(benchmarkPairs(saved).map(pair=>pair.candidate),['tuned','third']);
  assert.match(exportText(saved,'csv'),/packAccuracy/);
 }finally{store.close();}
});

test('paired metrics include timeouts and are saved alongside raw responses in exports',()=>{
 const run=makeRun([makeSample(a,'base','', 'timeout'),makeSample(b,'base','Attack'),makeSample(a,'tuned','Attack'),makeSample(b,'tuned','Non-Attack')]);
 const [base,tuned]=benchmarkRows(run);
 assert.deepEqual(base.labelMetrics?.matrix,[[0,0,1],[1,0,0]]);
 assert.equal(base.labelMetrics?.fnr,1);
 assert.equal(base.labelMetrics?.fpr,1);
 assert.equal(tuned.labelMetrics?.macroF1,1);
 assert.equal(tuned.labelMetrics?.weightedF1,1);
 assert.deepEqual(benchmarkPairs(run).map(p=>[p.wins,p.losses,p.ties,p.delta]),[[2,0,0,1]]);
 const exported=JSON.parse(exportText(run,'json'));
 assert.equal(exported.samples[2].objective.classification.prediction,'Attack');
 assert.equal(exported.benchmarkResults[0].labelMetrics.outcomes.failed,1);
 assert.equal(exported.pairedResults[0].pairs,2);
 assert.match(exportText(run,'md'),/Confusion matrix/);
});

test('separate saved runs pair renamed questions and reject partial retries or changed settings',()=>{
 const baseline=makeRun([makeSample(a,'base','Attack'),makeSample(b,'base','Attack')]);
 const later=structuredClone(baseline);
 for(const test of later.tests)test.id='renamed-'+test.id;
 later.samples=later.tests.map(t=>makeSample(t,'base',t.answerKey));
 const measured=(r:Run)=>benchmarkRowsWithSamples(r)[0];
 assert.ok(sameBenchmarkQuestions(baseline,later));
 const result=compareSavedRows(baseline,measured(baseline),later,measured(later));
 assert.equal(result.paired?.wins,1);assert.equal(result.changes?.[0].item,b.benchmark!.itemId);
 later.config.temperature=0.7;
 assert.match(compareSavedRows(baseline,measured(baseline),later,measured(later)).issue??'',/temperature/);
 later.config.retryOf=baseline.id;later.samples.pop();
 assert.equal(measured(later).score,100);assert.equal(measured(later).provisional,true);
 assert.match(compareSavedRows(baseline,measured(baseline),later,measured(later)).issue??'',/coverage/);
});
