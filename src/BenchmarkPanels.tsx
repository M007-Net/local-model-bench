import React,{useEffect,useMemo,useState} from 'react';
import {Trash2,Upload} from 'lucide-react';
import type {Run,RunSummary} from './types';

import {packRuns,benchmarkPairs,benchmarkRows,benchmarkRowsWithSamples,compareSavedRows,describeMeta,interpretScore,sameBenchmarkQuestions,scoreBands,summaryFor,type BenchmarkSelection,type PackSummary} from './benchmarks';
import {DatasetImport} from './DatasetImport';
function Meaning({pack,score=null}:{pack:PackSummary;score?:number|null}){
 const band=interpretScore(score);
 return <aside className="panel benchmark-meaning"><h2>Benchmark meaning</h2><h3>{pack.name}: {pack.skill}</h3><p>{pack.meaning}</p>{band&&<p className="banner success">{score?.toFixed(1)} / 100 · {band.title}</p>}<p>{pack.limit}</p><h3>What the score means</h3>{scoreBands.map(b=><div key={b.min} className={band===b?'benchmark-band selected':'benchmark-band'}><b>{b.label} · {b.title}</b><p>{b.text}</p></div>)}<p className="hint">These ranges are a plain-English guide, not official ability cutoffs. Ten correct answers give much less evidence than hundreds. Small differences may be chance.</p><h3>How this version works</h3><p>{pack.protocol}</p><p className="hint">{pack.authored?'Original synthetic suite, scored deterministically. This is not a published benchmark or an official leaderboard score.':pack.custom?'Your own imported questions, scored by the rule you chose when you imported them. This is not a published benchmark and not a leaderboard score.':'Local adapted evaluation, not an official leaderboard score.'}</p></aside>;
}
const countOptions=(available:number,challenge=false)=>[...new Set([10,25,50,...(challenge?[36,60]:[]),100,available].filter(n=>n>0&&n<=available))].sort((a,b)=>a-b);
export function BenchmarkLibrary({packs,busy,onUse,onChanged}:{packs:PackSummary[];busy:boolean;onUse:(selection:BenchmarkSelection,pack:PackSummary)=>void;onChanged:(notice:string)=>Promise<void>}){
 const [id,setId]=useState(''),[count,setCount]=useState(10),[seed,setSeed]=useState(42),[importing,setImporting]=useState(false),[confirmDelete,setConfirmDelete]=useState('');
 const pack=packs.find(p=>p.id===id)??packs[0];
 useEffect(()=>{if(pack&&pack.id!==id){setId(pack.id);setCount(Math.min(pack.authored?36:pack.id==='berkeley-enron-challenge'?60:10,pack.count));}},[pack?.id]);
 if(!pack)return <div className="panel"><h2>No benchmarks available</h2></div>;
 const counts=countOptions(pack.count,pack.authored||pack.id==='berkeley-enron-challenge');
 const choose=(p:PackSummary)=>{setId(p.id);setCount(Math.min(p.authored?36:p.id==='berkeley-enron-challenge'?60:10,p.count));setConfirmDelete('');};
 return <><div className="page-heading"><div><div className="eyebrow">BENCHMARKS</div><h1>Benchmark datasets</h1><p>Choose a dataset, then test one or more models on the same questions.</p></div><button className="primary" disabled={busy} onClick={()=>setImporting(true)}><Upload size={17}/>Import dataset</button></div>
 <div className="benchmark-layout"><section><div className="test-grid">{packs.map(p=><button key={p.id} aria-pressed={id===p.id} className={'panel benchmark-card '+(id===p.id?'selected':'')} onClick={()=>choose(p)}><h2>{p.name}{p.authored&&<span className="badge">Original</span>}{p.custom&&<span className="badge">Imported</span>}</h2><p>{[p.tracking?.repository,p.tracking?.subset,p.tracking?.split,p.tracking?.revision].filter(Boolean).join(' · ')||p.skill}</p><b>{p.count.toLocaleString()} available questions</b><p>{p.count===p.originalCount?(p.authored?(p.id==='token-efficiency'?'6 task families · 10 cases each':'18 domains · 10 cases each'):p.custom?'Every question in the file you imported':'Full published test split'):`${p.count} of ${p.originalCount} published items supported`}</p></button>)}</div>
 <section className="panel"><h2>Choose your run</h2><label className="field"><span>Questions per model</span><input aria-label="Questions per model" type="number" min={1} max={pack.count} value={count||''} onChange={e=>setCount(+e.target.value)}/></label><div className="button-row benchmark-counts">{counts.map(n=><button key={n} aria-pressed={count===n} onClick={()=>setCount(n)}>{n===pack.count?`All ${n.toLocaleString()}`:n}</button>)}</div><label className="field"><span>Question seed</span><input type="number" min="0" max="2147483647" aria-invalid={!Number.isInteger(seed)} value={Number.isFinite(seed)?seed:''} onChange={e=>setSeed(e.target.value.trim()===''?NaN:+e.target.value)}/>{!Number.isInteger(seed)&&<small role="alert">Enter a whole number from 0 to 2147483647.</small>}</label><p>Keep the same pack, count, and seed to test the same questions. On the next screen choose models, concurrency, reasoning, or native MTP.</p><button className="primary" disabled={busy||!Number.isInteger(count)||count<1||count>pack.count||!Number.isInteger(seed)||seed<0||seed>2147483647} onClick={()=>onUse({packId:pack.id,count,seed},pack)}>Use {pack.name}</button>
 <details><summary>{pack.custom?'Imported source and question fingerprint':pack.authored?'Original suite and question fingerprint':'Published source and dataset fingerprint'}</summary><p style={{overflowWrap:'anywhere'}}>{pack.source}</p><p style={{overflowWrap:'anywhere'}}>SHA-256: {pack.datasetHash}</p></details>
 {pack.custom&&<div className="button-row">{confirmDelete===pack.id
  ?<><button className="danger" disabled={busy} onClick={async()=>{await window.bench.deletePack(pack.id);setConfirmDelete('');await onChanged('Imported pack removed. Saved runs keep every question they asked.');}}><Trash2 size={15}/>Remove {pack.name}</button><button onClick={()=>setConfirmDelete('')}>Keep it</button></>
  :<button disabled={busy} onClick={()=>setConfirmDelete(pack.id)}><Trash2 size={15}/>Remove this imported pack</button>}</div>}
 {pack.custom&&confirmDelete===pack.id&&<p className="hint">Saved runs keep their own copy of every question, answer, and response, so removing the pack does not change any result you already have.</p>}
 </section></section><Meaning pack={pack}/></div>
 {importing&&<DatasetImport onClose={()=>setImporting(false)} onDone={async (summary,configure)=>{await onChanged(`Imported ${summary.name}: ${summary.count.toLocaleString()} questions.`);setId(summary.id);setCount(Math.min(10,summary.count));setImporting(false);if(configure)onUse({packId:summary.id,count:Math.min(10,summary.count),seed:Number.isInteger(seed)&&seed>=0&&seed<=2147483647?seed:42},summary);}}/>}
 </>;
}
const pct=(value:number|null)=>value===null?'—':(100*value).toFixed(1)+'%';
const interval=(bounds:readonly number[]|null)=>bounds?bounds.map(pct).join(' to '):'—';

