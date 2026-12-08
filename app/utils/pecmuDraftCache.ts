'use client';

const DB_NAME = 'PecmuLocalDrafts';
const DB_VERSION = 1;
const STORE_NAME = 'alertDrafts';

export { openDraftDB as openPecmuDraftDB, STORE_NAME as PECMU_DRAFT_STORE };

export type PecmuDraftSnapshot = {
  key: string;
  data: Record<string, unknown>;
  updatedAt: number;
};

const openDraftDB = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'key' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error('Impossible d’ouvrir le stockage local PECMU.'));
});

const userScope = () => {
  try {
    const raw = localStorage.getItem('usr');
    const user = raw ? JSON.parse(raw) : null;
    const login = JSON.parse(localStorage.getItem('repaluc_auth') || 'null');
    const username = typeof login?.username === 'string' ? login.username.trim().toLowerCase() : '';
    if (username && ![user?.username, user?.userName, user?.email].some(
      value => typeof value === 'string' && value.trim().toLowerCase() === username
    )) return login.username;
    return user?.id ?? user?.username ?? user?.email ?? login?.username;
  } catch {
    return null;
  }
};

export const getPecmuDraftKey = (scope: string, id?: number | null) => {
  const user = userScope();
  return user == null || user === '' ? '' : `alert:${user}:${scope}:${id ?? 'new'}`;
};

// Keep the connection opened by restoration. A keystroke followed immediately
// by browser Back can then commit its single put without awaiting another open.
let f2Connection: IDBDatabase | undefined;
let openingF2: Promise<IDBDatabase> | undefined;

function useF2Store<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const run = (db: IDBDatabase) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const request = operation(tx.objectStore(STORE_NAME));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error('Le stockage du brouillon F2 a été interrompu.'));
    if (mode === 'readwrite') tx.commit?.();
  });
  if (f2Connection) return run(f2Connection);
  if (!openingF2) {
    openingF2 = openDraftDB().then(db => {
      const release = () => { if (f2Connection === db) f2Connection = undefined; };
      db.onclose = release;
      db.onversionchange = () => { db.close(); release(); };
      f2Connection = db;
      return db;
    }).finally(() => { openingF2 = undefined; });
  }
  return openingF2.then(run);
}

export const getPecmuDraft = async (key: string): Promise<PecmuDraftSnapshot | null> => {
  const owner = userScope();
  const saved = await useF2Store('readonly', store => store.get(key));
  return owner === userScope() ? saved ?? null : null;
};

export const savePecmuDraft = async (key: string, data: Record<string, unknown>): Promise<void> => {
  await useF2Store('readwrite', store => store.put({ key, data, updatedAt: Date.now() } satisfies PecmuDraftSnapshot));
};

export const deletePecmuDraft = async (key: string): Promise<void> => {
  await useF2Store('readwrite', store => store.delete(key));
};

// Older creation forms kept their starting key when the operator changed the victim.
export const getPecmuCreationDraft = async (key: string, masterId?: number, general = false): Promise<PecmuDraftSnapshot | null> => {
  const owner = userScope();
  const saved = await getPecmuDraft(key);
  if (userScope() !== owner) return null;
  const selectedId = (saved?.data.alertMasterVictim as { id?: number } | null)?.id;
  if (!saved || saved.data.recoveredUnder) return null;
  if (general || selectedId === masterId || (selectedId == null && saved.data.creationVictimId === masterId)) return saved;
  const target = getPecmuDraftKey('alert', selectedId);
  if (!target || target === key) return null;
  const db = await openDraftDB();
  try {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const source = store.get(key);
    source.onsuccess = () => {
      if (source.result?.updatedAt !== saved.updatedAt) return;
      const existing = store.get(target);
      existing.onsuccess = () => {
        if (existing.result) {
          store.put({ ...saved, data: { ...saved.data, recoveredUnder: target } });
        } else {
          store.put({ ...saved, key: target });
          store.put({ key, updatedAt: saved.updatedAt, data: { recoveredUnder: target } });
        }
      };
    };
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('Impossible de récupérer le brouillon de cette victime.'));
    });
  } finally { db.close(); }
  return null;
};
