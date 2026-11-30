const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);

const auth = require('../app/utils/authFetch.ts');
const cache = require('../app/utils/victimUpdatesCache.ts');
const victims = require('../app/utils/victimsCache.ts');
const { campDetailsFromVariables } = require('../app/utils/campDetails.ts');
const { syncPendingVictimUpdates } = require('../app/utils/victimUpdatesSyncService.ts');

test('the camp form reads imported shelter fields and keeps numeric zero and explicit clears', () => {
  const details = campDetailsFromVariables({ 'NOM ABRI': 'Ancien abri', 'NUMÉRO ABRI': 10, nomAbris: '', nombreEnfants: 0 });
  assert.equal(details.nomAbris, '');
  assert.equal(details.numeroAbris, '10');
  assert.equal(details.nombreEnfants, '0');
});

test('a camp change stays queued until the server confirms it and preserves other household fields', async t => {
  let queued = [{ id: 1, victimId: 81, createdAt: 100, payload: { variablesSpecifiques: { nomAbris: 'Nouvel abri' } } }];
  const server = { id: 81, variablesSpecifiques: { CAMP: 'Camp exemple', nomAbris: 'Ancien abri', nombreEnfants: '2' } };
  const sent = [];
  let reject = true;
  let persist = false;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(auth, 'getAuthToken', () => 'test-local');
  t.mock.method(victims, 'isOnline', () => true);
  t.mock.method(cache, 'getAllPendingVictimUpdates', async () => structuredClone(queued));
  t.mock.method(cache, 'deletePendingVictimUpdate', async id => { queued = queued.filter(item => item.id !== id); });
  t.mock.method(auth, 'authenticatedFetch', async (url, options = {}) => {
    assert.equal(new URL(url).pathname, '/victime/81');
    if (!options.method || options.method === 'GET') {
      assert.equal(options.cache, 'no-store');
      return Response.json({ data: server });
    }
    assert.equal(options.method, 'PATCH');
    const payload = JSON.parse(options.body);
    sent.push(payload);
    if (reject) return Response.json({ message: 'Session de test refusée' }, { status: 403 });
    if (persist) Object.assign(server, payload);
    return new Response(null, { status: 204 });
  });

  assert.equal((await syncPendingVictimUpdates()).failed, 1);
  assert.equal(queued.length, 1);
  reject = false;
  assert.equal((await syncPendingVictimUpdates()).failed, 1, 'a 204 followed by the old values must stay pending');
  assert.equal(queued.length, 1);

  server.variablesSpecifiques.nombreEnfants = '3'; // A separate server edit before the next manual attempt.
  persist = true;
  assert.equal((await syncPendingVictimUpdates()).synced, 1);
  assert.equal(queued.length, 0);
  assert.equal(sent.length, 3);
  assert.deepEqual(server.variablesSpecifiques, { CAMP: 'Camp exemple', nomAbris: 'Nouvel abri', nombreEnfants: '3' });
});

test('camp edits for the same victim cannot overtake a failed edit in the queue', async t => {
  const entry = (id, victimId, nomAbris) => ({ id, victimId, createdAt: id, payload: { variablesSpecifiques: { nomAbris } } });
  let queue = [entry(1, 81, 'Abri A'), entry(2, 81, 'Abri B'), entry(3, 82, 'Abri C')];
  const sent = [];
  const variables = { 81: {}, 82: {} };
  let failFirst = true;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(auth, 'getAuthToken', () => 'test-local');
  t.mock.method(victims, 'isOnline', () => true);
  t.mock.method(cache, 'getAllPendingVictimUpdates', async () => structuredClone(queue));
  t.mock.method(cache, 'deletePendingVictimUpdate', async id => { queue = queue.filter(item => item.id !== id); });
  t.mock.method(auth, 'authenticatedFetch', async (url, options = {}) => {
    const victimId = Number(new URL(url).pathname.split('/').pop());
    if (!options.method || options.method === 'GET') return Response.json({ id: victimId, variablesSpecifiques: variables[victimId] });
    const values = JSON.parse(options.body).variablesSpecifiques;
    sent.push(values.nomAbris);
    if (failFirst && victimId === 81) return Response.json({ message: 'Reprise nécessaire' }, { status: 503 });
    variables[victimId] = values;
    return new Response(null, { status: 204 });
  });

  assert.deepEqual(await syncPendingVictimUpdates(), { synced: 1, failed: 1, skipped: 1 });
  assert.deepEqual(sent, ['Abri A', 'Abri C']);
  assert.deepEqual(queue.map(item => item.id), [1, 2]);
  failFirst = false;
  assert.deepEqual(await syncPendingVictimUpdates(), { synced: 2, failed: 0, skipped: 0 });
  assert.equal(variables[81].nomAbris, 'Abri B');
});
