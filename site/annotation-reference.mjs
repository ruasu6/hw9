const valid=value=>Number.isInteger(value) && value>=1 && value<=4;
// The user explicitly defines red/purple annotations as the supplied correct answers.
export function referenceColor(mark) {
  if(['red','purple'].includes(mark.color))return mark.color;
  if(mark.color==='other' && /紫|purple/i.test(mark.evidence || ''))return 'purple';
  return mark.color;
}
export function annotationReference(q) {
  const a=q.correctionArrangement,position=q.arrangement?.starPosition;
  let arranged=0;
  if(a?.status==='clear' && a.sequence?.length===4 && a.sequence.every(valid) && new Set(a.sequence).size===4 && valid(position) && a.evidence?.trim())arranged=a.sequence[position-1];
  const marks=(q.answerMarks || []).filter(m=>['red','purple'].includes(referenceColor(m)) && m.location!=='arrangement');
  const active=marks.filter(m=>!m.crossedOut);
  const evidence=marks.map(m=>m.evidence).filter(Boolean).join('；');
  if(marks.length){
    const values=[...new Set(active.filter(m=>m.status==='clear' && valid(m.answer) && m.evidence?.trim()).map(m=>m.answer))];
    if(!active.length || values.length!==1 || active.some(m=>m.status!=='clear' || !valid(m.answer) || !m.evidence?.trim()))return {present:true,answer:0,evidence,reason:'紅／紫筆正解不清楚、已被劃掉，或有互相衝突的數字。'};
    if(arranged && arranged!==values[0])return {present:true,answer:0,evidence:[evidence,a.evidence].join('；'),reason:'訂正排列的★答案與題號旁訂正數字衝突。'};
    return {present:true,answer:values[0],evidence,reason:''};
  }
  if(arranged){
    if(valid(q.correctionAnswer) && q.correctionAnswer!==arranged)return {present:true,answer:0,evidence:a.evidence,reason:'訂正排列與另存正解衝突。'};
    return {present:true,answer:arranged,evidence:a.evidence,reason:''};
  }
  if(a?.status==='unclear')return {present:true,answer:0,evidence:a.evidence,reason:'訂正排列或★位置尚未辨識清楚。'};
  // Earlier separated snapshots may only contain the correction field and its evidence.
  // New recognition has explicit review/mark fields. A prose mention of a color
  // (especially '未見紅／紫筆') cannot establish that a correction exists.
  const colorEvidence=!q.correctionReview && String(q.correctionEvidence || '').split(/[；;。\n]/u).some(part=>
    /紅|红|紫|red|purple/i.test(part) && !/(?:未見|未见|沒有|没有|未發現|未发现|未辨識到|未识别到|無|not\s+(?:seen|found|present)|no\s+(?:red|purple|correction))/i.test(part));
  const separated=(q.answerSeparation==='clear' || colorEvidence) && valid(q.correctionAnswer) && q.correctionEvidence?.trim();
  if(separated || colorEvidence)return {present:true,answer:separated?q.correctionAnswer:0,evidence:q.correctionEvidence || '',reason:separated?'':'紅／紫筆正解尚未辨識清楚。'};
  return {present:false,answer:0,evidence:'',reason:''};
}
