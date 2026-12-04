// Imports (Diving Log package, Garmin FIT files, app backups) and exports (backup JSON, UDDF).
import { store, siteName, nextDiveNumber, buddyName } from './store.js';
import { addImage } from './images.js';
import { fitToDive } from './fit.js';
import { photoSecondsFromExif } from './profile.js';
import { uuid, nowIso, downloadBlob, esc, diveStart } from './util.js';

function localIso(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Create a photo record for a dive from a picture file, pinned to the profile when its timestamp fits. */
export async function photoFromFile(file, dive, extra = {}) {
  const { ref, exif } = await addImage(file);
  const photo = {
    id: extra.id || uuid(), diveId: dive.id, image: ref, fileName: file.name,
    description: extra.description || null,
    exifTime: exif?.date ? localIso(exif.date) : null,
    camera: exif?.camera || null, profileSec: null, pinSource: null,
  };
  pinIfFits(photo, dive);
  return photo;
}

export function pinIfFits(photo, dive) {
  const sec = photoSecondsFromExif(photo, dive);
  const dur = (dive.durationMin || 0) * 60 || (dive.profile ? dive.profile.depthsCm.length * dive.profile.intervalSec : 0);
  if (sec != null && sec >= -60 && sec <= dur + 60) {
    photo.profileSec = Math.max(0, Math.min(dur || sec, sec));
    photo.pinSource = 'timestamp';
    return true;
  }
  return false;
}

/**
 * Import the package written by convert_divinglog.py.
 * files: every File chosen (the package folder and, optionally, the Dive Photos folder).
 */
export async function importDivingLog(files, onProgress = () => {}) {
  const byName = new Map();
  for (const f of files) {
    byName.set(f.name.toLowerCase(), f);
    if (f.webkitRelativePath) byName.set(f.webkitRelativePath.split('/').slice(1).join('/').toLowerCase(), f);
  }
  const jsonFile = byName.get('divelog.json');
  if (!jsonFile) throw new Error('divelog.json was not among the chosen files. Choose the "Dive Log App Import" folder.');
  const pkg = JSON.parse(await jsonFile.text());
  if (pkg.format !== 'divelog-app') throw new Error('That file is not a Dive Log import package.');

  const report = { photos: 0, pinned: 0, missing: [] };
  const findFile = path => {
    if (!path) return null;
    const name = path.split(/[\\/]/).pop().toLowerCase();
    return byName.get(path.toLowerCase()) || byName.get(name) || null;
  };
  const toRef = async path => {
    const f = findFile(path);
    return f ? (await addImage(f)).ref : null;
  };

  // Pictures stored inside the database.
  const jobs = [];
  for (const s of pkg.sites) jobs.push(async () => { s.mapImage = await toRef(s.mapImage); });
  for (const c of ['buddies', 'equipment', 'trips', 'species']) for (const r of pkg[c]) jobs.push(async () => { r.photo = await toRef(r.photo); });
  for (const c of pkg.certifications) jobs.push(async () => { c.frontImage = await toRef(c.frontImage); c.backImage = await toRef(c.backImage); });
  for (const d of pkg.dives) jobs.push(async () => {
    d.signatureImages = (await Promise.all((d.signatureImages || []).map(toRef))).filter(Boolean);
  });

  // Dive photos.
  const dives = new Map(pkg.dives.map(d => [d.id, d]));
  const photos = [];
  for (const p of pkg.photos) jobs.push(async () => {
    const dive = dives.get(p.diveId);
    const file = findFile(p.embedded) || findFile(p.fileName);
    if (!file || !dive) {
      report.missing.push(p.fileName || p.originalPath || p.id);
      photos.push({ ...p, image: null });
      return;
    }
    const photo = await photoFromFile(file, dive, { id: p.id, description: p.description });
    photo.updated = p.updated;
    photos.push(photo);
    report.photos++;
    if (photo.profileSec != null) report.pinned++;
  });

  let done = 0;
  const total = jobs.length;
  const worker = async () => {
    while (jobs.length) {
      await jobs.shift()();
      done++;
      if (done % 5 === 0 || done === total) onProgress(`Preparing pictures ${done} of ${total}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  pkg.photos = photos;
  for (const d of pkg.dives) {
    d.custom = d.custom || Array(10).fill(null);
    // The app keeps time-into-dive bookmarks; none existed in Diving Log.
  }
  store.replaceAll(pkg);
  return report;
}

/** Import Garmin FIT dive files as new dives. Returns created dives. */
export async function importFit(files) {
  const created = [];
  const skipped = [];
  for (const f of files) {
    try {
      const { dive, position } = fitToDive(await f.arrayBuffer());
      const dup = store.all('dives').find(d => d.date === dive.date && d.time === dive.time);
      if (dup) { skipped.push(`${f.name} (already logged as dive ${dup.number})`); continue; }
      if (position) {
        const near = store.all('sites').filter(s => s.lat != null && s.lon != null)
          .map(s => ({ s, km: haversine(position, s) })).sort((a, b) => a.km - b.km)[0];
        if (near && near.km < 1.5) dive.siteId = near.s.id;
        else dive.siteText = `New site near ${position.lat.toFixed(4)}, ${position.lon.toFixed(4)}`;
        dive.entryPosition = position;
      }
      dive.number = nextDiveNumber();
      dive.buddyIds = []; dive.equipmentIds = []; dive.speciesIds = []; dive.diveTypes = [];
      dive.custom = Array(10).fill(null);
      created.push(store.put('dives', dive));
    } catch (e) {
      skipped.push(`${f.name} (${e.message})`);
    }
  }
  return { created, skipped };
}

function haversine(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function exportBackup() {
  const blob = new Blob([JSON.stringify(store.snapshot())], { type: 'application/json' });
  downloadBlob(blob, `Dive Log backup ${new Date().toISOString().slice(0, 10)}.json`);
}

export async function restoreBackup(file) {
  const pkg = JSON.parse(await file.text());
  if (pkg.format !== 'divelog-app') throw new Error('That file is not a Dive Log backup.');
  store.replaceAll(pkg);
}

/** UDDF 3.2 export of dives, sites and buddies with depth profiles. */
export function exportUddf() {
  const x = esc;
  const dives = [...store.all('dives')].sort((a, b) => (a.number || 0) - (b.number || 0));
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<uddf xmlns="http://www.streit.cc/uddf/3.2/" version="3.2.0">');
  out.push(`<generator><name>Dive Log</name><version>1.0</version><datetime>${nowIso()}</datetime></generator>`);
  out.push('<diver><owner id="owner"><personal><firstname>Owner</firstname></personal></owner>');
  for (const b of store.all('buddies')) {
    out.push(`<buddy id="b-${x(b.id)}"><personal><firstname>${x(b.firstName || '')}</firstname><lastname>${x(b.lastName || '')}</lastname></personal></buddy>`);
  }
  out.push('</diver><divesite>');
  for (const s of store.all('sites')) {
    out.push(`<site id="s-${x(s.id)}"><name>${x(s.name || '')}</name><geography>${s.country ? `<address><country>${x(s.country)}</country></address>` : ''}${s.lat != null ? `<latitude>${s.lat}</latitude><longitude>${s.lon}</longitude>` : ''}</geography></site>`);
  }
  out.push('</divesite><profiledata><repetitiongroup id="rg1">');
  for (const d of dives) {
    const start = diveStart(d);
    out.push(`<dive id="d-${x(d.id)}"><informationbeforedive>`);
    if (start) out.push(`<datetime>${localIso(start)}</datetime>`);
    if (d.number != null) out.push(`<divenumber>${d.number}</divenumber>`);
    if (d.siteId) out.push(`<link ref="s-${x(d.siteId)}"/>`);
    for (const b of d.buddyIds || []) out.push(`<link ref="b-${x(b)}"/>`);
    if (d.airTempC != null) out.push(`<airtemperature>${(d.airTempC + 273.15).toFixed(2)}</airtemperature>`);
    out.push('</informationbeforedive><samples>');
    const p = d.profile;
    if (p?.depthsCm?.length) {
      p.depthsCm.forEach((cm, i) => out.push(`<waypoint><depth>${((cm || 0) / 100).toFixed(2)}</depth><divetime>${i * (p.intervalSec || 1)}</divetime></waypoint>`));
    }
    out.push('</samples><informationafterdive>');
    if (d.maxDepthM != null) out.push(`<greatestdepth>${d.maxDepthM}</greatestdepth>`);
    if (d.avgDepthM != null) out.push(`<averagedepth>${d.avgDepthM}</averagedepth>`);
    if (d.durationMin != null) out.push(`<diveduration>${Math.round(d.durationMin * 60)}</diveduration>`);
    if (d.waterTempC != null) out.push(`<lowesttemperature>${(d.waterTempC + 273.15).toFixed(2)}</lowesttemperature>`);
    if (d.comments) out.push(`<notes><para>${x(d.comments)}</para></notes>`);
    out.push('</informationafterdive></dive>');
  }
  out.push('</repetitiongroup></profiledata></uddf>');
  downloadBlob(new Blob([out.join('\n')], { type: 'application/xml' }), `Dive Log ${new Date().toISOString().slice(0, 10)}.uddf`);
}

export { siteName, buddyName };
