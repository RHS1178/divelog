// Google sign-in (OAuth redirect flow, which works in an iPhone home-screen app) and
// Google Drive storage: one data file (divelog.json) plus a "photos" folder.
import { GOOGLE_CLIENT_ID, DRIVE_FOLDER_NAME } from './config.js';
import { store, COLLECTIONS } from './store.js';
import { blobs } from './idb.js';
import { setDriveFetcher } from './images.js';
import { nowIso } from './util.js';

const SCOPE = 'https://www.googleapis.com/auth/drive';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const LS = {
  token: 'divelog.token', client: 'divelog.clientId', folder: 'divelog.folderId',
  photos: 'divelog.photosFolderId', state: 'divelog.oauthState', route: 'divelog.returnRoute',
  signedIn: 'divelog.wasSignedIn', tried: 'divelog.silentTried', email: 'divelog.email',
};

export class AuthError extends Error {}

export function clientId() { return localStorage.getItem(LS.client) || GOOGLE_CLIENT_ID; }
export function setClientId(v) { v ? localStorage.setItem(LS.client, v.trim()) : localStorage.removeItem(LS.client); }
export function folderId() { return localStorage.getItem(LS.folder); }
export function setFolderId(v) {
  if (v) localStorage.setItem(LS.folder, v); else localStorage.removeItem(LS.folder);
  localStorage.removeItem(LS.photos);
}
export function wasSignedIn() { return localStorage.getItem(LS.signedIn) === '1'; }
export function accountEmail() { return localStorage.getItem(LS.email); }

function redirectUri() { return location.origin + location.pathname; }

export function token() {
  try {
    const t = JSON.parse(localStorage.getItem(LS.token) || 'null');
    if (t && t.expiresAt - 60000 > Date.now()) return t.accessToken;
  } catch { /* ignore */ }
  return null;
}

/** Leave the page for Google's sign-in, then come back to the same screen. */
export function signIn({ silent = false } = {}) {
  const id = clientId();
  if (!id) throw new Error('Add your Google client ID in Settings first.');
  const state = crypto.getRandomValues(new Uint32Array(4)).join('-');
  sessionStorage.setItem(LS.state, state);
  localStorage.setItem(LS.state, state);
  localStorage.setItem(LS.route, location.hash || '#/dives');
  const p = new URLSearchParams({
    client_id: id, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE,
    include_granted_scopes: 'true', state,
  });
  if (silent) p.set('prompt', 'none');
  const hint = accountEmail();
  if (hint) p.set('login_hint', hint);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
}

export function signOut() {
  const t = token();
  localStorage.removeItem(LS.token);
  localStorage.removeItem(LS.signedIn);
  localStorage.removeItem(LS.email);
  if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + t, { method: 'POST' }).catch(() => {});
}

/** Call at startup. Returns true if the page came back from Google sign-in. */
export function handleRedirect() {
  const hash = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  if (!/access_token=|error=/.test(hash)) return false;
  const p = new URLSearchParams(hash);
  const expected = sessionStorage.getItem(LS.state) || localStorage.getItem(LS.state);
  const route = localStorage.getItem(LS.route) || '#/dives';
  if (p.get('access_token') && p.get('state') === expected) {
    localStorage.setItem(LS.token, JSON.stringify({
      accessToken: p.get('access_token'),
      expiresAt: Date.now() + Number(p.get('expires_in') || 3600) * 1000,
    }));
    localStorage.setItem(LS.signedIn, '1');
    localStorage.removeItem(LS.tried);
  } else if (p.get('error')) {
    sessionStorage.setItem('divelog.authError', p.get('error'));
  }
  history.replaceState(null, '', location.pathname + route);
  return true;
}

/** If the user signed in before but the 1-hour token has expired, renew it quietly once. */
export function maybeSilentRenew() {
  if (token() || !wasSignedIn() || !navigator.onLine || !clientId()) return false;
  const last = Number(localStorage.getItem(LS.tried) || 0);
  if (Date.now() - last < 5 * 60 * 1000) return false;
  localStorage.setItem(LS.tried, String(Date.now()));
  signIn({ silent: true });
  return true;
}

async function api(url, opts = {}) {
  const t = token();
  if (!t) throw new AuthError('Not signed in');
  const res = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.headers || {}) } });
  if (res.status === 401) { localStorage.removeItem(LS.token); throw new AuthError('Sign-in expired'); }
  if (!res.ok) throw new Error(`Google Drive error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}
const q = s => encodeURIComponent(s);

async function rememberEmail() {
  if (accountEmail()) return;
  try {
    const r = await (await api(`${API}/about?fields=user(emailAddress)`)).json();
    if (r.user?.emailAddress) localStorage.setItem(LS.email, r.user.emailAddress);
  } catch { /* not important */ }
}

async function findOne(query) {
  const r = await (await api(`${API}/files?q=${q(query)}&fields=files(id,name,modifiedTime)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=10`)).json();
  return r.files?.[0] || null;
}

async function createFolder(name, parent, appProp) {
  const body = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parent) body.parents = [parent];
  if (appProp) body.appProperties = { divelogApp: appProp };
  return (await (await api(`${API}/files?fields=id&supportsAllDrives=true`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json()).id;
}

export async function ensureFolders() {
  let root = folderId();
  if (!root) {
    const found = await findOne(`appProperties has { key='divelogApp' and value='root' } and trashed=false`)
      || await findOne(`name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false`);
    root = found ? found.id : await createFolder(DRIVE_FOLDER_NAME, null, 'root');
    localStorage.setItem(LS.folder, root);
  }
  let photos = localStorage.getItem(LS.photos);
  if (!photos) {
    const found = await findOne(`name='photos' and '${root}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    photos = found ? found.id : await createFolder('photos', root);
    localStorage.setItem(LS.photos, photos);
  }
  return { root, photos };
}

