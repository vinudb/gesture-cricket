// Field placings and the fielding simulation: who gets to the ball, catches, and runs.
import { R } from './ball.js';

// [name, azimuth° (+ = off side, 0 = straight down the ground), distance m from the batter]
const PACE_FIELD = [
  ['Keeper', 180, 13], ['Slip', 163, 15], ['Point', 96, 24], ['Cover', 58, 28], ['Mid-off', 18, 28],
  ['Mid-on', -18, 28], ['Mid-wicket', -58, 29], ['Square leg', -98, 25], ['Fine leg', -155, 58], ['Deep cover', 48, 66],
];
const SPIN_FIELD = [
  ['Keeper', 180, 1.6], ['Slip', 150, 5], ['Point', 96, 22], ['Cover', 58, 26], ['Long-off', 14, 64],
  ['Long-on', -14, 64], ['Mid-wicket', -60, 27], ['Square leg', -100, 24], ['Fine leg', -150, 56], ['Deep mid-wicket', -48, 64],
];

// Powerplay: only two fielders allowed outside the 30-yard circle, so the deep ones come up.
export function fieldFor(kind, side, powerplay = false) {
  let deep = 0;
  return (kind === 'spin' ? SPIN_FIELD : PACE_FIELD).map(([name, az, r]) => {
    if (powerplay && r > 40 && ++deep > 2) { r = 26; name = name.replace(/^(Deep|Long)[- ]/, '').replace(/^on$/, 'Mid-on').replace(/^off$/, 'Mid-off'); name = name[0].toUpperCase() + name.slice(1); }
    const a = az * Math.PI / 180;
    return { name, x: Math.sin(a) * r * side, z: -Math.cos(a) * r, keeper: name === 'Keeper' };
  });
}

const RUN_FIRST = 2.7, RUN_NEXT = 2.8, THROW = 27;

// hit: simulateHit result. fielders: [{x,z}], plus the bowler's position. Returns what happens.
export function playOut(hit, fielders, bowler, difficulty) {
  const all = [...fielders, { name: 'Bowler', x: bowler.x, z: bowler.z }];
  const p = hit.pts, n = p.length / 4;
  const catchSkill = { kids: 0.55, easy: 0.75, normal: 0.88, hard: 0.95 }[difficulty] || 0.88;
  let best = null;
  const end = hit.rope ? hit.rope.t : hit.duration;
  for (let fi = 0; fi < all.length; fi++) {
    const f = all[fi];
    const react = f.keeper ? 0.12 : f.name === 'Bowler' ? 0.55 : 0.42, speed = f.keeper ? 5.5 : 6.8;
    for (let i = 0; i < n; i += 2) {
      const t = p[i * 4];
      if (t > end || (best && t >= best.t)) break;
      const x = p[i * 4 + 1], y = p[i * 4 + 2], z = p[i * 4 + 3];
      if (y > 2.9) continue;
      // A hard-hit ball is much harder to cut off than a soft one: the dive reach shrinks with pace.
      const bs = i + 2 < n ? Math.hypot(p[i * 4 + 9] - x, p[i * 4 + 11] - z) / (p[i * 4 + 8] - t || 1) : 0;
      const reach = (f.keeper ? 1.6 : 1.35) - Math.min(1.0, bs / 35);
      const d = Math.hypot(x - f.x, z - f.z) - reach;
      const can = Math.max(0, t - react) * speed;
      if (d <= can) {
        const inAir = !hit.firstBounce || t < hit.firstBounce.t;
        best = { fi, t, x, z, y, inAir, spare: (can - d) / speed, name: f.name };
        break;
      }
    }
  }
  if (!best) {
    if (hit.rope) return hit.rope.full ? { kind: 'six', runs: 6 } : { kind: 'four', runs: 4 };
    // Stopped in a gap nobody could reach in time: the nearest fielder walks to it.
    const last = { x: p[(n - 1) * 4 + 1], z: p[(n - 1) * 4 + 3] };
    let fi = 0, bd = 1e9;
    all.forEach((f, i) => { const d = Math.hypot(last.x - f.x, last.z - f.z); if (d < bd) { bd = d; fi = i; } });
    best = { fi, t: Math.max(hit.duration, 0.3 + bd / 7.2), x: last.x, z: last.z, y: R, inAir: false, spare: 0, name: all[fi].name };
  }
  if (best.inAir && best.y > 0.05) {
    const p = best.spare > 0.35 ? catchSkill : best.spare > 0.1 ? catchSkill * 0.7 : catchSkill * 0.4;
    if (Math.random() < p) return { kind: 'caught', runs: 0, fielder: best.fi, at: best, catcher: best.name, dive: best.spare < 0.15 };
    best.dropped = true;
  }
  // Ball gathered: throw to the nearer end. Batters run while it's being chased and thrown.
  const dKeeper = Math.hypot(best.x, best.z), dBowler = Math.hypot(best.x, best.z + 20.12);
  const back = best.t + (best.spare < 0.12 ? 1.0 : 0.55) + Math.min(dKeeper, dBowler) / THROW;
  let runs = 0;
  const safety = Math.hypot(best.x, best.z) < 15 ? 0.75 : 0.2;   // no suicidal singles to the close fielders
  while (runs < 3 && RUN_FIRST + runs * RUN_NEXT + safety <= back) runs++;
  return { kind: 'runs', runs, fielder: best.fi, at: best, stopper: best.name, dropped: !!best.dropped, dive: best.spare < 0.12, back };
}
