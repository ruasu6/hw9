import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeQuestion,paperGrades,groupMistakes} from '../site/grading.mjs';
import {annotationReference} from '../site/annotation-reference.mjs';
import {checkPageResult,splitPaperPage,pageSchema} from '../server/paper.mjs';
import {recordPage} from '../site/paper-core.mjs';
const mark=(answer,color='dark',extra={})=>({answer,color,role:color==='dark'?'original':'correction',location:'left_of_number',crossedOut:false,status:'clear',evidence:`題號左側${color}數字${answer}`,...extra});
const review=(status='crossed_out')=>({status,crossingColor:status==='crossed_out'?'red':'none',evidence:status==='crossed_out'?'紅色斜線穿過題號左側深藍3':'檢查題號左側深藍3，沒有紅色刪除線，附近大勾號未穿過作答'});
const q=(extra={})=>({id:'q',number:30,groupNumber:6,label:'問題6',section:'言・読',context:'',question:'完整題幹',options:['a','b','c','d'],userAnswer:3,markStatus:'marked',markEvidence:'深藍3',answerSeparation:'clear',answerMarks:[mark(3)],correctionAnswer:0,correctionEvidence:'',correctionReview:review(),uncertainties:[],continuesFromPrevious:false,continuesOnNext:false,pages:[0],...extra});
const paper=(questions=[])=>({answerSourceMode:'annotations',questions,pages:[{done:false,originalPageNumber:7},{done:false,originalPageNumber:8}],answerKeys:[]});
test('訂正基準：深藍作答明確被紅線劃掉，缺正解仍列錯題，禁止解說',()=>{
 const question=q();const g=gradeQuestion(paper(),question);assert.equal(g.status,'wrong');assert.equal(g.correctAnswer,0);assert.equal(g.draftReady,false);assert.match(g.reasons.join('；'),/訂正正解待補/);
 const incomplete=q({options:['','','',''],userAnswer:0,answerMarks:[],markStatus:'unclear'});assert.equal(gradeQuestion(paper(),incomplete).status,'wrong');assert.equal(gradeQuestion(paper(),incomplete).draftReady,false);
});
test('明確檢查未劃掉為答對；勾號不當劃錯，也不虛構紅筆正解',()=>{
 const g=gradeQuestion(paper(),q({correctionReview:review('not_crossed_out')}));assert.equal(g.status,'correct');assert.equal(g.correctAnswer,0);assert.equal(g.draftReady,false);
});
test('模糊、未作答、缺舊欄位三種狀態不可冒充未劃錯',()=>{
 for(const status of ['unclear','not_answered'])assert.equal(gradeQuestion(paper(),q({correctionReview:review(status)})).status,'pending');
 assert.equal(gradeQuestion(paper(),q({correctionReview:undefined})).status,'unmarked');
 assert.equal(gradeQuestion(paper(),q({correctionReview:review('not_crossed_out'),answerMarks:[mark(0,'dark',{status:'unclear'})]})).status,'pending');
});
test('已判錯但訂正衝突或原文缺漏仍保留錯題，只有完整題能產生解說',()=>{
 const complete=q({answerMarks:[mark(3),mark(2,'red')]});assert.equal(gradeQuestion(paper(),complete).draftReady,true);
 for(const extra of [{options:['a','','c','d']},{continuesOnNext:true},{answerMarks:[mark(3),mark(2,'red'),mark(4,'purple')]},{answerMarks:[mark(3),mark(3,'red')]}]){
  const g=gradeQuestion(paper(),{...complete,...extra});assert.equal(g.status,'wrong');assert.equal(g.draftReady,false);
 }
});
test('未劃錯但訂正不同是疑點；人工完整修正優先，部分補答案不讓錯題消失',()=>{
 const question=q({correctionReview:review('not_crossed_out'),answerMarks:[mark(3),mark(2,'red')]});assert.equal(gradeQuestion(paper(),question).status,'pending');
 question.answerOverrides={userAnswer:2,correctAnswer:2};assert.equal(gradeQuestion(paper(),question).status,'correct');
 const partial=q({answerOverrides:{userAnswer:1,correctAnswer:0}});assert.equal(gradeQuestion(paper(),partial).status,'wrong');assert.equal(gradeQuestion(paper(),partial).userAnswer,1);
});
test('訂正排列由實際★位置取值，與左側訂正衝突時禁止解說',()=>{
 const question=q({arrangement:{isArrangement:true,sequence:[],sequenceStatus:'not_present',starPosition:3,leftAnswer:3,leftStatus:'clear',leftEvidence:'深藍3',evidence:''},correctionArrangement:{sequence:[4,1,2,3],status:'clear',evidence:'紫色訂正完整四格'},answerMarks:[mark(3)]});
 assert.equal(annotationReference(question).answer,2);assert.equal(gradeQuestion(paper(),question).draftReady,true);
 question.answerMarks.push(mark(1,'red'));assert.equal(annotationReference(question).answer,0);assert.equal(gradeQuestion(paper(),question).draftReady,false);
});
test('同一科目問題一至九依大題分組，跨頁合併保留訂正與劃線衝突',()=>{
 const state=paper([q({number:5,groupNumber:1}),q({number:8,groupNumber:2}),q({number:31,groupNumber:7})]);assert.deepEqual(groupMistakes(paperGrades(state).wrong).map(g=>g.number),[1,2,7]);
 const pages=paper();recordPage(pages,0,{questions:[q({continuesOnNext:true})],notices:[]},()=> 'one');
 recordPage(pages,1,{questions:[q({continuesFromPrevious:true,correctionReview:review('not_crossed_out')})],notices:[]},()=> 'two');
 assert.equal(pages.questions.length,1);assert.equal(pages.questions[0].correctionReview.status,'unclear');assert.equal(gradeQuestion(pages,pages.questions[0]).status,'pending');
});
test('API 校驗不接受無依據的未劃錯；漏欄位回應明示待確認，不當舊資料',async()=>{
 const value=checkPageResult({questions:[q({correctionReview:{status:'not_crossed_out',crossingColor:'none',evidence:''}})],answerKeys:[],notices:[]});assert.equal(value.questions[0].correctionReview.status,'unclear');
 assert(pageSchema.properties.questions.items.required.includes('groupNumber'));assert(pageSchema.properties.questions.items.required.includes('correctionReview'));
 const result=await splitPaperPage({pageNumber:1,page:'data:image/png;base64,YQ==',answerSourceMode:'annotations'},async payload=>{
  assert.match(payload.instructions,/大勾號、底線、文章註記不算劃錯/);return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[q({correctionReview:undefined})],answerKeys:[],notices:[]})}]}]};
 });assert.equal(result.recognitionVersion,5);assert.equal(result.questions[0].correctionReview.status,'unclear');
});
test('問題九文章含多題，下一頁四題分別接續，不能只接上一頁最後一題',()=>{
 const state=paper();
 const questions=[48,49,50,51].map(number=>q({id:String(number),number,groupNumber:9,label:'問題9',options:['','','',''],context:'共用讀解全文',continuesOnNext:true}));
 recordPage(state,0,{questions,notices:[]},()=>String(state.questions.length));
 recordPage(state,1,{questions:questions.map(question=>({...question,context:'',options:['a','b','c','d'],continuesFromPrevious:true,continuesOnNext:false})),notices:[]},()=> 'duplicate');
 assert.equal(state.questions.length,4);assert(state.questions.every(q=>q.pages.length===2 && q.context==='共用讀解全文' && q.options.every(Boolean) && !q.continuesOnNext));
});
test('截圖回歸：未見紅／紫筆正解標記不等於有訂正，沿用結果即可算答對',()=>{
 const question=q({number:1,groupNumber:1,userAnswer:1,answerMarks:[mark(1)],correctionAnswer:0,correctionEvidence:'未見紅／紫筆正解標記',correctionReview:{status:'not_crossed_out',crossingColor:'none',evidence:"題號1左側有深藍色'1'，未見紅筆劃線"}});
 assert.equal(annotationReference(question).present,false);const g=gradeQuestion(paper(),question);assert.equal(g.status,'correct');assert.equal(g.reasons.length,0);
 for(const evidence of ['沒有紅筆訂正','未發現紫色正解','No red correction found'])assert.equal(annotationReference({...question,correctionReview:undefined,correctionEvidence:evidence}).present,false);
 // Actual structured correction marks or a different reference digit still conflict.
 assert.equal(gradeQuestion(paper(),{...question,answerMarks:[mark(1),mark(0,'purple',{status:'unclear'})]}).status,'pending');
 assert.equal(gradeQuestion(paper(),{...question,correctionAnswer:2,correctionEvidence:'紅筆2'}).status,'pending');
});
