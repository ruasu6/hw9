import test from 'node:test';
import assert from 'node:assert/strict';
import {answerCropRegions,prepareRecognitionVisuals,getPageVisuals} from '../site/paper-visuals.mjs';
import {splitPaperPage} from '../server/paper.mjs';
import {claudeRequest} from '../server/model.mjs';
const image='data:image/jpeg;base64,YQ==';
function canvasHarness(){
 const canvases=[];
 const createCanvas=(width,height)=>{const operations=[],ctx={fillRect:(...args)=>operations.push(['fill',...args]),drawImage:(...args)=>operations.push(['draw',...args])};const canvas={width,height,getContext:()=>ctx,toDataURL:(type,quality)=>{operations.push(['encode',type,quality]);return image;},operations};canvases.push(canvas);return canvas;};
 return {createCanvas,canvases};
}
test('作答欄切成保留題號的上／下兩區，重疊且不超出頁面',()=>{
 for(const [w,h] of [[1980,2800],[2800,1980],[10,10]]){
  const [top,bottom]=answerCropRegions(w,h);assert(top.y+top.height>bottom.y);
  for(const r of [top,bottom]){assert(r.x>=0 && r.y>=0 && r.x+r.width<=w && r.y+r.height<=h);assert(r.width>0 && r.height>0);}
 }assert.throws(()=>answerCropRegions(0,2800));
});
test('照片產生白底彩色整頁和兩張裁切，不改原始資料或額外請求',async()=>{
 const h=canvasHarness();let loads=0;
 const result=await prepareRecognitionVisuals(image,{...h,loadImage:async data=>{loads++;assert.equal(data,image);return {width:1980,height:2800};}});
 assert.equal(loads,1);assert.equal(result.answerCrops.length,2);assert.deepEqual(result.sourceSize,{width:1980,height:2800});
 assert.equal(h.canvases.length,4);assert.deepEqual(h.canvases[1].operations.find(op=>op[0]==='draw').slice(-2),[1109,1568]);
 assert(h.canvases[2].operations.some(op=>op[0]==='draw' && op.length===10));assert(h.canvases.every(c=>c.width===1 && c.height===1));
});
test('PDF 只渲染已選單頁，包含註解筆跡，失敗也釋放資源',async()=>{
 const h=canvasHarness();let destroyed=0,rendered=0;
 const library={AnnotationMode:{ENABLE:1},getDocument:options=>{assert(options.data instanceof Uint8Array);assert.equal(options.isEvalSupported,false);return {destroy:async()=>{destroyed++;},promise:Promise.resolve({numPages:1,getPage:async number=>{assert.equal(number,1);return {getViewport:({scale})=>({width:600*scale,height:800*scale}),render:options=>{assert.equal(options.annotationMode,1);assert.match(options.background,/255/);rendered++;return {promise:Promise.resolve()};}};}})};}};
 const result=await prepareRecognitionVisuals('data:application/pdf;base64,YQ==',{...h,getPdfLibrary:async()=>library});assert.equal(rendered,1);assert.equal(destroyed,1);assert.equal(result.sourceSize.height,2800);
 library.getDocument=()=>({promise:Promise.resolve({numPages:2}),destroy:async()=>{destroyed++;}});
 await assert.rejects(prepareRecognitionVisuals('data:application/pdf;base64,YQ==',{...h,getPdfLibrary:async()=>library}),/單頁/);assert.equal(destroyed,2);
});
test('圖片快取可重用，原頁遺失或渲染失敗不偷偷降級送出',async()=>{
 const values=new Map([['page9',image]]),store={get:async k=>values.get(k),put:async(k,v)=>values.set(k,v)};let calls=0;
 const render=async()=>{calls++;return {version:1,fullPage:image,answerCrops:[image,image]};};
 await getPageVisuals(store,{key:'page9'},render);await getPageVisuals(store,{key:'page9'},render);assert.equal(calls,1);
 await assert.rejects(getPageVisuals(store,{key:'missing'},render),/原頁暫存/);
 values.delete('visual:page9:v1');await assert.rejects(getPageVisuals(store,{key:'page9'},async()=>{throw Error('render failure');}));
});
test('同次模型請求含整頁與上下兩張放大圖，拒絕錯誤裁切輸入',async()=>{
 let calls=0;
 const model=async payload=>{calls++;const images=claudeRequest(payload,'test').messages[0].content.filter(c=>c.type==='image');assert.equal(images.length,3);assert.match(JSON.stringify(payload.input),/不是新頁面/);return {output:[{content:[{type:'output_text',text:JSON.stringify({questions:[],answerKeys:[],notices:[]})}]}]};};
 const result=await splitPaperPage({pageNumber:9,page:image,answerSourceMode:'annotations',answerCrops:[image,image]},model);assert.equal(calls,1);assert.equal(result.visualVersion,1);
 for(const crops of [[image],['data:application/pdf;base64,YQ==',image],[image,{},image]])await assert.rejects(splitPaperPage({pageNumber:9,page:image,answerCrops:crops},model),/作答欄放大圖/);
 assert.equal(calls,1);
});
