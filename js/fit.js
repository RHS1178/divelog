// Garmin FIT file reader for dive activities (Descent and other dive computers that export FIT).
// Extracts start time, depth/temperature samples, gas mix and GPS entry position.

const FIT_EPOCH = Date.UTC(1989, 11, 31, 0, 0, 0); // seconds offset base

const BASE = { // base type id -> [size, reader]
  0x00: [1, (v, o) => v.getUint8(o)], 0x01: [1, (v, o) => v.getInt8(o)], 0x02: [1, (v, o) => v.getUint8(o)],
  0x83: [2, (v, o, le) => v.getInt16(o, le)], 0x84: [2, (v, o, le) => v.getUint16(o, le)],
  0x85: [4, (v, o, le) => v.getInt32(o, le)], 0x86: [4, (v, o, le) => v.getUint32(o, le)],
  0x88: [4, (v, o, le) => v.getFloat32(o, le)], 0x89: [8, (v, o, le) => v.getFloat64(o, le)],
  0x0a: [1, (v, o) => v.getUint8(o)], 0x8b: [2, (v, o, le) => v.getUint16(o, le)],
  0x8c: [4, (v, o, le) => v.getUint32(o, le)], 0x0d: [1, (v, o) => v.getUint8(o)],
};
const INVALID = { 0x00: 0xff, 0x01: 0x7f, 0x02: 0xff, 0x83: 0x7fff, 0x84: 0xffff, 0x85: 0x7fffffff, 0x86: 0xffffffff, 0x8b: 0, 0x8c: 0, 0x0a: 0, 0x0d: 0xff };

/** Decode a FIT file into a list of { num, fields } messages. */
export function decodeFit(buffer) {
  const v = new DataView(buffer);
  const headerSize = v.getUint8(0);
  const sig = String.fromCharCode(v.getUint8(8), v.getUint8(9), v.getUint8(10), v.getUint8(11));
  if (sig !== '.FIT') throw new Error('Not a FIT file');
  const dataSize = v.getUint32(4, true);
  const end = Math.min(headerSize + dataSize, v.byteLength);
  const defs = {};
  const msgs = [];
  let off = headerSize;
  let lastTs = 0;
  while (off < end) {
    const hdr = v.getUint8(off++);
    if (hdr & 0x80) { // compressed timestamp header
      const local = (hdr >> 5) & 0x3;
      const tOff = hdr & 0x1f;
      const def = defs[local];
      if (!def) throw new Error('Bad FIT data');
      const m = readData(v, off, def);
      off += def.size;
      let ts = (lastTs & ~0x1f) + tOff;
      if (tOff < (lastTs & 0x1f)) ts += 0x20;
      m.fields[253] = ts;
      lastTs = ts;
      msgs.push(m);
      continue;
    }
    const local = hdr & 0x0f;
    if (hdr & 0x40) { // definition
      const le = v.getUint8(off + 1) === 0;
      const num = v.getUint16(off + 2, le);
      const n = v.getUint8(off + 4);
      off += 5;
      const fields = [];
      let size = 0;
      for (let i = 0; i < n; i++) {
        const f = { num: v.getUint8(off), size: v.getUint8(off + 1), type: v.getUint8(off + 2) };
        fields.push(f); size += f.size; off += 3;
      }
      if (hdr & 0x20) {
        const nd = v.getUint8(off++);
        for (let i = 0; i < nd; i++) { size += v.getUint8(off + 1); fields.push({ num: -1, size: v.getUint8(off + 1), type: 0x0d }); off += 3; }
      }
      defs[local] = { num, le, fields, size };
    } else {
      const def = defs[local];
      if (!def) throw new Error('Bad FIT data');
      const m = readData(v, off, def);
      off += def.size;
      if (m.fields[253] != null) lastTs = m.fields[253];
      msgs.push(m);
    }
  }
  return msgs;
}

