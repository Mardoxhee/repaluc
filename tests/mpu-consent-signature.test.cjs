const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.ts'] = require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText, filename);
const { SignaturesSection } = require('../app/reparations/components/contrat/SignaturesSection.tsx');
const { useContrat } = require('../app/reparations/components/contrat/useContrat.ts');
const cache = require('../app/utils/contractsCache.ts');
const currentUser = require('../app/utils/currentUser.ts');
const api = require('../app/utils/victimDocumentApi.ts');
const {
  getMpuConsentDocumentReference, getMpuSignerField, getMpuSignatureFileKey, resolveMpuSignatureUrl,
} = require('../app/utils/mpuConsentSignature.ts');

test('the FONAREV signature block shows the director on both queued and synchronized MPU acts', () => {
  const agent = { nomAgentFonarev: 'Agent de saisie', fonctionAgentFonarev: 'Chargée de protection' };
  const victim = { id: 42, nom: 'Bénéficiaire', mention: 'MPU' };
  function ConsentSignature(stored) {
    const form = useContrat(victim, true);
    return React.createElement(SignaturesSection, { victim, ...form, ...stored });
  }
  for (const stored of [{ existingContrat: agent }, { pendingOfflineContrat: { contractData: agent, createdAt: 100 } }]) {
    const html = renderToStaticMarkup(React.createElement(ConsentSignature, stored));
    assert.match(html, /Pour le FONAREV.*?value="Patrick FATA MAKUNGA".*?value="Directeur Général"/s);
    assert.doesNotMatch(html, /Agent de saisie|Chargée de protection/);
  }
});

test('saving the drawn signature queues the connected agent alongside the capture', async t => {
  const agent = { nomAgentFonarev: 'Agent de terrain', fonctionAgentFonarev: 'Assistante terrain' };
  t.mock.method(currentUser, 'getConnectedConsentAgent', () => agent);
  const save = t.mock.method(cache, 'savePendingContract', async entry => ({ ...entry, id: 1 }));
  t.mock.method(globalThis, 'setTimeout', () => 0);
  let form;
  function ConsentForm() {
    form = useContrat({ id: 42, nom: 'Bénéficiaire', mention: 'MPU' }, true);
    return null;
  }
  renderToStaticMarkup(React.createElement(ConsentForm));
  const drawing = 'data:image/png;base64,aW1hZ2U=';
  form.canvasRef.current = {
    width: 1, height: 1, toDataURL: () => drawing,
    getContext: () => ({ getImageData: () => ({ data: [0, 0, 0, 255] }) }),
  };
  assert.equal(await form.saveContract(), true);
  assert.equal(save.mock.callCount(), 1);
  const [entry] = save.mock.calls[0].arguments;
  assert.deepEqual(entry.consentAgent, agent);
  assert.equal(entry.signatureDataUrl, drawing);
  assert.equal(entry.targetType, 'consentement-mpu');
  assert.notEqual(entry.contractData.nomAgentFonarev, 'Patrick FATA MAKUNGA');
});

test('the consent signer determines the canonical field', () => {
  assert.equal(getMpuSignerField(false), 'signatureBeneficiaire');
  assert.equal(getMpuSignerField(true), 'signatureRepresentant');
});

test('only a permanent file key can be attached to the consent', () => {
  assert.equal(getMpuSignatureFileKey('signatures/stored.png'), 'signatures/stored.png');
  assert.equal(getMpuSignatureFileKey('https://legacy.test/minio/files/signatures/stored.png'), 'signatures/stored.png');
  for (const value of [null, '', 'SIG_ELEC', 'blob:local', 'data:image/png;base64,AQID',
    'https://storage.test/key?X-Amz-Signature=temporary']) {
    assert.equal(getMpuSignatureFileKey(value), '');
  }
});

test('a former attachment is recovered by act and capture, using its stored name', async t => {
  const list = t.mock.method(api, 'listVictimDocuments', async victimId => {
    assert.equal(victimId, 18);
    return api.normalizeVictimDocuments([
      { id: 1, label: 'Signature de l’acte de consentement MPU n°4 · ' + new Date(100).toISOString(), key: 'first.png' },
      { id: 2, label: 'Signature', originalName: 'signature_consentement_mpu_4_200.png', name: 'renamed.png' },
      { id: 3, label: 'Signature', originalName: 'signature_consentement_mpu_40_300.png', name: 'another-act.png' },
    ]);
  });
  assert.equal(await getMpuConsentDocumentReference(18, 4, 100), 'first.png');
  assert.equal(await getMpuConsentDocumentReference(18, 4), 'renamed.png');
  assert.equal(await getMpuConsentDocumentReference(18, 4, 300), '');
  assert.equal(await getMpuConsentDocumentReference(18, 8), '');
  assert.equal(list.mock.callCount(), 4);
});

test('reading a canonical filename requests a viewing URL for that file', async t => {
  const resolver = t.mock.method(api, 'getVictimFileUrl', async key => {
    assert.equal(key, 'signatures/current.png');
    return 'https://storage.test/short-lived';
  });
  assert.equal(await resolveMpuSignatureUrl('signatures/current.png'), 'https://storage.test/short-lived');
  assert.equal(resolver.mock.callCount(), 1);
});