/** Accepts a Drive folder link or a bare id. */
export function parseFolderLink(text) {
  const m = String(text || '').match(/folders\/([\w-]{10,})/) || String(text || '').match(/^([\w-]{10,})$/);
  return m ? m[1] : null;
}

async function multipart(method, url, metadata, blob) {
  const boundary = 'divelog' + Math.random().toString(36).slice(2);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob,
    `\r\n--${boundary}--`,
  ]);
  return (await api(url, { method, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })).json();
}

export async function fetchFile(id) {
  return (await api(`${API}/files/${id}?alt=media&supportsAllDrives=true`)).blob();
}
setDriveFetcher(fetchFile);

async function uploadImageBlob(blob, name, parent) {
  const r = await multipart('POST', `${UPLOAD}/files?uploadType=multipart&fields=id&supportsAllDrives=true`,
    { name, parents: [parent], mimeType: 'image/jpeg' }, blob);
  return r.id;
}

/** Find every image ref with this key in the data, so Drive ids can be written into it. */
function refsWithKey(key) {
  const hits = [];
  const walk = (v, owner) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(x => walk(x, owner)); return; }
    if (v.key === key) { hits.push({ ref: v, owner }); return; }
    for (const x of Object.values(v)) walk(x, owner);
  };
  for (const c of COLLECTIONS) for (const r of store.all(c)) walk(r, { c, r });
  return hits;
}

let syncing = null;
const syncListeners = new Set();
export function onSyncState(fn) { syncListeners.add(fn); return () => syncListeners.delete(fn); }
let syncState = { busy: false, message: '', error: null };
function setState(s) { syncState = { ...syncState, ...s }; syncListeners.forEach(fn => fn(syncState)); }
export function getSyncState() { return syncState; }

export function sync({ onProgress } = {}) {
  if (syncing) return syncing;
  syncing = (async () => {
    if (!navigator.onLine) { setState({ busy: false, message: 'Offline: changes are saved on this device', error: null }); return false; }
    if (!token()) { setState({ busy: false, message: 'Not signed in', error: null }); return false; }
    setState({ busy: true, message: 'Syncing…', error: null });
    try {
      await rememberEmail();
      const { root, photos } = await ensureFolders();

      // 1. Upload pictures added on this device.
      const pending = [...(store.meta.pendingImages || [])];
      let done = 0;
      for (const key of pending) {
        const hits = refsWithKey(key);
        if (!hits.length) { // the picture was deleted before it uploaded
          store.setMeta({ pendingImages: (store.meta.pendingImages || []).filter(k => k !== key) });
          done++; continue;
        }
        const display = await blobs.get(`${key}:display`);
        const thumb = await blobs.get(`${key}:thumb`);
        const ref0 = hits[0].ref;
        const driveId = ref0.driveId || (display ? await uploadImageBlob(display, `${key}.jpg`, photos) : null);
        const thumbDriveId = ref0.thumbDriveId || (thumb ? await uploadImageBlob(thumb, `${key}-thumb.jpg`, photos) : null);
        for (const { ref, owner } of hits) {
          ref.driveId = driveId;
          ref.thumbDriveId = thumbDriveId;
          store.put(owner.c, owner.r);
        }
        store.setMeta({ pendingImages: (store.meta.pendingImages || []).filter(k => k !== key) });
        done++;
        const msg = `Uploading photos ${done} of ${pending.length}`;
        setState({ message: msg });
        onProgress?.(msg);
      }

      // 2. Merge with the copy in Drive, then save back if anything changed.
      for (let attempt = 0; attempt < 3; attempt++) {
        const file = await findOne(`name='divelog.json' and '${root}' in parents and trashed=false`);
        let remote = null;
        if (file) remote = await (await api(`${API}/files/${file.id}?alt=media&supportsAllDrives=true`)).json();
        const needsUpload = remote ? store.merge(remote) : true;
        if (!needsUpload && !store.meta.dirty) break;
        if (needsUpload) {
          if (file) {
            const meta = await (await api(`${API}/files/${file.id}?fields=modifiedTime&supportsAllDrives=true`)).json();
            if (meta.modifiedTime !== file.modifiedTime) continue; // someone else saved meanwhile: merge again
          }
          const body = new Blob([JSON.stringify(store.snapshot())], { type: 'application/json' });
          if (file) await multipart('PATCH', `${UPLOAD}/files/${file.id}?uploadType=multipart&fields=id&supportsAllDrives=true`, {}, body);
          else await multipart('POST', `${UPLOAD}/files?uploadType=multipart&fields=id&supportsAllDrives=true`, { name: 'divelog.json', parents: [root], mimeType: 'application/json' }, body);
        }
        break;
      }
      store.setMeta({ dirty: false, lastSync: nowIso() });
      setState({ busy: false, message: 'Synced', error: null });
      return true;
    } catch (e) {
      console.error(e);
      setState({ busy: false, message: e instanceof AuthError ? 'Sign in again to sync' : 'Sync failed', error: e.message });
      return false;
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}
