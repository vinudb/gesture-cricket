// Laptop side of the pairing: receives joint positions from the phone over the local Wi-Fi,
// keeps the phone's clock in step with the laptop's, and hands frames to the game as if
// they came from a local camera (timestamps converted to laptop time).
import { OneEuro } from './pose.js';

export class PhoneLink {
  constructor() {
    this.ws = null;
    this.room = '';
    this.onFrame = null;          // (frame, batState)
    this.phone = false;           // phone connected to the room
    this.offset = null;           // phone clock − laptop clock (ms)
    this.rtt = null;
    this.samples = [];
    this.fps = 0; this.delay = 0; this.lastMs = 0; this.lastAt = 0;
    this._n = 0; this._t = performance.now();
    this.mirror = true;
    this.filters = Array.from({ length: 33 }, () => ({ x: new OneEuro(), y: new OneEuro() }));
    this.raw = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
    this.smooth = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
    this.world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    this.bat = { toe: { x: 0, y: 0, ok: false }, sh: { x: 0, y: 0, ok: false }, hits: 0, get reliable() { return this.hits > 3; } };
    this._ping = null;
  }

  // Receiving joint data recently?
  get live() { return this.phone && performance.now() - this.lastAt < 1500; }

  connect(room) {
    this.room = room;
    if (this.ws && this.ws.readyState <= 1) return;
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    let ws;
    try { ws = this.ws = new WebSocket(url); } catch { return; }
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join', room: this.room, role: 'display' }));
      clearInterval(this._ping);
      this._ping = setInterval(() => this._sendPing(), 1000);
    };
    ws.onmessage = (e) => this._msg(e.data);
    ws.onclose = () => { this.phone = false; clearInterval(this._ping); setTimeout(() => this.connect(this.room), 1500); };
  }

  _sendPing() {
    if (this.ws?.readyState === 1 && this.phone) this.ws.send(JSON.stringify({ type: 'ping', a: performance.now() }));
  }

  _burst() { for (let i = 0; i < 10; i++) setTimeout(() => this._sendPing(), 80 * i); }

  // Tells a demo phone when the ball will arrive (ms from now). Real phones ignore it.
  ballComing(ms) { if (this.ws?.readyState === 1 && this.phone) this.ws.send(JSON.stringify({ type: 'ball', in: ms })); }

  _msg(data) {
    let m; try { m = JSON.parse(data); } catch { return; }
    const now = performance.now();
    if (m.type === 'peer') {
      if (m.role === 'sensor') { this.phone = m.here; this.samples = []; this.offset = null; if (m.here) this._burst(); }
      return;
    }
    if (m.type === 'pong') {
      // NTP-style: the reply with the shortest round trip gives the best clock offset.
      const rtt = now - m.a, off = m.b - (m.a + now) / 2;
      this.samples.push({ rtt, off });
      if (this.samples.length > 30) this.samples.shift();
      const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
      this.offset = best.off; this.rtt = best.rtt;
      return;
    }
    if (m.type !== 'f') return;
    this.phone = true;
    this.lastAt = now;
    this.lastMs = m.ms || 0;
    this._n++;
    if (now - this._t > 1000) { this.fps = this._n * 1000 / (now - this._t); this._n = 0; this._t = now; }
    const t = this.offset === null ? now - 60 : m.t - this.offset;     // capture time in laptop clock
    this.delay = this.delay ? this.delay * 0.9 + (now - t) * 0.1 : now - t;
    const w = m.w, h = m.h, mir = this.mirror;
    let raw = null, smooth = null;
    if (m.p) {
      const ts = t / 1000;
      for (let i = 0; i < 33; i++) {
        let x = m.p[i * 3]; if (mir) x = w - x;
        const r = this.raw[i]; r.x = x; r.y = m.p[i * 3 + 1]; r.v = m.p[i * 3 + 2] / 100;
        const s = this.smooth[i]; s.x = this.filters[i].x.filter(r.x, ts); s.y = this.filters[i].y.filter(r.y, ts); s.v = r.v;
      }
      raw = this.raw; smooth = this.smooth;
    } else for (const f of this.filters) { f.x.reset(); f.y.reset(); }
    let world = null;
    if (m.p && m.wl) {
      for (let i = 0; i < 33; i++) { const q = this.world[i]; q.x = m.wl[i * 3] / 100; q.y = m.wl[i * 3 + 1] / 100; q.z = m.wl[i * 3 + 2] / 100; }
      world = this.world;
    }
    const b = m.b || [0, 0, 0, 0, 0, 0], B = this.bat;
    B.toe.ok = !!b[0]; B.toe.x = mir ? w - b[1] : b[1]; B.toe.y = b[2];
    B.sh.ok = !!b[3]; B.sh.x = mir ? w - b[4] : b[4]; B.sh.y = b[5];
    B.hits = B.toe.ok && B.sh.ok ? B.hits + 1 : 0;
    this.onFrame?.({ t, raw, smooth, world, vw: w, vh: h }, B);
  }
}
