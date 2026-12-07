// Marine Life: the diver's own library of species seen, with example photos and web look-up.
import { h, toast, fmtDate } from './util.js';
import { store, siteName, divesSorted } from './store.js';
import { addImage, bindImage, imageUrl } from './images.js';
import { buildForm } from './forms.js';
import { go } from './router.js';
import { CATEGORIES, FILL_FIELDS, searchTaxa, taxonDetails, fillFrom, autoMatch } from './lifeweb.js';

const back = (href, text = 'Back') => h('a.back', { href }, '‹ ', text);
const sameRef = (a, b) => a && b && ((a.key && a.key === b.key) || (a.driveId && a.driveId === b.driveId));

/** Example photos of a species; the old single `photo` field counts as the first one. */
export function speciesPhotos(s) {
  const list = [...(s.photos || [])];
  if (s.photo && !list.some(p => sameRef(p.ref, s.photo))) list.unshift({ ref: s.photo });
  return list;
}
const timesSeen = () => {
  const m = new Map();
  for (const d of store.all('dives')) for (const id of d.speciesIds || []) m.set(id, (m.get(id) || 0) + 1);
  return m;
};
const save = rec => store.put('species', rec);

// ---------------- Library ----------------
let q = '', cat = '', sort = 'name';
export function lifeList() {
  const seen = timesSeen();
  const all = store.all('species');
  const listEl = h('div.life-grid');
  const cats = [...new Set(all.map(s => s.category).filter(Boolean))].sort((a, b) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b));
  const paint = () => {
    const rows = all.filter(s => (!cat || s.category === cat) &&
      (!q || `${s.commonName} ${s.scientificName} ${s.family} ${s.category}`.toLowerCase().includes(q)))
      .sort(sort === 'seen' ? (a, b) => (seen.get(b.id) || 0) - (seen.get(a.id) || 0) : (a, b) => String(a.commonName || '').localeCompare(String(b.commonName || '')));
    listEl.replaceChildren(...rows.map(s => {
      const ph = speciesPhotos(s)[0];
      return h('a.life-card', { href: `#/life/${s.id}` },
        ph ? bindImage(h('img', { alt: '' }), ph.ref) : h('div.life-blank', '🐟'),
        h('div.life-text', h('b', s.commonName || 'Unnamed'), h('i', s.scientificName || ''),
          h('small', [s.category, seen.get(s.id) ? `seen on ${seen.get(s.id)} dive${seen.get(s.id) > 1 ? 's' : ''}` : 'not on a dive yet'].filter(Boolean).join(' · '))));
    }));
    if (!rows.length) listEl.append(h('p.empty', all.length ? 'Nothing matches.' : 'No species yet. Add one, or pick them from a dive.'));
  };
  paint();
  const chip = (value, label) => h('button.chip' + (cat === value ? '.on' : ''), { onclick: e => { cat = value; e.target.parentNode.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === e.target)); paint(); } }, label);
  return h('section.page',
    h('div.page-head', h('div', back('#/more', 'More'), h('h1', `Marine life (${all.length})`)),
      h('div.actions',
        h('button.btn', { onclick: () => fillAll() }, 'Fill missing info from the web'),
        h('a.btn.primary', { href: '#/life/new' }, '+ Add species'))),
    h('div.toolbar',
      h('input.search', { type: 'search', placeholder: 'Search by name, family or group', value: q, oninput: e => { q = e.target.value.toLowerCase(); paint(); } }),
      h('select', { onchange: e => { sort = e.target.value; paint(); } },
        h('option', { value: 'name', selected: sort === 'name' }, 'A to Z'), h('option', { value: 'seen', selected: sort === 'seen' }, 'Most seen'))),
    cats.length ? h('div.chips', chip('', 'All'), cats.map(c => chip(c, c))) : null,
    listEl);
}

