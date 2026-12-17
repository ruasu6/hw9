// Evaluation only. Never import ground truth into recognition/model code.
export function scoreRecognition(items,truth){
 const key=q=>`${q.pdf_page}:${q.question_number}`;
 const expected=new Set(truth.questions.filter(q=>q.wrong).map(key));
 const predicted=new Set(items.filter(q=>q.status==='corrected_wrong').map(key));
 const found=new Set(items.map(key));let tp=0;for(const id of predicted)if(expected.has(id))tp++;
 const paired=truth.questions.filter(q=>q.wrong && Number.isInteger(q.original_answer) && Number.isInteger(q.corrected_answer));
 const hasPairs=items.some(q=>Object.hasOwn(q,'original_answer'));
 const pairMatches=paired.filter(t=>items.some(q=>key(q)===key(t) && q.status==='corrected_wrong' && q.original_answer===t.original_answer && q.corrected_answer===t.corrected_answer)).length;
 return {true_positives:tp,false_positives:predicted.size-tp,false_negatives:expected.size-tp,precision:predicted.size?tp/predicted.size:null,recall:expected.size?tp/expected.size:null,uncertain_questions:items.filter(q=>q.status==='uncertain').length,missing_questions:truth.questions.filter(q=>!found.has(key(q))).length,predicted_wrong:[...predicted],answer_pair_accuracy:hasPairs && paired.length?pairMatches/paired.length:null};
}
