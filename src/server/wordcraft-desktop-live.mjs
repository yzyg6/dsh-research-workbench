import { randomUUID } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { wordCommand } from '../shared/word-live.mjs';

// A lease is renewed only while the embedded pane is polling the selected document.
export function desktopLive(runtime, command, active, showSaved) {
  let lease, context, processing = false;
  const historyCursors=new Map();
  function release() {
    if (lease) runtime.wordLive.poll({...lease.owner,release:true});
    lease = context = undefined;
  }
  function bind(doc, project, object) {
    if (lease?.doc === doc.id && lease.owner.objectId === object.id) return;
    release();
    lease = {doc:doc.id,owner:{projectId:project.id,objectId:object.id,instanceId:randomUUID()}};
  }
  async function tick(doc, object) {
    if (!lease || processing) return;
    if (lease.doc !== doc.id || object?.id !== lease.owner.objectId) {release();return;}
    const current=lease;
    const {owner}=current;
    let request;
    try { ({request}=runtime.wordLive.poll(owner)); }
    catch (error) { if(error.code==='WORD_EDITOR_OWNED')return;throw error; }
    if (!request) return;
    processing=true;
    const {projectId,objectId}=owner;
    const verify=async()=>{
      const now=await active();
      if(lease!==current||now.id!==doc.id||now.path!==doc.path||now.dirty ||
        runtime.store.object(projectId,objectId).revision!==object.revision)throw Error('文稿、选区或版本已变化，请重新读取 Word。');
    };
    try {
      await verify();
      const selection=await command('document.selection',{},doc.id);
      let result;
      if(request.kind==='context'){
        const contextId=randomUUID();
        context={id:contextId,selection:{anchor:selection.anchor,focus:selection.focus},revision:object.revision};
        result={contextId,revision:object.revision};
        if(!request.plan?.query){
          const text=await command('document.text',{},doc.id);
          const summary=await command('document.inspect',{text:false},doc.id);
          result={...result,selection:{...selection,text:selection.text?.slice(0,8000)},text:text.text?.slice(0,180000),truncated:text.text?.length>180000,
            document:{pages:summary.pages,words:summary.words,trackChanges:summary.trackChanges,blocks:summary.blocks?.slice(0,80).map(({index,type,style})=>({index,type,style}))}};
        }
        await verify();
      }else{
        const previous=context;
        context=undefined;
        if(previous?.id!==request.contextId||previous.revision!==object.revision)throw Error('请重新读取当前文稿。');
        const plan=request.plan;
        const {command:op,params}=wordCommand(plan);
        if(plan.action==='replace_text'){
          const pending=runtime.wordLive.pending.get(request.id);
          pending.verifyDesktop=verify;
          result=await runtime.wordLive.applyText({...owner,id:request.id});
        }else if(['undo','redo'].includes(plan.action)){
          const history=runtime.store.documentHistory;
          const log=await history.list(projectId,objectId);
          const prior=historyCursors.get(objectId);
          const cursor=prior?.head===log.head?prior:{head:log.head,commit:log.head,redo:[]};
          const redo=cursor.redo.slice();
          const target=plan.action==='redo'?redo.pop():(await history.detail(projectId,objectId,cursor.commit)).parents?.[0];
          if(!target)throw Error('当前没有可'+(plan.action==='undo'?'撤销':'重做')+'的已保存修改。');
          if(plan.action==='undo')redo.push(cursor.commit);
          const bytes=await history.bytes(projectId,objectId,target);
          await verify();
          const revision=await runtime.wordEditing.save({projectId,objectId,expectedRevision:object.revision,bytes},{historyAction:'对话恢复已保存版本 · '+plan.reason,restoredFrom:target});
          historyCursors.set(objectId,{head:(await history.list(projectId,objectId)).head,commit:target,redo});
          result={saved:true,action:plan.action,revision,restoredFrom:target};
        }else{
          if(plan.scope==='selection'&&!selection.text?.trim())throw Error('请先选中需要修改的文字。');
          if(plan.scope==='selection'&&JSON.stringify({anchor:selection.anchor,focus:selection.focus})!==JSON.stringify(previous.selection))throw Error('Word 选区已变化，请重新读取。');
          const word=runtime.wordEditing,output=await word.temporary(projectId);
          try{
            await command('research.formatDraft',{output,command:op,params,selection:previous.selection,all:plan.scope==='all'},doc.id);
            await verify();
            const revision=await word.save({projectId,objectId,expectedRevision:object.revision,bytes:await readFile(output)},{historyAction:'对话修改格式 · '+plan.reason});
            result={saved:true,action:plan.action,revision};
          }finally{await unlink(output).catch(()=>{});}
        }
        if(result.revision!==object.revision){
          const next=await showSaved(doc,projectId,objectId);
          if(next&&lease===current)current.doc=next.id;
        }
      }
      runtime.wordLive.acknowledge({...owner,id:request.id,result});
    }catch(error){runtime.wordLive.acknowledge({...owner,id:request.id,error:error.message});}
    finally{processing=false;}
  }
  return {bind,tick,release};
}
