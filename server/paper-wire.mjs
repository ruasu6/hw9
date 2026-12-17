import {AppError} from './errors.mjs';
// Keep the provider's compiled grammar small. Domain objects are JSON strings on
// the wire, then decoded and checked with the existing field validators.
const string={type:'string'};
export const paperWireSchema={type:'object',properties:{
  questions:{type:'array',items:string},answerKeys:{type:'array',items:string},
  documentInfo:string,notices:{type:'array',items:string}
},required:['questions','answerKeys','documentInfo','notices'],additionalProperties:false};
export function schemaGuide(schema){
  if(schema.enum)return schema.enum.join('|');
  if(schema.type==='object')return Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>[key,schemaGuide(value)]));
  if(schema.type==='array')return [schemaGuide(schema.items)];
  return schema.type;
}
export function decodePaperWire(raw){
  if(!raw || typeof raw!=='object')throw new AppError('辨識資料無法還原，尚未保存本頁。',502);
  const notices=Array.isArray(raw.notices)?[...raw.notices]:[];
  function decode(value,label,fallback){
    // Older in-process fixtures and snapshots already contain decoded objects.
    if(typeof value!=='string')return value;
    if(value.length<=100000){try {const parsed=JSON.parse(value);if(parsed && typeof parsed==='object' && !Array.isArray(parsed))return parsed;}catch {}}
    notices.push(`${label} 的 JSON 無法還原，保留為待確認。`);return fallback;
  }
  return {...raw,questions:Array.isArray(raw.questions)?raw.questions.map((q,i)=>decode(q,`第 ${i+1} 筆題目`,{})):raw.questions,
    answerKeys:Array.isArray(raw.answerKeys)?raw.answerKeys.map((q,i)=>decode(q,`第 ${i+1} 筆答案`,{})):raw.answerKeys,
    documentInfo:decode(raw.documentInfo,'文件結構',{}),notices};
}
