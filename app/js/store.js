// The log's data, held in memory, saved to IndexedDB, and merged with the copy in Google Drive.
import { kv } from './idb.js';
import { nowIso, uuid, debounce } from './util.js';

export const COLLECTIONS = ['dives', 'sites', 'photos', 'buddies', 'equipment', 'trips', 'shops',
  'species', 'certifications', 'bookmarks'];

const DEFAULT_SETTINGS = {
  units: 'imperial',
  labels: {
    water: { 1: 'Salt', 2: 'Fresh' },
    entry: { 0: 'Shore', 1: 'Beach', 2: 'Boat' },
    visibility: { 0: 'Not rated', 1: 'Good', 2: 'Average', 3: 'Poor' },
    tankType: { 1: 'Aluminum', 2: 'Steel' },
  },
  customFieldLabels: Array.from({ length: 10 }, (_, i) => `Custom ${i + 1}`),
  diveTypes: ['Fun', 'Training', 'Night', 'Drift', 'Deep', 'Cave', 'Wreck', 'Photography', 'Wall'],
  clockRules: [], // [{ id, camera, from, to, seconds }]: corrections for camera clocks
  updated: '2000-01-01T00:00:00Z',
};

function emptyData() {
  const d = { format: 'divelog-app', version: 1, settings: structuredClone(DEFAULT_SETTINGS), deleted: [] };
  for (const c of COLLECTIONS) d[c] = [];
  return d;
}

let data = emptyData();
let index = {};
let meta = { dirty: false, lastSync: null, remoteModified: null };
const listeners = new Set();

function reindex() {
  index = {};
  for (const c of COLLECTIONS) {
    data[c] = data[c] || [];
    index[c] = new Map(data[c].map(r => [r.id, r]));
  }
}

const persist = debounce(() => {
  kv.set('data', data);
  kv.set('meta', meta);
}, 400);

function changed(markDirty = true) {
  if (markDirty) meta.dirty = true;
  persist();
  for (const fn of listeners) fn();
}

export const store = {
  async load() {
    const saved = await kv.get('data');
    if (saved) {
      data = Object.assign(emptyData(), saved);
      data.settings = { ...structuredClone(DEFAULT_SETTINGS), ...saved.settings };
      data.settings.labels = { ...DEFAULT_SETTINGS.labels, ...(saved.settings?.labels || {}) };
    }
    meta = Object.assign(meta, (await kv.get('meta')) || {});
    reindex();
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  get meta() { return meta; },
  setMeta(m) { Object.assign(meta, m); persist(); for (const fn of listeners) fn(); },
  get settings() { return data.settings; },
  saveSettings(patch) {
    Object.assign(data.settings, patch, { updated: nowIso() });
    changed();
  },
  all(c) { return data[c]; },
  get(c, id) { return index[c]?.get(id) || null; },
  isEmpty() { return data.dives.length === 0 && data.sites.length === 0; },
  put(c, rec) {
    rec.id = rec.id || uuid();
    rec.updated = nowIso();
    const existing = index[c].get(rec.id);
    if (existing && existing !== rec) {
      Object.keys(existing).forEach(k => delete existing[k]);
      Object.assign(existing, rec);
    } else if (!existing) {
      data[c].push(rec);
      index[c].set(rec.id, rec);
    }
    changed();
    return index[c].get(rec.id);
  },
  remove(c, id) {
    if (!index[c].has(id)) return;
    data[c] = data[c].filter(r => r.id !== id);
    index[c].delete(id);
    data.deleted.push({ c, id, at: nowIso() });
    if (c === 'dives') {
      for (const p of data.photos.filter(p => p.diveId === id)) store.remove('photos', p.id);
      for (const b of data.bookmarks.filter(b => b.diveId === id)) store.remove('bookmarks', b.id);
    }
    changed();
  },
  /** Replace everything (used by the Diving Log import and by restoring a backup). */
  replaceAll(pkg) {
    data = Object.assign(emptyData(), pkg);
    data.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(pkg.settings || {}), updated: nowIso() };
    data.deleted = pkg.deleted || [];
    reindex();
    changed();
  },
  /** Add records from an import without removing existing ones. */
  addMany(c, recs) {
    for (const r of recs) {
      r.id = r.id || uuid();
      r.updated = r.updated || nowIso();
      if (!index[c].has(r.id)) { data[c].push(r); index[c].set(r.id, r); }
    }
    changed();
  },
  snapshot() { return data; },
  /**
   * Merge a remote copy into the local one. Newest `updated` wins per record; a deletion
   * wins over any version of the record saved before it. Returns whether the merged result
   * differs from the remote copy (so it needs uploading).
   */
  merge(remote) {
    if (!remote || remote.format !== 'divelog-app') return true;
    const tomb = new Map();
    for (const t of [...(remote.deleted || []), ...data.deleted]) {
      const k = t.c + '/' + t.id;
      if (!tomb.has(k) || tomb.get(k).at < t.at) tomb.set(k, t);
    }
    let remoteNeedsUpdate = false;
    let localChanged = false;
    for (const c of COLLECTIONS) {
      const map = new Map();
      const rmap = new Map((remote[c] || []).map(r => [r.id, r]));
      for (const r of rmap.values()) map.set(r.id, r);
      for (const l of data[c]) {
        const r = rmap.get(l.id);
        if (!r) { map.set(l.id, l); remoteNeedsUpdate = true; }
        else if ((l.updated || '') > (r.updated || '')) { map.set(l.id, l); remoteNeedsUpdate = true; }
        else if ((r.updated || '') > (l.updated || '')) localChanged = true;
      }
      if ((remote[c] || []).some(r => !index[c].has(r.id))) localChanged = true;
      const merged = [];
      for (const r of map.values()) {
        const t = tomb.get(c + '/' + r.id);
        if (t && t.at >= (r.updated || '')) {
          if (rmap.has(r.id)) remoteNeedsUpdate = true;
          if (index[c].has(r.id)) localChanged = true;
          continue;
        }
        merged.push(r);
      }
      data[c] = merged;
    }
    const rs = remote.settings;
    if (rs && (rs.updated || '') > (data.settings.updated || '')) { data.settings = { ...data.settings, ...rs }; localChanged = true; }
    else if ((data.settings.updated || '') > (rs?.updated || '')) remoteNeedsUpdate = true;
    if (tomb.size !== (remote.deleted || []).length) remoteNeedsUpdate = true;
    data.deleted = [...tomb.values()];
    reindex();
    if (localChanged) changed(false); else persist();
    return remoteNeedsUpdate;
  },
};

export function siteName(dive) {
  const s = dive.siteId && store.get('sites', dive.siteId);
  return s?.name || dive.siteText || 'Unnamed site';
}
export function buddyName(b) {
  return [b?.firstName, b?.lastName].filter(Boolean).join(' ') || 'Unnamed';
}
export function divesSorted() {
  return [...store.all('dives')].sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || '') || (b.number || 0) - (a.number || 0));
}
export function nextDiveNumber() {
  return Math.max(0, ...store.all('dives').map(d => d.number || 0)) + 1;
}
