const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const XLSX = require('xlsx');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { getManagementView } = require('../app/reparations/pecmu/pecmuManagementView.ts');
const { buildManagementWorkbook } = require('../app/reparations/pecmu/pecmuManagementExport.ts');

const counts = (encoded, submitted, closed) => ({ encoded, submitted, closed });
const report = {
  from: '2026-11-01', to: '2026-11-30', totals: counts(6, 4, 1),
  byAgent: [{ agentId: '7', ...counts(4, 3, 1) }, { agentId: '8', ...counts(0, 0, 0) }],
  otherAuthors: counts(2, 1, 0),
  groups: [
    { province: 'Kinshasa', year: 2026, month: 11, ...counts(4, 3, 1) },
    { province: null, year: 2026, month: 11, ...counts(2, 1, 0) },
  ],
  outcomes: { deceased: 1, stabilizedOrCured: 2, cured: null, unspecifiedFavorable: 2, lostToFollowUp: 0 },
  topDiagnoses: [{ label: '=Test', cases: 2 }, { label: 'Exemple', cases: 2 }],
};
const directory = [
  { id: '7', label: 'Agent A' }, { id: '8', label: 'Agent B' }, { id: '9', label: 'Agent C' },
];
function workbookFor(data, id, dimension) {
  const view = getManagementView(data, directory, id, dimension);
  const bytes = XLSX.write(buildManagementWorkbook(view), { type: 'buffer', bookType: 'xlsx' });
  return XLSX.read(bytes, { type: 'buffer' });
}
const rows = (book, sheet) => XLSX.utils.sheet_to_json(book.Sheets[sheet], { header: 1, defval: null });

test('export global : conserve les chiffres, les absences de données, les ex æquo et le regroupement affiché', () => {
  const book = workbookFor(report, '', 'month');
  const summary = Object.fromEntries(rows(book, 'Synthèse'));
  assert.equal(summary['Sélection'], 'Tous les agents');
  assert.equal(summary['Dossiers encodés'], 6);
  assert.equal(summary['Encodés par mois'], 6);
  assert.equal(summary['Encodés par jour'], 6 / 30);
  assert.equal(summary['Regroupement affiché'], 'Mois');
  assert.deepEqual(rows(book, 'Répartition')[1], ['novembre 2026', 6, 4, 1]);
  assert.deepEqual(rows(book, 'Province et période')[2], ['Province non renseignée', 2026, 11, 2, 1, 0]);
  const agents = rows(book, 'Agents');
  assert.equal(agents.find(row => row[0] === 'Agent B')[2], 0);
  assert.equal(agents.find(row => row[0] === 'Agent C')[2], null);
  assert.equal(agents.find(row => row[0] === 'Autres auteurs ou non attribués')[2], 2);
  assert.equal(book.Sheets.Agents.F2.t, 'n');
  assert.deepEqual(rows(book, 'Diagnostics fréquents').slice(1), [['=Test', 2], ['Exemple', 2]]);
  assert.equal(book.Sheets['Diagnostics fréquents'].A2.t, 's');
  assert.equal(book.Sheets['Diagnostics fréquents'].A2.f, undefined);
  assert.equal(rows(book, 'Issues médicales')[3][1], null);
  assert.equal(rows(book, 'Issues médicales')[4][1], 2);
  assert.equal(rows(book, 'Issues médicales')[5][1], 0);
});

test('export d’un agent : conserve sa sélection, sa période, ses résultats et ses guérisons confirmées', () => {
  const data = {
    ...report, from: '2026-11-16', totals: counts(4, 3, 1), otherAuthors: counts(0, 0, 0),
    byAgent: [report.byAgent[0]], groups: [report.groups[0]], outcomes: { ...report.outcomes, cured: 1, unspecifiedFavorable: 1 },
  };
  const book = workbookFor(data, '7', 'province');
  const summary = Object.fromEntries(rows(book, 'Synthèse'));
  assert.equal(summary['Sélection'], 'Agent A');
  assert.equal(summary['ID de l’agent OPS sélectionné'], '7');
  assert.equal(summary['Création des dossiers du'], data.from);
  assert.equal(summary['Dossiers encodés'], 4);
  assert.deepEqual(rows(book, 'Répartition').slice(1), [['Kinshasa', 4, 3, 1]]);
  assert.equal(rows(book, 'Agents').length, 2);
  assert.equal(rows(book, 'Issues médicales')[3][1], 1);
  assert.equal(rows(book, 'Issues médicales')[4][1], 1);
});
