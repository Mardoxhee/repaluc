'use client';

import { patchCachedVictim } from './victimsCache';
import { campFieldNames } from './campDetails';

const DB_NAME = 'VictimUpdatesDB';
const DB_VERSION = 1;
const STORE_NAME = 'pendingVictimUpdates';
export const VICTIM_UPDATES_CHANGED = 'victim-updates-changed';

function notifyUpdatesChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(VICTIM_UPDATES_CHANGED));
}

export interface PendingVictimUpdate {
  id?: number;
  victimId: number;
  payload: Record<string, any>;
  createdAt: number;
}

const openDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };
  });
};

export const savePendingVictimUpdate = async (
  victimId: number,
  payload: Record<string, any>
): Promise<number> => {
  const db = await openDB();
  let id: number;
  try {
    id = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const added = tx.objectStore(STORE_NAME).add({ victimId, payload, createdAt: Date.now() });
      tx.oncomplete = () => resolve(Number(added.result));
      tx.onabort = () => reject(tx.error || new Error('Sauvegarde de la modification interrompue.'));
    });
  } finally {
    db.close();
  }
  notifyUpdatesChanged();
  await patchCachedVictim(victimId, payload).catch(error => {
    console.warn('[VictimUpdatesCache] Mise à jour du cache victimes impossible:', error);
  });
  return id;
};

export const getAllPendingVictimUpdates = async (): Promise<PendingVictimUpdate[]> => {
  const db = await openDB();
  const tx = db.transaction([STORE_NAME], 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const request = store.getAll();
  tx.oncomplete = tx.onabort = () => db.close();

  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      const rows = (request.result as PendingVictimUpdate[]) || [];
      resolve(rows); // IndexedDB returns records in insertion (auto-increment key) order.
    };
    request.onerror = () => reject(request.error);
  });
};

export async function getPendingCampDetails(victimId: number): Promise<Record<string, string>> {
  const changes: Record<string, string> = {};
  for (const entry of await getAllPendingVictimUpdates()) {
    if (Number(entry.victimId) !== Number(victimId)) continue;
    for (const field of campFieldNames) {
      const value = entry.payload?.variablesSpecifiques?.[field];
      if (typeof value === 'string' || typeof value === 'number') changes[field] = String(value);
    }
  }
  return changes;
}

export const deletePendingVictimUpdate = async (id: number): Promise<void> => {
  const db = await openDB();
  const tx = db.transaction([STORE_NAME], 'readwrite');
  const store = tx.objectStore(STORE_NAME);

  store.delete(id);

  try {
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('Suppression de la modification interrompue.'));
    });
  } finally {
    db.close();
  }
  notifyUpdatesChanged();
};
