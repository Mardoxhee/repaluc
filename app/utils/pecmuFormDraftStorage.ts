'use client';

import { openPecmuDraftDB, PECMU_DRAFT_STORE } from './pecmuDraftCache';

export type DraftFile = File | File[];
export type WorkflowFormDraft = {
  values: Record<string, any>;
  files: Record<string, DraftFile>;
  createdConsentId?: number | null;
};
type DraftUpdate = {
  values?: Record<string, unknown>;
  files?: Record<string, DraftFile | null>;
  createdConsentId?: number | null;
};

function accountPrefix(namespace: 'consent' | 'workflow'): string {
  try {
    const login = JSON.parse(localStorage.getItem('repaluc_auth') || 'null')?.username;
    if (typeof login === 'string' && login.trim()) return `${namespace}:login:${encodeURIComponent(login.trim().toLowerCase())}:`;
    if (!localStorage.getItem('token')?.trim()) return '';
    const profile = JSON.parse(localStorage.getItem('usr') || 'null');
    const username = profile?.username || profile?.email;
    if (typeof username === 'string' && username.trim()) return `${namespace}:login:${encodeURIComponent(username.trim().toLowerCase())}:`;
    if (profile?.id != null && profile.id !== '') return `${namespace}:id:${encodeURIComponent(String(profile.id))}:`;
  } catch { /* No usable local session. */ }
  return '';
}

export function getScopedDraftKey(namespace: 'consent' | 'workflow', ficheId: number, scope: string) {
  const prefix = accountPrefix(namespace);
  return prefix ? `${prefix}${ficheId}:${encodeURIComponent(scope)}` : '';
}

export function getWorkflowDraftKey(ficheId: number, scope: string) {
  return getScopedDraftKey('workflow', ficheId, scope);
}

function ownsDraft(key: string) {
  const prefix = accountPrefix(key.startsWith('consent:') ? 'consent' : 'workflow');
  return Boolean(prefix && key.startsWith(prefix));
}

let connection: IDBDatabase | undefined;
let opening: Promise<IDBDatabase> | undefined;

// Start each transaction at the input event, without waiting on earlier writes
// in JS. IndexedDB orders transactions touching this store, including a read
// issued just after navigating away and returning.
function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T): Promise<T> {
  const start = (db: IDBDatabase) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(PECMU_DRAFT_STORE, mode);
    tx.onabort = () => reject(tx.error || new Error('Le stockage du brouillon PECMU a été interrompu.'));
    try {
      const result = work(tx.objectStore(PECMU_DRAFT_STORE));
      tx.oncomplete = () => {
        try { resolve(result()); } catch (error) { reject(error); }
      };
      // All write requests have already been queued in this event. Explicit
      // commit lets the database finish them even when navigation unloads us.
      if (mode === 'readwrite') tx.commit?.();
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
  if (connection) return start(connection);
  if (!opening) {
    opening = openPecmuDraftDB().then(db => {
      const release = () => { if (connection === db) connection = undefined; };
      db.onclose = release;
      db.onversionchange = () => { db.close(); release(); };
      connection = db;
      return db;
    }).finally(() => { opening = undefined; });
  }
  return opening.then(start);
}

// Preserve the original single-file consent row and keep other files in
// separate rows so ordinary field changes never copy the attachments.
function fileKey(key: string, slot: string) {
  return slot === 'file' ? `${key}:file` : `${key}:file:${encodeURIComponent(slot)}`;
}
const fileRange = (key: string) => IDBKeyRange.bound(`${key}:file`, `${key}:file\uffff`);
const valueRange = (key: string) => IDBKeyRange.bound(`${key}:value:`, `${key}:value:\uffff`);

export async function readFormDraft(key: string): Promise<WorkflowFormDraft | null> {
  if (!ownsDraft(key)) return null;
  const draft = await transaction('readonly', store => {
    const legacy = store.get(key);
    const entries = store.getAll(valueRange(key));
    const attachments = store.getAll(fileRange(key));
    const checkpoint = store.get(`${key}:createdConsentId`);
    return () => {
      if (!legacy.result && !entries.result.length && !attachments.result.length && !checkpoint.result) return null;
      const fields = Object.fromEntries(entries.result.map(row => [row.field, row.value]));
      const files = Object.fromEntries(attachments.result.map(row => [row.slot ?? 'file', row.file]));
      const previous = legacy.result?.data;
      return { ...previous, values: { ...previous?.values, ...fields }, files,
        ...(checkpoint.result ? { createdConsentId: checkpoint.result.value } : {}) } as WorkflowFormDraft;
    };
  });
  return ownsDraft(key) ? draft : null;
}

export function saveFormDraft(key: string, update: DraftUpdate): Promise<void> {
  if (!ownsDraft(key)) return Promise.reject(new Error('La sauvegarde du brouillon nécessite une session locale.'));
  return transaction('readwrite', store => {
    for (const [field, value] of Object.entries(update.values ?? {})) {
      store.put({ key: `${key}:value:${encodeURIComponent(field)}`, field, value });
    }
    if (update.createdConsentId !== undefined) {
      store.put({ key: `${key}:createdConsentId`, value: update.createdConsentId });
    }
    for (const [slot, file] of Object.entries(update.files ?? {})) {
      const itemKey = fileKey(key, slot);
      if (file === null) store.delete(itemKey);
      else store.put({ key: itemKey, slot, file });
    }
    return () => undefined;
  });
}

export function clearFormDraft(key: string): Promise<void> {
  if (!ownsDraft(key)) return Promise.reject(new Error('La suppression du brouillon nécessite une session locale.'));
  return transaction('readwrite', store => {
    store.delete(key);
    store.delete(fileRange(key));
    store.delete(valueRange(key));
    store.delete(`${key}:createdConsentId`);
    return () => undefined;
  });
}
