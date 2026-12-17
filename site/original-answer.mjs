import {referenceColor} from './annotation-reference.mjs';
const valid=value=>Number.isInteger(value) && value>=1 && value<=4;
const unique=values=>[...new Set(values)];
const usable=mark=>mark.status==='clear' && valid(mark.answer) && mark.evidence?.trim();

// Original and correction remain separate; the paper's explicit mode defines the reference source.
export function originalAnswer(paper,q) {
  const result={userAnswer:q.userAnswer || 0,correctionAnswer:q.correctionAnswer || 0,
    markEvidence:q.markEvidence || '',correctionEvidence:q.correctionEvidence || '',reasons:[],
    needsColorRule:false,legacy:!q.answerSeparation && !(paper.answerSourceMode==='annotations' && q.answerMarks?.length),arrangementInfo:''};
  const annotations=paper.answerSourceMode==='annotations';
  const marks=q.answerMarks || [],savedRule=annotations?{originalColor:'dark',correctionColor:'red',confirmedByUser:true}:paper.markingRuleOverride;
  const rule=savedRule?.confirmedByUser===true && ['dark','red'].includes(savedRule.originalColor) && ['dark','red'].includes(savedRule.correctionColor) && savedRule.originalColor!==savedRule.correctionColor?savedRule:null;
  if(!result.legacy){
    const classified=marks.map(mark=>({...mark,role:annotations && ['red','purple'].includes(referenceColor(mark))?'correction':rule && ['dark','red'].includes(mark.color)?
      (mark.color===rule.originalColor?'original':mark.color===rule.correctionColor?'correction':mark.role):mark.role}));
    const originals=classified.filter(m=>m.role==='original' && m.location!=='arrangement'),corrections=classified.filter(m=>m.role==='correction' && m.location!=='arrangement');
    if(q.answerSeparation==='needs_rule' && !rule){
      result.needsColorRule=marks.some(m=>m.color==='dark') && marks.some(m=>m.color==='red');
      result.reasons.push('原始作答與訂正的筆色規則尚未確認。');result.userAnswer=0;
    } else if(originals.length){
      const answers=unique(originals.filter(usable).map(m=>m.answer));
      result.markEvidence=originals.map(m=>m.evidence).join('；');
      if(answers.length!==1 || originals.some(m=>!usable(m))){result.userAnswer=0;result.reasons.push('原始作答有模糊或互相衝突的記號。');}
      else result.userAnswer=answers[0];
    } else if(marks.some(m=>m.location!=='arrangement')){
      result.userAnswer=0;result.reasons.push('只有訂正或未分類記號，尚未確認原始作答。');
    } else if(q.answerSeparation!=='clear'){
      result.userAnswer=0;result.reasons.push('原始作答尚未辨識清楚。');
    }
    const corrected=unique(corrections.filter(usable).map(m=>m.answer));
    if(corrections.length){result.correctionAnswer=corrected.length===1?corrected[0]:0;result.correctionEvidence=corrections.map(m=>m.evidence).join('；');}
    // A color override may resolve a model's earlier unclear status, but only from explicit raw marks.
    if(!originals.length && !marks.length && !q.arrangement?.isArrangement && (q.markStatus!=='marked' || !valid(result.userAnswer) || !result.markEvidence.trim()))result.reasons.push('原卷未辨識到清楚的原始作答。');
    if(q.answerSeparation==='unclear' && !rule)result.reasons.push('原始作答與訂正仍有辨識疑點。');
    if(classified.some(m=>m.role==='unknown' && m.location!=='arrangement'))result.reasons.push('仍有無法歸類為原始或訂正的筆跡，請核對原頁。');
  } else if(q.markStatus!=='marked' || !valid(q.userAnswer) || !q.markEvidence?.trim()){
    result.reasons.push(q.markStatus==='blank'?'原卷未辨識到作答記號。':q.markStatus==='multiple'?'原卷有多個作答記號，無法判定原始選擇。':'作答記號不清楚或尚未辨識。');
  }
  const arrangement=q.arrangement;
  if(arrangement?.isArrangement){
    const sequence=arrangement.sequence || [],position=arrangement.starPosition;
    const sequenceClear=arrangement.sequenceStatus==='clear' && sequence.length===4 && sequence.every(valid) && unique(sequence).length===4 && valid(position) && arrangement.evidence?.trim();
    if(arrangement.sequenceStatus==='clear' && !sequenceClear)result.reasons.push('排列順序或★位置不完整，無法完成交叉檢查。');
    const leftMarks=marks.filter(m=>m.location==='left_of_number' && usable(m) && !(annotations && ['red','purple'].includes(referenceColor(m))) && (rule?m.color===rule.originalColor:m.role==='original'));
    const leftValues=unique(leftMarks.map(m=>m.answer));
    const left=leftMarks.length?(leftValues.length===1?leftValues[0]:0):arrangement.leftStatus==='clear' && arrangement.leftEvidence?.trim()?arrangement.leftAnswer:0;
    const star=sequenceClear?sequence[position-1]:0;
    result.arrangementInfo=`排列：${sequence.length?sequence.join('、'):'未辨識'}；★位置：${position || '待確認'}；★對應選項：${star || '待確認'}；題號左側原始答案：${left || '未辨識'}`;
    if(valid(left) && valid(star) && left!==star)result.reasons.push(`排列題交叉檢查衝突：題號左側為 ${left}，★位置對應選項為 ${star}。`);
    else if(!result.reasons.length){
      if(valid(left))result.userAnswer=left;
      else if(valid(star))result.userAnswer=star;
      else result.reasons.push('排列題缺少清楚的題號左側答案，且無法由原始排列與★位置確認。');
    }
    if(valid(left) || valid(star))result.markEvidence=[result.markEvidence,arrangement.leftEvidence,arrangement.evidence].filter(Boolean).join('；');
  }
  result.reasons.push(...(q.recognitionConflicts || []));
  if(!valid(result.userAnswer) && !result.reasons.length)result.reasons.push('原始作答尚未確認。');
  result.reasons=unique(result.reasons);
  return result;
}

