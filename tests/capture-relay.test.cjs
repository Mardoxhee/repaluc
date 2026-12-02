const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { mkdtemp, readFile, readdir, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);

const { POST } = require('../app/api/capture-telephone/route.ts');
const handlers = require('../app/api/capture-telephone/[id]/route.ts');
const base = 'https://capture.test/api/capture-telephone';
const small = Buffer.alloc(64, 91);

async function fixture(t, upstream) {
  const dir = await mkdtemp(join(tmpdir(), 'repaluc-capture-test-'));
  const oldDir = process.env.CAPTURE_RELAY_DIR;
  const oldBase = process.env.NEXT_PUBLIC_API_BASE_URL;
  process.env.CAPTURE_RELAY_DIR = dir;
  process.env.NEXT_PUBLIC_API_BASE_URL = 'https://upstream.test';
  t.after(async () => {
    if (oldDir === undefined) delete process.env.CAPTURE_RELAY_DIR;
    else process.env.CAPTURE_RELAY_DIR = oldDir;
    if (oldBase === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
    else process.env.NEXT_PUBLIC_API_BASE_URL = oldBase;
    await rm(dir, { recursive: true, force: true });
  });
  t.mock.method(global, 'fetch', upstream || (async (url, init) => {
    assert.equal(url, 'https://upstream.test/victime/42');
    assert.equal(init.headers.Authorization, 'Bearer operator');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    return Response.json({ data: { id: 42 } });
  }));
  return dir;
}

function create(body = { victimId: 42, kind: 'portrait' }, token = 'operator') {
  return POST(new Request(base, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }));
}

async function session(kind = 'portrait') {
  const res = await create({ kind, victimId: 42 });
  assert.equal(res.status, 201);
  assert.match(res.headers.get('cache-control'), /no-store/);
  return res.json();
}

function access(id, token, method = 'GET', { body, file, type = 'application/octet-stream' } = {}) {
  const url = base + '/' + id + (file ? '?file=1' : '');
  return handlers[method](new Request(url, {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': type }, body,
    ...(body instanceof ReadableStream && { duplex: 'half' }),
  }), { params: Promise.resolve({ id }) });
}

function streamUpload(id, token) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  return {
    result: access(id, token, 'PUT', { body: readable }),
    async chunk(value) {
      await writer.write(value);
      await new Promise(resolve => setImmediate(resolve));
    },
    close: () => writer.close(),
  };
}

test('dossier vérifié sur le serveur, rôles distincts, métadonnées privées', async t => {
  const dir = await fixture(t);
  const { id, phoneToken, desktopToken, expiresAt } = await session('identity');
  assert.notEqual(phoneToken, desktopToken);
  assert.ok(expiresAt > Date.now());
  const meta = await readFile(join(dir, id, 'meta'), 'utf8');
  for (const secret of [phoneToken, desktopToken, 'operator', 'victimId']) assert.ok(!meta.includes(secret));
  assert.equal((await stat(join(dir, id, 'meta'))).mode & 0o777, 0o600);
  for (const [token, method, options] of [
    ['invalid', 'GET', {}], [phoneToken, 'GET', { file: true }],
    [desktopToken, 'PUT', { body: small }], [phoneToken, 'PATCH', {}], [phoneToken, 'DELETE', {}],
  ]) assert.equal((await access(id, token, method, options)).status, 403);
  const desktopStatus = async () => (await access(id, desktopToken)).json();
  assert.deepEqual(await desktopStatus(), { kind: 'identity', state: 'waiting', expiresAt, phoneConnected: false });
  const scans = await Promise.all([access(id, phoneToken), access(id, phoneToken)]);
  for (const response of scans) {
    assert.deepEqual(await response.json(), { kind: 'identity', state: 'waiting', expiresAt, phoneConnected: true });
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  assert.equal((await desktopStatus()).phoneConnected, true);
  assert.equal((await access(id, desktopToken, 'PATCH')).status, 409);
  assert.equal((await access(id, desktopToken, 'GET', { file: true })).status, 409);
});

test('aucune session si le backend refuse ou retourne un autre dossier', async t => {
  let response = () => Response.json({ id: 1 });
  const dir = await fixture(t, async () => response());
  assert.equal((await create()).status, 403);
  response = () => new Response(null, { status: 401 });
  assert.equal((await create()).status, 401);
  response = () => { throw new Error('offline'); };
  assert.equal((await create()).status, 503);
  assert.equal((await create({ victimId: 42, kind: 'other' })).status, 400);
  assert.equal((await create({ victimId: '42', kind: 'portrait' })).status, 400);
  assert.equal((await POST(new Request(base, { method: 'POST' }))).status, 401);
  assert.deepEqual(await readdir(dir), []);
});

test('un seul transfert concurrent gagne, un retry est idempotent même après confirmation', async t => {
  const dir = await fixture(t);
  const { id, phoneToken, desktopToken } = await session();
  const options = [small, Buffer.alloc(90, 83)];
  const outcomes = await Promise.all(options.map(body => access(id, phoneToken, 'PUT', { body })));
  assert.deepEqual(outcomes.map(x => x.status).sort(), [200, 409]);
  const winner = outcomes.findIndex(x => x.status === 200);
  const payload = options[winner];
  const upload = () => access(id, phoneToken, 'PUT', { body: payload });
  assert.equal((await (await upload()).json()).state, 'uploaded');
  const bytes = await access(id, desktopToken, 'GET', { file: true });
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), payload);
  const acknowledgments = await Promise.all([access(id, desktopToken, 'PATCH'), access(id, desktopToken, 'PATCH')]);
  for (const response of acknowledgments) assert.equal((await response.json()).state, 'received');
  assert.equal((await access(id, desktopToken, 'DELETE')).status, 204);
  assert.equal((await (await upload()).json()).state, 'received');
  assert.equal((await access(id, phoneToken, 'PUT', { body: options[1 - winner] })).status, 409);
  assert.equal((await (await access(id, phoneToken)).json()).state, 'received');
  assert.equal((await access(id, desktopToken, 'GET', { file: true })).status, 410);
  assert.deepEqual((await readdir(join(dir, id))).sort(), ['meta', 'phone-connected', 'terminal']);
});

