import {reasoningComparisonReport} from './reasoning-report';
import type {Run} from '../src/types';
import {benchmarkPairs,benchmarkRows,describeMeta,scoreBands} from '../src/benchmarks';
const pct=(value:number|null)=>value===null?'unavailable':(100*value).toFixed(2)+'%';

function classificationReport(run:Run){
 const scores=benchmarkRows(run).flatMap(row=>{
  const m=row.labelMetrics;
  if(!m)return [];
  return [[
   `## Classification metrics for ${row.key} | concurrency ${row.concurrency} | ${row.mtp} | ${row.reasoningSettingLabel??'default'}`,
   `Accuracy ${pct(m.accuracy)} (${m.correct}/${m.attempted}), Wilson 95% interval ${m.accuracy95?.map(pct).join(' to ')??'unavailable'}`,
   `Macro-F1 ${pct(m.macroF1)}, weighted F1 ${pct(m.weightedF1)}`,
   `Invalid ${m.outcomes.invalid}, truncated ${m.outcomes.truncated}, request failures ${m.outcomes.failed}`,
   m.positiveLabel?`Positive label ${m.positiveLabel}, FPR ${pct(m.fpr)}, FNR ${pct(m.fnr)}`:'',
   m.structuredValidity?`Valid JSON ${m.structuredValidity.valid}/${m.structuredValidity.total} (${pct(m.structuredValidity.rate)})`:'',
   ...m.perClass.map(c=>`${c.label} | support ${c.support} | precision ${pct(c.precision)} | recall ${pct(c.recall)} | F1 ${pct(c.f1)}`),
   `Confusion matrix (gold rows, prediction columns): ${JSON.stringify({labels:m.labels,finalColumn:'No valid prediction',counts:m.matrix})}`,
   ...m.categories.map(c=>`${c.category} | category accuracy ${pct(c.accuracy)} (${c.correct}/${c.attempted})`),
  ].filter(Boolean).join('\n')];
 });
 const pairs=benchmarkPairs(run).map(p=>`${p.candidate} vs. ${p.base} | concurrency ${p.concurrency} | ${p.mtp} | ${p.setting??'default'} | ${(p.delta*100).toFixed(2)} percentage points | 95% paired alert-bootstrap interval ${p.delta95?.map(pct).join(' to ')??'unavailable'} | ${p.wins} wins, ${p.losses} losses and ${p.ties} ties`);
 return [...scores,...pairs].map(line=>'\n\n'+line).join('');
}

import {packRuns} from '../src/benchmarks';
export function benchmarkReport(run:Run):string{
 const parts=packRuns(run);
 if(parts.length>1)return parts.map(benchmarkReport).join('\n\n');
 const test=run.tests.find(t=>t.benchmark);const meta=test?.benchmark;if(!meta)return '';
 // An imported pack names its tests "<pack> · <item id>", so the part before the first
 // separator is the pack's own name - the only copy of it a saved run still holds.
 const d=describeMeta(meta,test?.name.split(' · ')[0]);
 const comparison=reasoningComparisonReport(run);
 return (comparison?comparison+'\n':'')+`${d.name} — benchmark meaning\n\n${d.meaning}\n\n${d.limit}\n\n${d.protocol} These are local adapted scores, not official leaderboard scores.\n\nScore = passed / attempted responses × 100. Failures count as misses. Warm-ups excluded. Duplicate slots keep their first recorded response and mark the run provisional. Missing and unexpected slots also mark the run provisional. Repeated attempts are not distinct questions.\n\n`+benchmarkRows(run).map(r=>`${r.key}${r.reasoningSettingLabel?' | '+r.reasoningSettingLabel:''} | ${r.mtp} | concurrency ${r.concurrency} | ${r.score?.toFixed(1)??'No score'} / 100 | ${r.passed}/${r.attempted} passed | ${r.expected===null?(run.config.retryOf?'retry subset':'duration-based run'):r.expected+' planned'} | average output tokens ${r.efficiency.averageOutput?.toFixed(2)??'unavailable'} | correct/1,000 output tokens ${r.efficiency.correctPerThousandOutput?.toFixed(2)??'unavailable'} | correct/1,000 total tokens ${r.efficiency.correctPerThousandTotal?.toFixed(2)??'unavailable'} | usage coverage ${r.efficiency.reported}/${r.attempted} | ${r.classification?`accuracy ${r.classification.accuracy?.toFixed(2)??'—'}% | macro-F1 (6 categories) ${r.classification.macroF1?.toFixed(2)??'—'}% | ${r.classification.labelsWithSupport}/6 categories represented | ${r.classification.invalid} invalid/failed | `:''} ${r.uniqueQuestions} distinct questions | ${r.missingQuestions??'unavailable'} unattempted questions | ${r.missing??'unavailable'} missing | ${r.duplicates} duplicate | ${r.unexpected} unexpected | ${r.failed} failures | ${r.truncated} output limits | ${r.provisional?'PROVISIONAL':'complete'}`).join('\n')+benchmarkRows(run).filter(r=>r.infrastructure).map(r=>'\n\nInfrastructure domain breakdown for '+r.key+' (concurrency '+r.concurrency+', '+r.mtp+'):\n'+r.infrastructure!.represented+'/18 domains represented; selected-domain macro accuracy '+(r.infrastructure!.macroAccuracy?.toFixed(2)??'—')+'%. Unattempted selected domains score zero.\n'+r.infrastructure!.domains.map(d=>d.domain+': '+d.passed+'/'+d.attempted+' passed; '+d.distinct+'/'+d.selected+' distinct/selected; accuracy '+(d.score?.toFixed(2)??'—')+'%').join('\n')).join('')+benchmarkRows(run).filter(r=>r.classification).map(r=>'\n\nCategory breakdown for '+r.key+' (concurrency '+r.concurrency+', '+r.mtp+'):\n'+r.classification!.perCategory.map(c=>`${c.genre}: ${c.tp}/${c.support} correct; F1 ${(c.f1*100).toFixed(2)}%`).join('\n')+'\nConfusion matrix (gold rows, predicted columns, category order 1–6; invalid responses excluded from matrix but counted as misses):\n'+JSON.stringify(r.classification!.confusion)).join('') + classificationReport(run)+'\n\nPlain-English guide (not official ability cutoffs):\n'+scoreBands.map(b=>`${b.label}: ${b.title}. ${b.text}`).join('\n')+`\n\nSmall samples and small differences require caution.\nDataset record: ${JSON.stringify(run.datasetRecord??null)}\nSelected item IDs: ${JSON.stringify(run.tests.flatMap(t=>t.benchmark?[t.benchmark.itemId]:[]))}\nDataset SHA-256: ${meta.datasetHash}\nRaw file SHA-256: ${meta.rawFileHash??'unavailable'}\nProtocol: ${meta.protocol}\n\nRun settings:\n${JSON.stringify(run.config,null,2)}\n`;
}
