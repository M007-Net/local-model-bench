import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import os from 'node:os';
import {readdir,readFile,lstat} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';

export async function scanCheckpoints(studio=path.join(os.homedir(),'.unsloth','studio')){
 const outputs=path.join(studio,'outputs');
 const experiments=new Map<string,Record<string,string|number|null>>();
 const fields=['dataset_revision','subset','train_split','eval_split','dataset_slice_start','dataset_slice_end','random_seed','model_revision'];
 const query='SELECT id,output_dir,dataset_name,'+fields.map(key=>`json_extract(config_json,'$.${key}') AS ${key}`).join(',')+' FROM training_runs WHERE output_dir IS NOT NULL ORDER BY started_at';
 const filename=path.join(studio,'studio.db');
 let rows:Record<string,unknown>[]=[];
 let db:DatabaseSync|undefined;
 try{
  db=new DatabaseSync(filename,{readOnly:true});
  rows=db.prepare(query).all();
 }catch{
  // Some Windows installations allow Python's read-only SQLite driver to open Studio's WAL while Node's driver cannot.
  const script="import json,pathlib,sqlite3,sys; c=sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True); c.row_factory=sqlite3.Row; print(json.dumps([dict(r) for r in c.execute(sys.argv[2])]))";
  try{
   const result=await promisify(execFile)('python',['-I','-c',script,filename,query],{windowsHide:true,timeout:6000,maxBuffer:4*1024*1024});
   rows=JSON.parse(result.stdout);
  }catch{/* Studio history is optional for standalone adapters. */}
 }finally{db?.close();}
 for(const row of rows){
  const record:Record<string,string|number|null>={runId:String(row.id),dataset:typeof row.dataset_name==='string'?row.dataset_name:null};
  for(const key of fields){const value=row[key];record[key]=typeof value==='string'||typeof value==='number'?value:null;}
  experiments.set(path.resolve(String(row.output_dir)),record);
 }
 const checkpoints=[];
 const projects=await readdir(outputs,{withFileTypes:true}).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return [];throw e;});
 for(const p of projects.filter(p=>p.isDirectory())){
  const dir=path.join(outputs,p.name);
  for(const c of await readdir(dir,{withFileTypes:true})){
   if(!c.isDirectory()||!/^checkpoint-\d+$/.test(c.name))continue;
   const folder=path.join(dir,c.name);
   try{
    const weights=await lstat(path.join(folder,'adapter_model.safetensors'));
    if(!weights.isFile()||!weights.size)continue;
    const adapter=JSON.parse(await readFile(path.join(folder,'adapter_config.json'),'utf8'));
    const state=JSON.parse(await readFile(path.join(folder,'trainer_state.json'),'utf8'));
    if(state.global_step!==Number(c.name.slice(11)))continue;
    const metrics:Record<string,number>={};
    for(const row of state.log_history??[])for(const k of ['loss','eval_loss','learning_rate','grad_norm']){
     if(typeof row[k]==='number'){metrics[k]=row[k];metrics[k+'_step']=row.step;}
    }
    checkpoints.push({id:p.name+'/'+c.name,project:p.name,step:state.global_step as number,base:String(adapter.base_model_name_or_path??''),rank:Number(adapter.r)||null,alpha:Number(adapter.lora_alpha)||null,metrics,training:experiments.get(dir)??null});
   }catch{/* Studio can rotate checkpoints while discovery is running. */}
  }
 }
 return checkpoints.sort((a,b)=>a.project.localeCompare(b.project)||b.step-a.step);
}
export type Checkpoint=Awaited<ReturnType<typeof scanCheckpoints>>[number];