test('seul le téléphone peut lire l’empreinte de la photo confirmée par le PC', async t => {
  await fixture(t);
  const { id, phoneToken, desktopToken } = await session();
  const phoneStatus = async () => (await access(id, phoneToken)).json();
  const expected = createHash('sha256').update(small).digest('hex');
  assert.equal((await phoneStatus()).receivedDigest, undefined);
  assert.equal((await access(id, phoneToken, 'PUT', { body: small })).status, 200);
  assert.equal((await phoneStatus()).receivedDigest, undefined);
  assert.equal((await (await access(id, desktopToken, 'PATCH')).json()).receivedDigest, undefined);
  assert.equal((await phoneStatus()).receivedDigest, expected);
  assert.equal((await (await access(id, desktopToken)).json()).receivedDigest, undefined);
  assert.equal((await (await access(id, phoneToken, 'PUT', { body: small })).json()).receivedDigest, undefined);
  const cancelled = await session();
  await access(cancelled.id, cancelled.desktopToken, 'DELETE');
  const response = await access(cancelled.id, cancelled.phoneToken);
  assert.equal(response.status, 410);
  assert.equal((await response.json()).receivedDigest, undefined);
});

test('annulation, expiration et bornes du transfert sont appliquées par le serveur', async t => {
  const dir = await fixture(t);
  const { id, phoneToken, desktopToken, expiresAt } = await session();
  assert.equal((await access(id, phoneToken, 'PUT', { type: 'image/jpeg', body: small })).status, 415);
  assert.equal((await access(id, phoneToken, 'PUT', { body: Buffer.alloc(28) })).status, 400);
  assert.equal((await access(id, phoneToken, 'PUT', { body: Buffer.alloc(8 * 1024 * 1024 + 29) })).status, 413);
  assert.equal((await access(id, desktopToken, 'DELETE')).status, 204);
  assert.equal((await access(id, desktopToken, 'DELETE')).status, 204);
  assert.equal((await access(id, phoneToken, 'PUT', { body: small })).status, 410);
  const later = await session();
  t.mock.method(Date, 'now', () => expiresAt + 60_000);
  assert.equal((await access(later.id, later.desktopToken)).status, 410);
  assert.equal((await access(later.id, later.phoneToken, 'PUT', { body: small })).status, 410);
  await session();
  assert.ok(!(await readdir(dir)).includes(later.id));
});

test('quota de créations concurrentes par opérateur', async t => {
  await fixture(t);
  const outcomes = await Promise.all(Array.from({ length: 14 }, () => create()));
  assert.equal(outcomes.filter(r => r.status === 201).length, 12);
  assert.equal(outcomes.filter(r => r.status === 429).length, 2);
});

test('un envoi lent qui progresse au-delà de 60 secondes arrive en entier', async t => {
  await fixture(t);
  const { id, phoneToken, desktopToken } = await session();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const upload = streamUpload(id, phoneToken);
  await upload.chunk(small);
  t.mock.timers.tick(40_000);
  await upload.chunk(small);
  t.mock.timers.tick(40_000);
  await upload.close();
  assert.equal((await upload.result).status, 200);
  const bytes = await access(id, desktopToken, 'GET', { file: true });
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), Buffer.concat([small, small]));
});

test('60 secondes sans octet reçu libèrent le transfert pour une nouvelle tentative', async t => {
  await fixture(t);
  const { id, phoneToken, desktopToken } = await session();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const upload = streamUpload(id, phoneToken);
  await upload.chunk(small);
  t.mock.timers.tick(59_000);
  await upload.chunk(Buffer.alloc(0));
  t.mock.timers.tick(1_000);
  assert.equal((await upload.result).status, 408);
  assert.equal((await (await access(id, desktopToken)).json()).state, 'waiting');
  assert.equal((await access(id, phoneToken, 'PUT', { body: small })).status, 200);
});

test('la progression du transfert ne prolonge pas la validité du QR', async t => {
  const dir = await fixture(t);
  const { id, phoneToken, expiresAt } = await session();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: expiresAt - 3000 });
  const upload = streamUpload(id, phoneToken);
  await upload.chunk(small);
  t.mock.timers.tick(2000);
  await upload.chunk(small);
  t.mock.timers.tick(1000);
  assert.equal((await upload.result).status, 410);
  assert.ok(!(await readdir(join(dir, id))).includes('photo'));
});
