// Settings and Import/Export screens.
import { h, toast, setUnits } from './util.js';
import { store } from './store.js';
import * as drive from './drive.js';
import { importDivingLog, importFit, exportBackup, restoreBackup, exportUddf, pinIfFits } from './importer.js';
import { imageUrl, readExif, refHash, hashDistance, deleteLocalImage } from './images.js';
import { addPhotosToDive } from './views.js';
import { clockOffset } from './profile.js';
import { diveStart } from './util.js';
import { clearAll } from './idb.js';
import { go } from './router.js';

const card = (title, ...kids) => h('div.card', h('h2', title), ...kids);

export function settingsView() {
  const s = store.settings;
  const signedIn = !!drive.token();
  const st = drive.getSyncState();

  // --- Google Drive ---
  const clientIn = h('input', { type: 'text', value: drive.clientId(), placeholder: 'xxxxxxxx.apps.googleusercontent.com' });
  const folderIn = h('input', { type: 'text', placeholder: 'Paste a Drive folder link (optional)' });
  const driveCard = card('Google Drive',
    h('p.help', signedIn ? `Signed in${drive.accountEmail() ? ' as ' + drive.accountEmail() : ''}. ` : 'Not signed in. ',
      store.meta.lastSync ? `Last synced ${new Date(store.meta.lastSync).toLocaleString()}.` : 'Not synced yet.',
      st.error ? ` Last error: ${st.error}` : ''),
    h('div.row-actions',
      signedIn ? h('button.btn.primary', { onclick: async () => { await drive.sync(); go('#/settings'); } }, 'Sync now')
        : h('button.btn.primary', { onclick: () => { try { drive.setClientId(clientIn.value); drive.signIn(); } catch (e) { alert(e.message); } } }, 'Sign in with Google'),
      signedIn ? h('button.btn.ghost', { onclick: () => { drive.signOut(); go('#/settings'); } }, 'Sign out') : null),
    h('div.field', h('label', 'Google client ID'), clientIn,
      h('small.help', 'From your Google Cloud project (see the setup guide). Saved on this device only.'),
      h('button.btn.small', { onclick: () => { drive.setClientId(clientIn.value); toast('Client ID saved'); } }, 'Save client ID')),
    h('div.field', h('label', 'Shared log folder'),
      h('small.help', drive.folderId() ? `Using Drive folder ${drive.folderId()}.` : 'The app creates a "Dive Log" folder in your Drive. To use a family member\'s shared log instead, paste the link to their Dive Log folder.'),
      folderIn,
      h('div.row-actions',
        h('button.btn.small', { onclick: () => {
          const id = drive.parseFolderLink(folderIn.value);
          if (!id) { alert('That does not look like a Google Drive folder link.'); return; }
          drive.setFolderId(id); toast('Folder set. Syncing will use it.'); drive.sync();
        } }, 'Use this folder'),
        drive.folderId() ? h('button.btn.small.ghost', { onclick: () => { drive.setFolderId(null); go('#/settings'); } }, 'Forget folder') : null)));

  // --- Units ---
  const unitsCard = card('Units', h('div.seg', ['imperial', 'metric'].map(u => h('button.btn' + (s.units === u ? '.primary' : '.ghost'), {
    onclick: () => { store.saveSettings({ units: u }); setUnits(u); go('#/settings'); } }, u === 'imperial' ? 'Feet, psi, °F, lb' : 'Meters, bar, °C, kg'))));

  // --- Camera clocks ---
  const cams = [...new Set(store.all('photos').map(p => p.camera || (p.exifTime ? 'Unknown camera' : null)).filter(Boolean))].sort();
  const rules = s.clockRules || [];
  const ruleRows = rules.map(r => h('div.cam-row', h('span.grow', `${r.camera}: ${r.seconds > 0 ? '+' : ''}${r.seconds} s`,
    h('small', r.from || r.to ? ` (${r.from || '…'} to ${r.to || '…'})` : ' (all dates)')),
    h('button.btn.small.ghost.danger', { onclick: () => { saveRules(rules.filter(x => x !== r)); } }, 'Remove')));
  const camSel = h('select', cams.map(c => h('option', { value: c }, c)));
  const fromIn = h('input', { type: 'date' }), toIn = h('input', { type: 'date' });
  const secIn = h('input', { type: 'number', step: 1, placeholder: 'Seconds, e.g. 3600' });
  const camCard = card('Camera clocks',
    h('p.help', 'Photos are placed on the profile from their timestamps. If a camera clock was wrong, add a correction in seconds (one hour is 3600; negative subtracts), for all dates or for a trip. Photos you placed by hand stay put. Placing one photo by hand also offers to correct the rest from that dive.'),
    ruleRows.length ? ruleRows : h('p.empty', 'No corrections.'),
    cams.length ? h('div.rule-add', camSel, h('label', 'From', fromIn), h('label', 'To', toIn), secIn,
      h('button.btn.small', { onclick: () => {
        if (!secIn.value) { alert('Enter the correction in seconds.'); return; }
        saveRules([...rules, { id: crypto.randomUUID?.() || String(Date.now()), camera: camSel.value, from: fromIn.value || null, to: toIn.value || null, seconds: Number(secIn.value) }]);
      } }, 'Add correction')) : h('p.empty', 'No photos with timestamps yet.'));

  // --- Labels ---
  const labelEditor = (name, title) => {
    const entries = Object.entries(s.labels[name] || {});
    const inputs = entries.map(([k, v]) => [k, h('input', { type: 'text', value: v })]);
    return h('div.label-edit', h('b', title), inputs.map(([k, inp]) => h('div.cam-row', h('small', `Code ${k}`), inp)),
      h('button.btn.small', { onclick: () => {
        const labels = { ...s.labels, [name]: Object.fromEntries(inputs.map(([k, inp]) => [k, inp.value.trim() || k])) };
        store.saveSettings({ labels }); toast('Labels saved');
      } }, 'Save'));
  };
  const customIns = s.customFieldLabels.map(l => h('input', { type: 'text', value: l }));
  const typesIn = h('textarea', { rows: 4 }, s.diveTypes.join('\n'));
  const labelsCard = card('Lists and labels',
    h('p.help', 'Diving Log stored these as numbers; the names were inferred from your dives. Correct any that are wrong.'),
    h('div.grid2', labelEditor('entry', 'Entry'), labelEditor('visibility', 'Visibility'), labelEditor('water', 'Water'), labelEditor('tankType', 'Tank material')),
    h('div.field', h('label', 'Custom field names'), h('div.grid2', customIns),
      h('button.btn.small', { onclick: () => { store.saveSettings({ customFieldLabels: customIns.map((i, n) => i.value.trim() || `Custom ${n + 1}`) }); toast('Saved'); } }, 'Save names')),
    h('div.field', h('label', 'Dive types (one per line)'), typesIn,
      h('button.btn.small', { onclick: () => { store.saveSettings({ diveTypes: typesIn.value.split('\n').map(t => t.trim()).filter(Boolean) }); toast('Saved'); } }, 'Save dive types')));

  // --- Offline ---
  const prog = h('small.help');
  const offlineCard = card('Offline use',
    h('p.help', 'Everything you log is saved on this device first and synced when you have a connection. To browse photos without signal, download them to this device before the trip.'),
    h('div.row-actions',
      h('button.btn', { onclick: async () => {
        const photos = store.all('photos').filter(p => p.image);
        let n = 0;
        for (const p of photos) { await imageUrl(p.image, 'thumb'); if (++n % 10 === 0) prog.textContent = `${n} of ${photos.length}`; }
        prog.textContent = `${photos.length} thumbnails on this device.`;
      } }, 'Download thumbnails'),
      h('button.btn.ghost', { onclick: async () => {
        const photos = store.all('photos').filter(p => p.image);
        let n = 0;
        for (const p of photos) { await imageUrl(p.image, 'display'); if (++n % 5 === 0) prog.textContent = `${n} of ${photos.length}`; }
        prog.textContent = `${photos.length} full photos on this device.`;
      } }, 'Download full photos')), prog);

  const dangerCard = card('This device',
    h('p.help', `${store.all('dives').length} dives stored here. ${(store.meta.pendingImages || []).length} pictures waiting to upload.${store.meta.dirty ? ' Some changes have not synced yet.' : ''}`),
    h('button.btn.ghost.danger', { onclick: async () => {
      if (store.meta.dirty && !confirm('Some changes have not synced to Google Drive and will be lost. Continue?')) return;
      if (!confirm('Remove all dive log data from this device? Your Google Drive copy is not affected.')) return;
      await clearAll(); location.reload();
    } }, 'Remove data from this device'));

  return h('section.page', h('div.page-head', h('h1', 'Settings')), driveCard, unitsCard, camCard, labelsCard, offlineCard, dangerCard);
}

