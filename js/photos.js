// The Photos card on a dive page: highlights, similar-shot stacks, and select-and-delete.
import { h, toast, fmtClock } from './util.js';
import { store } from './store.js';
import { bindImage, deleteLocalImage, photoStats, cachedStats, ensureStatsLoaded, hashDistance } from './images.js';

// View state per dive, kept while the app is open.
const state = new Map();
function st(diveId) {
  if (!state.has(diveId)) state.set(diveId, { showAll: false, selecting: false, selected: new Set(), open: new Set() });
  return state.get(diveId);
}

function timeOrder(a, b) {
  return (a.exifTime || '~').localeCompare(b.exifTime || '~') || (a.profileSec ?? 1e9) - (b.profileSec ?? 1e9);
}
const secs = t => { const [d, c] = t.split('T'); const [y, m, dd] = d.split('-').map(Number); const [hh, mm, ss] = c.split(':').map(Number); return Date.UTC(y, m - 1, dd, hh, mm, ss || 0) / 1000; };

/** Group consecutive shots that look alike and were taken close together. Returns [{ cover, members }]. */
export function groupSimilar(photos) {
  const sorted = [...photos].sort(timeOrder);
  const groups = [];
  let cur = null;
  for (const p of sorted) {
    const last = cur?.members[cur.members.length - 1];
    let join = false;
    if (last) {
      const a = cachedStats(last.image), b = cachedStats(p.image);
      if (a && b) {
        const d = hashDistance(a.hash, b.hash);
        if (last.exifTime && p.exifTime) join = d <= 14 && Math.abs(secs(p.exifTime) - secs(last.exifTime)) <= 120;
        else join = d <= 10;
      }
    }
    if (join) cur.members.push(p);
    else { cur = { members: [p] }; groups.push(cur); }
  }
  for (const g of groups) {
    g.cover = g.members.find(m => m.highlight) ||
      [...g.members].sort((a, b) => (cachedStats(b.image)?.sharp || 0) - (cachedStats(a.image)?.sharp || 0))[0];
  }
  return groups;
}

