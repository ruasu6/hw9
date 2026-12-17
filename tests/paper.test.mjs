import test from 'node:test';
import assert from 'node:assert/strict';
import {splitPaperPage,checkPageResult} from '../server/paper.mjs';
import {claudeRequest} from '../server/model.mjs';
import {recordPage,pendingPage,paperQuestionInput,preparePaper,pendingDiscoveryPage,cacheDiscoveredPage} from '../site/paper-core.mjs';
import {createSessionWriter,createSessionStore} from '../site/session-store.mjs';
import {gradeQuestion} from '../site/grading.mjs';
import {PDFDocument} from '../site/vendor/pdf-lib.mjs';

const q=(overrides={})=>({label:'文法 36',section:'文法',userAnswer:3,markStatus:'marked',markEvidence:'第36題的選項3旁有圈記',number:36,context:'共用文章',question:'日文（　）題幹',options:['a','b','c','d'],uncertainties:[],continuesFromPrevious:false,continuesOnNext:false,...overrides});
const paper=()=>({id:'paper-a',source:'試卷A',questions:[],pages:[{done:false,key:'a'},{done:false,key:'b'}]});

test('PDF 實際拆頁，頁面順序與尺寸保留，不送模型',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage([300,400]);pdf.addPage([500,600]);
  const bytes=await pdf.save();let stored=[];
  const value=await preparePaper([new File([bytes],'exam.pdf',{type:'application/pdf'})],'試卷A',async(k,v)=>stored.push({k,v}),null,PDFDocument);
  assert.equal(value.pages.length,2);assert.equal(stored.length,2);
  for(let i=0;i<2;i++) {
    const page=await PDFDocument.load(stored[i].v);
    assert.equal(page.getPageCount(),1);assert.equal(page.getPage(0).getWidth(),i===0?300:500);
  }
  await assert.rejects(preparePaper([new File(['bad'],'bad.pdf',{type:'application/pdf'})],'試卷A',async()=>{},null,PDFDocument),/無法開啟/);
});
test('照片保留選取順序，PDF 混合與過大檔案會停止',async()=>{
  let values=[];
  const value=await preparePaper([new File(['b'],'page-2.png',{type:'image/png'}),new File(['a'],'page-1.png',{type:'image/png'})],'A',async(k,v)=>values.push(v));
  assert.equal(value.pages[0].name,'page-2.png');assert.equal(values[0],'data:image/png;base64,Yg==');
  await assert.rejects(preparePaper([{name:'a.pdf',type:'application/pdf',size:1},{name:'a.png',type:'image/png',size:1}],'A',async()=>{}),/勿混合/);
  await assert.rejects(preparePaper([{name:'big.pdf',type:'application/pdf',size:26*1024*1024}],'A',async()=>{}),/25 MB/);
});
test('分頁辨識將當頁與上一頁送入原生 Claude document，保留共用文章',async()=>{
  const data='data:application/pdf;base64,JVBERg==';
  const result=await splitPaperPage({page:data,previousPage:data,pageNumber:2},async payload=>{
    const body=claudeRequest(payload,'test-only');
    assert.equal(body.messages[0].content.filter(v=>v.type==='document').length,2);
    assert.equal(body.max_tokens,8000);
    assert(!JSON.stringify(payload.text.format.schema).includes('correctAnswer'));
    return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[q()],answerKeys:[],notices:[]})}]}],usage:{input_tokens:10,output_tokens:20}};
  });
  assert.equal(result.questions[0].context,'共用文章');assert.equal(result.usage.output_tokens,20);
  await assert.rejects(splitPaperPage({pageNumber:0,page:data}),/頁碼/);
  assert.deepEqual(checkPageResult({questions:[q({options:['a']})],answerKeys:[],notices:[]}).questions[0].options,['a','','','']);
});
test('已完成頁面不再處理；跨頁題僅在來源與標籤一致且未編輯時合併',()=>{
  const state=paper();let id=0;
  recordPage(state,0,{questions:[q({continuesOnNext:true})],notices:[]},()=>String(++id));
  assert.equal(pendingPage(state),1);
  assert.throws(()=>recordPage(state,0,{questions:[],notices:[]},()=>''),/已辨識/);
  recordPage(state,1,{questions:[q({continuesFromPrevious:true,question:'續頁題幹'})],notices:[]},()=>String(++id));
  assert.equal(state.questions.length,1);assert.deepEqual(state.questions[0].pages,[0,1]);
  assert.match(state.questions[0].question,/續頁題幹/);assert.equal(pendingPage(state),-1);
  const different=paper();recordPage(different,0,{questions:[q({continuesOnNext:true})],notices:[]},()=>String(++id));
  recordPage(different,1,{questions:[q({label:'讀解 36',continuesFromPrevious:true})],notices:[]},()=>String(++id));
  assert.equal(different.questions.length,2);
});
test('繼續編輯恢復自己的答案／原因，保留文章並要求再次確認',()=>{
  const state=paper(),question=q();question.pages=[0];
  assert.match(paperQuestionInput(state,question).question,/共用文章/);
  question.input={question:'我修正的題幹',userAnswer:3,correctAnswer:2,userReason:'把它看成時間',confirmed:true};
  const restored=paperQuestionInput(state,question);
  assert.equal(restored.question,'我修正的題幹');assert.equal(restored.userReason,'把它看成時間');assert.equal(restored.confirmed,false);
});
test('暫存依序提交、建立獨立快照，舊保存不覆寫新進度，失敗後可重試',async()=>{
  const persisted=new Map(),seen=[];let rejectFirst=true;
  const store={put:async(k,v)=>{seen.push(v.inputState.userReason);if(rejectFirst){rejectFirst=false;throw Error('quota');}persisted.set(k,v);}};
  const save=createSessionWriter(store),state={inputState:{userReason:'第一版'},paper:paper()};
  const first=save(state);state.inputState.userReason='第二版';
  const second=save(state);state.inputState.userReason='第三版（尚未存）';
  await assert.rejects(first,/quota/);await second;
  assert.deepEqual(seen,['第一版','第二版']);assert.equal(persisted.get('session').inputState.userReason,'第二版');
  const reloaded=structuredClone(persisted.get('session'));
  assert.equal(reloaded.paper.id,'paper-a');
});
test('不支援 IndexedDB 時明確回報，不宣稱已保存',async()=>{
  await assert.rejects(createSessionStore(null).get('session'),/不支援 IndexedDB/);
});

