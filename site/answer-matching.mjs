const scope=value=>String(value || '').normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu,'').toLowerCase();

// These are subject meanings, not arbitrary fuzzy string matches. Numbering must also agree.
export function subjectParts(value) {
  const name=scope(value),parts=new Set();
  if(/聴解|聽解|听解|listening/.test(name))return new Set(['listening']);
  if(/文字|語彙|語い|词汇|詞彙|vocab/.test(name))parts.add('vocabulary');
  if(/文法|grammar/.test(name))parts.add('grammar');
  if(/読解|讀解|阅读|閱讀|reading/.test(name))parts.add('reading');
  if(/^(言読|言語読解)$/.test(name))return new Set(['vocabulary','grammar','reading']);
  if(/言語知識|语言知识|語言知識/.test(name) && !parts.has('vocabulary') && !parts.has('grammar')){
    parts.add('vocabulary');parts.add('grammar');
  }
  return parts;
}
const compatible=(a,b)=>{
  const left=subjectParts(a),right=subjectParts(b);
  return [...left].some(part=>right.has(part));
};

export function resolveAnswerKeys(paper,q) {
  const entries=(paper.answerKeys || []).filter(k=>k.number===q.number);
  const mapping=(paper.sectionMappings || []).find(m=>scope(m.from)===scope(q.section));
  const section=mapping?mapping.to:q.section;
  let matches=entries.filter(k=>scope(k.section) && scope(k.section)===scope(section));
  let automatic=false;
  if(matches.length && !mapping && (paper.questions || []).filter(v=>v.number===q.number &&
    (scope(v.section)===scope(matches[0].section) || compatible(v.section,matches[0].section))).length>1)matches=[];
  if(!matches.length && !mapping) {
    const candidates=entries.filter(k=>compatible(q.section,k.section));
    const scopes=new Set(candidates.map(k=>scope(k.section)));
    // A shared broad heading is safe only when this number identifies one compatible question.
    if(scopes.size===1 && (paper.questions || []).filter(v=>v.number===q.number &&
      (scope(v.section)===scope(candidates[0].section) || compatible(v.section,candidates[0].section))).length===1){
      matches=candidates;automatic=true;
    }
    if(!matches.length){
      const keyScopes=new Set(entries.map(k=>scope(k.section)));
      const sameNumber=(paper.questions || []).filter(v=>v.number===q.number);
      if(sameNumber.length===1 && keyScopes.size===1 && (!scope(q.section) || !scope(entries[0]?.section)))matches=entries;
    }
  }
  return {entries,matches,mapping,automatic,sectionMismatch:!matches.length && entries.length>0};
}

export function answerKeyCatalog(paper) {
  const groups=new Map();
  for(const key of paper.answerKeys || []){
    if(!key.section?.trim())continue;
    if(!groups.has(key.section))groups.set(key.section,{section:key.section,numbers:[],pages:[]});
    const item=groups.get(key.section);
    if(!item.numbers.includes(key.number))item.numbers.push(key.number);
    const page=paper.pages[key.page]?.originalPageNumber ?? key.page+1;
    if(!item.pages.includes(page))item.pages.push(page);
  }
  return [...groups.values()];
}
