import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeQuestion} from '../site/grading.mjs';
import {originalAnswer,applyMarkingRule,mergeAnswerRecognition,colorRuleQuestions} from '../site/original-answer.mjs';
import {checkPageResult,splitPaperPage,pageSchema} from '../server/paper.mjs';
import {preparePaper,recordPage,cacheDiscoveredPage} from '../site/paper-core.mjs';
import {documentStructure} from '../site/document-structure.mjs';
import {PDFDocument} from '../site/vendor/pdf-lib.mjs';
const mark=(answer,color,role,extra={})=>({answer,color,role,status:'clear',crossedOut:false,location:'left_of_number',evidence:`題號左側${color}筆手寫${answer}`,...extra});
const noArrangement=()=>({isArrangement:false,sequence:[],starPosition:0,sequenceStatus:'not_present',leftAnswer:0,leftStatus:'not_present',evidence:'',leftEvidence:''});
const q=(extra={})=>({id:'q',number:1,label:'文法1',section:'文法',context:'',question:'題幹',options:['a','b','c','d'],userAnswer:3,correctionAnswer:4,markStatus:'marked',markEvidence:'深色3被紅線劃掉',correctionEvidence:'旁邊紅色4',answerSeparation:'clear',answerMarks:[mark(3,'dark','original',{crossedOut:true}),mark(4,'red','correction')],arrangement:noArrangement(),continuesFromPrevious:false,continuesOnNext:false,uncertainties:[],pages:[0],...extra});
const state=(question,answer=4)=>({source:'試卷',totalPages:18,pages:[{originalPageNumber:2},{originalPageNumber:18}],questions:[question],answerKeys:[{section:'文法',number:1,answer,status:'clear',evidence:`印刷答案表第1格=${answer}`,page:1}]});
const info=(extra={})=>({examYear:2026,examMonth:7,level:'N2',printedPage:'25-2-II-言・読-1',subjects:['vocabulary'],handwritingObservations:['題號左側有深色數字，旁有紅筆訂正'],originalMarking:'深色原始記號仍可見',correctionMarking:'紅線劃掉深色並寫新數字',markingRuleStatus:'clear',structureEvidence:'頁首印有2026年7月 N2',...extra});

