// Field definitions for every record type.
import { store, buddyName } from './store.js';

const labelOpts = name => () => Object.entries(store.settings.labels[name] || {}).map(([k, v]) => [Number(k), v]);
const byName = (c, nameFn = r => r.name) => () => store.all(c).map(r => [r.id, nameFn(r) || 'Unnamed'])
  .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
const distinct = (c, k) => () => [...new Set(store.all(c).map(r => r[k]).filter(Boolean))].sort();

export const diveSchema = () => [
  { title: 'Dive', fields: [
    { k: 'number', label: 'Dive number', type: 'number', step: 1 },
    { k: 'date', label: 'Date', type: 'date' },
    { k: 'time', label: 'Entry time', type: 'time' },
    { k: 'siteId', label: 'Site', type: 'select', options: byName('sites') },
    { k: 'tripId', label: 'Trip', type: 'select', options: byName('trips') },
    { k: 'shopId', label: 'Dive shop', type: 'select', options: byName('shops') },
    { k: 'diveTypes', label: 'Dive type', type: 'multi', wide: true, options: () => store.settings.diveTypes.map(t => [t, t]) },
    { k: 'rating', label: 'Rating', type: 'rating' },
  ] },
  { title: 'Depth and time', fields: [
    { k: 'maxDepthM', label: 'Max depth', type: 'unit', kind: 'depth' },
    { k: 'avgDepthM', label: 'Average depth', type: 'unit', kind: 'depth' },
    { k: 'durationMin', label: 'Bottom time (min)', type: 'number' },
    { k: 'surfaceInterval', label: 'Surface interval (h:mm)', type: 'text' },
    { k: 'repetitive', label: 'Repetitive dive', type: 'bool' },
    { k: 'deco', label: 'Decompression dive', type: 'bool' },
    { k: 'decoStops', label: 'Deco stops', type: 'text' },
    { k: 'pgStart', label: 'Pressure group start', type: 'text' },
    { k: 'pgEnd', label: 'Pressure group end', type: 'text' },
  ] },
  { title: 'Conditions', fields: [
    { k: 'water', label: 'Water', type: 'select', numeric: true, options: labelOpts('water') },
    { k: 'entry', label: 'Entry', type: 'select', numeric: true, options: labelOpts('entry') },
    { k: 'waterTempC', label: 'Water temp', type: 'unit', kind: 'temp' },
    { k: 'airTempC', label: 'Air temp', type: 'unit', kind: 'temp' },
    { k: 'visibility', label: 'Visibility', type: 'select', numeric: true, options: labelOpts('visibility') },
    { k: 'visHor', label: 'Visibility distance', type: 'text' },
    { k: 'weather', label: 'Weather', type: 'text', datalist: distinct('dives', 'weather') },
    { k: 'surface', label: 'Surface', type: 'text', datalist: distinct('dives', 'surface') },
    { k: 'current', label: 'Current', type: 'text', datalist: distinct('dives', 'current') },
    { k: 'altitude', label: 'Altitude', type: 'text' },
  ] },
  { title: 'Gas and gear', fields: [
    { k: 'tank.type', label: 'Tank', type: 'select', numeric: true, options: labelOpts('tankType') },
    { k: 'tank', label: 'Tank size', type: 'tank' },
    { k: 'tank.startBar', label: 'Start pressure', type: 'unit', kind: 'pressure', digits: 0 },
    { k: 'tank.endBar', label: 'End pressure', type: 'unit', kind: 'pressure', digits: 0 },
    { k: 'tank.o2', label: 'Oxygen %', type: 'number' },
    { k: 'tank.he', label: 'Helium %', type: 'number' },
    { k: 'gas', label: 'Gas notes', type: 'text' },
    { k: 'cns', label: 'CNS / OTU', type: 'text' },
    { k: 'weightKg', label: 'Weight', type: 'unit', kind: 'weight' },
    { k: 'exposure', label: 'Exposure suit', type: 'exposure' },
    { k: 'computer', label: 'Computer', type: 'text', datalist: distinct('dives', 'computer') },
    { k: 'equipmentIds', label: 'Equipment used', type: 'multi', wide: true, options: byName('equipment') },
  ] },
  { title: 'People', fields: [
    { k: 'buddyIds', label: 'Buddies', type: 'multi', wide: true, options: byName('buddies', buddyName) },
    { k: 'divemaster', label: 'Divemaster', type: 'text' },
    { k: 'boat', label: 'Boat', type: 'text', datalist: distinct('dives', 'boat') },
  ] },
  { title: 'Marine life', fields: [
    { k: 'speciesIds', label: 'Seen on this dive', type: 'multi', wide: true, options: byName('species', s => s.commonName),
      addNew: { placeholder: 'Add a species not in your library', create: name => store.put('species', { commonName: name }).id },
      help: 'Picks come from your Marine life library. New names are added to it; fill them in later with "Look up on the web".' },
  ] },
  { title: 'Notes', fields: [
    { k: 'comments', label: 'Notes', type: 'textarea', rows: 5, wide: true },
  ] },
  { title: 'Custom fields', fields: store.settings.customFieldLabels.map((l, i) => ({ k: `custom.${i}`, label: l, type: 'text' })) },
];

