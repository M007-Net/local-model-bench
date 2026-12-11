import {useState} from 'react';
import type {Checkpoint} from '../electron/checkpoints';
export function CheckpointPicker({models,links,onChange}:{models:string[];links:Record<string,string>;onChange:(v:Record<string,string>)=>void}){
 const [items,setItems]=useState<Checkpoint[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 async function discover(){setBusy(true);try{const found=await window.bench.checkpoints();setItems(found);setMessage(found.length+' checkpoints found.');}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 return <details><summary>Compare Unsloth checkpoints</summary><p className="hint">Select the served base model first, then its served checkpoint exports. Assign each model below. These assignments record which weights you loaded.</p>
 <button type="button" disabled={busy} onClick={discover}>Find local checkpoints</button><span role="status">{message}</span>
 {models.map(model=><label key={model} className="field"><span>{model}</span><select aria-label={model} value={links[model]??''} onChange={e=>onChange({...links,[model]:e.target.value})}><option value="">Unassigned</option><option value="@base">Base model</option>{links[model]&&links[model]!=='@base'&&!items.some(i=>i.id===links[model])&&<option>{links[model]}</option>}{items.map(i=><option key={i.id} value={i.id}>{i.project} · step {i.step}</option>)}</select></label>)}</details>;
}