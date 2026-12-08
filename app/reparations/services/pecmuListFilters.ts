import { getFichesPecmuPage, type FichePecmu, type PecmuFetcher } from './pecmuApi';
import { pecmuStatusPresentation, type PecmuStatusCode } from './pecmuWorkflowApi';

const accountKey = (value: unknown): string => {
  if (typeof value === 'string') return value.trim().toLowerCase();
  return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
};

export function getPecmuAccountIdentifiers(storage: Storage): string[] {
  try {
    const session = JSON.parse(storage.getItem('repaluc_auth') || 'null');
    const login = accountKey(session?.username);
    if (!login && !storage.getItem('token')?.trim()) return [];
    // Hors ligne, le profil conservé dans usr peut provenir d'une session précédente.
    const user = JSON.parse(storage.getItem('usr') || 'null');
    const identifiers = [user?.id, user?.username, user?.userName, user?.email].map(accountKey).filter(Boolean);
    if (login && !identifiers.includes(login)) return [login];
    return [...new Set(identifiers)];
  } catch {
    return [];
  }
}

export function pecmuFicheOwnership(fiche: FichePecmu, identifiers: readonly string[]): boolean | null {
  const author = accountKey(fiche.createdBy);
  if (!author || !identifiers.length) return null;
  return identifiers.includes(author);
}

export function matchesPecmuListStatus(fiche: FichePecmu, status: PecmuStatusCode | ''): boolean {
  if (!status) return true;
  if (status === 'SOUMIS' && pecmuStatusPresentation(fiche.status).code === 'SOUMIS') return true;
  return pecmuStatusPresentation(fiche.status, fiche.workflowStatus, fiche.medicalStatus).code === status;
}

export async function listReadablePecmuFiches(
  fetcher: PecmuFetcher,
  signal?: AbortSignal,
  onFirstPage?: (fiches: FichePecmu[]) => void,
): Promise<FichePecmu[]> {
  const readable = new Map<number, FichePecmu>();
  const seen = new Set<number>();
  for (let page = 1; ; page++) {
    if (signal?.aborted) throw new DOMException('Chargement annulé.', 'AbortError');
    const result = await getFichesPecmuPage(fetcher, {
      page, limit: 100, signal,
      filters: [{ field: 'isActive', operator: 'eq', value: 'true' }],
    });
    if (signal?.aborted) throw new DOMException('Chargement annulé.', 'AbortError');
    if (!result || result.meta.page !== page) throw new Error('La liste des fiches PECMU est incomplète. Réessayez le chargement.');
    const previousSize = seen.size;
    for (const fiche of result.fiches) {
      const id = Number(fiche?.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Une fiche PECMU reçue est dépourvue d’identifiant valide.');
      seen.add(id);
      if (fiche.access?.canRead === false || fiche.isActive === false || fiche.deletedAt) readable.delete(id);
      else readable.set(id, fiche);
    }
    if (seen.size === previousSize && (result.meta.hasNextPage || (page > 1 && result.fiches.length > 0))) {
      throw new Error('La pagination des fiches PECMU ne progresse pas. Réessayez le chargement.');
    }
    if (!result.meta.hasNextPage) return Array.from(readable.values());
    if (page === 1) onFirstPage?.(Array.from(readable.values()));
  }
}