function saveRules(rules) {
  store.saveSettings({ clockRules: rules });
  const moved = repinAll();
  toast(`Saved. ${moved} photos re-placed.`);
  go('#/settings');
}

/** Re-place every photo that was placed by timestamp (or not placed yet). Returns how many moved. */
export function repinAll(filter = () => true) {
  let moved = 0;
  for (const p of store.all('photos')) {
    if (p.pinSource === 'manual' || !p.exifTime || !filter(p)) continue;
    const dive = store.get('dives', p.diveId);
    if (!dive) continue;
    const before = p.profileSec;
    p.profileSec = null; p.pinSource = null;
    pinIfFits(p, dive);
    if (p.profileSec !== before) { store.put('photos', p); moved++; }
  }
  return moved;
}

/** The dive a photo was taken on: same local date, time within the dive (15 minutes either side). */
function diveForShot(shot, camera) {
  const p = n => String(n).padStart(2, '0');
  const date = `${shot.getFullYear()}-${p(shot.getMonth() + 1)}-${p(shot.getDate())}`;
  const t = shot.getTime() + clockOffset(camera, date) * 1000;
  let best = null, bestGap = Infinity;
  for (const d of store.all('dives')) {
    const start = diveStart(d);
    if (!start) continue;
    const dur = ((d.durationMin || 0) * 60 || (d.profile ? d.profile.depthsCm.length * d.profile.intervalSec : 3600)) * 1000;
    const margin = 15 * 60 * 1000;
    if (t < start - margin || t > start.getTime() + dur + margin) continue;
    const gap = t < start ? start - t : t > start.getTime() + dur ? t - start.getTime() - dur : 0;
    if (gap < bestGap) { best = d; bestGap = gap; }
  }
  return best;
}

