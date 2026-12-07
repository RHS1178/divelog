// Map backgrounds: sea-floor relief, street, satellite, plus depth labels and NOAA chart overlays.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const NOAA = 'https://gis.charttools.noaa.gov/arcgis/rest/services/MCS/NOAAChartDisplay/MapServer/exts/MaritimeChartService/MapServer/export';
const KEY = 'divelog.mapLayers';

/** Esri tile layer that, where a zoom level has no data ("Map data not yet available"), enlarges the nearest lower zoom instead. */
function esriFallbackLayer(L, service, opts) {
  const url = (z, x, y) => `${ESRI}/${service}/MapServer/tile/${z}/${y}/${x}`;
  let emptySize = null;
  const learn = fetch(url(15, 10012, 13881)).then(r => r.blob()).then(b => { emptySize = b.size; }).catch(() => {});
  const cache = new Map();
  const get = (z, x, y) => {
    const k = `${z}/${x}/${y}`;
    if (!cache.has(k)) cache.set(k, fetch(url(z, x, y)).then(r => r.ok ? r.blob() : null).catch(() => null));
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    return cache.get(k);
  };
  const Layer = L.GridLayer.extend({
    createTile(c, done) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      (async () => {
        await learn;
        for (let up = 0; up <= Math.max(0, c.z - (opts.minFallback ?? 8)); up++) {
          const f = 2 ** up, z = c.z - up, x = Math.floor(c.x / f), y = Math.floor(c.y / f);
          const blob = await get(z, x, y);
          if (!blob || (emptySize && blob.size === emptySize && up < c.z - (opts.minFallback ?? 8))) continue;
          const bmp = await createImageBitmap(blob);
          const s = 256 / f;
          canvas.getContext('2d').drawImage(bmp, (c.x % f) * s, (c.y % f) * s, s, s, 0, 0, 256, 256);
          break;
        }
        done(null, canvas);
      })().catch(e => done(e, canvas));
      return canvas;
    },
  });
  return new Layer({ maxZoom: 19, attribution: opts.attribution, opacity: opts.opacity ?? 1 });
}

/** NOAA Chart Display Service (traditional paper-chart symbols). US waters only; blank elsewhere. */
function noaaLayer(L) {
  const Layer = L.TileLayer.extend({
    getTileUrl(c) {
      const size = 40075016.68557849 / 2 ** c.z, o = 20037508.342789244;
      const x0 = -o + c.x * size, y1 = o - c.y * size;
      return `${NOAA}?bbox=${x0},${y1 - size},${x0 + size},${y1}&bboxSR=3857&imageSR=3857&size=256,256&format=png&transparent=true&f=image`;
    },
  });
  return new Layer('', { minZoom: 7, maxZoom: 19, attribution: 'NOAA Office of Coast Survey, not for navigation' });
}

/** Add the background picker to a Leaflet map; remembers the last choice on this device. */
export function addMapLayers(L, map) {
  const esriAttr = 'Esri, Garmin, GEBCO, NOAA NGDC, and other contributors';
  const bases = {
    'Ocean relief': esriFallbackLayer(L, 'Ocean/World_Ocean_Base', { attribution: esriAttr }),
    'Satellite': L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' }),
    'Street map': L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }),
  };
  const overlays = {
    'Depth labels': L.tileLayer(`${ESRI}/Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, attribution: esriAttr }),
    'NOAA chart (US waters)': noaaLayer(L),
  };
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
  (bases[saved.base] || bases['Ocean relief']).addTo(map);
  for (const name of saved.overlays || ['Depth labels']) overlays[name]?.addTo(map);
  L.control.layers(bases, overlays, { collapsed: true, position: 'topright' }).addTo(map);
  const save = () => {
    const base = Object.keys(bases).find(k => map.hasLayer(bases[k]));
    const on = Object.keys(overlays).filter(k => map.hasLayer(overlays[k]));
    try { localStorage.setItem(KEY, JSON.stringify({ base, overlays: on })); } catch {}
  };
  map.on('baselayerchange overlayadd overlayremove', save);
  L.control.scale({ imperial: true, metric: true }).addTo(map);
}
