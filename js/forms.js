// Schema-driven edit forms and read-only detail rows.
import { h, toDisplay, fromDisplay, unitLabel, tankToDisplay, tankFromDisplay, stars, fmt, fmtTank } from './util.js';
import { bindImage, addImage } from './images.js';
import { exposureField } from './exposure.js';

export function getPath(o, path) { return path.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
export function setPath(o, path, v) {
  const ks = path.split('.');
  let cur = o;
  for (const k of ks.slice(0, -1)) { cur[k] = cur[k] && typeof cur[k] === 'object' ? cur[k] : {}; cur = cur[k]; }
  cur[ks[ks.length - 1]] = v;
}

/**
 * Field types: text, textarea, number, date, time, select, bool, rating, multi, unit (kind), tank, image, list.
 * options: array of [value, label] or a function returning one.
 */
export function buildForm(schema, rec, { onSubmit, onCancel, submitLabel = 'Save' } = {}) {
  const work = structuredClone(rec);
  const getters = [];
  const form = h('form.form', { onsubmit: e => { e.preventDefault(); collect(); onSubmit?.(work); } });

  function collect() { for (const g of getters) g(); }

  for (const group of schema) {
    const fs = h('fieldset', group.title ? h('legend', group.title) : null);
    for (const f of group.fields) {
      if (f.show && !f.show(work)) continue;
      fs.append(fieldEl(f, work, getters));
    }
    form.append(fs);
  }
  form.append(h('div.form-actions',
    onCancel ? h('button.btn.ghost', { type: 'button', onclick: onCancel }, 'Cancel') : null,
    h('button.btn.primary', { type: 'submit' }, submitLabel)));
  form.collect = () => { collect(); return work; };
  return form;
}

function opts(f) { return typeof f.options === 'function' ? f.options() : (f.options || []); }

function fieldEl(f, work, getters) {
  if (f.type === 'exposure') return exposureField(h, work, getters);
  const id = 'f_' + f.k.replace(/\W/g, '_') + Math.random().toString(36).slice(2, 6);
  const val = getPath(work, f.k);
  const label = f.type === 'unit' ? `${f.label} (${unitLabel(f.kind)})` : f.type === 'tank' ? `${f.label} (${unitLabel('pressure') === 'psi' ? 'cu ft' : 'L'})` : f.label;
  const wrap = h('div.field' + (f.wide ? '.wide' : ''), h('label', { for: id }, label));
  let input;
  switch (f.type) {
    case 'textarea':
      input = h('textarea', { id, rows: f.rows || 3 }, val ?? '');
      getters.push(() => setPath(work, f.k, input.value.trim() || null));
      break;
    case 'number':
      input = h('input', { id, type: 'number', step: f.step || 'any', inputmode: 'decimal', value: val ?? '' });
      getters.push(() => setPath(work, f.k, input.value === '' ? null : Number(input.value)));
      break;
    case 'unit':
      input = h('input', { id, type: 'number', step: 'any', inputmode: 'decimal', value: toDisplay(f.kind, val, f.digits ?? 1) ?? '' });
      getters.push(() => setPath(work, f.k, fromDisplay(f.kind, input.value)));
      break;
    case 'tank':
      input = h('input', { id, type: 'number', step: 'any', inputmode: 'decimal', value: tankToDisplay(getPath(work, f.k)) });
      getters.push(() => {
        const t = getPath(work, f.k) || {};
        t.sizeL = tankFromDisplay(input.value, t.workBar);
        setPath(work, f.k, t);
      });
      break;
    case 'date': case 'time':
      input = h('input', { id, type: f.type, value: val ?? '' });
      getters.push(() => setPath(work, f.k, input.value || null));
      break;
    case 'select': {
      input = h('select', { id }, h('option', { value: '' }, '—'),
        opts(f).map(([v, l]) => h('option', { value: v, selected: String(v) === String(val ?? '') }, l)));
      getters.push(() => {
        const raw = input.value;
        setPath(work, f.k, raw === '' ? null : (f.numeric ? Number(raw) : raw));
      });
      break;
    }
    case 'bool':
      input = h('input', { id, type: 'checkbox', checked: !!val });
      wrap.classList.add('check');
      getters.push(() => setPath(work, f.k, input.checked));
      break;
    case 'rating': {
      let cur = Number(val) || 0;
      const btns = [1, 2, 3, 4, 5].map(n => h('button.star', { type: 'button', onclick: () => { cur = cur === n ? 0 : n; paint(); } }, '★'));
      const paint = () => btns.forEach((b, i) => b.classList.toggle('on', i < cur));
      paint();
      input = h('div.rating', btns);
      getters.push(() => setPath(work, f.k, cur || null));
      break;
    }
    case 'multi': {
      const chosen = new Set(val || []);
      const search = h('input.multi-search', { type: 'search', placeholder: 'Filter…' });
      const list = h('div.multi');
      const paint = () => {
        list.replaceChildren();
        const qv = search.value.toLowerCase();
        for (const [v, l] of opts(f)) {
          if (qv && !String(l).toLowerCase().includes(qv) && !chosen.has(v)) continue;
          const cb = h('input', { type: 'checkbox', checked: chosen.has(v), onchange: () => { cb.checked ? chosen.add(v) : chosen.delete(v); } });
          list.append(h('label.chip', cb, ' ', l));
        }
      };
      search.addEventListener('input', paint);
      paint();
      const extra = [];
      const addIn = f.addNew ? h('input', { type: 'text', placeholder: f.addNew.placeholder || 'Add new' }) : null;
      const add = () => {
        const name = addIn.value.trim(); if (!name) return;
        const id = f.addNew.create(name); chosen.add(id); extra.push([id, name]);
        list.append(h('label.chip', h('input', { type: 'checkbox', checked: true, onchange: e => { e.target.checked ? chosen.add(id) : chosen.delete(id); } }), ' ', name));
        addIn.value = '';
      };
      if (addIn) addIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      input = h('div', opts(f).length > 12 ? search : null, list,
        addIn ? h('div.multi-add', addIn, h('button.btn.small', { type: 'button', onclick: add }, 'Add')) : null);
      getters.push(() => setPath(work, f.k, [...chosen]));
      break;
    }
    case 'image': {
      const img = h('img.thumb-lg');
      let ref = val || null;
      const show = () => { if (ref) bindImage(img, ref, 'thumb'); else img.removeAttribute('src'); };
      show();
      const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
        if (!file.files[0]) return;
        ref = (await addImage(file.files[0], { keepOffline: f.offline })).ref;
        show();
      } });
      input = h('div.image-field', img, h('div',
        h('button.btn.small', { type: 'button', onclick: () => file.click() }, ref ? 'Replace photo' : 'Add photo'),
        h('button.btn.small.ghost', { type: 'button', onclick: () => { ref = null; show(); } }, 'Remove')), file);
      getters.push(() => setPath(work, f.k, ref));
      break;
    }
    default:
      input = h('input', { id, type: f.inputType || 'text', value: val ?? '', list: f.datalist ? id + '_dl' : null, autocomplete: 'off' });
      if (f.datalist) wrap.append(h('datalist', { id: id + '_dl' }, f.datalist().map(x => h('option', { value: x }))));
      getters.push(() => setPath(work, f.k, input.value.trim() || null));
  }
  wrap.append(input);
  if (f.help) wrap.append(h('small.help', f.help));
  return wrap;
}

/** Read-only rows for a detail page; empty values are skipped. */
export function detailRows(fields, rec) {
  const rows = [];
  for (const f of fields) {
    let v = getPath(rec, f.k);
    if (f.format) v = f.format(v, rec);
    else if (f.type === 'unit') v = fmt(f.kind, v, f.digits ?? 0);
    else if (f.type === 'tank') v = fmtTank(getPath(rec, f.k));
    else if (f.type === 'bool') v = v ? 'Yes' : '';
    else if (f.type === 'rating') v = stars(v);
    else if (f.type === 'select') v = (opts(f).find(([o]) => String(o) === String(v)) || [])[1] || '';
    else if (f.type === 'multi') v = (v || []).map(x => (opts(f).find(([o]) => o === x) || [, x])[1]).join(', ');
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    rows.push(h('div.row', h('dt', f.label), h('dd', v instanceof Node ? v : String(v))));
  }
  return rows.length ? h('dl.details', rows) : null;
}