export const siteSchema = () => [{ title: 'Site', fields: [
  { k: 'name', label: 'Name', type: 'text' },
  { k: 'locality', label: 'Place (town or island)', type: 'text', datalist: distinct('sites', 'locality') },
  { k: 'region', label: 'State or region', type: 'text', datalist: distinct('sites', 'region') },
  { k: 'country', label: 'Country', type: 'text', datalist: distinct('sites', 'country'), help: 'Filled in from the GPS coordinates when left blank' },
  { k: 'lat', label: 'Latitude (decimal)', type: 'number', help: 'North is positive' },
  { k: 'lon', label: 'Longitude (decimal)', type: 'number', help: 'West is negative' },
  { k: 'maxDepthM', label: 'Max depth', type: 'unit', kind: 'depth' },
  { k: 'water', label: 'Water', type: 'select', numeric: true, options: labelOpts('water') },
  { k: 'waterName', label: 'Body of water', type: 'text' },
  { k: 'difficulty', label: 'Difficulty', type: 'text' },
  { k: 'rating', label: 'Rating', type: 'rating' },
  { k: 'mapImage', label: 'Map or photo', type: 'image' },
  { k: 'comments', label: 'Notes', type: 'textarea', wide: true },
] }];

export const SIMPLE = {
  buddies: {
    title: 'Buddies', single: 'Buddy', name: buddyName,
    sub: b => [b.email, b.mobile || b.phone].filter(Boolean).join(' · '),
    schema: () => [{ title: 'Buddy', fields: [
      { k: 'firstName', label: 'First name', type: 'text' },
      { k: 'lastName', label: 'Last name', type: 'text' },
      { k: 'email', label: 'Email', type: 'text', inputType: 'email' },
      { k: 'mobile', label: 'Mobile', type: 'text', inputType: 'tel' },
      { k: 'phone', label: 'Phone', type: 'text', inputType: 'tel' },
      { k: 'photo', label: 'Photo', type: 'image' },
      { k: 'comments', label: 'Notes', type: 'textarea', wide: true },
    ] }],
    diveFilter: (d, id) => (d.buddyIds || []).includes(id),
  },
  equipment: {
    title: 'Equipment', single: 'Equipment item', name: e => e.name,
    sub: e => [e.manufacturer, e.inactive ? 'Retired' : null].filter(Boolean).join(' · '),
    schema: () => [{ title: 'Equipment', fields: [
      { k: 'name', label: 'Item', type: 'text' },
      { k: 'manufacturer', label: 'Manufacturer', type: 'text' },
      { k: 'serial', label: 'Serial number', type: 'text' },
      { k: 'purchased', label: 'Purchased', type: 'date' },
      { k: 'serviceDue', label: 'Next service', type: 'date' },
      { k: 'shop', label: 'Bought from', type: 'text' },
      { k: 'inactive', label: 'Retired', type: 'bool' },
      { k: 'photo', label: 'Photo', type: 'image' },
      { k: 'comments', label: 'Notes', type: 'textarea', wide: true },
    ] }],
    diveFilter: (d, id) => (d.equipmentIds || []).includes(id),
  },
  trips: {
    title: 'Trips', single: 'Trip', name: t => t.name,
    sub: t => [t.start, t.end].filter(Boolean).join(' to '),
    sort: (a, b) => (b.start || '').localeCompare(a.start || ''),
    schema: () => [{ title: 'Trip', fields: [
      { k: 'name', label: 'Name', type: 'text' },
      { k: 'start', label: 'Start', type: 'date' },
      { k: 'end', label: 'End', type: 'date' },
      { k: 'country', label: 'Country', type: 'text' },
      { k: 'shopId', label: 'Dive shop', type: 'select', options: byName('shops') },
      { k: 'buddyIds', label: 'Buddies', type: 'multi', wide: true, options: byName('buddies', buddyName) },
      { k: 'rating', label: 'Rating', type: 'rating' },
      { k: 'photo', label: 'Photo', type: 'image' },
      { k: 'comments', label: 'Notes', type: 'textarea', wide: true },
    ] }],
    diveFilter: (d, id) => d.tripId === id,
  },
  shops: {
    title: 'Dive shops', single: 'Dive shop', name: s => s.name,
    sub: s => [s.type, s.city, s.country].filter(Boolean).join(' · '),
    schema: () => [{ title: 'Dive shop', fields: [
      { k: 'name', label: 'Name', type: 'text' },
      { k: 'type', label: 'Type', type: 'text' },
      { k: 'street', label: 'Street', type: 'text' },
      { k: 'city', label: 'City', type: 'text' },
      { k: 'state', label: 'State', type: 'text' },
      { k: 'zip', label: 'ZIP', type: 'text' },
      { k: 'country', label: 'Country', type: 'text' },
      { k: 'phone', label: 'Phone', type: 'text', inputType: 'tel' },
      { k: 'email', label: 'Email', type: 'text', inputType: 'email' },
      { k: 'url', label: 'Website', type: 'text', inputType: 'url' },
      { k: 'rating', label: 'Rating', type: 'rating' },
      { k: 'comments', label: 'Notes', type: 'textarea', wide: true },
    ] }],
    diveFilter: (d, id) => d.shopId === id,
  },
  species: {
    title: 'Marine life', single: 'Species', name: s => s.commonName,
    sub: s => s.scientificName || '',
    schema: () => [{ title: 'Species', fields: [
      { k: 'commonName', label: 'Common name', type: 'text' },
      { k: 'scientificName', label: 'Scientific name', type: 'text' },
      { k: 'category', label: 'Category', type: 'text' },
      { k: 'family', label: 'Family', type: 'text' },
      { k: 'genus', label: 'Genus', type: 'text' },
      { k: 'order', label: 'Order', type: 'text' },
      { k: 'class', label: 'Class', type: 'text' },
      { k: 'phylum', label: 'Phylum', type: 'text' },
      { k: 'url', label: 'Reference link', type: 'text', inputType: 'url' },
      { k: 'photo', label: 'Photo', type: 'image' },
      { k: 'comments', label: 'Notes', type: 'textarea', wide: true },
    ] }],
    diveFilter: (d, id) => (d.speciesIds || []).includes(id),
  },
};

export const certSchema = () => [{ title: 'Certification', fields: [
  { k: 'name', label: 'Certification', type: 'text', help: 'For example, Advanced Open Water' },
  { k: 'agency', label: 'Agency', type: 'text', datalist: () => ['PADI', 'SSI', 'NAUI', 'SDI/TDI', 'RAID', 'GUE', ...new Set(store.all('certifications').map(c => c.agency).filter(Boolean))] },
  { k: 'date', label: 'Date', type: 'date' },
  { k: 'number', label: 'Card number', type: 'text' },
  { k: 'instructor', label: 'Instructor', type: 'text' },
  { k: 'instructorNumber', label: 'Instructor number', type: 'text' },
  { k: 'holderId', label: 'Diver', type: 'select', options: byName('buddies', buddyName), help: 'Leave blank for your own cards' },
] }];
