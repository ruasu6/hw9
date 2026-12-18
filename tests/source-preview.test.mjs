import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {renderPdfPreview} from '../site/pdf-preview.mjs';
import {createSourcePreview} from '../site/source-preview.mjs';
const pdf='data:application/pdf;base64,YQ==',image='data:image/jpeg;base64,Yg==';
const tick=()=>new Promise(r=>setImmediate(r));
async function until(check){for(let i=0;i<100;i++){if(check())return;await tick();}throw Error('Preview did not settle');}
function pdfHarness({fail=false,pages=1}={}){
 const state={renders:0,destroyed:0,canvases:0};
 const options={getPdfLibrary:async()=>({AnnotationMode:{ENABLE:1},getDocument:opts=>{
  assert.equal(opts.isEvalSupported,false);assert(String(opts.cMapUrl).includes('cmaps'));assert(String(opts.standardFontDataUrl).includes('standard_fonts'));assert(String(opts.wasmUrl).includes('wasm'));
  return {destroy:async()=>{state.destroyed++;},promise:Promise.resolve({numPages:pages,getPage:async()=>({getViewport:({scale})=>({width:600*scale,height:800*scale}),render:args=>{state.renders++;assert.equal(args.annotationMode,1);assert.equal(args.viewport.height,2200);assert.match(args.background,/255/);return {promise:fail?Promise.reject(Error('render failure')):Promise.resolve()};}})})};}}),createCanvas:(width,height)=>{state.canvases++;state.canvas={width,height,getContext:()=>({}),toDataURL:(type,quality)=>{assert.equal(type,'image/jpeg');assert.equal(quality,.95);return image;}};return state.canvas;}};
 return {state,options};
}
test('原頁顯示只渲染一張彩色圖片、保留註解，不產生裁切或模型請求',async()=>{
 const h=pdfHarness();assert.equal(await renderPdfPreview(pdf,h.options),image);assert.equal(h.state.renders,1);assert.equal(h.state.canvases,1);assert.equal(h.state.destroyed,1);assert.equal(h.state.canvas.width,1);
});
test('預覽渲染失敗或非單頁時清理PDF與畫布，拒絕非PDF資料',async()=>{
 const h=pdfHarness({fail:true});await assert.rejects(()=>renderPdfPreview(pdf,h.options),/render failure/);assert.equal(h.state.destroyed,1);assert.equal(h.state.canvas.width,1);
 const multi=pdfHarness({pages:2});await assert.rejects(()=>renderPdfPreview(pdf,multi.options),/單頁/);assert.equal(multi.state.destroyed,1);assert.equal(multi.state.canvases,0);
 await assert.rejects(()=>renderPdfPreview(image,h.options),/格式/);
});
async function domTest(run){
 const dom=new JSDOM('<main></main>',{url:'https://example.test/#paper'}),oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,urls=new Map(),revoked=[];
 URL.createObjectURL=blob=>{const url=`blob:test-${urls.size}`;urls.set(url,blob);return url;};URL.revokeObjectURL=url=>revoked.push(url);
 const el=(tag,attrs={},...children)=>{const n=dom.window.document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='className')n.className=v;else n.setAttribute(k,v);}n.append(...children);return n;};const p=t=>el('p',{},t);
 const paper={pages:[{key:'p2',originalPageNumber:2}]};
 try{await run({dom,el,p,paper,urls,revoked,mount:n=>dom.window.document.querySelector('main').append(n),open:n=>{n.open=true;}});}finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;dom.window.close();}
}
test('展開才本機渲染，無iframe；PDF連結及圖片皆可用，同頁可重用快取',async()=>domTest(async h=>{
 let renders=0,reads=0;
 const source=createSourcePreview({...h,store:{get:async()=>{reads++;return pdf;}},renderPdf:async data=>{assert.equal(data,pdf);renders++;return image;}});
 const a=source.view(h.paper,[0,0]);h.mount(a);assert.equal(reads,0);h.open(a);await until(()=>a.querySelector('img'));
 assert.equal(renders,1);assert.equal(reads,1);assert.equal(a.querySelector('iframe'),null);assert.match(a.querySelector('h4').textContent,/第 2 頁/);
 assert.equal(h.urls.get(a.querySelector('a').href).type,'application/pdf');assert.equal(h.urls.get(a.querySelector('img').src).type,'image/jpeg');
 const b=source.view(h.paper,[0]);h.mount(b);h.open(b);await until(()=>b.querySelector('img'));assert.equal(renders,1);
 source.cleanup();assert.equal(h.revoked.length,4);
}));
test('PDF繪圖失敗顯示錯誤並保留原檔連結，收合再開可重試',async()=>domTest(async h=>{
 let attempts=0;const source=createSourcePreview({...h,store:{get:async()=>pdf},renderPdf:async()=>{if(++attempts===1)throw Error('worker failure');return image;}});
 const d=source.view(h.paper,[0]);h.mount(d);h.open(d);await until(()=>d.textContent.includes('預覽失敗'));
 assert(d.querySelector('a'));assert.equal(d.querySelector('iframe'),null);d.open=false;h.open(d);await until(()=>d.querySelector('img'));assert.equal(attempts,2);source.cleanup();
}));
test('離開頁面後不把延遲預覽寫回畫面，照片直接顯示不載入PDF渲染',async()=>domTest(async h=>{
 let release;const source=createSourcePreview({...h,store:{get:async()=>pdf},renderPdf:()=>new Promise(r=>{release=r;})});
 const d=source.view(h.paper,[0]);h.mount(d);h.open(d);await until(()=>release);source.cleanup();release(image);await tick();assert.equal(d.querySelector('img'),null);assert.equal(h.revoked.length,1);
 const photo=createSourcePreview({...h,store:{get:async()=>image},renderPdf:()=>{throw Error('must not render photo');}});const f=photo.view(h.paper,[0]);h.mount(f);h.open(f);await until(()=>f.querySelector('img'));photo.cleanup();
}));