// ---------------- One species ----------------
export function lifeDetail(id) {
  const s = store.get('species', id);
  if (!s) return h('section.page', back('#/life', 'Marine life'), h('h1', 'Not found'));
  const photos = speciesPhotos(s);
  const dives = divesSorted().filter(d => (d.speciesIds || []).includes(id));
  let current = 0;
  const big = h('img.life-big', { alt: s.commonName || '' });
  const credit = h('small.credit');
  const show = i => {
    current = i;
    const p = photos[i];
    if (!p) return;
    bindImage(big, p.ref, 'display');
    credit.replaceChildren(p.credit ? `Photo: ${p.credit} ` : '', ...(p.page ? [h('a', { href: p.page, target: '_blank', rel: 'noopener' }, 'source')] : []));
    thumbs.querySelectorAll('img').forEach((t, j) => t.classList.toggle('on', j === i));
  };
  const thumbs = h('div.life-thumbs', photos.map((p, i) => bindImage(h('img', { alt: '', onclick: () => show(i) }), p.ref)));
  const fileIn = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const files = [...fileIn.files]; fileIn.value = '';
    const added = [];
    for (const f of files) added.push({ ref: (await addImage(f)).ref, source: 'Your photo' });
    save({ ...store.get('species', id), photos: [...speciesPhotos(store.get('species', id)), ...added], photo: undefined });
    toast(`${added.length} photo${added.length > 1 ? 's' : ''} added`);
  } });
  const removePhoto = () => {
    const p = photos[current];
    if (!p || !confirm('Remove this photo from the species? Dive photos stay on their dive.')) return;
    save({ ...s, photos: photos.filter((_, i) => i !== current), photo: undefined });
  };
  const makeMain = () => {
    if (!current) return;
    const list = [...photos]; const [p] = list.splice(current, 1); list.unshift(p);
    save({ ...s, photos: list, photo: undefined });
  };
  const fact = (label, v) => v ? h('div.row', h('dt', label), h('dd', v)) : null;
  const taxonomy = ['phylum', 'class', 'order', 'family', 'genus'].map(k => s[k]).filter(Boolean).join(' › ');

  const pageEl = h('section.page.life',
    h('div.page-head',
      h('div', back('#/life', 'Marine life'), h('h1', s.commonName || 'Unnamed'), h('div.sub', h('i', s.scientificName || ''), s.category ? ` · ${s.category}` : '')),
      h('div.actions',
        h('button.btn', { onclick: () => openLookup(s) }, 'Look up on the web'),
        h('a.btn', { href: `#/life/${id}/edit` }, 'Edit'),
        h('button.btn.ghost.danger', { onclick: () => {
          if (!confirm(`Delete ${s.commonName || 'this species'}? It will also be taken off ${dives.length} dive(s).`)) return;
          for (const d of dives) store.put('dives', { ...d, speciesIds: d.speciesIds.filter(x => x !== id) });
          store.remove('species', id); go('#/life');
        } }, 'Delete'))),
    h('div.grid2',
      h('div.card.life-gallery',
        photos.length ? [big, credit, photos.length > 1 ? thumbs : null] : h('div.life-blank.big', '🐟'),
        h('div.actions',
          h('button.btn.small', { onclick: () => fileIn.click() }, '+ Add photos'), fileIn,
          dives.length ? h('button.btn.small', { onclick: () => pickDivePhotos(s, dives) }, '+ From my dive photos') : null,
          photos.length > 1 ? h('button.btn.small.ghost', { onclick: makeMain }, 'Make main photo') : null,
          photos.length ? h('button.btn.small.ghost.danger', { onclick: removePhoto }, 'Remove photo') : null)),
      h('div.card',
        h('h2', 'About'),
        h('dl.details',
          fact('Group', s.category), fact('Scientific name', s.scientificName ? h('i', s.scientificName) : null),
          fact('Taxonomy', taxonomy), fact('Conservation', s.conservation),
          fact('Reference', s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, /eol\.org/.test(s.url) ? 'Encyclopedia of Life' : 'Open page') : null)),
        s.description ? [h('p.life-desc', s.description), s.descriptionSource ? h('small.credit', `Source: ${s.descriptionSource}`) : null] : null,
        s.comments ? [h('h3', 'My notes'), h('p.notes', s.comments)] : null,
        !s.description && !s.family ? h('p.muted', 'Use "Look up on the web" to fill in names, taxonomy, a description and example photos.') : null)),
    h('div.card', h('h2', `Seen on ${dives.length} dive${dives.length === 1 ? '' : 's'}`),
      dives.length ? h('div.list', dives.map(d => h('a.item', { href: `#/dive/${d.id}` },
        h('div.num', '#' + (d.number ?? '')), h('div.grow', h('div.title', siteName(d)), h('div.sub', fmtDate(d.date))))))
        : h('p.muted', 'Pick this species on a dive\'s edit page under "Seen on this dive".')));
  if (photos.length) queueMicrotask(() => show(0));
  return pageEl;
}

