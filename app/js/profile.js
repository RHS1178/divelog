// Depth profile chart with photo pins and bookmarks.
import { h, toDisplay, unitLabel, fmtClock, diveStart } from './util.js';
import { imageUrl } from './images.js';
import { store } from './store.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  kids.flat().forEach(k => k && el.append(k));
  return el;
};

/** Samples as [{t, d}] in seconds and meters, or an estimated shape when no profile was recorded. */
export function profileSamples(dive) {
  const p = dive.profile;
  if (p?.depthsCm?.length > 1) {
    const step = p.intervalSec || 1;
    return { samples: p.depthsCm.map((cm, i) => ({ t: i * step, d: (cm ?? 0) / 100 })), estimated: false };
  }
  const dur = (dive.durationMin || 0) * 60, max = dive.maxDepthM || 0;
  if (!dur || !max) return { samples: [], estimated: true };
  const descent = Math.min(120, dur * 0.1), stop = max > 9 && dur > 600 ? 180 : 0;
  const ascentStart = Math.max(descent, dur - stop - Math.min(120, dur * 0.1));
  const pts = [{ t: 0, d: 0 }, { t: descent, d: max }, { t: ascentStart, d: max }];
  if (stop) pts.push({ t: dur - stop - 30, d: 5 }, { t: dur - 30, d: 5 });
  pts.push({ t: dur, d: 0 });
  return { samples: pts, estimated: true };
}

export function depthAt(samples, t) {
  if (!samples.length) return 0;
  if (t <= samples[0].t) return samples[0].d;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].t >= t) {
      const a = samples[i - 1], b = samples[i];
      return a.d + (b.d - a.d) * ((t - a.t) / (b.t - a.t || 1));
    }
  }
  return samples[samples.length - 1].d;
}

/** Clock correction (seconds) for a camera on a date: a dated rule beats an undated one. */
export function clockOffset(camera, date) {
  const cam = camera || 'Unknown camera';
  const rules = (store.settings.clockRules || []).filter(r => r.camera === cam &&
    (!r.from || date >= r.from) && (!r.to || date <= r.to));
  rules.sort((a, b) => (a.from || a.to ? 0 : 1) - (b.from || b.to ? 0 : 1));
  return Number(rules[0]?.seconds || 0);
}

/** Seconds into the dive for a photo, from its EXIF time and the camera's clock correction. */
export function photoSecondsFromExif(photo, dive, { raw = false } = {}) {
  if (!photo.exifTime || !dive) return null;
  const start = diveStart(dive);
  if (!start) return null;
  const [d, t] = photo.exifTime.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm, ss] = t.split(':').map(Number);
  const shot = new Date(y, m - 1, day, hh, mm, ss || 0);
  const offset = raw ? 0 : clockOffset(photo.camera, d);
  return Math.round((shot - start) / 1000 + offset);
}

