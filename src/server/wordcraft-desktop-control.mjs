import { createConnection } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const RESEARCH_PORT = 17982;

// Read WordCraft's own control key on each connection so a restarted editor can reconnect.
export async function desktopCommand(command, params = {}, doc) {
  const file = join(process.env.APPDATA, 'WordCraftResearch', 'control-key.local-' + RESEARCH_PORT);
  let key;
  try { key = (await readFile(file, 'utf8')).trim(); }
  catch { throw Error('请从「WordCraft 科研版」入口打开文稿。'); }
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host:'127.0.0.1', port:RESEARCH_PORT });
    let bytes = 0, text = '';
    const fail = error => { socket.destroy(); reject(error); };
    socket.setTimeout(30000, () => fail(Error('编辑器回执超时，请核对当前文稿。')));
    socket.setEncoding('utf8');
    socket.on('error', fail);
    socket.on('end', () => reject(Error('WordCraft 已关闭。')));
    socket.on('connect', () => socket.write(JSON.stringify({id:1,key,method:'engine.execute',params:{command,params,doc}})+'\n'));
    socket.on('data', chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 16 * 1024 * 1024) return fail(Error('WordCraft 回执过大。'));
      text += chunk;
      const end = text.indexOf('\n');
      if (end < 0) return;
      socket.destroy();
      try {
        const reply = JSON.parse(text.slice(0,end));
        if (!reply.ok) throw Error(reply.error || 'WordCraft 操作未完成。');
        resolve(reply.result);
      } catch (error) { reject(error); }
    });
  });
}
