import type { CaptureStatus } from '@/app/utils/phoneCapture';

export type PhoneDraft = {
  id: string;
  kind: CaptureStatus['kind'];
  expiresAt: number;
  encrypted: Blob;
  submitted: boolean;
  accepted: boolean;
};

const STORE = 'photos';
const RECOVERY_WINDOW = 24 * 60 * 60 * 1000;

async function openDrafts(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('fonops-phone-capture', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('expiration', 'expiresAt');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withDrafts<T>(
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDrafts();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const cursor = store.index('expiration').openKeyCursor(IDBKeyRange.upperBound(Date.now() - RECOVERY_WINDOW));
      cursor.onsuccess = () => {
        if (cursor.result) {
          store.delete(cursor.result.primaryKey);
          cursor.result.continue();
        }
      };
      const request = operation(store);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error('Stockage local indisponible.'));
    });
  } finally {
    db.close();
  }
}

export async function readDraft(id: string): Promise<PhoneDraft | undefined> {
  const draft = await withDrafts<PhoneDraft | undefined>((store) => store.get(id));
  return draft && draft.expiresAt + RECOVERY_WINDOW > Date.now() ? draft : undefined;
}

export const saveDraft = (draft: PhoneDraft) => withDrafts((store) => store.put(draft));
export const removeDraft = (id: string) => withDrafts((store) => store.delete(id));
