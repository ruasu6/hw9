import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeQuestion,paperGrades,sectionMismatchGroups,applySectionMapping} from '../site/grading.mjs';
import {paperQuestionInput,recordPage} from '../site/paper-core.mjs';
import {splitPaperPage,checkPageResult} from '../server/paper.mjs';

const q=(v={})=>({id:'q1',section:'文法',label:'文法1',number:1,userAnswer:3,markStatus:'marked',markEvidence:'第1題選項3旁有單一圈記',context:'',question:'題幹',options:['a','b','c','d'],uncertainties:[],pages:[0],...v});
const key=(v={})=>({section:'文法',number:1,answer:2,status:'clear',evidence:'文法答案表第1格印刷為2',page:1,...v});
const paper=(question=q(),keys=[key()])=>({source:'A',questions:[question],answerKeys:keys,pages:[{done:true},{done:true}]});

test('程式依實際記號與印刷答案判錯，答案及來源一起帶入',()=>{
  const question=q(),state=paper(question),grade=gradeQuestion(state,question);
  assert.equal(grade.status,'wrong');assert.equal(grade.userAnswer,3);assert.equal(grade.correctAnswer,2);
  const input=paperQuestionInput(state,question);
  assert.equal(input.userAnswer,3);assert.equal(input.correctAnswer,2);assert.match(input.answerSource,/第 2 頁/);
  assert.equal(input.confirmed,false);
});
test('答對題只進入答對統計；空白、複選、模糊記號都不當作錯題',()=>{
  for(const markStatus of ['blank','unclear','multiple'])assert.equal(gradeQuestion(paper(q({markStatus})),q({markStatus})).status,'pending');
  const right=q({id:'right',userAnswer:2}),wrong=q({id:'wrong',number:2}),pending=q({id:'pending',number:3,userAnswer:0,markStatus:'unclear'});
  const state={questions:[right,wrong,pending],answerKeys:[key(),key({number:2}),key({number:3})]};
  const grades=paperGrades(state);assert.equal(grades.correct.length,1);assert.equal(grades.wrong.length,1);assert.equal(grades.pending.length,1);
});
test('不同科目同號不混用，跨科目不憑唯一題號猜答案',()=>{
  const a=q(),b=q({id:'b',section:'聽解',label:'聽解1',userAnswer:1});
  const state={questions:[a,b],answerKeys:[key(),key({section:'聽解',answer:1})]};
  assert.equal(gradeQuestion(state,a).status,'wrong');assert.equal(gradeQuestion(state,b).status,'correct');
  assert.equal(gradeQuestion(paper(a,[key({section:'聽解'})]),a).status,'pending');
  assert.equal(gradeQuestion({questions:[a,b],answerKeys:[key({section:''})]},a).status,'pending');
});
test('缺答案表、格子模糊、答案衝突均待確認，不自行解題',()=>{
  for(const keys of [[],[key({status:'unclear',answer:0})],[key(),key({answer:4})]])assert.equal(gradeQuestion(paper(q(),keys),q()).status,'pending');
  assert.equal(gradeQuestion(paper(q(),[key(),key()]),q()).status,'wrong');
});
test('人工修正答案會重算正誤；缺一個答案仍然待確認',()=>{
  const state=paper(),question=state.questions[0];
  question.answerOverrides={userAnswer:2,correctAnswer:2};assert.equal(gradeQuestion(state,question).status,'correct');
  question.answerOverrides={userAnswer:0,correctAnswer:2};assert.equal(gradeQuestion(state,question).status,'pending');
});
test('原頁答案表與作答證據有 schema，記錄答案表頁碼',async()=>{
  const extracted={...q(),continuesFromPrevious:false,continuesOnNext:false};
  const value=await splitPaperPage({pageNumber:1,page:'data:image/png;base64,YQ=='},async payload=>{
    assert(payload.text.format.schema.properties.answerKeys);
    assert.match(payload.instructions,/絕不可自行解題/);
    return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[extracted],answerKeys:[key()],notices:[]})}]}]};
  });
  const state={questions:[],pages:[{done:false}]};recordPage(state,0,value,()=> 'new-id');
  assert.equal(state.answerKeys[0].page,0);assert.equal(state.questions[0].userAnswer,3);
  assert.equal(checkPageResult({questions:[q({markStatus:'guessed'})],answerKeys:[],notices:[]}).questions[0].markStatus,'unclear');
});

test('缺原文或選項即使兩個答案相同仍待確認，人工補齊後才恢復判題',()=>{
  for(const fields of [{options:['a','','c','d']},{question:'［待確認］'},{continuesOnNext:true}]) {
    const question=q({...fields,userAnswer:2});
    assert.equal(gradeQuestion(paper(question),question).status,'pending');
    question.input={question:'已核對的題幹',options:['a','b','c','d'],confirmed:true};
    assert.equal(gradeQuestion(paper(question),question).status,'correct');
  }
});

test('科目名稱不同時先整組待確認，人工配對才比對；衝突及其他科目不受影響',()=>{
  const a=q({section:'科目A',candidate:{id:'stale'},input:{question:'人工修改題幹',options:['a','b','c','d'],confirmed:true}});
  const b=q({id:'b',section:'科目A',number:2,userAnswer:2}),c=q({id:'c',section:'聽解'});
  const state={questions:[a,b,c],answerKeys:[key({section:'言語知識'}),key({section:'言語知識',number:2}),key({section:'聽解',answer:1})]};
  assert.equal(sectionMismatchGroups(state).length,1);assert.equal(sectionMismatchGroups(state)[0].grades.length,2);
  assert.equal(gradeQuestion(state,a).status,'pending');
  applySectionMapping(state,'科目A','言語知識');
  assert.equal(gradeQuestion(state,a).status,'wrong');assert.equal(gradeQuestion(state,b).status,'correct');
  assert.equal(gradeQuestion(state,c).correctAnswer,1);assert.equal(a.candidate,null);assert.equal(a.input.confirmed,false);assert.equal(a.input.question,'人工修改題幹');
  assert.match(gradeQuestion(state,a).answerSource,/使用者確認科目/);
  state.answerKeys.push(key({section:'言語知識',answer:4}));assert.equal(gradeQuestion(state,a).status,'pending');
  applySectionMapping(state,'科目A',null);assert.equal(sectionMismatchGroups(state).length,1);
  assert.throws(()=>applySectionMapping(state,'科目A','不存在'),/選擇已讀到/);
});
