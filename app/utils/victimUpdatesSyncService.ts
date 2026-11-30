'use client';

import { authenticatedFetch, getAuthToken } from './authFetch';
import { campDetailsFromVariables, fetchVictimCampVariables } from './campDetails';
import { isOnline } from './victimsCache';
import { readSyncHttpError } from './uploadResponse';
import type { SyncProgressCallback } from './syncProgress';
import {
  deletePendingVictimUpdate,
  getAllPendingVictimUpdates,
  type PendingVictimUpdate,
} from './victimUpdatesCache';

let isSyncing = false;

function hasSavedVariables(variables: Record<string, unknown>, changes: Record<string, unknown>): boolean {
  const values: Record<string, unknown> = { ...variables, ...campDetailsFromVariables(variables) };
  return Object.entries(changes).every(([field, expected]) =>
    String(values[field] ?? '') === String(expected ?? '')
  );
}

const patchVictim = async (item: PendingVictimUpdate): Promise<void> => {
  const baseUrl = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://10.140.0.106:8006').replace(/\/$/, '');
  const changes = item.payload.variablesSpecifiques;
  let payload = item.payload;
  if (changes) {
    const existing = await fetchVictimCampVariables(item.victimId);
    if (Object.keys(payload).length === 1 && hasSavedVariables(existing, changes)) return;
    payload = { ...payload, variablesSpecifiques: { ...existing, ...changes } };
  }
  const response = await authenticatedFetch(`${baseUrl}/victime/${item.victimId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) throw await readSyncHttpError(response, 'Mise à jour de la victime');
  if (changes) {
    const confirmed = await fetchVictimCampVariables(item.victimId);
    if (!hasSavedVariables(confirmed, changes)) {
      throw new Error('Le serveur n’a pas confirmé les détails du camp. La saisie reste sur cet appareil.');
    }
  }
};

const runPendingUpdates = async (opts?: { onProgress?: SyncProgressCallback }): Promise<{ synced: number; failed: number; skipped: number }> => {
  if (isSyncing) {
    return { synced: 0, failed: 0, skipped: 0 };
  }

  if (!isOnline() || !getAuthToken()) {
    return { synced: 0, failed: 0, skipped: 0 };
  }

  isSyncing = true;
  let synced = 0;
  let failed = 0;
  let skipped = 0;

  try {
    const pending = await getAllPendingVictimUpdates();
    const blockedVictims = new Set<number>();
    let processed = 0;
    const reportProgress = (message?: string) => opts?.onProgress?.({ total: pending.length, processed, synced, failed, skipped, message });
    reportProgress(pending.length ? 'Préparation des modifications…' : 'Aucune modification à envoyer.');

    for (const item of pending) {
      if (!getAuthToken()) { reportProgress('Envoi interrompu : reconnectez-vous pour continuer.'); break; }
      if (!item.id) {
        skipped++;
        processed++;
        reportProgress('Modification locale sans identifiant.');
        continue;
      }
      if (blockedVictims.has(item.victimId)) {
        skipped++;
        processed++;
        reportProgress(`Victime ${item.victimId} : en attente de l’envoi de la modification précédente.`);
        continue;
      }

      try {
        await patchVictim(item);
        await deletePendingVictimUpdate(item.id);
        synced++;
        processed++;
        reportProgress(`Modification ${processed}/${pending.length} synchronisée.`);
      } catch (error) {
        blockedVictims.add(item.victimId);
        console.warn('[VictimUpdatesSync] Failed to sync victim update', {
          itemId: item.id,
          victimId: item.victimId,
          error,
        });
        failed++;
        processed++;
        const message = error instanceof Error ? error.message : String(error);
        reportProgress(`Victime ${item.victimId} — ${message}`);
      }
    }
    if (processed < pending.length && getAuthToken()) reportProgress('Synchronisation interrompue avant la fin.');
  } finally {
    isSyncing = false;
  }

  return { synced, failed, skipped };
};

export const syncPendingVictimUpdates = (opts?: { onProgress?: SyncProgressCallback }) => {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('fonops-pending-victim-updates', { ifAvailable: true }, lock =>
      lock ? runPendingUpdates(opts) : { synced: 0, failed: 0, skipped: 0 });
  }
  return runPendingUpdates(opts);
};
