import test from 'node:test';
import assert from 'node:assert/strict';
import {callModel,modelConfig} from '../server/model.mjs';
import {generateDraft,recognizeImage} from '../server/agent.mjs';
import {readFile} from 'node:fs/promises';

test('Claude：原生工具結果正確往返，使用量合計，不發送真實請求',async()=>{
  const keys=['MODEL_PROVIDER','ANTHROPIC_API_KEY','ANTHROPIC_MODEL'];
  const saved=keys.map(k=>process.env[k]);
  process.env.MODEL_PROVIDER='anthropic';process.env.ANTHROPIC_API_KEY='test-only';process.env.ANTHROPIC_MODEL='claude-sonnet-4-6';
  try {
    assert.equal(modelConfig().configured,true);
    const note=JSON.parse(await readFile(new URL('../docs/NOTE_TEMPLATE.json',import.meta.url),'utf8'));
    const original={...note,answerSource:'使用者答案表',confirmed:true,userReason:''};
    let calls=0;
    const fetchImpl=async(url,options)=>{
      calls++;
      assert.equal(url,'https://api.anthropic.com/v1/messages');
      assert.equal(options.headers['anthropic-version'],'2026-10-21');
      assert.equal(options.headers.Authorization,'Bearer test-only');
      const request=JSON.parse(options.body);
      assert.equal(request.max_tokens,4500);
      assert.equal(request.model,'claude-sonnet-4-6');
      assert(request.tools.every(t=>t.strict && t.input_schema && !t.parameters));
      if(calls===1) assert.equal(request.tool_choice.name,'search_notes');
      else {
        assert.equal(request.messages.length,3);
        assert.equal(request.messages[1].role,'assistant');
        assert.equal(request.messages[1].content.filter(c=>c.type==='tool_use').length,1);
        assert.equal(request.messages[2].content[0].tool_use_id,'search-id');
        assert.match(request.messages[2].content[0].content,/references/);
      }
      const block=calls===1 ? {type:'tool_use',id:'search-id',name:'search_notes',input:{query:'それなりに'}} : {type:'tool_use',id:'draft-id',name:'validate_draft',input:{draft:{...note,whyWrong:'可能混淆的地方：時間與程度。',practice:{...note.practice,question:'【自編】'+note.practice.question}}}};
      return {ok:true,json:async()=>({stop_reason:'tool_use',content:[block],usage:{input_tokens:100,output_tokens:50}})};
    };
    const result=await generateDraft(original,{notes:[],rules:'規則',template:note,model:(payload,opts)=>callModel(payload,{...opts,fetchImpl})});
    assert.equal(calls,2);assert.deepEqual(result.usage,{model_calls:2,input_tokens:200,output_tokens:100});
    assert.equal(result.draft.correctAnswer,note.correctAnswer);
    assert.equal(result.draft.question,note.question);
  } finally {keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});}
});

test('Claude：圖片轉 base64 原生格式、結構輸出與截斷失敗處理',async()=>{
  const keys=['MODEL_PROVIDER','ANTHROPIC_API_KEY','ANTHROPIC_MODEL'];const saved=keys.map(k=>process.env[k]);
  process.env.MODEL_PROVIDER='anthropic';process.env.ANTHROPIC_API_KEY='test-only';process.env.ANTHROPIC_MODEL='claude-sonnet-4-6';
  try {
    const fetchImpl=async(url,options)=>{
      const body=JSON.parse(options.body);
      assert.equal(body.max_tokens,1500);
      assert.equal(body.output_config.format.type,'json_schema');
      assert.deepEqual(body.messages[0].content[1],{type:'image',source:{type:'base64',media_type:'image/png',data:'YQ=='}});
      return {ok:true,json:async()=>({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({question:'題幹',options:['a','b','c','d'],uncertainties:[]})}],usage:{input_tokens:150,output_tokens:70}})};
    };
    const value=await recognizeImage('data:image/png;base64,YQ==',(payload,opts)=>callModel(payload,{...opts,fetchImpl}));
    assert.equal(value.question,'題幹');assert.equal(value.usage.input_tokens,150);
    await assert.rejects(callModel({input:[{role:'user',content:'題目'}]},{fetchImpl:async()=>({ok:true,json:async()=>({stop_reason:'max_tokens',content:[]})})}),/未完成/);
  } finally {keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});}
});

test('Claude：HTTP 錯誤區分格式、付款、權限與服務異常，不洩漏金鑰或試卷內容',async()=>{
 const keys=['MODEL_PROVIDER','ANTHROPIC_API_KEY','ANTHROPIC_MODEL'];const saved=keys.map(k=>process.env[k]);
 process.env.MODEL_PROVIDER='anthropic';process.env.ANTHROPIC_API_KEY='test-secret';process.env.ANTHROPIC_MODEL='claude-sonnet-4-6';
 try{
  for(const [status,type,message,expected] of [
   [400,'invalid_request_error','Schema is too complex for compilation',/格式過於複雜/],
   [400,'invalid_request_error','Your credit balance is too low',/付款或可用額度/],
   [400,'invalid_request_error','bad input test-secret private exam question',/請求格式或參數/],
   [401,'authentication_error','invalid key test-secret',/金鑰驗證/],
   [403,'permission_error','forbidden',/權限/],
   [404,'not_found_error','unknown model',/模型或 API/],
   [413,'request_too_large','large',/文件過大/],
   [429,'rate_limit_error','limited',/速率或用量/],
   [529,'overloaded_error','busy',/供應商暫時異常/]
  ]){
   await assert.rejects(callModel({input:[{role:'user',content:'test'}]},{fetchImpl:async()=>({ok:false,status,json:async()=>({error:{type,message},request_id:'req_test123'})})}),error=>{
    assert.match(error.message,expected);assert.match(error.message,new RegExp(`HTTP ${status}`));assert.match(error.message,/req_test123/);assert(!error.message.includes('test-secret'));assert(!error.message.includes('private exam'));return true;
   });
  }
  await assert.rejects(callModel({input:[]},{fetchImpl:async()=>({ok:false,status:503,json:async()=>{throw Error('html');}})}),/HTTP 503/);
 }finally{keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});}
});
