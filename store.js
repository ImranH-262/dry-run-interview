// Everything lives in this browser's IndexedDB. Nothing is uploaded.
let dbp;
function open() {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('dry-run', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('sessions', { keyPath: 'id' });
      d.createObjectStore('takes', { keyPath: 'id' }).createIndex('session', 'sessionId');
      d.createObjectStore('blobs');
      d.createObjectStore('chunks', { autoIncrement: true }).createIndex('take', 'takeId');
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
    r.onerror = () => rej(r.error);
  }).catch(e => { dbp = null; throw e; });
}
async function tx(stores, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(stores, mode); let out;
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
    t.onerror = t.onabort = () => rej(t.error || new Error('Storage failed'));
    out = fn(t);
  });
}
const all = (store, index, key) => tx([store], 'readonly', t => index ? t.objectStore(store).index(index).getAll(key) : t.objectStore(store).getAll());
const wipe = (t, store, index, key) => {
  const r = t.objectStore(store).index(index).openCursor(IDBKeyRange.only(key));
  r.onsuccess = () => { if (r.result) { r.result.delete(); r.result.continue(); } };
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const saveSession = s => tx(['sessions'], 'readwrite', t => void t.objectStore('sessions').put(s));
export const getSession = id => tx(['sessions'], 'readonly', t => t.objectStore('sessions').get(id));
export const listSessions = async () => (await all('sessions')).sort((a, b) => b.createdAt - a.createdAt);
export const saveTake = k => tx(['takes'], 'readwrite', t => void t.objectStore('takes').put(k));
export const listTakes = async id => (await (id ? all('takes', 'session', id) : all('takes'))).sort((a, b) => a.createdAt - b.createdAt);
export const getBlob = id => tx(['blobs'], 'readonly', t => t.objectStore('blobs').get(id));
export const addChunk = (takeId, seq, blob) => tx(['chunks'], 'readwrite', t => void t.objectStore('chunks').add({ takeId, seq, blob }));

// Save changes to a take's notes or rating without overwriting other fields.
export const patchTake = (id, patch) => tx(['takes'], 'readwrite', t => {
  const s = t.objectStore('takes'), r = s.get(id);
  r.onsuccess = () => { if (r.result) s.put({ ...r.result, ...patch }); };
});
export const finishTake = (take, blob) => tx(['takes', 'blobs', 'chunks'], 'readwrite', t => {
  if (blob) t.objectStore('blobs').put(blob, take.id);
  t.objectStore('takes').put(take);
  wipe(t, 'chunks', 'take', take.id);
});
export const deleteTake = id => tx(['takes', 'blobs', 'chunks'], 'readwrite', t => {
  t.objectStore('takes').delete(id); t.objectStore('blobs').delete(id); wipe(t, 'chunks', 'take', id);
});
export async function deleteSession(id) {
  for (const k of await listTakes(id)) await deleteTake(k.id);
  await tx(['sessions'], 'readwrite', t => void t.objectStore('sessions').delete(id));
}

// A session holds a lock while it is open, so a second tab never "recovers" a live recording.
const releases = new Map();
export async function hold(id) {
  if (!navigator.locks || releases.has(id)) return true;
  return new Promise(res => {
    navigator.locks.request('dryrun-' + id, { ifAvailable: true }, lock => {
      if (!lock) { res(false); return; }
      return new Promise(done => { releases.set(id, done); res(true); });
    }).catch(() => res(true));
  });
}
export const release = id => { releases.get(id)?.(); releases.delete(id); };
async function heldIds() {
  if (!navigator.locks?.query) return new Set();
  const q = await navigator.locks.query();
  return new Set(q.held.map(l => l.name.replace('dryrun-', '')));
}

// Rebuild answers that were cut off by a refresh, a closed tab or a crash.
export async function recover() {
  const held = await heldIds();
  for (const k of await listTakes()) {
    if (k.status !== 'recording' || held.has(k.sessionId)) continue;
    if (k.type === 'written') { if (k.answer?.trim()) await finishTake({ ...k, status: 'partial' }); else await deleteTake(k.id); continue; }
    const parts = (await all('chunks', 'take', k.id)).sort((a, b) => a.seq - b.seq);
    const blob = new Blob(parts.map(p => p.blob), { type: k.mime });
    if (blob.size > 2000) await finishTake({ ...k, status: 'partial', size: blob.size, duration: 0 }, blob);
    else await deleteTake(k.id);
  }
  const takes = await listTakes();
  for (const s of await listSessions()) {
    if (s.status !== 'active' || held.has(s.id)) continue;
    const any = takes.some(k => k.sessionId === s.id);
    if (!any) await deleteSession(s.id);
    else if (s.mode === 'practice' || s.next >= s.questions.length) await saveSession({ ...s, status: 'complete' });
    else await saveSession({ ...s, status: 'interrupted' });
  }
}
export async function space() {
  try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, free: Math.max(0, (e.quota || 0) - (e.usage || 0)) }; }
  catch { return { used: 0, free: Infinity }; }
}
export const persist = () => { try { return navigator.storage.persist(); } catch { return false; } };
