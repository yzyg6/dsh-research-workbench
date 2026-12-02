import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { desktopDispatch } from '../src/server/wordcraft-desktop.mjs';
import { desktopLive } from '../src/server/wordcraft-desktop-live.mjs';

function harness() {
  const root=resolve('paper-project');
  const doc={id:7,path:resolve(root,'paper','B.docx'),dirty:false};
  const project={id:'project',root_path:root};
  const object={id:'b',revision:3,metadata:JSON.stringify({workspaceFile:'paper/B.docx'})};
  const runtime={store:{projectRows:()=>[project],db:{prepare:()=>({
    all:()=>[object],get:()=>({input:JSON.stringify({objectId:'a'})})
  })}},mutate:()=>assert.fail('Unexpected write')};
  return {doc,run:desktopDispatch(runtime,{},async()=>({documents:[{...doc,active:true}]}))};
}
test('switching files rejects an old chat or write even when the project is shared',async()=>{
  const {doc,run}=harness();
  for(const method of ['chat','mutate','locate']){
    await assert.rejects(run({method,doc:6,path:doc.path,revision:3,args:{action:'applySentence'}}),/切换/);
  }
});
test('desktop task polling and mutations require the job to belong to the open manuscript',async()=>{
  const {doc,run}=harness(),owner={doc:doc.id,path:doc.path,revision:3};
  for(const method of ['status','mutate'])await assert.rejects(run({method,...owner,args:{action:'applySentence',jobId:'job-a',route:'translation-status'}}),/其他文稿/);
  await assert.rejects(run({method:'mutate',...owner,revision:2,args:{action:'applySentence'}}),/版本已更新/);
  await assert.rejects(run({method:'chat',...owner,revision:2,args:{text:'修改正文'}}),/版本已更新/);
  await assert.rejects(run({method:'locate',...owner,revision:2,args:{path:[1]}}),/文稿已变化/);
  doc.dirty=true;
  await assert.rejects(run({method:'mutate',...owner,args:{action:'applySentence'}}),/未保存/);
});
test('live commands retain their lease when a saved original opens as a managed copy',async()=>{
  let active={id:1,path:'original',dirty:false},revision=1,request,releaseCount=0,result;
  const store={object:()=>({revision})},pending=new Map();
  const runtime={store,wordLive:{pending,poll(owner){if(owner.release)releaseCount++;return {request}},
    acknowledge(receipt){result=receipt.result;request=null;},
    async applyText(){await pending.get('write').verifyDesktop();return {saved:true,revision:++revision}}}};
  const live=desktopLive(runtime,async()=>({anchor:{},focus:{},text:''}),async()=>active,async()=>active={id:2,path:'copy',dirty:false});
  const tick=()=>live.tick(active,{id:'object',revision});
  live.bind(active,{id:'project'},{id:'object'});
  request={id:'read',kind:'context',plan:{query:'test'}};await tick();
  request={id:'write',kind:'edit',contextId:result.contextId,plan:{action:'replace_text',scope:'targets',replacements:[{before:'old',after:'new'}]}};
  pending.set('write',{});await tick();
  assert.equal(result.saved,true);assert.equal(active.id,2);
  request={id:'verify',kind:'context',plan:{query:'new'}};await tick();
  assert.equal(result.revision,2);assert.equal(releaseCount,0);
  active={id:3,path:'other'};await tick();assert.equal(releaseCount,1);
});