export function colorRuleQuestions(paper) {
  return paper.questions.filter(q=>!q.answerOverrides && !q.savedNoteId && originalAnswer(paper,q).needsColorRule);
}
export function applyMarkingRule(paper,mode) {
  if(![null,'dark_original','red_original'].includes(mode))throw Error('請核對並選擇整份文件的筆色規則。');
  if(mode===null)delete paper.markingRuleOverride;
  else paper.markingRuleOverride={originalColor:mode==='dark_original'?'dark':'red',correctionColor:mode==='dark_original'?'red':'dark',confirmedByUser:true};
  const changed=paper.questions.filter(q=>!q.savedNoteId && !q.answerOverrides && q.answerMarks?.length);
  for(const q of changed){q.candidate=null;q.editorText='';q.trace=[];if(q.input)q.input.confirmed=false;}
  return changed;
}

export function mergeAnswerRecognition(previous,next) {
  if(next.groupNumber && !previous.groupNumber)previous.groupNumber=next.groupNumber;
  if(next.correctionReview){
    const a=previous.correctionReview,b=next.correctionReview;
    if(!a || a.status==='not_answered' || a.status==='unclear')previous.correctionReview=structuredClone(b);
    else if(['crossed_out','not_crossed_out'].includes(b.status) && a.status!==b.status)previous.correctionReview={status:'unclear',crossingColor:'unknown',evidence:`跨頁劃線紀錄衝突：${a.evidence}；${b.evidence}`};
  }
  if(next.correctionArrangement && next.correctionArrangement.status!=='not_present'){
    const a=previous.correctionArrangement,b=next.correctionArrangement;
    if(a?.status==='clear' && b.status==='clear' && JSON.stringify(a.sequence)!==JSON.stringify(b.sequence))previous.correctionArrangement={sequence:[],status:'unclear',evidence:'跨頁訂正排列衝突。'};
    else if(a?.status!=='clear')previous.correctionArrangement=structuredClone(b);
  }

  previous.answerMarks=unique([...(previous.answerMarks || []),...(next.answerMarks || [])].map(m=>JSON.stringify(m))).map(m=>JSON.parse(m));
  if(next.answerSeparation==='needs_rule' || previous.answerSeparation==='needs_rule')previous.answerSeparation='needs_rule';
  else if(!previous.answerSeparation && next.answerSeparation)previous.answerSeparation=next.answerSeparation;
  if(next.correctionAnswer){
    if(previous.correctionAnswer && previous.correctionAnswer!==next.correctionAnswer)previous.uncertainties.push('續頁訂正記號不同；保留兩頁原始記號供核對。');
    else previous.correctionAnswer=next.correctionAnswer;
  }
  previous.correctionEvidence=[previous.correctionEvidence,next.correctionEvidence].filter(Boolean).join('；');
  if(next.arrangement?.isArrangement){
    if(!previous.arrangement?.isArrangement)previous.arrangement=structuredClone(next.arrangement);
    else {
      const a=previous.arrangement,b=next.arrangement;
      const conflict=(a.sequenceStatus==='clear' && b.sequenceStatus==='clear' && JSON.stringify(a.sequence)!==JSON.stringify(b.sequence)) ||
        (a.starPosition && b.starPosition && a.starPosition!==b.starPosition) ||
        (a.leftStatus==='clear' && b.leftStatus==='clear' && a.leftAnswer!==b.leftAnswer);
      if(conflict)previous.recognitionConflicts=[...(previous.recognitionConflicts || []),'跨頁排列題記號互相衝突，請核對兩頁原文。'];
      if(a.sequenceStatus!=='clear' && b.sequenceStatus==='clear'){a.sequence=b.sequence;a.sequenceStatus=b.sequenceStatus;}
      if(!a.starPosition)a.starPosition=b.starPosition;
      if(a.leftStatus!=='clear' && b.leftStatus==='clear'){a.leftAnswer=b.leftAnswer;a.leftStatus=b.leftStatus;a.leftEvidence=b.leftEvidence;}
      a.evidence=[a.evidence,b.evidence].filter(Boolean).join('；');
    }
  }
}
