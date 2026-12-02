import type { CaptureStatus } from '@/app/utils/phoneCapture';
import { withDeviceDeadline } from './deviceDeadline';

export type PhoneDraft = {
  id: string;
  kind: CaptureStatus['kind'];
  expiresAt: number;
  encrypted: Blob;
  uploadVariant?: Blob;
  revision?: string;
  submitted: boolean;
  accepted: boolean;
};

const STORE = 'photos';
const RECOVERY_WINDOW = 24 * 60 * 60 * 1000;

const storageTimeout = 'Le stockage du téléphone ne répond pas.';

function openDrafts(timeout = 12_000): Promise<IDBDatabase> {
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
  return withDeviceDeadline(opened, timeout, storageTimeout, () => { abandoned = true; });
}

async function withDrafts<T>(
  operation: (store: IDBObjectStore) => () => T,
  timeout?: number,
): Promise<T> {
  const db = await openDrafts(timeout);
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
    return await withDeviceDeadline(completed, timeout ?? 15_000, storageTimeout, () => {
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

// Older versions stored a local delivery receipt alongside the encrypted photo.
const receiptKey = (id: string) => ['envoi', id];
const variantKey = (id: string) => ['transfert', id];

export function readDraft(id: string): Promise<PhoneDraft | undefined> {
  return withDrafts(store => {
    const draft = store.get(id);
    const receipt = store.get(receiptKey(id));
    const variant = store.get(variantKey(id));
    return () => {
      const saved = draft.result as PhoneDraft | undefined;
      if (!saved || saved.expiresAt + RECOVERY_WINDOW <= Date.now()) return undefined;
      const restored = { ...saved };
      if (variant.result && variant.result.revision === saved.revision) restored.uploadVariant = variant.result.encrypted;
      if (receipt.result && receipt.result.revision === saved.revision) {
        restored.submitted = true;
        restored.accepted = receipt.result.accepted;
      }
      return restored;
    };
  });
}

export function saveDraft({ uploadVariant: _uploadVariant, ...draft }: PhoneDraft) {
  return withDrafts(store => {
    store.put(draft);
    store.delete(receiptKey(draft.id));
    store.delete(variantKey(draft.id));
    return () => undefined;
  });
}

// Two tabs retrying the same rejected photo must use the same encrypted bytes.
// Keep the original image in its existing row for preview and recovery.
export function saveOrReuseUploadVariant(draft: PhoneDraft, encrypted: Blob, maxWireBytes: number): Promise<Blob> {
  return withDrafts(store => {
    const source = store.get(draft.id);
    const key = variantKey(draft.id);
    const variant = store.get(key);
    let selected: Blob | undefined;
    variant.onsuccess = () => {
      if (!source.result || source.result.revision !== draft.revision) return;
      const existing = variant.result;
      if (existing && existing.revision === draft.revision && existing.encrypted.size <= maxWireBytes) {
        selected = existing.encrypted;
      } else if (encrypted.size <= maxWireBytes) {
        selected = encrypted;
        store.put({ id: key, revision: draft.revision, expiresAt: draft.expiresAt, encrypted });
      }
    };
    return () => {
      if (!source.result || source.result.revision !== draft.revision) throw new Error('La photo a changé sur ce téléphone.');
      if (!selected) throw new Error('La copie préparée dépasse la taille de transfert.');
      return selected;
    };
  }, 2_000);
}

export function removeDraft(draft: PhoneDraft) {
  return withDrafts(store => {
    const source = store.get(draft.id);
    source.onsuccess = () => {
      if (!source.result || source.result.revision !== draft.revision) return;
      store.delete(draft.id);
      store.delete(receiptKey(draft.id));
      store.delete(variantKey(draft.id));
    };
    return () => undefined;
  });
}
