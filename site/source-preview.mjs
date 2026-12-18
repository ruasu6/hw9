import {readPaperPage} from './paper-native.mjs';
import {originalPageNumber} from './page-selection.mjs';
import {renderPdfPreview} from './pdf-preview.mjs';
export function dataBlob(data) {
  const [header,base64]=data.split(',');
  const binary=atob(base64);
  return new Blob([Uint8Array.from(binary,c=>c.charCodeAt(0))],{type:header.slice(5).split(';')[0]});
}
export function createSourcePreview({el,p,store,renderPdf=renderPdfPreview}) {
  let urls=[],generation=0;
  const previews=new Map();
  const cleanup=()=>{generation++;for(const url of urls)URL.revokeObjectURL(url);urls=[];};
  const preview=(key,data)=>{
    if(!previews.has(key)){
      if(previews.size>=4)previews.delete(previews.keys().next().value);
      const work=renderPdf(data).catch(error=>{previews.delete(key);throw error;});previews.set(key,work);
    }
    return previews.get(key);
  };
  const view=(paper,pageIndices,title='查看原卷與答案表')=>{
    const area=el('div');
    const details=el('details',{},el('summary',{},title),area);
    let loaded=false;
    details.addEventListener('toggle',async()=>{
      if(!details.open || loaded)return;
      const current=generation;
      loaded=true;area.replaceChildren(p('正在讀取本機原頁…'));
      try {
        const nodes=[];
        for(const index of [...new Set(pageIndices)].filter(i=>Number.isInteger(i) && paper.pages[i])) {
          const data=await readPaperPage(store,paper,index);
          if(!data)throw Error('原頁暫存遺失，請保留目前文字並重新上傳原檔。');
          const url=URL.createObjectURL(dataBlob(data));
          if(!details.isConnected || current!==generation){URL.revokeObjectURL(url);continue;}
          urls.push(url);
          const content=el('div',{},p('正在繪製原頁預覽（不呼叫 AI）…'));
          nodes.push(el('h4',{},`原檔第 ${originalPageNumber(paper,index)} 頁`),...(paper.pages[index].documentInfo?.printedPage?[p(`試卷印刷頁碼：${paper.pages[index].documentInfo.printedPage}`)]:[]),content,el('a',{href:url,target:'_blank',rel:'noopener'},'另開原頁核對 ↗'));
          area.replaceChildren(...nodes);
          try{
            const image=data.startsWith('data:application/pdf')?await preview(paper.pages[index].key,data):data;
            if(!details.isConnected || current!==generation)return;
            const imageUrl=URL.createObjectURL(dataBlob(image));urls.push(imageUrl);
            const img=el('img',{src:imageUrl,alt:`原檔第 ${originalPageNumber(paper,index)} 頁`,className:'paper-source-image'});
            img.addEventListener('error',()=>content.replaceChildren(p('原頁圖片無法顯示，請使用下方「另開原頁核對」。')),{once:true});
            content.replaceChildren(img);
          }catch(error){
            if(!details.isConnected || current!==generation)return;
            loaded=false;content.replaceChildren(p(`原頁預覽失敗：${error.message}。可另開原頁核對，或收合後再展開重試。`));
          }
        }
        if(details.isConnected && current===generation)area.replaceChildren(...nodes);
      }catch(error){if(details.isConnected && current===generation){loaded=false;area.replaceChildren(p(error.message));}}
    });
    return details;
  };
  return {view,cleanup};
}
