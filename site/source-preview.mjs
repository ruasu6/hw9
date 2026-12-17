import {readPaperPage} from './paper-native.mjs';
import {originalPageNumber} from './page-selection.mjs';
export function dataBlob(data) {
  const [header,base64]=data.split(',');
  const binary=atob(base64);
  return new Blob([Uint8Array.from(binary,c=>c.charCodeAt(0))],{type:header.slice(5).split(';')[0]});
}
export function createSourcePreview({el,p,store}) {
  let urls=[];
  const cleanup=()=>{for(const url of urls)URL.revokeObjectURL(url);urls=[];};
  const view=(paper,pageIndices,title='查看原卷與答案表')=>{
    const area=el('div');
    const details=el('details',{},el('summary',{},title),area);
    let loaded=false;
    details.addEventListener('toggle',async()=>{
      if(!details.open || loaded)return;
      loaded=true;area.replaceChildren(p('正在讀取本機原頁…'));
      try {
        const nodes=[];
        for(const index of [...new Set(pageIndices)].filter(i=>Number.isInteger(i) && paper.pages[i])) {
          const data=await readPaperPage(store,paper,index);
          if(!data)throw Error('原頁暫存遺失，請保留目前文字並重新上傳原檔。');
          const url=URL.createObjectURL(dataBlob(data));
          if(!details.isConnected){URL.revokeObjectURL(url);continue;}
          urls.push(url);
          nodes.push(el('h4',{},`原檔第 ${originalPageNumber(paper,index)} 頁`),...(paper.pages[index].documentInfo?.printedPage?[p(`試卷印刷頁碼：${paper.pages[index].documentInfo.printedPage}`)]:[]),data.startsWith('data:application/pdf')?
            el('iframe',{src:url,title:`原檔第 ${originalPageNumber(paper,index)} 頁`,className:'paper-source-frame'}):
            el('img',{src:url,alt:`原檔第 ${originalPageNumber(paper,index)} 頁`,className:'upload-preview'}),
            el('a',{href:url,target:'_blank',rel:'noopener'},'另開原頁核對 ↗'));
        }
        area.replaceChildren(...nodes);
      }catch(error){loaded=false;area.replaceChildren(p(error.message));}
    });
    return details;
  };
  return {view,cleanup};
}
