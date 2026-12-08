const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { loadPecmuManagement, getManagementRates, groupManagementActivity } = require('../app/reparations/services/pecmuManagementApi.ts');
const { getPecmuEncodingPeriod } = require('../app/reparations/pecmu/pecmuEncodingRates.ts');

const period = { from: '2025-12-01', to: '2026-12-31' };
const counts = (encoded, submitted, closed) => ({ encoded, submitted, closed });
const fixture = () => ({
  ...period, totals: counts(5, 3, 2),
  byAgent: [{ agentId: '14', ...counts(4, 3, 1) }, { agentId: '17', ...counts(0, 0, 0) }],
  otherAuthors: counts(1, 0, 1),
  groups: [
    { year: 2025, month: 12, province: 'Kinshasa', ...counts(2, 1, 0) },
    { year: 2026, month: 12, province: 'Kinshasa', ...counts(2, 2, 1) },
    { year: 2026, month: 12, province: null, ...counts(1, 0, 1) },
  ],
  outcomes: { deceased: 1, stabilizedOrCured: 2, unspecifiedFavorable: 1, cured: 1, lostToFollowUp: 1 },
  topDiagnoses: [{ label: 'Diagnostic A', cases: 2 }, { label: 'Diagnostic B', cases: 2 }],
});

test('supervision uses one authenticated report, including other authors, tied diagnoses and inactive encoders', async () => {
  const controller = new AbortController();
  let calls = 0;
  const report = await loadPecmuManagement(async (path, init) => {
    calls++;
    assert.equal(init.signal, controller.signal);
    assert.equal(path, '/fiche-pecmu/supervision/statistiques?from=2025-12-01&to=2026-12-31');
    return fixture();
  }, period, controller.signal);
  assert.equal(calls, 1);
  assert.deepEqual(report, fixture());
  assert.deepEqual(groupManagementActivity(report.groups, 'year'), [
    { label: '2026', ...counts(3, 2, 2) }, { label: '2025', ...counts(2, 1, 0) },
  ]);
  assert.deepEqual(groupManagementActivity(report.groups, 'month').map(value => value.label), ['2026-12', '2025-12']);
  assert.deepEqual(groupManagementActivity(report.groups, 'province'), [
    { label: 'Kinshasa', ...counts(4, 3, 1) }, { label: 'Province non renseignée', ...counts(1, 0, 1) },
  ]);
});

test('the selected OPS account is sent by ID and its empty cohort is explicitly confirmed by the server', async () => {
  const zero = counts(0, 0, 0);
  const response = { ...period, totals: zero, otherAuthors: zero, byAgent: [{ agentId: '17', ...zero }], groups: [],
    outcomes: { deceased: 0, stabilizedOrCured: 0, unspecifiedFavorable: 0, cured: 0, lostToFollowUp: 0 }, topDiagnoses: [] };
  const query = { ...period, agentId: '17' };
  const report = await loadPecmuManagement(async path => {
    assert.equal(new URL(path, 'https://example.test').searchParams.get('agentId'), '17');
    return response;
  }, query);
  assert.equal(report.totals.encoded, 0);
  await assert.rejects(loadPecmuManagement(async () => ({ ...response, byAgent: [] }), query), /incohérentes/);
  await assert.rejects(loadPecmuManagement(async () => fixture(), query), /incohérentes/);
});

test('averages use inclusive dates and all days; three calendar months match the existing register through month ends', () => {
  for (const today of ['2026-12-08', '2024-05-30', '2023-05-30', '2024-02-29']) {
    const { startDate, endDate, days } = getPecmuEncodingPeriod(new Date(today));
    assert.deepEqual(getManagementRates(12, startDate, endDate), { perDay: 12 / days, perWeek: 84 / days, perMonth: 4 });
  }
  assert.deepEqual(getManagementRates(29, '2024-02-01', '2024-02-29'), { perDay: 1, perWeek: 7, perMonth: 29 });
  assert.deepEqual(getManagementRates(2, '2026-07-31', '2026-07-31'), { perDay: 2, perWeek: 14, perMonth: 62 });
  assert.throws(() => getManagementRates(0, '2026-02-29', '2026-04-15'), /période/);
});

test('counts confirmed cures even with historical unclassified outcomes and reports when all favorable outcomes are unclassified', async () => {
  for (const [unspecifiedFavorable, cured] of [[1, 1], [1, 0], [2, null], [0, 2], [0, 0]]) {
    const result = fixture();
    Object.assign(result.outcomes, { unspecifiedFavorable, cured });
    const report = await loadPecmuManagement(async () => result, period);
    assert.deepEqual(report.outcomes, result.outcomes);
  }
});

test('rejects contradictory totals, duplicate cells, unsupported cures, and partial or mismatched reports', async () => {
  for (const change of [
    r => { r.totals.submitted = 6; },
    r => { r.otherAuthors.closed = 0; },
    r => { r.byAgent.push(r.byAgent[1]); },
    r => { r.groups.push(r.groups[0]); },
    r => { r.groups[1].year = 2028; },
    r => { delete r.outcomes.cured; },
    r => { delete r.outcomes.unspecifiedFavorable; },
    r => { r.outcomes.unspecifiedFavorable = 3; },
    r => { r.outcomes.unspecifiedFavorable = -1; },
    r => { r.outcomes.stabilizedOrCured = 0; r.outcomes.unspecifiedFavorable = 0; r.outcomes.cured = null; },
    r => { r.outcomes.cured = 2; },
    r => { r.outcomes.cured = null; },
    r => { r.outcomes.unspecifiedFavorable = 2; r.outcomes.cured = 0; },
    r => { r.outcomes.lostToFollowUp = 4; },
    r => { r.topDiagnoses[1].cases = 1; },
    r => { r.to = '2026-10-12'; },
  ]) {
    const result = fixture(); change(result);
    await assert.rejects(loadPecmuManagement(async () => result, period), /incohérentes/);
  }
});

test('an invalid interval makes no request; denied access and missing deployment propagate without partial fallback', async () => {
  await assert.rejects(loadPecmuManagement(async () => assert.fail('unexpected query'), { from: '2026-12-12', to: '2026-12-07' }), /période/);
  for (const status of [403, 404, 503]) {
    let calls = 0;
    const failure = Object.assign(new Error('service unavailable'), { status });
    await assert.rejects(loadPecmuManagement(async () => { calls++; throw failure; }, period), error => error === failure);
    assert.equal(calls, 1);
  }
});
