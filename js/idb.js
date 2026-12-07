// Minimal IndexedDB key-value wrapper with two stores: "kv" (JSON values) and "blobs" (image Blobs).

const DB_NAME = 'divelog';
let dbp;

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const kv = {
  get: k => tx('kv', 'readonly', s => s.get(k)),
  set: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
  del: k => tx('kv', 'readwrite', s => s.delete(k)),
};

export const blobs = {
  get: k => tx('blobs', 'readonly', s => s.get(k)),
  set: (k, v) => tx('blobs', 'readwrite', s => s.put(v, k)),
  del: k => tx('blobs', 'readwrite', s => s.delete(k)),
  keys: () => tx('blobs', 'readonly', s => s.getAllKeys()),
};

export async function clearAll() {
  await tx('kv', 'readwrite', s => s.clear());
  await tx('blobs', 'readwrite', s => s.clear());
}