function readData(v, off, def) {
  const fields = {};
  for (const f of def.fields) {
    const b = BASE[f.type];
    if (f.num >= 0 && b && f.size === b[0]) {
      const val = b[1](v, off, def.le);
      if (INVALID[f.type] === undefined || val !== INVALID[f.type]) fields[f.num] = val;
    }
    off += f.size;
  }
  return { num: def.num, fields };
}

const fitDate = s => new Date(FIT_EPOCH + s * 1000);
const semi = s => s * (180 / 2 ** 31);

/** Turn a FIT dive into a dive record (metric units) plus the GPS entry point. */
export function fitToDive(buffer) {
  const msgs = decodeFit(buffer);
  const records = msgs.filter(m => m.num === 20 && m.fields[253] != null);
  const session = msgs.find(m => m.num === 18)?.fields || {};
  const activity = msgs.find(m => m.num === 34)?.fields || {};
  const summary = msgs.filter(m => m.num === 268).map(m => m.fields).pop() || {};
  const gas = msgs.find(m => m.num === 259)?.fields || {};

  const startTs = session[2] ?? records[0]?.fields[253] ?? msgs.find(m => m.fields[253] != null)?.fields[253];
  if (startTs == null) throw new Error('No dive start time in this file');
  // Local time offset: activity.local_timestamp - activity.timestamp, else the browser's zone.
  let offsetSec = activity[5] != null && activity[253] != null ? activity[5] - activity[253] : -fitDate(startTs).getTimezoneOffset() * 60;
  const local = new Date(fitDate(startTs).getTime() + offsetSec * 1000);
  const date = local.toISOString().slice(0, 10);
  const time = local.toISOString().slice(11, 16);

  const samples = records.map(r => ({ t: r.fields[253] - startTs, d: r.fields[92] != null ? r.fields[92] / 1000 : null, temp: r.fields[13] }))
    .filter(s => s.t >= 0 && s.d != null);
  let profile = null, maxDepth = null, avgDepth = null, minTemp = null, durationMin = null;
  if (samples.length > 1) {
    const diffs = samples.slice(1).map((s, i) => s.t - samples[i].t).filter(x => x > 0).sort((a, b) => a - b);
    const interval = Math.max(1, Math.round(diffs[Math.floor(diffs.length / 2)] || 1));
    const last = samples[samples.length - 1].t;
    const depthsCm = [];
    let j = 0;
    for (let t = 0; t <= last; t += interval) {
      while (j < samples.length - 2 && samples[j + 1].t < t) j++;
      const a = samples[j], b = samples[j + 1] || a;
      const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
      depthsCm.push(Math.round((a.d + (b.d - a.d) * f) * 100));
    }
    profile = { intervalSec: interval, depthsCm };
    maxDepth = Math.max(...samples.map(s => s.d));
    const under = samples.filter(s => s.d > 0.5);
    avgDepth = under.length ? under.reduce((s, x) => s + x.d, 0) / under.length : null;
    const temps = samples.map(s => s.temp).filter(x => x != null);
    minTemp = temps.length ? Math.min(...temps) : null;
    durationMin = last / 60;
  }
  if (summary[3] != null) maxDepth = summary[3] / 1000;
  if (summary[2] != null) avgDepth = summary[2] / 1000;
  if (summary[11] != null) durationMin = summary[11] / 60000;
  else if (!durationMin && session[7] != null) durationMin = session[7] / 60000;

  const lat = session[3] != null ? semi(session[3]) : null;
  const lon = session[4] != null ? semi(session[4]) : null;
  return {
    dive: {
      date, time, utcOffsetMin: offsetSec / 60,
      durationMin: durationMin != null ? Math.round(durationMin * 10) / 10 : null,
      maxDepthM: maxDepth != null ? Math.round(maxDepth * 100) / 100 : null,
      avgDepthM: avgDepth != null ? Math.round(avgDepth * 100) / 100 : null,
      waterTempC: minTemp,
      tank: { o2: gas[1] ?? null, he: gas[0] || null },
      profile,
      computer: 'Garmin (FIT import)',
    },
    position: lat != null && lon != null ? { lat, lon } : null,
    startUtc: fitDate(startTs).toISOString(),
  };
}
