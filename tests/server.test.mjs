import test from 'node:test';
import assert from 'node:assert/strict';
import {server} from '../server/index.mjs';

test('HTTP：可開啟網站、缺 key 清楚回報、跨站請求與私密路徑被拒絕',async()=>{
  process.env.MODEL_PROVIDER='openai';
  delete process.env.OPENAI_API_KEY;delete process.env.OPENAI_MODEL;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    let response=await fetch(base+'/');assert.equal(response.status,200);assert.match(await response.text(),/data-route="paper"/);
    response=await fetch(base+'/api/health');assert.equal((await response.json()).modelConfigured,false);
    response=await fetch(base+'/api/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,503);
    response=await fetch(base+'/api/draft',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://other.example'},body:'{}'});assert.equal(response.status,403);
    for(const path of ['/.env','/server/index.mjs','/api/unknown']) {response=await fetch(base+path);assert([404,405].includes(response.status));}
    process.env.OPENAI_API_KEY='test-only';process.env.OPENAI_MODEL='test-only';
    response=await fetch(base+'/api/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'});assert.equal(response.status,400);
    response=await fetch(base+'/api/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,400);assert.match((await response.json()).error,/正確答案/);
  } finally {await new Promise(resolve=>server.close(resolve));}
});
