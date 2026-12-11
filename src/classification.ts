import type {Sample,TestCase} from './types';

export type ClassificationSpec={labels:string[];positiveLabel?:string;predictionField?:string;version:1};
export type ClassificationResult={
 gold:string;prediction:string|null;outcome:'label'|'invalid'|'truncated'|'failed';jsonValid:boolean|null;version:1;
};

export function parseClassification(test:TestCase,output:string,truncated=false,status:Sample['status']='completed'):ClassificationResult{
 const {labels,predictionField,version}=test.classification!;
 const base={gold:test.answerKey,prediction:null,jsonValid:null,version};
 if(status!=='completed')return {...base,outcome:'failed'};
 if(truncated)return {...base,outcome:'truncated'};
 let value:unknown=output.trim();
 let jsonValid:boolean|null=null;
 if(predictionField){
  try{value=JSON.parse(output);jsonValid=true;}
  catch{return {...base,outcome:'invalid',jsonValid:false};}
  for(const key of predictionField.split('.')){
   value=value!==null&&typeof value==='object'&&Object.hasOwn(value,key)?(value as Record<string,unknown>)[key]:undefined;
  }
 }
 return typeof value==='string'&&labels.includes(value)
  ?{...base,prediction:value,jsonValid,outcome:'label'}
  :{...base,jsonValid,outcome:'invalid'};
}

const ratio=(n:number,d:number)=>d?n/d:null;
export function wilson95(successes:number,total:number){
 if(!total)return null;
 const z=1.95996398454,p=successes/total,scale=1+z*z/total;
 const mid=(p+z*z/(2*total))/scale;
 const radius=z*Math.sqrt((p*(1-p)+z*z/(4*total))/total)/scale;
 return [Math.max(0,mid-radius),Math.min(1,mid+radius)] as const;
}

export function classificationMetrics(samples:Sample[],tests:TestCase[]){
 const spec=tests[0]?.classification;
 if(!spec)return undefined;
 const byId=new Map(tests.map(test=>[test.id,test]));
 const {labels}=spec;
 const index=new Map(labels.map((label,i)=>[label,i]));
 const matrix=labels.map(()=>Array<number>(labels.length+1).fill(0));
 const outcomes={label:0,invalid:0,truncated:0,failed:0};
 const categories=new Map<string,{category:string;correct:number;attempted:number}>();
 let correct=0,jsonValid=0;
 for(const sample of samples){
  const test=byId.get(sample.testId)!;
  const result=sample.objective.classification??parseClassification(test,sample.output,sample.possibleTruncation,sample.status);
  const row=index.get(result.gold)!;
  const column=result.prediction===null?labels.length:index.get(result.prediction)!;
  matrix[row][column]++;
  outcomes[result.outcome]++;
  if(result.jsonValid)jsonValid++;
  const tally=categories.get(test.category)??{category:test.category,correct:0,attempted:0};
  tally.attempted++;
  if(row===column){correct++;tally.correct++;}
  categories.set(test.category,tally);
 }
 const perClass=labels.map((label,i)=>{
  const support=matrix[i].reduce((sum,n)=>sum+n,0),tp=matrix[i][i];
  const fp=matrix.reduce((sum,row)=>sum+row[i],0)-tp,fn=support-tp;
  return {label,support,tp,fp,fn,precision:ratio(tp,tp+fp)??0,recall:ratio(tp,support)??0,f1:ratio(2*tp,2*tp+fp+fn)??0};
 });
 const positive=spec.positiveLabel?perClass[index.get(spec.positiveLabel)!]:undefined;
 const unique=new Set(samples.map(sample=>sample.testId)).size===samples.length;
 return {labels,matrix,outcomes,correct,attempted:samples.length,perClass,
  accuracy:ratio(correct,samples.length),accuracy95:unique?wilson95(correct,samples.length):null,
  macroF1:samples.length?perClass.reduce((sum,c)=>sum+c.f1,0)/labels.length:null,
  weightedF1:ratio(perClass.reduce((sum,c)=>sum+c.f1*c.support,0),samples.length),
  positiveLabel:spec.positiveLabel,fpr:positive?ratio(positive.fp,samples.length-positive.support):null,
  fnr:positive?ratio(positive.fn,positive.support):null,
  structuredValidity:spec.predictionField?{valid:jsonValid,total:samples.length,rate:ratio(jsonValid,samples.length)}:null,
  categories:[...categories.values()].map(c=>({...c,accuracy:c.correct/c.attempted}))};
}

// Resample whole alerts, preserving dependence between repeated attempts on the same alert.
export function pairedClassification(base:Sample[],candidate:Sample[],passed:(sample:Sample)=>boolean){
 const identity=(s:Sample)=>JSON.stringify([s.testId,s.reasoningRepeat??s.wave,s.slot]);
 const baseById=new Map(base.map(sample=>[identity(sample),sample]));
 const clusters=new Map<string,{sum:number;count:number}>();
 let wins=0,losses=0,ties=0;
 for(const sample of candidate){
  const match=baseById.get(identity(sample));
  if(!match)continue;
  const delta=Number(passed(sample))-Number(passed(match));
  if(delta>0)wins++;
  else if(delta<0)losses++;
  else ties++;
  const cluster=clusters.get(sample.testId)??{sum:0,count:0};
  cluster.sum+=delta;
  cluster.count++;
  clusters.set(sample.testId,cluster);
 }
 const pairs=wins+losses+ties,alerts=[...clusters.values()];
 if(!pairs)return null;
 let seed=7321;
 const estimates=alerts.length<2?[]:Array.from({length:2000},()=>{
  let sum=0,count=0;
  for(let i=0;i<alerts.length;i++){
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   const alert=alerts[Math.floor(seed/4294967296*alerts.length)];
   sum+=alert.sum;
   count+=alert.count;
  }
  return sum/count;
 }).sort((a,b)=>a-b);
 return {wins,losses,ties,pairs,alerts:alerts.length,delta:(wins-losses)/pairs,
  delta95:estimates.length?[estimates[49],estimates[1949]] as const:null};
}
