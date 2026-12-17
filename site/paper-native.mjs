import {originalPageNumber} from './page-selection.mjs';
import {getPageVisuals} from './paper-visuals.mjs';
const pageDocuments=new Map();
export const nativeQuestionKey=q=>`${q.pdf_page}|${q.section}|${q.question_number}`;
export async function readPaperPage(store,paper,index){
 const page=paper.pages[index];if(!page)throw Error('原頁索引不存在。');
 const cached=await store.get(page.key);if(cached)return cached;
 if(!paper.documentKey)throw Error('原頁暫存遺失。');
 let document=pageDocuments.get(paper.id);
 if(!document){const data=await store.get(paper.documentKey);if(!data)throw Error('原始PDF暫存遺失。');const {PDFDocument}=await import('./vendor/pdf-lib.mjs');document=await PDFDocument.load(data);pageDocuments.clear();pageDocuments.set(paper.id,document);}
 const {PDFDocument}=await import('./vendor/pdf-lib.mjs'),single=await PDFDocument.create();single.addPage((await single.copyPages(document,[page.documentIndex]))[0]);const data=await single.saveAsBase64({dataUri:true});await store.put(page.key,data);return data;
}
export async function nativeDocumentInput(store,paper){
 if(paper.documentKey){const document=await store.get(paper.documentKey);if(!document)throw Error('原始PDF暫存遺失，請先保留文字備份。');return {document,pageNumbers:paper.pages.map((_,i)=>originalPageNumber(paper,i))};}
 // Existing saved per-page PDFs can opt in without re-uploading.
 const {PDFDocument}=await import('./vendor/pdf-lib.mjs'),combined=await PDFDocument.create();
 for(let i=0;i<paper.pages.length;i++){const part=await PDFDocument.load(await readPaperPage(store,paper,i));combined.addPage((await combined.copyPages(part,[0]))[0]);}
 return {document:await combined.saveAsBase64({dataUri:true}),pageNumbers:paper.pages.map((_,i)=>originalPageNumber(paper,i))};
}
export function applyDetection(paper,result,newId=()=>crypto.randomUUID()){
 const changed=[];
 for(const record of result.questions){
  const page=paper.pages.findIndex((_,i)=>originalPageNumber(paper,i)===record.pdf_page);if(page<0)continue;
  const prior=paper.questions.find(q=>q.detection && nativeQuestionKey(q.detection)===nativeQuestionKey(record));
  if(prior?.savedNoteId || prior?.answerOverrides || prior?.input || prior?.candidate)continue;
  const group=record.section.match(/問題\s*([0-9０-９]+)/u);
  const question={id:prior?.id || newId(),detection:record,label:`${record.section} 第${record.question_number ?? '待確認'}題`,section:record.section,groupNumber:group?Number(group[1].normalize('NFKC')):0,number:record.question_number || 0,userAnswer:record.original_answer || 0,correctionAnswer:record.corrected_answer || 0,markEvidence:record.evidence,correctionEvidence:record.evidence,answerSeparation:'clear',markStatus:record.original_answer?'marked':'unclear',answerMarks:[],pages:[page],question:'',context:'',options:['','','',''],uncertainties:[],continuesFromPrevious:false,continuesOnNext:false,savedNoteId:null,input:null,candidate:null,needsExtraction:true};
  if(prior)Object.assign(prior,question);else paper.questions.push(question);changed.push(question);
 }
 for(const number of result.processed_pages){const p=paper.pages.find((_,i)=>originalPageNumber(paper,i)===number);if(p){p.done=true;p.analysisVersion=2;}}
 paper.detectionResult=result;return changed;
}
export function mergeFallback(base,extra){
 const updates=new Map(extra.questions.map(q=>[nativeQuestionKey(q),q]));
 const questions=base.questions.map(q=>q.status==='uncertain'?updates.get(nativeQuestionKey(q)) || q:q);
 for(const q of extra.questions)if(!questions.some(v=>nativeQuestionKey(v)===nativeQuestionKey(q)) && (base.skipped_pages.includes(q.pdf_page) || base.uncertain_questions.some(v=>v.pdf_page===q.pdf_page && v.question_number===null)))questions.push(q);
 return {...base,questions,uncertain_questions:questions.filter(q=>q.status==='uncertain')};
}
export function fallbackHalfIndices(targets){
 const halves=new Set();
 for(const q of targets){
  const text=q.evidence || '';
  // '原答下方有訂正3' describes ink relation, not the page's lower half.
  if(/(?:頁面|本頁|頁)(?:的)?(?:下方|底部)|下半(?:部|頁)|bottom of (?:the )?page/i.test(text))halves.add(1);
  else if(/(?:頁面|本頁|頁)(?:的)?(?:上方|頂部)|上半(?:部|頁)|top of (?:the )?page/i.test(text))halves.add(0);
  else{halves.add(0);halves.add(1);}
 }
 return [...halves];
}
// Explicit user-requested review may include previously "correct" or omitted items.
// It is separate from the automatic one-shot uncertainty fallback.
export async function recheckPaperPages({paper,store,request,save,pageNumbers,prepareVisuals,status=()=>{}}){
 const pages=[...new Set(pageNumbers)];
 if(!pages.length || pages.length>20 || pages.some(n=>!paper.pages.some((_,i)=>originalPageNumber(paper,i)===n)))throw Error('重查只允許已上傳的原檔頁碼，最多20頁。');
 const started=performance.now(),regions=[];
 for(const number of pages){
  status(`準備原檔第 ${number} 頁的彩色作答欄，只重查指定頁…`);
  const index=paper.pages.findIndex((_,i)=>originalPageNumber(paper,i)===number);
  await readPaperPage(store,paper,index);
  const visuals=await getPageVisuals(store,paper.pages[index],prepareVisuals);
  for(const [half,image] of visuals.answerCrops.entries())regions.push({pdf_page:number,image,region:visuals.regions?.[half] || {half}});
 }
 const cropMs=performance.now()-started;
 status('批次重查指定頁的原始與訂正筆色，包含先前判為答對及漏掉的題目…');
 // No previous answer digits or human labels are sent back to the recognizer.
 const extra=await request('api/detect',{pageNumbers:pages,regions,targets:pages.map(pdf_page=>({section:'未確認',question_number:null,pdf_page,evidence:'使用者指出本頁可能有漏題或筆色看反，重新檢查全頁作答欄。'}))});
 const prior=paper.detectionResult || {questions:[],uncertain_questions:[],processed_pages:[],skipped_pages:[]};
 const keys=new Set(extra.questions.map(nativeQuestionKey));
 const missing=prior.questions.filter(q=>pages.includes(q.pdf_page) && !keys.has(nativeQuestionKey(q))).map(q=>({...q,status:'uncertain',evidence:`${q.evidence}；本次重查未找到此題，不能確認先前判定。`}));
 const questions=[...prior.questions.filter(q=>!pages.includes(q.pdf_page)),...extra.questions,...missing];
 const result={questions,uncertain_questions:questions.filter(q=>q.status==='uncertain'),processed_pages:[...new Set([...prior.processed_pages.filter(n=>!pages.includes(n)),...extra.processed_pages])],skipped_pages:[...new Set([...prior.skipped_pages.filter(n=>!pages.includes(n)),...extra.skipped_pages])]};
 (paper.recognitionReviews ||= []).push({pageNumbers:pages,previous:structuredClone(prior),result:extra});
 paper.recognitionReviews=paper.recognitionReviews.slice(-10);
 const metrics=paper.recognitionMetrics ||= {};
 for(const key of ['model_calls','tool_calls','model_ms','parse_ms','input_tokens','output_tokens'])metrics[key]=(metrics[key] || 0)+(extra.metrics?.[key] || 0);
 metrics.crop_ms=(metrics.crop_ms || 0)+cropMs;metrics.total_ms=(metrics.total_ms || 0)+performance.now()-started;
 applyDetection(paper,{...result,metrics:{...metrics}});await save();return paper.detectionResult;
}
export async function runNativeDetection({paper,store,request,save,status=()=>{},stopped=()=>false,prepareVisuals}){
 const metrics=paper.recognitionMetrics ||= {model_calls:0,tool_calls:0,model_ms:0,pdf_load_ms:0,crop_ms:0,parse_ms:0,input_tokens:0,output_tokens:0};
 const add=result=>{for(const key of ['model_calls','tool_calls','model_ms','parse_ms','input_tokens','output_tokens'])metrics[key]+=(result.metrics?.[key] || 0);};
 let result=paper.detectionResult;
 const runStart=performance.now();
 const finish=async value=>{metrics.total_ms=(metrics.total_ms || 0)+performance.now()-runStart;paper.detectionResult={...value,metrics:{...metrics}};await save();return paper.detectionResult;};
 if(!paper.stageAComplete){
  status('直接閱讀原生 PDF，批次辨識作答與訂正記號…');
  if(!paper.nativeBatches){
    const started=performance.now(),input=await nativeDocumentInput(store,paper);metrics.pdf_prepare_ms=(metrics.pdf_prepare_ms || 0)+performance.now()-started;
    const key=paper.documentKey || `document:${paper.id}:native`;if(!paper.documentKey)await store.put(key,input.document);
    paper.nativeBatches=[{key,pageNumbers:input.pageNumbers,done:false}];paper.nativeResults=[];await save();
  }
  while(paper.nativeBatches.some(b=>!b.done) && !stopped()){
    const batch=paper.nativeBatches.find(b=>!b.done),document=await store.get(batch.key);if(!document)throw Error('原生PDF批次暫存遺失。');
    try{
      const part=await request('api/detect',{document,pageNumbers:batch.pageNumbers});add(part);batch.done=true;paper.nativeResults.push(part);
    }catch(error){
      if(!['model_context_limit','model_request_too_large','model_output_limit'].includes(error.code) || batch.pageNumbers.length<2)throw error;
      metrics.rejected_requests=(metrics.rejected_requests || 0)+1;
      status('已超過模型單次限制，只分割未完成範圍；不重送成功批次。');
      const {PDFDocument}=await import('./vendor/pdf-lib.mjs'),source=await PDFDocument.load(document),middle=Math.ceil(batch.pageNumbers.length/2),children=[];
      for(const [from,to] of [[0,middle],[middle,batch.pageNumbers.length]]){
        const subset=await PDFDocument.create();for(const page of await subset.copyPages(source,Array.from({length:to-from},(_,i)=>from+i)))subset.addPage(page);
        const key=`${batch.key}:part:${from}-${to}`;await store.put(key,await subset.saveAsBase64({dataUri:true}));(paper.nativeBatchKeys ||= []).push(key);children.push({key,pageNumbers:batch.pageNumbers.slice(from,to),done:false});
      }
      paper.nativeBatches.splice(paper.nativeBatches.indexOf(batch),1,...children);await save();continue;
    }
    const parts=paper.nativeResults;
    result={questions:parts.flatMap(r=>r.questions),uncertain_questions:parts.flatMap(r=>r.uncertain_questions),processed_pages:[...new Set(parts.flatMap(r=>r.processed_pages))],skipped_pages:[...new Set(parts.flatMap(r=>r.skipped_pages))]};
    applyDetection(paper,result);await save();
  }
  paper.stageAComplete=paper.nativeBatches.every(b=>b.done);await save();
  if(!paper.stageAComplete)return finish(result || {questions:[],uncertain_questions:[],processed_pages:[],skipped_pages:[]});
 }
 if(paper.recognitionMode!=='native-conditional' || paper.fallbackAttempted || stopped())return finish(result);
 const targets=[...result.uncertain_questions];
 for(const page of result.skipped_pages)if(!targets.some(q=>q.pdf_page===page))targets.push({section:'未確認',question_number:null,pdf_page:page,original_answer:null,corrected_answer:null,evidence:'整頁辨識未完成',status:'uncertain'});
 if(!targets.length)return finish(result);
 paper.fallbackAttempted=true;await save(); // At most once, even across reloads/failures.
 status(`只補讀 ${targets.length} 個辨識疑點；已成功題目不重送…`);
 const uncertainPages=[...new Set(targets.map(q=>q.pdf_page))];
 const regions=[],selectedPages=uncertainPages.slice(0,20),started=performance.now();
 paper.fallbackDeferredPages=uncertainPages.slice(20);
 for(const number of selectedPages){
  const index=paper.pages.findIndex((_,i)=>originalPageNumber(paper,i)===number);if(index<0)continue;
  await readPaperPage(store,paper,index);const visuals=await getPageVisuals(store,paper.pages[index],prepareVisuals);
  const halves=fallbackHalfIndices(targets.filter(t=>t.pdf_page===number));
  for(const half of halves)regions.push({pdf_page:number,image:visuals.answerCrops[half],region:visuals.regions?.[half] || {half}});
 }
 metrics.crop_ms+=performance.now()-started;
 if(!regions.length)return finish(result);
 const selected=targets.filter(q=>selectedPages.includes(q.pdf_page));
 const extra=await request('api/detect',{pageNumbers:selectedPages,targets:selected,regions});add(extra);
 result=mergeFallback(result,extra);applyDetection(paper,result);return finish(result);
}
