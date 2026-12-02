import React from 'react';
import { RevisionPanel } from './SentenceEditor.jsx';
import { WordReader } from './WordReader.jsx';
import { installChineseFont,installSystemFonts,documentSystemFonts } from './wordcraft-font.mjs';
import {DocumentHistory,RelatedReminders} from './RevisionTools.jsx';
import {readWordSidebarRatio,rememberWordSidebarRatio} from './workbench-preferences.mjs';
import { wordcraftFrame } from './wordcraft-frame.mjs';
import {ActionMenu} from './ActionMenu.jsx';
import {setWordRibbon,readWordRibbon,rememberWordRibbon,isWordOpenPage,showWordDocument,setWordZoom,wordZoom} from './wordcraft-view.mjs';
import {WordWorkspaceFiles} from './WordWorkspaceFiles.jsx';
import { Icon } from './icons.jsx';
import {WordLiveEditor,connectWordLive} from './word-live.mjs';
import {wordPosition,restoreWordPosition,readReviewContext,mirrorReviewRevision,mirrorWordRevision,showWordComments,locateRelatedPassage} from './word-revision.mjs';
import {prepareWordBoot,readWordDocument} from './word-boot.mjs';
import {readDocumentPosition,rememberDocumentPosition} from './document-position.mjs';
import { ManuscriptReviewPanel } from './ManuscriptReview.jsx';
import { ReviewBatchComparison } from './ReviewBatchComparison.jsx';
import { WordTranslationPanel } from './WordTranslation.jsx';
import { WordConversationDocument, WordRevisionScope } from './WordRevisionModules.jsx';

