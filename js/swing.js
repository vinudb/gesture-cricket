// Turns body joints (and the bat tape, when seen) into stance and swing events.
// Every distance is measured in torso lengths so it works for kids and adults at any range.
const NOSE = 0, LS = 11, RS = 12, LW = 15, RW = 16, LH = 23, RH = 24, LA = 27, RA = 28;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class SwingDetector {
  constructor() {
    this.sens = 1;              // >1 = smaller moves count (small room)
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
  }

  push(f, bat) {
    const L = f.raw;
    if (!L || L[LS].v < 0.4 || L[RS].v < 0.4 || L[LH].v < 0.3 || L[RH].v < 0.3) { this.visible = false; this.ready = false; this.prev = null; return; }
    this.visible = true;
    const t = f.t;
    const sh = mid(L[LS], L[RS]), hip = mid(L[LH], L[RH]);
    const T = Math.max(20, dist(sh, hip));
    const hands = mid(L[LW], L[RW]);
    const useTape = bat && bat.toe.ok && bat.sh.ok && bat.reliable;
    // The bat toe travels ~1.7x faster than the hands, so scale it back to hand units.
    const P = useTape ? bat.toe : hands;
    const k = useTape ? 1 / 1.7 : 1;
    const cur = { t, P: { x: P.x, y: P.y }, hands, sh, hip, T, nose: L[NOSE], la: { x: L[LA].x, y: L[LA].y }, ra: { x: L[RA].x, y: L[RA].y }, tape: useTape ? { toe: { ...bat.toe }, sh: { ...bat.sh } } : null };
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
    const ev = { peakT: sw.peakT, speed, power, upFrac, top, finishHigh, crossBat, batAngle, foot, footMove, path, tape: !!p.tape, defence: power < 0.18 && path < 1.6 };
    this.lastSwing = ev;
    this.onSwing?.(ev);
  }
}
