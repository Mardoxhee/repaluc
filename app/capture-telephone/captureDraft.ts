import type { CaptureStatus } from '@/app/utils/phoneCapture';
import { withDeviceDeadline } from './deviceDeadline';

export type PhoneDraft = {
  id: string;
  kind: CaptureStatus['kind'];
  expiresAt: number;
  encrypted: Blob;
  revision?: string;
  submitted: boolean;
  accepted: boolean;
};

const STORE = 'photos';
const RECOVERY_WINDOW = 24 * 60 * 60 * 1000;

const storageTimeout = 'Le stockage du téléphone ne répond pas. Fermez les autres onglets de capture, puis réessayez.';

function openDrafts(): Promise<IDBDatabase> {
  let abandoned = false;
  const opened = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('fonops-phone-capture', 1);
    request.onblocked = () => {
      abandoned = true;
      reject(new Error(storageTimeout));
    };
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('expiration', 'expiresAt');
    };
    request.onsuccess = () => {
      if (abandoned) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  return withDeviceDeadline(opened, 12_000, storageTimeout, () => { abandoned = true; });
}

async function withDrafts<T>(
  operation: (store: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await openDrafts();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const completed = new Promise<T>((resolve, reject) => {
      const store = tx.objectStore(STORE);
      const cursor = store.index('expiration').openKeyCursor(IDBKeyRange.upperBound(Date.now() - RECOVERY_WINDOW));
      cursor.onsuccess = () => {
        if (cursor.result) {
          store.delete(cursor.result.primaryKey);
          cursor.result.continue();
        }
      };
      const result = operation(store);
      tx.oncomplete = () => {
        try { resolve(result()); } catch (error) { reject(error); }
      };
      tx.onabort = () => reject(tx.error ?? new Error('Écriture interrompue dans le stockage du téléphone.'));
    });
    return await withDeviceDeadline(completed, 15_000, storageTimeout, () => {
      try { tx.abort(); } catch { /* The transaction may already have settled. */ }
    });
  } finally {
    db.close();
  }
}

export function storageMessage(error: unknown): string {
  if (error instanceof Error && error.name === 'QuotaExceededError') return 'Le stockage du téléphone est plein. Libérez de l’espace puis réessayez.';
  return error instanceof Error && error.name === 'Error'
    ? error.message
    : 'Le stockage local est indisponible. Autorisez le stockage sur ce téléphone puis réessayez.';
}

// Only the small delivery receipt changes during upload. Keep the ciphertext at
// its original v1 key so a retry never needs to rewrite the image on the phone.
const receiptKey = (id: string) => ['envoi', id];

export function readDraft(id: string): Promise<PhoneDraft | undefined> {
  return withDrafts(store => {
    const draft = store.get(id);
    const receipt = store.get(receiptKey(id));
    return () => {
      const saved = draft.result as PhoneDraft | undefined;
      if (!saved || saved.expiresAt + RECOVERY_WINDOW <= Date.now()) return undefined;
      if (!receipt.result || receipt.result.revision !== saved.revision) return saved;
      return { ...saved, submitted: true, accepted: receipt.result.accepted };
    };
  });
}

export function saveDraft(draft: PhoneDraft) {
  return withDrafts(store => {
    store.delete(receiptKey(draft.id));
    store.put(draft);
    return () => undefined;
  });
}

export function recordDelivery(draft: PhoneDraft, accepted: boolean) {
  return withDrafts(store => {
    const source = store.get(draft.id);
    const previous = store.get(receiptKey(draft.id));
    let changed = false;
    previous.onsuccess = () => {
      if (!source.result || source.result.revision !== draft.revision) { changed = true; return; }
      store.put({
        id: receiptKey(draft.id), revision: draft.revision, expiresAt: draft.expiresAt,
        accepted: accepted || (previous.result?.revision === draft.revision && Boolean(previous.result?.accepted)),
      });
    };
    return () => {
      if (changed) throw new Error('La photo locale a changé dans un autre onglet. Rouvrez le lien avant de continuer.');
    };
  });
}

export function removeDraft(draft: PhoneDraft) {
  return withDrafts(store => {
    const source = store.get(draft.id);
    source.onsuccess = () => {
      if (source.result?.revision !== draft.revision) return;
      store.delete(draft.id);
      store.delete(receiptKey(draft.id));
    };
    return () => undefined;
  });
}
