import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {IDBFactory} from 'fake-indexeddb';
import {createSessionStore} from '../site/session-store.mjs';
import {createAgentUI} from '../site/agent-ui.mjs';

const template=JSON.parse(await readFile(new URL('../docs/NOTE_TEMPLATE.json',import.meta.url),'utf8'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let i=0;i<200;i++){if(await check())return;await tick();}throw Error('UI state did not settle');}
const question=(id,number,userAnswer,markStatus='marked')=>({id,label:`文法 第${number}題`,section:'文法',number,context:'',question:template.question,options:template.options,userAnswer,markStatus,markEvidence:markStatus==='marked'?`題${number}圈選${userAnswer}`:'擦改不清',uncertainties:[],pages:[0],savedNoteId:null});

async function setup(run) {
  const dom=new JSDOM('<main><div id="app"></div></main>',{url:'http://localhost:3000/#paper'});
  const names=['window','document','location','localStorage','indexedDB','fetch'];
  const before=Object.fromEntries(names.map(k=>[k,globalThis[k]]));
  globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.location=dom.window.location;globalThis.localStorage=dom.window.localStorage;globalThis.indexedDB=new IDBFactory();
  let requests=0,personal=[];
  globalThis.fetch=async(path,options)=>{requests++;assert.equal(path,'api/draft');const sent=JSON.parse(options.body);assert.equal(sent.userAnswer,3);assert.equal(sent.correctAnswer,2);assert.match(sent.answerSource,/第 2 頁/);return {ok:true,json:async()=>({draft:{...template,id:'generated-q1',number:1,userAnswer:3,correctAnswer:2},trace:[]})};};
  const paper={id:'test',answerSourceMode:'answer_key',analysisVersion:2,source:'已作答試卷',pages:[0,1].map(i=>({key:`page${i}`,done:true,analysisVersion:2,notices:[]})),questions:[question('wrong',1,3),question('right',2,2),question('unclear',3,0,'unclear')],answerKeys:[1,2,3].map(number=>({section:'文法',number,answer:2,status:'clear',evidence:`答案表題${number}印刷為2`,page:1}))};
  const store=createSessionStore();await store.put('session',{version:1,paper,inputState:{},candidate:null,trace:[],activeQuestionId:null,updatedAt:new Date().toISOString()});
  const el=(tag,props={},...children)=>{
    const n=document.createElement(tag);for(const [k,v]of Object.entries(props)){if(k.startsWith('on'))n.addEventListener(k.slice(2).toLowerCase(),v);else if(k==='className')n.className=v;else n.setAttribute(k,v);}
    for(const child of children.flat())if(child!==null && child!==undefined)n.append(child instanceof dom.window.Node?child:document.createTextNode(String(child)));return n;
  };
  const p=(text,className='')=>el('p',{className},text),app=document.querySelector('#app');
  const make=(overrides={})=>createAgentUI({app,el,p,panel:(step,title,...children)=>el('section',{},el('h2',{},title),...children),hero:(k,title,text)=>el('header',{},el('h1',{},title),p(text)),notice:text=>p(text),getNotes:()=>personal,getPersonal:()=>personal,onPersonal:value=>{personal=value;},storageWarning:'',recognitionMode:'legacy',prepareVisuals:async()=>({version:1,fullPage:'data:image/jpeg;base64,YQ==',answerCrops:['data:image/jpeg;base64,Yg==','data:image/jpeg;base64,Yw==']}),...overrides});
  try{await run({dom,store,make,get requests(){return requests;}});}finally{dom.window.close();for(const k of names){if(before[k]===undefined)delete globalThis[k];else globalThis[k]=before[k];}}
}

test('DOM：只顯示錯題與待確認，自動帶入兩個答案，題目頁沒有單題上傳區',async()=>setup(async ctx=>{
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(document.querySelectorAll('.mistake-card').length,2);
  assert(![...document.querySelectorAll('.mistake-card h3')].some(n=>n.textContent==='文法 第2題'));
  assert.deepEqual([...document.querySelectorAll('.mistake-card:first-of-type .answer-pair select')].map(s=>s.value).slice(0,2),['3','2']);
  const action=[...document.querySelectorAll('.mistake-card button')].find(n=>n.textContent==='核對並整理這題');action.click();
  await until(()=>location.hash==='#add');ui.renderAdd();
  assert.equal(document.querySelector('#agent-userAnswer').value,'3');assert.equal(document.querySelector('#agent-correctAnswer').value,'2');
  assert.equal(document.querySelectorAll('input[type="file"]').length,0);assert(!document.querySelector('#app').textContent.includes('圖片輸入'));
  const reason=document.querySelector('#agent-userReason');reason.value='我把它當成時間';reason.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  await until(async()=> (await ctx.store.get('session')).inputState.userReason==='我把它當成時間');
  const restored=ctx.make();await restored.ready;restored.renderAdd();assert.equal(document.querySelector('#agent-userReason').value,'我把它當成時間');assert.equal(ctx.requests,0);
}));

test('DOM：人工把答案修正為答對後，卡片消失並更新正確統計',async()=>setup(async ctx=>{
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  const own=document.querySelector('.mistake-card select');own.value='2';own.dispatchEvent(new ctx.dom.window.Event('change',{bubbles:true}));
  await until(()=>document.querySelectorAll('.mistake-card').length===1);
  assert(![...document.querySelectorAll('.mistake-card h3')].some(n=>n.textContent==='文法 第1題'));
  assert.equal((await ctx.store.get('session')).paper.questions[0].answerOverrides.userAnswer,2);
}));

