const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { loadPecmuRegister } = require('../app/reparations/services/pecmuRegisterApi.ts');
const { PecmuApiError } = require('../app/reparations/services/pecmuWorkflowApi.ts');

const query = {
  scope: 'mine', status: 'IN_CARE', search: '  Référence & suivi  ', page: 2,
  filters: [
    { id: 'local-ui-key', field: 'province', operator: 'eq', value: 'Sud-Kivu' },
    { id: 'unused', field: 'age', operator: 'gt', value: '  ' },
  ],
  asOf: new Date('2026-12-08T12:00:00Z'),
};
const response = () => ({
  data: [{
    fiche: { id: 42, victimeId: 10, status: 'SOUMIS', workflowStatus: 'IN_CARE', access: { canRead: true, canEdit: false } },
    ficheIds: [42, 32], medicalActCount: 5,
  }],
  meta: { page: 2, limit: 20, total: 21, totalPages: 2, ficheCount: 23, unattributedCount: 2 },
  encoding: { count: 13, datedCount: 22, missingDates: 1 },
});

test('register requests use the authenticated scope and only the relevant fields of advanced filters', async () => {
  const controller = new AbortController();
  const filters = [{ field: 'province', operator: 'eq', value: 'Sud-Kivu' }];
  const register = await loadPecmuRegister(async (path, options) => {
    assert.equal(options.signal, controller.signal);
    const url = new URL(path, 'https://example.test');
    assert.equal(url.pathname, '/fiche-pecmu/registre/synthese');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      scope: 'mine', page: '2', limit: '20', from: '2026-09-09', to: '2026-12-08',
      status: 'IN_CARE', search: 'Référence & suivi', filters: JSON.stringify(filters),
    });
    return response();
  }, query, controller.signal);
  assert.deepEqual(register.rows.map(row => [row.id, row.pecmuFicheIds, row.medicalActCount, row.status]), [
    [10, [42, 32], 5, 'En cours de soins'],
  ]);
  assert.equal(register.page, 2);
  assert.equal(register.total, 21);
  assert.equal(register.ficheCount, 23);
  assert.equal(register.unattributedCount, 2);
  // The second page has only one row and two forms, but rates are over all pages.
  assert.deepEqual(register.rates, {
    startDate: '2026-09-09', endDate: '2026-12-08', count: 13, datedCount: 22, missingDates: 1,
    perDay: 13 / 91, perWeek: 1, perMonth: 13 / 3,
  });
});

test('the all-fiches view omits blank filters and renders an explicitly empty result as zero', async () => {
  const empty = await loadPecmuRegister(async path => {
    const params = new URL(path, 'https://example.test').searchParams;
    assert.equal(params.get('scope'), 'all');
    for (const key of ['status', 'search', 'filters']) assert.equal(params.has(key), false);
    return {
      data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1, ficheCount: 0, unattributedCount: 0 },
      encoding: { count: 0, datedCount: 0, missingDates: 0 },
    };
  }, { ...query, scope: 'all', page: 1, status: '', search: ' ', filters: [] });
  assert.equal(empty.rates.perMonth, 0);
  assert.deepEqual(empty.rows, []);
});

test('incomplete pagination and inconsistent aggregates cannot produce misleading counts', async () => {
  const invalid = [
    result => { delete result.encoding; },
    result => { delete result.meta.ficheCount; },
    result => { result.data = null; },
    result => { result.meta.totalPages = 4; },
    result => { result.meta.page = 3; },
    result => { result.encoding.count = 24; },
    result => { result.encoding.missingDates = -1; },
    result => { result.encoding.datedCount = 22.5; },
    result => { result.meta.ficheCount = 100; },
  ];
  for (const mutate of invalid) {
    const result = response();
    mutate(result);
    await assert.rejects(loadPecmuRegister(async () => result, query), /registre PECMU incomplet/i);
  }
});

test('register rejects explicitly unreadable or malformed groups and preserves API permission errors', async () => {
  for (const corrupt of [
    row => { row.fiche.access.canRead = false; },
    row => { row.ficheIds = [32]; },
    row => { row.medicalActCount = -3; },
  ]) {
    const result = response();
    corrupt(result.data[0]);
    await assert.rejects(loadPecmuRegister(async () => result, query), /ligne.*invalide/i);
  }
  const forbidden = new PecmuApiError(403, 'RESOURCE_OUT_OF_SCOPE', 'Accès refusé');
  let calls = 0;
  await assert.rejects(loadPecmuRegister(async () => { calls++; throw forbidden; }, query), error => error === forbidden);
  assert.equal(calls, 1);
});
