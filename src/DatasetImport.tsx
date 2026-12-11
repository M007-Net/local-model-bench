import {useMemo,useRef,useState} from 'react';
import {Clipboard,FileUp,Upload,X} from 'lucide-react';
import {defaultInstruction,isChatRow,inferPackFields,mapPackRows,maxPackBytes,packExtensions,readPackRows,scoringModes,suggestDatasetDraft,validateDraft,type DatasetInput,type PackDraft,type PackFields,type ScoringMode} from './benchmark-import';
import type {PackSummary} from './benchmarks';
import {useModalDialog} from './dialog';

const fieldNames={prompt:'Prompt',answer:'Expected answer',id:'Question ID',category:'Category',rubric:'Rubric'};
const emptyDraft:PackDraft={name:'',scoring:'exact',instruction:''};
const optionalFields=['id','category','rubric'] as const;
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

export function DatasetImport({onClose,onDone}:{onClose:()=>void;onDone:(pack:PackSummary,configure:boolean)=>Promise<void>}){
 const [input,setInput]=useState<DatasetInput|null>(null),[rows,setRows]=useState<Record<string,unknown>[]>([]);
 const [fields,setFields]=useState<PackFields>({prompt:'',answer:''}),[draft,setDraft]=useState<PackDraft>(emptyDraft);
 const [paste,setPaste]=useState<string|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[drag,setDrag]=useState(false);
 const [origin,setOrigin]=useState<import('./benchmarks').DatasetOrigin>({});
 const chooser=useRef<HTMLInputElement>(null);
 const dialog=useModalDialog<HTMLElement>(()=>{if(!busy)onClose();});
 const columns=useMemo(()=>inferPackFields(rows).columns,[rows]);
 const preview=useMemo(()=>{
  if(!input)return {items:[],issue:''};
  try{return {items:mapPackRows(rows,fields),issue:''};}
  catch(error){return {items:[],issue:message(error)};}
 },[rows,fields,input]);
 const sample=preview.items[0];
 function load(source:DatasetInput){
  if(new TextEncoder().encode(source.text).length>maxPackBytes)throw Error('Choose a dataset smaller than 25 MiB.');
  const next=readPackRows(source.text,source.name);
  const {fields}=inferPackFields(next);
  setOrigin({});setInput(source);setRows(next);setFields(fields);setPaste(null);
  try{setDraft(autoDraft(source.name,mapPackRows(next,fields),fields.answer));}
  catch{setDraft(suggestDatasetDraft(source.name,[],fields.answer));}
 }
 function changeField(key:keyof PackFields,value:string){
  const next={...fields,[key]:value};
  setFields(next);
  if(key==='prompt'||key==='answer'){
   try{
    const suggested=autoDraft(input!.name,mapPackRows(rows,next),next.answer);
    setDraft(current=>({...suggested,name:current.name}));
   }catch{/* Preview shows what to correct. */}
  }
 }
 async function openFile(file:File|undefined){
  if(!file||busy)return;
  setError('');setBusy(true);
  try{
   if(file.size>maxPackBytes)throw Error('Choose a dataset smaller than 25 MiB.');
   const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
   load({name:file.name,text});
  }catch(error){setInput(null);setRows([]);setError(message(error));}finally{setBusy(false);}
 }
 async function save(configure:boolean){
  if(!input||busy)return;
  setError('');setBusy(true);
  try{
   validateDraft(draft,preview.items);
   const pack=await window.bench.importDataset(input,fields,{...draft,origin});
   await onDone(pack,configure);
  }catch(error){setError(message(error));}finally{setBusy(false);}
 }
 const field=(key:keyof PackFields)=><label key={key} className="field"><span>{fieldNames[key]}</span>
  <select disabled={!!rows.length&&isChatRow(rows[0])&&(key==='prompt'||key==='answer')} aria-label={fieldNames[key]} value={fields[key]??''} onChange={e=>changeField(key,e.target.value)}>
   <option value="">{key==='prompt'||key==='answer'?'Select a field':'None'}</option>
   {columns.map(column=><option key={column} value={column}>{column}</option>)}
  </select>
 </label>;
 return <div className="modal-backdrop"><section ref={dialog} tabIndex={-1} className="modal wide dataset-modal" role="dialog" aria-modal="true" aria-label="Import dataset">
  <header className="modal-header"><h2>Import dataset</h2><button aria-label="Close import" disabled={busy} onClick={onClose}><X size={18}/></button></header>
  <div className="modal-body">
   {error&&<p className="banner error" role="alert">{error}</p>}
   <input ref={chooser} hidden type="file" accept={packExtensions.map(ext=>'.'+ext).join(',')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void openFile(file);}}/>
   <div className={'dataset-drop'+(drag?' dragging':'')} onDragOver={e=>{e.preventDefault();if(!busy)setDrag(true);}} onDragLeave={()=>setDrag(false)}
    onDrop={e=>{e.preventDefault();setDrag(false);void openFile(e.dataTransfer.files[0]);}}>
    <FileUp size={22} aria-hidden="true"/><div><b>{input?.name??'Drop a dataset here'}</b><small>{input?`${rows.length.toLocaleString()} rows`:'CSV, TSV, JSON, or JSONL'}</small></div>
    <button disabled={busy} onClick={()=>chooser.current?.click()}><Upload size={15}/>{input?'Replace file':'Browse files'}</button>
    <button disabled={busy} onClick={()=>setPaste(current=>current===null?'':null)}><Clipboard size={15}/>Paste data</button>
   </div>
   {paste!==null&&<div className="dataset-paste">
    <label className="field"><span>Paste CSV, TSV, JSON, or JSONL</span><textarea rows={4} value={paste} onChange={e=>setPaste(e.target.value)} placeholder={'prompt,answer\nWhat is 2 + 2?,4'}/></label>
    <button disabled={busy||!paste.trim()} onClick={()=>{setError('');try{load({name:'Pasted dataset.txt',text:paste});}catch(error){setInput(null);setRows([]);setError(message(error));}}}>Preview pasted data</button>
   </div>}
   {input&&<>
    {isChatRow(rows[0])&&<p className="hint">Chat roles are preserved. The final assistant reply is held back for scoring.</p>}
    <div className="form-grid dataset-mapping">{field('prompt')}{field('answer')}</div>
    <details className="dataset-advanced"><summary>Track dataset source and split</summary><div className="form-grid">{([['repository','Dataset source or Hugging Face repository'],['revision','Source revision or commit'],['subset','Subset or configuration'],['split','Dataset split']] as const).map(([key,label])=><label className="field" key={key}><span>{label}</span><input maxLength={300} value={origin[key]??''} onChange={e=>setOrigin({...origin,[key]:e.target.value})}/></label>)}</div><p className="hint">The file fingerprint and selected question IDs are recorded automatically.</p></details>
    <details className="dataset-advanced"><summary>Optional fields</summary><div className="form-grid">{optionalFields.map(field)}</div></details>
    {preview.issue&&<p role="status" className="banner error">{preview.issue}</p>}
    {sample&&<>
     <div className="dataset-preview table-scroll"><table><caption>Preview · {preview.items.length.toLocaleString()} valid questions</caption>
      <thead><tr><th>Prompt sent to model</th><th>Expected answer</th>{fields.category&&<th>Category</th>}</tr></thead>
      <tbody>{preview.items.slice(0,3).map(item=><tr key={item.id}><td>{item.prompt}</td><td>{item.answer}</td>{fields.category&&<td>{item.category}</td>}</tr>)}</tbody>
     </table></div>
     <div className="form-grid dataset-mapping"><label className="field"><span>Dataset name</span><input value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
      <label className="field"><span>Scoring</span><select aria-label="Scoring" value={draft.scoring} onChange={e=>{
       const scoring=e.target.value as ScoringMode;
       setDraft({...draft,scoring,instruction:instructionFor(scoring,draft.labels)});
      }}>{Object.entries(scoringModes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
     {draft.scoring==='contains'&&<p className="hint">A whole-term match checks for the answer anywhere in the text, including in a negated sentence. Choose classification for label decisions.</p>}
     {draft.scoring==='classification'&&<div className="form-grid">
      <label className="field"><span>Allowed labels, one per line</span><textarea value={draft.labels??''} onChange={e=>{
       const labels=e.target.value;
       setDraft({...draft,labels,instruction:draft.instruction===instructionFor('classification',draft.labels)?instructionFor('classification',labels):draft.instruction});
      }}/></label>
      <label className="field"><span>Positive label (binary only)</span><select value={draft.positiveLabel??''} onChange={e=>setDraft({...draft,positiveLabel:e.target.value})}>
       <option value="">None</option>{binaryLabels(draft.labels).map(label=><option key={label}>{label}</option>)}</select></label>
     </div>}
     <details className="dataset-advanced"><summary>Response format</summary>
      {draft.scoring==='classification'&&<label className="field"><span>JSON prediction field (optional)</span><input placeholder="alert.disposition" value={draft.predictionField??''} onChange={e=>{
       const predictionField=e.target.value;
       setDraft({...draft,predictionField,instruction:predictionField.trim()?('Return a JSON object with the label at '+predictionField.trim()+'.'):instructionFor('classification',draft.labels)});
      }}/></label>}
      <label className="field"><span>Instruction appended to each prompt</span><textarea rows={2} value={draft.instruction} onChange={e=>setDraft({...draft,instruction:e.target.value})}/></label>
      <details><summary>Preview actual model prompt</summary><pre>{[...(sample.chatPrefix??[]).map(turn=>`${turn.role}: ${turn.content}`),[sample.chatPrefix?'user: '+sample.prompt:sample.prompt,draft.instruction.trim()].filter(Boolean).join('\n\n')].join('\n\n')}</pre></details>
     </details>
    </>}
   </>}
  </div>
  <div className="modal-footer"><button disabled={busy} onClick={onClose}>Cancel</button>
   <button disabled={busy||!sample||!draft.name.trim()} onClick={()=>void save(false)}>Save dataset</button>
   <button className="primary" disabled={busy||!sample||!draft.name.trim()} onClick={()=>void save(true)}>{busy?'Working…':'Save and configure run'}</button>
  </div>
 </section></div>;
}

function autoDraft(name:string,items:ReturnType<typeof mapPackRows>,answer:string){
 const draft=suggestDatasetDraft(name,items,answer);
 return {...draft,instruction:items[0]?.chatPrefix?'':instructionFor(draft.scoring,draft.labels)};
}

function binaryLabels(value:string|undefined){
 const labels=[...new Set((value??'').split(/\r?\n/).map(label=>label.trim()).filter(Boolean))];
 return labels.length===2?labels:[];
}

function instructionFor(scoring:ScoringMode,labels:string|undefined){
 if(scoring!=='classification')return defaultInstruction[scoring];
 const options=(labels??'').trim().split(/\r?\n/).filter(Boolean);
 const instruction='Return exactly one label: '+options.map(label=>JSON.stringify(label)).join(', ')+'.';
 return options.length&&instruction.length<=2000?instruction:'Return the label only.';
}
