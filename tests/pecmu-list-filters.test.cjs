const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { getPecmuAccountIdentifiers, listReadablePecmuFiches, matchesPecmuListStatus, pecmuFicheOwnership } =
  require('../app/reparations/services/pecmuListFilters.ts');

test('personal fiches use the creator’s account, independently of display names and permission to edit', () => {
  const profile = { id: 7, username: 'agent7', email: 'a7@example.test', name: 'Nom partagé' };
  const storage = (login, token) => ({
    getItem(key) {
      return { repaluc_auth: login && JSON.stringify({ username: login }), usr: JSON.stringify(profile), token }[key] ?? null;
    },
  });
  const identifiers = getPecmuAccountIdentifiers(storage('Agent7', 'token'));
  for (const createdBy of ['agent7', 'AGENT7 ', 7, '7', 'A7@example.test']) {
    assert.equal(pecmuFicheOwnership({ createdBy, access: { canEdit: false } }, identifiers), true);
  }
  assert.equal(pecmuFicheOwnership({ createdBy: 'Nom partagé', access: { canEdit: true } }, identifiers), false);
  assert.equal(pecmuFicheOwnership({ updatedBy: 7 }, identifiers), null);
  assert.deepEqual(getPecmuAccountIdentifiers(storage('autre.agent', null)), ['autre.agent']);
  assert.deepEqual(getPecmuAccountIdentifiers(storage(null, null)), []);
  assert.equal(pecmuFicheOwnership({ createdBy: 7 }, []), null);
});

test('filters preserve the administrative status across care stages and never assign a workflow to a draft', () => {
  const care = { status: 'SOUMIS', workflowStatus: 'IN_CARE' };
  assert.equal(matchesPecmuListStatus(care, ''), true);
  assert.equal(matchesPecmuListStatus(care, 'SOUMIS'), true);
  assert.equal(matchesPecmuListStatus(care, 'IN_CARE'), true);
  assert.equal(matchesPecmuListStatus(care, 'CLOSED'), false);
  for (const status of ['BROUILLON', 'DRAFT']) {
    const draft = { status, workflowStatus: 'CERTIFICATION_PENDING' };
    assert.equal(matchesPecmuListStatus(draft, 'BROUILLON'), true);
    assert.equal(matchesPecmuListStatus(draft, 'CERTIFICATION_PENDING'), false);
  }
  assert.equal(matchesPecmuListStatus({ medicalStatus: 'Traitement en cours' }, 'IN_CARE'), false);
});

test('loads visible fiches across pages, deduplicating fiche IDs instead of victims', async () => {
  const pages = [
    [{ id: 9, victimeId: 4 }, { id: 8, access: { canRead: false } }, { id: 7, isActive: false }],
    [{ id: 9, victimeId: 4 }, { id: 6, victimeId: 4 }, { id: 5, deletedAt: '2026-12-01' }],
  ];
  const visited = [];
  const interim = [];
  const rows = await listReadablePecmuFiches(async path => {
    const url = new URL(path, 'http://example.test');
    assert.equal(url.pathname, '/fiche-pecmu');
    assert.equal(url.searchParams.get('limit'), '100');
    assert.equal(url.searchParams.get('isActive'), 'true');
    const page = Number(url.searchParams.get('page'));
    visited.push(page);
    return { data: { data: pages[page - 1], page, totalPages: 2, total: 6, limit: 3 } };
  }, undefined, first => interim.push(first.map(row => row.id)));
  assert.deepEqual(visited, [1, 2]);
  assert.deepEqual(interim, [[9]]);
  assert.deepEqual(rows.map(row => row.id), [9, 6]);
});

test('a failed later page or a repeated one cannot masquerade as a complete result', async () => {
  let count = 0;
  await assert.rejects(listReadablePecmuFiches(async () => {
    if (++count === 2) throw Error('Réseau indisponible');
    return { data: [{ id: 1 }], page: 1, totalPages: 2 };
  }), /Réseau indisponible/);
  await assert.rejects(listReadablePecmuFiches(async () => ({
    data: [{ id: 1 }], hasNextPage: true,
  })), /pagination/i);
  await assert.rejects(listReadablePecmuFiches(async () => ({ message: 'Réponse incorrecte' })), /illisible/);
});

test('a cancelled load does not publish a stale first page or fetch another page', async () => {
  const controller = new AbortController();
  await assert.rejects(listReadablePecmuFiches(async (_, options) => {
    assert.equal(options.signal, controller.signal);
    controller.abort();
    return { data: [{ id: 1 }], page: 1, totalPages: 2 };
  }, controller.signal, () => assert.fail('Page obsolète')), { name: 'AbortError' });
});
