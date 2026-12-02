import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { fileHash } from './workspace-files.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;

export function editIdentity(project, object, session, job, turn, args) {
  return {id:digest([project,object,session,job,turn,args.contextId]), fingerprint:digest(ordered(args))};
}

export class WordOperationJournal {
  constructor(store) { this.store = store; }
  access(project, create, operation) {
    const root = realpathSync(this.store.project(project).root_path);
    const folder = realpathSync(join(root,'.research-workbench'));
    const sub = relative(root,folder);
    if (!sub || sub==='..' || sub.startsWith('..'+sep) || isAbsolute(sub)) throw Error('操作日志目录必须在当前论文项目内。');
    const path = join(folder,'word-operations.sqlite');
    for (const suffix of ['','-journal','-wal','-shm']) {
      const entry=lstatSync(path+suffix,{throwIfNoEntry:false});
      if(entry && (!entry.isFile() || entry.nlink!==1)) throw Error('操作日志不能使用链接或非普通文件。');
    }
    if (!create && !existsSync(path)) return null;
    const db = new DatabaseSync(path);
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL;');
      if(create) db.exec(`CREATE TABLE IF NOT EXISTS edits(id TEXT PRIMARY KEY, project TEXT NOT NULL, object TEXT NOT NULL, fingerprint TEXT NOT NULL, action TEXT NOT NULL, base INTEGER NOT NULL, instance TEXT NOT NULL, state TEXT NOT NULL, result TEXT, created INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS edits_document ON edits(project,object,created DESC)`);
      return operation(db);
    } finally { db.close(); }
  }
  get(project,object,id) {
    return this.access(project,false,db=>db.prepare('SELECT * FROM edits WHERE project=? AND object=? AND id=?').get(project,object,id));
  }
  begin(project,object,item) {
    this.access(project,true,db=>db.prepare("INSERT INTO edits VALUES(?,?,?,?,?,?,?,'queued',NULL,?)").run(item.id,project,object,item.fingerprint,item.plan.action,item.revision,item.instanceId,Date.now()));
  }
  deliver(project,object,id) {
    const updated=this.access(project,false,db=>db.prepare("UPDATE edits SET state='delivered' WHERE project=? AND object=? AND id=? AND state='queued'").run(project,object,id));
    if(!updated?.changes) throw Error('此操作已交付或已失效，不会重复写入 Word。');
  }
  saved(project,object,id,result) {
    const receipt={operationId:id,saved:true,revision:result.revision,action:result.action,...(Number.isInteger(result.replaced)&&{replaced:result.replaced})};
    const recorded=this.access(project,false,db=>{
      const changed=db.prepare("UPDATE edits SET state='saved',result=? WHERE project=? AND object=? AND id=? AND state='delivered'").run(JSON.stringify(receipt),project,object,id);
      if(changed.changes)return receipt;
      const previous=db.prepare("SELECT result FROM edits WHERE project=? AND object=? AND id=? AND state='saved'").get(project,object,id);
      return previous&&JSON.parse(previous.result);
    });
    if(!recorded||recorded.revision!==receipt.revision)throw Error('无法确认项目内的保存回执，请检查文稿历史，不要重做。');
    return recorded;
  }
  async reconcile(project,object,record) {
    if(record.state==='saved')return JSON.parse(record.result);
    if(record.state!=='delivered'||record.action!=='replace_text')return null;
    const row=this.store.object(project,object);
    if(row.revision!==record.base+1)return null;
    let meta;
    try {
      const history=this.store.documentHistory,{path,git}=await history.repository(project,object),head=await history.head(path);
      if(!head)return null;
      meta=JSON.parse((await git('show',head+':metadata.json')).toString());
      if(meta.operationId!==record.id||meta.projectId!==project||meta.objectId!==object||meta.revision!==row.revision||meta.sha256!==row.sha256)return null;
      const file=await this.store.projectPath(project,JSON.parse(row.metadata).workspaceFile);
      if(await fileHash(file)!==row.sha256)return null;
    } catch { return null; }
    return this.saved(project,object,record.id,{action:record.action,revision:row.revision,replaced:meta.replaced});
  }
  async recent(project,object) {
    const rows=this.access(project,false,db=>db.prepare('SELECT * FROM edits WHERE project=? AND object=? ORDER BY created DESC,rowid DESC LIMIT 20').all(project,object))||[];
    return Promise.all(rows.map(async record=>{
      const receipt=await this.reconcile(project,object,record);
      return {id:record.id,action:record.action,base:record.base,state:receipt?'saved':record.state,revision:receipt?.revision};
    }));
  }
}
