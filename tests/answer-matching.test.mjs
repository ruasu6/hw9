import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeQuestion,paperGrades,sectionMismatchGroups} from '../site/grading.mjs';
import {answerKeyCatalog} from '../site/answer-matching.mjs';
const question=(number,section,userAnswer=2)=>({number,section,userAnswer,markStatus:'marked',markEvidence:'題號左側手寫2',question:'題目',context:'',options:['a','b','c','d'],pages:[0]});
const key=(number,section,answer=2)=>({number,section,answer,status:'clear',evidence:`印刷科目${section}，題號${number}答案${answer}`,page:1});
const state=(questions,answerKeys)=>({questions,answerKeys,pages:[{originalPageNumber:2},{originalPageNumber:18}]});

test('附圖簡稱與語彙科目自動配對，答對隱藏；保留答案表原頁與自動對應依據',()=>{
  const paper=state([question(3,'言・読'),question(37,'言・読',1),question(6,'言語知識（文字・語彙）')],
    [key(3,'言語知識・読解'),key(37,'言語知識・読解'),key(6,'言語知識・読解')]);
  const grades=paperGrades(paper);assert.equal(grades.correct.length,2);assert.equal(grades.wrong.length,1);assert.equal(grades.pending.length,0);
  assert.equal(sectionMismatchGroups(paper).length,0);
  assert.match(grades.wrong[0].answerSource,/第 18 頁/);assert.match(grades.wrong[0].answerSource,/自動依科目涵義與唯一題號/);
  assert.deepEqual(answerKeyCatalog(paper),[{section:'言語知識・読解',numbers:[3,37,6],pages:[18]}]);
});
test('合併科目標題依實際題號選擇唯一欄位，不把聽解混入語彙',()=>{
  const q=question(37,'言・読');
  const paper=state([q],[key(1,'文字語彙'),key(37,'文法'),key(37,'聽解',4)]);
  assert.equal(gradeQuestion(paper,q).correctAnswer,2);
  assert.equal(gradeQuestion(state([q],[key(37,'聽解')]),q).status,'pending');
});
test('兩組相容科目同題號、不同問題共用廣義科目、未知名稱皆不自動猜',()=>{
  const q=question(1,'言・読');
  assert.equal(gradeQuestion(state([q],[key(1,'文字語彙'),key(1,'文法')]),q).status,'pending');
  const a=question(1,'文字語彙'),b=question(1,'文法');
  assert.equal(gradeQuestion(state([a,b],[key(1,'言語知識')]),a).status,'pending');
  const unknown=question(1,'科目A');assert.equal(gradeQuestion(state([unknown],[key(1,'科目B')]),unknown).status,'pending');
});
test('自動科目配對仍保留答案衝突、模糊作答和人工修正',()=>{
  const q=question(3,'言・読');
  assert.equal(gradeQuestion(state([q],[key(3,'言語知識'),key(3,'言語知識',4)]),q).status,'pending');
  const unclear={...q,markStatus:'unclear',userAnswer:0};assert.equal(gradeQuestion(state([unclear],[key(3,'言語知識')]),unclear).status,'pending');
  q.answerOverrides={userAnswer:1,correctAnswer:1};assert.equal(gradeQuestion(state([q],[key(3,'言語知識')]),q).status,'correct');
});
