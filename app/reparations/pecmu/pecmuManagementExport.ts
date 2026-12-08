import * as XLSX from 'xlsx';
import { managementDimensions, type PecmuManagementView } from './pecmuManagementView';

type Cell = string | number | null;

export function buildManagementWorkbook(view: PecmuManagementView) {
  const workbook = XLSX.utils.book_new();
  const { report, totals, selection, groups, dimension } = view;
  const addSheet = (name: string, rows: Cell[][], widths: number[], numericRatesFrom?: number) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = widths.map(wch => ({ wch }));
    if (numericRatesFrom !== undefined) {
      for (let r = 1; r < rows.length; r++) {
        for (let c = numericRatesFrom; c < rows[r].length; c++) {
          const cell = sheet[XLSX.utils.encode_cell({ r, c })];
          if (cell?.t === 'n') cell.z = '#,##0.00';
        }
      }
    }
    if (rows.length > 1 && sheet['!ref']) sheet['!autofilter'] = { ref: sheet['!ref'] };
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  };

  addSheet('Synthèse', [
    ['Indicateur', 'Valeur'],
    ['Sélection', selection], ['ID de l’agent OPS sélectionné', view.agentId || null],
    ['Création des dossiers du', report.from], ['Création des dossiers au', report.to],
    ['Fuseau horaire', 'Africa/Kinshasa'], ['Regroupement affiché', managementDimensions[dimension]],
    ['Dossiers encodés', totals.encoded], ['Dossiers soumis', totals.submitted], ['Dossiers clôturés', totals.closed],
    ['Encodés par jour', totals.perDay], ['Encodés par semaine', totals.perWeek], ['Encodés par mois', totals.perMonth],
  ], [40, 36]);

  const agentHeaders = ['Agent', 'ID de l’agent', 'Encodés', 'Soumis', 'Clôturés', 'Par jour', 'Par semaine', 'Par mois'];
  const agentRow = (label: string, id: string | null, counts: typeof totals) =>
    [label, id, counts.encoded, counts.submitted, counts.closed, counts.perDay, counts.perWeek, counts.perMonth];
  addSheet('Agents', [
    agentHeaders, ...view.agents.map(agent => agentRow(agent.name, agent.id, agent)),
    ...view.unreportedAgents.map(agent => [agent.label, agent.id, null, null, null, null, null, null]),
    ...(view.includeOtherAuthors ? [agentRow('Autres auteurs ou non attribués', null, view.otherAuthors)] : []),
  ], [38, 18, 14, 14, 14, 17, 18, 17], 5);

  addSheet('Répartition', [
    [managementDimensions[dimension], 'Encodés', 'Soumis', 'Clôturés'],
    ...groups.map(group => [group.label, group.encoded, group.submitted, group.closed]),
  ], [30, 14, 14, 14]);
  addSheet('Province et période', [
    ['Province', 'Année', 'Mois', 'Encodés', 'Soumis', 'Clôturés'],
    ...report.groups.map(group => [group.province ?? 'Province non renseignée', group.year, group.month, group.encoded, group.submitted, group.closed]),
  ], [30, 14, 14, 14, 14, 14]);
  addSheet('Issues médicales', [
    ['Dernière issue connue', 'Dossiers', 'Précision'],
    ['Décès', report.outcomes.deceased, null],
    ['Stabilisés ou guéris', report.outcomes.stabilizedOrCured, null],
    ['Dont guérisons confirmées', report.outcomes.cured, report.outcomes.cured === null ? 'Guérison non distinguée de la stabilisation.' : null],
    ['Dont issues favorables sans précision', report.outcomes.unspecifiedFavorable, 'Stabilisation ou guérison.'],
    ['Perdus de vue', report.outcomes.lostToFollowUp, null],
  ], [31, 16, 46]);
  addSheet('Diagnostics fréquents', [
    ['Diagnostic le plus fréquent', 'Dossiers'],
    ...report.topDiagnoses.map(diagnosis => [diagnosis.label, diagnosis.cases]),
  ], [56, 16]);
  return workbook;
}

export function downloadManagementWorkbook(view: PecmuManagementView) {
  const workbook = buildManagementWorkbook(view);
  const fileScope = view.agentId ? `agent-${view.agentId}` : 'ensemble';
  XLSX.writeFile(workbook, `PECMU-suivi-${fileScope}-${view.report.from}-${view.report.to}.xlsx`);
}
