// Exposure protection: a dive can have several pieces, each with a type and a thickness.
// Stored as dive.exposure = [{ type: 'Full wetsuit', mm: '3/2' }, ...]. dive.suit (the old single text) stays as a fallback.

export const EXPOSURE_TYPES = ['Full wetsuit', 'Shorty', 'Two-piece wetsuit', 'Semi-dry', 'Drysuit',
  'Top / shirt', 'Jacket', 'Vest', 'Hooded vest', 'Pants', 'Shorts', 'Rash guard / skin', 'Hood', 'Gloves', 'Boots', 'Swimsuit'];
export const THICKNESSES = ['0.5', '1', '1.5', '2', '3', '3/2', '4/3', '5', '5/4', '5/3', '6.5', '7', '7/5'];

export const fmtPiece = p => p.mm ? `${p.type} ${p.mm} mm` : p.type;

/** Text for detail pages and print sheets. */
export function fmtExposure(d) {
  if (d.exposure?.length) return d.exposure.map(fmtPiece).join(', ');
  return d.suit && !/^(-+|no suit)$/i.test(d.suit) ? d.suit : '';
}

/** Form field: a list of pieces, each a type and a thickness, with add and remove. */
export function exposureField(h, work, getters) {
  let rows = (work.exposure || []).map(p => ({ ...p }));
  const list = h('div.exposure-list');
  const dlId = 'mm_' + Math.random().toString(36).slice(2, 7);
  const paint = () => {
    list.replaceChildren(...rows.map((p, i) => h('div.exposure-row',
      h('select', { 'aria-label': 'Type', onchange: e => { p.type = e.target.value; } },
        [...new Set([...EXPOSURE_TYPES, p.type].filter(Boolean))].map(t => h('option', { value: t, selected: t === p.type }, t))),
      h('input', { 'aria-label': 'Thickness in mm', placeholder: 'mm', list: dlId, value: p.mm || '', inputmode: 'decimal', oninput: e => { p.mm = e.target.value.trim() || null; } }),
      h('span.unit', 'mm'),
      h('button.btn.small.ghost', { type: 'button', 'aria-label': 'Remove', onclick: () => { rows.splice(i, 1); paint(); } }, '×'))),
      h('button.btn.small', { type: 'button', onclick: () => { rows.push({ type: rows.length ? 'Boots' : 'Full wetsuit', mm: null }); paint(); } }, '+ Add piece'));
  };
  paint();
  getters.push(() => { work.exposure = rows.filter(p => p.type).length ? rows.filter(p => p.type) : null; });
  return h('div.field.wide', h('label', 'Exposure suit'), list,
    h('datalist', { id: dlId }, THICKNESSES.map(t => h('option', { value: t }))),
    h('small.help', 'Add each piece you wore, for example Full wetsuit 3 mm plus Boots 5 mm.'));
}

/** Guess pieces from an equipment item's name (used for the Diving Log carry-over). */
export function pieceFromName(name) {
  const n = String(name || '').toLowerCase();
  const mm = (n.match(/(\d+(?:\.\d+)?(?:\/\d+)?)\s*mm/) || n.match(/\b(\d\/\d)\b/) || [])[1] || null;
  const type = /semi.?dry/.test(n) ? 'Semi-dry' : /dry ?suit/.test(n) ? 'Drysuit' : /short(ie|y)/.test(n) ? 'Shorty'
    : /shorts/.test(n) ? 'Shorts' : /pants/.test(n) ? 'Pants' : /jacket/.test(n) ? 'Jacket' : /hooded vest/.test(n) ? 'Hooded vest'
    : /vest/.test(n) ? 'Vest' : /shirt|top/.test(n) ? 'Top / shirt' : /rash|skin/.test(n) ? 'Rash guard / skin'
    : /hood/.test(n) ? 'Hood' : /glove/.test(n) ? 'Gloves' : /boot|bootie/.test(n) ? 'Boots'
    : /two.?p(c|iece)/.test(n) ? 'Two-piece wetsuit' : /wet ?suit/.test(n) ? 'Full wetsuit' : null;
  return type ? { type, mm } : null;
}

/** Pieces for a dive from its Diving Log suit text when no suit equipment was recorded. */
export function piecesFromSuitText(text) {
  const t = String(text || '').toLowerCase();
  if (!t || /^-+$/.test(t) || t === 'no suit') return [];
  if (/swim/.test(t)) return [{ type: 'Swimsuit', mm: null }];
  if (/tropic/.test(t)) return [{ type: 'Rash guard / skin', mm: null }];
  if (/two|2.?p/.test(t)) return [{ type: 'Two-piece wetsuit', mm: null }];
  if (/one|1.?p/.test(t)) return [{ type: 'Full wetsuit', mm: null }];
  const p = pieceFromName(t);
  return p ? [p] : [];
}
