// Printable dive sheets: one page per dive, printed one at a time or in bulk.
import { h, fmt, fmtDate, toDisplay, unitLabel, fmtTank } from './util.js';
import { store, siteName, buddyName } from './store.js';
import { imageUrl } from './images.js';
import { fmtExposure } from './exposure.js';
import { profileSamples } from './profile.js';
import { sacRate, fmtSac, averageDepth } from './gas.js';
import { diveLocation } from './geo.js';

const NS = 'http://www.w3.org/2000/svg';
let request = { mode: 'all', ids: null };
/** Called from a dive page or a trip before opening #/print. */
export function setPrintRequest(r) { request = r; }

const dash = v => (v == null || v === '' ? '—' : v);
const labels = n => store.settings.labels[n] || {};

function chronological() {
  return [...store.all('dives')].sort((a, b) =>
    (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '') || (a.number || 0) - (b.number || 0));
}

/** Picture for the sheet: the site map/photo, else a highlighted dive photo, else the first dive photo. */
function sheetPicture(d) {
  const site = d.siteId && store.get('sites', d.siteId);
  if (site?.mapImage) return site.mapImage;
  const photos = store.all('photos').filter(p => p.diveId === d.id && p.image);
  return (photos.find(p => p.highlight) || photos[0])?.image || null;
}

function profileSvg(d) {
  const { samples } = profileSamples(d);
  if (samples.length < 2 || !d.profile) return null;
  const W = 300, H = 190, L = 28, R = 6, T = 10, B = 26;
  const total = samples[samples.length - 1].t;
  const maxD = Math.max(...samples.map(s => s.d), 1) * 1.08;
  const x = t => L + (t / total) * (W - L - R), y = m => T + (m / maxD) * (H - T - B);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'sheet-profile');
  const add = (tag, attrs, text) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    svg.append(e);
    return e;
  };
  const unit = unitLabel('depth');
  const maxDisp = toDisplay('depth', maxD);
  const step = maxDisp > 120 ? 40 : maxDisp > 60 ? 20 : maxDisp > 25 ? 10 : 5;
  for (let v = 0; v <= maxDisp; v += step) {
    const m = unit === 'ft' ? v / 3.28084 : v;
    add('line', { x1: L, x2: W - R, y1: y(m), y2: y(m), class: 'g' });
    add('text', { x: L - 4, y: y(m) + 3, 'text-anchor': 'end', class: 'a' }, String(v));
  }
  add('text', { x: 2, y: T + 2, class: 'a' }, unit);
  const tStep = total > 3600 ? 900 : total > 1800 ? 600 : 300;
  for (let t = 0; t <= total; t += tStep) {
    add('line', { x1: x(t), x2: x(t), y1: T, y2: H - B, class: 'g' });
    add('text', { x: x(t), y: H - B + 11, 'text-anchor': 'middle', class: 'a' }, String(Math.round(t / 60)));
  }
  add('text', { x: W - R, y: H - 3, 'text-anchor': 'end', class: 'a' }, 'minutes');
  const line = samples.map((s, i) => `${i ? 'L' : 'M'}${x(s.t).toFixed(1)},${y(s.d).toFixed(1)}`).join('');
  add('path', { d: `${line}L${x(total)},${y(0)}L${x(0)},${y(0)}Z`, class: 'area' });
  add('path', { d: line, class: 'ln' });
  const deep = samples.reduce((a, s) => (s.d > a.d ? s : a), samples[0]);
  add('circle', { cx: x(deep.t), cy: y(deep.d), r: 2.5, class: 'dot' });
  add('text', { x: x(deep.t) + 4, y: y(deep.d) + 9, class: 'deep' }, `${toDisplay('depth', deep.d)} ${unit}`);
  return svg;
}

function rows(list) {
  return h('div.rows', list.map(([k, v]) => h('div.r', h('span.k', k), h('span.v', dash(v)))));
}

