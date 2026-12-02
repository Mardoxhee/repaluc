const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { newCaptureKey, encryptCapture, decryptCapture, matchesReceivedPhoto } = require('../app/utils/phoneCapture.ts');

test('the desktop recovers the original image type and bytes only with the scanned key', async () => {
  const key = newCaptureKey();
  const image = new Blob([Uint8Array.from([255, 216, 255, 224, 0, 77])]);
  const envelope = await encryptCapture(image, key);
  const duplicate = await encryptCapture(image, key);
  assert.equal(envelope.type, 'application/octet-stream');
  assert.equal(envelope.size, image.size + 28);
  assert.notDeepEqual(await envelope.arrayBuffer(), await duplicate.arrayBuffer());
  await assert.rejects(decryptCapture(envelope, newCaptureKey()));
  const edited = new Uint8Array(await envelope.arrayBuffer());
  edited[15] ^= 1;
  await assert.rejects(decryptCapture(new Blob([edited]), key));
  const recovered = await decryptCapture(envelope, key);
  assert.equal(recovered.type, 'image/jpeg');
  assert.deepEqual(await recovered.arrayBuffer(), await image.arrayBuffer());
});

test('rejects non-photo content, empty photos and oversized ciphertext', async () => {
  const key = newCaptureKey();
  await assert.rejects(encryptCapture(new Blob(), key));
  const text = await encryptCapture(new Blob(['example, not an image']), key);
  await assert.rejects(decryptCapture(text, key));
  await assert.rejects(decryptCapture(new Blob([new Uint8Array(8 * 1024 * 1024 + 29)]), key));
});

test('a restored draft can recognize the PC receipt only for the submitted ciphertext', async () => {
  const { createHash } = require('node:crypto');
  const key = newCaptureKey();
  const image = new Blob([new Uint8Array([255, 216, 255, 224])]);
  const sent = await encryptCapture(image, key);
  const replacement = await encryptCapture(image, key);
  const receipt = createHash('sha256').update(new Uint8Array(await sent.arrayBuffer())).digest('hex');
  assert.equal(await matchesReceivedPhoto(sent, receipt), true);
  assert.equal(await matchesReceivedPhoto(replacement, receipt), false);
});
