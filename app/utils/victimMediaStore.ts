export const PHONE_CAPTURE_RECEIPTS = 'phoneCaptureReceipts';
// Transfers expire within minutes. Keep receipts through retries, even if the user
// synchronizes or deletes the local image in another tab before acknowledgment.
const RECEIPT_LIFETIME = 24 * 60 * 60 * 1000;

export function openVictimMediaDB(name: string, storeName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 4);
    let blocked = false;
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Fermez les autres onglets FONOPS puis réessayez pour mettre à jour le stockage local.'));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.objectStoreNames.contains(storeName)
        ? request.transaction!.objectStore(storeName)
        : db.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
      if (store.indexNames.contains('syncedVictimId')) store.deleteIndex('syncedVictimId');
      db.createObjectStore(PHONE_CAPTURE_RECEIPTS, { keyPath: 'transferId' }).createIndex('expiresAt', 'expiresAt');
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export async function addPendingVictimMedia<T extends { victimId: number }>(
  db: IDBDatabase, storeName: string, entry: T, transferId?: string,
): Promise<number> {
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = transferId
        ? db.transaction([storeName, PHONE_CAPTURE_RECEIPTS], 'readwrite', { durability: 'strict' })
        : db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      let id: number;
      let error: Error | undefined;
      tx.oncomplete = () => resolve(id);
      tx.onabort = () => reject(error ?? tx.error ?? new Error('Enregistrement local interrompu.'));
      if (!transferId) {
        const add = store.add(entry);
        add.onsuccess = () => { id = Number(add.result); };
        return;
      }

      const receipts = tx.objectStore(PHONE_CAPTURE_RECEIPTS);
      const now = Date.now();
      const expired = receipts.index('expiresAt').openKeyCursor(IDBKeyRange.upperBound(now));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (!cursor) return;
        receipts.delete(cursor.primaryKey);
        cursor.continue();
      };
      const previous = receipts.get(transferId);
      previous.onsuccess = () => {
        if (previous.result) {
          if (previous.result.victimId !== entry.victimId) {
            error = Object.assign(new Error('Cette capture est déjà associée à une autre victime.'), { status: 409 });
            tx.abort();
            return;
          }
          id = previous.result.id;
          const stored = store.getKey(id);
          stored.onsuccess = () => {
            if (stored.result === undefined) {
              error = Object.assign(new Error('Cette photo a déjà été reçue puis supprimée sur cet appareil.'), { status: 409 });
              tx.abort();
            }
          };
          return;
        }
        const add = store.add(entry);
        add.onsuccess = () => {
          id = Number(add.result);
          receipts.add({ transferId, id, victimId: entry.victimId, expiresAt: now + RECEIPT_LIFETIME });
        };
      };
    });
  } finally {
    db.close();
  }
}
