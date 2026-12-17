import {originalPageNumber} from './page-selection.mjs';
export const subjectLabels={vocabulary:'語彙',grammar:'文法',reading:'讀解',listening:'聽解',answer_key:'答案表',unknown:'類型待確認'};
export function documentStructure(paper) {
  const pages=paper.pages.map((page,i)=>({number:originalPageNumber(paper,i),info:page.documentInfo})).filter(p=>p.info);
  const distinct=values=>[...new Set(values.filter(Boolean))];
  const subjectPages=Object.fromEntries(Object.keys(subjectLabels).map(subject=>[subject,pages.filter(p=>p.info.subjects.includes(subject)).map(p=>p.number)]));
  subjectPages.answer_key=distinct([...subjectPages.answer_key,...(paper.answerKeys || []).map(k=>originalPageNumber(paper,k.page))]).sort((a,b)=>a-b);
  return {totalPages:paper.totalPages || null,selectedPages:paper.pages.map((_,i)=>originalPageNumber(paper,i)),observedPages:pages.length,
    examYears:distinct(pages.map(p=>p.info.examYear)),examMonths:distinct(pages.map(p=>p.info.examMonth)),
    levels:distinct(pages.map(p=>p.info.level).filter(v=>v!=='unknown')),subjectPages,pages,
    markingObservations:distinct(pages.flatMap(p=>[...p.info.handwritingObservations,p.info.originalMarking,p.info.correctionMarking]))};
}
