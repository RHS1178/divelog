// App start-up, shell, routes and background sync.
import { h, setUnits, debounce, toast } from './util.js';
import { store } from './store.js';
import * as drive from './drive.js';
import { route, match } from './router.js';
import * as V from './views.js';
import { certList, certDetail, certEdit, cacheCertImages } from './certs.js';
import { settingsView, importView } from './settings.js';
import { printView } from './print.js';
import { geoView } from './geo.js';
import { lifeList, lifeDetail, lifeEdit } from './species.js';

route('/dives', V.diveList);
route('/dive/new', () => V.diveEdit(null));
route('/dive/:id', p => V.diveDetail(p.id));
route('/dive/:id/edit', p => V.diveEdit(p.id));
route('/sites', V.siteList);
route('/sites/geo', geoView);
route('/site/new', () => V.siteEdit(null));
route('/site/:id', p => V.siteDetail(p.id));
route('/site/:id/edit', p => V.siteEdit(p.id));
route('/map', V.mapView);
route('/life', lifeList);
route('/life/new', () => lifeEdit(null));
route('/life/:id', p => lifeDetail(p.id));
route('/life/:id/edit', p => lifeEdit(p.id));
route('/c/species', () => { location.replace('#/life'); return V.page(''); });
route('/c/species/:id', p => { location.replace(`#/life/${p.id}`); return V.page(''); });
route('/c/:c', p => V.simpleList(p.c));
route('/c/:c/new', p => V.simpleEdit(p.c, null));
route('/c/:c/:id', p => V.simpleDetail(p.c, p.id));
route('/c/:c/:id/edit', p => V.simpleEdit(p.c, p.id));
route('/certs', certList);
route('/cert/new', () => certEdit(null));
route('/cert/:id', p => certDetail(p.id));
route('/cert/:id/edit', p => certEdit(p.id));
route('/stats', V.statsView);
route('/more', V.moreView);
route('/settings', settingsView);
route('/import', importView);
route('/print', printView);

const TABS = [['#/dives', 'Dives', '🤿'], ['#/sites', 'Sites', '📍'], ['#/life', 'Marine life', '🐠'], ['#/certs', 'Cards', '🪪'], ['#/stats', 'Stats', '📊'], ['#/more', 'More', '☰']];
const main = h('main');
const syncBtn = h('button.sync', { onclick: () => onSyncClick(), title: 'Sync with Google Drive' });
const nav = h('nav.tabs', TABS.map(([href, label, icon]) => h('a', { href, 'data-tab': href }, h('span.ic', icon), h('span', label))));

function onSyncClick() {
  if (!drive.clientId()) { location.hash = '#/settings'; return; }
  if (!drive.token()) { try { drive.signIn(); } catch (e) { alert(e.message); } return; }
  drive.sync();
}

function paintSync(st = drive.getSyncState()) {
  let text, cls;
  if (st.busy) { text = st.message || 'Syncing…'; cls = 'busy'; }
  else if (!navigator.onLine) { text = 'Offline'; cls = 'off'; }
  else if (!drive.clientId()) { text = 'Set up sync'; cls = 'warn'; }
  else if (!drive.token()) { text = 'Sign in'; cls = 'warn'; }
  else if (st.error) { text = 'Sync failed'; cls = 'warn'; }
  else if (store.meta.dirty || (store.meta.pendingImages || []).length) { text = 'Not synced'; cls = 'pending'; }
  else { text = 'Synced'; cls = 'ok'; }
  syncBtn.textContent = text;
  syncBtn.className = 'sync ' + cls;
}

let lastPath = null;
function render() {
  const m = match(location.hash);
  const scroll = m && m.path === lastPath ? window.scrollY : 0;
  main.replaceChildren(m ? m.render(m.params) : V.page('Not found'));
  if (m && m.path !== lastPath) window.scrollTo(0, 0); else window.scrollTo(0, scroll);
  lastPath = m?.path;
  const tab = '#/' + ((m?.path || '/dives').split('/')[1] || 'dives');
  const alias = { '#/dive': '#/dives', '#/site': '#/sites', '#/map': '#/sites', '#/cert': '#/certs', '#/c': '#/more', '#/settings': '#/more', '#/import': '#/more', '#/print': '#/more' };
  const active = alias[tab] || tab;
  nav.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.dataset.tab === active));
}

async function start() {
  const cameBack = drive.handleRedirect();
  await store.load();
  setUnits(store.settings.units);
  document.body.append(
    h('header.top', h('a.brand', { href: '#/dives' }, h('span.logo', '◐'), 'Dive Log'), syncBtn),
    main, nav);
  window.addEventListener('hashchange', render);
  render();

  const authErr = sessionStorage.getItem('divelog.authError');
  if (authErr) { sessionStorage.removeItem('divelog.authError'); if (authErr !== 'interaction_required' && authErr !== 'login_required') toast(`Google sign-in: ${authErr}`); }

  // Re-render on data changes (but not while someone is typing in a form).
  const rerender = debounce(() => {
    const busyForm = document.activeElement && main.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    const staticPage = /^#\/(import|settings|print|sites\/geo)/.test(location.hash);
    if (!busyForm && !staticPage && !document.querySelector('main form.form')) render();
    paintSync();
  }, 250);
  store.subscribe(rerender);
  drive.onSyncState(paintSync);
  paintSync();

  // Background sync: after changes, when coming online, and every 5 minutes.
  const autoSync = debounce(() => { if (drive.token() && (store.meta.dirty || (store.meta.pendingImages || []).length)) drive.sync(); }, 4000);
  store.subscribe(autoSync);
  window.addEventListener('online', () => { paintSync(); drive.sync(); });
  window.addEventListener('offline', () => paintSync());
  setInterval(() => { if (document.visibilityState === 'visible' && drive.token()) drive.sync(); }, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && drive.token()) drive.sync(); });

  if (!drive.token() && drive.maybeSilentRenew()) return;
  if (drive.token()) drive.sync().then(ok => { if (ok) cacheCertImages(); });
  else if (cameBack) paintSync();

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

start();
