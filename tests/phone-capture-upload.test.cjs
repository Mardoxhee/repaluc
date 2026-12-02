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
