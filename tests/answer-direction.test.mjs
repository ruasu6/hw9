import test from 'node:test';
import assert from 'node:assert/strict';
import {observedAnswerDirection} from '../site/answer-direction.mjs';
import {gradeQuestion} from '../site/grading.mjs';
import {validateDetection} from '../server/detection.mjs';
const evidence='題號30左側可見黑色「2」及其上方紅色「3」，兩者不同，為訂正。';
test('明確筆色數字可提出方向建議，但不解析一般相鄰數字或跨越筆色詞',()=>{
 assert.deepEqual(observedAnswerDirection(evidence),{original:2,corrected:3});
 assert.deepEqual(observedAnswerDirection('黑色模糊，紅色3；深藍1、深藍4'),{original:null,corrected:3});
 assert.deepEqual(observedAnswerDirection('未見紅筆，題號3；黑色２'),{original:2,corrected:null});
});
test('顛倒欄位保留為待確認；人工值不自動交換，顯示目前正解與原始紀錄',()=>{
 const row={section:'問題3',question_number:30,original_answer:3,corrected_answer:2,pdf_page:1,evidence,status:'corrected_wrong'};
 const checked=validateDetection({questions:[row],uncertain_questions:[],processed_pages:[1],skipped_pages:[]},[1]);
 assert.equal(checked.questions[0].status,'uncertain');assert.equal(checked.questions[0].original_answer,null);
 const q={number:30,userAnswer:2,correctionAnswer:3,correctionEvidence:evidence,answerOverrides:{userAnswer:3,correctAnswer:2},question:'区切り',options:['a','b','c','d'],pages:[0]};
 const grade=gradeQuestion({answerSourceMode:'annotations'},q);
 assert.equal(grade.userAnswer,3);assert.equal(grade.correctAnswer,2);assert.equal(grade.correctionAnswer,2);
 assert.equal(grade.referenceType,'annotation');assert.match(grade.correctionEvidence,/原始辨識紀錄/);
 assert.deepEqual(q.answerOverrides,{userAnswer:3,correctAnswer:2});
});
