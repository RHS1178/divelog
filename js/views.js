// Screens: dives, sites, map, simple collections, stats, more.
import { h, fmtDate, fmtMinutes, fmt, fmtTank, stars, toast, fmtClock, toDisplay, unitLabel, uuid } from './util.js';
import { store, siteName, buddyName, divesSorted, nextDiveNumber } from './store.js';
import { buildForm, detailRows } from './forms.js';
import { diveSchema, siteSchema, SIMPLE } from './schemas.js';
import { stampCard, photoToStamp } from './stamps.js';
import { addMapLayers } from './maplayers.js';
import { fmtExposure } from './exposure.js';
import { speciesPhotos } from './species.js';
import { bindImage, imageUrl, deleteLocalImage, imageHash, hashDistance, refHash, readExif } from './images.js';
import { renderProfile, photoSecondsFromExif } from './profile.js';
import { photoFromFile, pinIfFits } from './importer.js';
import { go } from './router.js';
import { photoCard } from './photos.js';
import { sacRate, fmtSac } from './gas.js';
import { setPrintRequest } from './print.js';
import { diveLocation, reverseGeocode } from './geo.js';

const labels = n => store.settings.labels[n] || {};

export function page(title, ...content) {
  return h('section.page', h('div.page-head', h('h1', title)), ...content);
}
function headWithActions(title, actions, ...content) {
  return h('section.page', h('div.page-head', h('h1', title), h('div.actions', actions)), ...content);
}
function back(href, text = 'Back') { return h('a.back', { href }, '‹ ', text); }
function confirmDelete(what) { return confirm(`Delete this ${what}? This cannot be undone.`); }

