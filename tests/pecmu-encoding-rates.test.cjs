const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { getPecmuEncodingPeriod, getPecmuEncodingRates, pecmuRatesFromCounts } = require('../app/reparations/pecmu/pecmuEncodingRates.ts');

test('PECMU rates count distinct forms, include days without activity and use creation dates in Kinshasa', () => {
  const rates = getPecmuEncodingRates([
    { id: 1, createdAt: '2026-09-08T23:00:00Z' }, // Sep 9, first reporting day
    { id: 2, createdAt: '2026-12-08T22:59:59Z' }, // Dec 8 in Kinshasa
    { id: 3, createdAt: '2026-11-03', updatedAt: '2027-01-01' },
    { id: 3, createdAt: '2026-11-03' },
    { id: 4, createdAt: '2026-09-08T22:59:59Z' },
    { id: 5, createdAt: '2026-12-08T23:00:00Z' },
  ], new Date('2026-12-07T23:30:00Z'));
  assert.deepEqual(rates, {
    startDate: '2026-09-09', endDate: '2026-12-08',
    datedCount: 5, count: 3, missingDates: 0, perDay: 3 / 91, perWeek: 3 * 7 / 91, perMonth: 1,
  });
});

test('missing and impossible creation dates remain distinguishable from an empty scope', () => {
  const asOf = new Date('2026-12-08T12:00:00Z');
  const empty = getPecmuEncodingRates([], asOf);
  assert.equal(empty.missingDates, 0);
  assert.equal(empty.perDay, 0);
  const incomplete = getPecmuEncodingRates([
    { id: 1, updatedAt: '2026-10-01' }, { id: 2, createdAt: null },
    { id: 3, createdAt: '2026-10-99' }, { id: 4, createdAt: '2026-11-31' },
    { id: 5, createdAt: 'n/a' }, { id: 6, createdAt: 5 },
  ], asOf);
  assert.equal(incomplete.missingDates, 6);
  assert.equal(incomplete.datedCount, 0);
  const recovered = getPecmuEncodingRates([{ id: 1 }, { id: 1, createdAt: '2026-11-15 12:23:23' }], asOf);
  assert.equal(recovered.count, 1);
  assert.equal(recovered.missingDates, 0);
});

test('three calendar months cross years and respect leap day without rounding weeks', () => {
  const asOf = new Date('2024-02-29T12:00:00Z');
  const rates = getPecmuEncodingRates([{ id: 1, createdAt: '2023-12-01' }], asOf);
  assert.equal(rates.startDate, '2023-12-01');
  assert.equal(rates.endDate, '2024-02-29');
  assert.equal(rates.perDay, 1 / 91);
  assert.equal(rates.perMonth, 1 / 3);
  const clamped = getPecmuEncodingRates([{ id: 1, createdAt: '2024-02-29T12:00:00-06:00' }], new Date('2024-05-30T12:00:00Z'));
  assert.equal(clamped.startDate, '2024-02-29');
  assert.equal(clamped.perWeek, 7 / 92);
});

test('server aggregates and complete local records yield the same rates and boundaries', () => {
  const asOf = new Date('2026-12-08T05:45:00Z');
  const local = getPecmuEncodingRates([
    { id: 1, createdAt: '2026-11-22' }, { id: 2, createdAt: '2026-02-10' }, { id: 3 },
  ], asOf);
  assert.deepEqual(getPecmuEncodingPeriod(asOf), { startDate: '2026-09-09', endDate: '2026-12-08', days: 91 });
  assert.deepEqual(pecmuRatesFromCounts(1, 2, 1, asOf), local);
});
