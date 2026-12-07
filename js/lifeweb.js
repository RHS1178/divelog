// Web look-up for marine life: iNaturalist for names, taxonomy, summary and photos; Encyclopedia of Life for the reference page.
const INAT = 'https://api.inaturalist.org/v1';
const EOL = 'https://eol.org/api/search/1.0.json';

export const CATEGORIES = ['Fish', 'Sharks and rays', 'Turtles and reptiles', 'Marine mammals', 'Corals and anemones',
  'Jellyfish and hydroids', 'Sponges', 'Crustaceans', 'Octopus, squid and mollusks', 'Nudibranchs and sea slugs',
  'Sea stars, urchins and cucumbers', 'Worms', 'Tunicates', 'Plants and algae', 'Other'];

let last = 0;
async function getJson(url) { // iNaturalist asks for no more than about one request a second
  const wait = last + 1000 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  last = Date.now();
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Look-up failed (${r.status})`);
  return r.json();
}

const plain = html => { const d = document.createElement('div'); d.innerHTML = html || ''; return d.textContent.trim(); };

/** Candidates for a name typed by the diver (common or scientific). */
export async function searchTaxa(q) {
  const j = await getJson(`${INAT}/taxa?q=${encodeURIComponent(q)}&per_page=10&is_active=true`);
  return (j.results || []).map(t => ({
    id: t.id, scientificName: t.name, commonName: t.preferred_common_name || '', rank: t.rank,
    group: t.iconic_taxon_name, photo: t.default_photo?.square_url || t.default_photo?.medium_url || null,
  }));
}

function categoryFor(rank) {
  const { phylum = '', class: cls = '', order = '', subclass = '' } = rank;
  if (cls === 'Elasmobranchii' || cls === 'Chondrichthyes' || subclass === 'Elasmobranchii') return 'Sharks and rays';
  if (['Actinopterygii', 'Sarcopterygii', 'Myxini', 'Petromyzonti'].includes(cls)) return 'Fish';
  if (cls === 'Reptilia' || cls === 'Testudines') return 'Turtles and reptiles';
  if (cls === 'Mammalia') return 'Marine mammals';
  if (cls === 'Anthozoa' || cls === 'Hexacorallia' || cls === 'Octocorallia') return 'Corals and anemones';
  if (phylum === 'Cnidaria' || phylum === 'Ctenophora') return 'Jellyfish and hydroids';
  if (phylum === 'Porifera') return 'Sponges';
  if (phylum === 'Arthropoda') return 'Crustaceans';
  if (order === 'Nudibranchia' || /Pleurobranch|Aplysiida|Sacoglossa|Cephalaspidea/.test(order)) return 'Nudibranchs and sea slugs';
  if (phylum === 'Mollusca') return 'Octopus, squid and mollusks';
  if (phylum === 'Echinodermata') return 'Sea stars, urchins and cucumbers';
  if (['Annelida', 'Platyhelminthes', 'Nemertea'].includes(phylum)) return 'Worms';
  if (phylum === 'Chordata' && cls === 'Ascidiacea') return 'Tunicates';
  if (['Chlorophyta', 'Rhodophyta', 'Tracheophyta', 'Ochrophyta'].includes(phylum)) return 'Plants and algae';
  return 'Other';
}

/** Full information for one taxon: names, taxonomy, summary, reference link and example photos. */
export async function taxonDetails(id) {
  const t = (await getJson(`${INAT}/taxa/${id}`)).results?.[0];
  if (!t) throw new Error('Not found');
  const rank = {};
  for (const a of [...(t.ancestors || []), t]) rank[a.rank] = a.name;
  let eolId = null;
  try {
    const e = await (await fetch(`${EOL}?q=${encodeURIComponent(t.name)}&exact=true`)).json();
    eolId = e.results?.[0]?.id || null;
  } catch { /* EOL is optional */ }
  const photos = (t.taxon_photos || []).slice(0, 8).map(tp => ({
    url: (tp.photo.medium_url || tp.photo.url || '').replace(/\/(square|small|medium)\./, '/large.'),
    thumb: tp.photo.square_url || tp.photo.url,
    credit: tp.photo.attribution, license: tp.photo.license_code,
    page: `https://www.inaturalist.org/photos/${tp.photo.id}`,
  })).filter(p => p.url);
  return {
    commonName: t.preferred_common_name || null,
    scientificName: t.name,
    category: categoryFor(rank),
    phylum: rank.phylum || null, class: rank.class || null, order: rank.order || null,
    family: rank.family || null, genus: rank.genus || null,
    description: plain(t.wikipedia_summary) || null,
    descriptionSource: t.wikipedia_url ? 'Wikipedia, via iNaturalist' : null,
    conservation: t.conservation_status?.status_name || t.conservation_status?.status || null,
    url: eolId ? `https://eol.org/pages/${eolId}` : (t.wikipedia_url || `https://www.inaturalist.org/taxa/${t.id}`),
    inatId: t.id, eolId, photos,
  };
}

export const FILL_FIELDS = [['commonName', 'Common name'], ['scientificName', 'Scientific name'], ['category', 'Category'],
  ['phylum', 'Phylum'], ['class', 'Class'], ['order', 'Order'], ['family', 'Family'], ['genus', 'Genus'],
  ['conservation', 'Conservation status'], ['description', 'Description'], ['url', 'Reference link']];

/** Copy looked-up values into a species record: only empty fields unless replace is set. */
export function fillFrom(rec, info, { replace = false } = {}) {
  const out = { ...rec };
  for (const [k] of FILL_FIELDS) if (info[k] && (replace || !out[k])) out[k] = info[k];
  if (info.description && (replace || !rec.description)) out.descriptionSource = info.descriptionSource;
  out.inatId = info.inatId; if (info.eolId) out.eolId = info.eolId;
  return out;
}

/** Best automatic match for a saved species, or null when it is not clear-cut. */
export async function autoMatch(rec) {
  const names = [rec.scientificName, rec.commonName].filter(Boolean);
  for (const q of names) {
    const list = await searchTaxa(q);
    const low = q.toLowerCase().trim();
    const hit = list.find(t => t.scientificName.toLowerCase() === low || t.commonName.toLowerCase() === low);
    if (hit) return hit;
  }
  return null;
}