// ---------------- Dive list ----------------
let diveQuery = '';
let diveYear = '';
export function diveList() {
  const all = divesSorted();
  const years = [...new Set(all.map(d => (d.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  const listEl = h('div.list');
  const firstPhoto = new Map();
  for (const p of store.all('photos')) if (p.image && (!firstPhoto.has(p.diveId) || (p.highlight && !firstPhoto.get(p.diveId).highlight))) firstPhoto.set(p.diveId, p);

  const paint = () => {
    const q = diveQuery.toLowerCase();
    const rows = all.filter(d => (!diveYear || (d.date || '').startsWith(diveYear)) && (!q || [
      d.number, siteName(d), diveLocation(d).country, diveLocation(d).city, d.comments, d.boat, d.buddyText,
      ...(d.buddyIds || []).map(id => buddyName(store.get('buddies', id))),
      ...(d.speciesIds || []).map(id => store.get('species', id)?.commonName),
    ].filter(Boolean).join(' ').toLowerCase().includes(q)));
    listEl.replaceChildren(...rows.slice(0, 400).map(d => {
      const ph = firstPhoto.get(d.id);
      return h('a.item.dive-item', { href: `#/dive/${d.id}` },
        h('div.num', '#' + (d.number ?? '')),
        h('div.grow', h('div.title', siteName(d)),
          h('div.sub', [fmtDate(d.date), diveLocation(d).country].filter(Boolean).join(' · '))),
        h('div.metrics', h('b', fmt('depth', d.maxDepthM)), h('span', fmtMinutes(d.durationMin))),
        ph ? bindImage(h('img.thumb', { alt: '' }), ph.image) : h('div.thumb.blank'));
    }));
    if (!rows.length) listEl.append(h('p.empty', all.length ? 'No dives match.' : 'No dives yet. Import your Diving Log data from More, Import, or add a dive.'));
  };
  const search = h('input.search', { type: 'search', placeholder: 'Search site, buddy, marine life, notes', value: diveQuery,
    oninput: e => { diveQuery = e.target.value; paint(); } });
  const yearSel = h('select', { onchange: e => { diveYear = e.target.value; paint(); } },
    h('option', { value: '' }, 'All years'), years.map(y => h('option', { value: y, selected: y === diveYear }, y)));
  paint();
  return headWithActions(`Dives (${all.length})`, h('a.btn.primary', { href: '#/dive/new' }, '+ New dive'),
    h('div.toolbar', search, yearSel), listEl);
}

// ---------------- Dive detail ----------------
let placing = null; // { kind: 'photo'|'bookmark', id }
export function diveDetail(id) {
  const d = store.get('dives', id);
  if (!d) return page('Dive not found', back('#/dives', 'Dives'));
  const photos = store.all('photos').filter(p => p.diveId === id)
    .sort((a, b) => (a.profileSec ?? 1e9) - (b.profileSec ?? 1e9) || (a.exifTime || '').localeCompare(b.exifTime || ''));
  const bookmarks = store.all('bookmarks').filter(b => b.diveId === id).sort((a, b) => (a.timeSec || 0) - (b.timeSec || 0));
  const site = d.siteId && store.get('sites', d.siteId);
  const sorted = divesSorted();
  const i = sorted.findIndex(x => x.id === id);
  const newer = sorted[i - 1], older = sorted[i + 1];

  const tiles = h('div.tiles',
    tile('Max depth', fmt('depth', d.maxDepthM)),
    tile('Bottom time', fmtMinutes(d.durationMin)),
    tile('Water', fmt('temp', d.waterTempC)),
    tile('Avg depth', fmt('depth', d.avgDepthM)),
    tile('Gas rate (SAC)', fmtSac(sacRate(d), { short: true })),
    tile('Air used', d.tank?.startBar && d.tank?.endBar ? `${toDisplay('pressure', d.tank.startBar).toLocaleString('en-US')} → ${fmt('pressure', d.tank.endBar)}` : ''));

  const placingMsg = placing && (placing.kind === 'photo' ? 'Tap the profile where this photo was taken.' : 'Tap the profile to place the bookmark.');
  const profile = renderProfile(d, {
    photos: photos.filter(p => p.showOnProfile), bookmarks, placing: placingMsg,
    onPlace: sec => {
      if (placing?.kind === 'photo') {
        const p = store.get('photos', placing.id);
        if (p) {
          p.profileSec = sec; p.pinSource = 'manual'; p.showOnProfile = true; store.put('photos', p);
          offerClockFix(p, d, sec);
        }
      } else if (placing?.kind === 'bookmark') {
        const label = prompt(`Bookmark at ${fmtClock(sec)}. Label:`, '');
        if (label !== null) store.put('bookmarks', { diveId: id, timeSec: sec, label: label || 'Bookmark', comments: null, photoId: null });
      }
      placing = null;
      rerender();
    },
    onPinMove: (p, sec) => { p.profileSec = sec; p.pinSource = 'manual'; store.put('photos', p); toast(`Photo moved to ${fmtClock(sec)}`); },
    onPinClick: p => openPhoto(p.id, photos.map(x => x.id)),
  });

  const fileIn = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const files = [...fileIn.files];
    fileIn.value = '';
    if (!files.length) return;
    toast(`Adding ${files.length} photo${files.length > 1 ? 's' : ''}…`);
    const r = await addPhotosToDive(d, files);
    toast([r.replaced ? `${r.replaced} replaced with originals` : null, r.added ? `${r.added} added` : null,
      `${r.pinned} placed on the profile by timestamp`, r.skipped ? `${r.skipped} already here, skipped` : null].filter(Boolean).join(', '), 4500);
  } });

  const photosCard = photoCard(d, photos, { openPhoto, fileIn });

  const bmList = bookmarks.length ? h('ul.bookmarks', bookmarks.map(b => h('li',
    h('b', fmtClock(b.timeSec || 0)), ' ', b.label || 'Bookmark',
    b.photoId ? ' (photo)' : '',
    h('button.link', { onclick: () => { const l = prompt('Bookmark label', b.label || ''); if (l !== null) { b.label = l; store.put('bookmarks', b); } } }, 'Rename'),
    h('button.link.danger', { onclick: () => store.remove('bookmarks', b.id) }, 'Delete')))) : null;

  const sec = (title, el) => el ? h('div.card', h('h2', title), el) : null;
  const L = labels;
  const buddies = (d.buddyIds || []).map(b => store.get('buddies', b)).filter(Boolean);
  const gear = (d.equipmentIds || []).map(e => store.get('equipment', e)).filter(Boolean);
  const species = (d.speciesIds || []).map(e => store.get('species', e)).filter(Boolean);
  const trip = d.tripId && store.get('trips', d.tripId);
  const shop = d.shopId && store.get('shops', d.shopId);
  const custom = (d.custom || []).map((v, idx) => ({ k: `custom.${idx}`, label: store.settings.customFieldLabels[idx] })).filter((f, idx) => d.custom?.[idx]);

  return h('section.page.dive',
    h('div.page-head',
      h('div', back('#/dives', 'Dives'), h('h1', `#${d.number ?? ''} ${siteName(d)}`),
        h('div.sub', [fmtDate(d.date), d.time, diveLocation(d).city, diveLocation(d).country].filter(Boolean).join(' · '), d.rating ? h('span.stars', ' ' + stars(d.rating)) : null)),
      h('div.actions',
        h('a.btn', { href: `#/dive/${id}/edit` }, 'Edit'),
        h('button.btn', { onclick: () => { setPrintRequest({ mode: 'ids', ids: [id] }); go('#/print'); } }, 'Print'),
        h('button.btn.ghost.danger', { onclick: () => { if (confirmDelete('dive')) { store.remove('dives', id); go('#/dives'); } } }, 'Delete'))),
    tiles,
    h('div.card', h('div.card-head', h('h2', 'Profile'),
      h('button.btn.small', { onclick: () => { placing = { kind: 'bookmark' }; rerender(); } }, '+ Bookmark')), profile, bmList),
    photosCard,
    h('div.grid2',
      sec('Conditions', detailRows([
        { k: 'water', label: 'Water', format: v => L('water')[v] },
        { k: 'entry', label: 'Entry', format: v => L('entry')[v] },
        { k: 'airTempC', label: 'Air temp', type: 'unit', kind: 'temp' },
        { k: 'visibility', label: 'Visibility', format: (v, r) => [L('visibility')[v], r.visHor].filter(Boolean).join(', ') },
        { k: 'weather', label: 'Weather' }, { k: 'surface', label: 'Surface' }, { k: 'current', label: 'Current' },
        { k: 'altitude', label: 'Altitude' }, { k: 'surfaceInterval', label: 'Surface interval' },
        { k: 'diveTypes', label: 'Type', format: v => (v || []).join(', ') },
      ], d)),
      sec('Gas and gear', detailRows([
        { k: 'tank.type', label: 'Tank', format: (v, r) => [L('tankType')[v], fmtTank(r.tank)].filter(Boolean).join(', ') },
        { k: 'tank.startBar', label: 'Pressure', format: (v, r) => v ? `${fmt('pressure', v)} → ${fmt('pressure', r.tank?.endBar)}` : '' },
        { k: 'tank.o2', label: 'Gas', format: (v, r) => v && v !== 21 ? `Nitrox ${v}%` + (r.tank?.he ? `, He ${r.tank.he}%` : '') : (v ? 'Air' : '') },
        { k: 'tank.endBar', label: 'Gas rate (SAC)', format: () => fmtSac(sacRate(d)) },
        { k: 'gas', label: 'Gas notes' }, { k: 'cns', label: 'CNS / OTU' },
        { k: 'weightKg', label: 'Weight', type: 'unit', kind: 'weight' },
        { k: 'exposure', label: 'Exposure suit', format: () => fmtExposure(d) }, { k: 'computer', label: 'Computer' },
        { k: 'equipmentIds', label: 'Equipment', format: () => gear.map(g => g.name).join(', ') },
        { k: 'tanks', label: 'Extra tanks', format: v => (v || []).length > 1 ? `${v.length} tanks` : '' },
      ], d)),
      sec('People and places', detailRows([
        { k: 'buddyIds', label: 'Buddies', format: (v, r) => buddies.length ? linkList(buddies.map(b => [buddyName(b), `#/c/buddies/${b.id}`])) : r.buddyText },
        { k: 'divemaster', label: 'Divemaster' }, { k: 'boat', label: 'Boat' },
        { k: 'siteId', label: 'Site', format: () => site ? linkList([[site.name, `#/site/${site.id}`]]) : d.siteText },
        { k: 'tripId', label: 'Trip', format: () => trip ? linkList([[trip.name, `#/c/trips/${trip.id}`]]) : '' },
        { k: 'shopId', label: 'Dive shop', format: () => shop ? linkList([[shop.name, `#/c/shops/${shop.id}`]]) : '' },
      ], d)),
      species.length ? sec('Marine life', h('div.life-chips', species.map(s => { const ph = speciesPhotos(s)[0];
        return h('a.life-chip', { href: `#/life/${s.id}` }, ph ? bindImage(h('img', { alt: '' }), ph.ref) : h('span.life-blank', '🐟'), s.commonName || 'Unnamed'); }))) : null,
      d.comments ? sec('Notes', h('p.notes', d.comments)) : null,
      custom.length ? sec('Custom fields', detailRows(custom, d)) : null,
      stampCard(d)),
    h('div.pager', older ? h('a.btn.ghost', { href: `#/dive/${older.id}` }, `‹ #${older.number}`) : h('span'),
      newer ? h('a.btn.ghost', { href: `#/dive/${newer.id}` }, `#${newer.number} ›`) : h('span')));
}

/** After a timestamped photo is placed by hand, offer to correct that camera's clock for the dive's date. */
function offerClockFix(p, dive, sec) {
  const raw = photoSecondsFromExif(p, dive, { raw: true });
  if (raw == null) return;
  const seconds = Math.round(sec - raw);
  const others = store.all('photos').filter(x => x.id !== p.id && x.exifTime && (x.camera || 'Unknown camera') === (p.camera || 'Unknown camera')
    && x.pinSource !== 'manual' && x.exifTime.slice(0, 10) === p.exifTime.slice(0, 10));
  if (Math.abs(seconds) < 30) return;
  const shift = Math.abs(seconds) >= 3600 ? `${(seconds / 3600).toFixed(1)} hours` : `${Math.round(seconds / 60)} minutes`;
  if (!confirm(`This photo's camera clock looks ${seconds > 0 ? 'slow' : 'fast'} by about ${shift}. Correct the clock for ${p.camera || 'this camera'} on ${p.exifTime.slice(0, 10)}${others.length ? ` and re-place ${others.length} other photo${others.length > 1 ? 's' : ''}` : ''}?`)) return;
  const date = p.exifTime.slice(0, 10);
  const rules = (store.settings.clockRules || []).filter(r => !(r.camera === (p.camera || 'Unknown camera') && r.from === date && r.to === date));
  rules.push({ id: uuid(), camera: p.camera || 'Unknown camera', from: date, to: date, seconds });
  store.saveSettings({ clockRules: rules });
  let moved = 0;
  for (const x of others) {
    const xd = store.get('dives', x.diveId);
    x.profileSec = null; x.pinSource = null;
    if (pinIfFits(x, xd)) moved++;
    store.put('photos', x);
  }
  toast(`Clock corrected. ${moved} other photo${moved === 1 ? '' : 's'} placed.`);
}

/**
 * Add picture files to a dive. A file that looks the same as a photo already on the dive that has no
 * timestamp replaces that photo (keeping its caption and id), so re-adding originals does not duplicate.
 */
export async function addPhotosToDive(d, files) {
  const candidates = store.all('photos').filter(p => p.diveId === d.id && p.image && !p.exifTime);
  const hashes = new Map();
  for (const c of candidates) hashes.set(c.id, await refHash(c.image));
  const used = new Set();
  const haveTimes = new Set(store.all('photos').filter(p => p.diveId === d.id && p.exifTime).map(p => p.exifTime));
  let replaced = 0, added = 0, pinned = 0, skipped = 0;
  for (const f of files) {
    const ex = await readExif(f).catch(() => null);
    if (ex?.date && haveTimes.has(localIsoTime(ex.date))) { skipped++; continue; } // already on this dive
    const hash = await imageHash(f);
    let best = null, bestD = 11; // up to 10 of 64 bits may differ
    for (const c of candidates) {
      if (used.has(c.id)) continue;
      const dist = hashDistance(hash, hashes.get(c.id));
      if (dist < bestD) { best = c; bestD = dist; }
    }
    if (best) {
      used.add(best.id);
      const p = await photoFromFile(f, d, { id: best.id, description: best.description });
      if (best.pinSource === 'manual' && p.profileSec == null) { p.profileSec = best.profileSec; p.pinSource = 'manual'; }
      if (best.showOnProfile) p.showOnProfile = true;
      if (best.highlight) p.highlight = true;
      if (p.profileSec != null) pinned++;
      const oldRef = best.image;
      store.put('photos', p);
      deleteLocalImage(oldRef);
      replaced++;
    } else {
      const p = await photoFromFile(f, d);
      if (p.profileSec != null) pinned++;
      store.put('photos', p);
      added++;
    }
  }
  return { replaced, added, pinned, skipped };
}

function localIsoTime(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function tile(label, value) { return value ? h('div.tile', h('small', label), h('b', value)) : null; }
function linkList(items) { return h('span', items.map(([t, href], i) => [i ? ', ' : '', h('a', { href }, t)])); }
function rerender() { window.dispatchEvent(new Event('hashchange')); }

// ---------------- Photo viewer ----------------
export function openPhoto(photoId, ids) {
  const p = store.get('photos', photoId);
  if (!p) return;
  const dive = store.get('dives', p.diveId);
  const idx = ids.indexOf(photoId);
  const img = h('img.viewer-img', { alt: p.description || '' });
  if (p.image) bindImage(img, p.image, 'display');
  const close = () => { modal.remove(); document.removeEventListener('keydown', key); };
  const nav = step => { const n = ids[idx + step]; if (n) { close(); openPhoto(n, ids); } };
  const key = e => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') nav(1); if (e.key === 'ArrowLeft') nav(-1); };
  document.addEventListener('keydown', key);
  const exifSec = photoSecondsFromExif(p, dive);
  const info = [
    p.profileSec != null ? `Placed at ${fmtClock(p.profileSec)} into the dive${p.pinSource === 'timestamp' ? ' (from timestamp)' : ''}` : 'Not placed on the profile',
    p.exifTime ? `Taken ${p.exifTime.replace('T', ' ')}${p.camera ? ' on ' + p.camera : ''}` : 'No timestamp in this file',
  ];
  const showBox = h('input', { type: 'checkbox', checked: !!p.showOnProfile, disabled: p.profileSec == null, onchange: () => {
    p.showOnProfile = showBox.checked || undefined; store.put('photos', p);
    toast(showBox.checked ? 'Shown on the profile' : 'Hidden from the profile');
  } });
  const showRow = h('label.show-on-profile' + (p.profileSec == null ? '.off' : ''), showBox, ' Show on profile',
    p.profileSec == null ? h('small', ' (place the photo first)') : null);
  const actions = h('div.viewer-actions',
    exifSec != null ? h('button.btn.small', { onclick: () => {
      p.profileSec = Math.max(0, exifSec); p.pinSource = 'timestamp'; p.showOnProfile = true; store.put('photos', p); close(); toast(`Placed at ${fmtClock(p.profileSec)}`);
    } }, 'Place by timestamp') : null,
    h('button.btn.small', { onclick: () => { placing = { kind: 'photo', id: p.id }; close(); rerender(); } }, 'Place by hand'),
    p.profileSec != null ? h('button.btn.small.ghost', { onclick: () => { p.profileSec = null; p.pinSource = null; p.showOnProfile = undefined; store.put('photos', p); close(); } }, 'Remove from profile') : null,
    h('button.btn.small' + (p.highlight ? '.primary' : '.ghost'), { onclick: () => { p.highlight = p.highlight ? undefined : true; store.put('photos', p); close(); openPhoto(p.id, ids); } }, p.highlight ? '★ Highlight' : '☆ Highlight'),
    h('button.btn.small.ghost', { onclick: () => { const t = prompt('Caption', p.description || ''); if (t !== null) { p.description = t || null; store.put('photos', p); close(); openPhoto(p.id, ids); } } }, 'Caption'),
    p.image ? h('button.btn.small.ghost', { onclick: () => { if (photoToStamp(p)) { close(); toast('Moved to stamps and signatures'); } } }, 'Move to stamps') : null,
    p.image ? h('button.btn.small.ghost', { onclick: async () => { const u = await imageUrl(p.image, 'display'); if (u) window.open(u, '_blank'); } }, 'Open full size') : null,
    h('button.btn.small.ghost.danger', { onclick: () => { if (confirmDelete('photo')) { store.remove('photos', p.id); deleteLocalImage(p.image); close(); } } }, 'Delete'));
  const modal = h('div.modal.viewer', { onclick: e => { if (e.target === modal) close(); } },
    h('button.close', { onclick: close, 'aria-label': 'Close' }, '×'),
    idx > 0 ? h('button.navbtn.prev', { onclick: () => nav(-1), 'aria-label': 'Previous' }, '‹') : null,
    idx < ids.length - 1 ? h('button.navbtn.next', { onclick: () => nav(1), 'aria-label': 'Next' }, '›') : null,
    h('div.viewer-body', img, h('div.viewer-info', p.description ? h('p', p.description) : null, info.map(t => h('small', t)), showRow, actions)));
  document.body.append(modal);
}

// ---------------- Dive edit ----------------
export function diveEdit(id) {
  const isNew = !id;
  const last = divesSorted()[0];
  const rec = isNew ? {
    number: nextDiveNumber(), date: new Date().toISOString().slice(0, 10),
    time: new Date().toTimeString().slice(0, 5), buddyIds: [...(last?.buddyIds || [])],
    equipmentIds: [...(last?.equipmentIds || [])], speciesIds: [], diveTypes: [], custom: Array(10).fill(null),
    tank: { ...(last?.tank || {}), startBar: null, endBar: null }, water: last?.water, suit: last?.suit, exposure: last?.exposure ? structuredClone(last.exposure) : null,
    computer: last?.computer, weightKg: last?.weightKg, tripId: last?.tripId, shopId: last?.shopId, boat: last?.boat,
  } : store.get('dives', id);
  if (!rec) return page('Dive not found');
  const form = buildForm(diveSchema(), rec, {
    onSubmit: v => { const saved = store.put('dives', v); toast('Dive saved'); go(`#/dive/${saved.id}`); },
    onCancel: () => history.back(),
  });
  const newSite = h('button.btn.small.ghost', { type: 'button', onclick: () => {
    const name = prompt('New site name');
    if (!name) return;
    const s = store.put('sites', { name, country: last?.countryText || null });
    const v = form.collect();
    v.siteId = s.id;
    Object.assign(rec, v);
    const fresh = diveEdit(id);
    document.querySelector('main').replaceChildren(fresh);
  } }, '+ New site');
  return h('section.page', h('div.page-head', h('div', back(isNew ? '#/dives' : `#/dive/${id}`), h('h1', isNew ? 'New dive' : `Edit dive #${rec.number ?? ''}`)), h('div.actions', newSite)), form);
}

// ---------------- Sites ----------------
let siteQuery = '';
export function siteList() {
  const counts = new Map();
  for (const d of store.all('dives')) if (d.siteId) counts.set(d.siteId, (counts.get(d.siteId) || 0) + 1);
  const sites = [...store.all('sites')].sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || (a.name || '').localeCompare(b.name || ''));
  const listEl = h('div.list');
  const paint = () => {
    const q = siteQuery.toLowerCase();
    listEl.replaceChildren(...sites.filter(s => !q || [s.name, s.locality, s.region, s.country, s.waterName].join(' ').toLowerCase().includes(q))
      .map(s => h('a.item', { href: `#/site/${s.id}` },
        h('div.grow', h('div.title', s.name || 'Unnamed'), h('div.sub', [s.locality, s.country, s.rating ? stars(s.rating) : null].filter(Boolean).join(' · '))),
        h('div.metrics', h('b', `${counts.get(s.id) || 0}`), h('span', 'dives')))));
  };
  paint();
  return headWithActions(`Sites (${sites.length})`, [h('a.btn', { href: '#/sites/geo' }, 'Locations from GPS'), h('a.btn', { href: '#/map' }, 'Map'), h('a.btn.primary', { href: '#/site/new' }, '+ New site')],
    h('div.toolbar', h('input.search', { type: 'search', placeholder: 'Search sites', value: siteQuery, oninput: e => { siteQuery = e.target.value; paint(); } })), listEl);
}

export function siteDetail(id) {
  const s = store.get('sites', id);
  if (!s) return page('Site not found', back('#/sites', 'Sites'));
  const dives = divesSorted().filter(d => d.siteId === id);
  return h('section.page',
    h('div.page-head', h('div', back('#/sites', 'Sites'), h('h1', s.name || 'Unnamed site'), h('div.sub', [s.locality, s.region, s.country].filter(Boolean).join(', '))),
      h('div.actions', h('a.btn', { href: `#/site/${id}/edit` }, 'Edit'),
        h('button.btn.ghost.danger', { onclick: () => {
          if (dives.length) { alert(`${dives.length} dives use this site. Move them to another site first.`); return; }
          if (confirmDelete('site')) { store.remove('sites', id); go('#/sites'); }
        } }, 'Delete'))),
    h('div.grid2',
      h('div.card', h('h2', 'Details'), detailRows([
        { k: 'lat', label: 'Coordinates', format: (v, r) => v != null ? h('a', { href: `https://maps.google.com/?q=${r.lat},${r.lon}`, target: '_blank', rel: 'noopener' }, `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}`) : '' },
        { k: 'maxDepthM', label: 'Max depth', type: 'unit', kind: 'depth' },
        { k: 'water', label: 'Water', format: v => labels('water')[v] },
        { k: 'waterName', label: 'Body of water' }, { k: 'difficulty', label: 'Difficulty' },
        { k: 'rating', label: 'Rating', type: 'rating' }, { k: 'comments', label: 'Notes' },
      ], s)),
      s.mapImage ? h('div.card', h('h2', 'Map'), bindImage(h('img.site-map'), s.mapImage, 'display')) : null),
    h('div.card', h('h2', `Dives here (${dives.length})`), h('div.list', dives.map(d => h('a.item', { href: `#/dive/${d.id}` },
      h('div.num', '#' + d.number), h('div.grow', fmtDate(d.date)), h('div.metrics', h('b', fmt('depth', d.maxDepthM)), h('span', fmtMinutes(d.durationMin))))))));
}

export function siteEdit(id) {
  const rec = id ? store.get('sites', id) : {};
  const form = buildForm(siteSchema(), rec, {
    onSubmit: async v => {
      const moved = v.lat != null && v.lon != null && (v.lat !== rec.lat || v.lon !== rec.lon);
      if (v.lat != null && v.lon != null && (moved || !v.country) && navigator.onLine) {
        try {
          const g = await reverseGeocode(v.lat, v.lon);
          if (g?.country) Object.assign(v, { locality: v.locality && !moved ? v.locality : g.locality, region: v.region && !moved ? v.region : g.region, country: v.country && !moved ? v.country : g.country });
        } catch { /* keep what was typed */ }
      }
      const s = store.put('sites', v); toast('Site saved'); go(`#/site/${s.id}`);
    },
    onCancel: () => history.back(),
  });
  return h('section.page', h('div.page-head', h('div', back(id ? `#/site/${id}` : '#/sites'), h('h1', id ? 'Edit site' : 'New site'))), form);
}

// ---------------- Map ----------------
export function mapView() {
  const el = h('div.map', { id: 'map' });
  const sites = store.all('sites').filter(s => s.lat != null && s.lon != null);
  const counts = new Map();
  for (const d of store.all('dives')) if (d.siteId) counts.set(d.siteId, (counts.get(d.siteId) || 0) + 1);
  const pageEl = h('section.page', h('div.page-head', h('div', back('#/sites', 'Sites'), h('h1', `Map (${sites.length} sites)`))), el);
  loadLeaflet().then(L => {
    if (!L) { el.replaceChildren(h('p.empty', 'The map needs an internet connection.')); return; }
    const map = L.map(el).setView([25, -80], 4);
    addMapLayers(L, map);
    const markers = sites.map(s => {
      const m = L.circleMarker([s.lat, s.lon], { radius: 6 + Math.min(8, counts.get(s.id) || 0), color: '#0b6e99', fillColor: '#19a7ce', fillOpacity: 0.8, weight: 2 });
      const pop = h('div', h('b', s.name || ''), h('br'), `${counts.get(s.id) || 0} dives `, h('a', { href: `#/site/${s.id}` }, 'Open'));
      return m.bindPopup(pop).addTo(map);
    });
    if (markers.length) map.fitBounds(L.featureGroup(markers).getBounds().pad(0.2));
    setTimeout(() => map.invalidateSize(), 50);
  });
  return pageEl;
}
let leafletP;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!navigator.onLine) return Promise.resolve(null);
  leafletP = leafletP || new Promise(resolve => {
    document.head.append(h('link', { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css' }));
    const sc = h('script', { src: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js' });
    sc.onload = () => resolve(window.L);
    sc.onerror = () => { leafletP = null; resolve(null); };
    document.head.append(sc);
  });
  return leafletP;
}

// ---------------- Simple collections ----------------
export function simpleList(c) {
  const cfg = SIMPLE[c];
  if (!cfg) return page('Not found');
  const recs = [...store.all(c)].sort(cfg.sort || ((a, b) => String(cfg.name(a) || '').localeCompare(String(cfg.name(b) || ''))));
  let q = '';
  const listEl = h('div.list');
  const paint = () => listEl.replaceChildren(...recs.filter(r => !q || `${cfg.name(r)} ${cfg.sub(r)}`.toLowerCase().includes(q)).map(r => {
    const img = r.photo ? bindImage(h('img.thumb'), r.photo) : null;
    return h('a.item', { href: `#/c/${c}/${r.id}` }, img, h('div.grow', h('div.title', cfg.name(r) || 'Unnamed'), h('div.sub', cfg.sub(r))));
  }));
  paint();
  return headWithActions(`${cfg.title} (${recs.length})`, h('a.btn.primary', { href: `#/c/${c}/new` }, `+ New`),
    h('div.toolbar', h('input.search', { type: 'search', placeholder: `Search ${cfg.title.toLowerCase()}`, oninput: e => { q = e.target.value.toLowerCase(); paint(); } })), listEl);
}

export function simpleDetail(c, id) {
  const cfg = SIMPLE[c];
  const r = store.get(c, id);
  if (!r) return page('Not found', back(`#/c/${c}`, cfg?.title));
  const dives = divesSorted().filter(d => cfg.diveFilter(d, id));
  const fields = cfg.schema()[0].fields.filter(f => f.type !== 'image');
  return h('section.page',
    h('div.page-head', h('div', back(`#/c/${c}`, cfg.title), h('h1', cfg.name(r) || 'Unnamed'), h('div.sub', cfg.sub(r))),
      h('div.actions', h('a.btn', { href: `#/c/${c}/${id}/edit` }, 'Edit'),
        h('button.btn.ghost.danger', { onclick: () => { if (confirmDelete(cfg.single.toLowerCase())) { store.remove(c, id); go(`#/c/${c}`); } } }, 'Delete'))),
    h('div.grid2', h('div.card', h('h2', 'Details'), detailRows(fields, r) || h('p.empty', 'No details yet.')),
      r.photo ? h('div.card', bindImage(h('img.site-map'), r.photo, 'display')) : null),
    h('div.card', h('h2', `Dives (${dives.length})`), h('div.list', dives.map(d => h('a.item', { href: `#/dive/${d.id}` },
      h('div.num', '#' + d.number), h('div.grow', h('div.title', siteName(d)), h('div.sub', fmtDate(d.date))),
      h('div.metrics', h('b', fmt('depth', d.maxDepthM))))))));
}

export function simpleEdit(c, id) {
  const cfg = SIMPLE[c];
  const rec = id ? store.get(c, id) : {};
  const form = buildForm(cfg.schema(), rec, {
    onSubmit: v => { const s = store.put(c, v); toast('Saved'); go(`#/c/${c}/${s.id}`); },
    onCancel: () => history.back(),
  });
  return h('section.page', h('div.page-head', h('div', back(id ? `#/c/${c}/${id}` : `#/c/${c}`), h('h1', id ? `Edit ${cfg.single.toLowerCase()}` : `New ${cfg.single.toLowerCase()}`))), form);
}

// ---------------- Stats ----------------
export function statsView() {
  const dives = store.all('dives');
  if (!dives.length) return page('Statistics', h('p.empty', 'No dives yet.'));
  const totalMin = dives.reduce((s, d) => s + (d.durationMin || 0), 0);
  const deepest = dives.reduce((a, d) => (d.maxDepthM || 0) > (a?.maxDepthM || 0) ? d : a, null);
  const longest = dives.reduce((a, d) => (d.durationMin || 0) > (a?.durationMin || 0) ? d : a, null);
  const countries = new Set(dives.map(d => diveLocation(d).country).filter(Boolean));
  const sitesUsed = new Set(dives.map(d => d.siteId).filter(Boolean));
  const byYear = {};
  for (const d of dives) { const y = (d.date || '').slice(0, 4); if (y) byYear[y] = (byYear[y] || 0) + 1; }
  const years = Object.keys(byYear).sort();
  const minY = Number(years[0]), maxY = Number(years[years.length - 1]);
  const yearRows = [];
  for (let y = minY; y <= maxY; y++) yearRows.push([String(y), byYear[y] || 0]);
  const sacs = dives.map(d => ({ d, r: sacRate(d) })).filter(x => x.r && !x.r.estimated);
  const avgSac = sacs.length ? sacs.reduce((s, x) => s + x.r.lpm, 0) / sacs.length : null;
  const sacByYear = {};
  for (const { d, r } of sacs) { const y = (d.date || '').slice(0, 4); if (y) (sacByYear[y] ||= []).push(r.lpm); }
  const sacRows = Object.keys(sacByYear).sort().map(y => [y, sacByYear[y].reduce((a, b) => a + b, 0) / sacByYear[y].length]);
  const unit = unitLabel('depth');
  const bucket = unit === 'ft' ? 20 : 6;
  const depthB = {};
  for (const d of dives) if (d.maxDepthM) { const v = Math.floor(toDisplay('depth', d.maxDepthM) / bucket) * bucket; depthB[v] = (depthB[v] || 0) + 1; }
  const depthRows = Object.keys(depthB).map(Number).sort((a, b) => a - b).map(v => [`${v}–${v + bucket} ${unit}`, depthB[v]]);
  const siteCount = {};
  for (const d of dives) if (d.siteId) siteCount[d.siteId] = (siteCount[d.siteId] || 0) + 1;
  const topSites = Object.entries(siteCount).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const buddyCount = {};
  for (const d of dives) for (const b of d.buddyIds || []) buddyCount[b] = (buddyCount[b] || 0) + 1;
  const topBuddies = Object.entries(buddyCount).sort((a, b) => b[1] - a[1]).slice(0, 8);

  return page('Statistics',
    h('div.tiles.big',
      tile('Dives', dives.length.toLocaleString()),
      tile('Time underwater', `${Math.round(totalMin / 60)} h`),
      tile('Deepest', deepest ? fmt('depth', deepest.maxDepthM) : ''),
      tile('Longest', longest ? fmtMinutes(longest.durationMin) : ''),
      tile('Sites', sitesUsed.size), tile('Countries', countries.size),
      tile('Avg gas rate (SAC)', avgSac ? fmtSac({ lpm: avgSac }, { short: true }) : '')),
    h('div.grid2',
      h('div.card', h('h2', 'Dives per year'), bars(yearRows)),
      h('div.card', h('h2', 'Max depth'), bars(depthRows)),
      sacRows.length ? h('div.card', h('h2', 'Average gas rate (SAC) by year'), bars(sacRows.map(([y, l]) => [y, Number(fmtSac({ lpm: l }, { short: true }).split(' ')[0])])),
        h('p.help', `${unitLabel('pressure') === 'psi' ? 'Cubic feet' : 'Liters'} per minute at the surface. Lower is better.`)) : null,
      h('div.card', h('h2', 'Most-dived sites'), h('div.list.compact', topSites.map(([id, n]) => h('a.item', { href: `#/site/${id}` }, h('div.grow', store.get('sites', id)?.name || ''), h('b', n))))),
      h('div.card', h('h2', 'Dive buddies'), h('div.list.compact', topBuddies.map(([id, n]) => h('a.item', { href: `#/c/buddies/${id}` }, h('div.grow', buddyName(store.get('buddies', id))), h('b', n)))))));
}
function bars(rows) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return h('div.bars', rows.map(([l, v]) => h('div.bar-row', h('span.bl', l), h('div.bar-track', h('div.bar', { style: { width: `${(v / max) * 100}%` } })), h('b', v))));
}

// ---------------- More ----------------
export function moreView() {
  const link = (href, title, sub) => h('a.item', { href }, h('div.grow', h('div.title', title), h('div.sub', sub)), h('span.chev', '›'));
  return page('More', h('div.list',
    link('#/c/buddies', 'Buddies', `${store.all('buddies').length} people`),
    link('#/c/equipment', 'Equipment', `${store.all('equipment').length} items`),
    link('#/c/trips', 'Trips', `${store.all('trips').length} trips`),
    link('#/c/shops', 'Dive shops', `${store.all('shops').length} shops`),
    link('#/life', 'Marine life', `${store.all('species').length} species`),
    link('#/map', 'Map', 'All dive sites'),
    link('#/print', 'Print dive sheets', 'One page per dive, for a binder'),
    link('#/import', 'Import and export', 'Diving Log, Garmin FIT files, backups, UDDF'),
    link('#/settings', 'Settings', 'Google Drive, units, labels, cameras')));
}

export { uuid };
