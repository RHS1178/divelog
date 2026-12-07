// Certification cards: list, full-screen card view, edit with camera capture and cropping.
import { h, fmtDate, toast } from './util.js';
import { store, buddyName } from './store.js';
import { buildForm, detailRows } from './forms.js';
import { certSchema } from './schemas.js';
import { addImage, bindImage, imageUrl } from './images.js';
import { go } from './router.js';

export function certList() {
  const certs = [...store.all('certifications')].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const groups = new Map();
  for (const c of certs) {
    const k = c.holderId || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const sections = [...groups.entries()].map(([holder, list]) => h('div',
    groups.size > 1 || holder ? h('h2.group', holder ? buddyName(store.get('buddies', holder)) : 'My cards') : null,
    h('div.cards', list.map(c => h('a.cert-card', { href: `#/cert/${c.id}` },
      c.frontImage ? bindImage(h('img', { alt: '' }), c.frontImage, 'thumb') : h('div.cert-blank', '🪪'),
      h('div.cert-meta', h('b', c.name || 'Certification'), h('small', [c.agency, fmtDate(c.date), c.cardType === 'ecard' ? 'E-card' : null].filter(Boolean).join(' · '))))))));
  return h('section.page',
    h('div.page-head', h('h1', 'Certifications'), h('div.actions', h('a.btn.primary', { href: '#/cert/new' }, '+ Add card'))),
    certs.length ? sections : h('p.empty', 'No cards yet. Add one: photograph the front and back of a plastic card, or add the screenshot or saved image of an e-card. Card pictures stay on this device so you can show them without signal.'));
}

export function certDetail(id) {
  const c = store.get('certifications', id);
  if (!c) return h('section.page', h('h1', 'Not found'));
  let side = 'front';
  const img = h('img.cert-full', { alt: 'Card photo' });
  const paint = () => {
    const ref = side === 'front' ? c.frontImage : c.backImage;
    if (ref) bindImage(img, ref, 'display'); else { img.removeAttribute('src'); img.alt = `No ${side} photo`; }
    flip.textContent = side === 'front' ? 'Show back' : 'Show front';
  };
  const flip = h('button.btn', { onclick: () => { side = side === 'front' ? 'back' : 'front'; paint(); } });
  paint();
  if (!c.backImage) flip.style.display = 'none';
  return h('section.page',
    h('div.page-head', h('div', h('a.back', { href: '#/certs' }, '‹ Certifications'), h('h1', c.name || 'Certification')),
      h('div.actions', h('a.btn', { href: `#/cert/${id}/edit` }, 'Edit'),
        h('button.btn.ghost.danger', { onclick: () => { if (confirm('Delete this card?')) { store.remove('certifications', id); go('#/certs'); } } }, 'Delete'))),
    h('div.card.center', h('div.cert-view', { onclick: () => img.requestFullscreen?.() }, img), h('div.row-actions', flip)),
    h('div.card', detailRows([
      { k: 'agency', label: 'Agency' }, { k: 'date', label: 'Date', format: fmtDate }, { k: 'number', label: 'Card number' },
      { k: 'cardType', label: 'Card type', format: v => v === 'ecard' ? 'E-card' : v === 'plastic' ? 'Plastic card' : '' },
      { k: 'instructor', label: 'Instructor' }, { k: 'instructorNumber', label: 'Instructor number' },
      { k: 'shop', label: 'Dive center' },
      { k: 'ecardLink', label: 'E-card link', format: v => v ? h('a', { href: v, target: '_blank', rel: 'noopener' }, 'Open e-card') : '' },
      { k: 'holderId', label: 'Diver', format: v => v ? buddyName(store.get('buddies', v)) : '' },
    ], c)));
}

export function certEdit(id) {
  const rec = id ? store.get('certifications', id) : {};
  const sides = { frontImage: rec.frontImage || null, backImage: rec.backImage || null };
  const photoBox = (key, label) => {
    const img = h('img.cert-thumb', { alt: '' });
    const show = () => { if (sides[key]) { bindImage(img, sides[key], 'thumb'); img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; } };
    show();
    const take = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: () => handle(take.files[0], false, take) });
    const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => handle(pick.files[0], true, pick) });
    async function handle(f, whole, input) {
      if (input) input.value = '';
      if (!f) return;
      const cropped = await openCropper(f, { whole });
      if (!cropped) return;
      sides[key] = (await addImage(cropped, { keepOffline: true })).ref;
      show();
    }
    const paste = async () => {
      try {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find(t => t.startsWith('image/'));
          if (type) return handle(await item.getType(type), true);
        }
        toast('No picture on the clipboard. Copy the e-card image first.');
      } catch { toast('Pasting is not allowed here. Save the e-card as an image and use Choose image.'); }
    };
    return h('div.cert-side', h('b', label), img,
      h('div.row-actions',
        h('button.btn.small', { type: 'button', onclick: () => take.click() }, '📷 Take photo'),
        h('button.btn.small.ghost', { type: 'button', onclick: () => pick.click() }, 'Choose image'),
        navigator.clipboard?.read ? h('button.btn.small.ghost', { type: 'button', onclick: paste }, 'Paste') : null,
        h('button.btn.small.ghost', { type: 'button', onclick: () => { sides[key] = null; show(); } }, 'Remove')), take, pick);
  };
  const form = buildForm(certSchema(), rec, {
    onSubmit: v => {
      Object.assign(v, sides);
      const s = store.put('certifications', v);
      toast('Card saved');
      go(`#/cert/${s.id}`);
    },
    onCancel: () => history.back(),
  });
  form.prepend(h('fieldset', h('legend', 'Card pictures'),
    h('p.help', 'Plastic card: take a photo of each side and fit the box to the card. E-card: choose or paste the screenshot or image the agency app shares; one picture is enough.'),
    h('div.cert-sides', photoBox('frontImage', 'Front, or the e-card'), photoBox('backImage', 'Back (optional)'))));
  return h('section.page', h('div.page-head', h('div', h('a.back', { href: id ? `#/cert/${id}` : '#/certs' }, '‹ Back'), h('h1', id ? 'Edit card' : 'Add card'))), form);
}

