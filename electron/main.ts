import {validateReasoningContext} from '../src/reasoning-comparison';
import {assertRetryEndpoint} from './run-endpoint';
import {isManagedEndpoint,canManageLocally,validateUrl,endpointIdentity} from '../src/endpoint';
import { app, BrowserWindow, ipcMain, dialog, clipboard, safeStorage, shell } from './platform';
import {isWeb,publish,startWebPanel} from './platform';
import { Worker } from 'node:worker_threads';
import {scanCheckpoints,type Checkpoint} from './checkpoints';
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { assertMtpPlan } from './mtp';
import { visionArgs, projectorToggle, noProjectorToggleNote } from './vision';
import { visionTests } from './vision-image';
import { Store } from './store';
import { defaultSettings, starterTests, performanceTest } from '../src/defaults';
import { awaitIndexed, createTextOnly, planTextOnly, removeTextOnly, textOnlyTwins } from './text-only';
import type { Run, RunConfig, Settings, PublicSettings, SettingsUpdate, TestCase, Sample, Progress } from '../src/types';
import { cli, listModels, resolveLms } from './lmstudio';
import { listRuntimes,backendOf } from './runtime';
import {contextWorkloads} from '../src/load-profile';
import {createBenchmarkEnvironment} from '../src/benchmark-environment';
import { validateConfig, validateSettings, validateTest } from './validation';
import { gradingPackage, parseGrade } from './scoring';
import { exportText } from './export';
import { historyRows } from './history';
import { downloadInstaller, fetchLatestRelease, hashFile, type UpdateState } from './update';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { chartReport } from './chart-report';
import type { EngineEvent } from './engine';
import type { AgenticConfig, AgenticProgress, AgenticRun } from '../src/agentic';
import { defaultAgenticConfig, validateAgenticConfig, validateAgenticRun } from '../src/agentic';
import type { AgenticEvent } from './agentic-engine';
import { agenticReport, agenticText } from './agentic-export';
import {builtInPacks,describePack,selectBenchmark} from '../src/benchmarks';
import {buildPack,maxPackBytes,packExtensions,parsePackFile,suggestScoring,mapPackRows,readPackRows,type DatasetInput,type PackFields,type PackDraft,type PackItem} from '../src/benchmark-import';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {HARNESS_PROTOCOL,validateHarnessConfig,validateHarnessModels,selectHarnessTasks,type HarnessConfig,type HarnessRun,type HarnessProgress} from '../src/harness';
import {tasksForHarnessPack} from './harness-tasks';
import {harnessDiagnostics,dockerCommand} from './harness-sandbox';
import {harnessText} from './harness-export';
import type {HarnessEvent} from './harness-engine';

let win:BrowserWindow,store:Store,worker:Worker|null=null,progress:Progress|null=null,activeRun:Run|null=null;
let agenticWorker:Worker|null=null,agenticProgress:AgenticProgress|null=null;
let harnessWorker:Worker|null=null,harnessProgress:HarnessProgress|null=null,harnessStarting=false;
function notifyHarness(){if(isWeb)publish('harnessProgress',harnessProgress);else win?.webContents.send('bench:harnessProgress',harnessProgress);}
async function newHarnessRun(raw:HarnessConfig){
 assertIdle();if(isWeb)throw Error("Harness evaluation is available in the desktop application only.");if(!canManageLocally(settings()))throw Error("Harness evaluation currently requires local LM Studio. Select it in Settings.");harnessStarting=true;
 try{
  const config=validateHarnessConfig(raw),diagnostic=await harnessDiagnostics();if(!diagnostic.ready)throw Error(diagnostic.message);
  const models=await listModels(settings());validateHarnessModels(config,models);
  const now=new Date().toISOString(),run:HarnessRun={id:randomUUID(),created:now,updated:now,status:'running',config,protocol:HARNESS_PROTOCOL,tasks:selectHarnessTasks(tasksForHarnessPack(config.pack),config.taskCount,config.seed),environment:{},trials:[],logs:[]};store.saveHarnessRun(run);
  harnessProgress={runId:run.id,model:'',harness:'',task:'',trial:0,completed:0,total:config.modelKeys.length*config.harnesses.length*config.taskCount*config.trials,successes:0,failures:0,elapsedMs:0,message:'Preparing evaluation'};notifyHarness();
  harnessWorker=new Worker(path.join(__dirname,'harness-worker.cjs'),{workerData:{run,settings:settings()}});
  harnessWorker.on('message',(event:HarnessEvent)=>{try{
   if(event.type==='trial')store.saveHarnessTrial(event.trial);
   if(event.type==='run'){Object.assign(run,event.run);store.saveHarnessRun(run);}
   if(event.type==='progress'){harnessProgress=event.progress;notifyHarness();}
  }catch(e){run.status='failed';run.error='Could not persist harness event: '+(e as Error).message;harnessWorker?.postMessage('cancel');store.saveHarnessRun(run);}});
  harnessWorker.on('error',error=>{run.status='failed';run.error=error.message;store.saveHarnessRun(run);});
  harnessWorker.on('exit',()=>{if(run.status==='running'){run.status='interrupted';store.saveHarnessRun(run);}harnessWorker=null;harnessProgress=null;notifyHarness();});return run.id;
 }finally{harnessStarting=false;}
}

