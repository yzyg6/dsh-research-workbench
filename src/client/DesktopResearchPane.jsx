import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ManuscriptReviewPanel } from './ManuscriptReview.jsx';
import { WordTranslationPanel } from './WordTranslation.jsx';
import { ReviewBatchComparison } from './ReviewBatchComparison.jsx';
import { DocumentHistory, RelatedReminders } from './RevisionTools.jsx';
import { RevisionPanel } from './SentenceEditor.jsx';
import { PROMPT_TEMPLATES } from '../shared/revision-review.mjs';
import workbench from './workbench.css';
import revision from './revision-tools.css';
import modules from './word-revision-modules.css';
import refined from './refined-workbench.css';

async function request(method, owner, args={}, signal) {
  const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,...owner,args}),signal});
  const reply=await response.json();
  if(!response.ok||reply.error)throw Error(reply.error||'科研服务暂时不可用。');
  return reply.value;
}
const labels={chat:'对话',compare:'对照',audit:'审阅',translation:'英文',history:'历史',related:'关联'};
function Panel({state,refresh,onError}) {
  const {doc,project,object}=state;
  const [tab,setTab]=useState('chat'),[draft,setDraft]=useState(''),[selection,setSelection]=useState(false);
  const [pending,setPending]=useState(false),[batch,setBatch]=useState(null),[proposal,setProposal]=useState(null);
  const [auditOrigin,setAuditOrigin]=useState(null),[handoff,setHandoff]=useState(null);
  const owner=useMemo(()=>({doc:doc.id,path:doc.path,revision:object?.revision}),[doc.id,doc.path,object?.revision]);
  const api=useMemo(()=>{
    const status=(route,fields,signal)=>request('status',owner,{route,...fields},signal);
    return {
      mutate:(action,data)=>request('mutate',owner,{...data,action}),
      reviewStatus:(projectId,objectId,jobId,signal)=>status('review-status',{projectId,objectId,jobId},signal),
      reviewBatchStatus:(fields,signal)=>status('review-status',{...fields,batch:'1'},signal),
      reviewBatchProposal:(fields,signal)=>status('review-status',fields,signal),
      translationStatus:(fields,signal)=>status('translation-status',fields,signal),
    };
  },[owner]);
  const act=async operation=>{setPending(true);onError('');try{await operation();await refresh();}catch(e){onError(e.message);}finally{setPending(false);}};
  const mutate=(action,data)=>api.mutate(action,data);
  const locate=async fields=>{
    const result=(await mutate('locateReviewFinding',fields)).actionResult;
    return request('locate',owner,{anchor:result.wordSelection?.anchor,focus:result.wordSelection?.focus,text:result.wordSelection?.text});
  };
  const startBatch=fields=>mutate('startReviewBatch',{...fields,operationKey:crypto.randomUUID()});
  const apply=(action,jobId,proposalUpdatedAt)=>mutate(action,{jobId,proposalUpdatedAt}).then(refresh);
  const shown=proposal?state.jobs.find(j=>j.id===proposal):state.jobs[0];
  const selectBatch=(jobId,findingId)=>{setBatch({projectId:project.id,objectId:object.id,jobId,findingId});setTab('compare');};
  return <>
    <header><strong>{doc.title||'WordCraft 文稿'}</strong>{object&&<small>{object.workingCopy?'工作副本':'原稿'}</small>}<button disabled={pending||!doc.path||(!project&&!state.suggestedRoot)} onClick={()=>act(()=>request('connect',owner,{root:state.suggestedRoot}))}>{state.sessionId?'同步':state.suggestedRoot?'关联项目并连接':'连接文稿'}</button></header>
    {!state.sessionId?<p>{!doc.path?'保存 DOCX 后即可连接论文项目。':project?'连接后可继续这份文稿的 DSH 对话。':state.suggestedRoot?'论文项目目录：'+state.suggestedRoot:'请打开论文项目 paper 目录中的 DOCX。'}</p>:<>
      <nav>{Object.entries(labels).map(([k,v])=><button key={k} aria-pressed={tab===k} onClick={()=>setTab(k)}>{v}</button>)}</nav>
      {tab==='chat'&&<section><div aria-live="polite">{state.messages.map((m,i)=><article key={i}><b>{m.role==='user'?'你':'DSH'}</b><div>{m.text}</div></article>)}</div>
        <label><input type="checkbox" checked={selection} onChange={e=>setSelection(e.target.checked)}/>润色当前选区</label>
        {selection&&<select aria-label="润色模板" defaultValue="" onChange={e=>setDraft(e.target.value)}><option value="">选用润色模板</option>{PROMPT_TEMPLATES.map(t=><option key={t.id} value={t.prompt}>{t.title}</option>)}</select>}
        <form onSubmit={e=>{e.preventDefault();void act(async()=>{await request('chat',owner,{text:draft,selection,jobId:selection?undefined:handoff});setDraft('');setHandoff(null);});}}>
          <textarea aria-label="给 DSH 的要求" value={draft} maxLength={6000} onChange={e=>setDraft(e.target.value)} placeholder="提出修改要求或讨论当前文稿"/>
          <button disabled={pending||state.running||!draft.trim()}>{state.running?'正在回复':'发送'}</button>
        </form></section>}
      {tab==='audit'&&<ManuscriptReviewPanel api={api} projectId={project.id} objectId={object.id} revision={object.revision} busy={pending} origin={auditOrigin}
        onStart={async(instruction,operationKey)=>(await mutate('startManuscriptReview',{instruction,operationKey})).actionResult}
        onPublish={fields=>mutate('publishReviewComments',fields)} onLocate={locate}
        onPrepare={async fields=>{const result=(await mutate('prepareReviewRevision',fields)).actionResult;setDraft(result.instruction);setSelection(false);setHandoff(result.jobId);setTab('chat');}}
        onOpenComparison={id=>{setBatch(null);setProposal(id);setTab('compare');}} onStartBatch={startBatch} onOpenBatch={selectBatch}/>}
      {tab==='translation'&&<WordTranslationPanel api={api} active editMode project={project} object={object} busy={pending}
        onStart={async fields=>(await mutate('startWordTranslation',fields)).actionResult} onSaved={refresh}
        onLocate={path=>request('locate',owner,{path})} onOpenTarget={id=>request('openTarget',owner,{id})}/>}
      {tab==='compare'&&(batch?<ReviewBatchComparison api={api} owner={batch} currentRevision={object.revision} busy={pending}
        onSelect={id=>{setBatch(b=>({...b,findingId:id}));void locate({...batch,findingId:id}).catch(e=>onError(e.message));}} onBack={id=>{setAuditOrigin({jobId:batch.jobId,findingId:id});setTab('audit');}} onStart={startBatch} onApply={apply}/>:
        shown?<><select aria-label="选择修改建议" value={shown.id} onChange={e=>setProposal(e.target.value)}>{state.jobs.map(j=><option key={j.id} value={j.id}>{(j.original||j.output?.original||j.id).slice(0,52)}</option>)}</select>
        <RevisionPanel job={shown} workingCopy embedded modelReady currentRevision={object.revision} busy={pending} onAction={action=>act(()=>apply(action,shown.id,shown.updatedAt))}
          onClassify={(id,data)=>mutate('classifySentence',{jobId:id,...data})} onEditSuggestion={(id,data)=>mutate('editSentenceSuggestion',{jobId:id,...data})} onClose={()=>setTab('chat')}/></>:<p>当前文稿还没有待核对的修改建议。</p>)}
      {tab==='history'&&<DocumentHistory api={api} project={project} object={object} onRestore={commit=>mutate('restoreDocumentHistory',{commit}).then(refresh)}/>}
      {tab==='related'&&<RelatedReminders api={api} project={project} object={object} onLocate={text=>request('locate',owner,{text})}/>}
    </>}
  </>;
}
function App(){
  const [state,setState]=useState(null),[error,setError]=useState(''),[offline,setOffline]=useState('');
  const refresh=async signal=>{const value=await request('state',{}, {},signal);if(!signal?.aborted){setState(value);setOffline('');}};
  useEffect(()=>{const c=new AbortController();let timer;async function poll(){try{await refresh(c.signal);}catch(e){if(!c.signal.aborted)setOffline(e.message);}finally{if(!c.signal.aborted)timer=setTimeout(poll,1800);}}void poll();return()=>{c.abort();clearTimeout(timer);};},[]);
  return <div className="rw-app" style={{display:'block',height:'100vh'}}><div className="desktop-research">
    <style>{workbench+revision+modules+refined}</style><style>{css}</style>
    {(error||offline)&&<p role="alert">{offline||error}</p>}
    {state?<Panel key={state.object?.id||state.doc.id+'|'+state.doc.path} state={state} onError={setError} refresh={()=>refresh()}/>:!offline&&<p>正在读取当前文稿…</p>}
  </div></div>;
}
const css='.desktop-research{box-sizing:border-box;height:100vh;overflow:auto;padding:12px;background:#f8fafc;color:#172c46;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif}.desktop-research>header,.desktop-research>nav{display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:10px}.desktop-research header strong{flex:1;min-width:0;overflow-wrap:anywhere}.desktop-research button,.desktop-research select,.desktop-research textarea{font:inherit}.desktop-research>nav button,.desktop-research>header button,.desktop-research form button{cursor:pointer;border:1px solid #c8d4e0;border-radius:5px;padding:4px 9px;background:white;color:#204766}.desktop-research button[aria-pressed=true],.desktop-research form button{color:white;background:#174994}.desktop-research textarea{width:100%;box-sizing:border-box;min-height:84px;margin:6px 0}.desktop-research article{margin:8px 0;padding:9px 10px;background:white;border-radius:5px}.desktop-research article div{white-space:pre-wrap;overflow-wrap:anywhere}.desktop-research [role=alert]{color:#922e16}.desktop-research .rw-manuscript-review,.desktop-research .rw-translation-panel{height:auto;min-height:0}';
createRoot(document.getElementById('root')).render(<App/>);