export async function addOriginalsToDives(files, say = () => {}) {
  const groups = new Map();
  let noTime = 0, noDive = 0, n = 0;
  for (const f of files) {
    const ex = await readExif(f).catch(() => null);
    if (++n % 20 === 0) say(`Reading timestamps ${n} of ${files.length}`);
    if (!ex?.date) { noTime++; continue; }
    const d = diveForShot(ex.date, ex.camera || 'Unknown camera');
    if (!d) { noDive++; continue; }
    if (!groups.has(d.id)) groups.set(d.id, { dive: d, files: [] });
    groups.get(d.id).files.push(f);
  }
  const total = { replaced: 0, added: 0, pinned: 0, skipped: 0, dives: groups.size, noTime, noDive };
  let g = 0;
  for (const { dive, files: list } of groups.values()) {
    say(`Adding photos to dive ${dive.number} (${++g} of ${groups.size})`);
    const r = await addPhotosToDive(dive, list);
    total.replaced += r.replaced; total.added += r.added; total.pinned += r.pinned; total.skipped += r.skipped;
  }
  return total;
}

/**
 * Duplicate photos on the same dive:
 *  1. the same timestamp more than once (keep the one with a caption or hand placement, else the first);
 *  2. a copy with no timestamp whose picture matches a timestamped photo (keep the timestamped one);
 *  3. two copies with no timestamp and the same picture (keep the first).
 * Returns [{ keep, remove, caption }].
 */