/** One lazily mounted WASM instance. No full-document polling, no base64 DOCX. */
export function WordEditor({api,project,object,sentence,onSaved,registerSave,onDirty,onHistory,onSelectObject,onBrowseWorkspace,...reader}){
  const conversations=(project.writingConversations||[]).filter(thread=>thread.objectId===object.id);
  const initialJob=(sentence.jobs||[]).find(item=>item.id===sentence.initialNativeJobId&&(item.output?.objectId||item.objectId)===object.id);
  const [mode,setMode]=React.useState(()=>readDocumentPosition(project,object,'word-mode')==='read'?'read':'edit'),[frameHtml,setFrameHtml]=React.useState(''),[phase,setPhase]=React.useState('正在加载 Word 编辑器…'),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[jobId,setJobId]=React.useState(initialJob?.id||null),[tab,setTab]=React.useState('chat'),[history,setHistory]=React.useState(false),[notice,setNotice]=React.useState(''),[sidebarOpen,setSidebarOpen]=React.useState(true),[sidebarWidth,setSidebarWidth]=React.useState(()=>Math.round(((globalThis.innerWidth||1844)-68)*readWordSidebarRatio())),[reviewJobId,setReviewJobId]=React.useState(initialJob?.id||null);
  const [reminderCount,setReminderCount]=React.useState(0),[fonts,setFonts]=React.useState(null),[fontsBusy,setFontsBusy]=React.useState(false);
  const requiredFonts=React.useRef([]),loadMoreFonts=React.useRef(null);
  const pendingFont=React.useRef(null),continueDiscussion=React.useRef(false),sidebarBoard=React.useRef(null);
  const [selectionFeedback,setSelectionFeedback]=React.useState(null);
  const [revisionMode,setRevisionMode]=React.useState(initialJob?.conversationKind==='chapter'?'chapter':'sentence');
  const [reviewHandoff,setReviewHandoff]=React.useState(null);
  const [commentPaneRequest,setCommentPaneRequest]=React.useState(null);
  const lastAutomaticCommentRevision=React.useRef(null);
  const requestCommentPane=React.useCallback((revision,force=false)=>{
    if(!force&&lastAutomaticCommentRevision.current===revision)return;
    lastAutomaticCommentRevision.current=revision;
    setCommentPaneRequest({revision});
    const current=live.current;
    if(current.object.revision<revision)void current.sentence.onRefresh?.().catch(error=>setError(error.message));
  },[]);
  const [auditOrigin,setAuditOrigin]=React.useState(null);
  const [batchOwner,setBatchOwner]=React.useState(null);
  const [translationVisited,setTranslationVisited]=React.useState(false);
  const showTranslation=()=>{setTranslationVisited(true);setTab('translation')};
  const selectBatchFinding=React.useCallback(findingId=>setBatchOwner(owner=>owner&&owner.findingId!==findingId?{...owner,findingId}:owner),[]);
  const selectionFlow=React.useRef({read:0,running:false,queued:null,lastKey:null,generation:0,closed:false});
  const selectionView=React.useRef(null);
  selectionView.current={tab,revisionMode};
  const discussionOperation=React.useRef(null),[dialogBusy,setDialogBusy]=React.useState(false);
  const [dialogError,setDialogError]=React.useState('');
  const [filePicker,setFilePicker]=React.useState(false),[fileBusy,setFileBusy]=React.useState(false),[fileError,setFileError]=React.useState('');
  const [connectionError,setConnectionError]=React.useState(''),[bootAttempt,setBootAttempt]=React.useState(0),[bootFailed,setBootFailed]=React.useState(false);
  const reconnectControl=React.useRef(null),pendingDocument=React.useRef(null),bootController=React.useRef(null),bootFailure=React.useRef(null);
  const fileActions=React.useRef(null),fileOperation=React.useRef(false);
  const pendingWasm=React.useRef(null),bootstrapUrl=React.useRef(''),metrics=React.useRef({started:performance.now(),wasmBytes:0,instanceId:crypto.randomUUID()}),dialogActions=React.useRef(null);
  const frame=React.useRef(null),live=React.useRef({}),bridge=React.useRef(null),dirty=React.useRef(false),loadedRevision=React.useRef(object.revision),managedId=React.useRef(null),saveOperation=React.useRef(null),exportWaiter=React.useRef(null),drag=React.useRef(null),opening=React.useRef(false);
  const sidebarElement=React.useRef(null),resizeFrame=React.useRef(null);
  const liveOperation=React.useRef(false),liveRequest=React.useRef(null);
  const revisionOperation=React.useRef(null),reviewEditing=React.useRef(false),[revisionEpoch,setRevisionEpoch]=React.useState(0);
  const cancelResizeFrame=()=>{if(resizeFrame.current!==null)cancelAnimationFrame(resizeFrame.current);resizeFrame.current=null};
  React.useEffect(()=>()=>cancelResizeFrame(),[]);
  live.current={object,project,sentence,onSaved,onDirty,onSelectObject,onBrowseWorkspace};
  React.useEffect(()=>{const element=sidebarBoard.current;if(!element)return;const observer=new ResizeObserver(()=>{if(!drag.current)setSidebarWidth(Math.max(280,Math.min(element.clientWidth*.55,element.clientWidth*readWordSidebarRatio())))});observer.observe(element);return()=>observer.disconnect()},[]);
  const persistWidth=width=>{if(sidebarBoard.current)rememberWordSidebarRatio(width/sidebarBoard.current.clientWidth)};
  const resizeWidth=x=>Math.max(280,Math.min(drag.current.limit,drag.current.width+drag.current.x-x));
  const previewWidth=width=>{if(sidebarElement.current)sidebarElement.current.style.width=`${width}px`};
  const finishResize=(event,cancelled=false)=>{
    if(!drag.current)return;
    cancelResizeFrame();const width=cancelled?drag.current.width:resizeWidth(event.clientX);
    previewWidth(width);drag.current=null;
    if(sidebarBoard.current)delete sidebarBoard.current.dataset.resizing;
    if(!cancelled){setSidebarWidth(width);persistWidth(width)}
    if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const restore=async commit=>{await save();locked(true);try{const next=await api.mutate('restoreDocumentHistory',{projectId:project.id,objectId:object.id,commit,expectedRevision:loadedRevision.current});onSaved(next);setNotice('已恢复为新的历史版本，后续历史保留。')}finally{locked(false)}};
  const locate=async text=>{try{const engine=bridge.current;if(!engine)throw Error('请切换至 Word 编辑模式查找。');await locateRelatedPassage(engine,text,async()=>{if(bridge.current!==engine||loadedRevision.current!==object.revision)throw Error('文稿已切换或更新，请重新定位。');await ensureManaged()});setNotice('已在左侧 Word 中选中相关原文。')}catch(e){setError(e.message)}};
  const markDirty=value=>{dirty.current=value;live.current.onDirty(value)};
  const report=(stage,info={})=>{const {project,object}=live.current;void api.mutate('wordEditorStatus',{projectId:project.id,objectId:object.id,revision:loadedRevision.current,stage,instanceId:metrics.current.instanceId,engineDirty:info.dirty,bootMs:performance.now()-metrics.current.started,wasmBytes:frame.current?.contentWindow?.wordcraftMemoryBytes?.()||metrics.current.wasmBytes,heapBytes:performance.memory?.usedJSHeapSize,...info.perf}).catch(()=>{})};
  const locked=value=>{const active=value||liveOperation.current||Boolean(revisionOperation.current);if(frame.current)frame.current.inert=active;setBusy(active)};
  const ensureManaged=async supplied=>{const info=supplied||await bridge.current.uiInspect({});if(managedId.current===null||info.document!==managedId.current||info.documents?.length!==1)throw Error('编辑器已打开其他文档。请将其另存后，重新打开当前工作区 Word，避免保存到错误稿件。');return info};
  const persistExport=async data=>{
    if(!/\.docx$/i.test(data.name||''))throw Error('工作台保存接收 DOCX。PDF 等导出请使用原应用。');
    await ensureManaged();const bytes=data.bytes instanceof ArrayBuffer?data.bytes:data.bytes?.buffer;
    if(!bytes||bytes.byteLength>32*1024*1024)throw Error('Word 保存内容为空或超过32 MiB。');
    const {project,object}=live.current,next=await api.saveWord(project.id,object.id,loadedRevision.current,bytes),saved=next.projects.find(p=>p.id===project.id).objects.find(o=>o.id===object.id);
    const update=next.actionResult?.wordUpdate;
    if(!update?.reopen)loadedRevision.current=update?.revision??saved.revision;
    markDirty(false);
    live.current.onSaved(next);
    if(update?.reopen){
      const engine=bridge.current;
      try{
        const position=await wordPosition(engine);
        await reopenSavedWord(engine,saved,position);
        requestCommentPane(update.revision);
      }catch(error){setError('修改已保存，正在重新同步 Word。'+error.message)}
    }
    void rememberViewport();
    setNotice('已保存到同一 Word 工作副本 · 原件保留');
    return saved;
  };
  const save=(suppliedInfo)=>{
    if(saveOperation.current)return saveOperation.current;
    const operation=(async()=>{
      if(!bridge.current){if(dirty.current)throw Error('Word 尚未就绪，当前内容未保存。');return}
      const info=await ensureManaged(suppliedInfo);if(info.dirty)markDirty(true);if(!dirty.current)return info;
      locked(true);frame.current?.contentWindow?.document.activeElement?.blur();
      try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{exportWaiter.current=null;reject(Error('Word 导出超时，编辑内容仍保留。'))},30000);exportWaiter.current={resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}};void bridge.current.execute('file.save',{}).catch(error=>{const waiter=exportWaiter.current;exportWaiter.current=null;waiter?.reject(error)})});return{...info,dirty:false}}finally{locked(false)}
    })();saveOperation.current=operation;operation.finally(()=>{if(saveOperation.current===operation){saveOperation.current=null;setRevisionEpoch(value=>value+1)}}).catch(()=>{});return operation;
  };
  React.useEffect(()=>setJobId(initialJob?.id||null),[initialJob?.id]);
  const saveRef=React.useRef(save);saveRef.current=save;
  const rememberViewport=async({includeCaret=false}={})=>{
    const engine=bridge.current;
    const owner=live.current;
    const revision=loadedRevision.current;
    if(!engine||opening.current||managedId.current===null)return;
    try {
      const [info,selection]=await Promise.all([
        engine.uiInspect({}),
        includeCaret?engine.execute('document.selection',{}).catch(()=>null):null,
      ]);
      const top=info.pages?.[0]?.[1];
      if(engine!==bridge.current||info.document!==managedId.current||loadedRevision.current!==revision||info.ui?.backstage||!Number.isFinite(top))return;
      const document={...owner.object,revision};
      const previous=readDocumentPosition(owner.project,document,'word-editor');
      const focus=selection?.focus;
      const caret=focus?.story==='body'&&Array.isArray(focus.path)&&Number.isInteger(focus.off)
        ? {story:focus.story,path:focus.path,off:focus.off}
        : previous?.caret;
      rememberDocumentPosition(owner.project,document,'word-editor',{top,zoom:wordZoom(info),caret});
    } catch { /* Position capture is independent of saving the manuscript. */ }
  };
  React.useEffect(()=>registerSave(async()=>{
    await revisionOperation.current?.done;
    const result=await saveRef.current();
    await rememberViewport({includeCaret:true});
    return result;
  }),[registerSave]);
  const openFiles=async()=>{if(!bridge.current||busy||fileOperation.current)return;try{await showWordDocument(bridge.current);setFileError('');setFilePicker(true)}catch(e){setError(e.message)}};
  const selectFile=async item=>{
    if(fileOperation.current)return;fileOperation.current=true;setFileBusy(true);setFileError('');
    try{
      if(!live.current.project.objects?.some(candidate=>candidate.id===item.id))throw Error('请选择当前项目中的文稿。');
      await saveRef.current();
      if(item.id!==live.current.object.id){if(!live.current.onSelectObject)throw Error('请通过工作区文件列表打开此文稿。');const result=await live.current.onSelectObject(item);if(result===null)throw Error('文稿未切换，请查看工作台提示。')}
      else await showWordDocument(bridge.current);
      setFilePicker(false);
    }catch(e){setFileError(e.message)}finally{fileOperation.current=false;setFileBusy(false)}
  };
  fileActions.current={open:openFiles};
  const openOriginal=async()=>{
    if(fileOperation.current)return;fileOperation.current=true;setFileBusy(true);setError('');
    try{
      await saveRef.current();const {project,object}=live.current;
      const next=await api.mutate('importWorkspaceFile',{projectId:project.id,path:object.metadata.wordOriginalFile,openOriginal:true});
      const selected=next.projects.find(item=>item.id===project.id)?.objects.find(item=>item.id===next.actionResult.objectId);
      if(!selected||!live.current.onSelectObject)throw Error('请从工作区文件中选择原稿。');
      if(await live.current.onSelectObject(selected)===null)throw Error('原稿未切换，当前文稿仍保留。');
    }catch(e){setError(e.message)}finally{fileOperation.current=false;setFileBusy(false)}
  };
  const close=async()=>{setSidebarOpen(false);setError('')};
  const openConversation=({preserveReview=false,...options}={})=>{
    if(discussionOperation.current)return discussionOperation.current;
    const flow=selectionFlow.current;
    const operation=(async()=>{
      setDialogBusy(true);setSidebarOpen(true);setDialogError('');
      try{
        await save();if(flow.closed)return;
        const id=await live.current.sentence.onOpenConversation(options);if(flow.closed)return;
        setJobId(id);
        if(!flow.running){flow.lastKey=null;setSelectionFeedback(null);if(!preserveReview){setTab('chat');setReviewJobId(null)}}
        setHistory(false);await live.current.sentence.onNativeOpen?.(id);
      }catch(e){if(!flow.closed)setDialogError(e.message)}finally{if(!flow.closed)setDialogBusy(false)}
    })();
    discussionOperation.current=operation;
    void operation.finally(()=>{if(discussionOperation.current===operation)discussionOperation.current=null});
    return operation;
  };
  const capture=async(explicit=false)=>{
    if(!bridge.current||busy||liveOperation.current||opening.current||saveOperation.current||fileOperation.current)return;
    const flow=selectionFlow.current,read=++flow.read,generation=flow.generation;
    const active=()=>!flow.closed&&generation===flow.generation;
    const keyOf=value=>JSON.stringify([live.current.object.id,loadedRevision.current,revisionMode,value]);
    try{
      const [info,selection]=await Promise.all([bridge.current.uiInspect({}),bridge.current.execute('document.selection',{})]);if(!active()||read!==flow.read)return;
      if(isWordOpenPage(info)){await fileActions.current?.open();return}
      if(selectionView.current.tab!=='chat'||revisionMode!==selectionView.current.revisionMode||revisionMode==='direct'||(revisionMode==='chapter'&&!explicit))return;
      if(info.ui?.backstage||filePicker||!live.current.sentence.onNativePrepare)return;
      await ensureManaged(info);
      if(!active()||read!==flow.read||selectionView.current.tab!=='chat')return;
      if(!selection.text?.trim()||selection.text.length>(revisionMode==='chapter'?18000:8000)){
        if(explicit)setSelectionFeedback({state:'error',error:'请在 Word 中选中一节正文后再使用选区。'});
        return;
      }
      if(JSON.stringify(selection.anchor)===JSON.stringify(selection.focus))return;
      const wordSelection={anchor:selection.anchor,focus:selection.focus,text:selection.text,coordinate:'wordcraft'};
      const key=keyOf(wordSelection);if(key===flow.lastKey)return;
      flow.lastKey=key;flow.queued=wordSelection;
      setSelectionFeedback({text:selection.text,state:'pending'});setSidebarOpen(true);setTab('chat');setHistory(false);setError('');
      if(flow.running)return;
      flow.running=true;
      try{
        // Serialize server activation. Keep at most the newest waiting selection;
        // a slow earlier response must never replace the latest sidebar target.
        while(flow.queued&&active()){
          const currentSelection=flow.queued;flow.queued=null;
          try{
            await discussionOperation.current;if(!active())return;
            await save(currentSelection===wordSelection?info:undefined);if(!active())return;
            const id=await live.current.sentence.onNativePrepare({wordSelection:currentSelection,wordSaved:true,...(revisionMode==='chapter'?{revisionMode}:{})});if(!active())return;
            if(flow.queued)continue;
            await live.current.sentence.onNativeOpen?.(id);if(!active())return;
            if(flow.queued)continue;
            flow.lastKey=keyOf(currentSelection);setError('');setBatchOwner(null);setJobId(id);setReviewJobId(id);
            setSelectionFeedback({text:currentSelection.text,state:'ready',jobId:id});
          }catch(e){if(!active())return;if(flow.queued)continue;flow.lastKey=null;setSelectionFeedback({text:currentSelection.text,state:'error',error:e.message})}
        }
      }finally{flow.running=false}
    }catch(e){if(active())setError(e.message)}
  };
  const captureRef=React.useRef(capture);captureRef.current=capture;
  const openDocument=async(cancelled,zoom=95,position=null,resuming=false,savedObject,savedDocument)=>{
    const {project}=live.current,object=savedObject||live.current.object;
    opening.current=true;
    if(!savedObject)setPhase('正在打开 Word 正文…');
    try{
      const prefetched=savedDocument||pendingDocument.current;pendingDocument.current=null;
      const {bytes,revision}=prefetched?.objectId===object.id&&prefetched.revision>=object.revision
        ?prefetched:await readWordDocument(api,project.id,object.id,object.revision,bootController.current?.signal);
      if(cancelled())return;
      const previous=(await bridge.current.uiInspect({})).document;
      if(cancelled())return;
      frame.current.contentWindow.postMessage({type:'wordcraft:open',name:object.title.endsWith('.docx')?object.title:object.title+'.docx',bytes},location.origin,[bytes]);
      // Initial open is asynchronous; inspect only while opening (bounded).
      const deadline=performance.now()+30000;
      for(let n=0;performance.now()<deadline;n++){if(cancelled())return;await new Promise(resolve=>setTimeout(resolve,n<10?50:150));if(cancelled())return;const info=await bridge.current.uiInspect({});if(cancelled())return;if(info.documents?.length===1&&info.document!==previous){managedId.current=info.document;loadedRevision.current=revision;markDirty(false);await setWordZoom(bridge.current,zoom);await showWordDocument(bridge.current);if(position)await restoreWordPosition(bridge.current,position,position.selection,{waitForScroll:resuming}).catch(error=>{if(!resuming)throw error});if(cancelled())return;setPhase('');report('ready',info);if(continueDiscussion.current){continueDiscussion.current=false;void dialogActions.current?.openConversation({preserveReview:true})}return}}
      throw Error('Word 打开超时，可切换轻量阅读或重新打开。');
    }finally{opening.current=false}
  };
  const reopenSavedWord=async(engine,saved,position)=>{
    const signal=bootController.current?.signal;
    const cancelled=()=>signal?.aborted||bridge.current!==engine||live.current.object.id!==saved.id;
    if(cancelled())return;
    const document=await readWordDocument(api,live.current.project.id,saved.id,saved.revision,signal);
    if(cancelled())return;
    if(document.revision<saved.revision)throw Error('暂未读到最新 Word 版本，当前正文保留。');
    await engine.execute('file.close',{force:true});
    if(cancelled())return;
    await openDocument(cancelled,wordZoom(position?.view),position,true,saved,document);
  };
  React.useEffect(()=>{
    if(mode!=='edit')return;let closed=false,ready=false,detach=()=>{},captureTimer,positionTimer,moduleUrl,bootUrl;const controller=new AbortController();bootController.current=controller;
    const bootTimer=setTimeout(()=>{if(!closed&&!ready){controller.abort();setBootFailed(true);setPhase('');setError('Word 启动超时，文稿原件与已保存内容保留。可点击“重新打开编辑器”。')}},45000);
    bootFailure.current=message=>{if(closed)return;if(!ready){clearTimeout(bootTimer);controller.abort();setBootFailed(true)}setPhase('');setError(message)};
    const flow={read:0,running:false,queued:null,lastKey:null,generation:0,closed:false};selectionFlow.current=flow;discussionOperation.current=null;setDialogBusy(false);setSelectionFeedback(null);
    setPhase('正在加载 Word 编辑器…');setFrameHtml('');setFonts(null);setError('');setConnectionError('');setBootFailed(false);requiredFonts.current=[];metrics.current={started:performance.now(),wasmBytes:0,instanceId:crypto.randomUUID()};
    void prepareWordBoot(api,project.id,object.id,object.revision,controller.signal).then(({assets:{script,module,font},fonts,document:input})=>{if(closed)return;requiredFonts.current=fonts;pendingDocument.current=input;moduleUrl=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#eee}canvas{position:absolute;inset:0;width:100%;height:100%}#wordcraft_loading{position:absolute;inset:0;display:grid;place-items:center;color:#333;font:14px system-ui}</style><canvas id="wordcraft_canvas" data-host="page"></canvas><div id="wordcraft_loading">正在启动 Word 编辑器…</div></html>';pendingWasm.current=module;pendingFont.current=font;const bootstrap=`(${wordcraftFrame.toString()})({...${JSON.stringify({hostOrigin:location.origin,moduleUrl})},installFont:${installChineseFont.toString()}});`;bootUrl=URL.createObjectURL(new Blob([bootstrap],{type:'text/javascript'}));bootstrapUrl.current=bootUrl;setFrameHtml(html)}).catch(e=>{if(!closed&&!controller.signal.aborted){clearTimeout(bootTimer);controller.abort();setBootFailed(true);setPhase('');setError(e.message)}});
    const cancelled=()=>closed||controller.signal.aborted;
    const message=event=>{
      if(event.source!==frame.current?.contentWindow)return;if(event.origin!==location.origin){bootFailure.current?.('Word 内嵌页面来源与工作台不一致：'+event.origin);return}const data=event.data||{};
      if(data.type==='rw-wordcraft-memory'){metrics.current.wasmBytes=data.wasmBytes||0;}
      else if(data.type==='rw-wordcraft-frame'){setPhase('正在启动 Word 图形引擎…');const module=pendingWasm.current,font=pendingFont.current;pendingWasm.current=null;pendingFont.current=null;if(module&&font)frame.current.contentWindow.postMessage({type:'rw-wordcraft-start',module,font},location.origin,[font]);}
      else if(data.type==='rw-wordcraft-font-loading'){setPhase('正在加载中文字体…')}
      else if(data.type==='wordcraft:ready'){
        bridge.current=frame.current.contentWindow.wordcraft;
        if(!bridge.current){bootFailure.current?.('Word 编辑接口未加载。');return}
        const doc=frame.current.contentWindow.document;
        const pointer=()=>{clearTimeout(captureTimer);captureTimer=setTimeout(()=>void captureRef.current(),32)};
        const keys=event=>{if(((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='o')||(event.altKey&&!event.ctrlKey&&event.key.toLowerCase()==='f')){event.preventDefault();event.stopImmediatePropagation();void fileActions.current?.open();return}if(dialogActions.current?.keys(event))return;if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();event.stopImmediatePropagation();void saveRef.current().catch(e=>setError(e.message))}else if(event.key==='Escape'){void close().catch(e=>setError(e.message))}};
        const keyup=event=>{if(event.shiftKey||['Enter','F10'].includes(event.key))pointer()};doc.addEventListener('pointerup',pointer);doc.addEventListener('keyup',keyup);doc.addEventListener('keydown',keys,true);
        // Coalesce wheel, scrollbar drag, keyboard navigation and zoom updates.
        const checkpoint=()=>{
          if(!ready||positionTimer)return;
          positionTimer=setTimeout(()=>{positionTimer=null;if(!closed)void rememberViewport({includeCaret:true})},100);
        };
        const events=['wheel','pointerup','keyup'];
        for(const type of events)doc.addEventListener(type,checkpoint,{capture:true,passive:true});
        const onHide=()=>{if(ready&&document.visibilityState==='hidden')void rememberViewport()};
        document.addEventListener('visibilitychange',onHide);
        detach=()=>{
          document.removeEventListener('visibilitychange',onHide);
          for(const type of events)doc.removeEventListener(type,checkpoint,true);
          doc.removeEventListener('pointerup',pointer);doc.removeEventListener('keyup',keyup);doc.removeEventListener('keydown',keys,true);
          clearTimeout(positionTimer);
        };
        const loadFonts=async(all=false,families=requiredFonts.current)=>{
          setFontsBusy(true);
          try{
            const result=await api.mutate('systemFonts',{});if(closed)return;
            const selected=all?result.actionResult:documentSystemFonts(result.actionResult,families);
            const installed=await installSystemFonts(bridge.current,selected,api.systemFontUrl,controller.signal,label=>all?setNotice('正在加载系统字体：'+label):!ready&&families===requiredFonts.current?setPhase('正在加载文档字体：'+label):undefined);
            if(closed)return;
            setFonts(previous=>({loaded:[...new Set([...(previous?.loaded||[]),...installed.loaded])],failed:installed.failed}));
            if(installed.failed.length)setError('以下系统字体未加载：'+installed.failed.join('、'));
            if(all)setNotice(installed.failed.length?'部分字体加载失败，可重试。':'常用系统字体已加载，可在 Word 字体列表中选择。');
            if(families!==requiredFonts.current){const list=await bridge.current.execute('font.list',{all:true}),available=new Set((list.families||[]).map(name=>name.toLowerCase()));const missing=families.filter(name=>!available.has(name.toLowerCase()));if(missing.length)throw Error('所需字体尚未加载：'+missing.join('、'))}
          }catch(e){if(!closed&&!controller.signal.aborted)setError('系统字体加载未完成：'+e.message);if(families!==requiredFonts.current)throw e}finally{if(!closed)setFontsBusy(false)}
        };
        loadMoreFonts.current=loadFonts;
        void (async()=>{await loadFonts();if(!cancelled()){await setWordRibbon(bridge.current,readWordRibbon()).catch(()=>{});await bridge.current.execute('ui.animations',{value:'off'}).catch(()=>{})}})().then(()=>{
          if(cancelled())return;
          const owner=live.current;
          let position=readDocumentPosition(owner.project,owner.object,'word-editor');
          if(!position&&owner.object.metadata?.wordCommentViewRevision===owner.object.revision){
            position=[1,2].map(offset=>readDocumentPosition(owner.project,{...owner.object,revision:owner.object.revision-offset},'word-editor')).find(Boolean);
          }
          const zoom=wordZoom(typeof position?.zoom==='string'?{view:{fit:position.zoom}}:{view:{zoom:position?.zoom/100}});
          const savedView=Number.isFinite(position?.top)?{view:{pages:[[0,position.top]]}}:null;
          if(savedView&&position.caret)savedView.selection={anchor:position.caret,focus:position.caret};
          return openDocument(cancelled,zoom,savedView,true);
        }).then(()=>{if(!cancelled()){
          ready=true;clearTimeout(bootTimer);
          if(live.current.object.metadata?.wordCommentViewRevision===loadedRevision.current)requestCommentPane(loadedRevision.current);
          if(!live.current.sentence.jobs?.some(item=>item.id===live.current.sentence.initialNativeJobId&&(item.output?.objectId||item.objectId)===live.current.object.id)&&live.current.sentence.nativeRender)void dialogActions.current?.openConversation();
        }}).catch(e=>{if(!cancelled()){clearTimeout(bootTimer);controller.abort();setBootFailed(true);setPhase('');setError(e.message)}});
      }else if(data.type==='wordcraft:dirty'&&data.dirty&&!opening.current&&!revisionOperation.current?.mirroring)markDirty(true);
      else if(data.type==='wordcraft:failed'){report('failed',{perf:{errorStack:data.stack||data.error}});bootFailure.current?.(data.error||'当前 DSH 图形环境无法启动 Word 编辑器，可使用轻量阅读。')}
      else if(data.type==='wordcraft:save'){
        const waiter=exportWaiter.current;exportWaiter.current=null;
        if(waiter?.acknowledgeOnly){markDirty(false);waiter.resolve();return}
        if(saveOperation.current&&!waiter){setError('上一次保存仍在进行，请稍后重试。');return}
        locked(true);const operation=persistExport(data);if(!waiter)saveOperation.current=operation;void operation.then(result=>waiter?.resolve(result)).catch(e=>{markDirty(true);setError(e.message);waiter?.reject(e)}).finally(()=>{if(saveOperation.current===operation){saveOperation.current=null;setRevisionEpoch(value=>value+1)}locked(false)});
      }
    };
    window.addEventListener('message',message);
    return()=>{closed=true;clearTimeout(bootTimer);loadMoreFonts.current=null;flow.closed=true;flow.generation++;flow.queued=null;report('closed');bootstrapUrl.current='';controller.abort();if(moduleUrl)URL.revokeObjectURL(moduleUrl);if(bootUrl)URL.revokeObjectURL(bootUrl);pendingWasm.current=null;pendingFont.current=null;pendingDocument.current=null;clearTimeout(captureTimer);detach();window.removeEventListener('message',message);exportWaiter.current?.reject(Error('Word 编辑器已关闭。'));exportWaiter.current=null;bridge.current=null;managedId.current=null;if(frame.current)frame.current.src='about:blank';live.current.onDirty(false)};
  },[mode,object.id,bootAttempt]);
  liveRequest.current={managed:ensureManaged,revision:()=>loadedRevision.current,dirty:()=>dirty.current,save:()=>saveRef.current(),loadFonts:families=>loadMoreFonts.current?.(false,families)};
  React.useEffect(()=>{
    if(mode!=='edit'||phase||!bridge.current||!api.wordControl)return;
    const currentBridge=bridge.current;let connected=true;
    const active=()=>{if(!connected||bridge.current!==currentBridge||live.current.object.id!==object.id||live.current.project.id!==project.id)throw Error('Word 已关闭或切换文稿，请重新读取。')};
    const owner={projectId:project.id,objectId:object.id,instanceId:metrics.current.instanceId};
    const editor=new WordLiveEditor({bridge:currentBridge,active,managed:async()=>{await revisionOperation.current?.done;active();return liveRequest.current.managed()},revision:()=>liveRequest.current.revision(),dirty:()=>liveRequest.current.dirty(),save:()=>liveRequest.current.save(),loadFonts:families=>liveRequest.current.loadFonts(families),applyText:id=>api.wordControl('applyText',{...owner,id})});
    const disconnect=connectWordLive({api,owner,editor,lock:value=>{if(!connected)return;liveOperation.current=value;locked(value);if(!value)setRevisionEpoch(epoch=>epoch+1)},onError:setError,onConnectionError:setConnectionError,onRecovered:()=>setConnectionError(''),onSaved:result=>setNotice(result.action==='replace_text'?`已保存 ${result.replaced} 处正文修改，可在文档 Git 历史中恢复。`:'DSH 已直接修改 Word 并保存，可在 Word 中撤销或从 Git 历史恢复。')});
    reconnectControl.current=disconnect.retry;
    return()=>{connected=false;reconnectControl.current=null;liveOperation.current=false;locked(false);disconnect()};
  },[mode,Boolean(phase),object.id,project.id]);
  React.useEffect(()=>{
    if(mode!=='edit'||phase||!bridge.current||opening.current||revisionOperation.current
      ||saveOperation.current||liveOperation.current||loadedRevision.current>=object.revision)return;
    const engine=bridge.current,signal=bootController.current?.signal;
    const active=()=>!signal?.aborted&&bridge.current===engine;
    let finish;
    const operation={objectId:object.id,done:new Promise(resolve=>finish=resolve)};
    revisionOperation.current=operation;
    locked(true);
    void(async()=>{
      // A save can arrive while the editor is opening an earlier DOCX.
      // Read the current target again after each open.
      while(active()&&loadedRevision.current<live.current.object.revision){
        const saved=live.current.object;
        const update=saved.metadata?.wordReviewUpdate;
        const showComments=saved.metadata?.wordCommentViewRevision===saved.revision;
        const onlyComments=update?.revision===saved.revision&&update.fromRevision===loadedRevision.current;
        const previous=await ensureManaged();
        if(!active())return;
        if(dirty.current||previous.dirty){
          if(onlyComments){await save(previous);continue}
          throw Error('Word 已在其他位置更新，当前输入保留，请先另存副本。');
        }
        const position=await wordPosition(engine);
        if(!onlyComments){
          const prepared=await api.mutate('prepareWordEdit',{projectId:project.id,objectId:object.id},{signal});
          if(!active())return;
          requiredFonts.current=prepared.actionResult.fontFamilies||[];await loadMoreFonts.current?.();
        }
        if(!active())return;
        if(saved.revision<live.current.object.revision)continue;
        await reopenSavedWord(engine,saved,position);
        if(active()&&showComments)requestCommentPane(saved.revision);
      }
      if(active())setError(message=>message.startsWith('修改已保存，正在重新同步 Word。')?'':message);
    })().catch(e=>{if(active())setError(e.message)}).finally(()=>{
      if(revisionOperation.current===operation)revisionOperation.current=null;
      finish();
      if(active())locked(false);
    });
  },[object.revision,mode,phase,revisionEpoch]);
  React.useEffect(()=>{
    const engine=bridge.current;
    if(!commentPaneRequest||mode!=='edit'||!engine||phase||busy||loadedRevision.current!==object.revision||object.revision<commentPaneRequest.revision)return;
    let cancelled=false;
    void ensureManaged().then(()=>{
      if(!cancelled&&bridge.current===engine)return showWordComments(engine);
    }).catch(error=>{if(!cancelled)setError(error.message)}).finally(()=>{
      if(!cancelled)setCommentPaneRequest(null);
    });
    return()=>{cancelled=true};
  },[commentPaneRequest,mode,phase,busy,object.revision]);
  React.useEffect(()=>{
    if(!jobId||!sidebarOpen||api.watchState)return;
    let pending=false,closed=false;
    const refresh=async()=>{if(closed||pending||document.visibilityState==='hidden')return;pending=true;try{await live.current.sentence.onRefresh?.()}catch{/* Keep the current discussion available while reconnecting. */}finally{pending=false}};
    const timer=setInterval(()=>void refresh(),1200);
    const visible=()=>{if(document.visibilityState!=='hidden')void refresh()};document.addEventListener('visibilitychange',visible);
    return()=>{closed=true;clearInterval(timer);document.removeEventListener('visibilitychange',visible)};
  },[jobId,sidebarOpen]);
  const jobs=(sentence.jobs||[]).filter(item=>(item.output?.objectId||item.objectId)===object.id),relevant=jobs.filter(job=>job.type==='writing.sentence'&&!job.conversationOnly),job=jobs.find(job=>job.id===jobId),reviewJob=reviewJobId?jobs.find(item=>item.id===reviewJobId):job,undoable=relevant.find(job=>job.output?.review==='adopted'&&job.output.appliedRevision===object.revision);
  const completedHandoff=reviewHandoff&&jobs.find(item=>item.id===reviewHandoff.jobId&&item.output?.proposal);
  React.useEffect(()=>{
    if(!completedHandoff||tab!=='chat'||jobId!==completedHandoff.id)return;
    setBatchOwner(null);setReviewJobId(completedHandoff.id);setTab('review');setReviewHandoff(null);
  },[completedHandoff?.id,tab,jobId]);
  const scopeMismatch=Boolean(job&&!job.conversationOnly&&!['adopted','undone'].includes(job.output?.review)&&(revisionMode==='direct'||(job.conversationKind==='chapter')!==(revisionMode==='chapter')));
  const selectionPending=selectionFeedback?.state==='pending',selectionBlocked=scopeMismatch||selectionPending||selectionFeedback?.state==='error'||dialogBusy||fileBusy,interactionBusy=busy||selectionPending||dialogBusy||fileBusy;
  const scopeVisible=mode==='edit'&&sentence.onNativePrepare&&tab==='chat';
  const scopeText=selectionFeedback?.text||(!scopeMismatch&&!job?.conversationOnly?job?.original:'');
  const act=async(action,id,proposalUpdatedAt)=>{
    if(revisionOperation.current)return;
    if(!proposalUpdatedAt&&action==='applySentence'&&reviewEditing.current){setError('请先保存或取消正在编辑的本句建议。');return}
    let finish;const operation={objectId:object.id,quiet:Boolean(proposalUpdatedAt||reviewJob?.reviewFinding),done:new Promise(resolve=>finish=resolve)};revisionOperation.current=operation;
    try{
      setError('');const savedView=await save();locked(true);const activeBridge=bridge.current;
      const positionRead=activeBridge?(savedView?.document!==undefined?activeBridge.execute('document.selection',{}).then(selection=>({view:savedView,selection})):wordPosition(activeBridge)).catch(()=>savedView?{view:savedView}:null):null;
      const context=activeBridge&&operation.quiet&&action==='applySentence'?readReviewContext(activeBridge).catch(()=>null):null;
      const [next,position]=await Promise.all([live.current.sentence.onAction(action,id,{wordSaved:true,proposalUpdatedAt,liveRevision:true}),positionRead]);
      const update=next?.actionResult?.wordUpdate;
      let mirrored=false;
      if(update&&activeBridge&&bridge.current===activeBridge&&update.objectId===live.current.object.id&&update.fromRevision===loadedRevision.current){
        const updatedObject=next.projects?.find(project=>project.id===live.current.project.id)?.objects.find(object=>object.id===update.objectId)||live.current.object;
        const acknowledge=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{exportWaiter.current=null;reject(Error('编辑器同步超时。'))},30000);exportWaiter.current={acknowledgeOnly:true,resolve:()=>{clearTimeout(timer);resolve()},reject:error=>{clearTimeout(timer);reject(error)}};void activeBridge.execute('file.save',{}).catch(error=>{const waiter=exportWaiter.current;exportWaiter.current=null;waiter?.reject(error)})});
        if(update.liveRevision||!update.reopen){
          operation.mirroring=true;
          try{
            if(update.liveRevision)await mirrorReviewRevision(activeBridge,update.liveRevision,position,acknowledge,await context);
            else await mirrorWordRevision(activeBridge,update,position,acknowledge);
            loadedRevision.current=update.revision;markDirty(false);mirrored=true;
          }catch{markDirty(false)}finally{operation.mirroring=false;}
        }
        if(!mirrored)await reopenSavedWord(activeBridge,updatedObject,position);
        void rememberViewport({includeCaret:true});
      }
      if(!proposalUpdatedAt){setBatchOwner(null);setReviewJobId(id);setSidebarOpen(true);setTab('review');}
      if(!mirrored&&['resolved','restored'].includes(update?.reviewComment))requestCommentPane(update.revision);
      setNotice(action==='applySentence'?(update?.reviewComment==='resolved'?'修改已保存，对应 Word 批注已解决。':'修改已保存。'):'已撤回修改，正文保留在当前段落。');
      if(['missing','ambiguous'].includes(update?.reviewComment))setError('修改已保存，未能唯一定位对应的 Word 批注，请核对批注。');
      selectionFlow.current.lastKey=null;setSelectionFeedback(null);
      return next;
    }catch(e){if(proposalUpdatedAt)throw e;setError(e.message)}finally{if(revisionOperation.current===operation)revisionOperation.current=null;finish();locked(false);setRevisionEpoch(value=>value+1)}
  };
  const startAudit=async(instruction,operationKey)=>{
    await save();
    const current=live.current;
    return (await api.mutate('startManuscriptReview',{
      projectId:current.project.id,objectId:current.object.id,expectedRevision:loadedRevision.current,instruction,operationKey,
    })).actionResult;
  };
  const startReviewBatch=async owner=>{
    await save();
    const {object}=live.current;
    await api.mutate('startReviewBatch',{...owner,expectedRevision:mode==='edit'?loadedRevision.current:object.revision,operationKey:crypto.randomUUID()});
  };
  const startTranslation=async data=>{
    await revisionOperation.current?.done;
    await save();
    const current=live.current;
    let wordSelection;
    if(data.scope==='selection'){
      if(!bridge.current)throw Error('请切换到 Word 编辑模式并选中文字。');
      await ensureManaged();
      const {anchor,focus,text}=await bridge.current.execute('document.selection',{});
      if(!text?.trim())throw Error('请先在 Word 正文或表格中选中文字。');
      wordSelection={anchor,focus,text,coordinate:'wordcraft'};
    }
    return (await api.mutate('startWordTranslation',{
      ...data,projectId:current.project.id,objectId:current.object.id,
      expectedRevision:mode==='edit'?loadedRevision.current:current.object.revision,wordSelection,
    })).actionResult;
  };
  const locateTranslation=async (path,revision)=>{
    if(!bridge.current)throw Error('请切换到 Word 编辑模式。');
    const current=await ensureManaged();
    if(current.dirty||dirty.current||revision!==loadedRevision.current)throw Error('正文已变化，无法按旧译稿的位置定位。');
    const point={story:'body',path,off:0};
    await bridge.current.execute('select.range',{anchor:point,focus:point});
    void rememberViewport({includeCaret:true});
  };
  const openReviewBatch=(jobId,findingId)=>{
    setError('');
    setBatchOwner(previous=>({projectId:project.id,objectId:object.id,jobId,findingId:findingId||(previous?.jobId===jobId?previous.findingId:null)}));
    setTab('review');
  };
  const publishAudit=async owner=>{
    if(revisionOperation.current)return;
    let finish;const operation={objectId:object.id,done:new Promise(resolve=>finish=resolve)};revisionOperation.current=operation;
    try{
      await save();locked(true);
      const engine=mode==='edit'?bridge.current:null,position=engine?await wordPosition(engine):null;
      const next=await api.mutate('publishReviewComments',owner);
      const {count,revision}=next.actionResult;
      const saved=next.projects.find(p=>p.id===owner.projectId)?.objects.find(item=>item.id===owner.objectId);
      live.current.onSaved(next);
      if(count){
        if(engine&&saved&&loadedRevision.current!==revision)await reopenSavedWord(engine,saved,position);
        if(engine)requestCommentPane(revision);
        setError('');setNotice(`已写入 ${count} 条 Word 批注。`);
      }
    }finally{if(revisionOperation.current===operation)revisionOperation.current=null;finish();locked(false);setRevisionEpoch(value=>value+1)}
  };
  const locateAudit=async (owner,{signal,follow=false}={})=>{
    if(!bridge.current)throw Error('请切换至 Word 编辑模式定位批注。');
    if(!follow)await save();
    const engine=bridge.current;
    const current=()=>{
      signal?.throwIfAborted();
      if(!engine||bridge.current!==engine||live.current.object.id!==owner.objectId||live.current.project.id!==owner.projectId)throw Error('Word 已关闭或切换文稿。');
    };
    current();
    const info=await ensureManaged();
    current();
    const select=async (anchor,focus)=>{
      current();
      await engine.execute('select.range',{anchor,focus});
      current();
    };
    const locateComment=async()=>{
      current();
      const [review,comments]=await Promise.all([
        api.reviewStatus(owner.projectId,owner.objectId,owner.jobId,signal),
        engine.execute('review.comments',{}),
      ]);
      const finding=review.findings?.find(item=>item.id===owner.findingId);
      if(!finding||!review.commentDate)return false;
      const author='科研工作台 · '+[...finding.path.at(-1)].slice(0,45).join('');
      const firstLine=`[${finding.id}] ${finding.issue}`.split(/\r?\n/,1)[0];
      const matches=comments.filter(comment=>comment.parent===null&&comment.anchor?.story==='body'
        &&comment.author===author&&Date.parse(comment.date)===Date.parse(review.commentDate)
        &&comment.text.split(/\r?\n/,1)[0]===firstLine);
      if(matches.length!==1)return false;
      await ensureManaged();
      await select(matches[0].anchor,matches[0].anchor);
      return true;
    };
    const locateOriginal=async()=>{
      const {actionResult:{wordSelection,revision}}=await api.mutate('locateReviewFinding',owner,{signal});
      current();
      const latest=await ensureManaged();
      if(loadedRevision.current!==revision)throw Error('Word 正在更新，请稍后重新定位。');
      if(follow&&(latest.dirty||dirty.current))return false;
      await select(wordSelection.anchor,wordSelection.focus);
      if((await engine.execute('document.selection',{})).text!==wordSelection.text){
        // Wordcraft counts comment range sentinels in its byte offsets.
        current();
        const result=await engine.execute('edit.find',{text:wordSelection.text,special:false});
        const path=JSON.stringify(wordSelection.anchor.path);
        const match=result.matches?.find(item=>item.start.story==='body'&&JSON.stringify(item.start.path)===path&&JSON.stringify(item.end.path)===path);
        if(!match)throw Error('Word 当前选区与批注原文不同，请核对文稿。');
        await select(match.start,match.end);
        if((await engine.execute('document.selection',{})).text!==wordSelection.text)throw Error('Word 无法选中这条批注对应的原文。');
      }
      return true;
    };
    const locateWithFallback=async()=>{
      try{return await locateOriginal()}
      catch(error){
        if(error.code==='REVIEW_ANCHOR_CHANGED'&&await locateComment())return true;
        throw error;
      }
    };
    const hasUnsavedChanges=follow&&(info.dirty||dirty.current);
    const located=(!hasUnsavedChanges&&await locateWithFallback())||await locateComment();
    if(!located){
      throw Error('当前有未保存的 Word 改动，且找不到对应批注。');
    }
    current();
    void rememberViewport({includeCaret:true});
  };
  const locateAuditRef=React.useRef(locateAudit);locateAuditRef.current=locateAudit;
  const [singleReviewId,singleFindingId]=(reviewJob?.reviewFinding||'').split(':');
  const followTarget=tab==='review'?(batchOwner||{jobId:singleReviewId,findingId:singleFindingId})
    : tab==='chat'&&reviewHandoff?.jobId===jobId?reviewHandoff?.owner:null;
  const followReviewId=followTarget?.jobId,followFindingId=followTarget?.findingId;
  const canFollow=mode==='edit'&&sidebarOpen&&!phase&&!busy&&!filePicker&&!fileBusy;
  React.useEffect(()=>{
    if(!canFollow||!followReviewId||!followFindingId)return;
    const controller=new AbortController();
    const {signal}=controller;
    const timer=setTimeout(()=>{
      const owner={projectId:project.id,objectId:object.id,jobId:followReviewId,findingId:followFindingId};
      void locateAuditRef.current(owner,{signal,follow:true}).catch(error=>{
        if(!signal.aborted)setNotice(error.message);
      });
    },80);
    return()=>{clearTimeout(timer);controller.abort()};
  },[canFollow,project.id,object.id,object.revision,followReviewId,followFindingId]);
  const prepareAuditRevision=async owner=>{
    await save();
    setDialogError('');setSelectionFeedback(null);
    const next=await api.mutate('prepareReviewRevision',owner);
    const {jobId:id,instruction}=next.actionResult;
    live.current.onSaved(next);
    setRevisionMode(owner.scope==='chapter'?'chapter':'sentence');
    setReviewHandoff({jobId:id,instruction,owner});
    setJobId(id);setReviewJobId(id);setTab('chat');
  };
  const openAuditComparison=async id=>{
    await live.current.sentence.onNativeOpen?.(id);
    setBatchOwner(null);setReviewJobId(id);setTab('review');
  };
  const openAudit=()=>{
    if(tab==='review'){
      if(batchOwner)setAuditOrigin({jobId:batchOwner.jobId,findingId:batchOwner.findingId});
      else if(reviewJob?.reviewFinding){
        const [jobId,findingId]=reviewJob.reviewFinding.split(':');
        setAuditOrigin({jobId,findingId});
      }
    }
    setTab('audit');
  };
  const closeComparison=()=>{
    if(!reviewJob?.reviewFinding){setTab('chat');return}
    openAudit();
  };
  const changeMode=async()=>{try{await save();await rememberViewport();await close();setFilePicker(false);const next=mode==='edit'?'read':'edit';rememberDocumentPosition(project,{...object,revision:loadedRevision.current},'word-mode',next);setMode(next);setError('')}catch(e){setError(e.message)}};
  const toggleRibbon=async()=>{try{if(!bridge.current)return;const info=await bridge.current.uiInspect({}),collapsed=!info.ui?.ribbonCollapsed;await setWordRibbon(bridge.current,collapsed);rememberWordRibbon(collapsed)}catch(e){setError(e.message)}};
  React.useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),4000);return()=>clearTimeout(timer)},[notice]);
  const showConversation=()=>{setSidebarOpen(true);setTab('chat');if(!jobId&&!selectionPending)void openConversation()};
  dialogActions.current={openConversation,keys:event=>{if(!event.ctrlKey||!event.altKey||busy||selectionBlocked)return false;const key=(event.code?.startsWith('Key')?event.code.slice(3):event.key).toLowerCase();if(!['c','d','a','z'].includes(key))return false;event.preventDefault();event.stopPropagation();if(key==='c'){if(sidebarOpen)void close();else showConversation()}if(key==='d'&&(batchOwner||reviewJob?.output?.proposal))setTab(tab==='review'?'chat':'review');if(key==='a'&&!(tab==='review'&&batchOwner)&&reviewJob?.status==='succeeded'&&reviewJob.output?.review==='pending'&&reviewJob.output.expectedRevision===object.revision)void act('applySentence',reviewJob.id);if(key==='z'&&undoable)void act('undoSentence',undoable.id);return true}};
  React.useEffect(()=>{const keys=event=>dialogActions.current?.keys(event);window.addEventListener('keydown',keys,true);return()=>window.removeEventListener('keydown',keys,true)},[]);
  const bootstrapFrame=()=>{
    if(!frameHtml||!bootstrapUrl.current||!frame.current)return;
    const currentFrame=frame.current,doc=currentFrame.contentDocument,script=doc.createElement('script'),url=bootstrapUrl.current;
    script.src=url;
    script.onload=()=>{
      if(frame.current!==currentFrame||bootstrapUrl.current!==url)return;
      const info=doc.documentElement.dataset;
      if(info.wordcraftError)bootFailure.current?.(info.wordcraftError);
      else if(!info.wordcraftBoot)bootFailure.current?.('Word 启动脚本未执行。');
      else setPhase(p=>p==='正在启动 Word 图形引擎…'?'Word 脚本已启动，等待引擎…':p);
    };
    script.onerror=()=>{if(bootstrapUrl.current===url)bootFailure.current?.('Word 启动脚本无法加载。')};
    doc.body.appendChild(script);setPhase('正在启动 Word 图形引擎…');
  };
  const toolbar=<div className="rw-word-toolbar">
      <div className="rw-word-document-title" title={object.metadata?.workspaceFile||object.title}><Icon name="file" size={14}/><strong>{object.title}</strong><small className="rw-document-role" data-role={object.metadata?.wordEditable?'workspace':'original'} title={object.metadata?.wordEditable?'在当前工作区版本持续保存，不再另建 Word':'原稿保留；首次修改保存为工作区版本'}>{object.metadata?.wordEditable?'工作区版本':'原稿'}</small></div>
      <button className="rw-icon-button" disabled={busy||fileBusy||Boolean(phase)||mode!=='edit'} aria-label="打开工作区 Word" title="打开工作区 Word（Ctrl+O）" onClick={()=>void openFiles()}><Icon name="folder" size={15}/></button>
      {undoable&&<button className="rw-icon-button" aria-label="撤回上次采用" title="撤回上次采用" disabled={interactionBusy} onClick={()=>void act('undoSentence',undoable.id)}><Icon name="arrow" size={14}/></button>}
      <button disabled={busy||!sentence.nativeRender} className="rw-icon-button" aria-label={sidebarOpen?'收起 Word 对话栏':'展开 Word 对话栏'} title={sidebarOpen?'收起对话栏':'展开对话栏'} aria-pressed={sidebarOpen} onClick={()=>{if(sidebarOpen)void close();else showConversation()}}><Icon name="chat" size={15}/></button>
      <ActionMenu label="Word 文档操作">{object.metadata?.wordOriginalFile&&<button disabled={interactionBusy||Boolean(phase)} onClick={()=>void openOriginal()}>打开原始文稿</button>}<button disabled={busy} onClick={()=>{setSidebarOpen(true);setTab('history')}}>文档 Git 历史与恢复</button><button disabled={busy} onClick={()=>setNotice(fonts?.loaded?.length?'已加载：'+fonts.loaded.join('、'):'系统字体尚未加载')}>查看已加载系统字体</button><button disabled={busy||fontsBusy||Boolean(phase)||mode!=='edit'} onClick={()=>void loadMoreFonts.current?.(true)}>{fontsBusy?'正在加载字体…':'加载更多系统字体'}</button><button onClick={()=>setHistory(!history)}>{history?'关闭改写记录':`改写记录 · ${relevant.length}`}</button><button disabled={busy} onClick={reader.onOpenNative}>使用原应用打开</button><button disabled={busy} onClick={()=>void changeMode()}>{mode==='edit'?'切换轻量阅读':'直接编辑 Word'}</button><button disabled={busy||mode!=='edit'} onClick={()=>void toggleRibbon()}>展开／收起 Word 功能区</button></ActionMenu>
    </div>;
  return <section className="rw-word-editor" aria-label="Word 正文编辑区">
    {notice&&<output className="rw-word-save-notice" role="status">{notice}</output>}{error&&<p className="rw-sentence-warning" role="alert">{error}{bootFailed&&!dirty.current&&<button className="rw-secondary" disabled={busy} onClick={()=>setBootAttempt(n=>n+1)}>重新打开编辑器</button>}</p>}{connectionError&&<p className="rw-sentence-warning" role="status" data-word-connection="offline">{connectionError}<button className="rw-secondary" onClick={()=>reconnectControl.current?.()}>重新连接</button></p>}
    {history&&<div className="rw-revision-history">{relevant.map(item=><button key={item.id} disabled={interactionBusy} onClick={()=>{selectionFlow.current.lastKey=null;setSelectionFeedback(null);setSidebarOpen(true);setHistory(false);if(item.parentJobId&&item.batchFindingId){openReviewBatch(item.parentJobId,item.batchFindingId);return}setBatchOwner(null);setJobId(item.id);setReviewJobId(item.id);setTab('review');if(item.native)void sentence.onNativeOpen?.(item.id)}}>{(item.original||item.output?.original)?.slice(0,60)}<small>{item.phase}</small></button>)}</div>}
    <div className="rw-word-layout" ref={sidebarBoard}><div className="rw-word-document">{toolbar}
    {filePicker&&<WordWorkspaceFiles project={project} object={object} busy={fileBusy} error={fileError} onSelect={item=>void selectFile(item)} onClose={()=>setFilePicker(false)} onBrowse={onBrowseWorkspace?()=>{setFilePicker(false);onBrowseWorkspace()}:null} onAdvanced={()=>{void bridge.current.execute('ui.backstage',{value:true,page:'info'}).then(()=>setFilePicker(false)).catch(e=>setFileError(e.message))}}/>}
    {mode==='edit'?<div className="rw-word-frame-wrap" inert={filePicker||undefined}>{busy&&!phase&&<div className="rw-word-update-status" role="status">{revisionOperation.current?.objectId===object.id?'正在同步 Word 修改…':'正在保存 Word…'}</div>}{phase&&<div className="rw-word-loading" role="status">{phase}</div>}<iframe ref={frame} srcDoc={frameHtml||undefined} onLoad={bootstrapFrame} title="Wordcraft 论文编辑器" className="rw-word-frame" /></div>:<WordReader api={api} project={project} object={object} {...reader}/>}
    </div>
    <div className="rw-word-sidebar-resizer" hidden={!sidebarOpen} role="separator" aria-label="Word 对话栏宽度" aria-orientation="vertical" tabIndex={0} aria-valuemin={280} aria-valuemax={Math.round((sidebarBoard.current?.clientWidth||1300)*.55)} aria-valuenow={sidebarWidth}
      onKeyDown={event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();setSidebarWidth(n=>Math.max(280,Math.min((sidebarBoard.current?.clientWidth||1300)*.55,n+(event.key==='ArrowLeft'?24:-24))))}}
      onPointerDown={event=>{if(event.button!==0)return;drag.current={x:event.clientX,width:sidebarWidth,limit:(sidebarBoard.current?.clientWidth||1300)*.55,last:sidebarWidth};if(sidebarBoard.current)sidebarBoard.current.dataset.resizing='true';event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault()}}
      onPointerMove={event=>{if(!drag.current)return;drag.current.last=resizeWidth(event.clientX);if(resizeFrame.current===null)resizeFrame.current=requestAnimationFrame(()=>{resizeFrame.current=null;if(drag.current)previewWidth(drag.current.last)})}}
      onKeyUp={()=>persistWidth(sidebarWidth)} onPointerUp={event=>finishResize(event)} onPointerCancel={event=>finishResize(event,true)} onLostPointerCapture={event=>finishResize(event,true)}/>
    <aside ref={sidebarElement} className="rw-word-sidebar" hidden={!sidebarOpen} aria-label="Word 右侧原生修改对话" style={{width:sidebarWidth}}>
      <header title={`DSH 原生对话 · ${project.title}`}><Icon name="chat" size={14}/><strong>论文修改</strong>
        <nav className="rw-native-sentence-tabs" aria-label="Word 修改视图"><button aria-label="修改对话" aria-pressed={tab==='chat'} onClick={()=>setTab('chat')}>对话</button><button aria-label="左右对照与文献依据" title="左右对照与文献依据" aria-pressed={tab==='review'} disabled={!batchOwner&&!reviewJob?.output?.proposal} onClick={()=>setTab('review')}>对照{reviewJob?.output?.review==='pending'?' ·':''}</button>{api.translationStatus&&<button aria-label="投稿英文翻译" title="投稿英文翻译与中英对照" aria-pressed={tab==='translation'} onClick={showTranslation}>英文</button>}{api.reviewStatus&&<button aria-pressed={tab==='audit'} onClick={openAudit}>审阅</button>}<button aria-pressed={tab==='history'} onClick={()=>setTab('history')}>历史</button><button aria-pressed={tab==='related'} onClick={()=>setTab('related')}>关联{reminderCount?` · ${reminderCount}`:''}</button></nav>
        <ActionMenu label="论文对话操作"><p className="rw-menu-context" title={project.rootPath}>{project.title}</p><p className="rw-menu-context">{object.metadata?.wordEditable?'工作区版本':'原稿'} · {object.title}</p><button disabled={interactionBusy} onClick={()=>void openConversation()}>讨论全文</button><button disabled={interactionBusy} onClick={()=>void openConversation({newThread:true})}>新建对话</button>{conversations.length>1&&<label>当前文稿的对话<select aria-label="切换论文修改对话" disabled={interactionBusy} value={job?.nativeSessionId||''} onChange={event=>{event.currentTarget.closest('details').open=false;void openConversation({sessionId:event.target.value})}}><option value="" disabled>选择对话</option>{conversations.map((thread,i)=><option key={thread.sessionId} value={thread.sessionId}>对话 {conversations.length-i}</option>)}</select></label>}</ActionMenu>
        <button className="rw-icon-button" aria-label="收起 Word 对话栏" title="收起对话栏" onClick={()=>void close()}><Icon name="close" size={13}/></button>
      </header>
      <WordConversationDocument project={project} object={object} sessionId={job?.nativeSessionId}/>
      {scopeVisible&&<WordRevisionScope mode={revisionMode} disabled={interactionBusy}
        canUseSelection={!interactionBusy&&!phase} feedback={selectionFeedback} text={scopeText} connecting={dialogBusy}
        onModeChange={value=>{const flow=selectionFlow.current;flow.read++;flow.generation++;flow.queued=null;flow.lastKey=null;setRevisionMode(value);setSelectionFeedback(null);if(value==='direct'){setReviewHandoff(null);void openConversation({preserveReview:true})}}}
        onUseSelection={()=>void capture(true)} onRetry={()=>void captureRef.current(revisionMode==='chapter')} onTranslate={api.translationStatus?showTranslation:null}/>}
      {tab!=='audit'&&dialogError&&<div className="rw-word-connection-status" role="status"><span>{dialogError}</span>{job&&<button className="rw-quiet" disabled={dialogBusy} onClick={()=>void openConversation()}>重新连接</button>}</div>}
      {!scopeVisible&&tab==='chat'&&dialogBusy&&<p className="rw-native-sentence-notice" role="status">正在打开论文对话…</p>}
      <div className="rw-native-sentence-columns"><div className="rw-native-sentence-conversation" aria-busy={selectionPending} inert={selectionBlocked||undefined} hidden={tab!=='chat'}>{job?sentence.nativeRender?.({project,job,selectionPending:selectionBlocked,autoSelectionDraft:selectionFeedback?.state==='ready'&&selectionFeedback.jobId===job.id,reviewInstruction:reviewHandoff?.jobId===job.id?reviewHandoff.instruction:null,onError:setDialogError}):<div className="rw-word-sidebar-empty"><p>可直接说“把参考文献第 12 条替换为……”或“把选中文字改为宋体”，也可以选句润色、讨论全文。</p><button className="rw-secondary" disabled={interactionBusy||!sentence.nativeRender||Boolean(phase)} onClick={()=>void openConversation()}>{dialogError?'重新连接':'打开原生对话'}</button></div>}</div>{!batchOwner&&reviewJob?.output?.proposal&&<div className="rw-native-sentence-review" hidden={tab!=='review'}><RevisionPanel job={reviewJob} workingCopy currentRevision={object.revision} embedded busy={busy||selectionBlocked} error={error} modelReady onAction={act} onClassify={sentence.onClassify} onEditSuggestion={sentence.onEditSuggestion} onEditingChange={value=>{reviewEditing.current=value}} onClose={closeComparison}/></div>}
        {tab==='review'&&sidebarOpen&&batchOwner&&<ReviewBatchComparison key={batchOwner.jobId} api={api} owner={batchOwner} currentRevision={object.revision} busy={busy||fileBusy||(mode==='edit'&&Boolean(phase))} onSelect={selectBatchFinding} onBack={findingId=>{setAuditOrigin({jobId:batchOwner.jobId,findingId});setTab('audit')}} onStart={startReviewBatch} onApply={act}/>}
        {translationVisited&&<WordTranslationPanel api={api} active={tab==='translation'&&sidebarOpen} project={project} object={object} editMode={mode==='edit'}
          busy={busy||fileBusy||(mode==='edit'&&Boolean(phase))} onStart={startTranslation} onSaved={onSaved} onLocate={locateTranslation}
          onOpenTarget={async id=>{
            const target=live.current.project.objects.find(item=>item.id===id);
            if(!target||!onSelectObject)throw Error('请从项目工作区打开英文 Word。');
            await onSelectObject(target);
          }}/>}
        {tab==='audit'&&sidebarOpen&&<ManuscriptReviewPanel api={api} projectId={project.id} objectId={object.id} revision={object.revision} origin={auditOrigin} busy={interactionBusy||(mode==='edit'&&Boolean(phase))} onStart={startAudit} onPublish={publishAudit} onShowComments={mode==='edit'?requestCommentPane:null} onLocate={locateAudit} onPrepare={prepareAuditRevision} onOpenComparison={openAuditComparison} onStartBatch={startReviewBatch} onOpenBatch={openReviewBatch}/>}
        {tab==='review'&&!batchOwner&&!reviewJob?.output?.proposal&&<p role="status">这条建议尚未载入。请从审阅结果或修改记录重新选择。</p>}
        {sidebarOpen&&tab==='history'&&<DocumentHistory api={api} project={project} object={object} onRestore={restore}/>}<div className="rw-related-container" hidden={tab!=='related'}>{sidebarOpen&&!phase&&tab==='related'&&<RelatedReminders api={api} project={project} object={object} onLocate={locate} onCount={setReminderCount}/>}</div></div>
    </aside></div>
  </section>;
}
