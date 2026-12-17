import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeQuestion,paperGrades,setAnswerSourceMode} from '../site/grading.mjs';
import {annotationReference} from '../site/annotation-reference.mjs';
import {preparePaper,pendingDiscoveryPage} from '../site/paper-core.mjs';
import {checkPageResult,splitPaperPage} from '../server/paper.mjs';
import {PDFDocument} from '../site/vendor/pdf-lib.mjs';
const mark=(answer,color,extra={})=>({answer,color,role:'unknown',status:'clear',crossedOut:false,location:'left_of_number',evidence:`題號左側${color}筆數字${answer}`,...extra});
const q=(extra={})=>({id:'q',number:3,label:'問題1 第3題',section:'言・読',question:'題幹',context:'',options:['a','b','c','d'],userAnswer:0,markStatus:'unclear',markEvidence:'深色3被劃掉',answerSeparation:'needs_rule',correctionAnswer:4,correctionEvidence:'紫筆正解4',answerMarks:[mark(3,'dark',{crossedOut:true}),mark(4,'purple')],pages:[0],...extra});
const paper=(questions=[q()])=>({answerSourceMode:'annotations',questions,answerKeys:[],pages:[{originalPageNumber:2}]});

test('紅／紫筆按使用者規則直接作正解，跨大題與科目名稱不影響逐題比對',()=>{
  const questions=[3,4,5,37,38,39,40,41,42].map((number,i)=>q({id:String(number),number,label:`問題${i<3?1:7} 第${number}題`}));
  const state=paper(questions);state.answerKeys=[{section:'無關科目',number:3,answer:1,status:'clear',evidence:'另一科答案1',page:0}];
  const grades=paperGrades(state);assert.equal(grades.wrong.length,9);assert.equal(grades.pending.length,0);
  assert(grades.wrong.every(g=>g.userAnswer===3 && g.correctAnswer===4 && !g.sectionMismatch));
  assert.match(grades.wrong[0].answerSource,/使用者指定紅／紫筆標記為正解/);assert.match(grades.wrong[0].answerSource,/未另查證官方來源/);
});
test('沒有訂正標記只計入未標訂正，不當成答對，也不列成錯題或待配對',()=>{
  const noMark=q({answerMarks:[mark(3,'dark',{role:'original'})],correctionAnswer:0,correctionEvidence:'',answerSeparation:'clear',userAnswer:3,markStatus:'marked'});
  const grades=paperGrades(paper([noMark]));assert.equal(grades.unmarked.length,1);assert.equal(grades.correct.length,0);assert.equal(grades.wrong.length,0);assert.equal(grades.pending.length,0);
});
test('訂正數字衝突、模糊或缺原始作答才待確認；劃掉的舊訂正不覆蓋新正解',()=>{
  const question=q();question.answerMarks.push(mark(2,'red'));assert.equal(gradeQuestion(paper([question]),question).status,'pending');
  question.answerMarks.at(-1).crossedOut=true;assert.equal(gradeQuestion(paper([question]),question).correctAnswer,4);
  question.answerMarks[1].status='unclear';assert.equal(gradeQuestion(paper([question]),question).status,'pending');
  const missing=q({answerMarks:[mark(4,'purple')]});assert.equal(gradeQuestion(paper([missing]),missing).status,'pending');
  assert.equal(gradeQuestion(paper([missing]),missing).correctAnswer,4);
});
test('舊版紫筆文字證據可沿用；只有印刷答案表不代替紅／紫筆正解',()=>{
  const question=q({answerMarks:[mark(3,'dark'),mark(4,'other',{evidence:'題號旁紫色數字4'})]});
  assert.equal(annotationReference(question).answer,4);
  const separated=q({answerMarks:[],userAnswer:3,markStatus:'marked',answerSeparation:'clear'});
  assert.equal(gradeQuestion(paper([separated]),separated).correctAnswer,4);
  const blank=q({answerMarks:[],correctionAnswer:0,correctionEvidence:''});const state=paper([blank]);
  state.answerKeys=[{section:blank.section,number:3,answer:4,status:'clear',evidence:'印刷4',page:0}];
  assert.equal(gradeQuestion(state,blank).status,'unmarked');
});
test('切換來源保留舊草稿備份與正式筆記；人工修正仍優先',()=>{
  const question=q({candidate:{id:'draft',userAnswer:3,correctAnswer:2},input:{question:'手動修正文字',confirmed:true}}),saved=q({id:'saved',savedNoteId:'note',candidate:{id:'keep'}});
  const state={...paper([question,saved]),answerSourceMode:'answer_key'};setAnswerSourceMode(state,'annotations');
  assert.equal(question.candidate,null);assert.equal(question.previousDraft.candidate.id,'draft');assert.equal(question.input.question,'手動修正文字');assert.equal(saved.candidate.id,'keep');
  question.answerOverrides={userAnswer:2,correctAnswer:2};assert.equal(gradeQuestion(state,question).status,'correct');
  assert.throws(()=>setAnswerSourceMode(state,'bad'),/正解來源/);
});
test('預設上傳只讀所選題目頁，不必包含答案表，也不啟動尋表',async()=>{
  const pdf=await PDFDocument.create();for(let i=0;i<3;i++)pdf.addPage();
  const state=await preparePaper([new File([await pdf.save()],'exam.pdf',{type:'application/pdf'})],'A',async()=>{},null,PDFDocument,'1-2');
  assert.equal(state.answerSourceMode,'annotations');assert.equal(state.answerKeyMode,'none');assert.equal(pendingDiscoveryPage(state),-1);
  assert.deepEqual(state.pages.map(p=>p.originalPageNumber),[1,2]);
});
test('API 保存紫色筆跡並明確使用使用者正解規則，仍不自行解題',async()=>{
  const question=q({continuesFromPrevious:false,continuesOnNext:false,uncertainties:[],arrangement:{isArrangement:false,sequence:[],starPosition:0,sequenceStatus:'not_present',leftAnswer:0,leftStatus:'not_present',evidence:'',leftEvidence:''}});
  const value=checkPageResult({questions:[question],answerKeys:[],notices:[]});assert.equal(value.questions[0].answerMarks[1].color,'purple');
  await splitPaperPage({pageNumber:2,page:'data:image/png;base64,YQ==',answerSourceMode:'annotations'},async payload=>{
    assert.match(payload.instructions,/紅色、粉紅或紫色筆跡標示的是正確答案/);assert.match(payload.instructions,/本模式不需要印刷答案表或科目配對/);
    return {output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]};
  });
});