/** Choose photos from the dives where this species was seen. The picture is shared, not copied. */
function pickDivePhotos(s, dives) {
  const ids = new Set(dives.map(d => d.id));
  const have = speciesPhotos(s);
  const pool = store.all('photos').filter(p => ids.has(p.diveId) && p.image && !have.some(x => sameRef(x.ref, p.image)));
  const chosen = new Set();
  const close = () => modal.remove();
  const grid = h('div.pick-grid', pool.map(p => {
    const tile = h('button.pick', { onclick: () => { chosen.has(p.id) ? chosen.delete(p.id) : chosen.add(p.id); tile.classList.toggle('on'); } },
      bindImage(h('img', { alt: '' }), p.image));
    return tile;
  }));
  const modal = h('div.modal', { onclick: e => { if (e.target === modal) close(); } },
    h('div.modal-body',
      h('h2', `Photos from dives with ${s.commonName || 'this species'}`),
      pool.length ? grid : h('p.muted', 'No more photos on those dives.'),
      h('div.form-actions',
        h('button.btn.ghost', { onclick: close }, 'Cancel'),
        h('button.btn.primary', { onclick: () => {
          const add = pool.filter(p => chosen.has(p.id)).map(p => {
            const d = store.get('dives', p.diveId);
            return { ref: p.image, source: `Dive #${d?.number ?? ''}`, diveId: p.diveId };
          });
          if (add.length) { save({ ...store.get('species', s.id), photos: [...have, ...add], photo: undefined }); toast(`${add.length} added`); }
          close();
        } }, 'Add selected'))));
  document.body.append(modal);
}

// ---------------- Web look-up ----------------
export function openLookup(s, { onApply } = {}) {
  const close = () => modal.remove();
  const input = h('input', { type: 'search', value: s.scientificName || s.commonName || '', placeholder: 'Common or scientific name' });
  const results = h('div.lookup-results');
  const body = h('div.modal-body.lookup',
    h('h2', 'Look up on the web'),
    h('form.lookup-search', { onsubmit: e => { e.preventDefault(); run(); } }, input, h('button.btn.primary', 'Search')),
    results,
    h('small.credit', 'Names, taxonomy and photos from iNaturalist; reference page from the Encyclopedia of Life.'));
  const modal = h('div.modal', { onclick: e => { if (e.target === modal) close(); } }, body);
  document.body.append(modal);

  async function run() {
    results.replaceChildren(h('p.muted', 'Searching…'));
    try {
      const list = await searchTaxa(input.value.trim());
      results.replaceChildren(...(list.length ? list.map(t => h('button.lookup-hit', { onclick: () => pick(t.id) },
        t.photo ? h('img', { src: t.photo, alt: '' }) : h('div.life-blank', '?'),
        h('div', h('b', t.commonName || t.scientificName), h('i', t.scientificName), h('small', [t.rank, t.group].filter(Boolean).join(' · ')))))
        : [h('p.muted', 'Nothing found. Try the scientific name or a shorter name.')]));
    } catch (e) { results.replaceChildren(h('p.muted', `Could not search: ${e.message}`)); }
  }

  async function pick(taxonId) {
    results.replaceChildren(h('p.muted', 'Getting details…'));
    let info;
    try { info = await taxonDetails(taxonId); } catch (e) { results.replaceChildren(h('p.muted', `Could not load: ${e.message}`)); return; }
    const cur = store.get('species', s.id) || s;
    const replace = h('input', { type: 'checkbox' });
    const rows = FILL_FIELDS.filter(([k]) => info[k]).map(([k, label]) => h('tr' + (cur[k] && cur[k] !== info[k] ? '.differs' : ''),
      h('th', label), h('td', cur[k] ? String(cur[k]).slice(0, 120) : h('span.muted', 'empty')), h('td', String(info[k]).slice(0, 120))));
    const picks = new Set(info.photos.slice(0, speciesPhotos(cur).length ? 0 : 1).map(p => p.url));
    const photoEls = info.photos.map(p => {
      const b = h('button.pick' + (picks.has(p.url) ? '.on' : ''), { title: p.credit, onclick: () => { picks.has(p.url) ? picks.delete(p.url) : picks.add(p.url); b.classList.toggle('on'); } }, h('img', { src: p.thumb, alt: '' }));
      return b;
    });
    results.replaceChildren(
      h('table.compare', h('tr', h('th'), h('th', 'Now'), h('th', 'From the web')), rows),
      h('label.check-row', replace, ' Replace what is already filled in (otherwise only empty fields are filled)'),
      info.photos.length ? h('div', h('h3', 'Example photos (tap to choose)'), h('div.pick-grid', photoEls), h('small.credit', 'Photos keep their photographer credit and license from iNaturalist.')) : '',
      h('div.form-actions',
        h('button.btn.ghost', { onclick: run }, 'Back to results'),
        h('button.btn.primary', { onclick: async e => {
          e.target.disabled = true; e.target.textContent = 'Saving…';
          let rec = fillFrom(store.get('species', s.id) || s, info, { replace: replace.checked });
          const added = [];
          for (const p of info.photos.filter(p => picks.has(p.url))) {
            try {
              const blob = await (await fetch(p.url)).blob();
              added.push({ ref: (await addImage(blob)).ref, credit: p.credit, license: p.license, page: p.page, source: 'iNaturalist' });
            } catch { /* skip a photo that will not download */ }
          }
          if (added.length) rec = { ...rec, photos: [...speciesPhotos(rec), ...added], photo: undefined };
          if (onApply) onApply(rec); else save(rec);
          toast('Filled in from the web');
          close();
        } }, 'Apply')));
  }
  if (input.value) run();
}