function ClassificationDetails({rows,pairs}:{rows:BenchRow[];pairs:ReturnType<typeof benchmarkPairs>}){
 const classified=rows.filter(row=>row.labelMetrics);
 return <>
  {classified.map(row=>{
   const m=row.labelMetrics!;
   return <section key={JSON.stringify([row.key,row.concurrency,row.depth,row.pMin,row.reasoningSetting?.id])}>
    <h3>Classification metrics · {row.key} · concurrency {row.concurrency} · {row.mtp}{row.reasoningSettingLabel&&' · '+row.reasoningSettingLabel}</h3>
    <p>{m.correct}/{m.attempted} correct · Wilson 95% interval {interval(m.accuracy95)} · Macro-F1 {pct(m.macroF1)} · Weighted F1 {pct(m.weightedF1)}</p>
    <p>{m.outcomes.invalid} invalid labels or JSON responses · {m.outcomes.truncated} truncated · {m.outcomes.failed} request failures.</p>
    <p>Class metrics with a zero denominator are reported as zero. Binary error rates with a zero denominator are unavailable. A missing positive prediction on a positive example counts as a false negative.</p>
    {m.positiveLabel&&<p>Positive label {m.positiveLabel} · False-positive rate {pct(m.fpr)} · False-negative rate {pct(m.fnr)}</p>}
    {m.structuredValidity&&<p>Valid JSON {m.structuredValidity.valid}/{m.structuredValidity.total} · {pct(m.structuredValidity.rate)}</p>}
    <div className="table-scroll"><table><thead><tr><th>Label</th><th>Correct / support</th><th>Precision</th><th>Recall</th><th>F1</th></tr></thead>
     <tbody>{m.perClass.map(c=><tr key={c.label}><td>{c.label}</td><td>{c.tp}/{c.support}</td><td>{pct(c.precision)}</td><td>{pct(c.recall)}</td><td>{pct(c.f1)}</td></tr>)}</tbody></table></div>
    <h4>Confusion matrix</h4>
    <div className="table-scroll"><table><thead><tr><th>Gold / predicted</th>{m.labels.map(label=><th key={label}>{label}</th>)}<th>No valid prediction</th></tr></thead>
     <tbody>{m.matrix.map((cells,i)=><tr key={m.labels[i]}><th>{m.labels[i]}</th>{cells.map((n,j)=><td key={j}>{n}</td>)}</tr>)}</tbody></table></div>
    <h4>Accuracy by category</h4>
    <ul>{m.categories.map(c=><li key={c.category}>{c.category} · {c.correct}/{c.attempted} · {pct(c.accuracy)}</li>)}</ul>
   </section>;
  })}
  {pairs.length>0&&<section><h3>Paired accuracy change</h3><p>The first selected model is the baseline. Intervals resample whole alerts.</p>
   <ul>{pairs.map(p=><li key={JSON.stringify([p.candidate,p.concurrency,p.mtp,p.setting])}>
    {p.candidate} vs. {p.base} · concurrency {p.concurrency} · {p.mtp}{p.setting&&' · '+p.setting} · {(p.delta*100).toFixed(1)} percentage points · 95% interval {interval(p.delta95)} · {p.wins} wins / {p.losses} losses / {p.ties} ties across {p.pairs} pairs
   </li>)}</ul></section>}
 </>;
}

