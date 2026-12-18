import {mergeAnswerRecognition} from './original-answer.mjs';
import {parsePageSelection,originalPageNumber,hasPreviousPage} from './page-selection.mjs';
import {gradeQuestion,paperGrades} from './grading.mjs';
export const MAX_PAGES=80;
export const MAX_FILE_BYTES=25*1024*1024;
export const MAX_PAGE_CHARS=5700000;

export function paperReviewComplete(paper) {
  if(!paper?.pages.length || paper.pages.some(page=>!page.done))return false;
  if(paper.recognitionVersion===6 && (!paper.stageAComplete || paper.detectionResult?.skipped_pages?.length || paper.fallbackDeferredPages?.length))return false;
  const grades=paperGrades(paper);
  return ![...grades.wrong,...grades.pending,...grades.unmarked].some(g=>!g.question.savedNoteId) && !paper.questions.some(q=>q.candidate && !q.savedNoteId);
}

export function pendingPage(paper) {
  const key=paper.answerSourceMode==='annotations'?-1:paper.pages.findIndex(page=>page.isAnswerKeyPage && !page.done);
  return key>=0?key:paper.pages.findIndex(page=>!page.done);
}
// Search selected pages from the end. Keep full results so a scanned question page is not billed twice.
export function pendingDiscoveryPage(paper) {
  if(paper.answerKeyMode!=='auto' || (paper.answerKeys || []).length)return -1;
  for(let i=paper.pages.length-1;i>=0;i--)if(!paper.pages[i].done && !paper.pages[i].cachedAnalysis)return i;
  return -1;
}
export function cacheDiscoveredPage(paper,index,result) {
  const page=paper.pages[index];
  page.cachedAnalysis=result;page.usage=result.usage;page.notices=result.notices;page.documentInfo=result.documentInfo || null;
  page.discoveryChecked=true;
  page.detectedAnswerKey=Boolean(result.answerKeys?.length);
  paper.answerKeys=[...(paper.answerKeys || []).filter(k=>k.page!==index),...(result.answerKeys || []).map(k=>({...k,page:index}))];
  paper.answerDiscovery=(paper.answerKeys.length?'found':pendingDiscoveryPage(paper)<0?'not_found':'searching');
}
export function paperQuestionInput(paper,q) {
  const grade=gradeQuestion(paper,q);
  return {...q.input,userAnswer:grade.userAnswer,correctAnswer:grade.correctAnswer,answerSource:grade.answerSource,number:q.input?.number || q.number || '',source:q.input?.source || `${paper.source}；${q.label}；來源頁 ${q.pages.map(p=>originalPageNumber(paper,p)).join('、')}`,
    question:q.input?.question ?? [q.context,q.question].filter(Boolean).join('\n\n'),options:q.input?.options || [...q.options],confirmed:false};
}
export function recordPage(paper,index,result,newId) {
  // This operation runs once per page. A restored completed page is never re-billed automatically.
  if(paper.pages[index].done) throw Error('此頁已辨識，請使用已暫存的結果。');
  for(const q of result.questions) {
    const candidates=paper.questions.filter(v=>v.pages.includes(index-1) && v.number===q.number && v.section===q.section &&
      (v.groupNumber && q.groupNumber?v.groupNumber===q.groupNumber:v.label===q.label));
    const previous=candidates.length===1?candidates[0]:null;
    if(hasPreviousPage(paper,index) && q.continuesFromPrevious && previous?.continuesOnNext && previous.pages.includes(index-1) && !previous.input && !previous.candidate && !previous.savedNoteId && previous.number===q.number && previous.section===q.section) {
      const join=(a,b)=>!a?b:!b || a===b?a:`${a}\n${b}`;
      previous.context=join(previous.context,q.context);
      previous.question=join(previous.question,q.question);
      previous.options=previous.options.map((v,i)=>join(v,q.options[i]));
      previous.uncertainties=[...previous.uncertainties,...q.uncertainties,'跨頁內容已合併，請確認題幹、共用文章與選項沒有重複或遺漏。'];
      if(q.markStatus==='marked') {
        if(previous.markStatus==='marked' && previous.userAnswer!==q.userAnswer){previous.userAnswer=0;previous.markStatus='unclear';previous.markEvidence+='；續頁有不同作答記號：'+q.markEvidence;}
        else if(previous.markStatus==='blank' || !previous.markStatus){previous.userAnswer=q.userAnswer;previous.markStatus=q.markStatus;previous.markEvidence=q.markEvidence;}
      } else if(['multiple','unclear'].includes(q.markStatus)){previous.markStatus='unclear';previous.userAnswer=0;previous.markEvidence+='；續頁疑點：'+q.markEvidence;}
      mergeAnswerRecognition(previous,q);
      previous.pages.push(index);previous.continuesOnNext=q.continuesOnNext;
    } else {
      paper.questions.push({...q,unresolvedContinuation:Boolean(q.continuesFromPrevious),id:newId(),pages:[index],selected:false,savedNoteId:null,input:null,
        uncertainties:[...q.uncertainties,...(q.continuesFromPrevious?['此題從上一頁接續，請確認上下文完整。']:[])]});
    }
  }
  paper.answerKeys=(paper.answerKeys || []).filter(k=>k.page!==index);
  for(const key of result.answerKeys || [])paper.answerKeys.push({...key,page:index});
  delete paper.pages[index].cachedAnalysis;
  paper.pages[index].detectedAnswerKey=Boolean(result.answerKeys?.length);
  paper.pages[index].analysisVersion=2;
  paper.pages[index].done=true;
  paper.pages[index].notices=result.notices;
  paper.pages[index].usage=result.usage;
  paper.pages[index].documentInfo=result.documentInfo || null;
  paper.pages[index].recognitionVersion=result.recognitionVersion || null;
  paper.pages[index].visualVersion=result.visualVersion || null;
}

