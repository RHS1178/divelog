// Small shared helpers: DOM building, escaping, ids, dates and unit conversion.

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const nowIso = () => new Date().toISOString();

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** h('div.card', {onclick}, child, 'text') — tiny element builder. */
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function toast(msg, ms = 2600) {
  const t = h('div.toast', msg);
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
}

// ---------- dates ----------
export function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
export function fmtMinutes(min) {
  if (min == null || min === '') return '';
  const m = Math.round(Number(min));
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h` : `${m} min`;
}
export function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
/** Local date+time of a dive as a Date (naive local clock). */
export function diveStart(dive) {
  if (!dive?.date) return null;
  const [y, m, d] = dive.date.split('-').map(Number);
  const [hh, mm] = (dive.time || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0);
}

// ---------- units ----------
// Storage is always metric (m, bar, °C, kg, L). Display follows settings.units.
let units = 'imperial';
export function setUnits(u) { units = u === 'metric' ? 'metric' : 'imperial'; }
export function getUnits() { return units; }

const conv = {
  depth: { metric: ['m', v => v, v => v], imperial: ['ft', v => v * 3.28084, v => v / 3.28084] },
  pressure: { metric: ['bar', v => v, v => v], imperial: ['psi', v => v * 14.5038, v => v / 14.5038] },
  temp: { metric: ['°C', v => v, v => v], imperial: ['°F', v => v * 9 / 5 + 32, v => (v - 32) * 5 / 9] },
  weight: { metric: ['kg', v => v, v => v], imperial: ['lb', v => v * 2.20462, v => v / 2.20462] },
};
export function unitLabel(kind) { return conv[kind][units][0]; }
export function toDisplay(kind, v, digits = 0) {
  if (v == null || v === '' || isNaN(v)) return null;
  const r = conv[kind][units][1](Number(v));
  return Number(r.toFixed(digits));
}
export function fromDisplay(kind, v) {
  if (v == null || v === '' || isNaN(v)) return null;
  return Number(conv[kind][units][2](Number(v)).toFixed(3));
}
export function fmt(kind, v, digits = 0) {
  const d = toDisplay(kind, v, digits);
  return d == null ? '' : `${d.toLocaleString('en-US')} ${unitLabel(kind)}`;
}
/** Tank size: liters water volume (metric) or cubic feet of gas at working pressure (imperial). */
export function fmtTank(t) {
  if (!t?.sizeL) return '';
  if (units === 'metric') return `${Number(t.sizeL.toFixed(1))} L`;
  const bar = t.workBar || 207;
  return `${Math.round(t.sizeL * bar / 28.3168)} cu ft`;
}
export function tankFromDisplay(v, workBar) {
  if (v == null || v === '' || isNaN(v)) return null;
  if (units === 'metric') return Number(v);
  return Number((Number(v) * 28.3168 / (workBar || 207)).toFixed(3));
}
export function tankToDisplay(t) {
  if (!t?.sizeL) return '';
  return units === 'metric' ? Number(t.sizeL.toFixed(1)) : Math.round(t.sizeL * (t.workBar || 207) / 28.3168);
}

export function stars(n) {
  n = Number(n) || 0;
  return n ? '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n)) : '';
}

export function downloadBlob(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
