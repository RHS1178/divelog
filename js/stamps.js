// Stamps and signatures: kept apart from dive photos, on dive.signatureImages (image refs).
import { h, toast } from './util.js';
import { store } from './store.js';
import { addImage, bindImage, imageUrl } from './images.js';

const sameRef = (a, b) => a && b && (a.key && a.key === b.key || a.driveId && a.driveId === b.driveId);

/** Give a stamp to more dives (skips dives that already have it). Returns the count changed. */
export function applyStamp(ref, dives) {
  let n = 0;
  for (const d of dives) {
    const list = d.signatureImages || [];
    if (list.some(r => sameRef(r, ref))) continue;
    store.put('dives', { ...d, signatureImages: [...list, ref] });
    n++;
  }
  return n;
}

/** Parse "165-188, 190" into a set of dive numbers. */
function parseNumbers(text) {
  const out = new Set();
  for (const part of String(text).split(',')) {
    const m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
  }
  return out;
}

export function stampCard(d) {
  const refs = d.signatureImages || [];
  const trip = d.tripId && store.get('trips', d.tripId);
  const fileIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const f = fileIn.files[0]; fileIn.value = '';
    if (!f) return;
    const { ref } = await addImage(f, { keepOffline: true });
    store.put('dives', { ...store.get('dives', d.id), signatureImages: [...refs, ref] });
    toast('Stamp added');
  } });

  const copyTo = ref => {
    const dives = store.all('dives');
    const opts = trip ? `Dive numbers (e.g. 165-188), or "trip" for every dive on ${trip.name}` : 'Dive numbers (e.g. 165-188, 190)';
    const answer = prompt(opts, trip ? 'trip' : '');
    if (answer == null) return;
    const targets = answer.trim().toLowerCase() === 'trip' && trip
      ? dives.filter(x => x.tripId === trip.id)
      : (nums => dives.filter(x => nums.has(x.number)))(parseNumbers(answer));
    if (!targets.length) { toast('No matching dives'); return; }
    toast(`Stamp added to ${applyStamp(ref, targets)} dive(s)`);
  };

  const remove = ref => {
    if (!confirm('Remove this stamp from this dive?')) return;
    store.put('dives', { ...store.get('dives', d.id), signatureImages: refs.filter(r => r !== ref) });
  };

  return h('div.card.stamps',
    h('div.card-head', h('h2', 'Stamps and signatures'),
      h('button.btn.small', { onclick: () => fileIn.click() }, '+ Add stamp or signature'), fileIn),
    refs.length
      ? h('div.sigs', refs.map(ref => h('figure.sig-item',
          bindImage(h('img.sig', { alt: 'Stamp', onclick: async () => { const u = await imageUrl(ref, 'display'); if (u) window.open(u, '_blank'); } }), ref, 'display'),
          h('figcaption',
            h('button.link', { onclick: () => copyTo(ref) }, 'Use on other dives'),
            h('button.link.danger', { onclick: () => remove(ref) }, 'Remove')))))
      : h('p.muted', 'No stamp or signature yet. Photograph the dive shop stamp or buddy signature to keep it with this dive.'));
}

/** Move a dive photo into the dive's stamps (keeps the picture, drops the photo record). */
export function photoToStamp(photo) {
  const d = store.get('dives', photo.diveId);
  if (!d || !photo.image) return false;
  store.put('dives', { ...d, signatureImages: [...(d.signatureImages || []), photo.image] });
  store.remove('photos', photo.id);
  return true;
}
