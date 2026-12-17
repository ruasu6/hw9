import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewDetection,reviewSavedDetection} from '../site/detection-review.mjs';
const item=(number,evidence,page=9)=>({section:'問題7',question_number:number,original_answer:3,corrected_answer:null,pdf_page:page,evidence,status:'correct'});
const data=()=>({questions:[item(37,'題號左側黑色手寫3，無紅色訂正數字'),item(38,'左側4，前有2字樣為大題標記，無紅色訂正'),item(44,'旁有紅色直線（非數字），無明確紅色訂正數字',10),item(45,'深藍1，檢查無訂正',11)],uncertain_questions:[],processed_pages:[9,10,11],skipped_pages:[]});
test('數字角色不明使同頁答對判定待確認，紅色直線也不可直接判答對；不臆造答案',()=>{
 const raw=data(),r=reviewDetection(raw);assert.deepEqual(r.uncertain_questions.map(q=>q.question_number),[37,38,44]);
 assert.equal(r.questions[3].status,'correct');assert(r.questions.every(q=>q.corrected_answer===null));assert.equal(raw.questions[0].status,'correct');assert.deepEqual(reviewDetection(r),r);
});
test('恢復暫存只本機重新標記疑點，不覆寫人工答案及正式筆記，保留原始回傳',()=>{
 const raw=data(),paper={recognitionVersion:6,detectionResult:raw,questions:raw.questions.map(detection=>({detection}))};
 paper.questions[1].answerOverrides={userAnswer:4,correctAnswer:2};paper.questions[2].savedNoteId='saved';
 assert.equal(reviewSavedDetection(paper),true);assert.equal(paper.questions[0].detection.status,'uncertain');assert.equal(paper.questions[1].detection.status,'correct');assert.equal(paper.questions[2].detection.status,'correct');
 assert.equal(paper.detectionReviewBackup.questions[0].status,'correct');assert.equal(reviewSavedDetection(paper),false);
});