/** Keep card photos available offline: fetch any that are only in Drive. */
export async function cacheCertImages() {
  for (const c of store.all('certifications')) {
    for (const ref of [c.frontImage, c.backImage]) if (ref) { await imageUrl(ref, 'display'); await imageUrl(ref, 'thumb'); }
  }
}

// ---------- Cropper ----------
/** Show the photo with a crop box placed around the card automatically. Resolves a Blob or null. */
export async function openCropper(file, { whole = false } = {}) {
  let bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  return new Promise(resolve => {
    const canvas = h('canvas.crop-canvas');
    const ctx = canvas.getContext('2d');
    let scale, box, drag = null;
    const layout = () => {
      const maxW = Math.min(window.innerWidth - 32, 900), maxH = window.innerHeight - 180;
      scale = Math.min(maxW / bmp.width, maxH / bmp.height, 1);
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      box = whole ? [0, 0, bmp.width, bmp.height] : detectCard(bmp);
      draw();
    };
    const draw = () => {
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const [x, y, w, hh] = box.map(v => v * scale);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath(); ctx.rect(0, 0, canvas.width, canvas.height); ctx.rect(x, y, w, hh); ctx.fill('evenodd');
      ctx.strokeStyle = '#19a7ce'; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, hh);
      ctx.fillStyle = '#fff';
      for (const [cx, cy] of corners()) { ctx.beginPath(); ctx.arc(cx * scale, cy * scale, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    };
    const corners = () => { const [x, y, w, hh] = box; return [[x, y], [x + w, y], [x, y + hh], [x + w, y + hh]]; };
    const pos = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * bmp.width, (e.clientY - r.top) / r.height * bmp.height]; };
    canvas.addEventListener('pointerdown', e => {
      const [px, py] = pos(e);
      const hit = corners().findIndex(([cx, cy]) => Math.hypot(cx - px, cy - py) < 30 / scale);
      const [x, y, w, hh] = box;
      drag = hit >= 0 ? { corner: hit } : (px > x && px < x + w && py > y && py < y + hh ? { move: [px - x, py - y] } : null);
      if (drag) canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      const [px, py] = pos(e);
      let [x, y, w, hh] = box;
      if (drag.move) { x = px - drag.move[0]; y = py - drag.move[1]; }
      else {
        const x2 = x + w, y2 = y + hh;
        if (drag.corner === 0) { x = px; y = py; w = x2 - px; hh = y2 - py; }
        if (drag.corner === 1) { y = py; w = px - x; hh = y2 - py; }
        if (drag.corner === 2) { x = px; w = x2 - px; hh = py - y; }
        if (drag.corner === 3) { w = px - x; hh = py - y; }
      }
      w = Math.max(40, w); hh = Math.max(40, hh);
      x = Math.max(0, Math.min(bmp.width - w, x)); y = Math.max(0, Math.min(bmp.height - hh, y));
      box = [x, y, Math.min(w, bmp.width - x), Math.min(hh, bmp.height - y)];
      draw();
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    const finish = async ok => {
      modal.remove();
      if (!ok) return resolve(null);
      const [x, y, w, hh] = box.map(Math.round);
      const out = document.createElement('canvas');
      const s = Math.min(1, 2000 / Math.max(w, hh));
      out.width = Math.round(w * s); out.height = Math.round(hh * s);
      out.getContext('2d').drawImage(bmp, x, y, w, hh, 0, 0, out.width, out.height);
      out.toBlob(resolve, 'image/jpeg', 0.9);
    };
    const rotate = async () => {
      const c = document.createElement('canvas');
      c.width = bmp.height; c.height = bmp.width;
      const cx = c.getContext('2d');
      cx.translate(c.width, 0); cx.rotate(Math.PI / 2); cx.drawImage(bmp, 0, 0);
      bmp = await createImageBitmap(c);
      layout();
    };
    const modal = h('div.modal.cropper',
      h('div.crop-body', h('p.help', whole ? 'Using the whole picture. Drag the corners to trim it, or keep it as is.' : 'Drag the corners to fit the card.'), canvas,
        h('div.row-actions',
          h('button.btn.ghost', { onclick: () => finish(false) }, 'Cancel'),
          h('button.btn', { onclick: rotate }, 'Rotate'),
          h('button.btn', { onclick: () => { box = [0, 0, bmp.width, bmp.height]; draw(); } }, 'Whole picture'),
          h('button.btn.primary', { onclick: () => finish(true) }, 'Use photo'))));
    document.body.append(modal);
    layout();
  });
}

/** Rough card finder: strongest edge rows/columns in each outer band. Returns [x, y, w, h] in image pixels. */
export function detectCard(bmp) {
  const S = 240;
  const k = S / Math.max(bmp.width, bmp.height);
  const w = Math.max(2, Math.round(bmp.width * k)), hh = Math.max(2, Math.round(bmp.height * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, w, hh);
  const px = cx.getImageData(0, 0, w, hh).data;
  const g = new Float32Array(w * hh);
  for (let i = 0; i < w * hh; i++) g[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
  const col = new Float32Array(w), row = new Float32Array(hh);
  for (let y = 1; y < hh - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    col[x] += Math.abs(g[i + 1] - g[i - 1]);
    row[y] += Math.abs(g[i + w] - g[i - w]);
  }
  const peak = (arr, from, to) => { let best = from, bv = -1; for (let i = from; i < to; i++) if (arr[i] > bv) { bv = arr[i]; best = i; } return best; };
  const inset = 0.04;
  let x1 = peak(col, Math.round(w * inset), Math.round(w * 0.4)), x2 = peak(col, Math.round(w * 0.6), Math.round(w * (1 - inset)));
  let y1 = peak(row, Math.round(hh * inset), Math.round(hh * 0.4)), y2 = peak(row, Math.round(hh * 0.6), Math.round(hh * (1 - inset)));
  if (x2 - x1 < w * 0.3 || y2 - y1 < hh * 0.3) { x1 = w * 0.05; x2 = w * 0.95; y1 = hh * 0.05; y2 = hh * 0.95; }
  return [x1 / k, y1 / k, (x2 - x1) / k, (y2 - y1) / k];
}
