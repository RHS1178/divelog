// Place names from GPS coordinates (OpenStreetMap Nominatim reverse geocoding), and the
// "Locations from GPS" review screen for dive sites.
import { h, toast } from './util.js';
import { store } from './store.js';
import { kv } from './idb.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
let cache = null;

// OpenStreetMap files overseas territories under their parent country (French Polynesia under France,
// Bonaire under the Netherlands). Divers name the territory, so it becomes the country.
const TERRITORIES = ['French Polynesia', 'New Caledonia', 'Wallis and Futuna', 'Guadeloupe', 'Martinique', 'Saint Barthélemy',
  'Saint Martin', 'Réunion', 'Mayotte', 'French Guiana', 'Bonaire', 'Sint Eustatius', 'Saba'];
const DUTCH = ['Bonaire', 'Sint Eustatius', 'Saba'];
function territory(out, a) {
  const names = [a.state, a.region, a.province, a.archipelago, a.island, out.region, out.locality].filter(Boolean);
  const t = TERRITORIES.find(n => names.some(x => x === n || x.includes(n)));
  if (!t) return out;
  if (DUTCH.includes(t)) return { locality: t, region: null, country: 'Caribbean Netherlands' };
  if (out.country === t) return out;
  const island = a.island || a.archipelago || null;
  const locality = out.locality && out.locality !== t ? out.locality : island;
  return { locality: locality || null, region: null, country: t };
}
export const fixTerritory = territory;

/** { locality, region, country } for a point, or null. Results are cached on this device. */
export async function reverseGeocode(lat, lon) {
  cache = cache || (await kv.get('geoCache')) || {};
  if (!cache.v2) cache = { v2: true }; // older entries did not handle territories
  const k = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (cache[k]) return cache[k];
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=10&accept-language=en`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Place lookup failed (${r.status})`);
  const j = await r.json();
  const a = j.address;
  if (!a) return null;
  const locality = a.city || a.town || a.village || a.island || a.municipality || a.county || a.state_district || null;
  const region = a.state || a.province || a.region || null;
  const out = territory({ locality, region: region !== locality ? region : null, country: a.country || null }, a);
  cache[k] = out;
  kv.set('geoCache', cache);
  return out;
}

/** Location text for a dive: from its site when the site has a location, else the dive's own text. */
export function diveLocation(d) {
  const s = d.siteId && store.get('sites', d.siteId);
  if (s && (s.locality || s.region) && s.country) return { city: [s.locality, s.region].filter(Boolean).join(', '), country: s.country };
  return { city: d.cityText || null, country: d.countryText || s?.country || null };
}

export function geoView() {
  const sites = store.all('sites').filter(s => s.lat != null && s.lon != null)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const status = h('p.status', `Looking up ${sites.length} sites with GPS coordinates…`);
  const table = h('div.geo-table');
  const actions = h('div.row-actions');
  const page = h('section.page',
    h('div.page-head', h('div', h('a.back', { href: '#/sites' }, '‹ Sites'), h('h1', 'Locations from GPS'))),
    h('p.help', 'Each site with GPS coordinates is looked up on OpenStreetMap to get its place and country. Review the changes, untick any you want to keep as they are, then apply. Dives at these sites then show the site\'s location.'),
    status, table, actions);

  (async () => {
    const rows = [];
    let n = 0;
    for (const s of sites) {
      let found = null, err = null;
      try { found = await reverseGeocode(s.lat, s.lon); } catch (e) { err = e.message; }
      n++;
      status.textContent = `Looking up sites: ${n} of ${sites.length}`;
      if (!page.isConnected) return;
      if (found?.country) {
        const changed = found.country !== s.country || (found.locality || null) !== (s.locality || null) || (found.region || null) !== (s.region || null);
        if (changed) rows.push({ s, found });
      } else if (err) { status.textContent = err; return; }
      await sleep(1100); // OpenStreetMap asks for at most one lookup per second
    }
    if (!rows.length) { status.textContent = 'All site locations already match their GPS coordinates.'; return; }
    status.textContent = `${rows.length} sites would change.`;
    const checks = rows.map(() => h('input', { type: 'checkbox', checked: true }));
    table.replaceChildren(
      h('div.geo-row.head', h('span'), h('span', 'Site'), h('span', 'Now'), h('span', 'From GPS')),
      ...rows.map((r, i) => h('label.geo-row', checks[i], h('b', r.s.name || 'Unnamed'),
        h('span.old', [r.s.locality, r.s.region, r.s.country].filter(Boolean).join(', ') || '—'),
        h('span.new', [r.found.locality, r.found.region, r.found.country].filter(Boolean).join(', ')))));
    actions.replaceChildren(h('button.btn.primary', { onclick: () => {
      let done = 0;
      rows.forEach((r, i) => {
        if (!checks[i].checked) return;
        Object.assign(r.s, { locality: r.found.locality, region: r.found.region, country: r.found.country });
        store.put('sites', r.s);
        done++;
      });
      toast(`${done} site locations updated`);
      status.textContent = `${done} site locations updated from GPS.`;
      actions.replaceChildren();
    } }, 'Apply ticked changes'));
  })();
  return page;
}
