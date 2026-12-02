import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

test('registering the installed client on the ordinary DSH screen does not open a project or warm Word', async t => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  const require = createRequire(new URL('../_scratch/tmp/ui-deps/package.json', import.meta.url));
  let plugin;
  const window = { __ModuleLoader__: { load: entry => { plugin = entry.factory(require); } } };
  Function('window', source)(window);
  const requests = [], disposers = [];
  const fields = { localStorage: { getItem: () => null, setItem() {} }, location: { origin: 'http://localhost' }, fetch: async url => { requests.push(String(url)); return Response.json({ projects: [] }); } };
  for (const [key, value] of Object.entries(fields)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const stop = () => {};
  t.after(() => disposers.reverse().forEach(dispose => dispose()));
  plugin.apply({ effect: start => { const dispose = start(); if (typeof dispose === 'function') disposers.push(dispose); }, inject() {}, slots: { inject: stop }, layout: { panelInfo: { getSnapshot: () => ({ activePanelId: null }), subscribe: () => stop } } });
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.deepEqual(requests.filter(url => !url.endsWith('/host-status')), []);
});