type BenchRow=ReturnType<typeof benchmarkRows>[number];
type ResultEntry={id:string;run:Run;row:BenchRow;label:string;color:string};
const seriesColors=['#6fa4ff','#75d7a2','#efba70','#c3a0ff','#f38e9f','#77d4dc'];
const pointKey=(row:BenchRow)=>JSON.stringify([row.concurrency,row.depth,row.pMin,row.reasoningSetting?.id??null]);
const pointName=(row:BenchRow)=>[
 `Concurrency ${row.concurrency}`,row.depth!==null?row.mtp:null,row.reasoningSettingLabel,
].filter(Boolean).join(' · ');
const numberText=(value:number|null,suffix='')=>value!==null&&Number.isFinite(value)?value.toFixed(1)+suffix:'—';

function MetricPanel({title,entries,value,unit,max}:{title:string;entries:ResultEntry[];value:(row:BenchRow)=>number|null;unit:string;max?:number}){
 const maximum=max??Math.max(1,...entries.map(entry=>value(entry.row)??0));
 return <section className="bench-dash-panel">
  <h3>{title}</h3>
  {entries.length===0?<p className="hint">No results for these settings.</p>:<div className="bench-bars">
   {entries.map(entry=>{
    const measurement=value(entry.row);
    return <div key={entry.id} className="bench-bar">
     <span title={entry.label} style={{color:entry.color}}>{entry.label}</span>
     <div className="bench-bar-track" aria-hidden="true">
      {measurement!==null&&<i style={{width:`${Math.min(100,Math.max(0,measurement/maximum*100))}%`,background:entry.color}}/>}
     </div>
     <strong>{numberText(measurement,unit)}</strong>
    </div>;
   })}
  </div>}
 </section>;
}

