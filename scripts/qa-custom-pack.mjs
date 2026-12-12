import {_electron as electron,chromium} from 'playwright';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const chatRequests=[];
const ids=['fixture-base','fixture-tuned','fixture-third'];
const data=mkdtempSync(path.join(os.tmpdir(),'lmb-dataset-ui-'));
const server=createServer(async(req,res)=>{
 if(req.url==='/v1/models'){
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({data:ids.map(id=>({id}))}));
  return;
 }
 if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
 const chunks=[];
 for await(const part of req)chunks.push(part);
 const input=JSON.parse(Buffer.concat(chunks));
 const prompt=input.messages.at(-1).content;
 if(prompt.includes('Final chat request'))chatRequests.push(input.messages);
 const answer=typeof prompt==='string'&&prompt.includes('Scheduled job')&&input.model!=='fixture-base'?'Non-Attack':'Attack';
 res.setHeader('Content-Type','text/event-stream');
 for(const event of [
  {choices:[{delta:{content:answer},finish_reason:null}]},
  {choices:[{delta:{},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:2,total_tokens:12},timings:{predicted_per_second:(ids.indexOf(input.model)+1)*25}},
 ])res.write('data: '+JSON.stringify(event)+'\n\n');
 res.end('data: [DONE]\n\n');
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
let app,browser,backend,page;
try{
 if(process.argv.includes('--web')){
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const address='http://127.0.0.1:'+port;
  const password='benchmark-ui-fixture';
  backend=spawn(process.execPath,['dist-web/server.cjs'],{env:{...process.env,LMB_HOST:'127.0.0.1',LMB_PORT:String(port),LMB_WEB_TOKEN:password,LMB_DATA_DIR:data},windowsHide:true});
  for(let i=0;i<80;i++){
   if(backend.exitCode!==null)throw Error('Web benchmark app exited.');
   if(await fetch(address+'/healthz').then(response=>response.ok).catch(()=>false))break;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const login=await context.request.post(address+'/login',{form:{token:password},maxRedirects:0});
  assert.equal(login.status(),303);
  page=await context.newPage();
  await page.goto(address);
  await page.waitForFunction(()=>!!window.bench);
 }else{
  app=await electron.launch({args:[process.cwd()],env:{...process.env,LMB_DATA_DIR:data},timeout:20000});
  page=await app.firstWindow();
 }
 page.setDefaultTimeout(12000);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.evaluate(async port=>{
  const settings=(await window.bench.snapshot()).settings;
  await window.bench.saveSettings({...settings,provider:'openai',baseUrl:'http://127.0.0.1:'+port});
 },server.address().port);
 await page.reload();
 await page.locator('nav').getByRole('button',{name:'Benchmarks',exact:true}).click();
 await page.getByRole('button',{name:'Import dataset',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Import dataset'});
 await dialog.getByRole('button',{name:'Paste data'}).click();
 await dialog.getByLabel('Paste CSV, TSV, JSON, or JSONL').fill('prompt\tanswer\nFour minus one\t3');
 await dialog.getByRole('button',{name:'Preview pasted data'}).click();
 await dialog.getByRole('table').waitFor();
 assert.equal(await dialog.getByLabel('Scoring',{exact:true}).inputValue(),'final-number');
 await dialog.locator('input[type=file]').setInputFiles({
  name:'alerts.csv',mimeType:'text/csv',buffer:Buffer.from('Alert text,Label,Domain\nLogin spike,Attack,identity\nScheduled job,Non-Attack,automation\n'),
 });
 await dialog.getByLabel('Prompt',{exact:true}).selectOption('Alert text');
 await dialog.getByRole('table').waitFor();
 assert.equal(await dialog.getByLabel('Scoring',{exact:true}).inputValue(),'classification');
 await dialog.getByText('Track dataset source and split',{exact:true}).click();
 await dialog.getByLabel('Dataset split',{exact:true}).fill('validation');
 await dialog.getByLabel('Source revision or commit').fill('fixture-v1');
 await dialog.getByRole('button',{name:'Save and configure run'}).click();
 await page.getByRole('heading',{name:'Configure a benchmark'}).waitFor();
 for(const id of ids)await page.getByRole('checkbox',{name:new RegExp(id)}).check();
 await page.getByText('Compare Unsloth checkpoints',{exact:true}).click();
 await page.getByRole('button',{name:'Find local checkpoints'}).click();
 await page.getByText(/checkpoints found\./).waitFor();
 const picker=page.locator('details').filter({has:page.getByRole('button',{name:'Find local checkpoints'})});
 await picker.getByLabel(ids[0],{exact:true}).selectOption('@base');
 const options=await picker.getByLabel(ids[1],{exact:true}).locator('option').evaluateAll(nodes=>nodes.map(n=>n.value).filter(id=>id.includes('/checkpoint-')));
 const pair=options.filter(id=>id.split('/')[0]===options[0]?.split('/')[0]).slice(0,2);
 for(const [i,id] of pair.entries())await picker.getByLabel(ids[i+1],{exact:true}).selectOption(id);

 await page.getByRole('button',{name:'Start benchmark',exact:true}).click();
 await waitForSavedRun(page,name=>name.startsWith('alerts'));
 await page.locator('nav').getByRole('button',{name:'Results',exact:true}).click();
 const dashboard=page.getByRole('region',{name:'Benchmark dashboard'});
 await dashboard.getByRole('heading',{name:'Benchmark accuracy',exact:true}).waitFor();
 assert.equal(await dashboard.locator('.bench-bar').count(),6);
 await dashboard.getByText('50.0%',{exact:true}).waitFor();
 assert.equal(await dashboard.getByText('100.0%',{exact:true}).count(),2);
 await dashboard.getByText('75.0 tok/s',{exact:true}).waitFor();
 const first=await page.evaluate(async()=>{
  const s=await window.bench.snapshot();
  return window.bench.getRun(s.runs.find(r=>r.config.name.startsWith('alerts')).id);
 });
 assert.equal(first.checkpointRecords[ids[0]],'base');
 for(const [i,id] of pair.entries())assert.equal(first.checkpointRecords[ids[i+1]].id,id);
 assert.equal(first.datasetRecord.split,'validation');
 assert.equal(first.datasetRecord.revision,'fixture-v1');
 assert.equal(first.datasetRecord.mapping.prompt,'Alert text');
 assert.match(first.datasetRecord.rawFileHash,/^[a-f0-9]{64}$/);
 assert.equal(first.samples.filter(sample=>!sample.warmup).length,6);
 for(const [name,count] of [['Same dataset',2],['Different sample',1]]){
  await page.evaluate(async({config,name,count})=>window.bench.startRun({...config,name,modelKeys:[config.modelKeys[0]],benchmark:{...config.benchmark,count}}),{config:first.config,name,count});
  await waitForSavedRun(page,savedName=>savedName===name);
 }
 const saved=await page.evaluate(async()=>(await window.bench.snapshot()).runs);
 const runPicker=page.getByLabel('Saved run',{exact:true});
 await runPicker.selectOption(first.id);
 await dashboard.getByLabel('Compare with a saved run').selectOption(saved.find(run=>run.config.name==='Same dataset').id);
 await dashboard.getByText(/same questions and scoring rules/i).waitFor();
 await dashboard.getByLabel('Add another saved run').selectOption(saved.find(run=>run.config.name==='Different sample').id);
 await dashboard.getByText(/different questions or scoring rules/i).waitFor();
 assert.equal(await dashboard.locator('.bench-bar').count(),10);
 await dashboard.getByText('Paired changes across saved runs',{exact:true}).click();
 await dashboard.getByText(/2 tied across 2 matched attempts/).waitFor();
 await dashboard.getByText('Questions or scoring rules differ.',{exact:true}).waitFor();
 await page.locator('nav').getByRole('button',{name:'Benchmarks',exact:true}).click();
 await page.getByRole('button',{name:'Import dataset',exact:true}).click();
 const messages=[{role:'system',content:'Apply the policy.'},{role:'user',content:'Earlier question'},{role:'assistant',content:'Earlier answer'},{role:'user',content:'Final chat request'},{role:'assistant',content:'HELD-OUT-REFERENCE'}];
 await dialog.locator('input[type=file]').setInputFiles({name:'chat-fixture.jsonl',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({messages}))});
 await dialog.getByText(/chat roles are preserved/i).waitFor();
 await dialog.getByRole('button',{name:'Save and configure run'}).click();
 await page.getByRole('button',{name:'Start benchmark',exact:true}).click();
 await waitForSavedRun(page,name=>name.startsWith('chat fixture'));
 assert.ok(chatRequests.length);
 for(const sent of chatRequests)assert.deepEqual(sent,messages.slice(0,-1));
 await page.locator('nav').getByRole('button',{name:'Results',exact:true}).click();
 if(process.env.LMB_QA_SCREENSHOT)await dashboard.screenshot({path:process.env.LMB_QA_SCREENSHOT});
 assert.deepEqual(errors,[]);
 console.log('Dataset import, three models, three saved runs, and dashboard coverage passed.');
}catch(error){
 if(page)console.error((await page.locator('body').innerText().catch(()=>'' )).slice(-3500));
 throw error;
}finally{
 await app?.close();
 await browser?.close();
 backend?.kill();
 await new Promise(resolve=>server.close(resolve));
}

async function waitForSavedRun(page,matches){
 for(let attempt=0;attempt<100;attempt++){
  const snapshot=await page.evaluate(()=>window.bench.snapshot());
  if(!snapshot.progress&&snapshot.runs.some(run=>matches(run.config.name)&&run.status==='completed'))return;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 throw Error('Timed out waiting for a completed, saved benchmark.');
}
