import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from '../site/vendor/pdf-lib.mjs';
import {preparePaper} from '../site/paper-core.mjs';
import {runNativeDetection,applyDetection,mergeFallback,nativeDocumentInput,readPaperPage,fallbackHalfIndices} from '../site/paper-native.mjs';
import {detectDocument,validateDetection,detectionSchema} from '../server/detection.mjs';
import {extractQuestions} from '../server/extract-questions.mjs';
import {gradeQuestion} from '../site/grading.mjs';
import {claudeRequest} from '../server/model.mjs';
import {scoreRecognition} from '../scripts/recognition-metrics.mjs';
const pdf='data:application/pdf;base64,YQ==',image='data:image/jpeg;base64,YQ==';
const row=(overrides={})=>({section:'言語知識・問題7',question_number:31,original_answer:3,corrected_answer:4,pdf_page:8,evidence:'題號31左側深藍3、紅筆4',status:'corrected_wrong',...overrides});
const response=(questions=[row()])=>({questions,uncertain_questions:questions.filter(q=>q.status==='uncertain'),processed_pages:[8,9],skipped_pages:[],metrics:{model_calls:1,tool_calls:0,input_tokens:10,output_tokens:20,model_ms:30,parse_ms:0}});
const memory=()=>{const data=new Map();return {data,get:async k=>data.get(k),put:async(k,v)=>data.set(k,structuredClone(v))};};
const state=()=>({id:'doc',recognitionVersion:6,recognitionMode:'native-conditional',documentKey:'doc',questions:[],pages:[{key:'p8',originalPageNumber:8,documentIndex:0},{key:'p9',originalPageNumber:9,documentIndex:1}]});
test('原生PDF上傳保留完整原始bytes；不拆單頁、不渲染，只保存一份文件',async()=>{
 const p=await PDFDocument.create();p.addPage();p.addPage();const bytes=await p.save(),store=memory();
 const paper=await preparePaper([new File([bytes],'two.pdf',{type:'application/pdf'})],'N2',store.put,null,PDFDocument,'','','annotations','native-conditional');
 assert.equal(store.data.size,1);assert.equal(paper.pages.length,2);assert.equal(paper.recognitionVersion,6);assert.equal(paper.pages[0].documentIndex,0);
 assert.equal((await store.get(paper.documentKey)).split(',')[1],Buffer.from(bytes).toString('base64'));
 const single=await readPaperPage(store,paper,1);assert.equal((await PDFDocument.load(single)).getPageCount(),1);assert.equal(store.data.size,2);
});
test('選頁仍只傳選中頁面，原檔頁碼與文件索引分開',async()=>{
 const p=await PDFDocument.create();for(let i=0;i<4;i++)p.addPage([300+i,400]);const store=memory();
 const paper=await preparePaper([new File([await p.save()],'four.pdf',{type:'application/pdf'})],'N2',store.put,null,PDFDocument,'2,4','','annotations','native-conditional');
 const input=await nativeDocumentInput(store,paper);assert.deepEqual(input.pageNumbers,[2,4]);assert.equal((await PDFDocument.load(input.document)).getPageCount(),2);assert.equal(store.data.size,1);
});
test('Stage A 一次傳原生document兩頁，不帶圖片、題幹、翻譯、工具',async()=>{
 let calls=0;const result=await detectDocument({document:pdf,pageNumbers:[8,9]},async payload=>{
  calls++;const body=claudeRequest(payload,'test');assert.equal(body.messages[0].content.filter(b=>b.type==='document').length,1);assert.equal(body.messages[0].content.filter(b=>b.type==='image').length,0);assert(!body.tools);
  assert.deepEqual(Object.keys(detectionSchema.properties.questions.items.properties),['section','question_number','original_answer','corrected_answer','pdf_page','evidence','status']);
  return {output:[{content:[{type:'output_text',text:JSON.stringify(response())}]}],usage:{input_tokens:10,output_tokens:20}};
 });assert.equal(calls,1);assert.equal(result.metrics.tool_calls,0);assert.equal(result.questions[0].status,'corrected_wrong');
});
test('uncertain 不因有兩個數字被升格；null保持未知，顏色證據顛倒則待確認',()=>{
 const r=validateDetection(response([row({status:'uncertain'})]),[8,9]);assert.equal(r.questions[0].status,'uncertain');
 const reversed=validateDetection(response([row({original_answer:4,corrected_answer:3})]),[8,9]);assert.equal(reversed.questions[0].status,'uncertain');
 const missing=validateDetection(response([row({corrected_answer:null})]),[8,9]);assert.equal(missing.questions[0].status,'uncertain');assert.equal(missing.questions[0].corrected_answer,null);
 assert.throws(()=>validateDetection(response([row({original_answer:0})]),[8,9]));
});
test('同題號不同聽解大題不合併，未知頁與處理狀態不得猜',()=>{
 const r=validateDetection(response([row({section:'聽解・問題1',question_number:1}),row({section:'聽解・問題2',question_number:1})]),[8,9]);assert.equal(r.questions.length,2);
 assert.throws(()=>validateDetection(response([row({pdf_page:10})]),[8,9]));
 const skipped=validateDetection({...response(),processed_pages:[9],skipped_pages:[8]},[8,9]);assert.equal(skipped.questions[0].status,'uncertain');
});
test('無疑點不載入裁切，恢復也不重送模型',async()=>{
 const paper=state(),store=memory();await store.put('doc',pdf);let calls=0,renders=0;
 const options={paper,store,save:async()=>{},request:async()=>{calls++;return response();},prepareVisuals:async()=>{renders++;}};
 await runNativeDetection(options);await runNativeDetection(options);assert.equal(calls,1);assert.equal(renders,0);assert.equal(paper.questions[0].needsExtraction,true);
 const grade=gradeQuestion(paper,paper.questions[0]);assert.equal(grade.status,'wrong');assert.equal(grade.draftReady,false);assert.equal(grade.canExtract,true);
});
test('只補讀疑點頁、只呼叫一次備援，成功題目不被覆寫',async()=>{
 const paper=state(),store=memory();await store.put('doc',pdf);await store.put('p8',image);await store.put('p9',image);
 const uncertain=row({status:'uncertain',original_answer:null,corrected_answer:null,evidence:'頁面上方筆跡不清楚'}),correct=row({question_number:32,original_answer:1,corrected_answer:null,status:'correct'});
 let calls=0,renders=0;const request=async(path,data)=>{calls++;if(calls===1)return response([uncertain,correct]);assert.equal(data.targets.length,1);assert.deepEqual(data.pageNumbers,[8]);assert.equal(data.regions.length,1);return {...response([row()]),processed_pages:[8]};};
 const options={paper,store,save:async()=>{},request,prepareVisuals:async()=>{renders++;return {version:1,fullPage:image,answerCrops:[image,image],regions:[{half:0},{half:1}]};}};
 await runNativeDetection(options);await runNativeDetection(options);assert.equal(calls,2);assert.equal(renders,1);assert.equal(paper.fallbackAttempted,true);assert.equal(paper.questions.find(q=>q.number===32).detection.status,'correct');
});
test('備援失敗後恢復不重送；只根據明確頁面位置選半部，不誤讀「原答下方」',async()=>{
 assert.deepEqual(fallbackHalfIndices([row({evidence:'原答下方有紅筆數字，無法確定'})]),[0,1]);assert.deepEqual(fallbackHalfIndices([row({evidence:'頁面下方的數字模糊'})]),[1]);
 const paper=state(),store=memory();await store.put('doc',pdf);await store.put('p8',image);let calls=0;
 const opts={paper,store,save:async()=>{},prepareVisuals:async()=>({version:1,fullPage:image,answerCrops:[image,image]}),request:async()=>{calls++;if(calls===1)return response([row({status:'uncertain'})]);throw Error('failure');}};
 await assert.rejects(runNativeDetection(opts));await runNativeDetection(opts);assert.equal(calls,2);
});
test('備援結果不能更改已成功題，已保存筆記與人工修正保留',()=>{
 const base=response([row({question_number:32,status:'correct',original_answer:1,corrected_answer:null}),row({status:'uncertain'})]);
 const merged=mergeFallback(base,response([row({question_number:32}),row()]));assert.equal(merged.questions[0].status,'correct');
 const paper=state();applyDetection(paper,response(),()=> 'id');paper.questions[0].savedNoteId='keep';applyDetection(paper,response([row({original_answer:2})]));assert.equal(paper.questions[0].detection.original_answer,3);
});
test('只擷取已指定錯題文字，回傳不允許覆寫答案或擷取其他題',async()=>{
 const extracted={section:'言語知識・問題7',question_number:31,pdf_page:8,question:'題幹',context:'文章',options:['a','b','c','d'],source_pages:[8]};
 const model=async payload=>{assert(!Object.hasOwn(payload.text.format.schema.properties.questions.items.properties,'original_answer'));assert.match(payload.instructions,/不讀作答/);return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[extracted],notices:[]})}]}]};};
 const result=await extractQuestions({document:pdf,pageNumbers:[8,9],targets:[row()]},model);assert.equal(result.questions[0].question,'題幹');
 await assert.rejects(extractQuestions({document:pdf,pageNumbers:[8,9],targets:[row({question_number:99})]},model),/目標不符/);
});
test('評估以人工標註計分，待確認算漏判，沒有預測時Precision不捏造為100%',()=>{
 const truth={questions:[{pdf_page:8,question_number:31,wrong:true},{pdf_page:8,question_number:32,wrong:false}]};
 const score=scoreRecognition([row({status:'uncertain'}),row({question_number:32,status:'correct'})],truth);assert.equal(score.recall,0);assert.equal(score.precision,null);assert.equal(score.uncertain_questions,1);
});
test('只有明確模型限制才分批；續作只送未成功子批次，不裁切不重送成功頁',async()=>{
 const p=await PDFDocument.create();p.addPage();p.addPage();const store=memory(),paper=state();paper.recognitionMode='native';await store.put('doc',await p.saveAsBase64({dataUri:true}));
 const pages=[],save=async()=>{};let failed=false;
 const request=async(path,input)=>{pages.push(input.pageNumbers);if(input.pageNumbers.length===2){const e=Error('context');e.code='model_context_limit';throw e;}if(input.pageNumbers[0]===9 && !failed){failed=true;throw Error('network');}return {...response([row({pdf_page:input.pageNumbers[0]})]),processed_pages:input.pageNumbers};};
 await assert.rejects(runNativeDetection({paper,store,request,save}),/network/);assert.equal(paper.stageAComplete,undefined);
 await runNativeDetection({paper,store,request,save});assert.deepEqual(pages,[[8,9],[8],[9],[9]]);assert.equal(paper.stageAComplete,true);assert.equal(paper.nativeBatchKeys.length,2);
});
test('一般API錯誤不自動分批、不重試，避免付費循環',async()=>{
 const paper=state(),store=memory();await store.put('doc',pdf);let calls=0;
 await assert.rejects(runNativeDetection({paper,store,save:async()=>{},request:async()=>{calls++;throw Error('invalid_request');}}));assert.equal(calls,1);assert.equal(paper.nativeBatches.length,1);
});