function ResultDetails({run,rows,baselineKey}:{run:Run;rows:BenchRow[];baselineKey?:string}){
 const [open,setOpen]=useState(false);
 const pairs=useMemo(()=>open?benchmarkPairs(run,baselineKey).filter(pair=>rows.some(row=>row.key===pair.candidate&&row.concurrency===pair.concurrency&&row.depth===pair.depth&&row.pMin===pair.pMin&&row.reasoningSetting?.id===pair.settingId)):[],[run,open,baselineKey,rows]);
 const details=rows.some(row=>row.labelMetrics||row.classification||row.infrastructure);
 return <details className="bench-dash-panel bench-dash-details" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{run.config.name||'Run'} · metrics and settings</summary>
  <p className="hint">Temperature {run.config.temperature} · Context {run.config.contextLength} tokens · Output cap {run.config.maxTokens} tokens · {run.config.waves} wave(s)</p>
  <div className="table-scroll"><table><thead><tr><th>Model</th><th>Output tokens / request</th><th>Correct / 1,000 output tokens</th><th>Correct / 1,000 total tokens</th><th>Token counts reported</th></tr></thead>
   <tbody>{rows.map(row=><tr key={row.key}><td>{row.key}</td><td>{numberText(row.efficiency.averageOutput)}</td><td>{numberText(row.efficiency.correctPerThousandOutput)}</td><td>{numberText(row.efficiency.correctPerThousandTotal)}</td><td>{row.efficiency.reported}/{row.attempted}</td></tr>)}</tbody>
  </table></div>
  {open&&details&&<ClassificationDetails rows={rows} pairs={pairs}/>}
  {rows.flatMap(row=>{
   const domains=row.infrastructure?.domains;
   const classes=row.classification?.perCategory;
   if(!domains&&!classes)return [];
   return [<div className="table-scroll" key={row.key}><table><caption>Category results · {row.key}</caption>
    <thead><tr><th>Category</th><th>Correct / attempted</th><th>{domains?'Accuracy':'F1'}</th></tr></thead>
    <tbody>{domains?.map(d=><tr key={d.domain}><td>{d.domain}</td><td>{d.passed}/{d.attempted}</td><td>{numberText(d.score,'%')}</td></tr>)??classes?.map(c=><tr key={c.genre_id}><td>{c.genre}</td><td>{c.tp}/{c.support}</td><td>{pct(c.f1)}</td></tr>)}</tbody>
   </table></div>];
  })}
 </details>;
}