test('DOM：產生後只存草稿，重開不重送 API，未套用的修改也可恢復',async()=>setup(async ctx=>{
  let ui=ctx.make();await ui.ready;ui.renderPaper();[...document.querySelectorAll('.mistake-card button')].find(n=>n.textContent==='核對並整理這題').click();
  await until(()=>location.hash==='#add');ui.renderAdd();
  const confirm=document.querySelector('#confirm-original');confirm.checked=true;confirm.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  document.querySelector('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>document.querySelector('.draft-json'));
  assert.equal(ctx.requests,1);assert.equal(document.querySelector('#confirm-explanation').checked,false);
  const editor=document.querySelector('.draft-json');editor.value='尚未完成的 JSON 修改';editor.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  await until(async()=> (await ctx.store.get('session')).editorText==='尚未完成的 JSON 修改');
  ui=ctx.make();await ui.ready;ui.renderAdd();
  assert.equal(document.querySelector('.draft-json').value,'尚未完成的 JSON 修改');assert.equal(document.querySelector('#confirm-explanation').disabled,true);assert.equal(ctx.requests,1);
}));

test('DOM：確認清單後只批次整理錯題，答對與待確認不呼叫解說',async()=>setup(async ctx=>{
  let ui=ctx.make();await ui.ready;ui.renderPaper();
  const confirm=document.querySelector('#confirm-wrong-list');confirm.checked=true;confirm.dispatchEvent(new ctx.dom.window.Event('change'));
  [...document.querySelectorAll('button')].find(n=>n.textContent==='整理這 1 道錯題').click();
  await until(async()=> (await ctx.store.get('session')).paper.questions[0].candidate);
  assert.equal(ctx.requests,1);
  const state=await ctx.store.get('session');assert.equal(state.paper.questions[1].candidate,undefined);assert.equal(state.paper.questions[2].candidate,undefined);
  ui=ctx.make();await ui.ready;ui.renderPaper();assert([...document.querySelectorAll('button')].some(n=>n.textContent==='審核解說草稿'));assert.equal(ctx.requests,1);
}));

test('DOM：舊版分題資料先要求重新讀作答與答案表，不自動扣費',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');delete saved.paper.pages[0].analysisVersion;await ctx.store.put('session',saved);
  const ui=ctx.make();await ui.ready;assert.equal(ui.needsPaperAnalysis(),true);ui.renderPaper();
  assert(document.querySelector('#app').textContent.includes('需要重新分析一次'));
  assert.equal(document.querySelectorAll('.mistake-card').length,0);assert.equal(ctx.requests,0);
}));

test('DOM：缺選項只列待確認，補齊原文後可繼續整理，恢復暫存不重送辨識',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.questions[0].options=['','b','c','d'];await ctx.store.put('session',saved);
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  assert(document.querySelector('#app').textContent.includes('第 1 題：選項 1 缺少'));
  assert(!document.querySelector('#confirm-wrong-list'));
  [...document.querySelectorAll('.mistake-card button')].find(n=>n.textContent==='確認辨識疑點').click();
  await until(()=>location.hash==='#add');ui.renderAdd();
  const generate=document.querySelector('button[type="submit"]');assert.equal(generate.disabled,true);
  const option=document.querySelector('#agent-option0');option.value='a';option.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  assert.equal(generate.disabled,false);
  await until(async()=> (await ctx.store.get('session')).paper.questions[0].input?.options[0]==='a');
  assert.equal(ctx.requests,0);
}));

test('DOM：上傳選頁 PDF 只請求指定頁，相隔頁不帶上一頁；恢復保留原頁碼',async()=>setup(async ctx=>{
  const {PDFDocument}=await import('../site/vendor/pdf-lib.mjs');
  const pdf=await PDFDocument.create();for(let i=1;i<=4;i++)pdf.addPage([300+i,400]);
  const file=new File([await pdf.save()],'exam.pdf',{type:'application/pdf'});
  await ctx.store.delete('session');let ui=ctx.make();await ui.ready;ui.renderPaper();
  const files=document.querySelector('#paper-files');Object.defineProperty(files,'files',{value:[file]});
  files.dispatchEvent(new ctx.dom.window.Event('change'));
  document.querySelector('#paper-page-range').value='4, 1-2';
  const mode=document.querySelector('[aria-label="正解來源"]');mode.value='answer_key';mode.dispatchEvent(new ctx.dom.window.Event('change'));
  const calls=[];
  globalThis.fetch=async(path,options)=>{
    assert.equal(path,'api/split');const value=JSON.parse(options.body);calls.push(value);
    const page=await PDFDocument.load(value.page);assert.equal(page.getPage(0).getWidth(),300+value.pageNumber);
    return {ok:true,json:async()=>({questions:[],answerKeys:value.findAnswerKey && value.pageNumber===4?[{section:'文法',number:1,answer:2,status:'clear',evidence:'答案表第1格=2'}]:[],notices:[]})};
  };
  [...document.querySelectorAll('button')].find(b=>b.textContent==='上傳並找出錯題').click();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('所選頁面比對完成'));
  assert.deepEqual(calls.map(c=>c.pageNumber),[4,1,2]);
  assert.equal(calls[0].findAnswerKey,true);assert.equal(calls[0].isAnswerKeyPage,false);assert.deepEqual(calls[1].answerKeySections,['文法']);
  assert.deepEqual(calls.map(c=>Boolean(c.previousPage)),[false,false,true]);
  assert(document.querySelector('#app').textContent.includes('原檔第 4 頁'));
  const saved=await ctx.store.get('session');assert.deepEqual(saved.paper.pages.map(p=>p.originalPageNumber),[1,2,4]);
  ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(calls.length,3);assert(document.querySelector('#app').textContent.includes('分析原檔頁碼：1、2、4'));
}));

