import { createServer } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function serveDesktopPane(dispatch) {
  const id=randomUUID(), token=randomBytes(32).toString('hex');
  const directory=join(process.env.LOCALAPPDATA,'WordCraftResearch');
  const descriptor=join(directory,'bridge.json'), temp=join(directory,id+'.tmp');
  await mkdir(directory,{recursive:true});
  const sockets=new Set();
  const server=createServer(socket=>{
    sockets.add(socket);
    socket.on('close',()=>sockets.delete(socket));
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(120000,()=>socket.destroy());
    socket.setEncoding('utf8');
    let text='',received=false;
    socket.on('data',async chunk=>{
      if(received)return;
      text+=chunk;
      if(Buffer.byteLength(text)>270000){socket.destroy();return;}
      if(!text.includes('\n'))return;
      received=true;
      try{
        const call=JSON.parse(text.trim());
        if(call.token!==token)throw Error('无效的桌面连接。');
        const value=await dispatch(call.request);
        socket.end(JSON.stringify({value}));
      }catch(error){socket.end(JSON.stringify({error:error.message,code:error.code}));}
    });
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen('\\\\.\\pipe\\dsh-wordcraft-'+id,resolve);});
  try {
    await writeFile(temp,JSON.stringify({id,token}),{flag:'wx',mode:0o600});
    await rename(temp,descriptor);
  } catch(error){server.close();await unlink(temp).catch(()=>{});throw error;}
  return async ()=>{
    for(const socket of sockets)socket.destroy();
    server.close();
    if(await readFile(descriptor,'utf8').then(s=>JSON.parse(s).id===id,()=>false))await unlink(descriptor).catch(()=>{});
  };
}
