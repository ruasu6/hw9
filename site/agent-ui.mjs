import {nativeDocumentInput,nativeQuestionKey} from './paper-native.mjs';
import {DEFAULT_RECOGNITION_MODE} from './recognition-config.mjs';
import {applyMarkingRule} from './original-answer.mjs';
import {answerEvidenceNodes} from './answer-evidence-view.mjs';
import {originalPageNumber} from './page-selection.mjs';
import {gradeQuestion,paperGrades,applySectionMapping,setAnswerSourceMode} from './grading.mjs';
import {createSourcePreview} from './source-preview.mjs';
import {createSessionStore,createSessionWriter} from './session-store.mjs';
import {createPaperUI} from './paper-ui.mjs';
import {paperQuestionInput,paperReviewComplete} from './paper-core.mjs';
import {validateInput, validateNote} from './validation.mjs';
import {reviewSavedDetection} from './detection-review.mjs';

const key = 'mistake-lab:personal:v1';
export function loadPersonal(publicNotes) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(value) || value.length > 300) throw Error();
    const ids = publicNotes.map(n=>n.id);
    for (const note of value) {
      if (note.status !== 'ready' || validateNote(note,ids).length) throw Error();
      ids.push(note.id);
    }
    return {notes:value, warning:''};
  } catch { return {notes:[],warning:'無法讀取個人題庫或資料格式已損壞。請先保留備份；本次不會覆寫原有儲存。'}; }
}