test('DOM：既有暫存科目對不上只顯示一組，人工對應後答對隱藏，不重送模型',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');
  saved.paper.questions.forEach(q=>q.section='文字語彙');
  await ctx.store.put('session',saved);
  let ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(document.querySelectorAll('.section-mapping').length,1);
  assert.equal(document.querySelectorAll('.mistake-card').length,0);
  const select=document.querySelector('.section-mapping select');select.value='文法';select.dispatchEvent(new ctx.dom.window.Event('change'));
  document.querySelector('.section-mapping button').click();
  await until(()=>document.querySelectorAll('.mistake-card').length===2);
  assert(![...document.querySelectorAll('.mistake-card h3')].some(n=>n.textContent==='文法 第2題'));
  const data=await ctx.store.get('session');assert.deepEqual(data.paper.sectionMappings,[{from:'文字語彙',to:'文法'}]);
  ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(document.querySelectorAll('.section-mapping').length,0);assert.equal(ctx.requests,0);
  [...document.querySelectorAll('button')].find(b=>b.textContent==='取消這組科目對應').click();
  await until(()=>document.querySelectorAll('.section-mapping').length===1);
  assert.equal(ctx.requests,0);
}));

test('DOM：指定答案表讀不到時先停住，不繼續花費辨識題目；重開不重送',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.questions=[];saved.paper.answerKeys=[];
  saved.paper.pages.forEach((p,i)=>{p.done=false;p.isAnswerKeyPage=i===1;});await ctx.store.put('session',saved);
  let calls=0;
  globalThis.fetch=async(path,options)=>{calls++;const value=JSON.parse(options.body);assert.equal(value.isAnswerKeyPage,true);return {ok:true,json:async()=>({questions:[],answerKeys:[],notices:['未找到答案表']})};};
  let ui=ctx.make();await ui.ready;ui.renderPaper();
  [...document.querySelectorAll('button')].find(b=>b.textContent==='繼續分析並找錯題').click();
  // Supply source bytes after initial render, before the async save/load finishes.
  await ctx.store.put('page0','data:image/png;base64,YQ==');await ctx.store.put('page1','data:image/png;base64,Yg==');
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('指定的答案表頁未讀到答案'));
  assert.equal(calls,1);assert.equal((await ctx.store.get('session')).paper.pages[0].done,false);
  ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(calls,1);
}));

test('DOM：只重讀已暫存的答案表頁會更新正解、清掉過期草稿，保留人工文字與已存筆記',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');
  saved.paper.questions[0].candidate={...template,id:'old'};
  saved.paper.questions[0].input={question:'人工修正題幹',options:['a','b','c','d'],confirmed:true};
  saved.paper.questions[1].savedNoteId='saved-note';
  saved.paper.questions[1].candidate={...template,id:'saved-note'};
  await ctx.store.put('session',saved);await ctx.store.put('page1','data:image/png;base64,Yg==');
  let calls=0;
  globalThis.fetch=async(path,options)=>{
    calls++;const sent=JSON.parse(options.body);assert.equal(sent.pageNumber,2);assert.equal(sent.isAnswerKeyPage,true);
    return {ok:true,json:async()=>({questions:[],answerKeys:[1,2,3].map(number=>({section:'文法',number,answer:4,status:'clear',evidence:'第'+number+'格=4'})),notices:[]})};
  };
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  [...document.querySelectorAll('button')].find(b=>b.textContent==='只重新讀取這頁的答案表').click();
  await until(async()=> (await ctx.store.get('session')).paper.answerKeys[0].answer===4);
  const state=await ctx.store.get('session');assert.equal(calls,1);assert.equal(state.paper.answerKeys.length,3);
  assert.equal(state.paper.questions[0].candidate,null);assert.equal(state.paper.questions[0].input.question,'人工修正題幹');
  assert.equal(state.paper.questions[1].candidate.id,'saved-note');
}));

test('DOM：答案表不在末頁也能自動找到，暫停恢復不重送搜尋頁；快取題目不遺失',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.questions=[];saved.paper.answerKeys=[];saved.paper.answerKeyMode='auto';
  saved.paper.pages=[1,2,3,4].map(n=>({key:`auto-page${n}`,originalPageNumber:n,done:false,analysisVersion:2,notices:[]}));
  await ctx.store.put('session',saved);
  for(const n of [1,2,3,4])await ctx.store.put(`auto-page${n}`,`data:image/png;base64,${btoa(String(n))}`);
  const calls=[];let release;
  globalThis.fetch=async(path,options)=>{
    assert.equal(path,'api/split');const value=JSON.parse(options.body);calls.push(value);
    if(calls.length===1)await new Promise(resolve=>{release=resolve;});
    const n=value.pageNumber;
    return {ok:true,json:async()=>({questions:n===3?[]:[question(`q${n}`,n,n===1?3:2)],
      answerKeys:n===3?[1,2,4].map(number=>({section:'文法',number,answer:2,status:'clear',evidence:`表格第${number}格=2`})):[],notices:[]})};
  };
  let ui=ctx.make();await ui.ready;ui.renderPaper();
  [...document.querySelectorAll('button')].find(b=>b.textContent==='繼續分析並找錯題').click();
  await until(()=>calls.length===1 && release);
  [...document.querySelectorAll('button')].find(b=>b.textContent==='本頁完成後暫停').click();release();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('已暫停'));
  assert.equal((await ctx.store.get('session')).paper.pages[3].cachedAnalysis.questions[0].number,4);
  ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(calls.length,1);
  [...document.querySelectorAll('button')].find(b=>b.textContent==='繼續分析並找錯題').click();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('所選頁面比對完成'));
  assert.deepEqual(calls.map(c=>c.pageNumber),[4,3,1,2]);
  assert.deepEqual(calls.map(c=>c.findAnswerKey),[true,true,false,false]);
  assert.deepEqual(calls[2].answerKeyCatalog,[{section:'文法',numbers:[1,2,4],pages:[3]}]);
  const state=await ctx.store.get('session');assert.deepEqual(state.paper.questions.map(q=>q.number),[1,2,4]);
  assert.equal(state.paper.answerKeys.length,3);assert(state.paper.pages.every(p=>p.done && !p.cachedAnalysis));
  assert.equal(document.querySelectorAll('.mistake-card').length,1);
}));

