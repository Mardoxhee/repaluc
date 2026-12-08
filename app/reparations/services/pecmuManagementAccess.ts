import type { PecmuFetcher } from './pecmuApi';

export type PecmuOpsAgent = { id: string; label: string };

const textValue = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const roleKey = (value: unknown) => textValue(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const fonopsNames = new Set(['FONOPS', 'REPALUC', 'FONAREV OPERATIONAL']);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

function ssoUserId(value: unknown): string | undefined {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value.trim()))) return;
  const id = Number(value);
  if (Number.isSafeInteger(id) && id > 0) return String(id);
}

// The Core can return either the application's authorisations or a list grouped by application.
function isSupervisorGrant(value: unknown, userId?: string): boolean {
  if (Array.isArray(value)) return value.some(entry => isSupervisorGrant(entry, userId));
  const grant = asRecord(value);
  if (!grant || grant.deletedAt || grant.isActivate === false) return false;
  if (grant.user && (!userId || ssoUserId(asRecord(grant.user)?.id) !== userId)) return false;
  if (grant.application !== undefined) {
    const application = asRecord(grant.application);
    if (application?.status === false || !fonopsNames.has(roleKey(application?.application ?? grant.application))) return false;
  }
  const role = asRecord(grant.role);
  if (!role?.deletedAt && !asRecord(grant.module)?.deletedAt && roleKey(role?.role) === 'SUPERVISEUR') return true;
  return [grant.autorisation, grant.authorisation].some(entries =>
    Array.isArray(entries) && entries.some(entry => isSupervisorGrant(entry, userId))
  );
}

export function getPecmuSupervisorSession(storage: Storage): string | null {
  try {
    if (!storage.getItem('token')?.trim()) return null;
    const user = asRecord(JSON.parse(storage.getItem('usr') || 'null'));
    if (!user || user.isActivate === false) return null;
    const id = ssoUserId(user.id);
    const names = [user.username, user.userName, user.email].map(value => textValue(value).toLowerCase()).filter(Boolean);
    const session = asRecord(JSON.parse(storage.getItem('repaluc_auth') || 'null'));
    const login = textValue(session?.username).toLowerCase();
    if ((!id && !names.length) || (login && login !== id && !names.includes(login))) return null;
    const authorisations: unknown = JSON.parse(storage.getItem('auth') || 'null');
    if (!isSupervisorGrant(authorisations, id)) return null;
    return id ? `id:${id}` : `user:${names[0]}`;
  } catch {
    return null;
  }
}

export async function loadPecmuOpsAgents(fetcher: PecmuFetcher, signal?: AbortSignal): Promise<PecmuOpsAgent[]> {
  const response: unknown = await fetcher('/fiche-pecmu/supervision/agents', { signal });
  const envelope = asRecord(response);
  const records = Array.isArray(response) ? response : envelope?.data;
  if (!Array.isArray(records)) throw new Error('Le serveur a renvoyé un annuaire OPS illisible.');
  const meta = asRecord(envelope?.meta);
  if (meta && (meta.hasNextPage === true || Number(meta.totalPages) > 1 || Number(meta.total) > records.length)) {
    throw new Error('Le serveur a renvoyé un annuaire OPS incomplet.');
  }
  const byId = new Map<string, PecmuOpsAgent>();
  for (const item of records) {
    const agent = asRecord(item);
    if (agent?.isActivate === false) continue;
    const id = ssoUserId(agent?.id);
    if (!id || !agent) throw new Error('Un agent OPS reçu ne possède pas d’identifiant SSO valide.');
    if (byId.has(id)) continue;
    const name = [agent.prenom, agent.nom, agent.postnom].map(textValue).filter(Boolean).join(' ');
    byId.set(id, { id, label: name || textValue(agent.email) || `Agent n° ${id}` });
  }
  return Array.from(byId.values()).sort((a, b) => a.label.localeCompare(b.label, 'fr') || Number(a.id) - Number(b.id));
}