export function createAgentUI({app,el,p,panel,notice,hero,getNotes,getPersonal,onPersonal,storageWarning,prepareVisuals,recognitionMode=DEFAULT_RECOGNITION_MODE}) {
  let inputState = {}, candidate = null, trace = [], busy = false, imageData = '', imageName = '', editorText='';
  let importCandidate = null;
  const store=createSessionStore();
  const writeSession=createSessionWriter(store);
  let singleWork=null,paper=null,activeQuestionId=null,sessionMessage='正在讀取暫存…',sessionStatus=null;
  const activeQuestion=()=>paper?.questions.find(q=>q.id===activeQuestionId);
  const saveStatus=()=>{sessionStatus=el('p',{className:'metadata',role:'status','aria-live':'polite'},sessionMessage);return sessionStatus;};
  const syncQuestion=()=>{const q=activeQuestion();const work={input:structuredClone(inputState),candidate:candidate?structuredClone(candidate):null,trace:structuredClone(trace),editorText};if(q)Object.assign(q,work);else singleWork=work;};
  const save=async()=>{
    syncQuestion();
    const snapshot={version:1,paper,singleWork,inputState,candidate,trace,editorText,activeQuestionId,imageName,updatedAt:new Date().toISOString()};
    sessionMessage='正在暫存…';if(sessionStatus)sessionStatus.textContent=sessionMessage;
    try {await writeSession(snapshot);sessionMessage='已自動暫存 · '+new Date().toLocaleTimeString('zh-TW');}
    catch(error){sessionMessage=error.message;if(sessionStatus)sessionStatus.textContent=sessionMessage;throw error;}
    if(sessionStatus)sessionStatus.textContent=sessionMessage;
  };
  const autoSave=()=>{save().catch(()=>{});};
  const ready=(async()=>{
    try {
      const saved=await store.get('session');
      if(saved){
        if(saved.version!==1 || (saved.paper && (!Array.isArray(saved.paper.pages) || !Array.isArray(saved.paper.questions)))) throw Error('暫存格式不符，未覆寫舊資料。');
        ({paper=null,singleWork=null,inputState={},candidate=null,trace=[],editorText='',activeQuestionId=null,imageName=''}=saved);
        if(paper) for(const q of paper.questions){if(q.candidate && getNotes().some(n=>n.id===q.candidate.id)){q.savedNoteId=q.candidate.id;q.candidate=null;}}
        if(paper && !paper.answerSourceMode){
          const changed=setAnswerSourceMode(paper,'annotations');
          if(changed.some(q=>q.id===activeQuestionId)){inputState=paperQuestionInput(paper,activeQuestion());candidate=null;editorText='';trace=[];}
          await save();
        }
        if(reviewSavedDetection(paper))await save();
        if(candidate && getNotes().some(n=>n.id===candidate.id)){candidate=null;inputState={};activeQuestionId=null;}
        imageData=await store.get('single-image') || '';
        sessionMessage='已恢復上次進度 · '+new Date(saved.updatedAt).toLocaleString('zh-TW');
      } else sessionMessage='尚無未完成進度，輸入後會自動暫存。';
    }catch(error){sessionMessage=error.message;}
  })();
  const field = (label,control) => el('label',{className:'agent-field'},el('span',{},label),control);
  const button = (text,fn,secondary=false) => el('button',{type:'button',className:`button${secondary?' secondary':''}`,onClick:fn},text);
  const persist = notes => {
    if (storageWarning) throw Error(storageWarning);
    if (notes.length > 300) throw Error('個人題庫上限 300 題，請先匯出並整理筆記。');
    try { localStorage.setItem(key,JSON.stringify(notes)); }
    catch { throw Error('無法儲存：瀏覽器儲存空間不足或不允許儲存。請先匯出備份。'); }
    onPersonal(notes);
  };
  const request = async (path,value) => {
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),['api/detect','api/extract'].includes(path)?600000:170000);
    try {
      const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value),signal:controller.signal});
      const data = await response.json().catch(()=>null);
      if (!response.ok || !data) {const error=Error(data?.error || '後端尚未連線。請在 Render 或本機 Node.js 服務使用此功能；GitHub Pages 只有靜態閱讀功能。');if(data?.code)error.code=data.code;throw error;}
      return data;
    } catch (error) { throw Error(error.name === 'AbortError' ? '等待逾時，請稍後重試。' : error.message); }
    finally { clearTimeout(timeout); }
  };

  const sourcePreview=createSourcePreview({el,p,store});
  function onAnswerEdit(q,answers) {
    q.answerOverrides=answers;q.candidate=null;q.editorText='';q.trace=[];
    if(q.input)q.input={...q.input,...answers,confirmed:false};
    if(q.id===activeQuestionId){inputState={...inputState,...answers,answerSource:gradeQuestion(paper,q).answerSource,confirmed:false};candidate=null;editorText='';trace=[];}
  }
  async function ensureQuestions(questions){
    const targets=questions.filter(q=>q.needsExtraction && q.number>0 && !q.savedNoteId && !q.candidate);
    if(!targets.length)return;
    busy=true;
    try{
      const progress=document.querySelector('#paper-status');if(progress)progress.textContent=`正在批次擷取 ${targets.length} 題錯題原文與選項…`;
      const source=await nativeDocumentInput(store,paper);
      const result=await request('api/extract',{...source,targets:targets.map(q=>q.detection)});
      for(const item of result.questions){
        const q=targets.find(q=>nativeQuestionKey(q.detection)===nativeQuestionKey(item));if(!q || q.input?.confirmed)continue;
        q.context=item.context;q.question=item.question;q.options=item.options;q.needsExtraction=false;
        q.pages=[...new Set([...q.pages,...item.source_pages.map(n=>paper.pages.findIndex(p=>p.originalPageNumber===n)).filter(i=>i>=0)])];
        q.uncertainties=result.notices;
      }
      paper.extractionMetrics ||= {model_calls:0,input_tokens:0,output_tokens:0,model_ms:0};
      for(const key of Object.keys(paper.extractionMetrics))paper.extractionMetrics[key]+=result.metrics?.[key] || 0;
      await save();
      if(targets.some(q=>q.needsExtraction))throw Error('部分錯題原文未找到，已保留成功資料；請核對原頁，不會自動重送。');
    }finally{busy=false;}
  }
  async function generateQuestion(q) {
    if(busy)throw Error('請等待目前解說完成。');
    if(gradeQuestion(paper,q).status!=='wrong' || gradeQuestion(paper,q).draftReady===false)throw Error('這題尚未確認為錯題，或原始答案、訂正正解與原文仍待補，沒有產生解說。');
    if(q.candidate || q.savedNoteId)return;
    const input={...paperQuestionInput(paper,q),confirmed:true};
    const errors=validateInput(input);if(errors.length)throw Error(`${q.label}：${errors.join('；')}`);
    busy=true;
    try {
      const result=await request('api/draft',input);
      if(validateNote(result.draft).length)throw Error('草稿格式不完整');
      q.candidate=result.draft;q.trace=result.trace || [];q.input=input;
      if(result.usage)q.trace.push({tool:'usage',message:`解說輸入 ${result.usage.input_tokens}、輸出 ${result.usage.output_tokens} tokens。`});
      if(activeQuestionId===q.id){candidate=q.candidate;trace=q.trace;inputState=input;editorText='';}
    }finally{busy=false;}
  }

  async function openPaperQuestion(q) {
    if(busy || paperUI.isSplitting())return;
    try{await ensureQuestions([q]);}catch(error){const status=document.querySelector('#paper-status');if(status)status.textContent=error.message;return;}
    syncQuestion();activeQuestionId=q.id;inputState=paperQuestionInput(paper,q);candidate=q.candidate || null;trace=q.trace || [];editorText=q.editorText || '';imageData='';imageName='';
    await save().catch(()=>{});
    if(location.hash==='#add')renderAdd();else location.hash='#add';
  }
  const paperUI=createPaperUI({app,el,p,panel,hero,notice,getPaper:()=>paper,
    setPaper:value=>{if(activeQuestionId && (!value || !value.questions.some(q=>q.id===activeQuestionId))){inputState=singleWork?.input || {};candidate=singleWork?.candidate || null;trace=singleWork?.trace || [];editorText=singleWork?.editorText || '';activeQuestionId=null;}paper=value;},
    save,store,request,prepareVisuals,ensureQuestions,recognitionMode,isBusy:()=>busy,saveStatus,
    openQuestion:openPaperQuestion,generateQuestion,onAnswerEdit,
    onKeyChange:()=>{
      syncQuestion();
      for(const q of paper.questions.filter(q=>!q.savedNoteId && !q.answerOverrides)){
        q.candidate=null;q.editorText='';q.trace=[];if(q.input)q.input.confirmed=false;
        if(q.id===activeQuestionId){inputState=paperQuestionInput(paper,q);candidate=null;editorText='';trace=[];}
      }
    },
    onSourceMode:mode=>{
      syncQuestion();const changed=setAnswerSourceMode(paper,mode);
      if(changed.some(q=>q.id===activeQuestionId)){
        inputState=paperQuestionInput(paper,activeQuestion());candidate=null;editorText='';trace=[];
      }
    },
    onMarkingRule:mode=>{
      syncQuestion();const changed=applyMarkingRule(paper,mode);
      if(changed.some(q=>q.id===activeQuestionId)){
        inputState=paperQuestionInput(paper,activeQuestion());candidate=null;editorText='';trace=[];
      }
    },
    onSectionMap:(from,to)=>{
      syncQuestion();
      const changed=applySectionMapping(paper,from,to);
      if(changed.some(q=>q.id===activeQuestionId)){
        const q=activeQuestion();inputState=paperQuestionInput(paper,q);candidate=null;editorText='';trace=[];
      }
    }
  });

  function renderAdd() {
    sourcePreview.cleanup();
    const paperQuestion=activeQuestion();
    app.replaceChildren(hero(paperQuestion?'REVIEW YOUR MISTAKE':'MAKE A MISTAKE INTO A NOTE',paperQuestion?`${paperQuestion.label} · 核對與解說`:'新增一題，留下解題線索。',paperQuestion?(paper.answerSourceMode==='annotations'?'已辨識的原始作答與訂正答案會自動帶入；補齊待確認資料後才能產生解說。':'作答與正解已從原卷及答案表帶入；辨識有誤時可直接修正。'):'單題圖片或文字 → 確認原題 → 產生草稿 → 人工審核 → 存入個人題庫。'));
    app.append(saveStatus());
    if(!paperQuestion && activeQuestionId)app.append(button('回到單題草稿',async()=>{syncQuestion();activeQuestionId=null;inputState=singleWork?.input || {};candidate=singleWork?.candidate || null;trace=singleWork?.trace || [];editorText=singleWork?.editorText || '';await save().catch(()=>{});renderAdd();},true));
    if(paper) {
      const q=activeQuestion(), queue=paperGrades(paper).wrong.map(v=>v.question).filter(v=>!v.savedNoteId);
      const i=queue.findIndex(v=>v.id===activeQuestionId);
      app.append(el('div',{className:'action-row'},el('a',{href:'#paper',className:'button secondary'},'回錯題清單'),
        ...(q ? [p(`目前：${q.label} · 來源頁 ${q.pages.map(v=>originalPageNumber(paper,v)).join('、')}`),...q.uncertainties.map(t=>notice(t)),
        ...(i>0?[button('上一題',()=>openPaperQuestion(queue[i-1]),true)]:[]),...(i>=0 && i<queue.length-1?[button('暫存並到下一題',()=>openPaperQuestion(queue[i+1]),true)]:[])] : [])));
    }
    if(paperQuestion){const g=gradeQuestion(paper,paperQuestion);app.append(p(`原始作答記號：${g.markEvidence || '待確認'}`,'metadata'),...answerEvidenceNodes(paperQuestion,g,el,p),p(g.answerSource || (paper.answerSourceMode==='annotations'?'紅／紫筆正解待確認':'答案表對應待確認'),'metadata'),...g.reasons.map(t=>notice(t)),sourcePreview.view(paper,[...paperQuestion.pages,...g.matchedKeys.map(k=>k.page)],paper.answerSourceMode==='annotations'?'查看原題與紅／紫筆正解':'查看原卷與答案表'));}
    else app.append(notice('圖片與題目會傳送至模型服務。請裁成單題，避免包含姓名、分數或個人資料。新筆記只存這個瀏覽器，不會自動公開，也不跨裝置同步。'));
    const status = el('p',{role:'status','aria-live':'polite',className:'agent-status'});
    const form = el('form',{className:'agent-form'});
    const controls = {};
    const rawFields=el('div');let textTarget=rawFields;
    const textInput = (name,label,{area=false,type='text',max=8000}={}) => {
      const control = el(area?'textarea':'input',{id:`agent-${name}`,name,...(area?{rows:'4'}:{type}),maxlength:String(max)});
      control.value = inputState[name] || '';
      controls[name] = control;
      textTarget.append(field(label,control));
      return control;
    };
    textInput('source','試卷名稱／回次（未註記請明寫）');
    const number = textInput('number','題號',{type:'number'}); number.min='1'; number.step='1';
    textInput('question','完整日文題幹（保留空格）',{area:true});
    for(let i=0;i<4;i++) {
      const control = textInput(`option${i}`,`選項 ${i+1}`,{max:2000});
      control.value = inputState.options?.[i] || '';
    }
    const questionPreview=el('div');
    const updatePreview=()=>questionPreview.replaceChildren(p(controls.question.value,'question'),el('ol',{},...[0,1,2,3].map(i=>el('li',{},controls[`option${i}`].value))));
    updatePreview();
    if(paperQuestion)form.append(questionPreview,el('details',{},el('summary',{},'修正辨識文字與來源'),rawFields));
    else form.append(rawFields);
    const answerPair=el('div',{className:'answer-pair'});form.append(answerPair);
    for(const [name,label] of [['userAnswer',paperQuestion?(paperQuestion.answerSeparation?'你的原始答案':'先前辨識的答案（請核對原始作答）'):'你的答案'],['correctAnswer',paperQuestion?(paper.answerSourceMode==='annotations'?'正解（紅／紫筆）':'答案表正解'):'已知正確答案（不確定請先補查）']]) {
      const select = el('select',{id:`agent-${name}`,name},el('option',{value:''},'請選擇'),...[1,2,3,4].map(n=>el('option',{value:String(n)},String(n))));
      select.value = String(inputState[name] || ''); controls[name]=select; answerPair.append(field(label,select));
    }
    textTarget=paperQuestion?rawFields:form;
    textInput('answerSource','正解的來源（例如：使用者提供的答案表，尚未另行查證）');
    textTarget=form;
    const reason = textInput('userReason','你當時為什麼選這個？（選填）',{area:true,max:2000});
    reason.placeholder='例如：我以為「そのころに」是在指這次旅行的時間。';
    const confirmed = el('input',{type:'checkbox',id:'confirm-original'});
    confirmed.checked=inputState.confirmed===true;
    controls.confirmed=confirmed;
    form.append(field(paperQuestion?(paper.answerSourceMode==='annotations'?'我已確認這題的原始作答與紅／紫筆正解。':'我已核對原文、作答記號與答案表。'):'我已確認原題、四個選項、我的答案與正解來源。',confirmed));
    const readInput = () => ({source:controls.source.value.trim(),number:Number(controls.number.value),question:controls.question.value.trim(),options:[0,1,2,3].map(i=>controls[`option${i}`].value.trim()),userAnswer:Number(controls.userAnswer.value),correctAnswer:Number(controls.correctAnswer.value),answerSource:controls.answerSource.value.trim(),userReason:reason.value.trim(),confirmed:confirmed.checked});
    const draftArea = el('div');
    const invalidate = () => { inputState=readInput(); candidate=null;editorText=''; trace=[]; draftArea.replaceChildren(); autoSave(); };
    form.addEventListener('input',event=>{ if(event.target !== confirmed) confirmed.checked=false;invalidate();if(paperQuestion && [controls.userAnswer,controls.correctAnswer].includes(event.target)){onAnswerEdit(paperQuestion,{userAnswer:inputState.userAnswer,correctAnswer:inputState.correctAnswer});autoSave();}if(paperQuestion){syncQuestion();const g=gradeQuestion(paper,paperQuestion);generate.disabled=g.status!=='wrong' || g.draftReady===false;status.textContent=g.status==='correct'?'修正後這題為答對，返回清單後會自動隱藏。':g.reasons.join('；');}updatePreview(); });
    const generate = el('button',{type:'submit',className:'button'},'確認文字，產生解說草稿');
    if(paperQuestion)generate.disabled=gradeQuestion(paper,paperQuestion).status!=='wrong' || gradeQuestion(paper,paperQuestion).draftReady===false;
    const lock = flag => { busy=flag; [...form.elements].forEach(control=>{control.disabled=flag;}); upload.disabled=flag; recognize.disabled=flag; };
    form.addEventListener('submit',async event=>{
      event.preventDefault(); if(busy || paperUI.isSplitting()) {status.textContent='請先等待目前分題或解說完成。';return;}
      inputState=readInput(); const errors=validateInput(inputState);
      if(paperQuestion && (gradeQuestion(paper,paperQuestion).status!=='wrong' || gradeQuestion(paper,paperQuestion).draftReady===false))errors.push('目前尚未判定為錯題，請先核對答案；答對題目不產生錯題解說。');
      if(errors.length) { status.textContent=errors.join('；'); return; }
      candidate=null; draftArea.replaceChildren(); autoSave(); lock(true);
      status.textContent='正在查詢筆記並產生解說；工具會檢查格式，完成後仍需你審核內容。';
      try {
        const result=await request('api/draft',inputState);
        candidate=result.draft;editorText=''; trace=result.trace || [];
        if(result.usage) trace.push({tool:'usage',message:`解說流程合計 ${result.usage.model_calls} 次模型呼叫，輸入 ${result.usage.input_tokens} tokens、輸出 ${result.usage.output_tokens} tokens（圖片辨識另計，帳單以供應商為準）。`});
        if(validateNote(candidate).length) throw Error('後端草稿格式不完整，尚未儲存。');
        await save().catch(()=>{});
        if(draftArea.isConnected) { renderDraft(draftArea,status); status.textContent='草稿已產生，請閱讀並確認日文解說。'; }
      } catch(error) { candidate=null; status.textContent=error.message; }
      finally { lock(false); }
    });
    form.append(generate);
    const upload=el('input',{type:'file',id:'question-image',accept:'image/png,image/jpeg,image/webp'});
    const preview=el('img',{className:'upload-preview',alt:'待辨識的單題圖片'});
    preview.hidden=true;
    if(imageData) { preview.src=imageData; preview.hidden=false; }
    const imageMessage=p(imageName || '請使用 4 MB 以下的 PNG、JPEG 或 WebP 單題圖片。');
    upload.addEventListener('change',async()=>{
      const file=upload.files[0]; imageData=''; preview.hidden=true;
      if(!file) return;
      if(file.size>4*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) { imageMessage.textContent='請選擇 4 MB 以下的 PNG、JPEG 或 WebP。'; upload.value=''; return; }
      recognize.disabled=true;
      try {
        imageData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('無法讀取圖片'));reader.readAsDataURL(file);});
        imageName=file.name; preview.src=imageData; preview.hidden=false; imageMessage.textContent=file.name;
        await store.put('single-image',imageData);await save();
      } catch(error) { imageMessage.textContent=error.message; }
      finally { recognize.disabled=busy; }
    });
    const recognize=button('辨識圖片並填入表單',async()=>{
      if(busy || paperUI.isSplitting()) return;
      if(!imageData) {status.textContent='請先選擇單題圖片，也可以直接在下方輸入文字。';return;}
      lock(true);status.textContent='正在辨識；辨識結果必須由你確認，不會猜正解。';
      try {
        const result=await request('api/recognize',{image:imageData});
        controls.question.value=result.question;
        [0,1,2,3].forEach(i=>{controls[`option${i}`].value=result.options[i] || '';});
        confirmed.checked=false; invalidate();
        status.textContent=result.uncertainties.length ? `請先處理：${result.uncertainties.join('；')}` : '已填入辨識文字。請逐字確認，並補上答案與來源。';
      } catch(error) { status.textContent=error.message; }
      finally {lock(false);}
    },true);
    if(busy) {lock(true);status.textContent='上一筆請求處理中，請稍候；完成後重新開啟新增錯題。';}
    if(paperQuestion)app.append(panel('01','核對題目與答案',form),status,draftArea);
    else app.append(panel('01','圖片輸入（也可直接貼文字）',field('選擇單題圖片',upload),imageMessage,preview,recognize),panel('02','確認題目與答案',form),status,draftArea);
    if(candidate) renderDraft(draftArea,status);
  }

  function renderDraft(area,status) {
    area.replaceChildren();
    const n=candidate;
    const review=el('input',{type:'checkbox',id:'confirm-explanation'});
    const saveButton=button('確認內容，存入個人題庫',async()=>{
      if(!review.checked) return;
      try {
        const errors=validateNote(candidate,getNotes().map(n=>n.id));
        if(errors.length) throw Error(errors.join('；'));
        persist([...getPersonal(),candidate]);
        const q=activeQuestion();if(q){q.savedNoteId=n.id;q.candidate=null;q.selected=false;}
        activeQuestionId=null;candidate=null;trace=[];editorText='';inputState={};imageData='';imageName='';
        await save().catch(()=>{});await store.delete('single-image').catch(()=>{});
        location.hash=q?(paperReviewComplete(paper)?'#notes':'#paper'):`#note/${n.id}`;
      } catch(error) {status.textContent=error.message;}
    });
    saveButton.disabled=true;
    review.addEventListener('change',()=>{saveButton.disabled=!review.checked;});
    const editor=el('textarea',{rows:'16','aria-label':'修改草稿 JSON',className:'draft-json'}); editor.value=editorText || JSON.stringify(n,null,2);
    if(editorText)review.disabled=true;
    editor.addEventListener('input',()=>{editorText=editor.value;autoSave();review.checked=false;review.disabled=true;saveButton.disabled=true;});
    const apply=button('套用修改並重新預覽',()=>{
      try {
        const changed=JSON.parse(editor.value);
        const errors=validateNote(changed,getNotes().map(n=>n.id));
        if(changed.status!=='ready') errors.push('僅接受完整筆記');
        if(activeQuestion() && (changed.userAnswer!==inputState.userAnswer || changed.correctAnswer!==inputState.correctAnswer))errors.push('請在上方答案欄修正答案並重新比對，再產生解說。');
        if(errors.length) throw Error(errors.join('；'));
        candidate=changed;editorText=''; autoSave(); renderDraft(area,status); status.textContent='修改已套用，請重新閱讀並確認這一版內容。';
      } catch(error) {status.textContent=`尚未套用：${error.message}`;}
    },true);
    area.append(panel('03','Agent 工具紀錄',...trace.map(t=>p(`${t.tool}：${t.message}`))),
      panel('04','解說草稿：等待人工審核',notice('格式通過不代表日文解說正確。請確認語意、答案依據與自編練習。'),el('h3',{},n.title),p(n.source),p(n.question,'question'),...n.options.map((v,i)=>p(`${i+1}. ${v}${i+1===n.correctAnswer?' ✓ 正解':''}${i+1===n.userAnswer?' · 我的答案':''}`)),
      el('h3',{},'中文翻譯'),p(n.translation),...(n.userReason?[el('h3',{},'我當時的想法'),p(n.userReason)]:[]),el('h3',{},n.userReason?'針對我的想法':'可能混淆的地方'),p(n.whyWrong),el('h3',{},'正解的語意與上下文依據'),p(n.explanation),el('h3',{},'四個選項比較'),...n.optionNotes.map((v,i)=>p(`${i+1}. ${v}`)),el('h3',{},'一句複習重點'),p(n.takeaway),el('h3',{},'自編例句'),...n.examples.map(v=>p(`${v.ja}\n${v.zh}`)),el('h3',{},'自編練習（非原試卷）'),p(n.practice.question),...n.practice.options.map((v,i)=>p(`${i+1}. ${v}`)),p(`正解：${n.practice.correctAnswer}。${n.practice.explanation}`),
      el('details',{},el('summary',{},'修改草稿內容（JSON）'),p('修改後請按「套用修改並重新預覽」，再確認新版本。'),editor,apply),field('我已閱讀並確認這一版解說與自編練習。',review),saveButton));
  }

  function renderLibrary() {
    app.replaceChildren(hero('YOUR OWN NOTES','個人題庫與備份','這裡的筆記只存在這個瀏覽器。清除網站資料會刪除它們，請定期匯出 JSON。'));
    const status=el('p',{role:'status','aria-live':'polite'});
    if(storageWarning) app.append(notice(storageWarning));
    const download=button('匯出個人題庫 JSON',()=>{
      const blob=new Blob([JSON.stringify(getPersonal(),null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),link=el('a',{href:url,download:'mistake-lab-personal.json'});
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    const upload=el('input',{type:'file',accept:'.json,application/json',id:'import-notes'});
    const preview=el('div');
    upload.addEventListener('change',async()=>{
      importCandidate=null; preview.replaceChildren();
      const file=upload.files[0];if(!file) return;
      try {
        if(file.size>5*1024*1024) throw Error('檔案超過 5 MB，請分批匯入');
        const data=JSON.parse(await file.text());
        if(!Array.isArray(data) || !data.length || data.length>300 || data.length+getPersonal().length>300) throw Error('請提供非空筆記陣列，個人題庫上限 300 題');
        const ids=getNotes().map(n=>n.id);
        for(const note of data) {
          const errors=validateNote(note,ids);
          if(note.status!=='ready') errors.push('只接受完整筆記');
          if(errors.length) throw Error(`${note.id || '筆記'}：${errors.join('；')}`);
          ids.push(note.id);
        }
        importCandidate=data;
        const review=el('input',{type:'checkbox',id:'confirm-import'});
        const commit=button('確認匯入',()=>{
          if(!review.checked || !importCandidate) return;
          try {persist([...getPersonal(),...importCandidate]);importCandidate=null;renderLibrary();}
          catch(error) {status.textContent=error.message;}
        });commit.disabled=true;review.addEventListener('change',()=>{commit.disabled=!review.checked;});
        preview.append(notice('格式已通過；匯入不代表內容正確。請展開筆記閱讀後再確認。'),...data.map(n=>el('details',{},el('summary',{},n.title),el('pre',{className:'import-preview'},JSON.stringify(n,null,2)))),field('我已閱讀並確認這批筆記內容。',review),commit);
        status.textContent=`待確認 ${data.length} 題，尚未儲存。`;
      } catch(error) {status.textContent=`無法匯入：${error.message}`;}
    });
    const list=el('div');
    for(const n of getPersonal()) {
      const remove=button('刪除這筆個人筆記',()=>{
        const yes=button('確定刪除',()=>{try {persist(getPersonal().filter(v=>v.id!==n.id));renderLibrary();} catch(error){status.textContent=error.message;}});
        remove.replaceWith(el('div',{className:'action-row'},p('刪除前建議先匯出備份。'),yes,button('取消',renderLibrary,true)));
      },true);
      list.append(el('div',{className:'panel'},el('a',{href:`#note/${n.id}`},n.title),p(n.source),remove));
    }
    app.append(panel('01',`我的筆記：${getPersonal().length} 題`,download,list),panel('02','匯入備份',field('選擇 JSON 備份',upload),preview),status);
  }
  return {renderAdd,renderLibrary,renderPaper:paperUI.render,ready,needsPaperAnalysis:()=>Boolean(paper && (paper.analysisVersion!==2 || paper.pages.some(v=>v.done && v.analysisVersion!==2))),resumeInfo:()=>activeQuestion()?{route:'#add',label:activeQuestion().label}:inputState.question?{route:'#add',label:'未完成的單題草稿'}:paper?{route:'#paper',label:paper.source}:null};
}
