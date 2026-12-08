const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { recoverPecmuEdits } = require('../app/reparations/pecmu/pecmuDraftRecovery.ts');
const { getPecmuDraftKey } = require('../app/utils/pecmuDraftCache.ts');
const baseline = (values, violations = [], date = '') => JSON.stringify([values, [], violations, '', false, 'date', date, '', '']);

test('resuming local changes keeps server-only edits and identifies an overlapping correction', () => {
  const original = { local: 'A', remote: 'A', both: 'A' };
  const current = { ...original, remote: 'B', both: 'C', newField: 'D' };
  const saved = { serverBaseline: baseline(original, [], '2025-02-01'), alertValues: { ...original, local: '', both: 'D' },
    selectedViolations: ['A'], incidentDate: '2025-02-01' };
  const { recovered, conflicts } = recoverPecmuEdits(saved, baseline(current, [], '2025-03-01'));
  assert.deepEqual(recovered.alertValues, { local: '', remote: 'B', both: 'D', newField: 'D' });
  assert.deepEqual(recovered.selectedViolations, ['A']);
  assert.equal(recovered.incidentDate, '2025-03-01');
  assert.deepEqual(conflicts, ['both']);
  assert.deepEqual(saved.alertValues, { local: '', remote: 'A', both: 'D' });
});

test('older snapshots without a usable baseline never apply conflicting values silently', () => {
  const { recovered, conflicts } = recoverPecmuEdits({ serverBaseline: '{', alertValues: { local: 'local' } },
    baseline({ local: 'server', other: 'new' }));
  assert.deepEqual(recovered.alertValues, { local: 'local', other: 'new' });
  assert.deepEqual(conflicts, ['local']);
});

test('draft keys isolate edits, new forms, victims and signed-in users', () => {
  let id = 12;
  global.localStorage = { getItem: key => key === 'usr' ? JSON.stringify({ id }) : null };
  try {
    const keys = [getPecmuDraftKey('edit', 5), getPecmuDraftKey('alert', 5), getPecmuDraftKey('edit', 6), getPecmuDraftKey('alert')];
    id = 13;
    keys.push(getPecmuDraftKey('edit', 5));
    assert.equal(new Set(keys).size, keys.length);
  } finally { delete global.localStorage; }
});

test('an offline F2 login cannot open the previous profile’s draft', t => {
  const items = { usr: JSON.stringify({ id: 12, username: 'agent.a' }), repaluc_auth: JSON.stringify({ username: 'Agent.A' }) };
  global.localStorage = { getItem: key => items[key] ?? null };
  t.after(() => { delete global.localStorage; });
  assert.equal(getPecmuDraftKey('edit', 5), 'alert:12:edit:5');
  items.repaluc_auth = JSON.stringify({ username: 'Agent.B' });
  assert.equal(getPecmuDraftKey('edit', 5), 'alert:Agent.B:edit:5');
});
