const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);

const cache = require('../app/utils/pecmuDraftCache.ts');
const { getConsentDraftKey, readConsentDraft, saveConsentDraft, clearConsentDraft } = require('../app/utils/pecmuConsentDraft.ts');
const { getWorkflowDraftKey, readFormDraft, saveFormDraft, clearFormDraft } = require('../app/utils/pecmuFormDraftStorage.ts');

function session(t) {
  const items = { repaluc_auth: JSON.stringify({ username: 'agent.a' }), usr: JSON.stringify({ id: 1, username: 'agent.a' }) };
  global.localStorage = { getItem: key => items[key] ?? null };
  t.after(() => { delete global.localStorage; });
  return items;
}

function memoryStore(t, transactionError = () => null) {
  const records = new Map();
  const put = t.mock.fn(row => records.set(row.key, row));
  global.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
  t.after(() => { delete global.IDBKeyRange; });
  const inRange = range => [...records.keys()].filter(key => key >= range.lower && key <= range.upper);
  let previous = Promise.resolve();
  const db = {
    close() {},
    transaction(_store, mode) {
      const requests = [];
      const tx = { committed: false, commit() { this.committed = true; }, objectStore: () => ({
        get(key) {
          const request = {};
          requests.push(() => { request.result = records.get(key); request.onsuccess?.(); });
          return request;
        },
        getAll(range) {
          const request = {};
          requests.push(() => { request.result = inRange(range).map(key => records.get(key)); });
          return request;
        },
        put: row => requests.push(() => put(row)),
        delete: key => requests.push(() => {
          for (const item of typeof key === 'string' ? [key] : inRange(key)) records.delete(item);
        }),
      }) };
      previous = previous.then(() => {
        tx.error = transactionError(mode, tx);
        if (tx.error) { tx.onabort(); return; }
        while (requests.length) requests.shift()();
        tx.oncomplete();
      });
      return tx;
    },
  };
  t.mock.method(cache, 'openPecmuDraftDB', async () => db);
  t.after(() => db.onversionchange?.());
  return put;
}

test('different users, dossiers and consent corrections get independent drafts, including after an offline login', async t => {
  const items = session(t);
  memoryStore(t);
  const create = getConsentDraftKey(12);
  const edit = getConsentDraftKey(12, 31);
  const other = getConsentDraftKey(13);
  assert.equal(new Set([create, edit, other]).size, 3);
  await saveConsentDraft(edit, { values: { agent: 'Médecin A' } });
  const reading = readConsentDraft(edit);
  items.repaluc_auth = JSON.stringify({ username: 'agent.b' });
  assert.equal(await reading, null);
  assert.notEqual(edit, getConsentDraftKey(12, 31));
  assert.equal(await readConsentDraft(getConsentDraftKey(12, 31)), null);
  await assert.rejects(saveConsentDraft(edit, { values: { agent: 'Médecin B' } }));
  await assert.rejects(clearConsentDraft(edit));
  delete items.repaluc_auth;
  assert.equal(getConsentDraftKey(12), '');
  assert.equal(await readConsentDraft(''), null);
});

test('immediate navigation restores all patches and the original file, without rewriting the file on each edit', async t => {
  session(t);
  const put = memoryStore(t);
  const key = getConsentDraftKey(7);
  const pdf = new File(['%PDF-test'], 'acte.pdf', { type: 'application/pdf' });
  const writes = [
    saveConsentDraft(key, { file: pdf, values: { agent: 'Nom' } }),
    saveConsentDraft(key, { values: { notes: 'Observation' } }),
    saveConsentDraft(key, { createdConsentId: null }),
  ];
  const restored = await readConsentDraft(key);
  await Promise.all(writes);
  assert.deepEqual(restored.values, { agent: 'Nom', notes: 'Observation' });
  assert.equal(restored.file.name, 'acte.pdf');
  assert.equal(await restored.file.text(), '%PDF-test');
  assert.equal(restored.createdConsentId, null);
  assert.equal(put.mock.calls.filter(call => call.arguments[0].file).length, 1);

  await saveConsentDraft(key, { createdConsentId: 35 });
  await saveConsentDraft(key, { values: { notes: '' }, file: null });
  assert.deepEqual(await readConsentDraft(key), { values: { agent: 'Nom', notes: '' }, file: null, createdConsentId: 35 });
  const lastSave = saveConsentDraft(key, { values: { notes: 'Fin' }, file: pdf });
  const deletion = clearConsentDraft(key);
  assert.equal(await readConsentDraft(key), null);
  await Promise.all([lastSave, deletion]);
  await saveConsentDraft(key, { values: { notes: 'Nouvel acte' } });
  assert.deepEqual(await readConsentDraft(key), { values: { notes: 'Nouvel acte' }, file: null });
});

