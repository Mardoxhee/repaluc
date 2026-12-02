const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { readDraft, saveDraft, saveOrReuseUploadVariant } = require('../app/capture-telephone/captureDraft.ts');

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

test('a retry reuses a fitting variant and never replaces a newer revision', async t => {
  const draft = { id: 'capture', revision: 'v1', expiresAt: 2000 };
  const first = new Blob(['accepted']);
  const proposed = new Blob(['another']);
  const source = { result: { ...draft, encrypted: new Blob(['original']) } };
  const stored = { result: { revision: draft.revision, encrypted: first } };
  const put = t.mock.fn();
  const store = {
    index: () => ({ openKeyCursor: () => ({}) }),
    get: key => Array.isArray(key) ? stored : source,
    put,
  };
  const tx = { objectStore: () => store };
  const db = { transaction: () => tx, close() {} };
  const open = { result: db };
  global.indexedDB = { open: () => open };
  global.IDBKeyRange = { upperBound: value => value };
  t.after(() => { delete global.indexedDB; delete global.IDBKeyRange; });

  async function commit(limit) {
    const promise = saveOrReuseUploadVariant(draft, proposed, limit);
    open.onsuccess();
    await new Promise(resolve => setImmediate(resolve));
    stored.onsuccess();
    tx.oncomplete();
    return promise;
  }
  assert.equal(await commit(8), first);
  assert.equal(put.mock.callCount(), 0);
  assert.equal(await commit(7), proposed);
  assert.deepEqual(put.mock.calls[0].arguments, [{
    id: ['transfert', draft.id], revision: 'v1', expiresAt: 2000, encrypted: proposed,
  }]);
  source.result.revision = 'v2';
  await assert.rejects(commit(8), /photo a changé/);
  assert.equal(put.mock.callCount(), 1);
});

test('a reduced transfer can fall back to the current tab when the optional store stays unavailable', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const open = { result: { close: t.mock.fn() } };
  global.indexedDB = { open: () => open };
  t.after(() => { delete global.indexedDB; });
  const write = saveOrReuseUploadVariant({ id: 'capture', revision: 'v1' }, new Blob(['copy']), 20);
  const rejected = assert.rejects(write, /stockage du téléphone ne répond pas/);
  t.mock.timers.tick(2001);
  await rejected;
  open.onsuccess();
  assert.equal(open.result.close.mock.callCount(), 1);
});
