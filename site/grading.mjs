import {originalAnswer} from './original-answer.mjs';
import {annotationReference} from './annotation-reference.mjs';
import {resolveAnswerKeys} from './answer-matching.mjs';
import {originalPageNumber} from './page-selection.mjs';
// Grading is deterministic. The model supplies observed marks and printed key entries only.
const valid=v=>Number.isInteger(v) && v>=1 && v<=4;
const scope=value=>String(value || '').normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu,'').toLowerCase();
export {resolveAnswerKeys as matchAnswerKeys} from './answer-matching.mjs';
export function gradeQuestion(paper,q) {
  if(q.detection && (!q.answerOverrides || valid(q.answerOverrides.userAnswer) && valid(q.answerOverrides.correctAnswer))){
    const d=q.detection,wrong=valid(d.original_answer) && valid(d.corrected_answer) && d.original_answer!==d.corrected_answer;
    const manual=q.answerOverrides;
    const own=manual?.userAnswer ?? d.original_answer,correct=manual?.correctAnswer ?? d.corrected_answer;
    const text=q.input?.question ?? [q.context,q.question].filter(Boolean).join('\n\n'),options=q.input?.options ?? q.options;
    const textReady=Boolean(text?.trim() && !text.includes('［待確認］') && options?.length===4 && options.every(v=>v?.trim() && !v.includes('［待確認］')));
    const status=manual?(own===correct?'correct':'wrong'):d.status==='uncertain' || d.question_number===null?'pending':wrong?'wrong':d.status==='correct' && valid(d.original_answer)?'correct':'pending';
    const reasons=status==='pending'?['原始答案、訂正答案或題號仍待確認。']:status==='wrong' && !textReady?[q.needsExtraction?'錯題已確認；核對清單後才擷取原文與選項。':'題幹或選項不完整，請核對原頁。']:[];
    return {status,userAnswer:own || 0,correctAnswer:correct || 0,correctionAnswer:correct || 0,correctionEvidence:manual?`目前採用人工核對的答案。模型原始紀錄：${d.evidence}`:d.evidence,markEvidence:manual?'使用者已人工核對並修正作答／正解。':d.evidence,answerSource:manual?'使用者核對原始作答及訂正答案後人工修正，未另查證官方來源':`原生PDF可見手寫作答及訂正：${d.evidence}（使用者提供，未另查證官方來源）`,reasons,matchedKeys:[],needsColorRule:false,referenceType:'annotation',legacy:false,draftReady:status==='wrong' && textReady,canExtract:status==='wrong' && q.needsExtraction};
  }
  const original=originalAnswer(paper,q);
  const result={...original,status:'pending',userAnswer:original.userAnswer,correctAnswer:0,reasons:[],matchedKeys:[],answerSource:'',markEvidence:original.markEvidence};
  const annotations=paper.answerSourceMode==='annotations';
  const annotation=annotations?annotationReference(q):null;
  if(annotations && !q.answerOverrides && !annotation.present && !q.correctionReview)return {...result,status:'unmarked',needsColorRule:false};
  const text={...q,...q.input,options:q.input?.options ?? q.options};
  const label=`第 ${q.input?.number || q.number || '待確認'} 題`;
  const question=q.input?.question ?? [q.context,q.question].filter(Boolean).join('\n\n');
  if(!question?.trim() || question.includes('［待確認］'))result.reasons.push(`${label}：題幹或共用文章不完整，請核對原頁。`);
  const missing=[0,1,2,3].filter(i=>!text.options?.[i]?.trim() || text.options[i].includes('［待確認］'));
  if(missing.length)result.reasons.push(`${label}：選項 ${missing.map(i=>i+1).join('、')} 缺少或待確認${q.continuesOnNext?'，等待下一頁接續':'，請核對原頁'}。`);
  if((q.continuesOnNext || q.unresolvedContinuation) && !q.input?.confirmed)result.reasons.push(`${label}：跨頁內容尚未接續完整，請核對後確認原文。`);
  if(annotations && q.correctionReview && (!q.answerOverrides || !valid(q.answerOverrides.userAnswer) || !valid(q.answerOverrides.correctAnswer))){
    const review=q.correctionReview;
    result.referenceType='annotation';
    result.needsColorRule=false;
    result.reasons.push(...original.reasons);
    if(valid(q.answerOverrides?.userAnswer)){result.userAnswer=q.answerOverrides.userAnswer;result.reasons=result.reasons.filter(r=>!original.reasons.includes(r));}
    result.correctAnswer=valid(q.answerOverrides?.correctAnswer)?q.answerOverrides.correctAnswer:annotation.answer;
    result.correctionEvidence=annotation.evidence;
    result.answerSource=`依使用者訂正規則判定；${review.evidence || '劃線依據不足'}（使用者提供，未另查證官方來源）`;
    const reviewed=review.evidence?.trim();
    if(review.status==='crossed_out' && reviewed && ['red','purple'].includes(review.crossingColor)){
      result.status='wrong';
      if(annotation.reason)result.reasons.push(annotation.reason);
      if(!valid(result.correctAnswer))result.reasons.push('已確認錯題，訂正正解待補。');
      if(valid(result.correctAnswer) && result.correctAnswer===result.userAnswer)result.reasons.push('劃錯記號與訂正答案相同，請核對。');
    }else if(review.status==='not_crossed_out' && reviewed && valid(result.userAnswer) && !original.reasons.length){
      // Correctness follows the user's marking rule; no reference digit is invented.
      if(annotation.present && (annotation.reason || (valid(annotation.answer) && annotation.answer!==result.userAnswer)))result.reasons.push('未劃錯紀錄與訂正數字衝突，請核對原頁。');
      else {result.status='correct';result.reasons=[];}
    }else result.reasons.push(review.status==='not_answered'?'未辨識到原始作答，請核對是否未作答。':'無法確認原始作答有沒有被紅筆劃掉。');
    if(!Number.isInteger(q.number) || q.number<1)result.reasons.push('小題號不清楚，請核對。');
    result.reasons=[...new Set(result.reasons)];
    result.draftReady=result.status==='wrong' && !result.reasons.length && valid(result.userAnswer) && valid(result.correctAnswer);
    return result;
  }
  if(q.answerOverrides) {
    result.needsColorRule=false;
    result.userAnswer=q.answerOverrides.userAnswer;
    result.correctAnswer=q.answerOverrides.correctAnswer;
    if(annotations){
      result.referenceType='annotation';
      result.correctionAnswer=result.correctAnswer;
      result.correctionEvidence=`目前採用人工核對的答案。原始辨識紀錄：${q.detection?.evidence || q.correctionEvidence || '未保存筆跡依據'}`;
    }
    result.markEvidence='使用者已人工核對並修正作答／正解。';
    result.answerSource=annotations?'使用者核對原始作答及紅／紫筆正解後人工修正，未另查證官方來源':'使用者核對上傳試卷及答案表後人工修正，未另核對其他官方來源';
    if(!valid(result.userAnswer) || !valid(result.correctAnswer)) result.reasons.push('請核對並選擇兩個答案。');
  } else if(annotations){
    result.needsColorRule=false;
    result.referenceType='annotation';
    result.reasons.push(...original.reasons);
    result.correctAnswer=annotation.answer;
    if(annotation.reason)result.reasons.push(annotation.reason);
    if(!Number.isInteger(q.number) || q.number<1)result.reasons.push('題號不清楚，請核對這題。');
    const pages=(q.pages || []).map(i=>originalPageNumber(paper,i)).join('、');
    result.answerSource=`使用者指定紅／紫筆標記為正解；上傳原檔第 ${pages || '待確認'} 頁；${annotation.evidence}（使用者提供的訂正答案，未另查證官方來源）`;
  } else {
    result.reasons.push(...original.reasons);
    const {entries,matches,mapping,automatic,sectionMismatch}=resolveAnswerKeys(paper,q);
    result.sectionMismatch=sectionMismatch;
    result.matchedKeys=matches;
    if(!Number.isInteger(q.number) || q.number<1) result.reasons.push('題號不清楚，無法對應答案表。');
    else if(!matches.length) result.reasons.push(entries.length?'同號題目或科目無法唯一對應答案表。':'尚未找到這一題的答案表記錄。');
    else if(matches.some(k=>k.status!=='clear' || !valid(k.answer) || !k.evidence?.trim())) result.reasons.push('答案表這一格不清楚，請核對原頁。');
    else if(new Set(matches.map(k=>k.answer)).size!==1) result.reasons.push('答案表出現互相衝突的答案。');
    else {
      result.correctAnswer=matches[0].answer;
      const pages=[...new Set(matches.map(k=>originalPageNumber(paper,k.page)))].join('、');
      result.answerSource=`上傳檔案的答案表，第 ${pages} 頁；${matches.map(k=>k.evidence).join('；')}（辨識結果待人工核對，未另查證官方來源）${automatic?`；自動依科目涵義與唯一題號對應「${q.section}」→「${matches[0].section}」`:''}${mapping?`；使用者確認科目「${q.section}」對應「${mapping.to}」`:''}`;
    }
  }
  if(!result.reasons.length) result.status=result.userAnswer===result.correctAnswer?'correct':'wrong';
  result.draftReady=result.status==='wrong' && !result.reasons.length;
  return result;
}
export function paperGrades(paper) {
  const all=paper.questions.map(q=>({question:q,...gradeQuestion(paper,q)}));
  return {wrong:all.filter(q=>q.status==='wrong'),pending:all.filter(q=>q.status==='pending'),correct:all.filter(q=>q.status==='correct'),unmarked:all.filter(q=>q.status==='unmarked')};
}

