// Shared by browser imports, CLI checks, and the Agent's validation tool.
export function validateNote(note, existingIds = []) {
  const errors = [];
  if (!note || typeof note !== 'object' || Array.isArray(note)) return ['筆記必須是物件'];
  const text = (value, name) => { if (typeof value !== 'string' || !value.trim() || value.length > 12000) errors.push(`${name} 需要 1–12000 字`); };
  const four = (value, name) => {
    if (!Array.isArray(value) || value.length !== 4) errors.push(`${name} 需要四個項目`);
    else value.forEach(v => text(v, name));
  };
  const answer = (value, name) => { if (!Number.isInteger(value) || value < 1 || value > 4) errors.push(`${name} 必須是 1–4`); };
  if (typeof note.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(note.id)) errors.push('ID 格式錯誤');
  if (existingIds.includes(note.id)) errors.push('ID 重複');
  if (!Number.isInteger(note.number) || note.number < 1) errors.push('題號必須是正整數');
  ['title', 'source'].forEach(k => text(note[k], k));
  if (!['ready', 'pending'].includes(note.status)) errors.push('狀態無效');
  if (!Array.isArray(note.tags) || note.tags.length > 30) errors.push('tags 必須是最多 30 項的陣列');
  else note.tags.forEach(v => text(v, 'tag'));
  if (note.userReason !== undefined && (typeof note.userReason !== 'string' || note.userReason.length > 2000)) errors.push('作答原因最多 2000 字');
  if (note.status === 'pending') return errors;
  ['question', 'translation', 'whyWrong', 'explanation', 'takeaway'].forEach(k => text(note[k], k));
  four(note.options, '選項'); four(note.optionNotes, '選項說明');
  answer(note.userAnswer, '我的答案'); answer(note.correctAnswer, '正確答案');
  if (!Array.isArray(note.examples) || !note.examples.length || note.examples.length > 10) errors.push('需要 1–10 個自編例句');
  else note.examples.forEach(v => { text(v?.ja, '例句日文'); text(v?.zh, '例句翻譯'); });
  if (!note.practice || typeof note.practice !== 'object') errors.push('需要自編練習');
  else { text(note.practice.question, '練習題幹'); four(note.practice.options, '練習選項'); answer(note.practice.correctAnswer, '練習答案'); text(note.practice.explanation, '練習說明'); }
  return errors;
}

export function validateInput(value) {
  const errors = [];
  if (!value || typeof value !== 'object') return ['需要題目資料'];
  for (const key of ['source', 'question', 'answerSource']) {
    if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 8000) errors.push(`請補上 ${ {source:'試卷來源', question:'完整題幹', answerSource:'正解的來源'}[key]}（最多 8000 字）`);
  }
  if (!Number.isInteger(value.number) || value.number < 1) errors.push('請補上題號');
  if (!Array.isArray(value.options) || value.options.length !== 4 || value.options.some(v => typeof v !== 'string' || !v.trim() || v.length > 2000)) errors.push('請補齊四個選項（每項最多 2000 字）');
  for (const key of ['userAnswer','correctAnswer']) if (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > 4) errors.push(key === 'userAnswer' ? '請選擇你的答案' : '請提供正確答案；Agent 不會猜答案');
  if ([value.question,...(Array.isArray(value.options) ? value.options : [])].some(v=>typeof v === 'string' && v.includes('［待確認］'))) errors.push('請修正辨識結果中的［待確認］文字');
  if (value.confirmed !== true) errors.push('請先確認原題文字與答案');
  if (value.userReason !== undefined && (typeof value.userReason !== 'string' || value.userReason.length > 2000)) errors.push('作答原因最多 2000 字');
  return errors;
}