export async function findDuplicatePhotos(say = () => {}) {
  const byDive = new Map();
  for (const p of store.all('photos')) {
    if (!byDive.has(p.diveId)) byDive.set(p.diveId, []);
    byDive.get(p.diveId).push(p);
  }
  const out = [];
  const score = p => (p.description ? 2 : 0) + (p.pinSource === 'manual' ? 1 : 0);
  let n = 0;
  for (const list of byDive.values()) {
    say(`Checking dive ${++n} of ${byDive.size}`);
    const gone = new Set();
    // 1. same timestamp
    const byTime = new Map();
    for (const p of list) if (p.exifTime) {
      const k = p.exifTime + '|' + (p.camera || '');
      if (!byTime.has(k)) byTime.set(k, []);
      byTime.get(k).push(p);
    }
    for (const group of byTime.values()) {
      if (group.length < 2) continue;
      // Burst shots can share a second, so the pictures must also match.
      const gh = new Map();
      for (const p of group) gh.set(p.id, await refHash(p.image));
      const sorted = [...group].sort((a, b) => score(b) - score(a));
      const keepers = [];
      for (const p of sorted) {
        const keep = keepers.find(k => hashDistance(gh.get(k.id), gh.get(p.id)) <= 10);
        if (keep) { out.push({ keep, remove: p, caption: p.description }); gone.add(p.id); }
        else keepers.push(p);
      }
    }
    // 2 and 3. pictures without timestamps
    const noTime = list.filter(p => !p.exifTime && p.image);
    if (!noTime.length) continue;
    const timed = list.filter(p => p.exifTime && p.image && !gone.has(p.id));
    if (!timed.length && noTime.length < 2) continue;
    const hash = new Map();
    for (const p of [...timed, ...noTime]) hash.set(p.id, await refHash(p.image));
    const kept = [];
    for (const p of noTime) {
      let match = null, best = 11;
      for (const t of timed) { const d = hashDistance(hash.get(p.id), hash.get(t.id)); if (d < best) { best = d; match = t; } }
      if (!match) for (const k of kept) { if (hashDistance(hash.get(p.id), hash.get(k.id)) <= 4) { match = k; break; } }
      if (match) out.push({ keep: match, remove: p, caption: p.description });
      else kept.push(p);
    }
  }
  return out;
}

