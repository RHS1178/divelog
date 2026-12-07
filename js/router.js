// Hash router.
const routes = [];
export function route(pattern, render) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ re, keys, render });
}
export function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new Event('hashchange'));
  else location.hash = hash;
}
export function match(hash) {
  const path = (hash || '#/dives').replace(/^#/, '') || '/dives';
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) return { render: r.render, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])), path };
  }
  return null;
}
