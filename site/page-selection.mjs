// Stored question/key page references remain indices; display and API use original numbers.
export const originalPageNumber=(paper,index)=>paper.pages?.[index]?.originalPageNumber ?? index+1;
export const hasPreviousPage=(paper,index)=>index>0 && originalPageNumber(paper,index-1)+1===originalPageNumber(paper,index);

export function parsePageSelection(value,total) {
  const input=String(value || '').normalize('NFKC').trim();
  if(!input || input==='全部' || input==='全部頁面')return Array.from({length:total},(_,i)=>i+1);
  const pages=new Set();
  for(const part of input.split(/[,、，]/)) {
    const match=part.trim().match(/^(\d+)\s*(?:[-–—～~]\s*(\d+))?$/);
    if(!match)throw Error('頁碼格式不正確，請輸入例如 1-3, 5, 18，或留空分析全部頁面。');
    const start=Number(match[1]),end=Number(match[2] || match[1]);
    if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<1 || end>total || start>end)throw Error(`頁碼須介於 1–${total}，範圍請由小到大填寫。`);
    for(let i=start;i<=end;i++)pages.add(i);
  }
  return [...pages].sort((a,b)=>a-b);
}
