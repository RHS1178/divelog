// Gas consumption: surface air consumption (SAC) rate for a dive.
import { getUnits } from './util.js';

/** Average depth in meters: logged value, else the profile's average, else an estimate (2/3 of max). */
export function averageDepth(d) {
  if (d.avgDepthM) return { m: d.avgDepthM, estimated: false };
  const p = d.profile?.depthsCm;
  if (p?.length > 2) {
    const under = p.filter(cm => (cm || 0) > 50);
    if (under.length) return { m: under.reduce((s, cm) => s + cm, 0) / under.length / 100, estimated: false };
  }
  if (d.maxDepthM) return { m: d.maxDepthM * 2 / 3, estimated: true };
  return null;
}

/**
 * SAC rate in liters per minute at the surface, or null when pressures, tank size or time are missing.
 * Uses every tank logged on the dive.
 */
export function sacRate(d) {
  const tanks = d.tanks?.length ? d.tanks : [d.tank || {}];
  let liters = 0;
  for (const t of tanks) {
    if (!t?.sizeL || t.startBar == null || t.endBar == null || t.startBar <= t.endBar) continue;
    liters += (t.startBar - t.endBar) * t.sizeL * (t.double ? 2 : 1);
  }
  const avg = averageDepth(d);
  if (!liters || !d.durationMin || !avg) return null;
  const ata = avg.m / (d.water === 2 ? 10.3 : 10) + 1;
  const lpm = liters / (d.durationMin * ata);
  if (!isFinite(lpm) || lpm <= 0 || lpm > 120) return null;
  return { lpm, estimated: avg.estimated };
}

export function fmtSac(rate, { short = false } = {}) {
  if (!rate) return '';
  const v = getUnits() === 'metric' ? `${rate.lpm.toFixed(1)} L/min` : `${(rate.lpm / 28.3168).toFixed(2)} cu ft/min`;
  return (rate.estimated ? '≈ ' : '') + v + (rate.estimated && !short ? ' (avg depth estimated)' : '');
}
