// Lokaler Speicher (IndexedDB): laufende Einheit, Warteschlange für Offline-Aktionen, Foto-Entwürfe.
// Wird beim Abmelden vollständig gelöscht.
const DB_NAME = 'lernheld';
let dbp;
function open() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('kv');
      const b = db.createObjectStore('blobs', { keyPath: 'id' });
      b.createIndex('target', 'targetId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    fn(t.objectStore(store));
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req2p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function kvGet(key) { const db = await open(); return req2p(db.transaction('kv').objectStore('kv').get(key)); }
export async function kvSet(key, value) { return tx('kv', 'readwrite', (s) => { s.put(value, key); }); }
export async function kvDel(key) { return tx('kv', 'readwrite', (s) => { s.delete(key); }); }

// Fotos liegen als reine Bytes (ArrayBuffer) in IndexedDB, nicht als Blob: Safari legt Blobs in eigenen Dateien ab und
// löscht diese, sobald ein Eintrag überschrieben wird – bereits gelesene Blobs sind danach kaputt („Load failed“).
const BLOB_KEYS = ['blob', 'original'];
async function pack(rec) {
  const out = { ...rec };
  for (const k of BLOB_KEYS) if (rec[k] instanceof Blob) out[k] = { bytes: await rec[k].arrayBuffer(), type: rec[k].type };
  return out;
}
/** Eintrag mit frischen Blobs. unreadable = Bilddaten verloren (Entwurf einer App-Version bis 1.9.17 auf dem iPhone). */
async function unpack(rec) {
  if (!rec) return rec;
  const out = { ...rec };
  for (const k of BLOB_KEYS) {
    const v = rec[k];
    try {
      if (v instanceof Blob) out[k] = new Blob([await v.arrayBuffer()], { type: v.type });
      else if (v?.bytes) out[k] = new Blob([v.bytes], { type: v.type });
    } catch { out[k] = null; if (k === 'blob') out.unreadable = true; }
  }
  return out;
}

// Manche Browser können (z. B. im privaten Modus) nichts Größeres in IndexedDB ablegen. Dann bleiben Foto-Entwürfe
// bis zum Neuladen im Arbeitsspeicher: Hochladen und Einreichen funktionieren trotzdem.
const memBlobs = new Map();
/** true, wenn dieser Foto-Entwurf nur im Arbeitsspeicher liegt (geht beim Neuladen verloren) */
export const blobIsVolatile = (id) => memBlobs.has(id);

export async function blobPut(rec) {
  if (memBlobs.has(rec.id)) { memBlobs.set(rec.id, rec); return; }
  try { const p = await pack(rec); await tx('blobs', 'readwrite', (s) => { s.put(p); }); }
  catch (e) { console.warn('Foto-Entwurf bleibt im Arbeitsspeicher:', e); memBlobs.set(rec.id, rec); }
}
export async function blobGet(id) {
  if (memBlobs.has(id)) return memBlobs.get(id);
  const db = await open(); return unpack(await req2p(db.transaction('blobs').objectStore('blobs').get(id)));
}
export async function blobDel(id) {
  memBlobs.delete(id);
  return tx('blobs', 'readwrite', (s) => { s.delete(id); });
}
export async function blobsFor(targetId) {
  const db = await open();
  const stored = await req2p(db.transaction('blobs').objectStore('blobs').index('target').getAll(targetId));
  // Derselbe Entwurf darf nie doppelt erscheinen: der Arbeitsspeicher hat Vorrang
  const all = await Promise.all(stored.filter((r) => !memBlobs.has(r.id)).map(unpack));
  return [...all, ...[...memBlobs.values()].filter((r) => r.targetId === targetId)].sort((a, b) => a.created - b.created);
}

export async function clearAll() {
  memBlobs.clear();
  await tx('kv', 'readwrite', (s) => { s.clear(); });
  await tx('blobs', 'readwrite', (s) => { s.clear(); });
}