export function BenchmarkResults({run,savedRuns,packs,baselineKey}:{run:Run;savedRuns:RunSummary[];packs:PackSummary[];baselineKey?:string}){
 const parts=useMemo(()=>packRuns(run),[run]);
 const [selected,setSelected]=useState('');
 const [sort,setSort]=useState<'score'|'generationTps'>('score');
 const active=parts.find(p=>p.tests.some(t=>t.benchmark?.packId===selected))??parts[0];
 const id=active.tests.find(t=>t.benchmark)?.benchmark?.packId;
 const name=(part:Run)=>{
  const t=part.tests.find(t=>t.benchmark);
  return packs.find(p=>p.id===t?.benchmark?.packId)?.name??t?.name.split(' · ')[0]??'Dataset';
 };
 return <>
 <section className="panel"><div className="section-heading"><h2>Model comparison</h2>
 <select aria-label="Rank models by" value={sort} onChange={e=>setSort(e.target.value==='score'?'score':'generationTps')}><option value="score">Accuracy first</option><option value="generationTps">Speed first</option></select></div>
 <p className="hint">Compare models at the same settings. Speed is mean reported generation on these questions. * Incomplete or provisional result.</p>
 {parts.map(part=>{
  const rows=benchmarkRowsWithSamples(part),aa=rows.some(r=>r.aa);
  const packId=part.tests.find(t=>t.benchmark)!.benchmark!.packId;
  return <div key={packId} style={{overflowX:'auto'}}><h3>{name(part)}</h3>
   <table><thead><tr><th>Model</th><th>Settings</th><th>Passed</th><th>Accuracy</th><th>tok/s</th><th>Failures</th>{aa&&<><th>Local index</th><th>Correct / wrong / abstained / invalid</th></>}</tr></thead>
   <tbody>{rows.sort((a,b)=>pointKey(a).localeCompare(pointKey(b))||(b[sort]??-1)-(a[sort]??-1)).map(r=>
    <tr key={r.key+pointKey(r)}><td style={{whiteSpace:'normal',overflowWrap:'anywhere',minWidth:160}}>{r.key}</td><td>{pointName(r)}</td><td>{r.passed}/{r.attempted}</td><td>{numberText(r.score,'%')}{r.provisional?' *':''}</td><td>{numberText(r.generationTps)}</td><td>{r.failed}</td>
    {r.aa&&<><td>{numberText(r.provisional?null:r.aa.index)}</td><td>{[r.aa.correct,r.aa.wrong,r.aa.abstained,r.aa.invalid].join(' / ')}</td></>}</tr>)}</tbody></table>
   {aa&&<p className="hint">Accuracy uses the original exact check. Local AA index = 100 × (correct − wrong) / attempts, ignoring case and whitespace differences. UNKNOWN and “I don’t know” earn zero. Invalid responses suppress the index. This local check cannot judge paraphrases or reproduce official scores. Older prompts may omit the abstention option.</p>}
  </div>;
 })}
 </section>
 {parts.length>1&&<div className="button-row">{parts.map(part=>{
  const key=part.tests[0].benchmark!.packId;
  return <button key={key} className={key===id?'chosen':''} onClick={()=>setSelected(key)}>{name(part)} details</button>;
 })}</div>}
 <BenchmarkDashboard key={run.id+id} run={active} savedRuns={savedRuns} packs={packs} baselineKey={baselineKey}/>
 </>;
}

type MeasuredGroup={run:Run;rows:ReturnType<typeof benchmarkRowsWithSamples>};
function SavedRunChanges({groups,baselineKey}:{groups:MeasuredGroup[];baselineKey:string}){
 const [open,setOpen]=useState(false);
 const comparisons=useMemo(()=>{
  const primary=groups[0],baseline=primary.rows.find(row=>row.key===baselineKey);
  if(!open||!baseline)return [];
  return groups.slice(1).flatMap(group=>group.rows.map(row=>({
   id:group.run.id+'|'+row.key,name:group.run.config.name+' · '+row.key,
   result:compareSavedRows(primary.run,baseline,group.run,row),
  })));
 },[open,groups,baselineKey]);
 return <details className="bench-dash-panel" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>Paired changes across saved runs</summary>
  {open&&<p className="hint">Baseline {baselineKey} · {groups[0].run.config.name}. Runtime, quantization and model identity are recorded separately when the server reports them.</p>}
  {open&&!comparisons.length&&<p>No baseline and candidate share this measurement setting.</p>}
  {comparisons.map(({id,name,result})=><section key={id}><h4>{name}</h4>
   {result.issue?<p>{result.issue}</p>:result.paired&&<>
    <p>{result.paired.wins} corrected · {result.paired.losses} regressed · {result.paired.ties} tied across {result.paired.pairs} matched attempts. Accuracy change {(100*result.paired.delta).toFixed(1)} percentage points · 95% interval {interval(result.paired.delta95)}.</p>
    {result.changes.length>0&&<details><summary>Changed answers ({result.changes.length})</summary>
     <div className="table-scroll"><table><thead><tr><th>Question</th><th>Change</th><th>Baseline</th><th>Candidate</th></tr></thead>
      <tbody>{result.changes.slice(0,50).map(change=><tr key={JSON.stringify([change.item,change.repeat,change.slot])}><td>{change.item}</td><td>{change.corrected?'Corrected':'Regressed'}</td><td>{change.before}</td><td>{change.after}</td></tr>)}</tbody></table></div>
     {result.changes.length>50&&<p>Showing the first 50 changed attempts.</p>}
    </details>}
   </>}
  </section>)}
 </details>;
}