test('DOM：搜尋完所選頁仍缺答案表時不重送、不擅自補頁或列出全部題目',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.questions=[];saved.paper.answerKeys=[];saved.paper.answerKeyMode='auto';
  saved.paper.pages.forEach((p,i)=>{p.done=false;p.originalPageNumber=[2,18][i];p.isAnswerKeyPage=false;});
  await ctx.store.put('session',saved);await ctx.store.put('page0','data:image/png;base64,YQ==');await ctx.store.put('page1','data:image/png;base64,Yg==');
  const calls=[];
  globalThis.fetch=async(path,options)=>{const value=JSON.parse(options.body);calls.push(value);return {ok:true,json:async()=>({questions:[question('q'+value.pageNumber,value.pageNumber,2)],answerKeys:[],notices:[]})};};
  let ui=ctx.make();await ui.ready;ui.renderPaper();
  const resume=()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='繼續分析並找錯題').click();resume();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('已檢查所有選取頁面'));
  assert.deepEqual(calls.map(c=>c.pageNumber),[18,2]);assert(calls.every(c=>!c.previousPage));
  assert.equal(document.querySelectorAll('.mistake-card').length,0);
  ui=ctx.make();await ui.ready;ui.renderPaper();resume();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('已檢查所有選取頁面'));
  assert.equal(calls.length,2);assert.equal((await ctx.store.get('session')).paper.pages[0].cachedAnalysis.questions.length,1);
}));

test('DOM：附圖科目簡稱在既有暫存直接自動對應，不需手動選科或呼叫模型',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.questions.forEach(q=>q.section=q.number===2?'言語知識（文字・語彙）':'言・読');
  saved.paper.answerKeys.forEach(k=>k.section='言語知識・読解');await ctx.store.put('session',saved);
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(document.querySelectorAll('.section-mapping').length,0);
  assert.equal(document.querySelectorAll('.mistake-card').length,2);assert.equal(ctx.requests,0);
  assert(document.querySelector('#app').textContent.includes('自動依科目涵義與唯一題號'));
}));

const originalMark=(answer,color,role,extra={})=>({answer,color,role,status:'clear',crossedOut:false,location:'left_of_number',evidence:`題號左側${color}數字${answer}`,...extra});
const separatedFields=()=>({answerSeparation:'clear',correctionAnswer:2,correctionEvidence:'紅筆訂正為2',answerMarks:[originalMark(3,'dark','original',{crossedOut:true}),originalMark(2,'red','correction')]});

test('DOM：原始作答與訂正分欄顯示，解說仍帶入被劃掉的原始答案',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');Object.assign(saved.paper.questions[0],separatedFields(),{userAnswer:2});
  await ctx.store.put('session',saved);
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  const wrong=[...document.querySelectorAll('.mistake-card')].find(card=>card.querySelector('h3').textContent==='文法 第1題');
  assert(wrong);assert(wrong.textContent.includes('訂正答案：2'));assert(wrong.textContent.includes('已被劃掉，仍保留原始紀錄'));
  assert.deepEqual([...wrong.querySelectorAll('select')].map(s=>s.value),['3','2']);
  [...wrong.querySelectorAll('button')].find(b=>b.textContent==='核對並整理這題').click();await until(()=>location.hash==='#add');ui.renderAdd();
  assert.equal(document.querySelector('#agent-userAnswer').value,'3');assert(document.querySelector('#app').textContent.includes('訂正答案：2'));
  const confirm=document.querySelector('#confirm-original');confirm.checked=true;confirm.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  document.querySelector('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>document.querySelector('.draft-json'));assert.equal(ctx.requests,1);
  const restored=await ctx.store.get('session');assert.equal(restored.paper.questions[0].answerMarks[0].answer,3);assert.equal(restored.paper.questions[0].correctionAnswer,2);
}));

test('DOM：筆色不明只確認一次整份文件，重比對與恢復皆不呼叫模型',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');Object.assign(saved.paper.questions[0],separatedFields(),{
    userAnswer:0,markStatus:'unclear',answerSeparation:'needs_rule',candidate:{...template,id:'old-draft'},
    answerMarks:[originalMark(3,'dark','unknown'),originalMark(2,'red','unknown')]
  });await ctx.store.put('session',saved);
  let ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(document.querySelectorAll('[aria-label="整份文件的原始與訂正筆色"]').length,1);
  assert.equal(document.querySelectorAll('.mistake-card').length,1);
  const select=document.querySelector('[aria-label="整份文件的原始與訂正筆色"]');select.value='dark_original';select.dispatchEvent(new ctx.dom.window.Event('change'));
  [...document.querySelectorAll('button')].find(b=>b.textContent==='確認筆色規則，重新比對').click();
  await until(()=>document.querySelectorAll('.mistake-card').length===2);
  const stored=await ctx.store.get('session');assert.equal(stored.paper.markingRuleOverride.originalColor,'dark');assert.equal(stored.paper.questions[0].candidate,null);
  ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(ctx.requests,0);assert(document.querySelector('#app').textContent.includes('深色為原始，紅色為訂正'));
  [...document.querySelectorAll('button')].find(b=>b.textContent==='取消已確認的筆色規則').click();
  await until(()=>document.querySelectorAll('.mistake-card').length===1);assert.equal(ctx.requests,0);
}));

