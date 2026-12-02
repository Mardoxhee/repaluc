const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, path) => module._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, path);

const { uploadPhoneCapture } = require('../app/utils/phoneCapture.ts');
const photo = new Blob([new Uint8Array(100)]);

function simulateUpload(t) {
  let request;
  const original = global.XMLHttpRequest;
  global.XMLHttpRequest = class {
    upload = {};
    headers = {};
    constructor() { request = this; }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    send(bytes) { this.body = bytes; }
    abort() { this.aborted = true; this.onabort(); }
    respond(status, response) { this.status = status; this.response = response; this.onload(); }
  };
  t.after(() => {
    if (original === undefined) delete global.XMLHttpRequest;
    else global.XMLHttpRequest = original;
  });
  return () => request;
}

test('keeps an active upload alive and waits for an affirmative relay response after the last byte', async t => {
  const latestRequest = simulateUpload(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  let accepted = false;
  const uploading = uploadPhoneCapture('test-id', 'phone', photo, (n, total) => events.push([n, total]))
    .then(() => { accepted = true; });
  const request = latestRequest();
  assert.equal(request.method, 'PUT');
  assert.equal(request.url, '/api/capture-telephone/test-id');
  assert.equal(request.headers.Authorization, 'Bearer phone');
  assert.equal(request.body, photo);
  t.mock.timers.tick(40_000);
  request.upload.onprogress({ loaded: 50 });
  t.mock.timers.tick(40_000);
  request.upload.onload();
  await Promise.resolve();
  assert.equal(accepted, false);
  assert.deepEqual(events, [[0, 100], [50, 100], [100, 100]]);
  request.respond(200, { state: 'uploaded' });
  await uploading;
});

test('reports a stalled upload or missing receipt and permits retrying identical ciphertext', async t => {
  const latestRequest = simulateUpload(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [complete, message] of [[false, /une minute/], [true, /confirmé/]]) {
    const uploading = uploadPhoneCapture('test-id', 'phone', photo, () => {});
    const request = latestRequest();
    assert.equal(request.body, photo);
    if (complete) request.upload.onload();
    t.mock.timers.tick(60_000);
    await assert.rejects(uploading, message);
    assert.equal(request.aborted, true);
  }
});

test('reports the HTTP size limit even for an HTML proxy error, and rejects unexpected success responses', async t => {
  const latestRequest = simulateUpload(t);
  const upload = () => uploadPhoneCapture('test-id', 'phone', photo, () => {});
  const first = upload();
  latestRequest().respond(413, null);
  await assert.rejects(first, error => error.status === 413 && error.message.includes('413'));
  const retry = upload();
  latestRequest().respond(200, {});
  await assert.rejects(retry, /réponse inattendue/);
});

const transport = require('../app/utils/phoneCapture.ts');
const { sendPhotoWithSizeRecovery } = require('../app/capture-telephone/sendPhoto.ts');
const sizeError = () => Object.assign(new Error('too large'), { status: 413 });

test('a size rejection while waiting automatically retries the same selection with a measured smaller body', async t => {
  const initial = new Blob([new Uint8Array(512)]);
  const smaller = new Blob([new Uint8Array(240)]);
  const attempts = [];
  t.mock.method(transport, 'readCaptureStatus', async () => ({ state: 'waiting' }));
  t.mock.method(transport, 'uploadPhoneCapture', async (_id, _token, body) => {
    attempts.push(body);
    if (body === initial) throw sizeError();
  });
  const result = await sendPhotoWithSizeRecovery('id', 'phone', initial, () => {}, async limit => {
    assert.equal(limit, 256);
    return smaller;
  });
  assert.equal(result, 'accepted');
  assert.deepEqual(attempts, [initial, smaller]);
});

test('an ambiguous upload or an already occupied relay never changes the ciphertext', async t => {
  const upload = t.mock.method(transport, 'uploadPhoneCapture', async () => { throw new Error('response lost'); });
  const check = t.mock.method(transport, 'readCaptureStatus', async () => ({ state: 'uploaded' }));
  const send = () => sendPhotoWithSizeRecovery('id', 'phone', photo, () => {}, () => assert.fail('must not recompress'));
  await assert.rejects(send(), /response lost/);
  assert.equal(check.mock.callCount(), 0);
  upload.mock.mockImplementation(async () => { throw sizeError(); });
  assert.deepEqual(await send(), { state: 'uploaded' });
});

test('a persistently rejecting proxy cannot trigger an endless series of lossy retries', async t => {
  const source = new Blob([new Uint8Array(8192)]);
  const put = t.mock.method(transport, 'uploadPhoneCapture', async () => { throw sizeError(); });
  t.mock.method(transport, 'readCaptureStatus', async () => ({ state: 'waiting' }));
  await assert.rejects(sendPhotoWithSizeRecovery('id', 'phone', source, () => {}, async limit => source.slice(0, limit)),
    error => error.status === 413);
  assert.equal(put.mock.callCount(), 5);
});
