import type { PecmuFetcher } from './pecmuApi';

export type ManagementQuery = { from: string; to: string; agentId?: string };
export type ManagementCounts = { encoded: number; submitted: number; closed: number };
export type ManagementAgent = ManagementCounts & { agentId: string };
export type ManagementGroup = ManagementCounts & { province: string | null; year: number; month: number };
export type ManagementDimension = 'province' | 'year' | 'month';
export type PecmuManagementReport = {
  from: string;
  to: string;
  totals: ManagementCounts;
  byAgent: ManagementAgent[];
  otherAuthors: ManagementCounts;
  groups: ManagementGroup[];
  outcomes: { deceased: number; stabilizedOrCured: number; unspecifiedFavorable: number; cured: number | null; lostToFollowUp: number };
  topDiagnoses: { label: string; cases: number }[];
};

const dayMs = 86_400_000;
const codes = ['encoded', 'submitted', 'closed'] as const;
const validCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const emptyCounts = (): ManagementCounts => ({ encoded: 0, submitted: 0, closed: 0 });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCounts(value: unknown): value is ManagementCounts & Record<string, unknown> {
  return isRecord(value) && validCount(value.encoded) && validCount(value.submitted) && validCount(value.closed)
    && value.submitted <= value.encoded && value.closed <= value.encoded;
}

function addCounts(result: ManagementCounts, counts: ManagementCounts) {
  for (const key of codes) result[key] += counts[key];
  return result;
}

function dateValue(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const value = Date.parse(date);
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === date ? value : NaN;
}

function reportPeriod(from: string, to: string) {
  const start = dateValue(from);
  const last = dateValue(to);
  if (!Number.isFinite(start) || !Number.isFinite(last) || start > last) {
    throw new Error('Choisissez une période valide pour la supervision PECMU.');
  }
  return { start, until: last + dayMs };
}

/** Inclusive days and calendar months anchored at the exclusive end of the period. */
export function getManagementRates(encoded: number, from: string, to: string) {
  const { start, until } = reportPeriod(from, to);
  const end = new Date(until);
  const first = new Date(start);
  const anchor = (monthsBack: number) => {
    const previous = new Date(until);
    previous.setUTCMonth(end.getUTCMonth() - monthsBack + 1, 0);
    return previous.setUTCDate(Math.min(end.getUTCDate(), previous.getUTCDate()));
  };
  let months = (end.getUTCFullYear() - first.getUTCFullYear()) * 12 + end.getUTCMonth() - first.getUTCMonth();
  if (anchor(months) < start) months--;
  const lastAnchor = anchor(months);
  const monthUnits = months + (lastAnchor - start) / (lastAnchor - anchor(months + 1));
  const days = (until - start) / dayMs;
  return { perDay: encoded / days, perWeek: encoded * 7 / days, perMonth: encoded / monthUnits };
}

export function groupManagementActivity(groups: ManagementGroup[], dimension: ManagementDimension) {
  const totals = new Map<string, ManagementCounts>();
  for (const group of groups) {
    const label = dimension === 'province' ? group.province ?? 'Province non renseignée'
      : dimension === 'year' ? String(group.year) : `${group.year}-${String(group.month).padStart(2, '0')}`;
    const counts = totals.get(label) ?? emptyCounts();
    totals.set(label, addCounts(counts, group));
  }
  const entries = [...totals].map(([label, counts]) => ({ label, ...counts }));
  return entries.sort((a, b) => dimension === 'province'
    ? a.label.localeCompare(b.label, 'fr') : b.label.localeCompare(a.label));
}

function invalidReport(): never {
  throw new Error('Les statistiques de supervision PECMU reçues sont incomplètes ou incohérentes.');
}

function readReport(input: unknown, query: ManagementQuery): PecmuManagementReport {
  if (!isRecord(input) || input.from !== query.from || input.to !== query.to
      || !isCounts(input.totals) || !isCounts(input.otherAuthors)
      || !Array.isArray(input.byAgent) || !Array.isArray(input.groups)
      || !isRecord(input.outcomes) || !Array.isArray(input.topDiagnoses)) return invalidReport();
  const { totals, otherAuthors, outcomes } = input;
  const agentIds = new Set<string>();
  const byAgent = input.byAgent.map((row: unknown) => {
    if (!isCounts(row) || typeof row.agentId !== 'string' || !/^[1-9]\d*$/.test(row.agentId)
        || agentIds.has(row.agentId) || (query.agentId && query.agentId !== row.agentId)) return invalidReport();
    agentIds.add(row.agentId);
    return { agentId: row.agentId, encoded: row.encoded, submitted: row.submitted, closed: row.closed };
  });
  if (query.agentId && (!agentIds.has(query.agentId) || otherAuthors.encoded !== 0)) return invalidReport();
  const cellIds = new Set<string>();
  const groups = input.groups.map((row: unknown) => {
    if (!isCounts(row) || !validCount(row.year) || !validCount(row.month)
        || row.month < 1 || row.month > 12 || (row.province !== null && (typeof row.province !== 'string' || !row.province.trim()))) return invalidReport();
    const period = `${row.year}-${String(row.month).padStart(2, '0')}`;
    const key = JSON.stringify([row.province, period]);
    if (period < query.from.slice(0, 7) || period > query.to.slice(0, 7) || cellIds.has(key)) return invalidReport();
    cellIds.add(key);
    return { province: row.province, year: row.year, month: row.month, encoded: row.encoded, submitted: row.submitted, closed: row.closed };
  });
  const agentsTotal = byAgent.reduce(addCounts, { ...otherAuthors });
  const groupTotal = groups.reduce<ManagementCounts>(addCounts, emptyCounts());
  if (codes.some(key => agentsTotal[key] !== totals[key] || groupTotal[key] !== totals[key])) return invalidReport();
  const { deceased, stabilizedOrCured, unspecifiedFavorable, cured, lostToFollowUp } = outcomes;
  if (!validCount(deceased) || !validCount(stabilizedOrCured) || !validCount(lostToFollowUp)
      || !validCount(unspecifiedFavorable) || unspecifiedFavorable > stabilizedOrCured
      || deceased + stabilizedOrCured + lostToFollowUp > totals.encoded) return invalidReport();
  const knownFavorable = stabilizedOrCured - unspecifiedFavorable;
  const allFavorableUnspecified = stabilizedOrCured > 0 && knownFavorable === 0;
  if (cured === null) {
    if (!allFavorableUnspecified) return invalidReport();
  } else if (allFavorableUnspecified || !validCount(cured) || cured > knownFavorable) return invalidReport();
  const labels = new Set<string>();
  const topDiagnoses = input.topDiagnoses.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.label !== 'string' || !entry.label.trim()
        || !validCount(entry.cases) || entry.cases < 1 || entry.cases > totals.encoded) return invalidReport();
    const label = entry.label.trim();
    const key = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
    if (labels.has(key)) return invalidReport();
    labels.add(key);
    return { label, cases: entry.cases };
  });
  if (topDiagnoses.some(entry => entry.cases !== topDiagnoses[0].cases)) return invalidReport();
  return { from: query.from, to: query.to, totals, otherAuthors, byAgent, groups,
    outcomes: { deceased, stabilizedOrCured, unspecifiedFavorable, cured, lostToFollowUp }, topDiagnoses };
}

export async function loadPecmuManagement(fetcher: PecmuFetcher, query: ManagementQuery, signal?: AbortSignal) {
  reportPeriod(query.from, query.to);
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.agentId) params.set('agentId', query.agentId);
  const result = await fetcher(`/fiche-pecmu/supervision/statistiques?${params}`, { signal });
  return readReport(result, query);
}