export function renderProfile(dive, { photos = [], bookmarks = [], placing = null, onPlace, onPinMove, onPinClick } = {}) {
  const { samples, estimated } = profileSamples(dive);
  const narrow = window.innerWidth < 640;
  const W = narrow ? 420 : 800, H = narrow ? 300 : 300, L = narrow ? 34 : 46, R = narrow ? 8 : 14, T = 40, B = 30;
  const wrap = h('div.profile');
  if (!samples.length) {
    wrap.append(h('div.empty-profile', 'No profile. Add max depth and bottom time to place photos on an estimated profile.'));
    return wrap;
  }
  const total = Math.max(samples[samples.length - 1].t, ...photos.map(p => p.profileSec || 0), 60);
  const maxD = Math.max(...samples.map(p => p.d), 1) * 1.1;
  const x = t => L + (t / total) * (W - L - R);
  const y = d => T + (d / maxD) * (H - T - B);
  const tFromX = px => Math.max(0, Math.min(total, ((px - L) / (W - L - R)) * total));

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'profile-svg' + (placing ? ' placing' : ''), role: 'img', 'aria-label': 'Depth profile' });
  // grid + axes
  const unit = unitLabel('depth');
  const maxDisp = toDisplay('depth', maxD);
  const stepD = maxDisp > 120 ? 30 : maxDisp > 60 ? 20 : maxDisp > 25 ? 10 : 5;
  for (let dv = 0; dv <= maxDisp; dv += stepD) {
    const dm = unit === 'ft' ? dv / 3.28084 : dv;
    svg.append(s('line', { x1: L, x2: W - R, y1: y(dm), y2: y(dm), class: 'grid' }),
      s('text', { x: L - 6, y: y(dm) + 4, class: 'axis', 'text-anchor': 'end' }, document.createTextNode(`${dv}`)));
  }
  svg.append(s('text', { x: 4, y: T - 18, class: 'axis' }, document.createTextNode(unit)));
  const stepT = total > 3600 ? 900 : total > 1800 ? 600 : total > 600 ? 300 : 60;
  for (let t = 0; t <= total; t += stepT) {
    svg.append(s('text', { x: x(t), y: H - 10, class: 'axis', 'text-anchor': 'middle' }, document.createTextNode(`${Math.round(t / 60)}′`)));
  }
  // area + line
  const line = samples.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.d).toFixed(1)}`).join('');
  svg.append(s('path', { d: `${line}L${x(samples[samples.length - 1].t)},${y(0)}L${x(0)},${y(0)}Z`, class: 'area' + (estimated ? ' est' : '') }));
  svg.append(s('path', { d: line, class: 'line' + (estimated ? ' est' : '') }));

  // bookmarks
  for (const b of bookmarks) {
    const bx = x(b.timeSec || 0);
    svg.append(s('g', { class: 'bookmark' },
      s('line', { x1: bx, x2: bx, y1: T - 8, y2: y(depthAt(samples, b.timeSec || 0)) }),
      s('path', { d: `M${bx},${T - 22}h12l-4,5l4,5h-12z` }),
      s('title', {}, document.createTextNode(`${b.label || 'Bookmark'} at ${fmtClock(b.timeSec || 0)}`))));
  }

  // readout
  const cross = s('line', { class: 'cross', y1: T, y2: H - B, x1: -10, x2: -10 });
  const readout = h('div.readout');
  svg.append(cross);

  // photo pins
  const pinned = photos.filter(p => p.profileSec != null);
  pinned.forEach((p, i) => {
    const t = Math.max(0, Math.min(total, p.profileSec));
    const g = s('g', { class: 'pin', transform: `translate(${x(t)},${y(depthAt(samples, t))})`, tabindex: 0 });
    const clipId = `clip-${p.id.slice(0, 8)}-${i}`;
    const r = narrow ? 13 : 15;
    g.append(s('line', { x1: 0, y1: 0, x2: 0, y2: -r - 8, class: 'stem' }));
    g.append(s('clipPath', { id: clipId }, s('circle', { cx: 0, cy: -r * 2 - 8, r })));
    const img = s('image', { x: -r, y: -r * 3 - 8, width: r * 2, height: r * 2, 'clip-path': `url(#${clipId})`, preserveAspectRatio: 'xMidYMid slice' });
    imageUrl(p.image, 'thumb').then(u => u && img.setAttribute('href', u));
    g.append(s('circle', { cx: 0, cy: -r * 2 - 8, r: r + 1.5, class: 'ring' }), img, s('circle', { cx: 0, cy: 0, r: 3, class: 'dot' }));
    g.append(s('title', {}, document.createTextNode(`Photo at ${fmtClock(t)}`)));
    // drag to move, click to open
    g.addEventListener('pointerdown', e => {
      e.stopPropagation();
      const start = e.clientX;
      let moved = false;
      g.setPointerCapture(e.pointerId);
      const rect = svg.getBoundingClientRect();
      const move = ev => {
        if (Math.abs(ev.clientX - start) > 4) moved = true;
        if (!moved || !onPinMove) return;
        const nt = tFromX(((ev.clientX - rect.left) / rect.width) * W);
        g.setAttribute('transform', `translate(${x(nt)},${y(depthAt(samples, nt))})`);
        g.dataset.t = nt;
      };
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        if (moved && onPinMove && g.dataset.t) onPinMove(p, Math.round(Number(g.dataset.t)));
        else if (!moved) onPinClick?.(p);
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
    });
    svg.append(g);
  });

  const pointToT = e => {
    const rect = svg.getBoundingClientRect();
    return tFromX(((e.clientX - rect.left) / rect.width) * W);
  };
  svg.addEventListener('pointermove', e => {
    const t = pointToT(e);
    cross.setAttribute('x1', x(t)); cross.setAttribute('x2', x(t));
    const d = depthAt(samples, t);
    readout.textContent = `${fmtClock(t)} · ${toDisplay('depth', d, 1)} ${unit}`;
  });
  svg.addEventListener('pointerleave', () => { cross.setAttribute('x1', -10); cross.setAttribute('x2', -10); readout.textContent = ''; });
  svg.addEventListener('click', e => { if (placing && onPlace) onPlace(Math.round(pointToT(e))); });

  wrap.append(svg, readout);
  if (estimated) wrap.append(h('div.note', 'No recorded profile: this shape is estimated from max depth and bottom time.'));
  if (placing) wrap.append(h('div.place-hint', placing));
  return wrap;
}
