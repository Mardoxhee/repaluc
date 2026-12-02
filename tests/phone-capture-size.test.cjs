const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, path) => module._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, path);

const { preparePhoto, DEFAULT_PHOTO_WIRE_BYTES } = require('../app/capture-telephone/preparePhoto.ts');
const { encryptCapture, newCaptureKey } = require('../app/utils/phoneCapture.ts');

function imageEncoder(t, width, height, getBytes) {
  const originalImage = global.Image;
  const originalDocument = global.document;
  const passes = [];
  global.Image = class {
    naturalWidth = width;
    naturalHeight = height;
    set src(value) { queueMicrotask(() => this.onload?.()); }
    removeAttribute() {}
  };
  global.document = {
    createElement() {
      return {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toBlob(callback, type, quality) {
          const entry = { width: this.width, height: this.height, quality };
          passes.push(entry);
          callback(new Blob([new Uint8Array(getBytes(entry))], { type }));
        },
      };
    },
  };
  t.after(() => {
    if (originalDocument === undefined) delete global.document;
    else global.document = originalDocument;
    if (originalImage === undefined) delete global.Image;
    else global.Image = originalImage;
  });
  return passes;
}

test('keeps the first encoding when the encrypted body fits, including the last 28 bytes', async t => {
  const passes = imageEncoder(t, 600, 800, () => DEFAULT_PHOTO_WIRE_BYTES - 28);
  const photo = await preparePhoto(new Blob(['input']));
  const encrypted = await encryptCapture(photo, newCaptureKey());
  assert.equal(encrypted.size, DEFAULT_PHOTO_WIRE_BYTES);
  assert.deepEqual(passes, [{ width: 600, height: 800, quality: 0.88 }]);
});

test('reduces JPEG quality at the same resolution if the envelope would be too large', async t => {
  const passes = imageEncoder(t, 4000, 3000, ({ quality }) => quality > 0.8 ? 61000 - 27 : 58000);
  const photo = await preparePhoto(new Blob(['input']), 61000);
  assert.ok(photo.size + 28 <= 61000);
  assert.deepEqual(passes.map(p => [p.width, p.height]), [[2560, 1920], [2560, 1920]]);
});

test('reduces dimensions proportionally when JPEG quality alone cannot meet a lower transport limit', async t => {
  const passes = imageEncoder(t, 3200, 4800, ({ width, height, quality }) => Math.round(width * height * quality / 6));
  const photo = await preparePhoto(new Blob(['restored JPEG'], { type: 'image/jpeg' }), 160 * 1024);
  const encrypted = await encryptCapture(photo, newCaptureKey());
  assert.ok(encrypted.size <= 160 * 1024);
  const last = passes.at(-1);
  assert.ok(last.height < 2560 && last.height >= 1024);
  assert.ok(Math.abs(last.width - last.height * 2 / 3) <= 1);
});

test('fails at the detail floor instead of returning an oversized or unusably small picture', async t => {
  const passes = imageEncoder(t, 4096, 4096, () => 200000);
  await assert.rejects(preparePhoto(new Blob(['original']), 8192), /lisibles/);
  assert.equal(passes.at(-1).width, 1024);
  assert.ok(passes.length <= 6);
});
