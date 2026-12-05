// Motion lab: shows what the tracker sees (joints, bat bands, hand speed, swing readout)
// and can record joint data (never video) to tune the swing detector.
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];

export class MotionLab {
  constructor(canvas) {
    this.c = canvas; this.x = canvas.getContext('2d');
    this.frame = null; this.bat = null; this.swing = null;
    this.events = [];          // [{t, kind, label}]
    this.rec = null;
  }

  push(f, bat, sw) {
    this.frame = f; this.bat = bat; this.swing = sw;
    if (this.rec && f.raw) {
      this.rec.push({ t: Math.round(f.t), lm: f.raw.map((p) => [Math.round(p.x), Math.round(p.y), +p.v.toFixed(2)]), toe: bat?.toe.ok ? [Math.round(bat.toe.x), Math.round(bat.toe.y)] : null, sh: bat?.sh.ok ? [Math.round(bat.sh.x), Math.round(bat.sh.y)] : null });
    }
  }

  mark(t, kind, label) { this.events.push({ t, kind, label }); if (this.events.length > 30) this.events.shift(); }

  startRec() { this.rec = []; }
  stopRec() {
    const r = this.rec; this.rec = null;
    if (!r || !r.length) return null;
    const blob = new Blob([JSON.stringify({ when: new Date().toString(), frames: r })], { type: 'application/json' });
    return { url: URL.createObjectURL(blob), n: r.length };
  }

  draw(info) {
    const c = this.c, x = this.x;
    const W = (c.width = c.clientWidth * devicePixelRatio), H = (c.height = c.clientHeight * devicePixelRatio);
    x.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    const w = W / devicePixelRatio, h = H / devicePixelRatio;
    x.clearRect(0, 0, w, h);
    x.fillStyle = 'rgba(4,12,8,0.82)'; x.fillRect(0, 0, w, h);
    const f = this.frame;
    // skeleton (left half)
    const sw = w * 0.5, sh = h - 70;
    if (f && f.smooth) {
      const s = Math.min(sw / f.vw, sh / f.vh), ox = (sw - f.vw * s) / 2, oy = 6;
      const P = (p) => [ox + p.x * s, oy + p.y * s];
      x.strokeStyle = 'rgba(255,255,255,0.15)'; x.strokeRect(ox, oy, f.vw * s, f.vh * s);
      x.lineWidth = 3; x.lineCap = 'round';
      x.strokeStyle = this.swing?.ready ? '#5cff8d' : '#9fc7ff';
      for (const [a, b] of BONES) { const A = P(f.smooth[a]), B = P(f.smooth[b]); x.beginPath(); x.moveTo(...A); x.lineTo(...B); x.stroke(); }
      const hd = P(f.smooth[0]); x.beginPath(); x.arc(hd[0], hd[1], 7, 0, 7); x.stroke();
      if (this.bat?.toe.ok) { const p = P(this.bat.toe); x.strokeStyle = '#ff3fa4'; x.beginPath(); x.arc(p[0], p[1], 9, 0, 7); x.stroke(); }
      if (this.bat?.sh.ok) { const p = P(this.bat.sh); x.strokeStyle = '#39ff6a'; x.beginPath(); x.arc(p[0], p[1], 9, 0, 7); x.stroke(); }
      if (this.bat?.toe.ok && this.bat?.sh.ok) { x.strokeStyle = '#ffd23f'; x.lineWidth = 2; x.beginPath(); x.moveTo(...P(this.bat.sh)); x.lineTo(...P(this.bat.toe)); x.stroke(); }
    } else {
      x.fillStyle = '#9fb3a8'; x.font = '14px Inter, sans-serif'; x.fillText('Nobody in view', 16, 30);
    }
    // speed graph (right half)
    const gx = sw + 10, gw = w - gx - 10, gy = 10, gh = sh - 20;
    x.strokeStyle = 'rgba(255,255,255,0.12)'; x.strokeRect(gx, gy, gw, gh);
    const tr = this.swing?.trace || [];
    const now = f ? f.t : performance.now(), span = 4000, max = 14;
    const X = (t) => gx + gw - (now - t) / span * gw, Y = (v) => gy + gh - Math.min(v, max) / max * gh;
    x.fillStyle = 'rgba(255,255,255,0.4)'; x.font = '11px Inter, sans-serif';
    x.fillText('hand speed (torso lengths / s), last 4 s', gx + 4, gy + 12);
    const thr = 2.4 / (this.swing?.sens || 1);
    x.strokeStyle = 'rgba(255,210,63,0.5)'; x.setLineDash([4, 4]); x.beginPath(); x.moveTo(gx, Y(thr)); x.lineTo(gx + gw, Y(thr)); x.stroke(); x.setLineDash([]);
    x.strokeStyle = '#7fd0ff'; x.lineWidth = 2; x.beginPath();
    for (let i = 0; i < tr.length; i += 2) { const px = X(tr[i]), py = Y(tr[i + 1]); i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke();
    for (const e of this.events) {
      if (now - e.t > span) continue;
      const px = X(e.t);
      x.strokeStyle = e.kind === 'contact' ? '#ffffff' : e.kind === 'peak' ? '#5cff8d' : '#ff4d4d';
      x.lineWidth = e.kind === 'contact' ? 2 : 1.5; x.beginPath(); x.moveTo(px, gy); x.lineTo(px, gy + gh); x.stroke();
      x.fillStyle = x.strokeStyle; x.fillText(e.label || '', Math.min(px + 3, gx + gw - 60), gy + gh - 6);
    }
    // readout
    x.fillStyle = '#e8f3ec'; x.font = '13px Inter, sans-serif';
    const lines = info || [];
    lines.forEach((l, i) => x.fillText(l, 12 + (i % 2) * (w / 2), h - 46 + Math.floor(i / 2) * 18));
  }
}
