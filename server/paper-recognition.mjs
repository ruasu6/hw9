const string={type:'string'},integer={type:'integer'},boolean={type:'boolean'};
const obj=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const en=(...values)=>({type:'string',enum:values});
export const answerMarkSchema=obj({answer:integer,color:en('dark','red','purple','other','unknown'),
  location:en('left_of_number','option','arrangement','listening_notes','other'),
  role:en('original','correction','unknown'),status:en('clear','unclear'),crossedOut:boolean,evidence:string});
export const correctionReviewSchema=obj({status:en('crossed_out','not_crossed_out','unclear','not_answered'),
  crossingColor:en('red','purple','other','unknown','none'),evidence:string});
export const correctionArrangementSchema=obj({sequence:{type:'array',items:integer},
  status:en('clear','unclear','not_present'),evidence:string});
export function normalizeCorrectionReview(q,problem) {
  if(q.groupNumber!==undefined && (!Number.isInteger(q.groupNumber) || q.groupNumber<0 || q.groupNumber>99)){problem('大題編號');q.groupNumber=0;}
  if(q.correctionReview!==undefined){
    const r=q.correctionReview;
    if(!r || !['crossed_out','not_crossed_out','unclear','not_answered'].includes(r.status) || !['red','purple','other','unknown','none'].includes(r.crossingColor) || !short(r.evidence) || !r.evidence.trim() || (r.status==='crossed_out' && !['red','purple'].includes(r.crossingColor))){
      problem('訂正劃線檢查');q.correctionReview={status:'unclear',crossingColor:'unknown',evidence:'訂正劃線欄位不完整，不能當成未被劃掉。'};
    }
  }
  if(q.correctionArrangement!==undefined){
    const a=q.correctionArrangement;
    if(!a || !Array.isArray(a.sequence) || a.sequence.length>4 || a.sequence.some(v=>!answer(v)) || !['clear','unclear','not_present'].includes(a.status) || !short(a.evidence) || (a.status==='clear' && (a.sequence.length!==4 || a.sequence.some(v=>v===0) || new Set(a.sequence).size!==4 || !a.evidence.trim()))){
      problem('訂正排列');q.correctionArrangement={sequence:[],status:'unclear',evidence:'訂正排列辨識不完整。'};
    }
  }
}
export const arrangementSchema=obj({isArrangement:boolean,sequence:{type:'array',items:integer},starPosition:integer,
  sequenceStatus:en('clear','unclear','not_present'),evidence:string,leftAnswer:integer,
  leftStatus:en('clear','unclear','not_present'),leftEvidence:string});
export const documentInfoSchema=obj({examYear:integer,examMonth:integer,level:en('N1','N2','N3','N4','N5','unknown'),
  printedPage:string,subjects:{type:'array',items:en('vocabulary','grammar','reading','listening','answer_key','unknown')},
  handwritingObservations:{type:'array',items:string},originalMarking:string,correctionMarking:string,
  markingRuleStatus:en('clear','unclear','not_seen'),structureEvidence:string});

const answer=v=>Number.isInteger(v) && v>=0 && v<=4;
const short=v=>typeof v==='string' && v.length<=3000;
export function normalizeRecognition(q,problem) {
  // Older saved/API fixtures remain readable; do not invent original/correction separation for them.
  if(q.answerSeparation===undefined && q.answerMarks===undefined && q.arrangement===undefined)return;
  if(!['clear','needs_rule','unclear'].includes(q.answerSeparation)){problem('原始／訂正分離狀態');q.answerSeparation='unclear';}
  if(!answer(q.correctionAnswer)){problem('訂正答案');q.correctionAnswer=0;}
  if(!short(q.correctionEvidence)){problem('訂正依據');q.correctionEvidence='';}
  if(!Array.isArray(q.answerMarks) || q.answerMarks.length>40){problem('原始筆跡紀錄');q.answerMarks=[];q.answerSeparation='unclear';}
  q.answerMarks=q.answerMarks.map(m=>{
    if(m && answer(m.answer) && ['dark','red','purple','other','unknown'].includes(m.color) &&
      ['left_of_number','option','arrangement','listening_notes','other'].includes(m.location) &&
      ['original','correction','unknown'].includes(m.role) && ['clear','unclear'].includes(m.status) && typeof m.crossedOut==='boolean' && short(m.evidence))return m;
    problem('筆跡的數字、筆色、位置或角色');q.answerSeparation='unclear';
    return {answer:0,color:'unknown',location:'other',role:'unknown',status:'unclear',crossedOut:false,evidence:'筆跡欄位不完整，請核對原頁。'};
  });
  const a=q.arrangement;
  if(!a || typeof a.isArrangement!=='boolean' || !Array.isArray(a.sequence) || a.sequence.length>4 || a.sequence.some(v=>!answer(v)) || !answer(a.starPosition) || !answer(a.leftAnswer) ||
    !['clear','unclear','not_present'].includes(a.sequenceStatus) || !['clear','unclear','not_present'].includes(a.leftStatus) || !short(a.evidence) || !short(a.leftEvidence)){
    problem('排列題順序、★位置或左側原始答案');
    q.arrangement={isArrangement:Boolean(a?.isArrangement),sequence:[],starPosition:0,leftAnswer:0,sequenceStatus:'unclear',leftStatus:'unclear',evidence:'',leftEvidence:''};
    q.recognitionConflicts=['排列題辨識欄位不完整，請核對原頁。'];
  }
}

export function normalizeDocumentInfo(raw,notices) {
  if(raw===undefined)return null;
  const info=raw && typeof raw==='object'?{...raw}:{};
  const reset=(key,fallback)=>{notices.push(`文件結構欄位 ${key} 不完整，保留為待確認。`);info[key]=fallback;};
  if(!Number.isInteger(info.examYear) || info.examYear<0 || info.examYear>3000)reset('examYear',0);
  if(!Number.isInteger(info.examMonth) || info.examMonth<0 || info.examMonth>12)reset('examMonth',0);
  if(!['N1','N2','N3','N4','N5','unknown'].includes(info.level))reset('level','unknown');
  for(const key of ['printedPage','originalMarking','correctionMarking','structureEvidence'])if(!short(info[key]))reset(key,'');
  if(!['clear','unclear','not_seen'].includes(info.markingRuleStatus))reset('markingRuleStatus','unclear');
  if(!Array.isArray(info.subjects) || info.subjects.length>6 || info.subjects.some(s=>!['vocabulary','grammar','reading','listening','answer_key','unknown'].includes(s)))reset('subjects',['unknown']);
  if(!Array.isArray(info.handwritingObservations) || info.handwritingObservations.length>30 || info.handwritingObservations.some(s=>!short(s)))reset('handwritingObservations',[]);
  return info;
}