export function setAnswerSourceMode(paper,mode) {
  if(!['annotations','answer_key'].includes(mode))throw Error('請選擇正解來源。');
  if(paper.answerSourceMode===mode)return [];
  paper.answerSourceMode=mode;
  paper.answerKeyMode=mode==='annotations'?'none':paper.pages.some(p=>p.isAnswerKeyPage)?'manual':'auto';
  const changed=paper.questions.filter(q=>!q.savedNoteId);
  for(const q of changed){
    if(q.candidate || q.editorText || q.trace?.length)q.previousDraft={candidate:q.candidate || null,trace:q.trace || [],editorText:q.editorText || ''};
    q.candidate=null;q.trace=[];q.editorText='';if(q.input)q.input.confirmed=false;
  }
  return changed;
}

export function sectionMismatchGroups(paper,grades=paperGrades(paper)) {
  const groups=new Map();
  for(const grade of grades.pending.filter(v=>v.sectionMismatch && !v.needsColorRule)) {
    const name=scope(grade.question.section);
    if(!groups.has(name))groups.set(name,{section:grade.question.section,grades:[]});
    groups.get(name).grades.push(grade);
  }
  return [...groups.values()];
}
export function applySectionMapping(paper,from,to) {
  if(to!==null && !(paper.answerKeys || []).some(k=>k.section===to))throw Error('請選擇已讀到的答案表科目。');
  paper.sectionMappings=(paper.sectionMappings || []).filter(m=>scope(m.from)!==scope(from));
  if(to!==null)paper.sectionMappings.push({from,to});
  const changed=paper.questions.filter(q=>scope(q.section)===scope(from) && !q.savedNoteId);
  for(const q of changed){q.candidate=null;q.editorText='';q.trace=[];if(q.input)q.input.confirmed=false;}
  return changed;
}

export function groupMistakes(grades) {
  const groups=new Map();
  for(const grade of grades){
    const q=grade.question;
    const number=Number.isInteger(q.groupNumber) && q.groupNumber>0?q.groupNumber:0;
    const key=`${q.section || ''}:${number || q.label || 'unknown'}`;
    if(!groups.has(key))groups.set(key,{number,label:number?`問題${number}`:q.label || '大題待確認',grades:[]});
    groups.get(key).grades.push(grade);
  }
  return [...groups.values()];
}
