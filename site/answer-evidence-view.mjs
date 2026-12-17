const colors={dark:'深色（黑／深藍）',red:'紅／粉紅色',purple:'紫色',other:'其他筆色',unknown:'筆色不明'};
const roles={original:'原始作答',correction:'訂正',unknown:'角色待確認'};
const locations={left_of_number:'題號左側',option:'選項附近',arrangement:'排列空格',listening_notes:'聽解備註區',other:'其他位置'};
export function answerEvidenceNodes(q,grade,el,p) {
  const nodes=[];
  if(q.correctionReview)nodes.push(p(`訂正檢查：${({crossed_out:'原始作答被劃掉',not_crossed_out:'已檢查，未被劃掉',unclear:'劃線歸屬不清楚',not_answered:'未辨識到作答'})[q.correctionReview.status] || '待確認'}；${q.correctionReview.evidence}`,'metadata'));
  if(q.correctionArrangement?.status==='clear')nodes.push(p(`訂正排列：${q.correctionArrangement.sequence.join('、')}；${q.correctionArrangement.evidence}`,'metadata'));
  if(grade.referenceType==='annotation')nodes.push(p(`紅／紫筆正解：${grade.correctAnswer || '待確認'}；${grade.correctionEvidence || '筆跡依據待確認'}`,'metadata'));
  else if(grade.correctionAnswer || grade.correctionEvidence)nodes.push(p(`訂正答案：${grade.correctionAnswer || '待確認'}（另存紀錄）；${grade.correctionEvidence || '依據待確認'}`,'metadata'));
  if(grade.arrangementInfo)nodes.push(p(grade.arrangementInfo,'metadata'));
  if(q.answerMarks?.length)nodes.push(el('details',{},el('summary',{},'原始與訂正筆跡依據'),...q.answerMarks.map(m=>p(
    `${colors[m.color] || '筆色待確認'} · ${locations[m.location] || '位置待確認'} · ${roles[m.role] || '角色待確認'} · 數字 ${m.answer || '不清楚'}${m.crossedOut?'（已被劃掉，仍保留原始紀錄）':''}：${m.evidence}`))));
  return nodes;
}
