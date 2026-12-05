// Finds the two neon tape bands on the bat: pink near the toe, green below the shoulder.
// Works on a small copy of the camera frame and only looks near the hands, so it costs ~1 ms.
const W = 320, H = 180;

function hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx / 255];
}

export class BatTracker {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.enabled = true;
    this.toe = { x: 0, y: 0, ok: false };
    this.sh = { x: 0, y: 0, ok: false };
    this.hits = 0; // frames in a row with both bands seen
  }

  // hands: {x,y} in video px (mirrored like the pose), radius in px. Returns this.
  process(video, vw, vh, mirror, hands, radius) {
    this.toe.ok = this.sh.ok = false;
    if (!this.enabled || !vw) return this;
    const c = this.ctx;
    c.drawImage(video, 0, 0, W, H);
    const sx = W / vw, sy = H / vh;
    let x0 = 0, x1 = W, y0 = 0, y1 = H;
    if (hands) {
      // hands are mirrored coords; convert back to raw image coords for the ROI
      const hx = (mirror ? vw - hands.x : hands.x) * sx, hy = hands.y * sy, r = radius * sx;
      x0 = Math.max(0, hx - r) | 0; x1 = Math.min(W, hx + r) | 0; y0 = Math.max(0, hy - r) | 0; y1 = Math.min(H, hy + r) | 0;
      if (x1 - x0 < 4 || y1 - y0 < 4) return this;
    }
    const img = c.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const w = x1 - x0;
    let px = 0, py = 0, pn = 0, gx = 0, gy = 0, gn = 0;
    for (let i = 0, n = img.length / 4; i < n; i++) {
      const r = img[i * 4], g = img[i * 4 + 1], b = img[i * 4 + 2];
      if (Math.max(r, g, b) < 100) continue;
      const [h, s, v] = hsv(r, g, b);
      if (s < 0.45 || v < 0.42) continue;
      const x = x0 + (i % w), y = y0 + ((i / w) | 0);
      if (h >= 298 || h <= 8) { if (h >= 298 && h <= 352) { px += x; py += y; pn++; } }
      else if (h >= 78 && h <= 155) { gx += x; gy += y; gn++; }
    }
    const out = (x, y) => ({ x: mirror ? vw - x / sx : x / sx, y: y / sy });
    if (pn >= 3) Object.assign(this.toe, out(px / pn, py / pn), { ok: true, n: pn });
    if (gn >= 3) Object.assign(this.sh, out(gx / gn, gy / gn), { ok: true, n: gn });
    this.hits = this.toe.ok && this.sh.ok ? this.hits + 1 : 0;
    return this;
  }

  get reliable() { return this.hits > 3; }
}