test('人工確認原生錯題後，未擷取題幹仍列錯題並可進入擷取，不因空白原文漏列',()=>{
 const paper={...state(),answerSourceMode:'annotations'};applyDetection(paper,response());
 const q=paper.questions[0];q.answerOverrides={userAnswer:4,correctAnswer:3};
 const grade=gradeQuestion(paper,q);assert.equal(grade.status,'wrong');assert.equal(grade.canExtract,true);assert.equal(grade.draftReady,false);
 assert.equal(grade.userAnswer,4);assert.equal(grade.correctAnswer,3);
 q.answerOverrides={userAnswer:4,correctAnswer:4};assert.equal(gradeQuestion(paper,q).status,'correct');
});
test('使用者指定頁重查能找回先前答對或漏掉的題目，不傳人工答案，保存備份及人工修正',async()=>{
 const {recheckPaperPages}=await import('../site/paper-native.mjs');
 const paper=state(),store=memory();await store.put('p8',image);await store.put('p9',image);
 const old=row({question_number:37,pdf_page:9,original_answer:3,corrected_answer:null,status:'correct',evidence:'深藍3，未見訂正'});
 const keep=row({question_number:31,pdf_page:8}),manual=row({question_number:38,pdf_page:9,original_answer:2,corrected_answer:4,evidence:'深藍2、紅4'});
 applyDetection(paper,response([old,keep,manual]));paper.questions.find(q=>q.number===38).answerOverrides={userAnswer:4,correctAnswer:2};
 let calls=0,renders=0,saves=0;
 const options={paper,store,pageNumbers:[9],save:async()=>{saves++;},prepareVisuals:async()=>{renders++;return {version:1,fullPage:image,answerCrops:[image,image]};},request:async(path,data)=>{
  calls++;assert.equal(path,'api/detect');assert.deepEqual(data.pageNumbers,[9]);assert.equal(data.targets[0].question_number,null);assert(!JSON.stringify(data.targets).includes('original_answer'));assert.equal(data.regions.length,2);
  return {...response([row({question_number:37,pdf_page:9,original_answer:3,corrected_answer:1,evidence:'深藍3、紅1'}),row({question_number:38,pdf_page:9,original_answer:4,corrected_answer:2,evidence:'深藍4、紅2'}),row({question_number:39,pdf_page:9,original_answer:1,corrected_answer:null,status:'correct',evidence:'深藍1'})]),processed_pages:[9]};
 }};
 await recheckPaperPages(options);
 assert.equal(calls,1);assert.equal(renders,1);assert.equal(saves,1);assert.equal(paper.questions.find(q=>q.number===37).detection.status,'corrected_wrong');assert(paper.questions.find(q=>q.number===39));
 assert.deepEqual(paper.questions.find(q=>q.number===38).answerOverrides,{userAnswer:4,correctAnswer:2});assert.equal(paper.recognitionReviews[0].previous.questions[0].status,'correct');
 assert.equal(paper.questions.find(q=>q.number===31).detection.original_answer,3);
 await assert.rejects(()=>recheckPaperPages({...options,pageNumbers:[10]}));assert.equal(calls,1);
});

test('原生試卷審核完成須已分析全部頁面，未讀頁或未處理範圍不得導回筆記',async()=>{
 const {paperReviewComplete}=await import('../site/paper-core.mjs');
 const paper=state();paper.stageAComplete=true;applyDetection(paper,response());
 assert.equal(paperReviewComplete(paper),false);paper.questions[0].savedNoteId='note';assert.equal(paperReviewComplete(paper),true);
 paper.pages[1].done=false;assert.equal(paperReviewComplete(paper),false);paper.pages[1].done=true;
 paper.detectionResult.skipped_pages=[9];assert.equal(paperReviewComplete(paper),false);paper.detectionResult.skipped_pages=[];
 paper.fallbackDeferredPages=[9];assert.equal(paperReviewComplete(paper),false);
});
