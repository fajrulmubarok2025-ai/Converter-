const DB_NAME = 'klipfoto_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';
const MAX_SINGLE_BLOB_BYTES = 60 * 1024 * 1024; // 60 MB per item
const MAX_TOTAL_BYTES = 150 * 1024 * 1024; // 150 MB total local cache
const MAX_ITEMS = 20;

interface StoredBlobRecord {
  id: string;
  blob: Blob;
  size: number;
  savedAt: number;
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {keyPath: 'id'});
        store.createIndex('savedAt', 'savedAt', {unique: false});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

async function pruneIfNeeded(db: IDBDatabase): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const all = (req.result as StoredBlobRecord[]) || [];
        all.sort((a, b) => a.savedAt - b.savedAt);
        let total = all.reduce((sum, item) => sum + (item.size || item.blob?.size || 0), 0);
        let count = all.length;

        for (const item of all) {
          if (count <= MAX_ITEMS && total <= MAX_TOTAL_BYTES) break;
          store.delete(item.id);
          total -= item.size || item.blob?.size || 0;
          count -= 1;
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveHistoryBlob(id: string, blob: Blob): Promise<boolean> {
  if (!isIndexedDbAvailable() || !id || !blob || blob.size === 0) return false;
  if (blob.size > MAX_SINGLE_BLOB_BYTES) return false;

  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredBlobRecord = {
        id,
        blob,
        size: blob.size,
        savedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to store blob'));
    });
    await pruneIfNeeded(db);
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function getHistoryBlob(id: string): Promise<Blob | null> {
  if (!isIndexedDbAvailable() || !id) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredBlobRecord | undefined;
        resolve(rec?.blob instanceof Blob ? rec.blob : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function deleteHistoryBlob(id: string): Promise<void> {
  if (!isIndexedDbAvailable() || !id) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  } finally {
    db?.close();
  }
}

export async function clearAllHistoryBlobs(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  } finally {
    db?.close();
  }
}

export async function getHistoryStorageStats(): Promise<{count: number; totalBytes: number}> {
  if (!isIndexedDbAvailable()) return {count: 0, totalBytes: 0};
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<{count: number; totalBytes: number}>((resolve) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const all = (req.result as StoredBlobRecord[]) || [];
        const totalBytes = all.reduce((sum, item) => sum + (item.size || item.blob?.size || 0), 0);
        resolve({count: all.length, totalBytes});
      };
      req.onerror = () => resolve({count: 0, totalBytes: 0});
    });
  } catch {
    return {count: 0, totalBytes: 0};
  } finally {
    db?.close();
  }
}
