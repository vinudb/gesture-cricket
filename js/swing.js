// Turns body joints (and the bat tape, when seen) into stance and swing events.
// Every distance is measured in torso lengths so it works for kids and adults at any range.
const NOSE = 0, LS = 11, RS = 12, LW = 15, RW = 16, LH = 23, RH = 24, LA = 27, RA = 28;
const LE = 13, RE = 14, LHEEL = 29, RHEEL = 30, LTOE = 31, RTOE = 32;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const mid3 = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const sub3 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class SwingDetector {
  constructor() {
    this.sens = 1;              // >1 = smaller moves count (small room)
    this.side = 1;              // +1 right-handed, -1 left-handed (which shoulder faces the bowler)
    this.onSwing = null;        // ({ peakT, power, speed, upFrac, crossBat, foot, ... })
    this.onContact = null;      // fired as soon as the peak is known (for the bat sound)
    this.reset();
  }

  reset() {
    this.prev = null;
    this.speed = 0;
    this.stillSince = 0;
    this.ready = false;
    this.stance = null;
    this.swing = null;
    this.visible = false;
    this.cool = 0;
    this.trace = [];            // [t, speed] for the motion lab graph
    this.armed = true;
    this.axes = null;           // body directions from the stance: B (towards the bowler), F (off side)
    this.live = null;           // where the hands and bat are now, in the batter's own frame (metres)
  }

  // Batter's own directions, flat on the ground (x, z of the 3D joints):
  // B points from the back shoulder to the front one (towards the bowler),
  // F is square to it on the side the batter faces (the off side), told apart by the toes.
  _axes(W) {
    const fs = this.side > 0 ? LS : RS, rs = this.side > 0 ? RS : LS, fh = this.side > 0 ? LH : RH, rh = this.side > 0 ? RH : LH;
    let bx = W[fs].x - W[rs].x + W[fh].x - W[rh].x, bz = W[fs].z - W[rs].z + W[fh].z - W[rh].z;
    const bl = Math.hypot(bx, bz); if (bl < 0.05) return null;
    bx /= bl; bz /= bl;
    let fx = -bz, fz = bx;
    const tx = W[LTOE].x - W[LHEEL].x + W[RTOE].x - W[RHEEL].x, tz = W[LTOE].z - W[LHEEL].z + W[RTOE].z - W[RHEEL].z;
    const hip = mid3(W[LH], W[RH]), hands = mid3(W[LW], W[RW]);
    // toes point to the off side; hands rest a little in front of the body; the setup puts the camera on that side too
    const vote = (tx * fx + tz * fz) / (Math.hypot(tx, tz) || 1) + 0.6 * ((hands.x - hip.x) * fx + (hands.z - hip.z) * fz) / (Math.hypot(hands.x - hip.x, hands.z - hip.z) || 1) + 0.25 * -fz;
    if (vote < 0) { fx = -fx; fz = -fz; }
    return { bx, bz, fx, fz };
  }

  // Hands and bat in the batter's frame: b towards the bowler, f to the off side, u up (metres from the hips).
  _live(W, ax) {
    const hip = mid3(W[LH], W[RH]);
    const h = sub3(mid3(W[LW], W[RW]), hip);
    // The bat carries on from the forearms, hanging a little towards the ground.
    const fa = sub3(mid3(W[LW], W[RW]), mid3(W[LE], W[RE]));
    const fl = Math.hypot(fa.x, fa.y, fa.z) || 1;
    const d = { x: fa.x / fl * 0.65, y: fa.y / fl * 0.65 + 0.35, z: fa.z / fl * 0.65 };
    const P = (v) => ({ b: v.x * ax.bx + v.z * ax.bz, f: v.x * ax.fx + v.z * ax.fz, u: -v.y });
    const nh = P(h), nd = P(d), dl = Math.hypot(nd.b, nd.f, nd.u) || 1;
    nd.b /= dl; nd.f /= dl; nd.u /= dl;
    const L = this.live;
    if (!L) { this.live = { h: nh, d: nd }; return; }
    const k = 0.6;
    for (const key of ['b', 'f', 'u']) { L.h[key] += (nh[key] - L.h[key]) * k; L.d[key] += (nd[key] - L.d[key]) * k; }
  }

  push(f, bat) {
    const L = f.raw;
    if (!L || L[LS].v < 0.4 || L[RS].v < 0.4 || L[LH].v < 0.3 || L[RH].v < 0.3) { this.visible = false; this.ready = false; this.prev = null; this.live = null; return; }
    const W = f.world || null;
    let ax = null;
    if (W) {
      ax = this._axes(W);
      // Keep the stance's directions while swinging (the body turns during the shot).
      if (ax && !this.swing) this.axes = this.axes ? this._blendAxes(this.axes, ax, 0.15) : ax;
      if (this.axes) this._live(W, this.axes);
    } else this.live = null;
    this.visible = true;
    const t = f.t;
    const sh = mid(L[LS], L[RS]), hip = mid(L[LH], L[RH]);
    const T = Math.max(20, dist(sh, hip));
    const hands = mid(L[LW], L[RW]);
    const useTape = bat && bat.toe.ok && bat.sh.ok && bat.reliable;
    // The bat toe travels ~1.7x faster than the hands, so scale it back to hand units.
    const P = useTape ? bat.toe : hands;
    const k = useTape ? 1 / 1.7 : 1;
    const cur = { t, P: { x: P.x, y: P.y }, hands, sh, hip, T, nose: L[NOSE], la: { x: L[LA].x, y: L[LA].y }, ra: { x: L[RA].x, y: L[RA].y }, tape: useTape ? { toe: { ...bat.toe }, sh: { ...bat.sh } } : null,
      w: W ? mid3(W[LW], W[RW]) : null, wT: W ? Math.hypot(...Object.values(sub3(mid3(W[LS], W[RS]), mid3(W[LH], W[RH])))) : 0 };
    if (this.prev && t > this.prev.t) {
      const dt = (t - this.prev.t) / 1000;
      const vx = (cur.P.x - this.prev.P.x) / dt / T * k, vy = (cur.P.y - this.prev.P.y) / dt / T * k;
      cur.vx = vx; cur.vy = vy;
      cur.tv = (t + this.prev.t) / 2;   // a speed measured between two frames belongs halfway between them
      const s = Math.hypot(vx, vy);
      this.speed = this.speed * 0.35 + s * 0.65;
      cur.s = this.speed;
    } else { cur.s = 0; cur.vx = cur.vy = 0; cur.tv = t; }
    this.prev = cur;
    this.trace.push(t, cur.s);
    while (this.trace.length > 2 && this.trace[0] < t - 4000) this.trace.splice(0, 2);
    this._stance(cur);
    this._swing(cur);
  }

  _blendAxes(a, b, k) {
    let bx = a.bx + (b.bx - a.bx) * k, bz = a.bz + (b.bz - a.bz) * k;
    const l = Math.hypot(bx, bz) || 1; bx /= l; bz /= l;
    let fx = -bz, fz = bx;
    if (fx * b.fx + fz * b.fz < 0) { fx = -fx; fz = -fz; }
    return { bx, bz, fx, fz };
  }

  _stance(c) {
    const low = c.hands.y > c.sh.y + 0.35 * c.T;     // hands below the chest, near the back hip
    if (c.s < 0.9 && low) {
      if (!this.stillSince) this.stillSince = c.t;
      if (c.t - this.stillSince > 400 && !this.swing) {
        this.ready = true;
        this.stance = { la: c.la, ra: c.ra, hands: c.hands, T: c.T, t: c.t };
      }
    } else if (c.s > 1.6 || !low) { this.stillSince = 0; if (!this.swing) this.ready = false; }
  }

  _swing(c) {
    const START = 2.4 / this.sens, END = 0.45;
    if (!this.swing) {
      if (c.t < this.cool || c.s < START) return;
      this.swing = { start: c.t, samples: [c], peak: c, done: false, contactSent: false, stance: this.stance };
      return;
    }
    const sw = this.swing;
    sw.samples.push(c);
    if (c.s > sw.peak.s) { sw.peak = c; sw.contactSent = false; }
    const sinceStart = c.t - sw.start;
    // Peak is confirmed once speed has dropped clearly below it.
    if (!sw.contactSent && c.s < sw.peak.s * 0.8 && c !== sw.peak) {
      sw.contactSent = true;
      sw.peakT = this._refinePeak(sw);
      this.onContact?.({ peakT: sw.peakT, speed: sw.peak.s });
    }
    const pastPeak = sw.contactSent ? c.t - sw.peakT : 0;
    if ((sw.contactSent && (pastPeak > 220 || c.s < sw.peak.s * END)) || sinceStart > 900) this._finish(c);
  }

  // Parabola through the 3 samples around the max gives the peak between camera frames.
  _refinePeak(sw) {
    const s = sw.samples, i = s.indexOf(sw.peak);
    if (i <= 0 || i >= s.length - 1) return sw.peak.tv;
    const a = s[i - 1], b = s[i], c = s[i + 1];
    const den = a.s - 2 * b.s + c.s;
    if (Math.abs(den) < 1e-6) return b.tv;
    const off = 0.5 * (a.s - c.s) / den;          // in samples, -0.5..0.5
    const step = off < 0 ? b.tv - a.tv : c.tv - b.tv;
    // The speed smoothing (35% previous / 65% new) delays the peak by 0.35/0.65 of a frame: take that back.
    const lag = (0.35 / 0.65) * (c.tv - a.tv) / 2;
    return b.tv + Math.max(-0.5, Math.min(0.5, off)) * step - lag;
  }

  // Which way the hands travel through the hitting zone, flat on the ground, in the batter's frame:
  // 0° = straight at the bowler, +90° = square on the off side, −90° = square on the leg side.
  _direction(sw) {
    const ax = this.axes;
    if (!ax) return null;
    const win = sw.samples.filter((s) => s.w && s.t >= sw.peakT - 110 && s.t <= sw.peakT + 90);
    if (win.length < 3) return null;
    // Average velocity over the window (end minus start), weighted towards the middle by using pairs.
    let db = 0, df = 0;
    for (let i = 1; i < win.length; i++) {
      const a = win[i - 1].w, b = win[i].w;
      const wgt = 1 / (1 + Math.abs((win[i].t + win[i - 1].t) / 2 - sw.peakT) / 60);
      const dx = b.x - a.x, dz = b.z - a.z;
      db += (dx * ax.bx + dz * ax.bz) * wgt; df += (dx * ax.fx + dz * ax.fz) * wgt;
    }
    const torso = win[0].wT || 0.5;
    const mag = Math.hypot(db, df) / torso;
    if (mag < 0.12) return null;
    return { az: Math.atan2(df, db) * 180 / Math.PI, conf: Math.min(1, mag / 0.5) };
  }

  _finish(c) {
    const sw = this.swing;
    this.swing = null;
    this.cool = c.t + 250;
    this.ready = false; this.stillSince = 0;
    if (!sw.contactSent) { sw.peakT = this._refinePeak(sw); }
    const p = sw.peak, T = p.T;
    // Direction of travel at the peak: share of the motion that is upward.
    const sp = Math.hypot(p.vx, p.vy) || 1;
    const upFrac = -p.vy / sp;
    // Highest the hands got after the peak (in torso lengths above the shoulders).
    let top = -9;
    for (const s of sw.samples) if (s.t >= p.t) top = Math.max(top, (s.sh.y - s.hands.y) / T);
    const finishHigh = sw.samples.some((s) => s.t >= p.t && s.hands.y < s.nose.y);
    // Cross-bat (pull/cut) when the hands meet the ball at chest height, or the bat is flat.
    let crossBat = p.hands.y < p.sh.y + 0.5 * T;
    let batAngle = null;
    if (p.tape) {
      batAngle = Math.abs(Math.atan2(p.tape.toe.x - p.tape.sh.x, p.tape.toe.y - p.tape.sh.y)) * 180 / Math.PI;
      crossBat = batAngle > 55 && batAngle < 125;
    }
    // Footwork: which ankle moved, and how far, since the stance.
    let foot = 'still', footMove = 0;
    const st = sw.stance;
    if (st) {
      const dl = dist(p.la, st.la) / T, dr = dist(p.ra, st.ra) / T;
      footMove = Math.max(dl, dr);
      if (footMove > 0.22) foot = dl > dr ? 'left' : 'right';
    }
    // Amplitude: how far the hands travelled during the swing.
    let path = 0;
    for (let i = 1; i < sw.samples.length; i++) path += dist(sw.samples[i].P, sw.samples[i - 1].P) / sw.samples[i].T;
    const speed = p.s;
    const power = Math.max(0, Math.min(1, (speed - 2.2 / this.sens) / (9 / this.sens - 2.2 / this.sens)));
    const dir = this._direction(sw);
    const ev = { dirAz: dir ? dir.az : null, dirConf: dir ? dir.conf : 0, peakT: sw.peakT, speed, power, upFrac, top, finishHigh, crossBat, batAngle, foot, footMove, path, tape: !!p.tape, defence: power < 0.18 && path < 1.6 };
    this.lastSwing = ev;
    this.onSwing?.(ev);
  }
}
