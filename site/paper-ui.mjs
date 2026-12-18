import {runNativeDetection,readPaperPage,recheckPaperPages} from './paper-native.mjs';
import {DEFAULT_RECOGNITION_MODE} from './recognition-config.mjs';
import {getPageVisuals,VISUAL_VERSION} from './paper-visuals.mjs';
import {documentStructure,subjectLabels} from './document-structure.mjs';
import {colorRuleQuestions} from './original-answer.mjs';
import {answerEvidenceNodes} from './answer-evidence-view.mjs';
import {answerKeyCatalog} from './answer-matching.mjs';
import {originalPageNumber,hasPreviousPage} from './page-selection.mjs';
import {preparePaper,pendingPage,recordPage,paperQuestionInput,pendingDiscoveryPage,cacheDiscoveredPage} from './paper-core.mjs';
import {paperGrades,sectionMismatchGroups,groupMistakes} from './grading.mjs';
import {validateInput} from './validation.mjs';
import {createSourcePreview} from './source-preview.mjs';

export function createPaperUI({app,el,p,panel,hero,notice,getPaper,setPaper,save,store,request,openQuestion,isBusy,saveStatus,generateQuestion,onAnswerEdit,onSectionMap,onKeyChange,onMarkingRule,onSourceMode,prepareVisuals,ensureQuestions,recognitionMode=DEFAULT_RECOGNITION_MODE}) {
  let analyzing=false,generating=false,stop=false;
  const button=(text,fn,secondary=false)=>el('button',{type:'button',className:`button${secondary?' secondary':''}`,onClick:fn},text);
  const field=(name,control)=>el('label',{className:'agent-field'},el('span',{},name),control);
  const sources=createSourcePreview({el,p,store});
  const working=()=>analyzing || generating || isBusy();
  const complete=paper=>paper.recognitionVersion===6?Boolean(paper.stageAComplete && (paper.recognitionMode!=='native-conditional' || paper.fallbackAttempted || !(paper.detectionResult?.uncertain_questions.length || paper.detectionResult?.skipped_pages.length))):paper.analysisVersion===2 && paper.pages.every(v=>v.done && v.analysisVersion===2);
  const statusNode=()=>document.querySelector('#paper-status');
  const rerender=()=>{if(location.hash==='#paper')render();};

  async function readPage(paper,index,discover=false) {
    const page=await readPaperPage(store,paper,index);
    const keyPage=paper.answerSourceMode!=='annotations' && Boolean(paper.pages[index].isAnswerKeyPage);
    const adjacent=hasPreviousPage(paper,index) && Boolean(paper.pages[index-1].isAnswerKeyPage)===keyPage;
    const previousPage=adjacent?await readPaperPage(store,paper,index-1):null;
    if(!page || (adjacent && !previousPage))throw Error('原頁暫存已遺失，請保留文字備份並重新上傳。');
    if(statusNode())statusNode().textContent=`${discover?'正在自動尋找答案表，檢查':'正在讀取'}原檔第 ${originalPageNumber(paper,index)} 頁…`;
    const structure=documentStructure(paper);
    let targetPage=page,previousInput=previousPage,answerCrops;
    if(paper.answerSourceMode==='annotations'){
      if(statusNode())statusNode().textContent=`正在準備原檔第 ${originalPageNumber(paper,index)} 頁彩色圖與作答欄放大圖…`;
      const visuals=await getPageVisuals(store,paper.pages[index],prepareVisuals);
      targetPage=visuals.fullPage;answerCrops=visuals.answerCrops;
      if(adjacent)previousInput=(await getPageVisuals(store,paper.pages[index-1],prepareVisuals)).fullPage;
      if(statusNode())statusNode().textContent=`正在辨識原檔第 ${originalPageNumber(paper,index)} 頁：彩色整頁＋作答欄上／下放大圖…`;
    }
    const payload={page:targetPage,previousPage:previousInput,...(answerCrops?{answerCrops,visualVersion:VISUAL_VERSION}:{}),pageNumber:originalPageNumber(paper,index),isAnswerKeyPage:keyPage,
      findAnswerKey:discover,answerSourceMode:paper.answerSourceMode || 'answer_key',documentContext:{totalPages:structure.totalPages || 0,selectedPages:structure.selectedPages,markingObservations:structure.markingObservations.slice(0,20)},confirmedMarkingRule:paper.markingRuleOverride || null,answerKeyCatalog:answerKeyCatalog(paper),answerKeySections:[...new Set((paper.answerKeys || []).map(k=>k.section).filter(s=>s?.trim()))]};
    if(new TextEncoder().encode(JSON.stringify(payload)).length>12000000)throw Error('辨識圖片合計過大，請改用較小的單頁照片。');
    return request('api/split',payload);
  }
  async function analyze(count) {
    if(working())return;
    const paper=getPaper();if(!paper)return;
    analyzing=true;stop=false;rerender();
    let message='';
    try {
      await save();
      if(paper.recognitionVersion===6 && paper.answerSourceMode==='annotations'){
        await runNativeDetection({paper,store,request,save,prepareVisuals,status:text=>{if(statusNode())statusNode().textContent=text;},stopped:()=>stop});
        message='PDF 批次辨識完成，只列錯題與辨識疑點；題目內容在確認後才擷取。';return;
      }
      if(paper.answerSourceMode!=='annotations' && paper.answerKeyMode==='auto'){
        while(!(paper.answerKeys || []).length && !stop){
          const index=pendingDiscoveryPage(paper);if(index<0)break;
          const result=await readPage(paper,index,true);
          cacheDiscoveredPage(paper,index,result);
          if(result.answerKeys.length)onKeyChange();
          await save();rerender();
        }
        if(!(paper.answerKeys || []).length && !stop)throw Error('已檢查所有選取頁面，仍未辨識到印刷答案表。請補選答案表頁面，或展開答案表區人工指定；已讀頁面保留，不會自動重送。');
      }
      for(let done=0;done<count && !stop;done++) {
        const keyPages=paper.pages.filter(p=>p.isAnswerKeyPage);
        if(paper.answerSourceMode!=='annotations' && keyPages.length && keyPages.every(p=>p.done) && !(paper.answerKeys || []).length)throw Error('指定的答案表頁未讀到答案，尚未開始辨識其餘題目。請在答案表區核對頁面後重試。');
        const index=pendingPage(paper);if(index<0)break;
        const result=paper.pages[index].cachedAnalysis || await readPage(paper,index);
        const hasKeys=Boolean(result.answerKeys?.length);
        recordPage(paper,index,result,()=>crypto.randomUUID());
        if(paper.answerSourceMode!=='annotations' && (hasKeys || paper.pages[index].isAnswerKeyPage))onKeyChange();
        await save();rerender();
      }
      const noKeys=paper.answerSourceMode!=='annotations' && paper.pages.some(p=>p.isAnswerKeyPage) && !(paper.answerKeys || []).length;
      message=noKeys?'指定答案表頁未讀到答案，請核對原頁與頁碼後重試。':stop?'已暫停，已完成的頁面與進度已保留。':complete(paper)?'所選頁面比對完成。下方只顯示錯題與待確認項目，答對題目已隱藏。':'本批已保存，按繼續分析即可接續。';
    } catch(error){message=`分析已停止：${error.message} 已保存頁面可繼續使用。`;}
    finally {analyzing=false;rerender();if(statusNode())statusNode().textContent=message;}
  }

  async function draftWrongQuestions(queue) {
    if(working())return;
    generating=true;rerender();
    try{await ensureQuestions?.(queue);}catch(error){generating=false;rerender();statusNode().textContent=error.message;return;}
    generating=false;
    // Check every input before spending credit on the first draft.
    for(const q of queue) {
      const errors=validateInput({...paperQuestionInput(getPaper(),q),confirmed:true});
      if(errors.length){statusNode().textContent=`${q.label} 需要先核對：${errors.join('；')}`;return;}
    }
    generating=true;stop=false;rerender();let message='';let finished=0;
    try {
      for(const q of queue) {
        if(stop)break;
        if(statusNode())statusNode().textContent=`正在整理錯題 ${q.label}（${finished+1}／${queue.length}）…`;
        await generateQuestion(q);finished++;await save();rerender();
      }
      message=`已保存 ${finished} 題解說草稿，請逐題審核內容。${stop?'已暫停，其餘題目稍後可繼續。':''}`;
    }catch(error){message=`已保存 ${finished} 題草稿，後續停止：${error.message}`;}
    finally{generating=false;rerender();if(statusNode())statusNode().textContent=message;}
  }

  function visualPreview(paper,index){
    const content=el('div',{className:'recognition-visuals'});
    const load=button('準備並查看辨識圖片（不呼叫 AI）',async()=>{
      load.disabled=true;
      try{
        await readPaperPage(store,paper,index);
        const visuals=await getPageVisuals(store,paper.pages[index],prepareVisuals);
        content.replaceChildren(...[visuals.fullPage,...visuals.answerCrops].map((src,i)=>el('figure',{},el('figcaption',{},i===0?'彩色整頁':i===1?'左側作答欄：上半部':'左側作答欄：下半部'),el('img',{src,alt:i===0?'送給模型的整頁圖':`送給模型的作答欄${i===1?'上':'下'}半部放大圖`,loading:'lazy'}))));
      }catch(error){content.replaceChildren(notice(`無法準備辨識圖片：${error.message}`));}
      finally{load.disabled=working();}
    },true);load.disabled=working();
    return el('details',{},el('summary',{},'查看辨識圖片（整頁與作答欄）'),p('這裡可本機產生／預覽新版使用的圖片；不會重跑已完成的辨識。'),load,content);
  }

  function card(paper,grade) {
    const q=grade.question;
    const body=el('article',{className:'panel mistake-card'},el('h3',{},q.groupNumber?`問題${q.groupNumber} · 第 ${q.number || '待確認'} 題`:q.label || `題號 ${q.number || '待確認'}`),
      p(q.savedNoteId?'已存入個人題庫':q.candidate?'解說草稿待審核':grade.status==='wrong'?(grade.canExtract?'已確認錯題，原文待擷取':grade.draftReady===false?'已確認錯題，資料待補':'錯題'):'待確認', 'metadata'),
      p(q.question || (q.needsExtraction?'先核對作答與訂正答案，原文與選項稍後擷取。':''),'question'));
    const answers=el('div',{className:'answer-pair'});
    const selects={};
    for(const [name,label,value] of [['userAnswer',grade.legacy?'先前辨識的答案（請核對原始作答）':'你的原始答案',grade.userAnswer],['correctAnswer',paper.answerSourceMode==='annotations'?'正解（紅／紫筆）':'答案表正解',grade.correctAnswer]]) {
      const select=el('select',{'aria-label':`${q.label} ${label}`},el('option',{value:'0'},'待確認'),...[1,2,3,4].map(i=>el('option',{value:String(i)},String(i))));
      select.value=String(value || 0);select.disabled=working() || Boolean(q.savedNoteId);selects[name]=select;
      select.addEventListener('change',async()=>{
        onAnswerEdit(q,{userAnswer:Number(selects.userAnswer.value),correctAnswer:Number(selects.correctAnswer.value)});
        try{await save();render();}catch(error){statusNode().textContent=error.message;}
      });
      answers.append(field(label,select));
    }
    const sourcePages=[...q.pages,...grade.matchedKeys.map(k=>k.page)];
    if(paper.answerSourceMode==='annotations' && grade.userAnswer && grade.correctAnswer && grade.userAnswer!==grade.correctAnswer && !q.savedNoteId){
      const apply=button('交換原始答案與正解',async()=>{
        if(working())return;
        onAnswerEdit(q,{userAnswer:grade.correctAnswer,correctAnswer:grade.userAnswer});
        try{await save();render();}catch(error){statusNode().textContent=error.message;}
      },true);apply.disabled=working();
      body.append(p('請依原頁核對：深色為原始答案，紅／紫筆數字為訂正。模型的筆色描述也可能看反，不能當作獨立驗證。','metadata'),apply);
    }
    body.append(answers,p(`原始作答辨識：${grade.markEvidence || '尚無可靠記號依據'}`,'metadata'),...answerEvidenceNodes(q,grade,el,p),
      p(grade.answerSource || (paper.answerSourceMode==='annotations'?'紅／紫筆正解尚未辨識清楚。':'尚未找到可唯一對應的清楚答案表記錄。'),'metadata'),
      ...grade.reasons.map(t=>notice(t)),...q.uncertainties.map(t=>p(`原文待核對：${t}`)),
      sources.view(paper,sourcePages,paper.answerSourceMode==='annotations'?'查看原題與紅／紫筆正解':'查看原卷與答案表'),
      button(q.savedNoteId?'查看筆記':q.candidate?'審核解說草稿':grade.status==='pending'?'確認辨識疑點':'核對並整理這題',()=>{
        if(q.savedNoteId)location.hash=`#note/${q.savedNoteId}`;else openQuestion(q);
      },true));
    return body;
  }

  function sourceModePanel(paper) {
    const select=el('select',{'aria-label':'已上傳試卷的正解來源'},el('option',{value:'annotations'},'已訂正試卷：原始／訂正數字比對（預設）'),el('option',{value:'answer_key'},'印刷答案表（選用）'));
    select.value=paper.answerSourceMode || 'answer_key';select.disabled=working();
    const apply=button('切換正解來源',async()=>{
      if(working())return;onSourceMode(select.value);try{await save();render();}catch(error){statusNode().textContent=error.message;}
    },true);apply.disabled=working();
    return el('details',{},el('summary',{},'進階：切換正解來源'),field('已上傳試卷的正解來源',select),p('只用已有辨識資料重新比對，不會在切換時呼叫模型。原本未審核的解說會保留備份，依新來源重新整理。'),apply);
  }
  function structurePanel(paper) {
    const structure=documentStructure(paper);
    const values=items=>items.length?items.join('、'):'尚未辨識';
    return el('details',{},el('summary',{},'文件結構與筆跡紀錄'),
      p(`原始檔總頁數：${structure.totalPages || '舊暫存未紀錄'}；本次選取 ${structure.selectedPages.length} 頁；已取得 ${structure.observedPages} 頁結構資料。`),
      p(`考試年份：${values(structure.examYears)}；月份：${values(structure.examMonths)}；級別：${values(structure.levels)}。多個值表示辨識有差異，需核對原頁。`),
      ...Object.entries(subjectLabels).filter(([key])=>key!=='unknown' && (paper.answerSourceMode!=='annotations' || key!=='answer_key')).map(([key,label])=>p(`${label}所在原檔頁：${values(structure.subjectPages[key])}`)),
      ...structure.pages.map(page=>p(`原檔第 ${page.number} 頁／試卷印刷頁碼：${page.info.printedPage || '未辨識'}；${page.info.structureEvidence || '結構依據待確認'}`)),
      ...structure.markingObservations.map(text=>p(`筆跡觀察：${text}`)),
      ...(paper.questions.some(q=>!q.answerSeparation)?[p('部分為舊版辨識資料，當時未分開保存原始／訂正答案；此處不會自動重送。請先核對舊作答，若需取得新增欄位，須明確重新分析。')]:[]),
      p('結構與筆色僅依已選頁面的可見內容辨識，不代表未選頁面也已檢查。'));
  }
  function markingRulePanel(paper) {
    const questions=colorRuleQuestions(paper),rule=paper.markingRuleOverride;
    if(!questions.length && !rule)return null;
    const select=el('select',{'aria-label':'整份文件的原始與訂正筆色'},el('option',{value:''},'請核對原頁後選擇'),
      el('option',{value:'dark_original'},'深色（黑／深藍）是原始；紅／粉紅是訂正'),
      el('option',{value:'red_original'},'紅／粉紅是原始；深色（黑／深藍）是訂正'));
    select.disabled=working();
    const apply=button('確認筆色規則，重新比對',async()=>{
      if(working() || !select.value)return;
      onMarkingRule(select.value);try{await save();render();}catch(error){statusNode().textContent=error.message;}
    });apply.disabled=true;
    select.addEventListener('change',()=>{apply.disabled=!select.value || working();});
    const cancel=button('取消已確認的筆色規則',async()=>{
      if(working())return;onMarkingRule(null);try{await save();render();}catch(error){statusNode().textContent=error.message;}
    },true);cancel.disabled=working();
    return panel('B','核對整份文件的筆色規則',
      p(rule?`已人工確認：${rule.originalColor==='dark'?'深色為原始，紅色為訂正':'紅色為原始，深色為訂正'}。`:`有 ${questions.length} 題尚無法區別原始與訂正筆跡，確認一次即可重新比對；不使用模型 API。`),
      ...(questions.length?[p(`題號：${questions.map(q=>q.number).join('、')}`),sources.view(paper,questions.flatMap(q=>q.pages),'核對原始與訂正筆色'),field('整份文件的原始與訂正筆色',select),apply]:[]),
      ...(rule?[cancel]:[]));
  }

  function answerKeyPanel(paper) {
    const keys=paper.answerKeys || [];
    const sections=[...new Set(keys.map(k=>k.section))];
    const select=el('select',{'aria-label':'答案表來源頁'},...paper.pages.map((page,i)=>el('option',{value:String(i)},`原檔第 ${originalPageNumber(paper,i)} 頁`)));
    const designated=paper.pages.findIndex(p=>p.isAnswerKeyPage);
    select.value=String(designated>=0?designated:keys[0]?.page ?? paper.pages.length-1);
    select.disabled=working();
    const retry=button('只重新讀取這頁的答案表',async()=>{
      if(working())return;
      const index=Number(select.value);
      paper.answerKeyMode='manual';
      delete paper.pages[index].cachedAnalysis;
      paper.pages.forEach((page,i)=>{page.isAnswerKeyPage=i===index;});
      paper.pages[index].done=false;
      try{await save();await analyze(1);}catch(error){statusNode().textContent=error.message;}
    },true);retry.disabled=working();
    return panel('A','答案表',p(paper.answerKeyMode==='auto'?'自動偵測答案表；只檢查你選取的頁面。':'答案表辨識紀錄'),p(`已讀到 ${keys.length} 格答案；科目：${sections.join('、') || '尚未讀到'}`),
      ...(keys.length?[sources.view(paper,keys.map(k=>k.page),'查看已辨識的答案表')]:[notice('未讀到答案表時先停在這裡，不會把全卷題目列成錯題。')]),
      el('details',{},el('summary',{},'核對或重新指定答案表頁'),field('已暫存的原檔頁碼',select),p('按下重新讀取會使用一次模型請求；其他已保存題目保留。'),retry),
      ...(paper.sectionMappings || []).map(m=>el('div',{},p(`已確認科目：${m.from || '未辨識科目'} → ${m.to}`),button('取消這組科目對應',async()=>{
        if(working())return;onSectionMap(m.from,null);try{await save();render();}catch(error){statusNode().textContent=error.message;}
      },true))));
  }
  function mappingCard(paper,group) {
    const keys=paper.answerKeys || [];
    const sections=[...new Set(keys.map(k=>k.section).filter(s=>s?.trim()))];
    const select=el('select',{'aria-label':`${group.section || '未辨識科目'} 對應答案表科目`},el('option',{value:''},'請核對並選擇答案表科目'),...sections.map(s=>{
      const entries=keys.filter(k=>k.section===s),numbers=entries.map(k=>k.number);
      return el('option',{value:s},`${s}（題號 ${Math.min(...numbers)}–${Math.max(...numbers)}，${entries.length} 格）`);
    }));
    select.disabled=working();
    const apply=button(`確認科目對應，套用這 ${group.grades.length} 題`,async()=>{
      if(working() || !select.value)return;
      onSectionMap(group.section,select.value);
      try{await save();render();}catch(error){statusNode().textContent=error.message;}
    });apply.disabled=true;
    select.addEventListener('change',()=>{apply.disabled=!select.value || working();});
    return el('div',{className:'panel section-mapping'},el('h3',{},`題目科目：${group.section || '未辨識科目'} · ${group.grades.length} 題`),
      p(`題號：${group.grades.map(g=>g.question.number).join('、')}`),field('對應的答案表科目',select),
      sources.view(paper,[...group.grades.flatMap(g=>g.question.pages),...keys.map(k=>k.page)],'核對題目與答案表科目'),apply);
  }

  function render() {
    sources.cleanup();
    app.replaceChildren(hero('UPLOAD YOUR MARKED EXAM','上傳試卷，自動找出錯題。','直接閱讀完整 PDF 的原始作答與訂正數字，先列錯題；確認後才擷取原題並產生解說。'),saveStatus());
    const status=el('p',{id:'paper-status',role:'status','aria-live':'polite',className:'agent-status'});
    const paper=getPaper();
    if(!paper) {
      const source=el('input',{type:'text',id:'paper-source',maxlength:'1000',placeholder:'試卷名稱（選填，預設使用檔名）'});
      const files=el('input',{type:'file',id:'paper-files',multiple:'',accept:'application/pdf,image/png,image/jpeg,image/webp'});
      const range=el('input',{type:'text',id:'paper-page-range',maxlength:'500',placeholder:'全部頁面（或輸入 1-3, 5, 18）','aria-describedby':'paper-range-help'});
      const mode=el('select',{'aria-label':'正解來源'},el('option',{value:'annotations'},'已訂正試卷：原始／訂正數字比對（預設）'),el('option',{value:'answer_key'},'印刷答案表（選用）'));
      const keyRange=el('input',{type:'text',id:'paper-key-pages',maxlength:'500',placeholder:'自動偵測；必要時可填 18 或 17-18'});
      keyRange.disabled=true;mode.addEventListener('change',()=>{keyRange.disabled=mode.value!=='answer_key';});
      const rangeHelp=p('PDF 留空表示全部頁面；可填 1-3, 5, 18。請使用原檔頁碼，並保留跨頁題目的相鄰頁。預設辨識原始作答與紅／紫筆訂正數字，不需選答案表頁或配對科目。照片請直接選取要分析的檔案。');
      rangeHelp.id='paper-range-help';
      const chosen=p('一份 PDF 或依序排列的照片，保留深藍原始作答與紅／紫筆訂正答案。最多 80 頁／25 MB，照片每張最多 4 MB。');
      files.addEventListener('change',()=>{chosen.textContent=[...files.files].map((f,i)=>`${i+1}. ${f.name}`).join('\n') || '尚未選檔。';range.disabled=files.files.length>0 && ![...files.files].some(f=>f.type==='application/pdf' || /\.pdf$/i.test(f.name));});
      const submit=button('上傳並找出錯題',async()=>{
        if(working())return;
        submit.disabled=true;files.disabled=true;source.disabled=true;const keys=[];const selection=range.disabled?'':range.value;const sourceMode=mode.value;mode.disabled=true;const keySelection=sourceMode==='answer_key'?keyRange.value:'';range.disabled=true;keyRange.disabled=true;
        try{
          const selected=[...files.files];
          const next=await preparePaper(selected,source.value.trim() || selected[0]?.name || '',async(key,data)=>{await store.put(key,data);keys.push(key);},n=>{status.textContent=`正在準備所選第 ${n} 頁…`;},undefined,selection,keySelection,sourceMode,recognitionMode);
          setPaper(next);
          try{await save();}catch(error){setPaper(null);throw error;}
          render();await analyze(next.pages.length);
        }catch(error){await Promise.allSettled(keys.map(k=>store.delete(k)));if(statusNode())statusNode().textContent=error.message;}
        finally{submit.disabled=false;files.disabled=false;source.disabled=false;mode.disabled=false;keyRange.disabled=mode.value!=='answer_key';range.disabled=files.files.length>0 && ![...files.files].some(f=>f.type==='application/pdf' || /\.pdf$/i.test(f.name));}
      });
      app.append(panel('01','選擇已作答試卷',field('試卷檔案',files),chosen,field('要分析的 PDF 頁碼（選填）',range),rangeHelp,el('details',{},el('summary',{},'進階：正解來源'),field('正解來源',mode),field('留空自動偵測；PDF 用原檔頁碼，照片依選取順序',keyRange)),field('試卷名稱（選填）',source),notice('上傳後以原生 PDF 一次辨識多頁，不預先裁切；只有不清楚的區域才補讀一次。確認錯題後再擷取原題。模型依用量計費，資料不會自動公開。'),submit),status);return;
    }
    const annotations=paper.answerSourceMode==='annotations';
    const legacy=paper.analysisVersion!==2 || paper.pages.some(v=>v.done && v.analysisVersion!==2);
    if(legacy) {
      app.append(panel('01',paper.source,notice('這是舊版分題資料，尚未讀取原始作答與正解筆跡。需要重新分析一次，才能自動找錯題；已存筆記保留。'),
        button('重新分析現有檔案的作答與答案表',async()=>{
          if(working())return;
          const next={...paper,analysisVersion:2,legacyWork:{questions:paper.questions,answerKeys:paper.answerKeys || []},questions:[],answerKeys:[],pages:paper.pages.map(v=>({...v,done:false,notices:[],analysisVersion:undefined}))};
          setPaper(next);await save().catch(()=>{});render();await analyze(next.pages.length);
        })),status);
      return;
    }
    if(annotations && paper.recognitionVersion!==6 && /\.pdf/i.test(paper.name || paper.pages[0]?.name || '')){
      const migrate=button('改用原生 PDF 重新辨識（會使用 API）',async()=>{
        if(working())return;
        const next={...paper,recognitionVersion:6,recognitionMode:DEFAULT_RECOGNITION_MODE,
          legacyRecognition:{questions:paper.questions,answerKeys:paper.answerKeys || [],pages:structuredClone(paper.pages)},
          stageAComplete:false,fallbackAttempted:false,nativeBatches:undefined,nativeResults:undefined,detectionResult:undefined,recognitionMetrics:undefined,
          questions:[],answerKeys:[],pages:paper.pages.map(p=>({...p,done:false,analysisVersion:2}))};
        setPaper(next);try{await save();render();await analyze(next.pages.length);}catch(error){status.textContent=error.message;}
      },true);migrate.disabled=working();
      app.append(panel('V6','改用原生 PDF 批次辨識',p('使用已暫存的PDF，不需重新上傳。先保留舊辨識與草稿備份；正式筆記保留。按下後會產生新的API用量，刷新本身不會重跑。'),migrate));
    }
    const scanned=paper.pages.filter(v=>v.done).length;
    const allGrades=paperGrades(paper),summary=Object.fromEntries(Object.entries(allGrades).map(([key,grades])=>[key,grades.filter(g=>!g.question.savedNoteId)])),finished=complete(paper);
    const reviewedCount=paper.questions.filter(q=>q.savedNoteId).length;
    const progress=panel('01',paper.source,p(`已分析所選 ${scanned}／${paper.pages.length} 頁 · 已讀到 ${paper.questions.length} 題${annotations?'':`、${(paper.answerKeys || []).length} 格答案表`}。`));
    if(!finished) {
      const next=button('繼續分析並找錯題',()=>analyze(paper.pages.length));next.disabled=working();
      const pause=button(paper.recognitionVersion===6?'本批完成後暫停':'本頁完成後暫停',()=>{stop=true;status.textContent='將在本頁保存後暫停。';},true);pause.disabled=!analyzing;
      progress.append(notice(paper.recognitionVersion===6?'直接閱讀原生 PDF 的全部所選頁面；有明確疑點才局部補讀一次，成功題目不重送。':annotations?'逐頁檢查深藍作答是否被紅筆劃掉，保留訂正答案；完成後依大題列出錯題與辨識疑點。':'所選頁面與答案表讀取完成後才會列出錯題。現在不會把未比對的題目當成錯題。'),el('div',{className:'action-row'},next,pause));
    }
    progress.append(p(paper.recognitionVersion===6?'原生 PDF 批次辨識 v6：不預先裁切或抄錄題目；只對明確疑點補讀一次。':'舊版逐頁辨識結果，沿用已保存資料；不自動重跑。','metadata'));
    progress.append(p(`分析原檔頁碼：${paper.pages.map((_,i)=>originalPageNumber(paper,i)).join('、')}`,'metadata'));
    if(paper.answerKeyMode==='auto')progress.append(p(`答案表搜尋：已檢查 ${paper.pages.filter(page=>page.discoveryChecked).length} 頁；${(paper.answerKeys || []).length?'已找到答案表':'尚未找到答案表'}`,'metadata'));
    app.append(progress,structurePanel(paper));
    if(annotations && paper.recognitionVersion===6 && finished){
      const pages=el('input',{type:'text',placeholder:'例如：9', 'aria-label':'需重查筆跡的原檔頁碼'});
      const recheck=button('重查指定頁筆跡（會使用 API）',async()=>{
        if(working())return;
        const numbers=[...new Set(pages.value.trim().split(/[,，、\s]+/u).map(Number))];
        if(!numbers.length || numbers.some(n=>!Number.isInteger(n) || n<1 || !paper.pages.some((_,i)=>originalPageNumber(paper,i)===n))){status.textContent='請輸入已上傳的原檔頁碼，以逗號分隔。';return;}
        analyzing=true;let message='';rerender();
        try{await recheckPaperPages({paper,store,request,save,pageNumbers:numbers,prepareVisuals,status:text=>{if(statusNode())statusNode().textContent=text;}});message='指定頁筆跡重查完成；人工答案及已存筆記保留。請核對新結果。';}
        catch(error){message=`重查停止：${error.message}；不會自動重送。`;}
        finally{analyzing=false;rerender();if(statusNode())statusNode().textContent=message;}
      },true);recheck.disabled=working();pages.disabled=working();
      app.append(el('details',{},el('summary',{},'漏題或筆色看反：指定頁重查'),p('只送指定頁的兩張作答欄彩色圖，一次批次檢查所有筆跡，包含原本隱藏的答對題。會產生 API 用量；不會自動執行。'),field('原檔頁碼（逗號分隔，最多20頁）',pages),recheck));
    }
    if(paper.detectionResult){
      app.append(button('下載辨識結果 JSON',()=>{
        const data=JSON.stringify(paper.detectionResult,null,2),url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
        const link=el('a',{href:url,download:'jlpt-detection.json'});document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      },true));
    }
    if(paper.recognitionMetrics){const m=paper.recognitionMetrics;app.append(p(`辨識模型 ${m.model_calls || 0} 次；工具 ${m.tool_calls || 0} 次；輸入 ${m.input_tokens || 0}、輸出 ${m.output_tokens || 0} tokens；模型 ${((m.model_ms || 0)/1000).toFixed(1)} 秒；裁切 ${((m.crop_ms || 0)/1000).toFixed(1)} 秒。`,'metadata'));}
    if(paper.fallbackDeferredPages?.length)app.append(notice(`一次局部備援最多20頁，其餘原檔頁 ${paper.fallbackDeferredPages.join('、')} 保留待確認，不會自動追加請求。`));
    if(paper.detectionResult?.skipped_pages.length)app.append(notice(`未完整辨識原檔頁：${paper.detectionResult.skipped_pages.join('、')}，未當作答對。`));
    if(!annotations)app.append(answerKeyPanel(paper));
    else app.append(p(paper.recognitionVersion===6?'深色手寫為原答，紅／粉紅（相容紫筆）數字為訂正；兩者不同才列為已訂正錯題，不從答案表補答案。':'依你的訂正規則：深藍作答被紅筆劃掉為錯題；確認未被劃掉為答對。紅色勾號與其他註記不視為劃錯。','metadata'));
    app.append(sourceModePanel(paper));
    if(paper.questions.some(q=>!q.answerSeparation))app.append(p(annotations?'部分舊資料未保存原始／訂正筆跡，不能據此認定沒有被劃掉；刷新不會補出資料，也不會自動重跑 API。':'部分為舊版作答辨識，尚未分開保存原始與訂正；保留既有結果，請核對原始作答。刷新不會自動重新辨識。','metadata'));
    if(annotations && summary.unmarked.length)app.append(notice(`有 ${summary.unmarked.length} 題缺少可用的劃線檢查資料，尚未判定；這不表示原卷沒有訂正。`));
    const markingPanel=annotations?null:markingRulePanel(paper);if(markingPanel)app.append(markingPanel);
    if(finished) {
      app.append(el('div',{className:'stats'},...[[summary.wrong.length,'待整理錯題'],[summary.pending.length,'待確認'],[summary.correct.length,'答對（已隱藏）'],...(reviewedCount?[[reviewedCount,'已審核存入筆記']]:[]),...(annotations?[[summary.unmarked.length,'缺少劃線辨識資料（未判定）']]:[])].map(([n,label])=>el('div',{className:'stat'},el('strong',{},n),el('span',{},label)))));
      if(!annotations && !(paper.answerKeys || []).length)app.append(notice('未讀到清楚的答案表。請先展開原頁核對，或在待確認卡片修正答案；系統沒有自行推算正解。'));
      const groups=annotations?[]:sectionMismatchGroups(paper,summary);
      if(groups.length)app.append(panel('?', '科目對應待確認',p('已讀到答案表，但以下題目的科目名稱尚未配對。核對後一次套用整組，不需要重新辨識。'),...groups.map(group=>mappingCard(paper,group))));
      const individualPending=summary.pending.filter(v=>!v.sectionMismatch && !v.needsColorRule && (annotations || (paper.answerKeys || []).length || v.question.answerOverrides));
      const queue=summary.wrong.filter(v=>v.draftReady!==false || v.canExtract).map(v=>v.question).filter(q=>!q.candidate && !q.savedNoteId);
      const confirm=el('input',{type:'checkbox',id:'confirm-wrong-list'});
      const generate=button(`整理這 ${queue.length} 道錯題`,()=>{if(confirm.checked)draftWrongQuestions(queue);});generate.disabled=true;
      confirm.disabled=working() || !queue.length;
      confirm.addEventListener('change',()=>{generate.disabled=!confirm.checked || working() || !queue.length;});
      const pause=button('本題完成後暫停',()=>{stop=true;status.textContent='將在這題草稿保存後暫停。';},true);pause.disabled=!generating;
      app.append(panel('02','錯題',...(summary.wrong.some(g=>g.draftReady===false)?[notice(paper.recognitionVersion===6?'先核對錯題清單；確認後會批次擷取原題，再產生解說。辨識疑點不會自動送解說。':'部分錯題已確認，但正解、原始作答或原文待補；先核對這些題目。批次整理只處理資料完整的錯題。')]:[]),...(summary.wrong.length?groupMistakes(summary.wrong).map(group=>el('section',{},el('h3',{},`${group.label} · 錯題 ${group.grades.map(g=>g.question.number || '待確認').join('、')}`),...group.grades.map(v=>card(paper,v)))):[p('目前沒有已確認的錯題。')]),
        ...(queue.length?[field(annotations?paper.recognitionVersion===6?'我已核對錯題清單、原始作答與訂正答案；接著擷取原題並產生草稿。':'我已確認上述錯題清單與紅／紫筆正解。':'我已核對上述錯題的原文、作答與答案表。',confirm),el('div',{className:'action-row'},generate,pause)]:[])),
        ...(individualPending.length?[panel('?',`待確認 ${individualPending.length} 題`,...individualPending.map(v=>card(paper,v)))]:[]));
    }
    const pages=el('details',{},el('summary',{},'原頁與分析紀錄'),...paper.pages.map((page,i)=>el('div',{className:'panel'},p(`原檔第 ${originalPageNumber(paper,i)} 頁 · ${page.done?'已讀取':page.cachedAnalysis?'已偵測，辨識結果已暫存':'尚未讀取'}`),...page.notices.map(v=>p(v)),
      page.usage?p(`本頁輸入 ${page.usage.input_tokens || 0}、輸出 ${page.usage.output_tokens || 0} tokens`):null,sources.view(paper,[i],'查看原頁'),...(annotations && paper.recognitionVersion!==6?[visualPreview(paper,i)]:[]))));
    const clear=button('更換試卷',()=>{
      if(working())return;
      clear.replaceWith(el('div',{className:'action-row'},p('更換會清除本卷未完成進度，已存筆記保留。'),button('確認更換',async()=>{
        setPaper(null);try{await save();await Promise.allSettled([...paper.pages.flatMap(v=>[store.delete(v.key),store.delete(`visual:${v.key}:v${VISUAL_VERSION}`)]),...(paper.documentKey?[store.delete(paper.documentKey)]:[]),...[...new Set([...(paper.nativeBatches || []).map(b=>b.key),...(paper.nativeBatchKeys || [])])].filter(key=>key!==paper.documentKey).map(key=>store.delete(key))]);render();}catch(error){status.textContent=error.message;}
      }),button('取消',render,true)));
    },true);clear.disabled=working();
    app.append(pages,clear,status);
  }
  return {render,isSplitting:()=>analyzing || generating};
}