test('DOM：文件結構顯示實際總頁數與印刷頁碼，後續辨識帶入已知筆跡觀察',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.totalPages=18;saved.paper.pages[0].originalPageNumber=2;saved.paper.pages[1].originalPageNumber=18;
  saved.paper.pages[0].documentInfo={examYear:2026,examMonth:7,level:'N2',printedPage:'25-2-II-言・読-1',subjects:['vocabulary'],handwritingObservations:['題號左側深色數字'],originalMarking:'深色3被紅線劃掉',correctionMarking:'旁有紅色2',markingRuleStatus:'clear',structureEvidence:'頁首2026年7月N2'};
  saved.paper.pages[1].done=false;await ctx.store.put('session',saved);
  await ctx.store.put('page0','data:image/png;base64,YQ==');await ctx.store.put('page1','data:image/png;base64,Yg==');
  let sent;
  globalThis.fetch=async(path,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({questions:[],answerKeys:[],notices:[]})};};
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  const text=document.querySelector('#app').textContent;assert(text.includes('原始檔總頁數：18'));assert(text.includes('25-2-II-言・読-1'));assert(text.includes('語彙所在原檔頁：2'));
  [...document.querySelectorAll('button')].find(b=>b.textContent==='繼續分析並找錯題').click();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('所選頁面比對完成'));
  assert.deepEqual(sent.documentContext.selectedPages,[2,18]);assert.equal(sent.documentContext.totalPages,18);
  assert(sent.documentContext.markingObservations.includes('題號左側深色數字'));
}));

test('DOM：舊暫存直接採用紅／紫筆正解，不再要求跨大題配對，保留舊草稿備份',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');delete saved.paper.answerSourceMode;
  Object.assign(saved.paper.questions[0],separatedFields(),{section:'言・読',candidate:{...template,id:'old-key-draft'}});
  saved.paper.questions[0].answerMarks[1].color='purple';saved.paper.questions[0].answerMarks[1].evidence='第1題旁紫筆數字2';
  saved.paper.questions[1].savedNoteId='saved-note';saved.paper.questions[1].candidate={...template,id:'saved-note'};
  await ctx.store.put('session',saved);
  const restored=ctx.make();await restored.ready;restored.renderPaper();
  assert.equal(document.querySelectorAll('.section-mapping').length,0);assert.equal(document.querySelectorAll('.mistake-card').length,1);
  assert(!document.querySelector('#app').textContent.includes('科目對應待確認'));
  assert(document.querySelector('#app').textContent.includes('紅／紫筆正解：2'));
  assert.equal(document.querySelectorAll('[aria-label="整份文件的原始與訂正筆色"]').length,0);
  const stored=await ctx.store.get('session');assert.equal(stored.paper.answerSourceMode,'annotations');assert.equal(stored.paper.questions[0].previousDraft.candidate.id,'old-key-draft');
  assert.equal(stored.paper.questions[1].candidate.id,'saved-note');assert.equal(ctx.requests,0);
}));

test('DOM：預設上傳只讀題目頁紅紫正解；不用答案表，確認錯題清單後直接生成解說',async()=>setup(async ctx=>{
  const {PDFDocument}=await import('../site/vendor/pdf-lib.mjs');const pdf=await PDFDocument.create();for(let i=0;i<3;i++)pdf.addPage();
  const file=new File([await pdf.save()],'marked.pdf',{type:'application/pdf'});
  await ctx.store.delete('session');let ui=ctx.make();await ui.ready;ui.renderPaper();
  const files=document.querySelector('#paper-files');Object.defineProperty(files,'files',{value:[file]});files.dispatchEvent(new ctx.dom.window.Event('change'));
  document.querySelector('#paper-page-range').value='1-2';assert.equal(document.querySelector('[aria-label="正解來源"]').value,'annotations');
  const calls=[];
  globalThis.fetch=async(path,options)=>{
    const sent=JSON.parse(options.body);calls.push({path,sent});
    if(path==='api/draft'){
      assert.equal(sent.userAnswer,3);assert.equal(sent.correctAnswer,2);assert.match(sent.answerSource,/使用者指定紅／紫筆/);
      return {ok:true,json:async()=>({draft:{...template,id:'annotation-draft',number:1,userAnswer:3,correctAnswer:2},trace:[]})};
    }
    assert.equal(path,'api/split');assert.equal(sent.answerCrops.length,2);assert(sent.page.startsWith('data:image/jpeg;'));assert.equal(sent.answerSourceMode,'annotations');assert.equal(sent.findAnswerKey,false);assert.equal(sent.isAnswerKeyPage,false);
    const number=sent.pageNumber;
    const extracted=question('q'+number,number,number===1?3:2);
    Object.assign(extracted,separatedFields(),{answerMarks:[originalMark(number===1?3:2,'dark','original'),originalMark(2,number===1?'purple':'red','correction')]});
    return {ok:true,json:async()=>({questions:[extracted],answerKeys:[],notices:[]})};
  };
  [...document.querySelectorAll('button')].find(b=>b.textContent==='上傳並找出錯題').click();
  await until(()=>document.querySelector('#paper-status')?.textContent.includes('所選頁面比對完成'));
  assert.deepEqual(calls.map(c=>c.sent.pageNumber),[1,2]);assert.equal(document.querySelectorAll('.mistake-card').length,1);
  assert(!document.querySelector('#app').textContent.includes('科目對應待確認'));assert(![...document.querySelectorAll('h2')].some(h=>h.textContent==='答案表'));
  const confirm=document.querySelector('#confirm-wrong-list');confirm.checked=true;confirm.dispatchEvent(new ctx.dom.window.Event('change'));
  [...document.querySelectorAll('button')].find(b=>b.textContent==='整理這 1 道錯題').click();
  await until(async()=> (await ctx.store.get('session')).paper.questions[0].candidate);
  assert.equal(calls.filter(c=>c.path==='api/draft').length,1);
  const saved=await ctx.store.get('session');assert.equal(saved.paper.questions[0].candidate.userAnswer,3);
  ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(calls.length,3);
}));

