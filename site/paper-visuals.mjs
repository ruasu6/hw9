// All rendering/cropping is local. Never fetch a document URL or read an unselected page.
export const VISUAL_VERSION=1;
const RENDER_EDGE=2800,FULL_EDGE=1568,MAX_DATA=5700000;
let pdfLibrary;
async function defaultPdfLibrary(){
  const library=await (pdfLibrary ||= import('./vendor/pdfjs/pdf.mjs'));
  library.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.mjs',import.meta.url).href;
  return library;
}
export function answerCropRegions(width,height){
  if(!Number.isFinite(width) || !Number.isFinite(height) || width<1 || height<1)throw Error('頁面尺寸無效。');
  // Include the answer and printed question number; overlap the horizontal seam.
  return [[.025,.06,.34,.52],[.025,.48,.34,.49]].map(([x,y,w,h])=>({
    x:Math.floor(width*x),y:Math.floor(height*y),width:Math.max(1,Math.ceil(width*w)),height:Math.max(1,Math.ceil(height*h))
  })).map(r=>({...r,width:Math.min(r.width,width-r.x),height:Math.min(r.height,height-r.y)}));
}
function defaultCanvas(width,height){const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;return canvas;}
async function defaultImage(data){
  const image=new Image();image.src=data;
  await image.decode();return image;
}
function scaledSize(width,height,edge){const scale=Math.min(1,edge/Math.max(width,height));return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];}
function encode(canvas){
  // White background is applied before drawing; JPEG retains RGB ink information.
  for(const quality of [.94,.86,.76]){const data=canvas.toDataURL('image/jpeg',quality);if(/^data:image\/jpeg;base64,/.test(data) && data.length<=MAX_DATA)return data;}
  throw Error('彩色辨識圖片過大，請改用較小的頁面照片。');
}
export async function prepareRecognitionVisuals(data,{getPdfLibrary=defaultPdfLibrary,createCanvas=defaultCanvas,loadImage=defaultImage}={}){
  if(typeof data!=='string' || data.length>MAX_DATA)throw Error('原頁資料無效或過大。');
  let source,loadingTask;
  try{
    if(data.startsWith('data:application/pdf;base64,')){
      const pdfjs=await getPdfLibrary();
      const bytes=Uint8Array.from(atob(data.split(',')[1]),c=>c.charCodeAt(0));
      const base=new URL('./vendor/pdfjs/',import.meta.url);
      loadingTask=pdfjs.getDocument({data:bytes,cMapUrl:new URL('cmaps/',base).href,cMapPacked:true,
        standardFontDataUrl:new URL('standard_fonts/',base).href,wasmUrl:new URL('wasm/',base).href,
        isEvalSupported:false});
      const pdf=await loadingTask.promise;
      if(pdf.numPages!==1)throw Error('只允許渲染已選取、已拆分的單頁 PDF。');
      const page=await pdf.getPage(1),native=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:RENDER_EDGE/Math.max(native.width,native.height)});
      source=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      await page.render({canvasContext:source.getContext('2d'),viewport,background:'rgb(255,255,255)',annotationMode:pdfjs.AnnotationMode?.ENABLE ?? 1}).promise;
    }else if(/^data:image\/(png|jpeg|webp);base64,/.test(data)){
      const original=await loadImage(data),width=original.naturalWidth || original.width,height=original.naturalHeight || original.height;
      if(!width || !height)throw Error('無法讀取圖片尺寸。');
      const [w,h]=scaledSize(width,height,RENDER_EDGE);source=createCanvas(w,h);
      const context=source.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,w,h);context.drawImage(original,0,0,w,h);
    }else throw Error('只支援 PDF 單頁或彩色頁面照片。');
    const width=source.width,height=source.height,regions=answerCropRegions(width,height);
    const [fullWidth,fullHeight]=scaledSize(width,height,FULL_EDGE),full=createCanvas(fullWidth,fullHeight);
    const context=full.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,fullWidth,fullHeight);context.drawImage(source,0,0,fullWidth,fullHeight);
    const fullPage=encode(full);full.width=full.height=1;
    const answerCrops=regions.map(region=>{
      const canvas=createCanvas(region.width,region.height),ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,region.width,region.height);
      ctx.drawImage(source,region.x,region.y,region.width,region.height,0,0,region.width,region.height);
      const data=encode(canvas);canvas.width=canvas.height=1;return data;
    });
    return {version:VISUAL_VERSION,fullPage,answerCrops,regions,sourceSize:{width,height}};
  }finally{if(source)source.width=source.height=1;await loadingTask?.destroy();}
}
export async function getPageVisuals(store,page,renderer=prepareRecognitionVisuals){
  const key=`visual:${page.key}:v${VISUAL_VERSION}`,cached=await store.get(key);
  if(cached?.version===VISUAL_VERSION && cached.fullPage && cached.answerCrops?.length===2)return cached;
  const data=await store.get(page.key);if(!data)throw Error('原頁暫存已遺失，無法產生作答欄放大圖。');
  const visuals=await renderer(data);await store.put(key,visuals);return visuals;
}
