import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {generateDraft,recognizeImage,searchNotes,callModel,looksLikeJapaneseExplanation} from '../server/agent.mjs';
import {validateInput,validateNote} from '../site/validation.mjs';

const notes=JSON.parse(await readFile(new URL('../content/notes.json',import.meta.url),'utf8'));
const template=JSON.parse(await readFile(new URL('../docs/NOTE_TEMPLATE.json',import.meta.url),'utf8'));
const input={number:36,source:'測試試卷／回次未註記',question:template.question,options:template.options,userAnswer:3,correctAnswer:2,answerSource:'使用者提供答案表',userReason:'',confirmed:true};
const content=()=>({...template,whyWrong:'可能混淆的地方：把時間詞當成程度評價。',practice:{...template.practice,question:'【自編】'+template.practice.question}});
const tool=(name,args)=>({output:[{type:'function_call',call_id:'call-'+name,name,arguments:JSON.stringify(args)}]});

test('缺正解、來源、未確認及模糊文字會停止，不呼叫模型',async()=>{
  for(const change of [{correctAnswer:0},{answerSource:''},{confirmed:false},{question:'［待確認］'}]) {
    let called=false;
    await assert.rejects(generateDraft({...input,...change},{notes,rules:'',template,model:async()=>{called=true;}}));
    assert.equal(called,false);
  }
  assert.equal(validateInput(input).length,0);
});
test('工具查詢後修正不合格式草稿；原題與答案由後端鎖定',async()=>{
  let turn=0;
  const result=await generateDraft(input,{notes,rules:'規則',template,model:async payload=>{
    turn++;
    if(turn===1) {assert.equal(payload.tool_choice.name,'search_notes');return tool('search_notes',{query:'それなりに'});}
    if(turn===2) return tool('validate_draft',{draft:{...content(),optionNotes:['少了一些']}});
    assert(payload.input.some(v=>v.type==='function_call_output' && v.output.includes('四個項目')));
    return tool('validate_draft',{draft:{...content(),correctAnswer:1,question:'模型改寫原題'}});
  }});
  assert.equal(turn,3);
  assert.equal(result.draft.question,input.question);
  assert.equal(result.draft.correctAnswer,2);
  assert.equal(result.draft.status,'ready');
  assert.match(result.draft.source,/未另核對官方答案/);
  assert.equal(result.trace.length,3);
  assert.equal(validateNote(result.draft).length,0);
});
test('有作答原因時，原文保留供解說與人工確認',async()=>{
  let turn=0;
  const userReason='我以為是在說時間';
  const result=await generateDraft({...input,userReason},{notes,rules:'',template,model:async payload=>{
    assert.match(payload.input[0].content,/我以為是在說時間/);
    return ++turn===1 ? tool('search_notes',{query:'時間'}) : tool('validate_draft',{draft:content()});
  }});
  assert.equal(result.draft.userReason,userReason);
});
test('不合格草稿有重試上限；缺資料訊息回傳使用者',async()=>{
  let calls=0;
  await assert.rejects(generateDraft(input,{notes,rules:'',template,model:async()=>++calls===1?tool('search_notes',{query:'文法'}):tool('validate_draft',{draft:{}})}),/修正次數/);
  assert.equal(calls,3);
  await assert.rejects(generateDraft(input,{notes,rules:'',template,model:async()=>({output:[{type:'message',content:[{type:'output_text',text:'請提供上一句上下文。'}]}]})}),/請提供上一句/);
});
test('重複 ID、答案範圍與匯入資料的型別受到驗證',()=>{
  assert(validateNote(template,[template.id]).includes('ID 重複'));
  assert(validateNote({...template,correctAnswer:5}).some(v=>v.includes('正確答案')));
  assert(validateNote({...template,examples:[null]}).length);
  assert.equal(searchNotes(notes,'完全沒有這個詞abcdefgh').length,0);
  assert(searchNotes(notes,'それなりに').length>0);
});
test('圖片辨識只回傳題幹、選項與待確認資訊',async()=>{
  const value={question:'［待確認］',options:['a','b','',''],uncertainties:['第三個選項不清楚']};
  const result=await recognizeImage('data:image/png;base64,YQ==',async payload=>{
    assert.equal(payload.input[0].content[1].type,'input_image');
    return {output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]};
  });
  assert.deepEqual(result,{...value,usage:null});
  await assert.rejects(recognizeImage('https://example.com/image.png'),/4 MB/);
});
test('模型拒絕、不完整與網路失敗都不會變成成功草稿',async()=>{
  const oldKey=process.env.OPENAI_API_KEY, oldModel=process.env.OPENAI_MODEL, oldProvider=process.env.MODEL_PROVIDER;
  process.env.MODEL_PROVIDER='openai';
  process.env.OPENAI_API_KEY='test-only';process.env.OPENAI_MODEL='test-only';
  try {
    for(const value of [{status:'incomplete',output:[]},{status:'completed',output:[{content:[{type:'refusal'}]}]}]) {
      await assert.rejects(callModel({},{fetchImpl:async()=>({ok:true,json:async()=>value})}),/未完成/);
    }
    await assert.rejects(callModel({},{fetchImpl:async()=>{throw Error('network');}}),/無法連線/);
    await assert.rejects(callModel({},{fetchImpl:async()=>({ok:false,status:429})}),/速率或用量限制/);
  } finally {
    if(oldProvider===undefined) delete process.env.MODEL_PROVIDER;else process.env.MODEL_PROVIDER=oldProvider;
    if(oldKey===undefined) delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;
    if(oldModel===undefined) delete process.env.OPENAI_MODEL;else process.env.OPENAI_MODEL=oldModel;
  }
});

test('自編解說的明顯日文段落會要求改寫；保留必要日文引用',()=>{
  assert.equal(looksLikeJapaneseExplanation('【自編】給料が多くないという条件を認めつつ、その範囲内で生活が成り立っているという程度評価を表すため、最も適切です。'),true);
  assert.equal(looksLikeJapaneseExplanation('【自編】正解是「それなりに」。承認薪水有限，在這個條件下仍能生活，符合語境。'),false);
});