test('storage failures are surfaced and reopening or retrying uses the last committed draft', async t => {
  session(t);
  let full = false;
  memoryStore(t, mode => full && mode === 'readwrite' ? new DOMException('Espace insuffisant', 'QuotaExceededError') : null);
  const key = getConsentDraftKey(9, 4);
  cache.openPecmuDraftDB.mock.mockImplementationOnce(async () => { throw new Error('Stockage indisponible'); });
  await assert.rejects(readConsentDraft(key), /Stockage indisponible/);
  await saveConsentDraft(key, { values: { agent: 'Nom saisi' } });
  full = true;
  await assert.rejects(saveConsentDraft(key, { values: { agent: 'Correction' } }), { name: 'QuotaExceededError' });
  assert.equal((await readConsentDraft(key)).values.agent, 'Nom saisi');
  full = false;
  await saveConsentDraft(key, { values: { agent: 'Correction' } });
  assert.equal((await readConsentDraft(key)).values.agent, 'Correction');
});

test('workflow drafts restore related files and invoices independently for each step and child record', async t => {
  session(t);
  const put = memoryStore(t);
  const care = getWorkflowDraftKey(42, 'episode:1');
  const other = getWorkflowDraftKey(42, 'episode:2');
  const note = getWorkflowDraftKey(42, 'certification');
  const invoices = [new File(['1'], 'première.pdf'), new File(['2'], 'deuxième.pdf')];
  const report = new File(['rapport'], 'rapport.pdf');
  await saveFormDraft(care, { values: { complaint: 'A' }, files: { invoices, report } });
  await saveFormDraft(other, { values: { complaint: 'B' }, files: { report } });
  await saveFormDraft(note, { files: { file: report } });
  const writes = put.mock.calls.filter(call => call.arguments[0].file).length;
  await saveFormDraft(care, { values: { diagnosis: 'D' }, files: { report: null } });
  assert.equal(put.mock.calls.filter(call => call.arguments[0].file).length, writes);
  const edited = await readFormDraft(care);
  assert.deepEqual(edited.values, { complaint: 'A', diagnosis: 'D' });
  assert.deepEqual(edited.files.invoices.map(file => file.name), ['première.pdf', 'deuxième.pdf']);
  assert.equal(edited.files.report, undefined);
  await clearFormDraft(care);
  assert.equal(await readFormDraft(care), null);
  assert.deepEqual((await readFormDraft(other)).values, { complaint: 'B' });
  assert.equal((await readFormDraft(note)).files.file.name, 'rapport.pdf');
});

test('input and deletion are explicitly committed before the browser leaves the document', async t => {
  session(t);
  let unloaded = false;
  memoryStore(t, (mode, tx) => unloaded && mode === 'readwrite' && !tx.committed ? new Error('Document fermé') : null);
  const key = getWorkflowDraftKey(24, 'visite');
  await readFormDraft(key);
  const saves = Array.from({ length: 10 }, (_, index) => saveFormDraft(key, { values: { notes: String(index) } }));
  unloaded = true;
  await Promise.all(saves);
  assert.deepEqual((await readFormDraft(key)).values, { notes: '9' });
  await clearFormDraft(key);
  assert.equal(await readFormDraft(key), null);
});

test('a previous single-row consent draft can be read, corrected and cleared with its attachment', async t => {
  session(t);
  const seed = memoryStore(t);
  const key = getConsentDraftKey(24);
  seed({ key, data: { values: { agent: 'Ancien nom', notes: 'Conserver' }, createdConsentId: null } });
  seed({ key: key + ':file', file: new File(['document'], 'acte.pdf') });
  await saveConsentDraft(key, { values: { agent: 'Nom corrigé' }, createdConsentId: 31 });
  const draft = await readConsentDraft(key);
  assert.deepEqual(draft.values, { agent: 'Nom corrigé', notes: 'Conserver' });
  assert.equal(draft.createdConsentId, 31);
  assert.equal(draft.file.name, 'acte.pdf');
  await clearConsentDraft(key);
  assert.equal(await readConsentDraft(key), null);
});
