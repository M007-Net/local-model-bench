import {effectiveReasoningSamples,settingLabel,type ReasoningSetting} from './reasoning-comparison';
import data from './benchmark-data/packs.json';
import emailData from './benchmark-data/berkeley-enron.json';
import emailChallengeData from './benchmark-data/berkeley-enron-challenge.json';
import infrastructureData from './benchmark-data/infrastructure.json';
import efficiencyData from './benchmark-data/token-efficiency.json';
import {scoringModes} from './benchmark-import';
import {tokenEfficiency} from './token-efficiency';
import {infrastructureId,balancedInfrastructureSelection,infrastructureMetrics} from './infrastructure';
import {balancedEmailSelection,emailChallengeId} from './email-challenge';
import {classificationMetrics,pairedClassification} from './classification';
import {emailMetrics} from './email-classification';
import type {Run, RunConfig, TestCase} from './types';
import {mtpDepthText,autoMeasuredSteps,sweepSteps} from './mtp-sweep';

type Choice={packId:string;count:number;seed:number};
export type BenchmarkSelection=Choice & {additional?:Choice[]};
export function choices({packId,count,seed,additional=[]}:BenchmarkSelection){
 return [{packId,count,seed},...additional];
}
export function packRuns(run:Run):Run[]{
 const ids=[...new Set(run.tests.flatMap(t=>t.benchmark?[t.benchmark.packId]:[]))];
 if(ids.length<=1)return [run];
 return ids.map(id=>{
  const tests=run.tests.filter(t=>t.benchmark?.packId===id);
  const keys=new Set(tests.map(t=>t.id));
  const benchmark=run.config.benchmark&&choices(run.config.benchmark).find(c=>c.packId===id);
  return {...run,tests,config:{...run.config,benchmark},datasetRecord:tests[0].benchmark?.tracking,
   samples:run.samples.filter(s=>keys.has(s.testId)),waves:run.waves.filter(w=>keys.has(w.testId))};
 });
}
export function isOmniscience(name:string){
 return /aa[ _-]+omniscience/i.test(name);
}
export function localAA(samples:Run['samples'],tests:TestCase[]){
 const keys=new Map(tests.map(t=>[t.id,t.answerKey]));
 const normalize=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
 let correct=0,wrong=0,abstained=0,invalid=0;
 for(const s of samples){
  if(s.warmup||!keys.has(s.testId))continue;
  const answer=normalize(s.output??'');
  if(s.status!=='completed'||s.possibleTruncation||!answer)invalid++;
  else if(answer===normalize(keys.get(s.testId)!))correct++;
  else if(/^(unknown|i don['’]t know|i do not know)[.!]?$/.test(answer))abstained++;
  else wrong++;
 }
 const n=correct+wrong+abstained;
 return {correct,wrong,abstained,invalid,index:n&&!invalid?100*(correct-wrong)/n:null};
}
export type BenchmarkMeta={tracking?:DatasetRecord;packId:string;itemId:string;datasetHash:string;protocol:string;rawFileHash?:string};
export type DatasetOrigin={repository?:string;revision?:string;subset?:string;split?:string};
export type DatasetRecord=DatasetOrigin&{fileName:string;imported:string;rawFileHash?:string;mapping?:import('./benchmark-import').PackFields};
export type BenchmarkPack={tracking?:DatasetRecord;id:string;source:string;datasetHash:string;protocol:string;originalCount:number;count:number;tests:TestCase[];name?:string;scoring?:string;instruction?:string;custom?:boolean;imported?:string;fileName?:string};
// What a screen needs to describe a pack without carrying its questions across the process boundary.
export type PackSummary={tracking?:DatasetRecord;id:string;name:string;skill:string;meaning:string;limit:string;protocol:string;source:string;datasetHash:string;originalCount:number;count:number;custom:boolean;authored?:boolean};
export const builtInPacks=[...data,emailData,emailChallengeData,infrastructureData,efficiencyData] as unknown as BenchmarkPack[];
export const benchmarkPacks=builtInPacks;
export const benchmarkDescriptions:Record<string,{name:string;skill:string;meaning:string;limit:string;protocol:string}>={
 'token-efficiency':{name:'Token efficiency',skill:'Correct answers versus tokens used',meaning:'60 original tasks across arithmetic, data filtering, state tracking, rule decisions, time calculation and extraction. Compare accuracy with output tokens and correct answers per 1,000 tokens.',limit:'Synthetic tasks with ten variants per family. This measures this suite, not general intelligence. Efficiency depends on tokenizer, reasoning settings and endpoint accounting. Review accuracy alongside efficiency; a cheap wrong answer is still a miss.',protocol:'Six families, ten variants each; seeded balanced nested sampling; SHA-256 fingerprint; strict complete JSON equality. No model judge or candidate execution. Failures and truncated responses miss. Warm-ups excluded. Missing token counts make efficiency unavailable; completion counts include reasoning when the endpoint reports it in that total.'},
 'infrastructure-reasoning':{name:'Infrastructure reasoning',skill:'Networking, systems, availability and incident analysis',meaning:'Can it correctly calculate and diagnose multi-part infrastructure scenarios? 180 original cases cover 18 domains with deterministic answer checks and balanced sampling.',limit:'Original synthetic reasoning suite, not a published benchmark or a certification. Ten parameter variants per family share a template. Scores do not prove live configuration, command execution, vendor syntax, or production administration skill. All fields must be correct to pass; wrong, malformed, failed and truncated answers are misses.',protocol:'18 domains, 10 cases each; SHA-256 fingerprint; seeded balanced round-robin selection; strict JSON equality independent of object key order, with array order fixed. No AI judge and no candidate command execution. Use all 180 questions for full coverage; category scores and coverage accompany the result.'},
 'berkeley-enron-challenge':{name:'Berkeley email challenge',skill:'Email purpose across difficult contexts',meaning:'Can it distinguish all six email purposes in longer messages and threaded conversations? Each category has equal representation.',limit:'Complexity is selected from text length and quoted-thread markers, not model mistakes. These are still consensus human labels. This selected challenge set is not representative of a normal inbox.',protocol:'120 real emails: 20 per category, selected by a fixed complexity rule and deduplicated. Seeded round-robin selection keeps category counts within one of each other. Accuracy, six-category macro-F1, per-category scores and confusion counts; no model judge.'},
 'berkeley-enron':{name:'Berkeley email classification',skill:'Understanding email purpose',meaning:'Can it classify a real email as business, personal, professional relationships, logistics, employment, or document collaboration?',limit:'This is a historical Enron corpus with imperfect human annotations. Only full emails up to 16,000 characters with one nonempty genre and at least two agreeing annotation votes are included. It does not test urgency, spam, action extraction, or modern inbox generalization.',protocol:'UC Berkeley annotated emails; local zero-shot JSON classification. Accuracy and macro-F1 across all six categories (absent categories score zero). No model judge; malformed answers and request failures count as misses.'},
 gsm8k:{name:'GSM8K',skill:'Math word problems',meaning:'Can it turn a short story problem into the right calculation and final answer?',limit:'This tests numerical word problems. It does not establish advanced math ability or explain whether the reasoning was sound.',protocol:'Published test questions; local zero-shot prompt and final-number scoring.'},
 ifeval:{name:'IFEval',skill:'Following instructions',meaning:'Can it follow specific rules such as the number of bullets, required words, JSON format, or a required ending?',limit:'This checks stated constraints, not factual correctness or good writing. The included subset covers 11 supported instruction types.',protocol:'Published prompts unchanged; 205 of 541 prompts with supported constraints. Local strict-style, all-constraints scoring; no loose variant.'},
 cruxeval:{name:'CRUXEval-O',skill:'Understanding Python code',meaning:'Can it read a short Python function and predict the value it returns for a given input?',limit:'This measures code reading and tracing. Even 100 does not mean it can build, debug, or maintain a whole application.',protocol:'Published functions and inputs; 750 of 800 items with JSON-representable outputs. Local JSON answer format; no code execution.'}
};
// A report is written from a saved run, which may name a pack that was imported (and so
// never had a hand-written entry above) or one that has since been deleted. Describing
// the benchmark from the metadata the run itself carries is what lets those runs export.
export function describeMeta(meta:BenchmarkMeta,fallbackName?:string){
 const published=benchmarkDescriptions[meta.packId];
 if(published)return published;
 return {name:fallbackName?.trim()||'Imported questions',skill:'Your own questions',
  meaning:'This pack was imported rather than published. It measures how often a response passes the check chosen for these answers, on these questions.',
  limit:'Nothing here is a published benchmark or a leaderboard score. The questions, the answers, and the scoring rule are local, so the result describes that test set and nothing wider.',
  protocol:meta.protocol||'Imported questions, scored locally.'};
}
export function validateBenchmark(selection:BenchmarkSelection,packs:BenchmarkPack[]=builtInPacks):BenchmarkPack{
 if(selection?.additional!==undefined){
  if(!Array.isArray(selection.additional)||selection.additional.length>=packs.length)throw Error('Invalid benchmark list.');
  const seen=new Set([selection.packId]);
  for(const other of selection.additional){
   if(!other||'additional' in other||seen.has(other.packId))throw Error('Choose each benchmark once.');
   validateBenchmark(other,packs);seen.add(other.packId);
  }
 }
 const pack=packs.find(p=>p.id===selection?.packId);
 if(!pack)throw Error('Choose an available benchmark pack.');
 if(!Number.isInteger(selection.count)||selection.count<1||selection.count>pack.count)throw Error(`Choose between 1 and ${pack.count} questions.`);
 if(!Number.isInteger(selection.seed)||selection.seed<0||selection.seed>2147483647)throw Error('Question seed must be an integer from 0 to 2147483647.');
 return pack;
}
// Fixed seeded Fisher-Yates selection: all models/settings receive identical
// item IDs, and a larger run with the same seed includes the smaller run's items.
export function selectBenchmark(selection:BenchmarkSelection,packs:BenchmarkPack[]=builtInPacks):TestCase[]{
 const pack=validateBenchmark(selection,packs),items=[...pack.tests];let seed=selection.seed>>>0;
 if(selection.additional?.length)return choices(selection).flatMap(c=>selectBenchmark(c,packs));
 if(pack.id===emailChallengeId)return balancedEmailSelection(items,seed,selection.count);
 if(pack.id===infrastructureId)return balancedInfrastructureSelection(items,seed,selection.count);
 if(pack.id==='token-efficiency')return balancedInfrastructureSelection(items,seed,selection.count);
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 for(let i=items.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}
 const selected=structuredClone(items.slice(0,selection.count));
 if(pack.custom)for(const test of selected){
  if(pack.tracking&&test.benchmark)test.benchmark.tracking=structuredClone(pack.tracking);
  if(test.benchmark&&isOmniscience(pack.name??'')&&test.rules[0]?.id==='exact-answer'&&!test.prompt.includes('reply UNKNOWN')){
   test.prompt+='\nIf unsure, reply UNKNOWN.';
   test.benchmark!.protocol+='; local AA abstention prompt v1';
  }
 }
 if(pack.custom&&pack.scoring==='contains')for(const test of selected){
  for(const rule of test.rules)if(rule.type==='contains'&&rule.id==='contains-answer'){
   rule.id='whole-term-answer';rule.label='Answer appears as a whole term';
   test.benchmark!.protocol='lmb-custom-v2; '+scoringModes.contains;
  }
 }
 return selected;
}
export function benchmarkConfig(current:RunConfig,selection:BenchmarkSelection,packName:string):RunConfig{
 const challenge=selection.packId===emailChallengeId||selection.packId===infrastructureId;
 return {...current,benchmark:selection,name:`${packName} · ${selection.count} questions`,mode:'quality',loadProfile:'waves',testIds:[],preset:'Custom',concurrency:[1],waves:1,maxTokens:challenge?8192:2048,contextLength:Math.max(current.contextLength,challenge?16384:8192),timeoutSec:challenge?Math.max(current.timeoutSec,600):current.timeoutSec,temperature:0,judgeModel:''};
}
// A published pack has a hand-written explanation; an imported one is described from what was imported, so the
// meaning panel never has to guess what your own questions measure.
export function describePack(pack:BenchmarkPack):PackSummary{
 const shared={tracking:pack.tracking,id:pack.id,source:pack.source,datasetHash:pack.datasetHash,originalCount:pack.originalCount,count:pack.count};
 const published=benchmarkDescriptions[pack.id];
 if(published)return {...shared,...published,custom:false,...([infrastructureId,'token-efficiency'].includes(pack.id)?{authored:true}:{})};
 return {...shared,custom:true,name:pack.name||pack.id,skill:'Your own questions',
  meaning:'This pack is whatever you imported. It measures how often a response passes the check you chose for these answers, on these questions.',
  limit:'Nothing here is a published benchmark or a leaderboard score. The questions, the answers, and the scoring rule are yours, so the result describes your test set and nothing wider.',
  protocol:`${pack.protocol}. ${pack.originalCount.toLocaleString()} questions imported from ${pack.fileName||'a local file'}${pack.imported?' on '+pack.imported.slice(0,10):''}.${pack.instruction?.trim()?` Every question is sent with this appended: "${pack.instruction.trim()}"`:' Questions are sent exactly as imported, with nothing appended.'}`};
}
// A run outlives the pack it came from: deleting an imported pack must never make a saved result unreadable.
export const removedPackSummary=(id:string):PackSummary=>({id,name:'Removed benchmark',skill:'No longer installed',
 meaning:'The pack behind this run has been deleted, so its description is gone. The run itself still holds every question, answer, check, and response it recorded.',
 limit:'Scores below were computed when the run happened and are unchanged.',protocol:'Unavailable: the pack was removed.',
 source:'Removed',datasetHash:'',originalCount:0,count:0,custom:true});
export const summaryFor=(id:string,summaries:PackSummary[])=>summaries.find(s=>s.id===id)??removedPackSummary(id);
export const scoreBands=[
 {min:0,max:49.999,label:'0–49',title:'Frequent misses',text:'Fewer than half of the attempted responses passed. Expect frequent mistakes on this kind of task.'},
 {min:50,max:74.999,label:'50–74',title:'Mixed results',text:'About half to three quarters passed. It can handle some of these tasks, but you should check its answers carefully.'},
 {min:75,max:89.999,label:'75–89',title:'Usually successful here',text:'Most responses passed, with noticeable gaps. It looks useful for similar tasks when you review the result.'},
 {min:90,max:99.999,label:'90–99',title:'Very strong on this run',text:'Nearly all responses passed. That is encouraging for similar tasks, though a different question set can expose weaknesses.'},
 {min:100,max:100,label:'100',title:'Every attempted response passed',text:'Every attempted response passed its checks. This describes the tested questions and settings, not every possible task.'}
];
export function interpretScore(score:number|null){return score===null||!Number.isFinite(score)||score<0||score>100?null:[...scoreBands].reverse().find(b=>score>=b.min)??null;}
export function benchmarkPassed(sample:Run['samples'][number],strictTruncation=false){
 return sample.status==='completed'&&sample.objective.score===100&&(!strictTruncation||!sample.possibleTruncation);
}

export function benchmarkRowsWithSamples(run:Run){
 const tests=run.tests.filter(t=>t.benchmark),ids=new Set(tests.map(t=>t.id));
 if(!tests.length)return [];
 // An MTP sweep runs the whole pack once per prediction depth, so a depth is a separate score
 // with its own expected question count. Runs that did not sweep have a single depth of null,
 // which matches every response and leaves their rows exactly as they were.
 const steps=run.config.mtpAutoFind?autoMeasuredSteps(run.samples):sweepSteps(run.config);
 const settingsFor=(key:string):(ReasoningSetting|undefined)[]=>{
  if(!run.config.reasoningComparison)return [undefined];
  const saved=run.modelInfo['reasoning:'+key] as {settings?:ReasoningSetting[]}|undefined;
  return saved?.settings??[...new Map(run.samples.filter(s=>s.modelKey===key&&s.reasoningSetting).map(s=>[s.reasoningSetting!.id,s.reasoningSetting!])).values()];
 };
 const source=run.config.reasoningComparison?effectiveReasoningSamples(run):run.samples;
 return run.config.modelKeys.flatMap(key=>settingsFor(key).flatMap(reasoningSetting=>steps.flatMap(step=>run.config.concurrency.map(concurrency=>{
  const depth=step.depth;const observed=source.filter(s=>!s.warmup&&s.modelKey===key&&s.concurrency===concurrency&&(!reasoningSetting||s.reasoningSetting?.id===reasoningSetting.id)&&(s.mtpPMin??null)===(step.pMin??null)&&ids.has(s.testId)&&(depth===null||s.mtpTokens===depth));
  const infrastructure=tests.every(t=>t.benchmark?.packId===infrastructureId);
  const strictTruncation=!!run.config.reasoningComparison||infrastructure||tests.every(t=>t.benchmark?.packId==='token-efficiency');
  const durationBased=run.config.loadProfile==='sustained';
  const expected=durationBased||run.config.retryOf?null:run.config.loadProfile==='arrival-rate'?tests.length*Math.ceil((run.config.durationSec??30)*(run.config.arrivalRatePerSecond??1)):tests.length*run.config.waves*concurrency;
  // Keep the first recorded result for a slot. Retries in a separate run keep their own results.
  const indexed=new Map<string,Run['samples'][number]>();
  const arrivals=run.config.loadProfile==='arrival-rate';
  let duplicates=0,unexpected=0;
  for(const sample of observed){
   const repeat=sample.reasoningRepeat??sample.wave;
   const valid=Number.isInteger(repeat)&&Number.isInteger(sample.slot)&&repeat>=0&&sample.slot>=0;
   const inPlan=expected===null|| (arrivals
    ?repeat<expected/tests.length&&sample.slot===repeat%concurrency
    :repeat<run.config.waves&&sample.slot<concurrency);
   if(!valid||!inPlan){unexpected++;continue;}
   const identity=JSON.stringify([sample.testId,repeat,arrivals?0:sample.slot]);
   if(indexed.has(identity)){duplicates++;continue;}
   indexed.set(identity,sample);
  }
  const samples=[...indexed.values()];
  const missing=expected===null?null:expected-samples.length;
  const uniqueQuestions=new Set(samples.map(s=>s.testId)).size;
  const missingQuestions=run.config.retryOf?null:tests.length-uniqueQuestions;
  const passed=samples.filter(sample=>benchmarkPassed(sample,strictTruncation)).length;
  const failed=samples.filter(sample=>sample.status!=='completed').length;
  const score=samples.length?passed/samples.length*100:null;
  const completeCoverage=!run.config.retryOf&&!(missing||missingQuestions||duplicates||unexpected);
  const finalized=run.status==='completed'||run.status==='failed'&&expected!==null&&samples.length===expected;
  const classification=tests.every(t=>['berkeley-enron',emailChallengeId].includes(t.benchmark?.packId??''))?emailMetrics(run.config.reasoningComparison?samples.map(s=>s.possibleTruncation?{...s,status:'failed' as const}:s):samples,tests):undefined;
  const rates=samples.flatMap(s=>s.status==='completed'&&s.metrics?.generationTps!=null?[s.metrics.generationTps]:[]);
  const generationTps=rates.length?rates.reduce((sum,rate)=>sum+rate,0)/rates.length:null;
  const aa=tests.every(t=>isOmniscience(t.name)&&t.rules[0]?.id==='exact-answer')?localAA(samples,tests):undefined;
  return {samples,aa:aa&&(!finalized||!completeCoverage)?{...aa,index:null}:aa,strictTruncation,generationTps,reasoningSetting,reasoningSettingLabel:reasoningSetting?settingLabel(reasoningSetting):undefined,efficiency:tokenEfficiency(samples,passed),infrastructure:infrastructure?infrastructureMetrics(samples,tests):undefined,pMin:step.pMin??null,key,concurrency,depth,mtp:mtpDepthText(depth)+(step.pMin===undefined?'':' · draft p-min '+step.pMin),passed,attempted:samples.length,expected,failed,score,classification,labelMetrics:classificationMetrics(samples,tests),missing,missingQuestions,duplicates,unexpected,provisional:!completeCoverage||!finalized,truncated:samples.filter(s=>s.possibleTruncation).length,uniqueQuestions};
 }))));
}
export function benchmarkRows(run:Run){
 return benchmarkRowsWithSamples(run).map(({samples,...row})=>row);
}

export function benchmarkPairs(run:Run,baselineKey=run.config.modelKeys[0]){
 if(!run.tests.some(test=>test.classification)||(run.config.loadProfile??'waves')!=='waves')return [];
 const rows=benchmarkRowsWithSamples(run);
 return rows.filter(row=>row.key!==baselineKey).flatMap(candidate=>{
  const base=rows.find(row=>row.key===baselineKey&&row.concurrency===candidate.concurrency
   &&row.depth===candidate.depth&&row.pMin===candidate.pMin&&row.reasoningSetting?.id===candidate.reasoningSetting?.id);
  if(!base||base.provisional||candidate.provisional||base.expected===null||candidate.expected===null)return [];
  const paired=pairedClassification(base.samples,candidate.samples,sample=>benchmarkPassed(sample,true));
  return paired?[{base:base.key,candidate:candidate.key,concurrency:candidate.concurrency,mtp:candidate.mtp,
   setting:candidate.reasoningSettingLabel,settingId:candidate.reasoningSetting?.id,depth:candidate.depth,pMin:candidate.pMin,...paired}]:[];
 });
}

type MeasuredRow=ReturnType<typeof benchmarkRowsWithSamples>[number];

export function compareSavedRows(base:Run,left:MeasuredRow,other:Run,right:MeasuredRow){
 if(!sameBenchmarkQuestions(base,other))return {issue:'Questions or scoring rules differ.'} as const;
 if(base.config.retryOf||other.config.retryOf||left.provisional||right.provisional)return {issue:'Both measurements need complete full-set coverage.'} as const;
 if((base.config.loadProfile??'waves')!=='waves'||(other.config.loadProfile??'waves')!=='waves')return {issue:'Paired comparisons require fixed waves.'} as const;
 const settings=(run:Run,row:MeasuredRow)=>({
  concurrency:row.concurrency,waves:run.config.waves,depth:row.depth,probability:row.pMin,
  reasoning:row.reasoningSetting?.id??run.config.reasoning,temperature:run.config.temperature,
  context:run.config.contextLength,'output cap':run.config.maxTokens,timeout:run.config.timeoutSec,
  'truncation policy':row.strictTruncation,'reasoning limits':run.config.reasoningComparison?.unlimitedPolicy,
 });
 const a=settings(base,left),b=settings(other,right);
 const changed=(Object.keys(a) as (keyof typeof a)[]).filter(key=>a[key]!==b[key]);
 if(changed.length)return {issue:'Measurement settings differ: '+changed.join(', ')+'.'} as const;
 const align=(run:Run,row:MeasuredRow)=>{
  const tests=new Map(run.tests.filter(t=>t.benchmark).map(t=>[t.id,t.benchmark!.itemId]));
  return row.samples.map(sample=>({...sample,testId:tests.get(sample.testId)!}));
 };
 const baseline=align(base,left),candidate=align(other,right);
 const passed=(s:Run['samples'][number])=>benchmarkPassed(s,left.strictTruncation);
 const paired=pairedClassification(baseline,candidate,passed);
 if(!paired||paired.pairs!==baseline.length||paired.pairs!==candidate.length)return {issue:'The recorded attempts do not align.'} as const;
 const slot=(s:Run['samples'][number])=>JSON.stringify([s.testId,s.reasoningRepeat??s.wave,s.slot]);
 const bySlot=new Map(baseline.map(s=>[slot(s),s]));
 const changes=candidate.flatMap(s=>{
  const previous=bySlot.get(slot(s))!;
  return passed(s)===passed(previous)?[]:[{item:s.testId,repeat:s.reasoningRepeat??s.wave,slot:s.slot,corrected:passed(s),before:previous.output||previous.status,after:s.output||s.status}];
 });
 return {paired,changes} as const;
}

export function sameBenchmarkQuestions(a:Run,b:Run){
 const signature=(r:Run)=>JSON.stringify(r.tests.filter(t=>t.benchmark).map(t=>[t.benchmark!.itemId,t.benchmark!.protocol,t.prompt,t.chatPrefix??[],t.answerKey,t.rules,t.classification??null,t.rubric,t.category,t.imageDigest??t.image??null,t.allowCodeFence??false]).sort((x,y)=>String(x[0]).localeCompare(String(y[0]))));
 return a.tests.some(t=>t.benchmark)&&signature(a)===signature(b);
}