test('第10題選項全部在下一頁：保留第一頁，合併後才判題，沒有丟失其他題目',()=>{
  const state=paper();let id=0;
  const first=checkPageResult({questions:[q({number:9}),q({number:10,label:'問題2 第10題',context:'',options:[],continuesOnNext:true})],answerKeys:[],notices:[]});
  recordPage(state,0,first,()=>String(++id));
  state.answerKeys=[{section:'文法',number:10,answer:2,status:'clear',evidence:'答案表10=2',page:1}];
  assert.equal(state.questions.length,2);assert.equal(state.pages[0].done,true);
  let grade=gradeQuestion(state,state.questions[1]);
  assert.equal(grade.status,'pending');assert.match(grade.reasons.join('；'),/第 10 題：選項 1、2、3、4 缺少/);
  const second=checkPageResult({questions:[q({number:10,label:'問題2 第10題',context:'',question:'',options:['a','b','c','d'],continuesFromPrevious:true,markStatus:'blank',userAnswer:0,markEvidence:''})],answerKeys:[],notices:[]});
  second.answerKeys=state.answerKeys.map(({page,...key})=>key);
  recordPage(state,1,second,()=>String(++id));
  assert.equal(state.questions.length,2);assert.deepEqual(state.questions[1].pages,[0,1]);
  assert.deepEqual(state.questions[1].options,['a','b','c','d']);assert.equal(state.questions[1].userAnswer,3);
  grade=gradeQuestion(state,state.questions[1]);assert.equal(grade.status,'wrong');assert.equal(grade.reasons.length,0);
});
test('單題欄位損壞時保留其餘題目並指出題號與欄位，不猜作答',()=>{
  const value=checkPageResult({questions:[q(),q({number:10,userAnswer:null,options:null,markStatus:'guessed'})],answerKeys:[],notices:[]});
  assert.equal(value.questions.length,2);assert.equal(value.questions[0].userAnswer,3);
  assert.equal(value.questions[1].userAnswer,0);assert.equal(value.questions[1].markStatus,'unclear');
  assert.match(value.notices.join('；'),/第 10 題：你的答案 userAnswer/);
  assert.match(value.notices.join('；'),/第 10 題：選項 options/);
});

