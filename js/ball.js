// Ball physics. Metres and seconds. Batting stumps at z = 0, bowler's stumps at z = -20.12,
// y up. +x is the batter's off side (the game mirrors x for left-handers).
export const G = 9.81, R = 0.036;
export const STUMP_HALF = 0.1143 + R, STUMP_TOP = 0.711 + R;
export const Z_CONTACT = -1.45;            // where bat meets ball (just in front of the crease)
export const FIELD_CENTRE = { x: 0, z: -10.06 };
export const ROPE = 64;                    // boundary radius from the middle of the pitch
const DRAG = 0.0062;                       // 0.5·ρ·Cd·A / m for a cricket ball
const STEP = 1 / 240;

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (w) => { let s = 0; for (const k in w) s += w[k]; let r = Math.random() * s; for (const k in w) { r -= w[k]; if (r <= 0) return k; } return Object.keys(w)[0]; };

const LENGTHS = { yorker: [0.5, 1.4], full: [2.2, 4.2], good: [4.6, 7.0], short: [7.4, 9.2], bouncer: [9.4, 11.2] };
const LINES = { wideOff: [0.42, 0.55], outsideOff: [0.16, 0.3], off: [0.05, 0.11], middle: [-0.04, 0.04], leg: [-0.11, -0.05], downLeg: [-0.3, -0.16] };

export function planDelivery(kind, difficulty) {
  const pace = kind === 'pace';
  const speeds = pace ? { easy: [95, 115], normal: [118, 138], hard: [130, 148] } : { easy: [70, 80], normal: [78, 90], hard: [84, 95] };
  const [lo, hi] = speeds[difficulty] || speeds.normal;
  const kmh = rnd(lo, hi);
  const lw = pace ? { yorker: 1, full: 3, good: 5, short: 2.2, bouncer: difficulty === 'easy' ? 0 : 1 } : { yorker: 0.4, full: 4, good: 5, short: 1.5, bouncer: 0 };
  const length = pick(lw);
  const line = pick({ wideOff: 0.35, outsideOff: 3, off: 4, middle: 3, leg: 1.5, downLeg: 0.6 });
  return {
    kind, kmh, length, line,
    bounceD: rnd(...LENGTHS[length]),
    lineX: rnd(...LINES[line]),
    swing: pace ? rnd(-1.2, 1.2) * (difficulty === 'easy' ? 0.4 : 1) : 0,       // lateral m/s² before the bounce
    spin: pace ? rnd(-0.25, 0.25) : rnd(-1.3, 1.3) * (difficulty === 'easy' ? 0.5 : 1), // sideways m/s added at the bounce
    wide: line === 'wideOff' || line === 'downLeg' && Math.random() < 0.4,
  };
}

// Builds the full path from the release point so the game knows exactly when and where
// the ball will reach the bat and the stumps.
export function buildDelivery(plan, release, side) {
  const v = plan.kmh / 3.6;
  const zb = -plan.bounceD;
  const dzTotal = zb - release.z;
  const vz = v * 0.985;
  const t1 = dzTotal / vz;
  const vy = (R - release.y + 0.5 * G * t1 * t1) / t1;
  const targetX = plan.lineX * side;
  let vx = (targetX - release.x) / (-release.z / vz);
  let path;
  for (let it = 0; it < 4; it++) {
    path = simulateDelivery(release, { x: vx, y: vy, z: vz }, plan, side);
    const err = targetX - path.atStumps.x;
    vx += err / (-release.z / vz);
  }
  return Object.assign(path, { plan });
}

