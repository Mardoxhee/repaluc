const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const api = require('../app/reparations/services/pecmuWorkflowApi.ts');

test('a consent correction preserves the doctor unless the entered name changes', () => {
  const consent = { id: 52, consentType: 'PSYCHOLOGICAL_ACT', consentDate: '2026-11-20T00:00:00.000Z', consentStatus: 'SIGNED', agent: 'Agent initial', notes: 'Rectifier' };
  const form = { consentType: 'PSYCHOLOGICAL_ACT', consentDate: '2026-11-20', agent: consent.agent, notes: null };
  assert.deepEqual(api.changedConsentFields(consent, form), { notes: null });
  assert.deepEqual(api.changedConsentFields(consent, { ...form, consentType: 'REFUSAL', notes: 'Rectifier' }), { consentType: 'REFUSAL', consentStatus: 'REFUSED' });
  assert.deepEqual(api.changedConsentFields(consent, { agent: '  Docteure du pool  ' }), { agent: 'Docteure du pool' });
  assert.deepEqual(api.changedConsentFields({ ...consent, agent: null }, { notes: 'Correction' }), { notes: 'Correction' });
  assert.deepEqual(api.changedConsentFields({ ...consent, agent: null }, { agent: 'Docteure du pool' }), { agent: 'Docteure du pool' });
});

test('an older care episode can correct or clear a field without rewriting its outcome or unrelated fields', () => {
  const episode = { id: 4, fichePecmuId: 8, previousCareId: 1, diagnosis: ['A', 'B'], outcome: 'TRANSFERRED', cout: '34.00', outcomeDate: '2026-10-05T00:00:00.000Z', appointmentDate2: '2026-10-01', observation: null };
  const changes = api.changedCareFields(episode, { diagnosis: 'A\nB', cout: 34, outcome: 'TRANSFERRED', outcomeDate: '2026-10-05', appointmentDate2: null, observation: '', treatingDoctorName: 'Médecin' });
  assert.deepEqual(changes, { appointmentDate2: null, treatingDoctorName: 'Médecin' });
});

test('orientation options include saved objects and historical codes after reopening', () => {
  assert.deepEqual([...api.savedOrientationOptions(['COMPENSATION', { type: 'ECONOMIC_POOL', label: 'Pool économique' }, 'ANCIEN', 'ANCIEN'])], [
    ['COMPENSATION', 'COMPENSATION'], ['ECONOMIC_POOL', 'Pool économique'], ['ANCIEN', 'ANCIEN'],
  ]);
});

test('a psychological correction targets its own stable id and propagates server refusals', async () => {
  for (const collection of ['therapy-sessions', 'home-visits']) {
    const payload = collection === 'home-visits'
      ? { date: '2026-11-27', observations: 'Visite corrigée' }
      : { date: '2026-11-27', therapy: 'Entretien', notes: '' };
    let count = 0;
    const error = new api.PecmuApiError(403, 'INSUFFICIENT_PERMISSIONS', 'Accès refusé');
    await assert.rejects(api.updatePsychologicalEntry(async (path, options) => {
      count++;
      assert.equal(path, `/prise-en-charge-psychologique-pecmu/9/${collection}/16`);
      assert.equal(options.method, 'PUT');
      assert.deepEqual(JSON.parse(options.body), payload);
      throw error;
    }, 9, collection, 16, payload), error);
    assert.equal(count, 1);
  }
});
