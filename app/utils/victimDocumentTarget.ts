import { victimDocumentTarget, type VictimDocumentTarget } from '../reparations/utils/progressionProgramme';
import { authenticatedFetch } from './authFetch';
import { readSyncHttpError } from './uploadResponse';

export async function fetchVictimDocumentTarget(victimId: number): Promise<VictimDocumentTarget | undefined> {
  const baseUrl = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://10.140.0.106:8006').replace(/\/$/, '');
  const response = await authenticatedFetch(`${baseUrl}/victime/${victimId}`, { cache: 'no-store' });
  if (!response.ok) throw await readSyncHttpError(response, 'Vérification du programme de la victime');
  const raw = await response.json();
  const victim = raw?.data ?? raw;
  if (!Number.isSafeInteger(victimId) || victimId <= 0 || Number(victim?.id) !== victimId) {
    throw new Error('La fiche retournée ne correspond pas à la victime sélectionnée.');
  }
  return victimDocumentTarget(victim);
}