function sheet(d, i, total, cumMin, opts) {
  const site = d.siteId && store.get('sites', d.siteId);
  const loc = diveLocation(d);
  const location = [loc.city, loc.country].filter(Boolean).join(', ');
  const t = d.tank || {};
  const sac = sacRate(d);
  const avg = averageDepth(d);
  const buddies = (d.buddyIds || []).map(id => buddyName(store.get('buddies', id))).join(', ') || d.buddyText;
  const gear = (d.equipmentIds || []).map(id => store.get('equipment', id)?.name).filter(Boolean).sort().join(', ');
  const trip = d.tripId && store.get('trips', d.tripId);
  const shop = d.shopId && store.get('shops', d.shopId);
  const gas = t.o2 && t.o2 !== 21 ? `EAN${Math.round(t.o2)}${t.he ? ` / He ${t.he}%` : ''}` : (t.o2 || t.sizeL ? 'Air' : null);
  const used = t.startBar && t.endBar ? `${toDisplay('pressure', t.startBar - t.endBar).toLocaleString('en-US')} ${unitLabel('pressure')}` : null;
  const stars = d.rating ? h('div.stars', '★'.repeat(d.rating), h('span.off', '★'.repeat(5 - d.rating))) : h('div.stars', h('span.off', '★★★★★'));
  const date = d.date ? new Date(d.date + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : '';

  const tile = (val, unit, label) => h('div.tile', h('div.tv', val == null || val === '' ? '—' : [String(val), unit ? h('small', ' ' + unit) : null]), h('div.tl', label));
  const prof = opts.pictures ? profileSvg(d) : null;
  const picRef = opts.pictures ? sheetPicture(d) : null;
  const pic = picRef ? h('img.sheet-pic', { alt: '', 'data-ref': picRef.key }) : null;
  if (pic) pic.ref = picRef;

  const stampImgs = (d.signatureImages || []).slice(0, 3).map(ref => { const im = h('img.sheet-pic.stamp', { alt: 'Stamp' }); im.ref = ref; return im; });
  const notes = h('div.notes', d.comments ? h('p', d.comments) : null, h('div.lines'),
    stampImgs.length ? h('div.sheet-stamps', stampImgs) : null);

  return h('section.sheet',
    h('header.band',
      h('div.no', h('small', 'DIVE NO.'), h('b', dash(d.number))),
      h('div.title', h('div.site', siteName(d)), h('div.loc', location), h('div.when', [date, d.time ? `Time in ${d.time}` : null].filter(Boolean).join('  ·  '))),
      stars),
    h('div.tiles',
      tile(toDisplay('depth', d.maxDepthM), unitLabel('depth'), 'MAX DEPTH'),
      tile(d.durationMin != null ? Math.round(d.durationMin) : null, 'min', 'BOTTOM TIME'),
      tile(avg && !avg.estimated ? toDisplay('depth', avg.m) : null, unitLabel('depth'), 'AVG DEPTH'),
      tile(d.surfaceInterval || null, d.surfaceInterval ? 'h:m' : '', 'SURFACE INT.'),
      tile(toDisplay('temp', d.waterTempC), unitLabel('temp'), 'WATER TEMP')),
    prof || pic ? h('div.sec', h('h3', prof && pic ? 'DEPTH PROFILE & SITE PHOTO' : prof ? 'DEPTH PROFILE' : 'SITE PHOTO'),
      h('div.media' + (prof && pic ? '' : '.single'), prof, pic)) : null,
    h('div.two',
      h('div.sec', h('h3', 'CONDITIONS'), rows([
        ['WATER', labels('water')[d.water]], ['ENTRY', labels('entry')[d.entry]], ['WEATHER', d.weather],
        ['SURFACE', d.surface], ['CURRENT', d.current],
        ['VISIBILITY', [d.visHor, labels('visibility')[d.visibility] !== 'Not rated' ? labels('visibility')[d.visibility] : null].filter(Boolean).join(' · ')],
        ['AIR TEMP', fmt('temp', d.airTempC)], ['WATER TEMP', fmt('temp', d.waterTempC)],
      ])),
      h('div.sec', h('h3', 'GAS & GEAR'), rows([
        ['TANK', [labels('tankType')[t.type], fmtTank(t)].filter(Boolean).join(' ')], ['GAS', gas],
        ['PRESSURE', t.startBar ? `${toDisplay('pressure', t.startBar).toLocaleString('en-US')} → ${fmt('pressure', t.endBar)}` : null],
        ['GAS USED', used], ['GAS RATE (SAC)', fmtSac(sac, { short: true })],
        ['WEIGHT', fmt('weight', d.weightKg)], ['SUIT', fmtExposure(d)], ['COMPUTER', d.computer], ['CNS / OTU', d.cns],
      ]))),
    h('div.sec', h('h3', 'DIVE OPERATION'),
      h('div.ops',
        h('div.r.wide', h('span.k', 'BUDDY'), h('span.v', dash(buddies))),
        h('div.r.wide', h('span.k', 'DIVE TYPE'), h('span.v', dash((d.diveTypes || []).join(', ')))),
        h('div.r', h('span.k', 'GUIDE'), h('span.v', dash(d.divemaster))), h('div.r', h('span.k', 'BOAT'), h('span.v', dash(d.boat))),
        h('div.r', h('span.k', 'DIVE SHOP'), h('span.v', dash(shop?.name))), h('div.r', h('span.k', 'TRIP'), h('span.v', dash(trip?.name))),
        h('div.r', h('span.k', 'REPETITIVE'), h('span.v', d.repetitive ? 'Yes' : 'No')),
        gear ? h('div.r.wide.small', h('span.k', 'EQUIPMENT'), h('span.v', gear)) : null)),
    h('div.sec.grow', h('h3', 'NOTES'), notes),
    h('footer.foot', h('span', `${opts.name ? opts.name + ' · ' : ''}Dive Log`),
      h('span', `Cumulative bottom time ${Math.floor(cumMin / 60)} h ${Math.round(cumMin % 60)} m  ·  Dive ${i} of ${total}`)));
}

function pageStyle(opts) {
  const size = opts.paper === 'letter' ? '8.5in 11in' : '5.5in 8.5in';
  const bind = opts.paper === 'letter' ? '0.75in' : '0.6in';
  const outer = opts.paper === 'letter' ? '0.6in' : '0.35in';
  const mirror = opts.duplex
    ? `@page :left { margin-left: ${outer}; margin-right: ${bind}; }`
    : '';
  return `@page { size: ${size}; margin: 0.35in ${outer} 0.35in ${bind}; } ${mirror}`;
}

export function printView() {
  const all = chronological();
  const s = store.settings;
  const opts = { paper: s.printPaper || 'half', duplex: !!s.printDuplex, pictures: s.printPictures !== false, name: s.printName || '' };
  const trips = [...store.all('trips')].sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  const nums = all.map(d => d.number).filter(n => n != null);
  let mode = request.mode;
  let fromN = Math.min(...nums), toN = Math.max(...nums), tripId = request.tripId || trips[0]?.id || '';

  const style = h('style');
  const pages = h('div.print-root');
  const status = h('span.print-status');
  const printBtn = h('button.btn.primary', { disabled: true, onclick: () => window.print() }, 'Print');

  const chosen = () => {
    if (mode === 'ids' && request.ids) return all.filter(d => request.ids.includes(d.id));
    if (mode === 'range') return all.filter(d => d.number >= fromN && d.number <= toN);
    if (mode === 'trip') return all.filter(d => d.tripId === tripId);
    return all;
  };

  let renderToken = 0;
  async function render() {
    const token = ++renderToken;
    style.textContent = pageStyle(opts);
    pages.dataset.paper = opts.paper;
    const list = chosen();
    const cum = new Map();
    let run = 0;
    for (const d of all) { run += d.durationMin || 0; cum.set(d.id, run); }
    pages.replaceChildren(...list.map(d => sheet(d, all.indexOf(d) + 1, all.length, cum.get(d.id), opts)));
    printBtn.disabled = true;
    const imgs = [...pages.querySelectorAll('img.sheet-pic')];
    status.textContent = list.length ? `${list.length} page${list.length > 1 ? 's' : ''}` : 'No dives chosen';
    let done = 0;
    for (const img of imgs) {
      const url = await imageUrl(img.ref, 'display');
      if (token !== renderToken) return;
      if (url) { img.src = url; await img.decode().catch(() => {}); } else img.remove();
      done++;
      if (done % 5 === 0) status.textContent = `Preparing pictures ${done} of ${imgs.length}…`;
    }
    status.textContent = `${list.length} page${list.length > 1 ? 's' : ''} ready`;
    printBtn.disabled = !list.length;
  }

  const save = patch => { Object.assign(opts, patch); store.saveSettings({ printPaper: opts.paper, printDuplex: opts.duplex, printPictures: opts.pictures, printName: opts.name }); render(); };
  const radio = (value, label, extra) => h('label.opt', h('input', { type: 'radio', name: 'pmode', checked: mode === value, onchange: () => { mode = value; render(); } }), ' ', label, extra || null);
  const fromIn = h('input', { type: 'number', value: fromN, style: { width: '5em' }, onchange: e => { fromN = Number(e.target.value); mode = 'range'; render(); } });
  const toIn = h('input', { type: 'number', value: toN, style: { width: '5em' }, onchange: e => { toN = Number(e.target.value); mode = 'range'; render(); } });
  const tripSel = h('select', { onchange: e => { tripId = e.target.value; mode = 'trip'; render(); } }, trips.map(t => h('option', { value: t.id, selected: t.id === tripId }, t.name || 'Trip')));

  const panel = h('div.card.no-print.print-panel',
    h('h2', 'Print dive sheets'),
    h('div.opts',
      request.ids ? radio('ids', request.ids.length === 1 ? 'This dive' : `${request.ids.length} chosen dives`) : null,
      radio('all', `All dives (${all.length})`),
      radio('range', 'Dive numbers ', h('span', fromIn, ' to ', toIn)),
      trips.length ? radio('trip', 'Trip ', tripSel) : null),
    h('div.opts',
      h('label.opt', h('input', { type: 'radio', name: 'paper', checked: opts.paper === 'half', onchange: () => save({ paper: 'half' }) }), ' Half sheet, 5.5 × 8.5 in (binder)'),
      h('label.opt', h('input', { type: 'radio', name: 'paper', checked: opts.paper === 'letter', onchange: () => save({ paper: 'letter' }) }), ' Letter, one dive per page'),
      h('label.opt', h('input', { type: 'checkbox', checked: opts.duplex, onchange: e => save({ duplex: e.target.checked }) }), ' Double-sided (binding edge alternates)'),
      h('label.opt', h('input', { type: 'checkbox', checked: opts.pictures, onchange: e => save({ pictures: e.target.checked }) }), ' Include depth profile and photo'),
      h('label.opt', 'Name on pages ', h('input', { type: 'text', value: opts.name, placeholder: 'Your name', style: { width: '12em' }, onchange: e => save({ name: e.target.value.trim() }) }))),
    h('p.help', 'In the print window, choose the matching paper size (5.5 × 8.5 in, or Letter) and set margins to Default. For half sheets on a home printer, print on Letter paper with two pages per sheet and cut, or use half-letter paper.'),
    h('div.row-actions', printBtn, status));

  render();
  return h('section.page.print-page', style, panel, pages);
}
