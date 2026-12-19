// Local storage for Halftone: the autosaved session (in the Origin Private File System, with an
// IndexedDB fallback) and the list of recently opened files (FileSystemFileHandles, kept in IndexedDB
// because handles can only be stored there).
import type { Doc } from '../core/doc';
import { serialize, type SDoc } from './project';

// ---------------- IndexedDB ----------------
const DB = 'halftone', KV = 'autosave';
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(KV)) r.result.createObjectStore(KV); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
}
async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const d = await db();
    return await new Promise(res => { const r = d.transaction(KV, 'readonly').objectStore(KV).get(key); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); });
  } catch { return null; }
}
async function idbPut(key: string, value: unknown) {
  const d = await db();
  await new Promise<void>((res, rej) => { const t = d.transaction(KV, 'readwrite'); t.objectStore(KV).put(value, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
async function idbDel(key: string) {
  try { const d = await db(); await new Promise<void>(res => { const t = d.transaction(KV, 'readwrite'); t.objectStore(KV).delete(key); t.oncomplete = t.onerror = () => res(); }); } catch {}
}

// ---------------- OPFS ----------------
/** True when the Origin Private File System can be written from the page (Chrome, Edge, Firefox, Safari 26+). */
export function hasOPFS() {
  return !!navigator.storage?.getDirectory && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;
}
const SESSION_DIR = 'autosave', SESSION_FILE = 'session.json';
async function sessionDir(create: boolean) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(SESSION_DIR, { create });
}
async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: Blob | string) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(data); await w.close();   // close() commits atomically
}

export interface Session { savedAt: number; docs: SDoc[]; handles: (FileSystemFileHandle | null)[]; where: 'opfs' | 'indexeddb'; }

/**
 * Saves every open document. With OPFS, layer images are written as separate PNG files and
 * session.json (written last) lists them, so a crash mid-save leaves the previous session intact.
 */
// Writes, reads and clears run one at a time: a write's cleanup would otherwise delete the layer
// files of a write still in progress (autosave racing a manual save), leaving an unreadable session.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const r = queue.then(fn, fn);
  queue = r.catch(() => {});
  return r;
}

export function writeSession(docs: Doc[]): Promise<'opfs' | 'indexeddb'> { return serial(() => writeSessionNow(docs)); }
async function writeSessionNow(docs: Doc[]): Promise<'opfs' | 'indexeddb'> {
  const savedAt = Date.now();
  const sdocs = await Promise.all(docs.map(d => serialize(d, true)));
  const handles = docs.map(d => d.fileHandle);
  await idbPut('handles', handles).catch(() => {});
  if (!hasOPFS()) { await idbPut('session', { savedAt, docs: sdocs }); return 'indexeddb'; }

  const dir = await sessionDir(true);
  const stamp = savedAt.toString(36); let n = 0;
  const keep = new Set([SESSION_FILE]);
  const swap = async (v: any): Promise<any> => {
    if (v instanceof Blob) { const name = `${stamp}-${n++}.png`; await writeFile(dir, name, v); keep.add(name); return { $file: name }; }
    if (Array.isArray(v)) { const out = []; for (const x of v) out.push(await swap(x)); return out; }
    if (v && typeof v === 'object') { const o: any = {}; for (const k of Object.keys(v)) o[k] = await swap(v[k]); return o; }
    return v;
  };
  const json = JSON.stringify({ savedAt, docs: await swap(sdocs) });
  await writeFile(dir, SESSION_FILE, json);
  for await (const name of (dir as any).keys() as AsyncIterable<string>) if (!keep.has(name)) await dir.removeEntry(name).catch(() => {});
  await idbDel('session');   // a copy from before OPFS storage would otherwise shadow nothing but waste space
  return 'opfs';
}

export function readSession(): Promise<Session | null> { return serial(readSessionNow); }
async function readSessionNow(): Promise<Session | null> {
  const handles = (await idbGet<(FileSystemFileHandle | null)[]>('handles')) || [];
  if (hasOPFS()) {
    try {
      const dir = await sessionDir(false);
      const s = JSON.parse(await (await (await dir.getFileHandle(SESSION_FILE)).getFile()).text());
      const revive = async (v: any): Promise<any> => {
        if (v && typeof v === 'object' && typeof v.$file === 'string') return (await dir.getFileHandle(v.$file)).getFile();
        if (Array.isArray(v)) return Promise.all(v.map(revive));
        if (v && typeof v === 'object') { const o: any = {}; for (const k of Object.keys(v)) o[k] = await revive(v[k]); return o; }
        return v;
      };
      return { savedAt: s.savedAt, docs: await revive(s.docs), handles, where: 'opfs' };
    } catch { /* no OPFS session; fall through to the older IndexedDB copy */ }
  }
  const s = await idbGet<{ savedAt: number; docs: SDoc[] }>('session');
  return s ? { ...s, handles, where: 'indexeddb' } : null;
}

export function clearSession(): Promise<void> { return serial(clearSessionNow); }
async function clearSessionNow() {
  if (hasOPFS()) { try { await (await navigator.storage.getDirectory()).removeEntry(SESSION_DIR, { recursive: true }); } catch {} }
  await idbDel('session'); await idbDel('handles');
}

/** Asks the browser not to evict our storage. Only when installed: Firefox shows a prompt for this in a tab. */
export async function persistIfInstalled() {
  try {
    if (matchMedia('(display-mode: standalone)').matches && navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {}
}

// ---------------- Recent files ----------------
export interface Recent { name: string; handle: FileSystemFileHandle; at: number; }
let recents: Recent[] = [];
export const recentFiles = () => recents;
export async function loadRecents() { recents = (await idbGet<Recent[]>('recent')) || []; return recents; }
export async function addRecent(handle: FileSystemFileHandle) {
  const rest: Recent[] = [];
  for (const r of recents) if (!(await r.handle.isSameEntry(handle).catch(() => false))) rest.push(r);
  recents = [{ name: handle.name, handle, at: Date.now() }, ...rest].slice(0, 10);
  await idbPut('recent', recents).catch(() => {});
}
export async function clearRecents() { recents = []; await idbDel('recent'); }
