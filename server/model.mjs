import {AppError} from './errors.mjs';

export function modelConfig() {
  const provider = process.env.MODEL_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'openai');
  const key = provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY;
  const model = provider === 'anthropic' ? process.env.ANTHROPIC_MODEL : process.env.OPENAI_MODEL;
  return {provider,key,model,configured:['anthropic','openai'].includes(provider) && Boolean(key && model)};
}

function claudeContent(content) {
  if (typeof content === 'string') return [{type:'text',text:content}];
  return content.map(item => {
    if (item.type === 'input_text') return {type:'text',text:item.text};
    if (item.type === 'input_file' && /^data:application\/pdf;base64,/.test(item.file_data || '')) return {type:'document',source:{type:'base64',media_type:'application/pdf',data:item.file_data.split(',')[1]}};
    if (item.type === 'input_image') {
      const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(item.image_url);
      if (!match) throw new AppError('無效的圖片格式');
      return {type:'image',source:{type:'base64',media_type:match[1],data:match[2]}};
    }
    throw new AppError('不支援的訊息格式');
  });
}

export function claudeRequest(payload, model) {
  const messages=[];
  const append = (role,content) => {
    if (messages.at(-1)?.role === role) messages.at(-1).content.push(...content);
    else messages.push({role,content});
  };
  for (const item of payload.input) {
    // Preserve the full native assistant blocks, including tool IDs and signatures.
    if (item.claudeContent) append('assistant',item.claudeContent);
    else if (item.type === 'function_call') continue; // Already in claudeContent.
    else if (item.type === 'function_call_output') append('user',[{type:'tool_result',tool_use_id:item.call_id,content:item.output}]);
    else if (item.role === 'user') append('user',claudeContent(item.content));
  }
  const request={model,max_tokens:Math.min(payload.max_output_tokens || (payload.text ? 1500 : 4500),32000),system:payload.instructions,messages};
  if (payload.tools) {
    request.tools=payload.tools.map(t=>({name:t.name,description:t.description,input_schema:t.parameters,strict:true}));
    request.tool_choice=payload.tool_choice?.type === 'function' ? {type:'tool',name:payload.tool_choice.name,disable_parallel_tool_use:true} : {type:'auto',disable_parallel_tool_use:true};
  }
  if (payload.text?.format?.schema) request.output_config={format:{type:'json_schema',schema:payload.text.format.schema}};
  return request;
}

export async function callModel(payload, {fetchImpl = fetch, signal} = {}) {
  const config=modelConfig();
  if (!config.configured) throw new AppError('管理者尚未設定模型服務；目前仍可閱讀筆記與匯入個人題庫。',503);
  const anthropic=config.provider === 'anthropic';
  const url=anthropic ? 'https://api.anthropic.com/v1/messages' : 'https://api.openai.com/v1/responses';
  const headers={'Content-Type':'application/json',Authorization:`Bearer ${config.key}`};
  if (anthropic) headers['anthropic-version']='2026-10-21';
  const body=anthropic ? claudeRequest(payload,config.model) : {model:config.model,store:false,max_output_tokens:4500,...payload};
  let response;
  try { response=await fetchImpl(url,{method:'POST',signal,headers,body:JSON.stringify(body)}); }
  catch { throw new AppError(signal?.aborted ? '模型處理逾時，請稍後重試。' : '無法連線模型服務，請稍後重試。',502); }
  if (!response.ok) {
    let failure;try {failure=await response.json();}catch {}
    // Never expose raw provider messages: they can echo credentials or document content.
    const message=String(failure?.error?.message || '');
    const type=/^[a-z_]{1,60}$/.test(failure?.error?.type || '')?failure.error.type:'unknown_error';
    const requestId=failure?.request_id || response.headers?.get?.('request-id');
    const safeId=/^[A-Za-z0-9_-]{1,120}$/.test(requestId || '')?requestId:null;
    let reason,code;
    if(/prompt is too long|input.*(?:exceeds|too long)|context.*(?:limit|length)|too many pages|maximum.*pages/i.test(message))code='model_context_limit';
    else if(response.status===413)code='model_request_too_large';
    if(code==='model_context_limit')reason='PDF超過模型單次頁數或上下文限制，將只對未完成範圍分批。';
    else if(/credit balance|insufficient.*credit|billing|payment required/i.test(message))reason='模型供應商回報付款或可用額度問題，請核對這把金鑰所屬帳戶／工作區。';
    else if(/schema.*(complex|compil)|compil.*schema/i.test(message))reason='辨識輸出格式過於複雜，模型服務無法編譯；需要調整程式，與餘額無關。';
    else if(response.status===401)reason='模型服務拒絕金鑰驗證，請檢查後端金鑰設定。';
    else if(response.status===403)reason='這把金鑰沒有執行此請求的權限。';
    else if(response.status===404)reason='模型或 API 路徑不存在，請檢查後端設定。';
    else if(response.status===413)reason='送給模型的文件過大，請縮小單頁檔案。';
    else if(response.status===429)reason='模型服務速率或用量限制，並不一定是預付餘額不足；請稍後再試或檢查用量上限。';
    else if(response.status===400 || response.status===422)reason='模型服務拒絕請求格式或參數，需要檢查程式；不能據此判定餘額不足。';
    else if(response.status>=500)reason='模型供應商暫時異常，已保存頁面不受影響，請稍後再試。';
    else reason='模型服務拒絕請求，請依錯誤代碼排查。';
    throw new AppError(`${reason}（HTTP ${response.status}；${type}${safeId?`；請求編號 ${safeId}`:''}）`,502,code);
  }
  let data;
  try { data=await response.json(); } catch { throw new AppError('模型服務回傳無效資料，請稍後再試。',502); }
  if (anthropic) {
    if(data.stop_reason==='max_tokens')throw new AppError('模型未完成此題，已達輸出上限；未儲存草稿。',502,'model_output_limit');
    if (!['end_turn','tool_use'].includes(data.stop_reason) || !Array.isArray(data.content) || data.content.some(c=>c.type==='refusal')) throw new AppError('模型未完成此題，可能達輸出上限或拒絕處理；未儲存草稿。',502);
    const output=[{type:'message',role:'assistant',claudeContent:data.content,
      content:data.content.filter(c=>c.type==='text').map(c=>({type:'output_text',text:c.text}))},
      ...data.content.filter(c=>c.type==='tool_use').map(c=>({type:'function_call',call_id:c.id,name:c.name,arguments:JSON.stringify(c.input)}))];
    return {status:'completed',output,usage:data.usage};
  }
  if (data.status !== 'completed' || !Array.isArray(data.output) || data.output.some(item=>item.content?.some(c=>c.type==='refusal'))) throw new AppError('模型未完成此題；請檢查輸入後再試，草稿未儲存。',502);
  return data;
}
