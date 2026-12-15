// SDK 2.0 targets Zod 3. Keep its schema semantics on patched Zod 4.
// Remove this adapter and the override once upstream supports Zod 4.
import {readFileSync,writeFileSync} from 'node:fs';
const root=new URL('../node_modules/@lmstudio/sdk/',import.meta.url);
const version=JSON.parse(readFileSync(new URL('package.json',root),'utf8')).version;
if(version!=='2.0.0')throw Error('Review Zod compatibility for LM Studio SDK '+version);
for(const ext of ['cjs','mjs']){
 const file=new URL('dist/index.'+ext,root);
 const source=readFileSync(file,'utf8');
 const z=ext==='cjs'?'zod.z':'z';
 const marker='// Local Model Bench: SDK 2.0 Zod 4 compatibility';
 if(source.startsWith(marker))continue;
 let code=source;
 function replace(before,after){
  if(!code.includes(before))throw Error('Unexpected SDK schema: '+before);
  code=code.replaceAll(before,after);
 }
 // Enum keys were optional, and single-argument records used string keys.
 replace(z+'.record(allowableEnvVarKeysSchema,',z+'.partialRecord(allowableEnvVarKeysSchema,');
 for(const value of ['jsonSerializableSchema',z+'.unknown()',z+'.any()',z+'.string()']){
  replace(z+'.record('+value+')',z+'.record('+z+'.string(), '+value+')');
 }
 // Zod 4 function factories no longer act as callback validation schemas.
 replace(z+'.function()',z+".custom(value => typeof value === 'function')");
 replace('return error.errors','return error.issues');
 writeFileSync(file,marker+'\n'+code);
}
