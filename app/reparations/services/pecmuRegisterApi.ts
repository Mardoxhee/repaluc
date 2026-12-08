import { mapFichePecmuToVictimRow, type FichePecmu, type PecmuFetcher, type PecmuFilterRule } from './pecmuApi';
import type { PecmuStatusCode } from './pecmuWorkflowApi';
import { getPecmuEncodingPeriod, pecmuRatesFromCounts } from '../pecmu/pecmuEncodingRates';

export type PecmuScope = 'all' | 'mine';
export const registerPageSize = 20;

type RegisterQuery = {
  scope: PecmuScope;
  status: PecmuStatusCode | '';
  search: string;
  filters: PecmuFilterRule[];
  page: number;
  asOf: Date;
};

type RegisterGroup = { fiche: FichePecmu; ficheIds: number[]; medicalActCount: number };
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export async function loadPecmuRegister(fetcher: PecmuFetcher, query: RegisterQuery, signal?: AbortSignal) {
  const { startDate, endDate } = getPecmuEncodingPeriod(query.asOf);
  const params = new URLSearchParams({
    scope: query.scope, page: String(query.page), limit: String(registerPageSize), from: startDate, to: endDate,
  });
  if (query.status) params.set('status', query.status);
  if (query.search.trim()) params.set('search', query.search.trim());
  const rules = query.filters.filter(rule => rule.value.trim()).map(({ field, operator, value }) => ({ field, operator, value }));
  if (rules.length) params.set('filters', JSON.stringify(rules));

  const result = await fetcher(`/fiche-pecmu/registre/synthese?${params}`, { signal });
  const { data, meta, encoding } = result ?? {};
  if (!Array.isArray(data) || !meta || !encoding ||
      ![meta.page, meta.limit, meta.total, meta.totalPages, meta.ficheCount, meta.unattributedCount,
        encoding.count, encoding.datedCount, encoding.missingDates].every(isCount) ||
      meta.limit !== registerPageSize || meta.page < 1 || meta.page > meta.totalPages ||
      meta.totalPages !== Math.max(1, Math.ceil(meta.total / meta.limit)) ||
      encoding.count > encoding.datedCount || encoding.datedCount + encoding.missingDates !== meta.ficheCount) {
    throw new Error('Le serveur a renvoyé un registre PECMU incomplet. Réessayez le chargement.');
  }
  const rows = data.map((group: RegisterGroup) => {
    if (!group?.fiche || group.fiche.access?.canRead === false || !Number.isSafeInteger(group.fiche.id) ||
        !Array.isArray(group.ficheIds) || !group.ficheIds.includes(group.fiche.id) ||
        !group.ficheIds.every(id => Number.isSafeInteger(id) && id > 0) || !isCount(group.medicalActCount)) {
      throw new Error('Une ligne du registre PECMU est invalide.');
    }
    return { ...mapFichePecmuToVictimRow(group.fiche), pecmuFicheIds: group.ficheIds, medicalActCount: group.medicalActCount };
  });
  return {
    rows, page: Number(meta.page), total: Number(meta.total), ficheCount: Number(meta.ficheCount),
    unattributedCount: Number(meta.unattributedCount),
    rates: pecmuRatesFromCounts(encoding.count, encoding.datedCount, encoding.missingDates, query.asOf),
  };
}