function BenchmarkDashboard({run,savedRuns,packs,baselineKey}:{run:Run;savedRuns:RunSummary[];packs:PackSummary[];baselineKey?:string}){
 const [compare,setCompare]=useState(['','']),[saved,setSaved]=useState<Run[]>([]),[loading,setLoading]=useState(false);
 const [error,setError]=useState(''),[point,setPoint]=useState('');
 useEffect(()=>{
  let current=true;
  setSaved([]);setError('');
  const ids=compare.filter(Boolean);
  setLoading(ids.length>0);
  if(ids.length)Promise.allSettled(ids.map(id=>window.bench.getRun(id))).then(values=>{
   if(!current)return;
   setSaved(values.flatMap(result=>result.status==='fulfilled'?[packRuns(result.value).find(part=>part.tests.some(t=>t.benchmark?.packId===meta?.packId))??packRuns(result.value)[0]]:[]));
   if(values.some(result=>result.status==='rejected'))setError('A saved run could not be loaded.');
   setLoading(false);
  });
  return()=>{current=false;};
 },[compare]);
 const benchmark=run.tests.find(test=>test.benchmark);
 const meta=benchmark?.benchmark;
 const groups=useMemo(()=>[run,...saved].map(item=>({run:item,rows:benchmarkRowsWithSamples(item)})),[run,saved]);
 const points=new Map(groups.flatMap(group=>group.rows.map(row=>[pointKey(row),pointName(row)] as const)));
 const active=points.has(point)?point:points.keys().next().value;
 const displayed=groups.map(group=>({...group,rows:group.rows.filter(row=>pointKey(row)===active)}));
 const emptyGroups=displayed.filter(group=>!group.rows.length);
 const entries=displayed.flatMap(group=>group.rows.map(row=>{
  const label=group.run.samples.find(s=>s.modelKey===row.key)?.modelName||row.key;
  const identity=label===row.key?label:`${label} (${row.key})`;
  return {id:group.run.id+'|'+row.key,run:group.run,row,label:saved.length?`${identity} · ${group.run.config.name||'Saved run'}`:identity};
 })).map((entry,i)=>({...entry,color:seriesColors[i%seriesColors.length]}));
 if(!meta)return null;
 const pack=packs.find(p=>p.id===meta.packId)??{...summaryFor(meta.packId,packs),...describeMeta(meta,benchmark?.name),datasetHash:meta.datasetHash};
 const differentQuestions=saved.some(other=>!sameBenchmarkQuestions(run,other));
 const candidates=savedRuns.filter(r=>r.id!==run.id&&r.tests.some(t=>t.benchmark?.packId===meta.packId));
 return <section className="bench-dashboard" aria-label="Benchmark dashboard">
  <div className="bench-dash-header"><div><h2>{pack.name} results</h2><p>{run.tests.filter(test=>test.benchmark).length.toLocaleString()} questions · {run.config.modelKeys.length} model{run.config.modelKeys.length===1?'':'s'}</p></div>
   {points.size>1&&<label className="field"><span>Measurement settings</span><select aria-label="Measurement settings" value={active} onChange={e=>setPoint(e.target.value)}>
    {[...points].map(([key,label])=><option key={key} value={key}>{label}</option>)}
   </select></label>}
  </div>
  {candidates.length>0&&<div className="bench-dash-toolbar">
   {[0,1].map(index=><label className="field" key={index}><span>{index===0?'Compare with a saved run':'Add another saved run'}</span>
    <select aria-label={index===0?'Compare with a saved run':'Add another saved run'} value={compare[index]} onChange={e=>setCompare(old=>old.map((id,i)=>i===index?e.target.value:id))}>
     <option value="">None</option>{candidates.filter(item=>item.id!==compare[1-index]).map(item=><option value={item.id} key={item.id}>{item.config.name||'Saved run'} · {new Date(item.created).toLocaleString()}</option>)}
    </select>
   </label>)}
  </div>}
  {loading&&<p role="status" className="hint">Loading saved runs…</p>}
  {error&&<p role="alert" className="banner error">{error}</p>}
  {saved.length>0&&<p className="bench-comparison-note">{differentQuestions?'These runs use different questions or scoring rules. Read each score in the context of its own dataset.':'These runs use the same questions and scoring rules. Check their run settings before attributing a difference to the models.'}</p>}
  {groups.some(group=>group.run.config.retryOf)&&<p className="hint">Retry subsets appear in the coverage table. The accuracy chart compares original runs.</p>}
  {emptyGroups.length>0&&<p className="hint">No measurement for the selected settings in {emptyGroups.map(group=>group.run.config.name||'a saved run').join(', ')}.</p>}
  <div className="bench-metric-grid">
   <MetricPanel title="Benchmark accuracy" entries={entries.filter(entry=>!entry.run.config.retryOf)} value={row=>row.score} unit="%" max={100}/>
   <MetricPanel title="Generation speed" entries={entries} value={row=>row.generationTps} unit=" tok/s"/>
  </div>
  <section className="bench-dash-panel">
   <h3>Results and coverage</h3>
   <div className="table-scroll"><table><thead><tr><th>Model</th><th>Correct / attempts</th><th>Planned</th><th>Questions seen</th><th>Failed</th><th>Truncated</th><th>Missing / duplicate / unexpected</th><th>Status</th></tr></thead>
    <tbody>{entries.map(({id,label,row,run:item,color})=><tr key={id}>
     <td><span className="bench-series-dot" style={{background:color}}/>{label}</td><td>{row.passed}/{row.attempted}</td><td>{row.expected??'—'}</td>
     <td>{row.uniqueQuestions}/{item.tests.filter(test=>test.benchmark).length}</td><td>{row.failed}</td><td>{row.truncated}</td>
     <td>{row.missing??'—'} / {row.duplicates} / {row.unexpected}</td><td>{item.config.retryOf?'Retry subset':row.provisional?'Provisional':row.failed?'Complete with failures':'Complete'}</td>
    </tr>)}</tbody>
   </table></div>
   <p className="hint">Accuracy includes request failures. Generation speed averages successful responses with reported token rates.</p>
  </section>
  {saved.length>0&&<SavedRunChanges groups={displayed} baselineKey={baselineKey??run.config.modelKeys[0]}/>}
  {displayed.map(group=><ResultDetails key={group.run.id} run={group.run} rows={group.rows} baselineKey={group.run.id===run.id?baselineKey:undefined}/>)}
  {Object.entries(run.checkpointRecords??{}).length>0&&<details className="bench-dash-panel"><summary>Training datasets and checkpoints</summary>{Object.entries(run.checkpointRecords!).map(([key,c])=><section key={key}><h4>{key}</h4>{c==='base'?'Base model':<><p>{c.project} · Step {c.step} · LoRA rank {c.rank} · alpha {c.alpha}</p><p>Base model {c.base}</p><pre>{JSON.stringify({trainingDataset:c.training,trainingMetrics:c.metrics},null,2)}</pre></>}</section>)}</details>}
  <details className="bench-dash-panel bench-dash-details"><summary>Dataset and scoring protocol</summary><p>{run.datasetRecord?[run.datasetRecord.fileName,run.datasetRecord.repository,run.datasetRecord.revision,run.datasetRecord.subset,run.datasetRecord.split].filter(Boolean).join(' · '):'Additional source metadata was not recorded.'}</p><details><summary>Saved dataset manifest</summary><pre>{JSON.stringify({source:run.datasetRecord??null,datasetHash:meta.datasetHash,seed:run.config.benchmark?.seed,itemIds:run.tests.flatMap(t=>t.benchmark?[t.benchmark.itemId]:[])},null,2)}</pre></details><Meaning pack={pack}/></details>
 </section>;
}