test('PDF 選頁只保存指定頁，依原檔順序去重並保留尺寸與頁碼',async()=>{
  const pdf=await PDFDocument.create();for(let i=1;i<=5;i++)pdf.addPage([300+i,400]);
  const file=new File([await pdf.save()],'selected.pdf',{type:'application/pdf'}),stored=[];
  const result=await preparePaper([file],'選頁測試',async(k,v)=>stored.push(v),null,PDFDocument,'5, 2-3, 2');
  assert.deepEqual(result.pages.map(p=>p.originalPageNumber),[2,3,5]);
  assert.equal(stored.length,3);
  for(let i=0;i<stored.length;i++) {
    const selected=await PDFDocument.load(stored[i]);
    assert.equal(selected.getPageCount(),1);assert.equal(selected.getPage(0).getWidth(),[302,303,305][i]);
  }
  let writes=0;
  await assert.rejects(preparePaper([file],'錯誤頁碼',async()=>writes++,null,PDFDocument,'1,6'),/1–5/);
  assert.equal(writes,0);
});
test('未選取相鄰原頁時禁止跨頁合併，答案與題目來源保留原檔頁碼',()=>{
  const state=paper();state.pages[0].originalPageNumber=2;state.pages[1].originalPageNumber=18;
  let id=0;
  recordPage(state,0,{questions:[q({continuesOnNext:true})],notices:[]},()=>String(++id));
  recordPage(state,1,{questions:[q({continuesFromPrevious:true})],answerKeys:[{section:'文法',number:36,answer:2,status:'clear',evidence:'印刷答案2'}],notices:[]},()=>String(++id));
  assert.equal(state.questions.length,2);
  const input=paperQuestionInput(state,state.questions[0]);
  assert.match(input.source,/來源頁 2$/);assert.equal(input.answerSource,'');
  assert.match(paperQuestionInput({...state,questions:[state.questions[0]]},state.questions[0]).answerSource,/第 18 頁/);
  assert.equal(gradeQuestion(state,state.questions[0]).status,'pending');
});

test('答案表預設自動偵測選取頁；明確手動指定時才要求選入該頁',async()=>{
  const pdf=await PDFDocument.create();for(let i=0;i<3;i++)pdf.addPage();
  const file=new File([await pdf.save()],'exam.pdf',{type:'application/pdf'});
  const state=await preparePaper([file],'A',async()=>{},null,PDFDocument,'1,3','','answer_key');
  assert.equal(state.answerKeyMode,'auto');assert.equal(pendingDiscoveryPage(state),1);assert.equal(state.pages[1].originalPageNumber,3);
  let writes=0;
  await assert.rejects(preparePaper([file],'A',async()=>writes++,null,PDFDocument,'1-2','3','answer_key'),/答案表指定為原檔第 3 頁/);assert.equal(writes,0);
  const other=await preparePaper([file],'A',async()=>{},null,PDFDocument,'1-2','2','answer_key');assert.equal(other.pages[1].isAnswerKeyPage,true);
});
test('後端答案表階段不產生題目，後續題目階段收到科目分類，不自行補答案',async()=>{
  const data='data:image/png;base64,YQ==';
  const model=async payload=>{
    const text=payload.input[0].content.filter(c=>c.type==='input_text').map(c=>c.text).join('\n');
    assert.match(text,/使用者指定此頁為答案表/);
    return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[q()],answerKeys:[],notices:[]})}]}]};
  };
  const result=await splitPaperPage({pageNumber:3,page:data,isAnswerKeyPage:true},model);assert.equal(result.questions.length,0);
  await splitPaperPage({pageNumber:1,page:data,answerKeySections:['言語知識']},async payload=>{
    assert.match(JSON.stringify(payload.input[0].content),/言語知識/);
    return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[q()],answerKeys:[],notices:[]})}]}]};
  });
  await assert.rejects(splitPaperPage({pageNumber:1,page:data,answerKeySections:'bad'},model),/科目清單格式/);
});

test('自動尋表保留混合頁題目與答案，科目題號及來源頁提供給模型核對',async()=>{
  const data='data:image/png;base64,YQ==';
  const result=await splitPaperPage({pageNumber:17,page:data,findAnswerKey:true,answerKeyCatalog:[{section:'言語知識・読解',numbers:[1,37],pages:[18]}]},async payload=>{
    const text=JSON.stringify(payload.input);
    assert.match(text,/正在自動尋找答案表/);assert.match(text,/\[1,37\]/);assert.match(text,/\[18\]/);
    return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[q()],answerKeys:[{section:'言語知識・読解',number:37,answer:2,status:'clear',evidence:'表格第37格=2'}],notices:[]})}]}]};
  });
  assert.equal(result.questions.length,1);assert.equal(result.answerKeys.length,1);
  await assert.rejects(splitPaperPage({pageNumber:1,page:data,answerKeyCatalog:[{section:'x',numbers:[1],pages:[81]}]},async()=>{}),/來源頁資料格式/);
});
