// Grades a swing against the delivery and turns it into the ball's exit velocity.
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function windows(difficulty) {
  const m = { kids: 2.6, easy: 2, normal: 1, hard: 0.67 }[difficulty] || 1;
  return { perfect: 40 * m, good: 80 * m, edge: 150 * m };
}

export function gradeTiming(dt, w) {
  const a = Math.abs(dt);
  if (a <= w.perfect) return 'perfect';
  if (a <= w.good) return 'good';
  if (a <= w.edge) return dt < 0 ? 'early' : 'late';
  return 'miss';
}

// sw: swing features, dt: ms (negative = early), d: delivery (with plan), side: +1 RH / -1 LH
export function resolveShot(sw, dt, grade, d, side, w) {
  if (grade === 'miss') return { type: 'miss' };
  const plan = d.plan;
  const len = plan.length;
  const fullish = len === 'yorker' || len === 'full', shortish = len === 'short' || len === 'bouncer';
  const offLine = plan.line === 'outsideOff' || plan.line === 'wideOff';
  const incoming = d.incoming;
  const dtN = clamp(dt / w.good, -1.7, 1.7);
  // The swing's own direction (from the 3D joints, or the arrow keys): + off side, − leg side.
  const swingAz = typeof sw.dirAz === 'number' ? sw.dirAz : null;
  let q = grade === 'perfect' ? 1 : grade === 'good' ? 0.82 : 0.5;
  let name, az, el, speed;
  const front = side > 0 ? 'left' : 'right';
  const footOk = sw.foot === 'still' || (fullish && sw.foot === front) || (shortish && sw.foot !== front) || len === 'good';
  if (!footOk) q *= 0.9; else if (sw.foot !== 'still') q *= 1.04;

  // Edges: early = inside edge (leg side, may drag onto the stumps), late = outside edge (keeper, slips).
  if (grade === 'early' || grade === 'late') {
    if (grade === 'early' && d.hitsStumps && Math.random() < 0.35) return { type: 'playedOn', name: 'Inside edge onto the stumps', grade };
    const inside = grade === 'early';
    az = inside ? rnd(-170, -140) : rnd(140, 172);
    el = rnd(-2, inside ? 6 : 14);
    speed = incoming * rnd(0.45, 0.7) + sw.power * 6;
    return { type: 'edge', name: inside ? 'Inside edge' : 'Outside edge', grade, vel: vec(az, el, speed, side), az };
  }

  if (sw.defence) {
    name = 'Solid defence';
    az = (swingAz !== null ? clamp(swingAz, -60, 60) * 0.6 : 0) + dtN * 20 + rnd(-8, 8); el = rnd(-8, -2); speed = rnd(3, 7);
    return { type: 'hit', name, grade, vel: vec(az, el, speed, side), az, q };
  }

  const loft = (sw.finishHigh && sw.upFrac > 0.1) || sw.upFrac > 0.45;
  if (sw.crossBat) {
    if (fullish && Math.random() < (grade === 'perfect' ? 0.3 : 0.55)) return { type: 'miss', name: 'Cross-bat swing at a full ball', grade };
    // Direction of the swing decides cut (off side) or pull (leg side); line only breaks a tie.
    const toOff = swingAz !== null ? swingAz > 10 || (swingAz > -10 && offLine) : offLine && !(dt < -w.perfect);
    if (toOff) { name = swingAz !== null && swingAz > 120 ? 'Late cut' : 'Cut'; az = (swingAz !== null ? clamp(swingAz, 55, 140) : 78) + dtN * 12 + rnd(-6, 6); }
    else { name = len === 'bouncer' ? 'Hook' : 'Pull'; az = (swingAz !== null ? clamp(swingAz, -150, -45) : -72) + dtN * 14 + rnd(-8, 8); }
    if (fullish) q *= 0.65;
  } else {
    // Straight bat: the way the bat travels decides the direction; timing nudges it
    // (a touch early drags it to the leg side, a touch late pushes it to the off side), and so does the line.
    const lineBias = offLine ? 8 : plan.line === 'leg' || plan.line === 'downLeg' ? -8 : 0;
    az = swingAz !== null ? clamp(swingAz, -125, 125) + dtN * 14 + lineBias * 0.5 + rnd(-4, 4) : dtN * 38 + lineBias * 1.5 + rnd(-6, 6);
    name = Math.abs(az) < 12 ? 'Straight drive' : az > 0 ? (az > 100 ? 'Late cut' : az > 62 ? 'Square drive' : 'Cover drive') : (az < -100 ? 'Leg glance' : az < -45 ? 'Flick' : 'On drive');
    if (shortish) {
      if (len === 'bouncer' || Math.random() < 0.4) {
        return { type: 'hit', name: 'Top edge', grade, vel: vec(rnd(-60, 60), rnd(58, 72), rnd(16, 24), side), q: 0.3 };
      }
      q *= 0.75;
    }
  }
  speed = (13 + 31 * sw.power) * q + incoming * 0.16;
  if (loft) { el = 20 + 16 * sw.power + rnd(-4, 4); name = 'Lofted ' + name.toLowerCase(); }
  else el = rnd(-9, 0.5);   // along the ground: hits the turf early
  return { type: 'hit', name, grade, vel: vec(az, el, speed, side), az, q, loft };
}

function vec(azDeg, elDeg, speed, side) {
  const a = azDeg * Math.PI / 180, e = elDeg * Math.PI / 180;
  return { x: Math.sin(a) * side * Math.cos(e) * speed, y: Math.sin(e) * speed, z: -Math.cos(a) * Math.cos(e) * speed };
}
