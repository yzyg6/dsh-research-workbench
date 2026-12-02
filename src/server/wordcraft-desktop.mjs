import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import { stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { desktopCommand } from './wordcraft-desktop-control.mjs';
import { serveDesktopPane } from './wordcraft-desktop-pipe.mjs';
import { desktopLive } from './wordcraft-desktop-live.mjs';

const canonical = p => resolve(p).toLowerCase();
const same = (a,b) => typeof a==='string' && typeof b==='string' && canonical(a)===canonical(b);
const contains = (dir,p) => canonical(p).startsWith(canonical(dir)+sep);
const allowed = new Set(('startManuscriptReview resumeManuscriptReview pauseManuscriptReview followManuscriptReview decideManuscriptReview locateReviewFinding prepareReviewRevision publishReviewComments arrangeReviewRelations startReviewBatch skipReviewBatchItem startWordTranslation pauseWordTranslation retryWordTranslation editWordTranslation adoptWordTranslation applySentence undoSentence cancelJob editSentenceSuggestion classifySentence documentHistory documentHistoryDetail restoreDocumentHistory reviewReminders checkReminder').split(' '));
const writes = new Set(['publishReviewComments','applySentence','undoSentence','restoreDocumentHistory']);
const readonly = new Set(['documentHistory','documentHistoryDetail','reviewReminders']);
const check=(ok,message)=>{if(!ok)throw Error(message);};
const textContent=parts=>(Array.isArray(parts)?parts:[]).filter(p=>p.type==='text').map(p=>p.text).join('\n');

export function desktopDispatch(runtime,controller,command=desktopCommand) {
  const sessions=new Map();
  const bindingJobs=new Map();
  const active=async()=>{
    const list=await command('view.switchWindows');
    const doc=list.documents?.find(item=>item.active);
    check(doc,'请先打开 Word 文稿。');
    return doc;
  };
  const checkDoc=async id=>{const doc=await active();check(doc.id===id,'文稿已切换，请在当前文稿中重试。');return doc;};
  async function showSaved(doc,projectId,objectId){
    const updated=runtime.store.object(projectId,objectId);
    const target=await runtime.store.projectPath(projectId,JSON.parse(updated.metadata).workspaceFile);
    const now=await active();
    if(now.id!==doc.id||now.dirty)return;
    if(same(doc.path,target))await command('research.reloadSaved',{path:doc.path},doc.id);
    else await command('file.open',{path:target});
    const next=await active();
    return same(next.path,target)?next:undefined;
  }
  const live=desktopLive(runtime,command,active,showSaved);
  const findProject=path=>runtime.store.projectRows()
    .filter(p=>contains(p.root_path,path)).sort((a,b)=>b.root_path.length-a.root_path.length)[0];
  const findObject=(p,path)=>runtime.store.db.prepare("SELECT id,metadata,revision,title FROM objects WHERE project_id=? AND kind='manuscript' AND encoding='binary'").all(p.id)
    .find(row=>{const name=JSON.parse(row.metadata).workspaceFile;return name&&same(resolve(p.root_path,name),path);});
  const syncing=new Map();
  async function syncSaved(project,path){
    const key=canonical(path);
    if(!syncing.has(key)){
      const task=(async()=>{
        const id=await runtime.store.importWorkspaceFile({projectId:project.id,path:relative(project.root_path,path),openOriginal:true});
        await runtime.store.write(()=>runtime.store.documentHistory.ensure(project.id,id));
        return runtime.store.object(project.id,id);
      })().finally(()=>syncing.delete(key));
      syncing.set(key,task);
    }
    return syncing.get(key);
  }
  async function session(project,object,jobId) {
    const owner={projectId:project.id,objectId:object.id};
    const key=JSON.stringify(owner);
    if(!bindingJobs.has(key)){
      const task=(async()=>{
        const previous=runtime.nativeWriting.thread(project.id,object.id);
        const job=jobId||previous?.jobId||await runtime.nativeWriting.open(owner);
        const id=previous?.sessionId||(await controller.create({cwd:project.root_path})).sessionId;
        await runtime.nativeWriting.bind({projectId:project.id,jobId:job,sessionId:id});
        return id;
      })().finally(()=>bindingJobs.delete(key));
      bindingJobs.set(key,task);
    }
    return bindingJobs.get(key);
  }
  const ui=async(doc,project,object)=>{
    const binding=project&&object&&runtime.nativeWriting.thread(project.id,object.id);
    const data={doc:{id:doc.id,path:doc.path,title:doc.title,dirty:doc.dirty},project:project&&{id:project.id,title:project.title,journal:project.journal},object:object&&{id:object.id,title:object.title,revision:object.revision},messages:[],jobs:[]};
    if(object)data.object.workingCopy=Boolean(JSON.parse(object.metadata).wordEditable);
    if(!binding?.sessionId)return data;
    const bound=runtime.nativeWriting.sessionOwner(binding.sessionId);
    if(bound?.projectId!==project.id||bound?.objectId!==object.id)return data;
    data.sessionId=binding.sessionId;
    const agent=runtime.nativeWriting.sessionStatus?.(binding.sessionId);
    data.running=agent==='running';
    const query=runtime.desktopSessionQuery;
    if(query){
      const observed=await query.observeSession(binding.sessionId,{signal:AbortSignal.timeout(6000)});
      try{for(const event of observed.events.slice(observed.inheritedEventCount||0)){
        if(event.type==='user/message'&&(!event.data.source||event.data.source.kind==='user'))data.messages.push({role:'user',text:textContent(event.data.content)});
        if(event.type==='assistant/message')data.messages.push({role:'assistant',text:textContent(event.data.message.content)});
      }}finally{observed[Symbol.dispose]();}
      data.messages=data.messages.filter(m=>m.text).slice(-24).map(m=>({...m,text:m.text.slice(0,12000)}));
    }
    data.jobs=runtime.store.db.prepare("SELECT * FROM jobs WHERE project_id=? AND type='writing.sentence' AND json_extract(input,'$.objectId')=? AND json_extract(output,'$.proposal') IS NOT NULL ORDER BY updated_at DESC LIMIT 15").all(project.id,object.id).map(j=>runtime.store.publicJob(j));
    return data;
  };
  async function run(req){
    const {method,args={}}=req;
    const doc=await active();
    const path=doc.path;
    let project=path&&findProject(path);
    let object=project&&findObject(project,path);
    if(method==='state'){
      if(object&&!doc.dirty&&runtime.nativeWriting.thread(project.id,object.id)?.sessionId){
        const metadata=JSON.parse(object.metadata),file=await stat(path);
        if(file.mtimeMs!==metadata.sourceMtimeMs||file.size!==metadata.bytes)object=await syncSaved(project,path);
      }
      await live.tick(doc,object);
      runtime.desktopPaneSeen=Date.now();
      const state=await ui(doc,project,object);
      if(path&&!project&&basename(dirname(path)).toLowerCase()==='paper')state.suggestedRoot=dirname(dirname(path));
      return state;
    }
    check(doc.id===req.doc && same(doc.path,req.path),'文稿已切换，请重新读取当前文稿。');
    check(path && extname(path).toLowerCase()==='.docx','请先把当前文稿保存为 DOCX。');
    if(method==='connect'){
      check(!doc.dirty,'请先在 WordCraft 中保存本次编辑，再连接 DSH。');
      if(!project&&args.root){
        check(same(args.root,dirname(dirname(path)))&&basename(dirname(path)).toLowerCase()==='paper','请选择论文项目 paper 目录中的 DOCX。');
        const projectId=await runtime.store.openWorkspace({path:args.root});
        project=runtime.store.project(projectId);
      }
      check(project,'请打开论文项目 paper 目录中的 DOCX，或在 DSH 中关联已有项目。');
      object=await syncSaved(project,path);
      await session(project,object);
      live.bind(doc,project,object);
      return ui(await checkDoc(doc.id),project,object);
    }
    check(project&&object,'请先连接当前文稿。');
    const owner={projectId:project.id,objectId:object.id};
    check(!args.objectId||args.objectId===object.id,'文稿身份已经变化。');
    if(args.action==='cancelJob')check(args.jobId,'请选择当前文稿的任务。');
    if(args.jobId){
      const job=runtime.store.db.prepare('SELECT input FROM jobs WHERE id=? AND project_id=?').get(args.jobId,project.id);
      check(job&&JSON.parse(job.input).objectId===object.id,'任务属于其他文稿。');
    }
    if(method==='status'){
      check(['review-status','translation-status'].includes(args.route),'未知状态查询。');
      const url=new URL('/api/research-workbench/'+args.route,'http://localhost');
      for(const key of ['jobId','chapterId','findingId','batch','proposal'])if(args[key])url.searchParams.set(key,args[key]);
      for(const [key,v] of Object.entries(owner))url.searchParams.set(key,v);
      const reply=await runtime.handle(new Request(url));
      const data=await reply.json();check(reply.ok,data.error||'读取失败。');return data;
    }
    if(method==='locate'){
      check(!doc.dirty && req.revision===object.revision,'文稿已变化，请先保存并同步后重新定位。');
      if(args.anchor&&args.focus){
        const valid=p=>p.story==='body'&&Array.isArray(p.path)&&p.path.length>0&&p.path.every(i=>Number.isSafeInteger(i)&&i>=0)&&Number.isSafeInteger(p.off)&&p.off>=0;
        check(valid(args.anchor)&&valid(args.focus),'定位目标无效。');
        return command('select.range',{anchor:args.anchor,focus:args.focus},doc.id);
      }
      check(typeof args.text==='string'&&args.text.length<=18000||Array.isArray(args.path)&&args.path.every(Number.isSafeInteger),'定位目标无效。');
      if(args.path){const point={story:'body',path:args.path,off:0};return command('select.range',{anchor:point,focus:point},doc.id);}
      return command('select.text',{text:args.text},doc.id);
    }
    if(method==='openTarget'){
      const target=runtime.store.object(project.id,args.id);
      check(JSON.parse(target.metadata).wordTranslation?.sourceId===object.id,'请选择当前文稿的英文译稿。');
      const targetPath=await runtime.store.projectPath(project.id,JSON.parse(target.metadata).workspaceFile);
      await checkDoc(doc.id);return command('file.open',{path:targetPath});
    }
    if(method==='chat'){
      const instruction=String(args.text||'').trim();
      check(instruction.length>0&&instruction.length<=6000,'请输入不超过 6000 字的要求。');
      check(!doc.dirty,'请先保存文稿，并点击「同步」更新 DSH 版本。');
      check(req.revision===object.revision,'文稿版本已更新，请核对后重试。');
      await runtime.wordEditing.source(project.id,object.id);
      let job;
      if(args.selection){
        const range=await command('document.selection',{},doc.id);
        check(range.text?.trim(),'当前没有选中文字。');
        job=await runtime.nativeWriting.prepare({...owner,expectedRevision:object.revision,wordSelection:{...range,coordinate:'wordcraft'},instruction});
      }else job=args.jobId||await runtime.nativeWriting.open(owner);
      const id=await session(project,object,job);
      const current=await checkDoc(doc.id);
      check(same(current.path,path)&&!current.dirty&&runtime.store.object(project.id,object.id).revision===req.revision,'文稿已变化，请核对后重新发送。');
      live.bind(doc,project,object);
      await live.tick(doc,object);
      await controller.prompt({sessionId:id,requestId:randomUUID(),content:[{type:'text',text:instruction}]},AbortSignal.timeout(90000));
      return {sessionId:id,jobId:job};
    }
    check(method==='mutate'&&allowed.has(args.action),'不支持此科研操作。');
    if(!readonly.has(args.action)){
      check(!doc.dirty,'文稿有未保存编辑，请先保存并同步。');
      check(req.revision===object.revision,'文稿版本已更新，请核对后重试。');
      await runtime.wordEditing.source(project.id,object.id);
    }
    const {action,...fields}=args;
    const input={...fields,...owner,expectedRevision:object.revision};
    if(action==='startManuscriptReview'||action==='startWordTranslation'){
      await session(project,object);
      if(action==='startWordTranslation'&&input.scope==='selection'){
        const sel=await command('document.selection',{},doc.id);check(sel.text?.trim(),'请先选择要翻译的段落。');
        input.wordSelection={...sel,coordinate:'wordcraft'};
      }
    }
    await checkDoc(doc.id);
    const result=await runtime.mutate(action,input);
    if(writes.has(action)){
      const updated=runtime.store.object(project.id,object.id);
      if(updated.revision!==object.revision)await showSaved(doc,project.id,object.id);
    }
    return {actionResult:result.actionResult};
  }
  return async req=>{
    if(['state','status'].includes(req.method))return run(req);
    // Serialize mutations even if two panes issue a command before the first one finishes.
    const key='writer', task=(sessions.get(key)||Promise.resolve()).catch(()=>{}).then(()=>run(req));
    sessions.set(key,task);
    try{return await task;}finally{if(sessions.get(key)===task)sessions.delete(key);}
  };
}

export async function installDesktopPane(ctx,runtime) {
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA||
    !existsSync(resolve(process.env.LOCALAPPDATA,'Programs','WordCraftResearch','wordcraft.exe')))return;
  const adapter=desktopDispatch(runtime,ctx.sessionController);
  runtime.desktopSessionQuery=ctx.get('sessionQuery');
  const dispose=await serveDesktopPane(adapter);
  ctx.effect(()=>dispose,'research-workbench: WordCraft desktop pane');
}
