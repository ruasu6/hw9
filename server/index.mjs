import {extractQuestions} from './extract-questions.mjs';
import {detectDocument} from './detection.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve, sep, extname} from 'node:path';
import {AppError, generateDraft, recognizeImage} from './agent.mjs';
import {splitPaperPage} from './paper.mjs';
import {modelConfig} from './model.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const publicRoot = resolve(root,'dist');
const notes = JSON.parse(await readFile(resolve(root,'content/notes.json'),'utf8'));
const allRules = await readFile(resolve(root,'AGENTS.md'),'utf8');
// Send content rules rather than deployment/design instructions to reduce repeated tokens.
const rules = allRules.split(/(?=^## )/m).filter(section => /^## (內容格式|新增一題的流程|期末 Agent 延伸版)/.test(section)).join('\n');
const template = JSON.parse(await readFile(resolve(root,'docs/NOTE_TEMPLATE.json'),'utf8'));
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.md':'text/plain; charset=utf-8','.wasm':'application/wasm','.bcmap':'application/octet-stream','.ttf':'font/ttf','.pfb':'application/octet-stream'};
const json = (res,status,value) => { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}); res.end(JSON.stringify(value)); };
let active = 0, used = 0, pageUsed=0, windowStart = Date.now();
const configuredLimit = Number(process.env.MAX_REQUESTS_PER_HOUR || 8);
const pageLimit=Math.max(1,Math.min(80,Number(process.env.MAX_PAPER_PAGES_PER_HOUR)||80));
const limit = Number.isInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 8;
async function body(req, maxBytes=6000000) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new AppError('上傳資料太大，請壓縮頁面或使用 4 MB 以下圖片。',413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AppError('請提供有效 JSON 資料。'); }
}
export const server = createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; font-src 'self' blob: data:; style-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  let path;
  try { path = decodeURIComponent(new URL(req.url,'http://localhost').pathname); }
  catch { json(res,400,{error:'無效網址'}); return; }
  if (path === '/api/health' && req.method === 'GET') {
    json(res,200,{ok:true,modelConfigured:modelConfig().configured,recognitionVersion:6,defaultRecognitionMode:'native-conditional',visualVersion:1}); return;
  }
  if (path.startsWith('/api/')) {
    if (req.method !== 'POST') { json(res,405,{error:'此 API 需要 POST'}); return; }
    if (!['/api/draft','/api/recognize','/api/split','/api/detect','/api/extract'].includes(path)) { json(res,404,{error:'找不到 API'}); return; }
    // Browser requests must originate on this website. No keys are exposed to visitors.
    const origin = req.headers.origin;
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && ![`https://${req.headers.host}`,`http://${req.headers.host}`].includes(origin))) { json(res,403,{error:'請從本網站操作'}); return; }
    if (!req.headers['content-type']?.startsWith('application/json')) { json(res,415,{error:'需要 application/json'}); return; }
    if (!modelConfig().configured) { json(res,503,{error:'管理者尚未設定模型服務；你仍可閱讀與匯入筆記。'}); return; }
    if (Date.now()-windowStart > 3600000) { used=0; pageUsed=0; windowStart=Date.now(); }
    if (active >= 2 || (['/api/split','/api/detect','/api/extract'].includes(path) ? pageUsed>=pageLimit : used>=limit)) { json(res,429,{error:'目前服務忙碌或已達本站本小時使用上限，請稍後再試。'}); return; }
    active++; if(['/api/split','/api/detect','/api/extract'].includes(path))pageUsed++;else used++;
    try {
      const value = await body(req,['/api/detect','/api/extract'].includes(path) ? 36000000 : path==='/api/split' ? 12000000 : 6000000);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('需要題目資料物件');
      const result = path === '/api/extract' ? await extractQuestions(value) : path === '/api/detect' ? await detectDocument(value) : path === '/api/split' ? await splitPaperPage(value) : path === '/api/draft' ? await generateDraft(value,{notes,rules,template}) : await recognizeImage(value.image);
      json(res,200,result);
    } catch (error) { json(res,error.status || 500,{error:error instanceof AppError ? error.message : '處理失敗，請稍後再試。',...(error instanceof AppError && error.code?{code:error.code}:{})}); }
    finally { active--; }
    return;
  }
  if (!['GET','HEAD'].includes(req.method)) { json(res,405,{error:'不支援此操作'}); return; }
  const file = resolve(publicRoot,'.'+(path === '/' ? '/index.html' : path));
  if (!file.startsWith(publicRoot+sep) || !mime[extname(file)]) { json(res,404,{error:'找不到頁面'}); return; }
  try {
    const content = await readFile(file);
    res.writeHead(200,{'Content-Type':mime[extname(file)],'Cache-Control':'no-cache'});
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch { json(res,404,{error:'找不到頁面，請先執行 npm run build'}); }
});
server.requestTimeout = 660000;
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(Number(process.env.PORT || 3000),'0.0.0.0',()=>console.log('錯題研究室已啟動，連接埠：'+(process.env.PORT || 3000)));
}
