// Local display only: loaded when a source preview is expanded, never for AI input.
let library;
async function getLibrary(){
 const pdfjs=await (library ||= import('./vendor/pdfjs/pdf.mjs'));
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.mjs',import.meta.url).href;
 return pdfjs;
}
export async function renderPdfPreview(data,{getPdfLibrary=getLibrary,createCanvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;}}={}){
 if(typeof data!=='string' || !/^data:application\/pdf;base64,[A-Za-z0-9+/]+=*$/.test(data))throw Error('原頁 PDF 格式無效。');
 let task,canvas;
 try{
  const pdfjs=await getPdfLibrary(),base=new URL('./vendor/pdfjs/',import.meta.url);
  task=pdfjs.getDocument({data:Uint8Array.from(atob(data.split(',')[1]),c=>c.charCodeAt(0)),cMapUrl:new URL('cmaps/',base).href,cMapPacked:true,standardFontDataUrl:new URL('standard_fonts/',base).href,wasmUrl:new URL('wasm/',base).href,isEvalSupported:false});
  const pdf=await task.promise;if(pdf.numPages!==1)throw Error('原頁預覽只讀取已選取的單頁 PDF。');
  const page=await pdf.getPage(1),native=page.getViewport({scale:1}),viewport=page.getViewport({scale:2200/Math.max(native.width,native.height)});
  canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
  await page.render({canvasContext:canvas.getContext('2d'),viewport,background:'rgb(255,255,255)',annotationMode:pdfjs.AnnotationMode?.ENABLE ?? 1}).promise;
  const image=canvas.toDataURL('image/jpeg',.95);
  if(!image.startsWith('data:image/jpeg;base64,'))throw Error('瀏覽器無法產生原頁預覽。');
  return image;
 }finally{if(canvas)canvas.width=canvas.height=1;await task?.destroy();}
}