/** Fill empty fields for every species that has a clear match. Photos only for species that have none. */
async function fillAll() {
  const list = store.all('species').filter(s => s.commonName || s.scientificName);
  if (!confirm(`Look up ${list.length} species and fill in their empty fields? This takes about ${Math.ceil(list.length * 2.5 / 60)} minutes. Nothing already filled in is changed.`)) return;
  const bar = h('div.toast.show', 'Starting…');
  document.body.append(bar);
  let filled = 0; const unclear = [];
  for (const [i, s] of list.entries()) {
    bar.textContent = `Looking up ${i + 1} of ${list.length}: ${s.commonName || s.scientificName}`;
    try {
      const hit = await autoMatch(s);
      if (!hit) { unclear.push(s.commonName || s.scientificName); continue; }
      const info = await taxonDetails(hit.id);
      let rec = fillFrom(store.get('species', s.id), info);
      if (!speciesPhotos(rec).length && info.photos[0]) {
        try {
          const p = info.photos[0];
          const blob = await (await fetch(p.url)).blob();
          rec = { ...rec, photos: [{ ref: (await addImage(blob)).ref, credit: p.credit, license: p.license, page: p.page, source: 'iNaturalist' }] };
        } catch { /* no photo */ }
      }
      save(rec); filled++;
    } catch { unclear.push(s.commonName || s.scientificName); }
  }
  bar.remove();
  alert(`Filled in ${filled} species.` + (unclear.length ? `\n\nNo clear match for ${unclear.length}; open each one and use "Look up on the web":\n${unclear.join(', ')}` : ''));
}

// ---------------- Edit ----------------
const lifeSchema = () => [{ title: 'Species', fields: [
  { k: 'commonName', label: 'Common name', type: 'text' },
  { k: 'scientificName', label: 'Scientific name', type: 'text' },
  { k: 'category', label: 'Group', type: 'select', options: () => CATEGORIES.map(c => [c, c]) },
  { k: 'conservation', label: 'Conservation status', type: 'text' },
  { k: 'phylum', label: 'Phylum', type: 'text' }, { k: 'class', label: 'Class', type: 'text' },
  { k: 'order', label: 'Order', type: 'text' }, { k: 'family', label: 'Family', type: 'text' },
  { k: 'genus', label: 'Genus', type: 'text' },
  { k: 'url', label: 'Reference link', type: 'text', inputType: 'url' },
  { k: 'description', label: 'Description', type: 'textarea', wide: true, rows: 5 },
  { k: 'comments', label: 'My notes', type: 'textarea', wide: true },
] }];

export function lifeEdit(id) {
  const rec = id ? store.get('species', id) : {};
  if (id && !rec) return h('section.page', back('#/life', 'Marine life'), h('h1', 'Not found'));
  const holder = h('div');
  const build = r => {
    const form = buildForm(lifeSchema(), r, {
      onSubmit: v => { const sv = save(v); toast('Saved'); go(`#/life/${sv.id}`); },
      onCancel: () => history.back(),
    });
    holder.replaceChildren(form);
    return form;
  };
  let form = build(rec);
  return h('section.page', h('div.page-head',
    h('div', back(id ? `#/life/${id}` : '#/life'), h('h1', id ? 'Edit species' : 'New species')),
    h('div.actions', h('button.btn', { onclick: () => {
      const cur = { ...rec, ...form.collect() };
      openLookup(cur, { onApply: filled => { form = build(filled); } });
    } }, 'Look up on the web'))), holder);
}