export function importView() {
  const status = h('p.status');
  const say = t => { status.textContent = t; };

  const pkgIn = h('input', { type: 'file', multiple: true, webkitdirectory: true });
  const photosIn = h('input', { type: 'file', multiple: true, webkitdirectory: true });
  const dlCard = card('Import from Diving Log',
    h('p.help', 'Step 1: choose the "Dive Log App Import" folder (it holds divelog.json and an images folder). Step 2: choose your Diving Log "Dive Photos" folder. Then press Import. Run this on a computer; it replaces the dives on this device.'),
    h('div.field', h('label', '1. Import package folder'), pkgIn),
    h('div.field', h('label', '2. Dive Photos folder'), photosIn),
    h('button.btn.primary', { onclick: async () => {
      const files = [...pkgIn.files, ...photosIn.files];
      if (!files.length) { alert('Choose the import folder first.'); return; }
      if (!store.isEmpty() && !confirm('This replaces the dives on this device with the Diving Log data. Continue?')) return;
      try {
        say('Reading…');
        const r = await importDivingLog(files, say);
        say(`Imported ${store.all('dives').length} dives and ${r.photos} photos (${r.pinned} placed on profiles by timestamp).` +
          (r.missing.length ? ` ${r.missing.length} photo files were not found and can be added later.` : '') +
          (drive.token() ? ' Uploading to Google Drive…' : ' Sign in under Settings to upload to Google Drive.'));
        if (drive.token()) drive.sync({ onProgress: m => say(m) }).then(ok => ok && say(`Done. ${store.all('dives').length} dives and ${r.photos} photos are in Google Drive.`));
      } catch (e) { console.error(e); say('Import failed: ' + e.message); }
    } }, 'Import'));

  const origIn = h('input', { type: 'file', multiple: true, webkitdirectory: true });
  const origCard = card('Add original photos to all dives',
    h('p.help', 'Choose a folder of original photos (with their timestamps) from any number of trips. Each photo goes to the dive it was taken on, using its timestamp. A photo that matches a copy already on that dive replaces the copy and keeps its caption; others are added as new photos.'),
    origIn,
    h('button.btn', { onclick: async () => {
      const files = [...origIn.files].filter(f => /\.(jpe?g|heic|png)$/i.test(f.name));
      if (!files.length) { alert('Choose a folder of photos first.'); return; }
      try {
        const r = await addOriginalsToDives(files, say);
        say(`Done. ${r.replaced} copies replaced with originals and ${r.added} photos added, across ${r.dives} dives; ${r.pinned} placed on profiles.` +
          (r.skipped ? ` ${r.skipped} were already in the log and skipped.` : '') + (r.noTime ? ` ${r.noTime} had no timestamp.` : '') + (r.noDive ? ` ${r.noDive} were not taken during a logged dive.` : ''));
      } catch (e) { console.error(e); say('Failed: ' + e.message); }
    } }, 'Add photos'));

  const dupOut = h('div');
  const dupCard = card('Remove duplicate photos',
    h('p.help', 'Finds photos that appear more than once on the same dive: the same timestamp twice, or an old copy without a timestamp next to its original. One of each is kept, with its caption and its place on the profile.'),
    h('button.btn', { onclick: async () => {
      dupOut.replaceChildren(h('p.help', 'Checking…'));
      const found = await findDuplicatePhotos(say);
      say('');
      if (!found.length) { dupOut.replaceChildren(h('p.help', 'No duplicates found.')); return; }
      const dives = new Set(found.map(f => f.remove.diveId)).size;
      dupOut.replaceChildren(
        h('p', `Found ${found.length} duplicate photos on ${dives} dives.`),
        h('button.btn.primary', { onclick: () => {
          if (!confirm(`Remove ${found.length} duplicate photos? The copy kept for each is not affected.`)) return;
          for (const f of found) {
            if (f.caption && !f.keep.description) { f.keep.description = f.caption; store.put('photos', f.keep); }
            store.remove('photos', f.remove.id);
            deleteLocalImage(f.remove.image);
          }
          dupOut.replaceChildren(h('p', `Removed ${found.length} duplicates.`));
        } }, `Remove ${found.length} duplicates`));
    } }, 'Find duplicates'), dupOut);

  const fitIn = h('input', { type: 'file', multiple: true, accept: '.fit,.FIT' });
  const fitCard = card('Import Garmin dives (FIT files)',
    h('p.help', 'Export dives from Garmin Connect (activity, gear menu, Export Original) or copy them from the watch, then choose the .fit files. Each becomes a new dive with its depth profile; the site is matched by GPS when one is within about a mile.'),
    fitIn,
    h('button.btn', { onclick: async () => {
      if (!fitIn.files.length) return;
      const r = await importFit([...fitIn.files]);
      say(`Added ${r.created.length} dives.` + (r.skipped.length ? ` Skipped: ${r.skipped.join('; ')}` : ''));
    } }, 'Import FIT files'));

  const bkIn = h('input', { type: 'file', accept: '.json,application/json' });
  const exportCard = card('Backup and export',
    h('div.row-actions',
      h('button.btn', { onclick: exportBackup }, 'Download backup (JSON)'),
      h('button.btn', { onclick: exportUddf }, 'Export UDDF')),
    h('p.help', 'UDDF opens in most dive log programs. The backup holds all records; photos stay in Google Drive.'),
    h('div.field', h('label', 'Restore a backup'), bkIn,
      h('button.btn.small.ghost', { onclick: async () => {
        if (!bkIn.files[0]) return;
        if (!confirm('Replace the data on this device with this backup?')) return;
        try { await restoreBackup(bkIn.files[0]); say('Backup restored.'); } catch (e) { say(e.message); }
      } }, 'Restore')));

  return h('section.page', h('div.page-head', h('h1', 'Import and export')), status, origCard, dupCard, dlCard, fitCard, exportCard);
}
