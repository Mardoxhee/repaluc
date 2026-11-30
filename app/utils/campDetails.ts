import { authenticatedFetch } from './authFetch';
import { readSyncHttpError } from './uploadResponse';

const campFields = {
  nomAbris: ['NOM ABRIS', 'NOM ABRI'],
  numeroAbris: ['NUMERO ABRIS', 'NUMÉRO ABRIS', 'NUMERO ABRI', 'NUMÉRO ABRI'],
  nomConjoint: [],
  nombreEnfants: [],
  nomsEnfants: [],
} as const;

type CampField = keyof typeof campFields;
export const campFieldNames = Object.keys(campFields) as CampField[];

export function campDetailsFromVariables(variables?: Record<string, unknown> | null): Record<CampField, string> {
  const details = {} as Record<CampField, string>;
  for (const field of campFieldNames) {
    const key = [field, ...campFields[field]].find(name => variables?.[name] != null);
    const value = key && variables?.[key];
    details[field] = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  }
  return details;
}

export async function fetchVictimCampVariables(victimId: number): Promise<Record<string, unknown>> {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://10.140.0.106:8006').replace(/\/$/, '');
  const response = await authenticatedFetch(`${base}/victime/${victimId}`, { cache: 'no-store' });
  if (!response.ok) throw await readSyncHttpError(response, 'Lecture des informations du camp');
  const raw = await response.json();
  const victim = raw?.data ?? raw;
  if (Number(victim?.id) !== Number(victimId)) throw new Error('La fiche retournée ne correspond pas à la victime.');
  const variables = victim.variablesSpecifiques;
  if (variables === null) return {};
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) {
    throw new Error('La fiche reçue ne contient pas les informations spécifiques de la victime.');
  }
  return variables;
}