export async function preparePaper(files,source,savePage,progress,PDFDocumentOverride,pageSelection='',answerKeySelection='',answerSourceMode='annotations',recognitionMode='legacy') {
  if(!['annotations','answer_key'].includes(answerSourceMode))throw Error('正解來源格式不正確。');
  if(!source.trim()) throw Error('請填試卷名稱／回次，未註記請明寫。');
  if(!files.length) throw Error('請選擇一份 PDF 或多張依序排列的頁面照片。');
  if(files.length>MAX_PAGES || files.reduce((n,f)=>n+f.size,0)>MAX_FILE_BYTES) throw Error('每份最多 80 頁，總檔案大小最多 25 MB。');
  const pdfs=files.filter(f=>f.type==='application/pdf' || /\.pdf$/i.test(f.name));
  if(pdfs.length && files.length!==1) throw Error('一次選一份 PDF，或只選頁面照片；請勿混合。');
  const started=performance.now();
  const id=crypto.randomUUID(),pages=[];
  let answerKeyNumbers=[],totalPages=files.length;
  const chooseKeys=total=>answerSourceMode==='answer_key' && answerKeySelection.trim()?parsePageSelection(answerKeySelection,total):[];
  const put=async(data,name,originalPageNumber)=>{
    if(data.length>MAX_PAGE_CHARS) throw Error(`${name} 拆分後超過 4 MB，請壓縮 PDF 或改用頁面照片。`);
    const key=`page:${id}:${pages.length}`;
    await savePage(key,data);pages.push({key,name,originalPageNumber,isAnswerKeyPage:answerKeyNumbers.includes(originalPageNumber),done:false,notices:[]});progress?.(pages.length);
  };
  if(pdfs.length) {
    const PDFDocument=PDFDocumentOverride || (await import('./vendor/pdf-lib.mjs')).PDFDocument;
    let pdf;const originalBytes=await pdfs[0].arrayBuffer();
    try {pdf=await PDFDocument.load(originalBytes);}catch {throw Error('無法開啟 PDF；請使用未加密、沒有密碼的標準 PDF。');}
    if(pdf.getPageCount()>MAX_PAGES || !pdf.getPageCount()) throw Error('PDF 須包含 1–80 頁。');
    totalPages=pdf.getPageCount();
    const selected=parsePageSelection(pageSelection,totalPages);
    answerKeyNumbers=chooseKeys(pdf.getPageCount());
    if(answerKeyNumbers.some(n=>!selected.includes(n)))throw Error(`答案表指定為原檔第 ${answerKeyNumbers.join('、')} 頁，請將它加入要分析的 PDF 頁碼，或修改答案表頁碼。`);
    if(answerSourceMode==='annotations' && recognitionMode!=='legacy'){
      let document;
      if(selected.length===totalPages){let binary='';const bytes=new Uint8Array(originalBytes);for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));document=`data:application/pdf;base64,${btoa(binary)}`;}
      else {const subset=await PDFDocument.create();for(const page of await subset.copyPages(pdf,selected.map(n=>n-1)))subset.addPage(page);document=await subset.saveAsBase64({dataUri:true});}
      const documentKey=`document:${id}`;await savePage(documentKey,document);
      for(const [index,number] of selected.entries())pages.push({key:`page:${id}:${index}`,name:`${pdfs[0].name} · 第 ${number} 頁`,originalPageNumber:number,documentIndex:index,done:false,notices:[]});
      return {id,totalPages,documentKey,recognitionMode,recognitionVersion:6,answerSourceMode,answerKeyMode:'none',pageSelection:pageSelection.trim(),source:source.trim(),name:pdfs[0].name,pages,questions:[],answerKeys:[],analysisVersion:2,recognitionMetrics:{pdf_load_ms:performance.now()-started,model_calls:0,tool_calls:0,crop_ms:0,model_ms:0,parse_ms:0,input_tokens:0,output_tokens:0},createdAt:new Date().toISOString()};
    }
    for(const number of selected) {
      const i=number-1;
      const page=await PDFDocument.create();
      const [copy]=await page.copyPages(pdf,[i]);page.addPage(copy);
      await put(await page.saveAsBase64({dataUri:true}),`${pdfs[0].name} · 第 ${number} 頁`,number);
    }
  } else {
    if(pageSelection.trim())throw Error('頁碼範圍僅適用於 PDF；照片請直接選取要分析的檔案。');
    answerKeyNumbers=chooseKeys(files.length);
    for(const file of files) {
      if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>4*1024*1024) throw Error('頁面照片須為 4 MB 以下 PNG、JPEG 或 WebP。');
      const bytes=new Uint8Array(await file.arrayBuffer());
      // Chunk before btoa to avoid overflowing the argument stack for full-page photos.
      let binary='';for(let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
      await put(`data:${file.type};base64,${btoa(binary)}`,file.name,pages.length+1);
    }
  }
  return {id,totalPages,recognitionVersion:5,answerSourceMode,answerKeyMode:answerSourceMode==='annotations'?'none':answerKeySelection.trim()?'manual':'auto',answerDiscovery:'pending',pageSelection:pageSelection.trim(),source:source.trim(),name:files.map(f=>f.name).join('、'),pages,questions:[],answerKeys:[],analysisVersion:2,createdAt:new Date().toISOString()};
}