test('DOM：缺少紅紫正解只計數；正解筆跡模糊才列單題疑點，不出現科目選擇',async()=>setup(async ctx=>{
  const saved=await ctx.store.get('session');saved.paper.answerSourceMode='annotations';
  Object.assign(saved.paper.questions[0],separatedFields(),{answerMarks:[originalMark(3,'dark','original'),originalMark(0,'purple','correction',{status:'unclear',evidence:'紫色數字模糊'})]});
  await ctx.store.put('session',saved);
  const ui=ctx.make();await ui.ready;ui.renderPaper();
  assert.equal(document.querySelectorAll('.mistake-card').length,1);assert.equal(document.querySelectorAll('.section-mapping').length,0);
  assert(document.querySelector('#app').textContent.includes('缺少劃線辨識資料（未判定）'));assert(document.querySelector('#app').textContent.includes('紅／紫筆正解不清楚'));
  assert.equal(ctx.requests,0);
}));

test('DOM：劃錯但缺正解保留錯題，按大題整理且批次只送完整題；恢復不重跑',async()=>setup(async ctx=>{
 const saved=await ctx.store.get('session');saved.paper.answerSourceMode='annotations';
 const review=status=>({status,crossingColor:status==='crossed_out'?'red':'none',evidence:status==='crossed_out'?'紅線穿過深藍原始作答':'確認深藍作答沒有被劃掉'});
 const ready=saved.paper.questions[0];Object.assign(ready,separatedFields(),{groupNumber:1,answerMarks:[originalMark(3,'dark','original',{crossedOut:true}),originalMark(2,'red','correction')],correctionReview:review('crossed_out')});
 const right=saved.paper.questions[1];Object.assign(right,separatedFields(),{groupNumber:1,answerMarks:[originalMark(2,'dark','original')],correctionAnswer:0,correctionEvidence:'',correctionReview:review('not_crossed_out')});
 const missing=saved.paper.questions[2];Object.assign(missing,separatedFields(),{groupNumber:7,userAnswer:3,markStatus:'marked',answerMarks:[originalMark(3,'dark','original',{crossedOut:true})],correctionAnswer:0,correctionEvidence:'',correctionReview:review('crossed_out')});
 await ctx.store.put('session',saved);let ui=ctx.make();await ui.ready;ui.renderPaper();
 assert.equal(document.querySelectorAll('.mistake-card').length,2);assert(document.querySelector('#app').textContent.includes('問題7 · 錯題 3'));assert(document.querySelector('#app').textContent.includes('已確認錯題，資料待補'));
 let calls=0;globalThis.fetch=async(path,options)=>{calls++;assert.equal(path,'api/draft');const sent=JSON.parse(options.body);assert.equal(sent.number,1);assert.equal(sent.correctAnswer,2);return {ok:true,json:async()=>({draft:{...template,id:'ready-only',number:1,userAnswer:3,correctAnswer:2},trace:[]})};};
 const confirm=document.querySelector('#confirm-wrong-list');confirm.checked=true;confirm.dispatchEvent(new ctx.dom.window.Event('change'));
 [...document.querySelectorAll('button')].find(b=>b.textContent==='整理這 1 道錯題').click();await until(async()=>(await ctx.store.get('session')).paper.questions[0].candidate);
 assert.equal(calls,1);ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(calls,1);assert.equal(document.querySelectorAll('.mistake-card').length,2);
 const missingCard=[...document.querySelectorAll('.mistake-card')].find(c=>c.textContent.includes('問題7 · 第 3 題'));
 [...missingCard.querySelectorAll('button')].find(b=>b.textContent==='核對並整理這題').click();await until(()=>location.hash==='#add');ui.renderAdd();assert(document.querySelector('button[type="submit"]').disabled);await tick();
}));

test('DOM：恢復截圖中的未劃錯題，沒有紅紫正解文字不再觸發衝突，不重送 API',async()=>setup(async ctx=>{
 const saved=await ctx.store.get('session');saved.paper.answerSourceMode='annotations';
 const q=saved.paper.questions[0];Object.assign(q,separatedFields(),{number:1,groupNumber:1,userAnswer:1,answerMarks:[originalMark(1,'dark','original')],correctionAnswer:0,correctionEvidence:'未見紅／紫筆正解標記',correctionReview:{status:'not_crossed_out',crossingColor:'none',evidence:"題號1左側有深藍色'1'，未見紅筆劃線"}});
 saved.paper.questions=[q];await ctx.store.put('session',saved);const ui=ctx.make();await ui.ready;ui.renderPaper();
 assert.equal(document.querySelectorAll('.mistake-card').length,0);const correct=[...document.querySelectorAll('.stat')].find(n=>n.textContent.includes('答對（已隱藏）'));assert.equal(correct.querySelector('strong').textContent,'1');assert.equal(ctx.requests,0);
}));

