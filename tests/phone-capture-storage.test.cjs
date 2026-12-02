const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { readDraft, saveDraft } = require('../app/capture-telephone/captureDraft.ts');

test('a blocked camera draft database fails visibly and closes a late connection', async t => {
  const request = { result: { close: t.mock.fn() } };
  global.indexedDB = { open: () => request };
  t.after(() => { delete global.indexedDB; });
  const read = readDraft('phone-test');
  request.onblocked();
  await assert.rejects(read, /stockage du téléphone ne répond pas/);
  request.onsuccess();
  assert.equal(request.result.close.mock.callCount(), 1);
});

test('an uncommitted initial photo save aborts instead of overwriting a subsequent capture', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = { index: () => ({ openKeyCursor: () => ({}) }), put: () => ({}), delete: () => ({}) };
  const tx = { objectStore: () => store, abort: t.mock.fn() };
  const db = { transaction: () => tx, close: t.mock.fn() };
  const request = { result: db };
  global.indexedDB = { open: () => request };
  global.IDBKeyRange = { upperBound: value => value };
  t.after(() => { delete global.indexedDB; delete global.IDBKeyRange; });
  const write = saveDraft({ id: 'phone-test', encrypted: new Blob(['test']) });
  request.onsuccess();
  await new Promise(resolve => setImmediate(resolve));
  const rejection = assert.rejects(write, /stockage du téléphone ne répond pas/);
  t.mock.timers.tick(15_001);
  await rejection;
  assert.equal(tx.abort.mock.callCount(), 1);
  assert.equal(db.close.mock.callCount(), 1);
});
