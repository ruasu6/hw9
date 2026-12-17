import test from 'node:test';
import assert from 'node:assert/strict';
import {splitPaperPage} from '../server/paper.mjs';
import {paperWireSchema,decodePaperWire} from '../server/paper-wire.mjs';
import {gradeQuestion} from '../site/grading.mjs';
const question={label:'問題1',section:'言・読',groupNumber:1,number:5,question:'この野菜はビタミンが豊富です。',context:'',options:['a','b','c','d'],uncertainties:[],continuesFromPrevious:false,continuesOnNext:false,userAnswer:3,markStatus:'marked',markEvidence:'深藍3被紅筆劃掉',correctionAnswer:4,correctionEvidence:'旁邊紅筆4',answerSeparation:'clear',answerMarks:[{answer:3,color:'dark',location:'left_of_number',role:'original',status:'clear',crossedOut:true,evidence:'題號左側深藍3被紅線劃掉'},{answer:4,color:'red',location:'left_of_number',role:'correction',status:'clear',crossedOut:false,evidence:'旁邊紅筆4'}],correctionReview:{status:'crossed_out',crossingColor:'red',evidence:'紅線劃掉深藍3'},correctionArrangement:{sequence:[],status:'not_present',evidence:''},arrangement:{isArrangement:false,sequence:[],starPosition:0,leftAnswer:0,sequenceStatus:'not_present',leftStatus:'not_present',evidence:'',leftEvidence:''}};
test('精簡傳輸格式不編譯巢狀筆跡／排列語法，仍還原所有判錯欄位',async()=>{
 const result=await splitPaperPage({pageNumber:2,page:'data:image/png;base64,YQ==',answerSourceMode:'annotations'},async payload=>{
  assert.deepEqual(payload.text.format.schema,paperWireSchema);assert.equal(JSON.stringify(paperWireSchema).length<600,true);
  assert(!JSON.stringify(paperWireSchema).includes('enum'));assert.match(payload.input[0].content.at(-1).text,/correctionReview/);
  return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[JSON.stringify(question)],answerKeys:[],documentInfo:JSON.stringify({examYear:2025,examMonth:12,level:'N2',printedPage:'1',subjects:['vocabulary'],handwritingObservations:['深藍原答、紅筆訂正'],originalMarking:'深藍數字',correctionMarking:'紅線劃掉',markingRuleStatus:'clear',structureEvidence:'印刷問題1'}),notices:[]})}]}]};
 });
 const q=result.questions[0];assert.deepEqual(q.answerMarks,question.answerMarks);assert.deepEqual(q.correctionReview,question.correctionReview);assert.equal(q.groupNumber,1);
 const grade=gradeQuestion({answerSourceMode:'annotations',pages:[]},{...q,pages:[]});assert.equal(grade.status,'wrong');assert.equal(grade.draftReady,true);assert.equal(grade.correctAnswer,4);
});
test('內層 JSON 損壞保留疑點而非猜答對；錯誤的答案表不能通過',async()=>{
 const decoded=decodePaperWire({questions:['{invalid',JSON.stringify(question)],answerKeys:[],documentInfo:'bad',notices:[]});assert.equal(decoded.questions.length,2);assert.equal(decoded.questions[1].number,5);assert(decoded.notices.length>=2);
 await assert.rejects(splitPaperPage({pageNumber:1,page:'data:image/png;base64,YQ=='},async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({questions:[],answerKeys:['bad'],documentInfo:'{}',notices:[]})}]}]})),/答案表欄位不完整/);
});