test('DOM：辨識圖片預覽只產生本機圖片，不重讀已完成頁或呼叫 AI',async()=>setup(async ctx=>{
 const saved=await ctx.store.get('session');saved.paper.answerSourceMode='annotations';await ctx.store.put('session',saved);await ctx.store.put('page0','data:application/pdf;base64,YQ==');
 const ui=ctx.make();await ui.ready;ui.renderPaper();
 const load=[...document.querySelectorAll('button')].find(b=>b.textContent==='準備並查看辨識圖片（不呼叫 AI）');assert(load);load.click();
 await until(()=>document.querySelectorAll('.recognition-visuals img').length===3);assert.equal(ctx.requests,0);assert.equal((await ctx.store.get('session')).paper.pages[0].done,true);
 assert((await ctx.store.get('visual:page0:v1')).answerCrops.length===2);await tick();
}));

test('DOM v6：兩頁一次原生PDF，初次不裁切、不擷取原文；確認後批次擷取並保留解說功能',async()=>setup(async ctx=>{
 const {PDFDocument}=await import('../site/vendor/pdf-lib.mjs');const pdf=await PDFDocument.create();pdf.addPage();pdf.addPage();const bytes=await pdf.save(),file=new File([bytes],'native.pdf',{type:'application/pdf'});
 await ctx.store.delete('session');const calls=[];let renders=0;
 const options={recognitionMode:'native-conditional',prepareVisuals:async()=>{renders++;throw Error('must not crop');}};
 let ui=ctx.make(options);await ui.ready;ui.renderPaper();
 const files=document.querySelector('#paper-files');Object.defineProperty(files,'files',{value:[file]});files.dispatchEvent(new ctx.dom.window.Event('change'));
 const rows=[{section:'言語知識・問題1',question_number:1,original_answer:3,corrected_answer:2,pdf_page:1,evidence:'深藍3，紅筆2',status:'corrected_wrong'},{section:'言語知識・問題1',question_number:2,original_answer:1,corrected_answer:null,pdf_page:2,evidence:'深藍1，檢查無訂正數字',status:'correct'}];
 globalThis.fetch=async(path,options)=>{const sent=JSON.parse(options.body);calls.push({path,sent});
  if(path==='api/detect'){assert(sent.document.startsWith('data:application/pdf'));assert.deepEqual(sent.pageNumbers,[1,2]);assert(!sent.page && !sent.answerCrops);return {ok:true,json:async()=>({questions:rows,uncertain_questions:[],processed_pages:[1,2],skipped_pages:[],metrics:{model_calls:1,tool_calls:0,input_tokens:100,output_tokens:80,model_ms:50},recognitionVersion:6})};}
  if(path==='api/extract'){assert.equal(sent.targets.length,1);assert.equal(sent.targets[0].question_number,1);return {ok:true,json:async()=>({questions:[{section:rows[0].section,question_number:1,pdf_page:1,question:template.question,context:'',options:template.options,source_pages:[1]}],notices:[],metrics:{model_calls:1,input_tokens:80,output_tokens:80}})};}
  assert.equal(path,'api/draft');assert.equal(sent.userAnswer,3);assert.equal(sent.correctAnswer,2);return {ok:true,json:async()=>({draft:{...template,id:'native-generated',number:1,userAnswer:3,correctAnswer:2},trace:[]})};
 };
 [...document.querySelectorAll('button')].find(b=>b.textContent==='上傳並找出錯題').click();await until(()=>document.querySelector('#paper-status')?.textContent.includes('PDF 批次辨識完成'));
 assert.equal(calls.length,1);assert.equal(renders,0);assert.equal(document.querySelectorAll('.mistake-card').length,1);assert(!document.querySelector('#app').textContent.includes(template.question));
 const saved=await ctx.store.get('session');assert.equal(saved.paper.questions[0].needsExtraction,true);assert.equal(await ctx.store.get(saved.paper.pages[0].key),undefined);
 const confirm=document.querySelector('#confirm-wrong-list');confirm.checked=true;confirm.dispatchEvent(new ctx.dom.window.Event('change'));[...document.querySelectorAll('button')].find(b=>b.textContent==='整理這 1 道錯題').click();
 await until(async()=>(await ctx.store.get('session')).paper.questions[0].candidate);assert.deepEqual(calls.map(c=>c.path),['api/detect','api/extract','api/draft']);
 ui=ctx.make(options);await ui.ready;ui.renderPaper();assert.equal(calls.length,3);assert.equal(renders,0);
}));

test('DOM：已有顛倒人工答案可由使用者交換，保存且不重送 API',async()=>setup(async ctx=>{
 const state=await ctx.store.get('session');state.paper.answerSourceMode='annotations';
 const q=state.paper.questions[0];q.correctionAnswer=3;q.correctionEvidence='題號30左側可見黑色「2」及其上方紅色「3」，兩者不同，為訂正。';
 q.answerOverrides={userAnswer:3,correctAnswer:2};state.paper.questions=[q];
 await ctx.store.put('session',state);
 let ui=ctx.make();await ui.ready;ui.renderPaper();
 assert.match(document.querySelector('#app').textContent,/紅／紫筆正解：2/);
 const apply=[...document.querySelectorAll('button')].find(n=>n.textContent==='交換原始答案與正解');assert(apply);apply.click();
 await until(()=>[...document.querySelectorAll('.answer-pair select')].map(s=>s.value).join(',')==='2,3');
 assert.deepEqual((await ctx.store.get('session')).paper.questions[0].answerOverrides,{userAnswer:2,correctAnswer:3});
 ui=ctx.make();await ui.ready;ui.renderPaper();
 assert.match(document.querySelector('#app').textContent,/紅／紫筆正解：3/);
 assert(!document.querySelector('#app').textContent.includes('套用筆色紀錄'));
 assert.equal(ctx.requests,0);
}));