// Pooling every run re-reads every saved response, so the result is held until a run, a grade, or a saved
// model correction actually changes it.
const historyCache=new Map<string,{fingerprint:string;rows:ReturnType<typeof historyRows>}>();
let updateState:UpdateState={phase:'idle',info:null,received:0,total:0,file:'',sha256:'',verified:false,error:'',checked:'',current:''};
let updateBusy=false;
const clientEnvironment=()=>({platform:os.platform(),release:os.release(),architecture:os.arch(),cpu:os.cpus()[0]?.model?.trim()??null,logicalCpus:os.cpus().length,availableParallelism:os.availableParallelism?.()??os.cpus().length,totalMemoryBytes:os.totalmem(),node:process.versions.node,electron:process.versions.electron,appVersion:app.getVersion()});
function refreshStructuredEnvironment(run:Run,loaded=false){
 const entries=Object.entries(run.modelInfo).map(([id,value])=>({id,info:value&&typeof value==='object'?value as Record<string,unknown>:{} }));
 const models=entries.map(({id,info})=>({id,model:info.model as Record<string,unknown>|undefined})).filter((item):item is {id:string;model:Record<string,unknown>}=>!!item.model&&typeof item.model==='object'&&!Array.isArray(item.model));
 const effectiveConfigurations:Record<string,Record<string,unknown>|null>={};
 for(const {id,info} of entries){
  const model=info.model as Record<string,unknown>|undefined,instance=info.instance as Record<string,unknown>|undefined;
  const config=instance?.config&&typeof instance.config==='object'&&!Array.isArray(instance.config)?instance.config as Record<string,unknown>:null;
  if(model&&config)effectiveConfigurations[id]=config;
 }
 const runtimeInfo=loaded&&run.environment.serverSettings==='Managed LM Studio instance'?backendOf(run):null;
 run.environment={...run.environment,...createBenchmarkEnvironment({client:clientEnvironment(),provider:String(run.environment.provider??'lmstudio'),endpoint:String(run.environment.endpoint??''),models,effectiveConfigurations,effectiveRuntime:runtimeInfo?.ref?{label:runtimeInfo.label,ref:runtimeInfo.ref,version:runtimeInfo.version}:null})};
}
const updateDir=()=>path.join(app.getPath('temp'),'local-model-bench-update');
function notifyUpdate(patch:Partial<UpdateState>){updateState={...updateState,...patch};if(isWeb)publish('update',updateState);else win?.webContents.send('bench:update',updateState);}
// Nothing here runs unless a repository is named and the check is switched on, so the default install makes
// no outbound request at all.
async function checkForUpdate(manual:boolean){
 const saved=settings();
 if(!saved.updateRepo.trim()){notifyUpdate({phase:'idle',info:null,error:manual?'Name the GitHub repository to check, as owner/name, in Settings.':''});return updateState;}
 if(isWeb)return updateState;
 if(!saved.updateCheck&&!manual)return updateState;
 if(updateBusy)return updateState;
 updateBusy=true;notifyUpdate({phase:'checking',error:''});
 try{
  const info=await fetchLatestRelease(saved.updateRepo,app.getVersion());
  notifyUpdate(info?{phase:'available',info,error:'',checked:new Date().toISOString(),received:0,total:info.assetSize,file:'',sha256:'',verified:false}
   :{phase:'idle',info:null,error:'',checked:new Date().toISOString()});
 }catch(e){notifyUpdate({phase:'error',error:(e as Error).message,checked:new Date().toISOString()});}
 finally{updateBusy=false;}
 return updateState;
}
const dataPath=process.env.LMB_DATA_DIR||app.getPath('userData');
// Sensor library and sampling script ship outside the asar archive so PowerShell can read them.
const vendorDir=app.isPackaged?path.join(process.resourcesPath,'vendor'):path.join(__dirname,'..','vendor');
if(process.env.LMB_DATA_DIR)app.setPath('userData',dataPath);
// app.quit() is asynchronous, so a second instance keeps executing this file for a
// while yet. Nothing below may run in that instance: opening the same SQLite file
// twice lets recover() rewrite a run the first instance is still writing to.
const locked=app.requestSingleInstanceLock();if(!locked)app.quit();
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus();}});
// A failure before the window exists would otherwise be an invisible process: no
// window, no message, and the single-instance lock still held, so relaunching does
// nothing and only Task Manager clears it.
function fatal(stage:string,error:unknown){
 const detail=error instanceof Error?(error.stack||error.message):String(error);
 try{dialog.showErrorBox('Local Model Bench could not start',`${stage}\n\nData folder: ${dataPath}\n\n${detail}`);}catch{}
 app.exit(1);
}
process.on('uncaughtException',e=>fatal('An unexpected error stopped the app.',e));
process.on('unhandledRejection',e=>fatal('An unexpected error stopped the app.',e));
type StoredSettings=Settings&{encryptedToken?:string};
function storedSettings():StoredSettings{const saved=store.get<StoredSettings>('settings')??(isWeb?{...defaultSettings,provider:'openai' as const,baseUrl:process.env.LMB_ENDPOINT_URL||'http://host.docker.internal:1234'}:defaultSettings);return {...defaultSettings,...saved,lmsPath:saved.lmsPath||path.join(os.homedir(),'.lmstudio','bin',process.platform==='win32'?'lms.exe':'lms')};}
// The decrypted token exists only here, on the paths that actually make a
// request. Everything the window can see goes through publicSettings(), which
// never decrypts it at all - a renderer compromise cannot read what it was
// never sent.
function settings():Settings{const saved=storedSettings();let token='';if(saved.encryptedToken){try{token=safeStorage.decryptString(Buffer.from(saved.encryptedToken,'base64'));}catch{}}const {encryptedToken,...plain}=saved;return {...plain,token};}
function publicSettings():PublicSettings{const {encryptedToken,token,...plain}=storedSettings();return {...plain,tokenConfigured:!!encryptedToken};}
function notify(){if(isWeb)publish('progress',progress);else win?.webContents.send('bench:progress',progress);}
function notifyAgentic(){if(isWeb)publish('agenticProgress',agenticProgress);else win?.webContents.send('bench:agenticProgress',agenticProgress);}
// The packs compiled into the build plus whatever you imported. Imported packs are always last, so a file can
// never take over the id of a published benchmark.
const allPacks=()=>[...builtInPacks,...store.packs()];
// A chosen file is parsed and held here until you confirm the name and scoring, so nothing is stored from a
// file you only looked at, and the questions do not cross the boundary twice.
let pendingPack:{items:PackItem[];fileName:string;rawFileHash:string}|null=null;
// A benchmark and an agent sweep both load a model instance and saturate the machine, so only one
// may ever run. Every place that needs to know about work in progress goes through `busyWorkers`
// rather than each enumerating the worker variables for itself.
const busyWorkers=()=>[worker,agenticWorker,harnessWorker].filter((w):w is Worker=>!!w);
function assertIdle(){if(harnessStarting||harnessWorker)throw Error("A harness evaluation is active. Cancel it or wait for it to finish.");if(worker)throw Error('A run is active. Cancel it or wait for it to finish.');if(agenticWorker)throw Error('An agent sweep is active. Cancel it or wait for it to finish.');}
// Same atomic write as the benchmark export: a failure part-way through a direct write leaves a
// truncated file that looks complete.
async function saveExport(title:string,name:string,format:string,render:(format:string)=>string){
 if(!['html','csv','json','md'].includes(format))throw Error('Invalid export');
 const target=await dialog.showSaveDialog(win,{title,defaultPath:`${name}.${format}`,filters:[{name:format.toUpperCase(),extensions:[format]}]});
 if(target.canceled||!target.filePath)return null;
 const temp=target.filePath+'.part';
 try{writeFileSync(temp,render(format),'utf8');renameSync(temp,target.filePath);}
 catch(e){rmSync(temp,{force:true});throw Error(`Could not write ${target.filePath}: ${(e as Error).message}`);}
 return target.filePath;
}
async function newAgenticRun(config:AgenticConfig){
 assertIdle();
 const clean=validateAgenticConfig({...defaultAgenticConfig,...config,...(!isManagedEndpoint(settings())?{instance:'loaded' as const,instanceId:config.modelKey,reasoning:'default',cacheK:'off' as const,cacheV:'off' as const}:{}),name:(config.name??'').trim()});
 if(clean.modelCall==='on'){const models=await listModels(settings());const model=models.find(m=>m.key===clean.modelKey);if(!model)throw Error('Selected model no longer available: '+clean.modelKey);clean.modelName=model.display_name;}
 else clean.modelName='';
 assertIdle();
 const now=new Date().toISOString();
 const run:AgenticRun={id:randomUUID(),created:now,updated:now,status:'running',config:{...clean,name:clean.name||new Date().toLocaleString()},environment:{},logs:[],points:[]};
 store.saveAgenticRun(run);
 agenticProgress={runId:run.id,phase:'starting',message:'Preparing the agent sweep…',workers:clean.workers[0],completedTurns:0,totalTurns:clean.turns*clean.workers.length*clean.repeats,pointIndex:0,pointCount:clean.workers.length};
 notifyAgentic();
 agenticWorker=new Worker(path.join(__dirname,'agentic-worker.cjs'),{workerData:{run,settings:settings(),vendorDir,gpuIntervalMs:1000}});
 agenticWorker.on('message',(event:AgenticEvent)=>{try{
  if(event.type==='point')store.saveAgenticPoint(run.id,event.point);
  if(event.type==='model'){run.model=event.model;store.saveAgenticRun(run);}
  if(event.type==='log'){run.logs.push(new Date().toLocaleTimeString()+' '+event.message);store.saveAgenticRun(run);}
  if(event.type==='environment'){run.environment=event.environment;store.saveAgenticRun(run);}
  if(event.type==='gpu'){run.gpu=event.gpu;store.saveAgenticRun(run);}
  if(event.type==='progress'){agenticProgress=event.progress;notifyAgentic();}
  if(event.type==='finish'){run.status=event.status;run.error=event.error;run.updated=new Date().toISOString();store.saveAgenticRun(run);}
 }catch(e){run.status='failed';run.error='Could not persist sweep event: '+(e as Error).message;agenticWorker?.postMessage('cancel');store.saveAgenticRun(run);}});
 agenticWorker.on('error',e=>{run.status='failed';run.error=e.message;store.saveAgenticRun(run);});
 agenticWorker.on('exit',()=>{if(run.status==='running'){run.status='interrupted';store.saveAgenticRun(run);}agenticWorker=null;agenticProgress=null;notifyAgentic();});
 return run.id;
}
function getPair(runId:string,sampleId:string){const run=store.getRun(runId),sample=run.samples.find(s=>s.id===sampleId);if(!sample)throw Error('Response not found');const test=run.tests.find(t=>t.id===sample.testId);if(!test)throw Error('Test snapshot not found');return {run,sample,test};}
function launch(run:Run,retries?:Sample[],gradeOnly=false){assertIdle();activeRun=run;const previousStatus=run.status;run.status=gradeOnly?'grading':'running';run.updated=new Date().toISOString();store.saveRun(run);progress={runId:run.id,phase:'starting',message:'Preparing benchmark…',completed:0,total:0,active:0};notify();
 worker=new Worker(path.join(__dirname,'worker.cjs'),{workerData:{run,settings:settings(),retries,gradeOnly,vendorDir,gpuIntervalMs:1000}});
 worker.on('message',(event:EngineEvent)=>{try{
  if(event.type==='sample')store.saveSample(event.sample);
  if(event.type==='wave')store.saveWave(event.wave);
  if(event.type==='grade'){const {sample}=getPair(run.id,event.sampleId);sample.grades.push(event.grade);store.saveSample(sample);}
  if(event.type==='model'){run.modelInfo[event.key]=event.info;refreshStructuredEnvironment(run,true);store.saveRun(run);}
  if(event.type==='log'){run.logs.push(new Date().toLocaleTimeString()+' '+event.message);store.saveRun(run);}
  if(event.type==='gpu'&&!gradeOnly){run.gpu=event.gpu;store.saveRun(run);}
  if(event.type==='progress'){progress=event.progress;if(event.progress.phase==='grading'&&run.status!=='grading'){run.status='grading';store.saveRun(run);}notify();}
  if(event.type==='finish'){run.status=gradeOnly?previousStatus:event.status;if(!gradeOnly)run.error=event.error;run.updated=new Date().toISOString();store.saveRun(run);}
 }catch(e){run.status='failed';run.error='Could not persist benchmark event: '+(e as Error).message;worker?.postMessage('cancel');store.saveRun(run);}});
 worker.on('error',e=>{run.status='failed';run.error=e.message;store.saveRun(run);});
 worker.on('exit',()=>{if(run.status==='running'||run.status==='grading'){run.status='interrupted';store.saveRun(run);}worker=null;activeRun=null;progress=null;notify();});return run.id;
}
async function newRun(config:RunConfig,retries?:Sample[],source?:Run){
 assertIdle();
 if(!source&&config.reasoningComparison&&config.reasoningComparison.unlimitedPolicy===undefined)config={...config,reasoningComparison:{...config.reasoningComparison,unlimitedPolicy:'unbounded'}};
 if(!isManagedEndpoint(settings()))config={...config,mtp:undefined,mtpSweep:undefined,mtpDraftPMin:undefined,mtpPMinSweep:undefined,mtpAutoFind:undefined,mtpAutoRounds:undefined,mtpPreflight:undefined,mtpDraftTokens:undefined,runtime:undefined,cacheK:undefined,cacheV:undefined,flashAttention:undefined,gpu:'auto',reasoning:'default',vision:undefined};
 else if(!canManageLocally(settings()))throw Error('Choose OpenAI-compatible for remote LM Studio benchmarks. Local model management cannot control that server.');
 validateConfig(config,allPacks());const models=await listModels(settings());for(const key of config.modelKeys)if(!models.some(m=>m.key===key))throw Error('Selected model no longer available: '+key);
 if(config.reasoningComparison)for(const model of models.filter(m=>config.modelKeys.includes(m.key)))validateReasoningContext(config,model,isManagedEndpoint(settings()));
 if(config.contextSweep?.length){
  const needed=Math.max(...config.contextSweep)+config.maxTokens+128;
  for(const model of models.filter(m=>config.modelKeys.includes(m.key))){
   const capacity=isManagedEndpoint(settings())?config.contextLength:Number(model.loaded_instances[0]?.config?.context_length)||0;
   if(capacity>0&&needed>capacity)throw Error(`${model.display_name}: the largest approximate input target plus output and overhead needs about ${needed} context tokens, but this ${isManagedEndpoint(settings())?'run requests':'server reports'} ${capacity}. Raise the context limit or lower the sweep target and output limit.`);
  }
 }
 for(const model of models.filter(m=>isManagedEndpoint(settings())&&config.modelKeys.includes(m.key))){assertMtpPlan(model,config);visionArgs(model,config.vision);}
 const tests=source?.tests??contextWorkloads([...(config.mode!=='quality'?config.performanceLengths.map(performanceTest):[]),...(config.mode!=='performance'?(config.benchmark?selectBenchmark(config.benchmark,allPacks()):store.tests().filter(t=>config.testIds.includes(t.id))):[]),...(config.vision==='on'?visionTests():[])],config);
 if(!tests.length)throw Error('Select at least one available test.');if(config.mode!=='performance'&&!source&&!config.benchmark&&config.testIds.some(id=>!tests.some(t=>t.id===id)))throw Error('A selected test was deleted. Refresh your selection.');
 const now=new Date().toISOString();let runtime='Configured on endpoint server';try{if(canManageLocally(settings()))runtime=await cli(settings(),['runtime','ls']);}catch{}
 const datasetRecord=source?source.datasetRecord:config.benchmark?allPacks().find(pack=>pack.id===config.benchmark!.packId)?.tracking:undefined;
 const assignments=Object.entries(config.checkpointLinks??{}).filter(([key,id])=>config.modelKeys.includes(key)&&id);
 const checkpointRecords:Record<string,Checkpoint|'base'>=Object.create(null);
 if(!source&&assignments.length){
  const available=await scanCheckpoints();
  for(const [key,id] of assignments){const entry=id==='@base'?'base':available.find(c=>c.id===id);if(!entry)throw Error('Checkpoint is unavailable. Refresh the checkpoint picker for '+key);checkpointRecords[key]=entry;}
 }
 const run:Run={checkpointRecords:source?source.checkpointRecords:checkpointRecords,datasetRecord,id:randomUUID(),created:now,updated:now,status:'running',config:{...config,name:config.name.trim()||new Date().toLocaleString()},tests,modelInfo:Object.fromEntries(models.filter(m=>config.modelKeys.includes(m.key)).map(model=>[model.key,{model}])),environment:{platform:os.platform(),release:os.release(),architecture:os.arch(),cpu:os.cpus()[0]?.model,logicalCpus:os.cpus().length,totalMemory:os.totalmem(),node:process.versions.node,electron:process.versions.electron,appVersion:app.getVersion(),provider:settings().provider??'lmstudio',serverSettings:isManagedEndpoint(settings())?'Managed LM Studio instance':'Server owns context, cache, GPU and model lifetime',runtime,endpoint:settings().baseUrl,judgePrompt:settings().judgePrompt,cachePolicy:config.reasoningComparison?'Identical benchmark prompts across all settings and repeats; endpoint prefix caching may occur.':'Fresh state, deterministic leading variants; prefix caching cannot be fully disabled through this API.',...(config.reasoningComparison?{reasoningComparison:{protocol:'paired identical questions; rotated setting order across repeats; concurrency one; temperature zero; objective final-answer checks; no judge',unlimited:config.reasoningComparison.unlimitedPolicy==='unbounded'?'No app thinking, output-token, or request-time cap; context shifts preserve the question.':'Legacy: shared total-output and timeout limits apply',stopAfterConsecutiveMisses:config.reasoningComparison.stopAfterConsecutiveMisses??null}}:{}),vision:{requested:config.vision??'auto',projectorToggle,note:noProjectorToggleNote}},logs:[],samples:[],waves:[]};
 refreshStructuredEnvironment(run);
 if(retries)run.logs.push(`Retry of ${source?.id}. Only failed/cancelled requests are retried with exact original prompts. Partial waves use the actual retried request count; compare separately.`);
 return launch(run,retries);
}
function handle(name:string,fn:(...args:any[])=>any){ipcMain.handle('bench:'+name,async(event,...args)=>{if(!isWeb&&(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame))throw Error('Untrusted window');return fn(...args);});}
if(locked)app.whenReady().then(()=>{
 try{mkdirSync(dataPath,{recursive:true});}catch(e){return fatal('The data folder could not be created.',e);}
 try{store=Store.open(path.join(dataPath,'bench.sqlite'));store.recover();}catch(e){return fatal('The saved benchmark database could not be opened.',e);}
 if(!store.get('seeded')){starterTests.forEach(t=>store.saveTest(t));store.set('seeded',true);}
 if(!store.get('accounting-v1-seeded')){const ids=new Set(store.tests().map(t=>t.id));starterTests.filter(t=>t.category==='Accounting'&&!ids.has(t.id)).forEach(t=>store.saveTest(t));store.set('accounting-v1-seeded',true);}
 // A crashed container has its own watchdog. Reap only containers belonging to interrupted records in this database.
 for(const run of store.listHarness().filter(r=>r.status==='interrupted')){
  dockerCommand(['ps','-aq','--filter',`label=local.model.bench.run=${run.id}`]).then(async result=>{if(!result.code)for(const id of result.stdout.trim().split(/\s+/).filter(id=>/^[a-f0-9]{12,64}$/.test(id)))await dockerCommand(['rm','-f',id]);}).catch(()=>{});
 }
 handle('harnessDiagnostics',()=>isWeb?{ready:false,imageId:null,versions:{},message:'Harness execution requires the Windows desktop app and Docker Desktop. This web container has no trusted sandbox controller; execution is disabled. Saved results can still be inspected and exported.'}:harnessDiagnostics());
 handle('startHarnessRun',(c:HarnessConfig)=>newHarnessRun(c));
 handle('cancelHarnessRun',()=>{harnessWorker?.postMessage('cancel');});
 handle('getHarnessRun',(id:string)=>store.getHarnessRun(id));
 handle('deleteHarnessRun',(id:string)=>{if(harnessProgress?.runId===id)throw Error('Cancel the active evaluation first');store.deleteHarnessRun(id);});
 handle('exportHarnessRun',(id:string,format:string)=>saveExport('Export harness evaluation',`Local-Model-Bench-harness-${id.slice(0,8)}`,format,f=>harnessText(store.getHarnessRun(id),f)));
 // Tests are seeded once and then belong to the user, so a change to a starter test's scoring has
 // to be migrated rather than assumed. This one carries allowCodeFence onto the stored copies of
 // the three JSON tests whose prompts never asked for an unfenced answer; anything the user has
 // since edited keeps its own rules and prompt, and the accounting pack is untouched.
 if(!store.get('fence-tolerance-v1')){
  const tolerant=new Set(starterTests.filter(t=>t.allowCodeFence).map(t=>t.id));
  for(const t of store.tests())if(tolerant.has(t.id)&&!t.allowCodeFence)store.saveTest({...t,allowCodeFence:true});
  store.set('fence-tolerance-v1',true);
 }
 handle('snapshot',()=>({settings:publicSettings(),harnessRuns:store.listHarness(),harnessProgress,tests:store.tests(),runs:store.list(),progress,dataPath,packs:allPacks().map(describePack),host:{cpu:os.cpus()[0]?.model?.trim()??'',threads:os.availableParallelism?.()??os.cpus().length},agenticRuns:store.listAgentic(),agenticProgress}));
 handle('startAgenticRun',(c:AgenticConfig)=>newAgenticRun(c));
 handle('cancelAgenticRun',()=>{agenticWorker?.postMessage('cancel');if(agenticProgress){agenticProgress={...agenticProgress,message:'Cancelling the sweep and unloading any model it loaded…'};notifyAgentic();}});
 handle('getAgenticRun',(id:string)=>store.getAgenticRun(id));
 handle('deleteAgenticRun',(id:string)=>{if(agenticProgress?.runId===id)throw Error('That sweep is still running. Cancel it first.');store.deleteAgenticRun(id);});
 handle('exportAgenticRun',(id:string,format:string)=>{const run=store.getAgenticRun(id);return saveExport('Export agent sweep',`Local-Model-Bench-agents-${id.slice(0,8)}`,format,f=>f==='html'?agenticReport(run):agenticText(run,f));});
 // Comparing two machines means bringing another machine's sweep here. The file is one this app did
 // not write, so it is size-capped, fully validated, and stored under a fresh identifier that cannot
 // collide with or overwrite a local sweep.
 handle('importAgenticRun',async()=>{
  assertIdle();
  const picked=await dialog.showOpenDialog(win,{title:'Import an agent sweep',filters:[{name:'JSON',extensions:['json']}],properties:['openFile']});
  if(picked.canceled||!picked.filePaths[0])return null;
  const file=picked.filePaths[0];
  if(statSync(file).size>256*1024*1024)throw Error('That sweep file is larger than 256 MB and was not imported.');
  const run=validateAgenticRun(JSON.parse(readFileSync(file,'utf8')));
  const imported={...run,id:randomUUID(),updated:new Date().toISOString(),gpu:undefined,
   environment:{...run.environment,importedFrom:path.basename(file),importedAt:new Date().toISOString(),originalId:run.id},
   logs:[...run.logs,`Imported from ${path.basename(file)}. Measurements are this file's; nothing was re-run here.`]};
  store.saveAgenticRun(imported);
  for(const point of imported.points)store.saveAgenticPoint(imported.id,point);
  return imported.id;
 });
 handle('modelProfiles',()=>store.profiles());
 handle('saveModelProfile',(key,profile)=>store.saveProfile(key,profile));
 handle('checkpoints',()=>scanCheckpoints());
 handle('models',()=>listModels(settings()));
 // The installed llama.cpp builds, so a run can name the one it wants. On an AMD card the ROCm
 // and Vulkan builds can differ by a large factor on prompt processing, and which one produced a
 // finished run's numbers is not recoverable afterwards unless the run recorded it.
 handle('runtimes',()=>canManageLocally(settings())?listRuntimes(settings(),cli):[]);
 handle('startServer',async()=>{assertIdle();const s=settings();const u=new URL(s.baseUrl);resolveLms(s);return cli(s,['server','start','--port',u.port||'1234']);});
 handle('saveSettings',(s:SettingsUpdate)=>{assertIdle();validateSettings(s);const current=storedSettings();
  // An omitted token means "leave the stored one alone". The window never
  // received it and so cannot send it back; only an explicit empty string
  // clears it.
  let encryptedToken=endpointIdentity(current)===endpointIdentity(s)&&(current.provider??'lmstudio')===(s.provider??'lmstudio')?current.encryptedToken:undefined;
  if(s.token!==undefined){
   if(s.token&&!safeStorage.isEncryptionAvailable())throw Error('Windows credential encryption is unavailable. Token was not saved.');
   encryptedToken=s.token?safeStorage.encryptString(s.token).toString('base64'):undefined;
  }
  // Built field by field rather than by spreading what arrived. A rest spread would
  // persist any extra key the window sent and reload it into the Settings object that
  // later reaches the CLI and the HTTP client, and every field added here in future
  // would inherit that hole automatically.
  store.set('settings',{provider:s.provider??'lmstudio',baseUrl:validateUrl(s.baseUrl),lmsPath:s.lmsPath,timeoutSec:s.timeoutSec,loadTimeoutSec:s.loadTimeoutSec,judgePrompt:s.judgePrompt,updateRepo:s.updateRepo,updateCheck:s.updateCheck,encryptedToken});});
 handle('saveTest',(t:TestCase)=>{validateTest(t);const old=store.tests().find(x=>x.id===t.id);const saved={...t,id:t.id||randomUUID(),kind:'quality' as const,version:old?old.version+1:1};store.saveTest(saved);return saved;});
 handle('deleteTest',(id:string)=>store.deleteTest(id));
 handle('choosePackFile',async()=>{
  const chosen=await dialog.showOpenDialog(win,{title:'Choose a question file',properties:['openFile'],filters:[{name:'Questions',extensions:packExtensions}]});
  if(chosen.canceled||!chosen.filePaths[0])return null;
  const file=chosen.filePaths[0];
  if(statSync(file).size>maxPackBytes)throw Error(`That file is larger than ${Math.round(maxPackBytes/1048576)} MB.`);
  const bytes=readFileSync(file);
  const items=parsePackFile(bytes.toString('utf8'),path.basename(file));
  pendingPack={items,fileName:path.basename(file),rawFileHash:createHash('sha256').update(bytes).digest('hex')};
  return {fileName:pendingPack.fileName,count:items.length,samples:items.slice(0,3),
   suggestedName:path.basename(file).replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim().slice(0,80)||'Imported questions',
   suggestedScoring:suggestScoring(items),allNumeric:suggestScoring(items)==='final-number'};
 });
 handle('importDataset',(input:DatasetInput,fields:PackFields,draft:PackDraft)=>{
  assertIdle();
  if(typeof input?.text!=='string'||typeof input.name!=='string'||!input.name||input.name.length>255||!fields)throw Error('Choose a valid dataset file.');
  const bytes=Buffer.from(input.text,'utf8');
  if(bytes.length>maxPackBytes)throw Error('The dataset exceeds the 25 MiB import limit.');
  const fileName=path.basename(input.name);
  const pack=buildPack(draft,mapPackRows(readPackRows(input.text,fileName),fields),fileName,
   text=>createHash('sha256').update(text).digest('hex'),new Date().toISOString(),createHash('sha256').update(bytes).digest('hex'),fields);
  store.savePack(pack);
  return describePack(pack);
 });
 handle('importPack',(draft:PackDraft)=>{
  assertIdle();
  if(!pendingPack)throw Error('Choose a question file first.');
  const pack=buildPack(draft,pendingPack.items,pendingPack.fileName,text=>createHash('sha256').update(text).digest('hex'),new Date().toISOString(),pendingPack.rawFileHash);
  if(builtInPacks.some(p=>p.id===pack.id))throw Error('That pack id is already used by a published benchmark.');
  store.savePack(pack);pendingPack=null;
  return describePack(pack);
 });
 handle('deletePack',(id:string)=>{
  assertIdle();
  if(builtInPacks.some(p=>p.id===id))throw Error('Published benchmarks are part of the app and cannot be removed.');
  // Saved runs keep their own copy of every question they asked, so removing a pack never rewrites history.
  store.deletePack(id);
 });
 handle('startRun',(c:RunConfig)=>newRun(c));
 handle('cancel',()=>{worker?.postMessage('cancel');if(progress){progress={...progress,message:'Cancelling requests and unloading the benchmark model…'};notify();}});
 handle('getRun',(id:string)=>store.getRun(id));
 handle('retry',(id:string)=>{const old=store.getRun(id);assertRetryEndpoint(old,settings());const retries=old.samples.filter(s=>!s.warmup&&s.status!=='completed');if(!retries.length){if(old.status==='failed'||old.status==='interrupted')return newRun({...old.config,name:old.config.name+' (retry)',retryOf:id},undefined,old);throw Error('No failed requests to retry.');}return newRun({...old.config,name:old.config.name+' (retry)',modelKeys:[...new Set(retries.map(s=>s.modelKey))],retryOf:id},retries,old);});
 handle('grade',(id:string,judge:string)=>{assertIdle();if(!judge)throw Error('Choose a local judge model.');const run=store.getRun(id);run.config.judgeModel=judge;return launch(run,undefined,true);});
 handle('copyPackage',async(rid:string,sid:string)=>{const {sample,test,run}=getPair(rid,sid);const text=gradingPackage(sample,test,String(run.environment.judgePrompt||settings().judgePrompt));let copied=false;try{await clipboard.writeText(text);copied=(await clipboard.readText())===text;}catch{}return {copied,text};});
 handle('importGrade',(rid:string,sid:string,raw:string,judge:string)=>{if(raw.length>1000000)throw Error('Grade too large');const {run,sample,test}=getPair(rid,sid);sample.grades.push(parseGrade(raw,'external',judge,test.version));store.saveSample(sample);
  // The grade replaces an existing sample row rather than adding one, so neither the
  // sample count nor the run's timestamp would move on their own and the history cache
  // would keep serving rows that show no external judge. Touching the run is what makes
  // the imported grade visible without a restart.
  run.updated=new Date().toISOString();store.saveRun(run);});
 handle('exportRun',async(id:string,format:string)=>{if(!['html','csv','json','md'].includes(format))throw Error('Invalid export');const stored=store.getRun(id);const run={...stored,environment:{...stored.environment,comparisonProfiles:store.profiles()}};const target=await dialog.showSaveDialog(win,{title:'Export benchmark',defaultPath:`Local-Model-Bench-${id.slice(0,8)}.${format}`,filters:[{name:format.toUpperCase(),extensions:[format]}]});if(target.canceled||!target.filePath)return null;
  // Written beside the target and renamed into place: a failure part-way through a
  // direct write leaves a truncated report that looks complete, and the usual cause
  // is a full disk or a USB stick pulled mid-save.
  const temp=target.filePath+'.part';
  try{
   let text:string;
   try{text=format==='html'?chartReport(run):exportText(run,format);}
   catch(e){throw Error(`This run is too large to export as ${format.toUpperCase()}. Try CSV, which is written row by row. (${(e as Error).message})`);}
   writeFileSync(temp,text,'utf8');renameSync(temp,target.filePath);
  }catch(e){rmSync(temp,{force:true});throw Error(`Could not write ${target.filePath}: ${(e as Error).message}`);}
  return target.filePath;});
 handle('history',()=>{
  const list=store.historyVersions(),profiles=store.profiles(),profileVersion=JSON.stringify(profiles);
  const ids=new Set(list.map(run=>run.id));
  for(const key of historyCache.keys())if(!ids.has(key))historyCache.delete(key);
  return list.flatMap(run=>{
   const fingerprint=JSON.stringify([run.updated,run.sampleCount,run.status,profileVersion]);
   let hit=historyCache.get(run.id);
   if(hit?.fingerprint!==fingerprint){
    hit={fingerprint,rows:historyRows([store.getRun(run.id)],profiles)};
    historyCache.set(run.id,hit);
   }
   return hit.rows;
  });
 });
 handle('updateState',()=>updateState);
 handle('checkUpdate',()=>checkForUpdate(true));
 handle('downloadUpdate',async()=>{
  if(isWeb)throw Error('Update the container image or Linux installation to install updates.');
  const info=updateState.info;
  if(!info)throw Error('Check for an update first.');
  if(updateBusy)throw Error('An update check is already running.');
  updateBusy=true;notifyUpdate({phase:'downloading',received:0,total:info.assetSize,error:'',file:'',sha256:'',verified:false});
  try{
   rmSync(updateDir(),{recursive:true,force:true});
   // Progress is throttled: a hundred-megabyte download would otherwise post thousands of window messages.
   let last=0;
   const result=await downloadInstaller(info,updateDir(),received=>{const now=Date.now();if(received>=info.assetSize||now-last>250){last=now;notifyUpdate({received});}});
   notifyUpdate({phase:'ready',file:result.file,sha256:result.sha256,verified:result.verified,received:info.assetSize});
  }catch(e){notifyUpdate({phase:'available',error:(e as Error).message,received:0,file:'',sha256:'',verified:false});}
  finally{updateBusy=false;}
  return updateState;
 });
 handle('installUpdate',async()=>{
  assertIdle();
  if(isWeb||process.platform!=='win32')throw Error('Install updates through your container or Linux package manager.');
  if(updateState.phase!=='ready'||!updateState.file)throw Error('Download and verify the update first.');
  if(!updateState.verified)throw Error('That release published no checksum, so the installer cannot be vouched for. Download it from the release page yourself instead.');
  // The hash taken during the download describes the bytes that arrived. Between then
  // and this click the file has been sitting on disk, so it is read again here: what
  // runs is the file that still matches, not the file that once did.
  const now=await hashFile(updateState.file).catch(()=>'');
  if(now!==updateState.sha256){
   rmSync(updateState.file,{force:true});
   notifyUpdate({phase:'available',file:'',sha256:'',verified:false,received:0,error:'The downloaded installer changed after it was verified, so it was deleted. Download it again.'});
   throw Error('The downloaded installer changed after it was verified. It was deleted rather than run.');
  }
  // Nothing is fetched at this point, and the NSIS installer still asks before it replaces anything.
  spawn(updateState.file,[],{detached:true,stdio:'ignore'}).unref();
  setTimeout(()=>app.quit(),400);
  return updateState.file;
 });
 // A vision projector cannot be detached at load time (see text-only.ts), so the only honest
 // answer is a second, projector-free entry for LM Studio to index. Both actions are refused
 // while a run is in flight, because either changes what LM Studio lists.
 handle('textOnlyPlan',async(key:string)=>{if(!canManageLocally(settings()))throw Error('Text-only copies require local LM Studio.');const model=(await listModels(settings())).find(m=>m.key===key);if(!model)throw Error('Downloaded model not found: '+key);return planTextOnly(model);});
 handle('makeTextOnly',async(key:string)=>{assertIdle();if(!canManageLocally(settings()))throw Error('Text-only copies require local LM Studio.');const model=(await listModels(settings())).find(m=>m.key===key);if(!model)throw Error('Downloaded model not found: '+key);
  const folder=createTextOnly(planTextOnly(model));
  if(!await awaitIndexed(folder))throw Error(`The copy was made at ${folder}, but LM Studio has not listed it yet. Refresh the model library in a moment; if it never appears, check that folder is inside LM Studio's models directory.`);
  return folder;});
 handle('textOnlyTwins',()=>canManageLocally(settings())?textOnlyTwins():[]);
 handle('removeTextOnly',async(folder:string)=>{assertIdle();if(!canManageLocally(settings()))throw Error('Text-only copies require local LM Studio.');removeTextOnly(folder);await awaitIndexed(folder,undefined,20000,150,false);});
 handle('openData',()=>shell.openPath(dataPath));
 if(isWeb){
  updateState={...updateState,current:app.getVersion()};
  startWebPanel().catch(e=>fatal('The web panel could not start.',e));
  return;
 }
 win=new BrowserWindow({width:1440,height:960,minWidth:1050,minHeight:720,title:'Local Model Bench',icon:path.join(__dirname,'../assets/icon.png'),backgroundColor:'#101416',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
 // Nothing here needs a camera, a microphone, a location, or a USB/serial/HID
 // device, so every request is refused rather than left to Electron's default.
 const ses=win.webContents.session;
 ses.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 ses.setPermissionCheckHandler(()=>false);
 ses.setDevicePermissionHandler(()=>false);
 ses.setDisplayMediaRequestHandler((_request,callback)=>callback({}));
 win.loadFile(path.join(__dirname,'../dist/index.html'));
 win.webContents.once('did-finish-load',()=>{updateState={...updateState,current:app.getVersion()};checkForUpdate(false).catch(()=>{});});
 win.on('close',e=>{const busy=busyWorkers();if(busy.length){e.preventDefault();dialog.showMessageBox(win,{type:'question',title:'Benchmark is running',message:'Cancel the active run and close?',detail:'Completed responses are already saved. The app will stop requests and unload its model before closing.',buttons:['Keep running','Cancel and close'],defaultId:0,cancelId:0}).then(({response})=>{if(response!==1)return;
  // Wait for every worker, not just the first: closing while one is still unloading a model would
  // leave that instance loaded in LM Studio.
  Promise.all(busy.map(w=>new Promise<void>(done=>{w.once('exit',()=>done());w.postMessage('cancel');}))).then(()=>win.close());});}});
});
if(isWeb){
 let stopping=false;
 const stop=()=>{if(stopping)return;stopping=true;Promise.all(busyWorkers().map(w=>new Promise<void>(done=>{w.once('exit',done);w.postMessage('cancel');}))).then(()=>app.quit());};
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
app.on('window-all-closed',()=>app.quit());app.on('will-quit',()=>store?.close());