function simulateDelivery(p0, v0, plan, side) {
  const pts = [];
  let x = p0.x, y = p0.y, z = p0.z, vx = v0.x, vy = v0.y, vz = v0.z, t = 0, bounced = false, bounceT = 0, bounceP = null;
  let contact = null, atStumps = null;
  const swingA = plan.swing * side, spinV = plan.spin * side;
  while (t < 3 && z < 14) {
    pts.push(t, x, y, z);
    const pz = z, px = x, py = y;
    if (!bounced) vx += swingA * STEP;
    vy -= G * STEP;
    x += vx * STEP; y += vy * STEP; z += vz * STEP; t += STEP;
    if (y < R && vy < 0) {
      y = R;
      if (!bounced) {
        bounced = true; bounceT = t; bounceP = { x, z };
        vy = -vy * (plan.kind === 'pace' ? 0.56 + (plan.length === 'bouncer' ? 0.14 : plan.length === 'short' ? 0.06 : 0) : 0.5); vz *= plan.kind === 'pace' ? 0.9 : 0.86; vx = vx * 0.9 + spinV;
      } else { vy = -vy * 0.4; vz *= 0.8; vx *= 0.8; }
    }
    if (!contact && pz < Z_CONTACT && z >= Z_CONTACT) { const f = (Z_CONTACT - pz) / (z - pz); contact = { t: t - STEP + f * STEP, x: px + (x - px) * f, y: py + (y - py) * f, z: Z_CONTACT, bounced }; }
    if (!atStumps && pz < 0 && z >= 0) { const f = -pz / (z - pz); atStumps = { t: t - STEP + f * STEP, x: px + (x - px) * f, y: py + (y - py) * f }; }
  }
  const hitsStumps = !!atStumps && Math.abs(atStumps.x) < STUMP_HALF && atStumps.y < STUMP_TOP;
  return { pts: new Float32Array(pts), contact, atStumps, hitsStumps, bounceT, bounceP, duration: t, incoming: Math.hypot(vx, vz) };
}

// Position at time t (seconds) along a sampled path [t,x,y,z,...]
export function sample(path, t, out) {
  const p = path.pts, n = p.length / 4;
  const i = Math.max(0, Math.min(n - 2, Math.floor(t / STEP)));
  const f = Math.max(0, Math.min(1, (t - p[i * 4]) / STEP));
  out.x = p[i * 4 + 1] + (p[i * 4 + 5] - p[i * 4 + 1]) * f;
  out.y = p[i * 4 + 2] + (p[i * 4 + 6] - p[i * 4 + 2]) * f;
  out.z = p[i * 4 + 3] + (p[i * 4 + 7] - p[i * 4 + 3]) * f;
  return out;
}

// A struck ball: drag in the air, bounces, then rolls with grass friction until it stops
// or crosses the rope. Records when it first lands and when it reaches the boundary.
export function simulateHit(p0, v0) {
  const pts = [];
  let { x, y, z } = p0, vx = v0.x, vy = v0.y, vz = v0.z, t = 0;
  let firstBounce = null, rope = null, bounces = 0, maxH = y;
  while (t < 12) {
    pts.push(t, x, y, z);
    const sp = Math.hypot(vx, vy, vz);
    const onGround = y <= R + 1e-3 && Math.abs(vy) < 0.4;
    if (onGround) {
      y = R; vy = 0;
      const hs = Math.hypot(vx, vz);
      if (hs < 0.25) break;
      const dec = Math.min(hs, (1.55 + DRAG * 0.6 * hs * hs) * STEP);
      vx -= vx / hs * dec; vz -= vz / hs * dec;
    } else {
      vx -= DRAG * sp * vx * STEP; vz -= DRAG * sp * vz * STEP; vy -= (G + DRAG * sp * vy) * STEP;
    }
    x += vx * STEP; y += vy * STEP; z += vz * STEP; t += STEP;
    maxH = Math.max(maxH, y);
    if (y < R && vy < 0) {
      y = R; bounces++;
      if (!firstBounce) firstBounce = { t, x, z };
      vy = -vy * 0.38; vx *= 0.86; vz *= 0.86;
      if (Math.abs(vy) < 0.6) vy = 0;
    }
    if (!rope && Math.hypot(x - FIELD_CENTRE.x, z - FIELD_CENTRE.z) > ROPE) {
      rope = { t, x, z, full: !firstBounce, height: y };
      if (!firstBounce) {
        // Over the rope on the full: keep flying a little so the six lands in the crowd.
        for (let k = 0; k < 240 && y > 0; k++) { vy -= G * STEP; x += vx * STEP; y += vy * STEP; z += vz * STEP; t += STEP; pts.push(t, x, Math.max(y, 0), z); }
      }
      break;
    }
  }
  pts.push(t, x, y, z);
  const carry = firstBounce ? Math.hypot(firstBounce.x, firstBounce.z) : null;
  return { pts: new Float32Array(pts), firstBounce, rope, duration: t, maxH, carry };
}

export const STEP_S = STEP;