test('DOM：指定頁重查須點擊才呼叫一次，能把隱藏的答對題改列錯題',async()=>setup(async ctx=>{
 const saved=await ctx.store.get('session');const q=question('native',37,3);
 q.detection={section:'問題7',question_number:37,original_answer:3,corrected_answer:null,pdf_page:9,evidence:'深藍3',status:'correct'};q.needsExtraction=true;
 Object.assign(saved.paper,{recognitionVersion:6,recognitionMode:'native-conditional',stageAComplete:true,fallbackAttempted:false,answerSourceMode:'annotations',questions:[q],pages:[{key:'p9',originalPageNumber:9,done:true,analysisVersion:2,notices:[]}],detectionResult:{questions:[q.detection],uncertain_questions:[],processed_pages:[9],skipped_pages:[]}});
 await ctx.store.put('p9','data:image/jpeg;base64,YQ==');await ctx.store.put('session',saved);
 let calls=0;globalThis.fetch=async(path,options)=>{calls++;assert.equal(path,'api/detect');assert.deepEqual(JSON.parse(options.body).pageNumbers,[9]);return {ok:true,json:async()=>({questions:[{...q.detection,corrected_answer:1,status:'corrected_wrong',evidence:'深藍3、紅1'}],uncertain_questions:[],processed_pages:[9],skipped_pages:[],metrics:{model_calls:1}})};};
 const ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(calls,0);assert.equal(document.querySelectorAll('.mistake-card').length,0);
 document.querySelector('[aria-label="需重查筆跡的原檔頁碼"]').value='9';
 [...document.querySelectorAll('button')].find(n=>n.textContent==='重查指定頁筆跡（會使用 API）').click();
 await until(()=>document.querySelectorAll('.mistake-card').length===1);
 assert.equal(calls,1);assert.deepEqual([...document.querySelectorAll('.answer-pair select')].map(n=>n.value),['3','1']);
 assert.equal((await ctx.store.get('session')).paper.recognitionReviews.length,1);
}));

test('DOM：審核存檔後從清單移除，恢復不再出現；最後一題存檔自動回筆記頁',async()=>setup(async ctx=>{
 const saved=await ctx.store.get('session');
 const first=question('review-first',1,3),second=question('review-second',4,3);
 first.candidate={...template,id:'review-note-1',number:1,userAnswer:3,correctAnswer:2};second.candidate={...template,id:'review-note-2',number:4,userAnswer:3,correctAnswer:2};
 saved.paper.questions=[first,second];saved.paper.answerKeys=[1,4].map(number=>({section:'文法',number,answer:2,status:'clear',evidence:'答案表印刷為2',page:1}));
 await ctx.store.put('session',saved);let ui=ctx.make();await ui.ready;ui.renderPaper();
 const reviewAndSave=async()=>{
  [...document.querySelectorAll('.mistake-card button')].find(b=>b.textContent==='審核解說草稿').click();await until(()=>location.hash==='#add');ui.renderAdd();
  const review=document.querySelector('#confirm-explanation');review.checked=true;review.dispatchEvent(new ctx.dom.window.Event('change'));
  [...document.querySelectorAll('button')].find(b=>b.textContent==='確認內容，存入個人題庫').click();
 };
 await reviewAndSave();await until(()=>location.hash==='#paper');ui.renderPaper();
 assert.equal(document.querySelectorAll('.mistake-card').length,1);assert.match(document.querySelector('.mistake-card h3').textContent,/第4題/);
 assert.equal((await ctx.store.get('session')).paper.questions[0].savedNoteId,'review-note-1');
 ui=ctx.make();await ui.ready;ui.renderPaper();assert.equal(document.querySelectorAll('.mistake-card').length,1);
 await reviewAndSave();await until(()=>location.hash==='#notes');
 const state=await ctx.store.get('session');assert(state.paper.questions.every(q=>q.savedNoteId));assert.equal(JSON.parse(localStorage.getItem('mistake-lab:personal:v1')).length,2);
 ui.renderPaper();assert.equal(document.querySelectorAll('.mistake-card').length,0);assert.equal(ctx.requests,0);
}));
test('DOM：錯題草稿審核完成但還有疑點時仍回整理頁，已存題目不重複顯示',async()=>setup(async ctx=>{
 const saved=await ctx.store.get('session');saved.paper.questions[0].candidate={...template,id:'review-with-pending',number:1,userAnswer:3,correctAnswer:2};
 await ctx.store.put('session',saved);const ui=ctx.make();await ui.ready;ui.renderPaper();
 [...document.querySelectorAll('.mistake-card button')].find(b=>b.textContent==='審核解說草稿').click();await until(()=>location.hash==='#add');ui.renderAdd();
 const review=document.querySelector('#confirm-explanation');review.checked=true;review.dispatchEvent(new ctx.dom.window.Event('change'));
 [...document.querySelectorAll('button')].find(b=>b.textContent==='確認內容，存入個人題庫').click();await until(()=>location.hash==='#paper');ui.renderPaper();
 assert.equal(document.querySelectorAll('.mistake-card').length,1);assert.match(document.querySelector('.mistake-card h3').textContent,/第3題/);assert.equal(ctx.requests,0);
}));
