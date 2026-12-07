// Image handling: resizing, EXIF reading, the local image cache, and loading images from Drive.
//
// An image is referred to by an "image ref": { key, driveId?, thumbDriveId? }.
// Two sizes are kept: "display" (max 2048 px) and "thumb" (max 360 px), both JPEG.
// Blobs live in IndexedDB under `${key}:display` and `${key}:thumb`.
import { blobs, kv } from './idb.js';
import { uuid } from './util.js';
import { store } from './store.js';

const urlCache = new Map();
let driveFetcher = null; // set by drive.js: (fileId) => Promise<Blob>
export function setDriveFetcher(fn) { driveFetcher = fn; }

export async function resize(blob, max, quality = 0.85) {
  let bmp;
  try {
    bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    bmp = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(blob);
    });
  }
  const w = bmp.width, h = bmp.height;
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', quality));
}

/** Store a picture locally (both sizes) and queue it for upload. Returns { ref, exif }. */
export async function addImage(blob, { keepOffline = false } = {}) {
  const exif = await readExif(blob).catch(() => null);
  const key = uuid();
  const [display, thumb] = await Promise.all([resize(blob, 2048), resize(blob, 360, 0.8)]);
  await blobs.set(`${key}:display`, display);
  await blobs.set(`${key}:thumb`, thumb);
  const pending = new Set(store.meta.pendingImages || []);
  pending.add(key);
  store.setMeta({ pendingImages: [...pending] });
  return { ref: { key, keepOffline: keepOffline || undefined }, exif };
}

/** Object URL for an image ref, from the local cache or Drive. Resolves null if unavailable. */
export async function imageUrl(ref, size = 'thumb') {
  if (!ref?.key) return null;
  const k = `${ref.key}:${size}`;
  if (urlCache.has(k)) return urlCache.get(k);
  let blob = await blobs.get(k);
  if (!blob) {
    const id = size === 'thumb' ? (ref.thumbDriveId || ref.driveId) : ref.driveId;
    if (id && driveFetcher && navigator.onLine) {
      try {
        blob = await driveFetcher(id);
        await blobs.set(k, blob);
      } catch (e) {
        console.warn('Image fetch failed', e);
      }
    }
    if (!blob && size === 'display') return imageUrl(ref, 'thumb');
  }
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(k, url);
  return url;
}

/** Fill an <img> once its source is available. */
export function bindImage(img, ref, size = 'thumb') {
  img.classList.add('loading');
  imageUrl(ref, size).then(u => {
    if (u) img.src = u; else img.classList.add('missing');
    img.classList.remove('loading');
  });
  return img;
}

export async function deleteLocalImage(ref) {
  if (!ref?.key) return;
  await blobs.del(`${ref.key}:display`);
  await blobs.del(`${ref.key}:thumb`);
}

// ---------- Picture matching ----------
/**
 * 64-bit difference hash: the picture shrunk to 9x8 grey pixels, one bit per left/right brightness step.
 * Resized or re-compressed copies of the same photo get the same or a very close hash.
 */
export async function imageHash(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { return null; }
  const c = document.createElement('canvas');
  c.width = 9; c.height = 8;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, 9, 8);
  const px = ctx.getImageData(0, 0, 9, 8).data;
  const g = i => px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g(y * 9 + x) > g(y * 9 + x + 1) ? '1' : '0';
  return bits;
}
export function hashDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/** Hash of a stored image ref, from its thumbnail. */
export async function refHash(ref) {
  const u = await imageUrl(ref, 'thumb');
  if (!u) return null;
  return imageHash(await (await fetch(u)).blob());
}

// ---------- Photo stats (similarity hash + sharpness), cached on this device ----------
let statsCache = null;
let statsDirty = false;
async function loadStats() {
  if (!statsCache) statsCache = (await kv.get('photoStats')) || {};
  return statsCache;
}
function saveStatsSoon() {
  if (statsDirty) return;
  statsDirty = true;
  setTimeout(() => { statsDirty = false; kv.set('photoStats', statsCache); }, 2000);
}
/** Cached stats for a ref without computing (null if not known yet). */
export function cachedStats(ref) { return ref?.key && statsCache ? statsCache[ref.key] || null : null; }
export async function ensureStatsLoaded() { await loadStats(); }

/** { hash, sharp } for an image ref: hash for grouping similar shots, sharp = edge strength (higher is sharper). */
export async function photoStats(ref) {
  if (!ref?.key) return null;
  const cache = await loadStats();
  if (cache[ref.key]) return cache[ref.key];
  const u = await imageUrl(ref, 'thumb');
  if (!u) return null;
  let bmp;
  try { bmp = await createImageBitmap(await (await fetch(u)).blob()); } catch { return null; }
  const hash = await imageHash(await (await fetch(u)).blob());
  const S = 200, k = Math.min(1, S / Math.max(bmp.width, bmp.height));
  const w = Math.max(3, Math.round(bmp.width * k)), hh = Math.max(3, Math.round(bmp.height * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, hh);
  const px = ctx.getImageData(0, 0, w, hh).data;
  const g = new Float32Array(w * hh);
  for (let i = 0; i < w * hh; i++) g[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < hh - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const lap = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    sum += lap; sum2 += lap * lap; n++;
  }
  const sharp = Math.round(sum2 / n - (sum / n) ** 2);
  cache[ref.key] = { hash, sharp };
  saveStatsSoon();
  return cache[ref.key];
}

// ---------- EXIF ----------
// Reads DateTimeOriginal (+ offset and sub-seconds), Make and Model from a JPEG.
export async function readExif(blob) {
  const buf = await blob.slice(0, 256 * 1024).arrayBuffer();
  const v = new DataView(buf);
  if (v.getUint16(0) !== 0xffd8) return null;
  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) return parseTiff(v, off + 10);
    if ((marker & 0xff00) !== 0xff00) break;
    off += 2 + len;
  }
  return null;
}

function parseTiff(v, start) {
  const le = v.getUint16(start) === 0x4949;
  const u16 = o => v.getUint16(start + o, le);
  const u32 = o => v.getUint32(start + o, le);
  const str = (o, n) => {
    let s = '';
    for (let i = 0; i < n; i++) {
      const c = v.getUint8(start + o + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const readIfd = o => {
    const out = {};
    const n = u16(o);
    for (let i = 0; i < n; i++) {
      const e = o + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const valOff = count > 4 || type !== 2 ? u32(e + 8) : e + 8;
      if (type === 2) out[tag] = str(count > 4 ? valOff : e + 8, count);
      else if (type === 4) out[tag] = u32(e + 8);
      else if (type === 3) out[tag] = u16(e + 8);
    }
    return out;
  };
  const ifd0 = readIfd(u32(4));
  const exif = ifd0[0x8769] ? readIfd(ifd0[0x8769]) : {};
  const dt = exif[0x9003] || exif[0x9004] || ifd0[0x132];
  let date = null;
  if (dt) {
    const m = dt.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
    if (m) date = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }
  return {
    date,
    offset: exif[0x9011] || null,
    make: ifd0[0x10f] || null,
    model: ifd0[0x110] || null,
    camera: [ifd0[0x10f], ifd0[0x110]].filter(Boolean).join(' ') || null,
  };
}
