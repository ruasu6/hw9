import {scoreRecognition} from './recognition-metrics.mjs';
import {fallbackHalfIndices} from '../site/paper-native.mjs';
// Explicitly opt in: node --env-file=.env scripts/benchmark-recognition.mjs --live PDF TRUTH_JSON REPORT_JSON
// Truth is only read by score(), never passed to a model or a prompt.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {PDFDocument} from '../site/vendor/pdf-lib.mjs';
import {prepareRecognitionVisuals} from '../site/paper-visuals.mjs';
import {splitPaperPage} from '../server/paper.mjs';
import {detectDocument} from '../server/detection.mjs';
import {callModel,modelConfig} from '../server/model.mjs';
import {gradeQuestion} from '../site/grading.mjs';
import {createCanvas} from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const [flag,input,truthPath,reportPath]=process.argv.slice(2);
if(flag!=='--live' || !input || !truthPath || !reportPath)throw Error('Requires --live PDF TRUTH_JSON REPORT_JSON; makes paid model calls.');
const config=modelConfig();console.log(JSON.stringify({event:'start',provider:config.provider,model:config.model}));
const truth=JSON.parse(await readFile(truthPath,'utf8')),pages=truth.pages;
let report={created_at:new Date().toISOString(),provider:config.provider,model:config.model,pages,notes:['One sequential live run per variant; not a statistically stable latency estimate.','Ground truth is held out from all model requests.','Tool calls means LLM function/tool calls, not local PDF/canvas function invocations.'],variants:[]};
if(process.env.BENCHMARK_RESUME_BASELINE==='1'){const previous=JSON.parse(await readFile(reportPath,'utf8'));report.variants=previous.variants.filter(v=>v.mode==='A_existing_crop' || process.env.BENCHMARK_REUSE_C_NATIVE==='1' && v.mode==='B_native_pdf');report.notes.push('Baseline A reused from its live run; B/C rerun after correcting uncertainty preservation in validation.');}
const persist=async()=>{await mkdir(dirname(reportPath),{recursive:true});await writeFile(reportPath,JSON.stringify(report,null,2));};
const score=items=>scoreRecognition(items,truth);
const start=performance.now(),original=await readFile(input),doc=await PDFDocument.load(original),loadMs=performance.now()-start;
const packStart=performance.now(),combined=await PDFDocument.create(),single=[];
for(const number of pages){const one=await PDFDocument.create();one.addPage((await one.copyPages(doc,[number-1]))[0]);single.push(await one.saveAsBase64({dataUri:true}));combined.addPage((await combined.copyPages(doc,[number-1]))[0]);}
const document=await combined.saveAsBase64({dataUri:true}),packMs=performance.now()-packStart;
const measuredModel=state=>async(payload,options)=>{state.model_calls++;const t=performance.now();try{const r=await callModel(payload,options);await writeFile(`/private/tmp/n2-live-${Date.now()}-response.json`,JSON.stringify(r));state.model_ms+=performance.now()-t;state.input_tokens+=r.usage?.input_tokens || 0;state.output_tokens+=r.usage?.output_tokens || 0;return r;}catch(error){state.model_ms+=performance.now()-t;throw error;}};
const seed=()=>({model_calls:0,tool_calls:0,local_render_calls:0,model_ms:0,input_tokens:0,output_tokens:0,pdf_load_ms:loadMs,pdf_prepare_ms:packMs,crop_ms:0,result_ms:0});
for(const mode of ['A_existing_crop','B_native_pdf','C_native_conditional']){
 if(report.variants.some(v=>v.mode===mode))continue;
 const state=seed(),t=performance.now();let items=[],rawResult;
 try{
  if(mode==='A_existing_crop'){
   const visuals=[];for(const data of single){const c=performance.now();visuals.push(await prepareRecognitionVisuals(data,{getPdfLibrary:async()=>pdfjs,createCanvas}));state.crop_ms+=performance.now()-c;state.local_render_calls++;}
   for(let i=0;i<pages.length;i++){
    console.log(JSON.stringify({event:'request',mode,page:pages[i]}));
    const result=await splitPaperPage({page:visuals[i].fullPage,previousPage:i && pages[i-1]===pages[i]-1?visuals[i-1].fullPage:undefined,pageNumber:pages[i],answerSourceMode:'annotations',answerCrops:visuals[i].answerCrops,documentContext:{totalPages:doc.getPageCount(),selectedPages:pages,markingObservations:[]}},measuredModel(state));
    const r=performance.now();for(const q of result.questions){const g=gradeQuestion({answerSourceMode:'annotations',pages:pages.map(n=>({originalPageNumber:n}))},{...q,pages:[i]});items.push({pdf_page:pages[i],question_number:q.number,status:g.status==='wrong'?'corrected_wrong':g.status==='correct'?'correct':'uncertain'});}state.result_ms+=performance.now()-r;
   }
  }else{
   console.log(JSON.stringify({event:'request',mode,pages}));
   if(process.env.BENCHMARK_REUSE_C_NATIVE==='1' && mode==='C_native_conditional'){
    rawResult=JSON.parse(await readFile('/private/tmp/n2-C_native_conditional-response.json','utf8')).rawResult;
    for(const key of ['model_calls','input_tokens','output_tokens','model_ms'])state[key]=rawResult.metrics[key] || 0;
    state.reused_native_ms=rawResult.metrics.model_ms;
    report.notes.push('Final C reuses its recorded native pass; a new single fallback was measured after fixing half selection. Total includes measured native latency.');
   }else rawResult=await detectDocument({document,pageNumbers:pages},measuredModel(state));state.result_ms+=rawResult.metrics.parse_ms;items=rawResult.questions;
   if(mode==='C_native_conditional' && rawResult.uncertain_questions.length){
    const targets=rawResult.uncertain_questions,regions=[];
    for(const number of [...new Set(targets.map(q=>q.pdf_page))]){
     const c=performance.now();const v=await prepareRecognitionVisuals(single[pages.indexOf(number)],{getPdfLibrary:async()=>pdfjs,createCanvas});state.crop_ms+=performance.now()-c;state.local_render_calls++;
     // Only uncertain pages; choose the half named by visible evidence, otherwise both.
     const local=targets.filter(q=>q.pdf_page===number),halves=fallbackHalfIndices(local);
     for(const i of halves)regions.push({pdf_page:number,image:v.answerCrops[i],region:v.regions[i]});
    }
    console.log(JSON.stringify({event:'fallback',mode,targets:targets.length,regions:regions.length}));
    const extra=await detectDocument({pageNumbers:[...new Set(targets.map(q=>q.pdf_page))],targets,regions},measuredModel(state));
    const replacements=new Map(extra.questions.map(q=>[`${q.pdf_page}|${q.section}|${q.question_number}`,q]));
    items=items.map(q=>q.status==='uncertain'?(replacements.get(`${q.pdf_page}|${q.section}|${q.question_number}`) || q):q);
   }
  }
  report.variants.push({mode,...state,total_ms:performance.now()-t+loadMs+packMs+(state.reused_native_ms || 0),...score(items),status:'completed'});
  await writeFile(`/private/tmp/n2-${mode}-response.json`,JSON.stringify({items,rawResult},null,2));
 }catch(error){report.variants.push({mode,...state,total_ms:performance.now()-t+loadMs+packMs+(state.reused_native_ms || 0),status:'failed',error:error.message});}
 await persist();console.log(JSON.stringify({event:'finished',...report.variants.at(-1)}));
}