test('紅筆訂正不覆蓋被劃掉的原始答案，也不充當標準答案',()=>{
  const question=q({userAnswer:4}),paper=state(question);
  const grade=gradeQuestion(paper,question);assert.equal(grade.userAnswer,3);assert.equal(grade.correctionAnswer,4);assert.equal(grade.status,'wrong');
  assert.equal(gradeQuestion(state(question,3),question).status,'correct');
  assert.equal(gradeQuestion({...paper,answerKeys:[]},question).status,'pending');
  assert.equal(question.answerMarks[0].crossedOut,true);assert.equal(question.userAnswer,4);
});
test('只讀到訂正答案時保持待確認，不把訂正當成原始',()=>{
  const question=q({answerMarks:[mark(4,'red','correction')],userAnswer:4});
  const grade=gradeQuestion(state(question),question);assert.equal(grade.userAnswer,0);assert.equal(grade.status,'pending');
});
test('筆色規則不預設：一次人工確認可用兩種方向；原始記號衝突仍待確認',()=>{
  const question=q({answerSeparation:'needs_rule',userAnswer:0,markStatus:'unclear',answerMarks:[mark(3,'dark','unknown'),mark(4,'red','unknown')],candidate:{id:'stale'}}),paper=state(question);
  assert.equal(gradeQuestion(paper,question).status,'pending');assert.equal(colorRuleQuestions(paper).length,1);
  applyMarkingRule(paper,'dark_original');assert.equal(gradeQuestion(paper,question).userAnswer,3);assert.equal(gradeQuestion(paper,question).status,'wrong');assert.equal(question.candidate,null);
  applyMarkingRule(paper,'red_original');assert.equal(gradeQuestion(paper,question).userAnswer,4);assert.equal(gradeQuestion(paper,question).status,'correct');
  applyMarkingRule(paper,null);assert.equal(gradeQuestion(paper,question).status,'pending');
  applyMarkingRule(paper,'dark_original');question.answerMarks.push(mark(1,'dark','unknown'));
  assert.equal(gradeQuestion(paper,question).status,'pending');
});
test('排列題以實際★位置計算，與題號左側交叉驗證；不是固定第3格',()=>{
  const question=q({userAnswer:0,correctionAnswer:0,answerMarks:[],answerSeparation:'clear',markStatus:'blank',markEvidence:'',arrangement:{isArrangement:true,sequence:[2,4,1,3],starPosition:2,sequenceStatus:'clear',evidence:'原始四格為2、4、1、3，★在第二格',leftAnswer:0,leftStatus:'not_present',leftEvidence:''}});
  assert.equal(gradeQuestion(state(question),question).userAnswer,4);assert.equal(gradeQuestion(state(question),question).status,'correct');
  question.arrangement.leftAnswer=3;question.arrangement.leftStatus='clear';question.arrangement.leftEvidence='題號左側黑筆3';
  const conflict=gradeQuestion(state(question),question);assert.equal(conflict.status,'pending');assert.match(conflict.reasons.join('；'),/左側為 3.*★.*4/);
  question.answerOverrides={userAnswer:3,correctAnswer:4};assert.equal(gradeQuestion(state(question),question).status,'wrong');
  assert.deepEqual(question.arrangement.sequence,[2,4,1,3]);
});
test('重複排列、缺★位置或模糊序列不被假裝完成交叉驗證',()=>{
  for(const fields of [{sequence:[1,1,2,3],starPosition:3},{sequence:[1,2,3,4],starPosition:0}]){
    const question=q({arrangement:{isArrangement:true,...fields,sequenceStatus:'clear',evidence:'排列可見',leftAnswer:3,leftStatus:'clear',leftEvidence:'左側3'}});
    assert.equal(gradeQuestion(state(question),question).status,'pending');
  }
});
test('跨頁保留原始及訂正筆跡，排列資料不一致時留下衝突',()=>{
  const previous=q(),next=q({arrangement:{isArrangement:true,sequence:[1,2,3,4],starPosition:2,sequenceStatus:'clear',evidence:'第二頁排列',leftAnswer:3,leftStatus:'clear',leftEvidence:'左側3'}});
  mergeAnswerRecognition(previous,next);assert.equal(previous.answerMarks.length,2);assert.equal(originalAnswer(state(previous),previous).userAnswer,3);
  mergeAnswerRecognition(previous,q({arrangement:{...next.arrangement,sequence:[4,3,2,1]}}));
  assert.match(originalAnswer(state(previous),previous).reasons.join('；'),/跨頁排列題記號互相衝突/);
});
test('聽解備註區數字保留題號對應證據，對不齊或看不清不猜答案',()=>{
  const question=q({answerMarks:[mark(3,'dark','original',{location:'listening_notes',evidence:'問題2下方連續數字第1格，對應本題1'})]});
  assert.equal(gradeQuestion(state(question),question).userAnswer,3);
  question.answerSeparation='unclear';question.answerMarks[0].status='unclear';question.answerMarks[0].answer=0;
  assert.equal(gradeQuestion(state(question),question).status,'pending');
});
test('結構資料保留原始總頁數、選取範圍及印刷頁碼，年份衝突不任選一個',async()=>{
  const pdf=await PDFDocument.create();for(let i=0;i<4;i++)pdf.addPage();
  const paper=await preparePaper([new File([await pdf.save()],'exam.pdf',{type:'application/pdf'})],'試卷',async()=>{},null,PDFDocument,'2,4');
  cacheDiscoveredPage(paper,1,{questions:[],answerKeys:[],notices:[],documentInfo:info({examYear:2025,subjects:['answer_key'],printedPage:'答案表'})});
  recordPage(paper,0,{questions:[q()],answerKeys:[],notices:[],documentInfo:info()},()=> 'new-id');
  const structure=documentStructure(paper);assert.equal(structure.totalPages,4);assert.deepEqual(structure.selectedPages,[2,4]);
  assert.deepEqual(structure.subjectPages.vocabulary,[2]);assert.deepEqual(structure.subjectPages.answer_key,[4]);
  assert.deepEqual(structure.examYears,[2026,2025]);assert.equal(structure.pages[0].info.printedPage,'25-2-II-言・読-1');
});
test('新 schema 與 STATE A/B 規則可往返；格式異常只保留該欄位待確認',async()=>{
  assert(pageSchema.properties.documentInfo);assert(pageSchema.properties.questions.items.properties.correctionAnswer);
  const result=await splitPaperPage({pageNumber:2,page:'data:image/png;base64,YQ==',documentContext:{totalPages:18,selectedPages:[2,18],markingObservations:[]}},async payload=>{
    assert.match(payload.instructions,/STATE A/);assert.match(payload.instructions,/STATE B/);assert.match(payload.instructions,/不得覆蓋/);
    return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[q()],answerKeys:[],documentInfo:info(),notices:[]})}]}]};
  });
  assert.equal(result.documentInfo.level,'N2');assert.equal(result.questions[0].correctionAnswer,4);
  const malformed=checkPageResult({questions:[q({answerMarks:[{answer:9}]})],answerKeys:[],documentInfo:info({examMonth:19}),notices:[]});
  assert.equal(malformed.documentInfo.examMonth,0);assert.equal(malformed.questions[0].answerSeparation,'unclear');
  assert(malformed.notices.some(t=>t.includes('筆跡')));
});
