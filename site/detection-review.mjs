// A self-consistent model explanation can still overlook ink. These checks only
// request review; they never recover an answer from text or declare a mistake.
export function reviewDetection(result) {
  const ambiguousPages=new Set(result.questions.filter(q=>q.status==='correct' && /(?:大題|流水號|其他)(?:的)?(?:標記|記號)|大题标记/u.test(q.evidence)).map(q=>q.pdf_page));
  const questions=result.questions.map(q=>{
    if(q.status!=='correct')return q;
    let reason='';
    if(ambiguousPages.has(q.pdf_page))reason='本頁有數字被判為非作答標記，筆色與角色尚待核對，不能確定答對。';
    else if(/(?:紅|红|紫|粉紅).{0,10}(?:直線|直线|斜線|斜线|劃線|划线).{0,35}(?:非數字|非数字|無明確|无明确|無訂正|无订正)/u.test(q.evidence))reason='紅／紫色線狀筆跡尚未排除訂正數字或劃錯記號，不能確定答對。';
    if(!reason)return q;
    return {...q,status:'uncertain',evidence:`${q.evidence}；${reason}`};
  });
  return {...result,questions,uncertain_questions:questions.filter(q=>q.status==='uncertain')};
}

export function reviewSavedDetection(paper) {
  if(!paper?.detectionResult || paper.recognitionVersion!==6)return false;
  const reviewed=reviewDetection(paper.detectionResult);
  if(!reviewed.questions.some((q,i)=>q.status!==paper.detectionResult.questions[i].status))return false;
  paper.detectionReviewBackup ||= structuredClone(paper.detectionResult);
  paper.detectionResult=reviewed;
  for(const q of paper.questions){
    if(!q.detection || q.savedNoteId || q.answerOverrides)continue;
    const found=reviewed.questions.find(v=>v.pdf_page===q.detection.pdf_page && v.section===q.detection.section && v.question_number===q.detection.question_number);
    if(found)q.detection=found;
  }
  return true;
}
