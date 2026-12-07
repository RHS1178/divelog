// Settings and Import/Export screens.
import { h, toast, setUnits } from './util.js';
import { store } from './store.js';
import * as drive from './drive.js';
import { importDivingLog, importFit, exportBackup, restoreBackup, exportUddf, pinIfFits } from './importer.js';
import { imageUrl } from './images.js';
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

  return h('section.page', h('div.page-head', h('h1', 'Import and export')), status, dlCard, fitCard, exportCard);
}
