const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { getPecmuSupervisorSession, loadPecmuOpsAgents } = require('../app/reparations/services/pecmuManagementAccess.ts');

const role = { role: { role: ' Superviseur ' } };
const fonops = { application: { application: 'FONOPS', status: true }, autorisation: [role] };
function storage(overrides = {}) {
  const state = {
    token: 'test-token', usr: { id: 32, username: 'user-32', email: 'agent@example.test' },
    repaluc_auth: { username: ' USER-32 ' }, auth: [fonops], ...overrides,
  };
  return { getItem: key => state[key] == null ? null : typeof state[key] === 'string' ? state[key] : JSON.stringify(state[key]) };
}

test('identifies only the supervisor grant for FONOPS on the current SSO account', () => {
  assert.equal(getPecmuSupervisorSession(storage()), 'id:32');
  assert.equal(getPecmuSupervisorSession(storage({ auth: { user: { id: 32 }, authorisation: [role] } })), 'id:32');
  assert.equal(getPecmuSupervisorSession(storage({ auth: [role] })), 'id:32');
  assert.equal(getPecmuSupervisorSession(storage({ auth: [fonops, { application: 'E-ADMIN', autorisation: [role] }] })), 'id:32');
  assert.equal(getPecmuSupervisorSession(storage({ auth: [{ application: 'E-ADMIN', autorisation: [role] }] })), null);
  assert.equal(getPecmuSupervisorSession(storage({ auth: { ...fonops, application: { application: 'FONOPS', status: false } } })), null);
  assert.equal(getPecmuSupervisorSession(storage({ auth: { user: { id: 33 }, autorisation: [role] } })), null);
  assert.equal(getPecmuSupervisorSession(storage({ usr: { username: 'user-32' } })), 'user:user-32');
});

test('stale and missing sessions, a job title, module, privilege or similarly named role do not grant supervisor access', () => {
  for (const invalid of [
    { token: '' }, { usr: null }, { auth: null }, { auth: 'bad json' },
    { repaluc_auth: { username: 'another-offline-user' } },
    { usr: { username: 'user-32', fonction: { libelle: 'SUPERVISEUR' } }, auth: [] },
    { auth: [{ role: { role: 'OPS', privileges: [{ privilege: 'SUPERVISEUR' }] }, module: { module: 'SUPERVISEUR' } }] },
    { auth: [{ role: { role: 'SUPERVISEUR ADJOINT' } }] }, { auth: [{ ...role, deletedAt: '2026-01-01' }] },
  ]) assert.equal(getPecmuSupervisorSession(storage(invalid)), null);
});

test('requests the full role-filtered OPS directory once, retaining canonical SSO IDs and display labels', async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = await loadPecmuOpsAgents(async (path, options) => {
    calls++;
    assert.equal(path, '/fiche-pecmu/supervision/agents');
    assert.equal(options.signal, controller.signal);
    return [
      { id: '042', prenom: '  Zola ', nom: 'Nom', postnom: 'Deux' },
      { id: 7, email: 'agent@example.test' }, { id: 42, nom: 'Nom' },
      { id: 9, isActivate: false },
    ];
  }, controller.signal);
  assert.equal(calls, 1);
  assert.deepEqual(result, [{ id: '7', label: 'agent@example.test' }, { id: '42', label: 'Zola Nom Deux' }]);
});

test('an empty directory is valid and server denials, incomplete pages and malformed records remain visible', async () => {
  assert.deepEqual(await loadPecmuOpsAgents(async () => []), []);
  assert.deepEqual(await loadPecmuOpsAgents(async () => ({ data: [] })), []);
  const forbidden = Object.assign(new Error('Autorisation insuffisante'), { statusCode: 403 });
  await assert.rejects(loadPecmuOpsAgents(async () => { throw forbidden; }), error => error === forbidden);
  for (const response of [null, {}, { data: [], meta: { hasNextPage: true } }, { data: [], meta: { total: 5 } }, [{ id: 0 }]]) {
    await assert.rejects(loadPecmuOpsAgents(async () => response));
  }
});