export function photoCard(dive, photos, { openPhoto, fileIn }) {
  const s = st(dive.id);
  const card = h('div.card.photos-card');
  const paint = () => card.replaceChildren(...build());

  function build() {
    const highlights = photos.filter(p => p.highlight);
    const showingHighlights = highlights.length && !s.showAll && !s.selecting;
    const groups = groupSimilar(photos.filter(p => p.image));
    const missing = photos.filter(p => !p.image);
    const viewerIds = [...photos].sort(timeOrder).map(p => p.id);

    const head = h('div.card-head', h('h2', `Photos (${photos.length})`, highlights.length ? h('small.muted', ` · ${highlights.length} highlight${highlights.length === 1 ? '' : 's'}`) : null),
      h('div.actions',
        highlights.length && !s.selecting ? h('button.btn.small.ghost', { onclick: () => { s.showAll = !s.showAll; paint(); } },
          s.showAll ? '★ Highlights only' : `Show all ${photos.length}`) : null,
        photos.length && !s.selecting ? h('button.btn.small', { onclick: () => { s.selecting = true; s.selected.clear(); paint(); } }, 'Select') : null));

    const tiles = [];
    const tile = (p, { badge, best, inGroup, onTap } = {}) => {
      const sel = s.selected.has(p.id);
      return h('figure.ph' + (inGroup ? '.in-group' : '') + (sel ? '.selected' : ''), {
        onclick: () => {
          if (onTap) { onTap(); return; }
          if (s.selecting) { sel ? s.selected.delete(p.id) : s.selected.add(p.id); paint(); return; }
          openPhoto(p.id, viewerIds);
        },
      },
      p.image ? bindImage(h('img', { alt: p.description || '' }), p.image) : h('div.missing-photo', 'File not imported', h('small', p.fileName || '')),
      p.highlight ? h('span.star-badge', '★') : null,
      s.selecting ? h('span.check' + (sel ? '.on' : ''), sel ? '✓' : '') : null,
      badge ? h('span.stack-badge', badge) : null,
      best ? h('span.best-badge', 'Best') : null,
      h('figcaption', p.profileSec == null ? 'Not placed' : `${p.showOnProfile ? '📍' : ''}${fmtClock(p.profileSec)}`));
    };

    if (showingHighlights) {
      for (const p of [...highlights].sort(timeOrder)) tiles.push(tile(p));
      tiles.push(h('button.ph.add', { onclick: () => { s.showAll = true; paint(); } }, `+${photos.length - highlights.length}`, h('small', 'Show all photos')));
    } else {
      for (const g of groups) {
        if (g.members.length === 1) { tiles.push(tile(g.members[0])); continue; }
        const open = s.open.has(g.cover.id) || s.selecting;
        if (!open) {
          const t = tile(g.cover, { badge: `+${g.members.length - 1}`, onTap: () => { s.open.add(g.cover.id); paint(); } });
          t.title = `${g.members.length} similar shots: click to see them all`;
          tiles.push(t);
          continue;
        }
        for (const m of g.members) tiles.push(tile(m, { inGroup: true, best: m === g.cover }));
        if (!s.selecting) tiles.push(h('div.group-tools',
          h('button.btn.small', { onclick: () => {
            const extras = g.members.filter(m => m !== g.cover);
            if (!confirm(`Keep the best of these ${g.members.length} shots and delete the other ${extras.length}?`)) return;
            removePhotos(extras);
            s.open.delete(g.cover.id);
          } }, 'Keep best only'),
          h('button.btn.small.ghost', { onclick: () => { s.open.delete(g.cover.id); paint(); } }, 'Collapse')));
      }
      for (const p of missing) tiles.push(tile(p));
      if (!s.selecting) tiles.push(h('button.ph.add', { onclick: () => fileIn.click() }, '+', h('small', 'Add photos')));
    }

    const out = [head];
    if (s.selecting) {
      const extras = groups.flatMap(g => g.members.filter(m => m !== g.cover));
      const chosen = () => photos.filter(p => s.selected.has(p.id));
      out.push(h('div.select-bar',
        h('b', `${s.selected.size} selected`),
        h('button.btn.small.ghost', { onclick: () => { photos.forEach(p => s.selected.add(p.id)); paint(); } }, 'All'),
        extras.length ? h('button.btn.small.ghost', { onclick: () => { s.selected.clear(); extras.forEach(p => s.selected.add(p.id)); paint(); },
          title: 'Selects every shot in a similar group except the best one' }, `Extras in groups (${extras.length})`) : null,
        h('button.btn.small.ghost', { onclick: () => { s.selected.clear(); paint(); } }, 'None'),
        h('span.grow'),
        h('button.btn.small', { disabled: !s.selected.size, onclick: () => { setHighlight(chosen(), true); } }, '★ Highlight'),
        h('button.btn.small.ghost', { disabled: !s.selected.size, onclick: () => { setHighlight(chosen(), false); } }, 'Unstar'),
        h('button.btn.small.ghost', { disabled: !s.selected.size, onclick: () => { setOnProfile(chosen(), true); } }, 'Show on profile'),
        h('button.btn.small.ghost', { disabled: !s.selected.size, onclick: () => { setOnProfile(chosen(), false); } }, 'Hide from profile'),
        h('button.btn.small.danger', { disabled: !s.selected.size, onclick: () => {
          const list = chosen();
          if (!confirm(`Delete ${list.length} photo${list.length > 1 ? 's' : ''}? This cannot be undone.`)) return;
          removePhotos(list);
        } }, `Delete${s.selected.size ? ` (${s.selected.size})` : ''}`),
        h('button.btn.small.primary', { onclick: () => { s.selecting = false; s.selected.clear(); paint(); } }, 'Done')));
    }
    out.push(h('div.photo-strip', tiles, fileIn));
    if (pendingStats) out.push(h('p.help', `Finding similar shots… ${statsDone} of ${statsTotal}`));
    else if (!s.selecting && groups.some(g => g.members.length > 1) && !showingHighlights) out.push(h('p.help', 'Stacked tiles hold similar shots; click one to see them all and keep the best.'));
    if (!highlights.length && photos.length > 12 && !s.selecting) out.push(h('p.help', 'Tip: choose Select, pick your favorites and star them as highlights. The dive then shows just those, with the rest one click away.'));
    return out;
  }

  function setHighlight(list, on) {
    for (const p of list) { p.highlight = on || undefined; store.put('photos', p); }
    toast(on ? `${list.length} starred as highlights` : `${list.length} unstarred`);
    s.selected.clear();
    paint();
  }
  function setOnProfile(list, on) {
    const placed = list.filter(p => p.profileSec != null);
    for (const p of placed) { p.showOnProfile = on || undefined; store.put('photos', p); }
    const skipped = list.length - placed.length;
    toast((on ? `${placed.length} shown on the profile` : `${placed.length} hidden from the profile`) + (skipped && on ? `; ${skipped} not placed yet` : ''));
    s.selected.clear();
    paint();
  }
  function removePhotos(list) {
    for (const p of list) { store.remove('photos', p.id); deleteLocalImage(p.image); s.selected.delete(p.id); }
    const ids = new Set(list.map(p => p.id));
    photos = photos.filter(p => !ids.has(p.id));
    toast(`${list.length} photo${list.length > 1 ? 's' : ''} deleted`);
    paint();
  }

  // Work out similarity for photos not analysed yet, then regroup.
  let pendingStats = false, statsDone = 0, statsTotal = 0;
  (async () => {
    await ensureStatsLoaded();
    const todo = photos.filter(p => p.image && !cachedStats(p.image));
    if (!todo.length) { paint(); return; }
    pendingStats = true; statsTotal = todo.length;
    paint();
    for (const p of todo) {
      await photoStats(p.image);
      statsDone++;
      if (statsDone % 12 === 0 && card.isConnected) paint();
    }
    pendingStats = false;
    if (card.isConnected) paint();
  })();

  paint();
  return card;
}
