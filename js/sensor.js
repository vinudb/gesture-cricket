// Phone side of the pairing: tracks the batter and streams joint positions to the laptop.
// Video never leaves the phone. Add ?demo=1 to the address for a synthetic batter (testing without a camera).
import { PoseTracker } from './pose.js';
import { BatTracker } from './bat.js';

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');
const store = { get: (k, d) => { try { return localStorage.getItem('gcs.' + k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('gcs.' + k, v); } catch { /* off */ } } };

const tracker = new PoseTracker($('cam'));
tracker.mirror = false;                 // the laptop applies its own mirror setting
const bat = new BatTracker();
let ws = null, room = '', running = false, laptop = false, sent = 0, fpsN = 0, fpsT = performance.now(), fps = 0, wake = null;
let lastFrame = null;

$('room').value = (location.hash.slice(1) || store.get('room', '')).toUpperCase();
$('facing').value = store.get('facing', 'environment');
$('model').value = store.get('model', 'lite');
$('tape').checked = store.get('tape', '1') === '1';

function status(text, cls) { const s = $('status'); s.textContent = text; s.className = 'status' + (cls ? ' ' + cls : ''); }

function connect() {
  if (ws) { ws.onclose = null; ws.close(); }
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  ws = new WebSocket(url);
  ws.onopen = () => { ws.send(JSON.stringify({ type: 'join', room, role: 'sensor' })); status(laptop ? 'Connected to the laptop' : 'Waiting for the laptop…', laptop ? 'ok' : ''); };
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'ping') ws.send(JSON.stringify({ type: 'pong', a: m.a, b: performance.now() }));
    else if (m.type === 'peer' && m.role === 'display') { laptop = m.here; status(laptop ? 'Connected to the laptop' : 'Laptop disconnected, waiting…', laptop ? 'ok' : 'bad'); }
    else if (m.type === 'ball' && DEMO) demoSwingAt(performance.now() + m.in);
  };
  ws.onclose = () => { laptop = false; status('Connection lost, retrying…', 'bad'); setTimeout(connect, 1500); };
}

function send(t, w, h, L, W) {
  if (!ws || ws.readyState !== 1 || ws.bufferedAmount > 32000) return;   // never queue old frames
  let p = null;
  if (L) { p = new Array(99); for (let i = 0; i < 33; i++) { p[i * 3] = Math.round(L[i].x * 10) / 10; p[i * 3 + 1] = Math.round(L[i].y * 10) / 10; p[i * 3 + 2] = Math.round((L[i].v ?? 1) * 100); } }
  const b = [bat.toe.ok ? 1 : 0, Math.round(bat.toe.x), Math.round(bat.toe.y), bat.sh.ok ? 1 : 0, Math.round(bat.sh.x), Math.round(bat.sh.y)];
  let wl = null;   // 3D joints in centimetres
  if (W) { wl = new Array(99); for (let i = 0; i < 33; i++) { wl[i * 3] = Math.round(W[i].x * 100); wl[i * 3 + 1] = Math.round(W[i].y * 100); wl[i * 3 + 2] = Math.round(W[i].z * 100); } }
  ws.send(JSON.stringify({ type: 'f', t: Math.round(t * 10) / 10, w, h, p, wl, b, ms: Math.round(tracker.lastMs) }));
  sent++;
}

tracker.onFrame = (f) => {
  if (f.raw && $('tape').checked && !DEMO) {
    const L = f.raw, hands = { x: (L[15].x + L[16].x) / 2, y: (L[15].y + L[16].y) / 2 };
    const T = Math.max(30, Math.hypot((L[11].x + L[12].x) / 2 - (L[23].x + L[24].x) / 2, (L[11].y + L[12].y) / 2 - (L[23].y + L[24].y) / 2));
    bat.process(tracker.video, f.vw, f.vh, false, hands, 2.6 * T);
  } else { bat.toe.ok = bat.sh.ok = false; }
  send(f.t, f.vw, f.vh, f.raw, f.world);
  lastFrame = f.smooth ? { L: f.smooth, w: f.vw, h: f.vh } : null;
  fpsN++;
};

async function start() {
  room = $('room').value.trim().toUpperCase();
  if (room.length < 4) { status('Type the 4-letter code shown on the TV', 'bad'); return; }
  store.set('room', room); store.set('facing', $('facing').value); store.set('model', $('model').value); store.set('tape', $('tape').checked ? '1' : '0');
  connect();
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  if (running) return;
  running = true;
  if (DEMO) { demoLoop(); return; }
  try {
    status('Loading body tracker…');
    await tracker.load($('model').value);
    status('Starting camera…');
    await tracker.startCamera(undefined, $('facing').value);
    status(laptop ? 'Connected to the laptop' : 'Waiting for the laptop…', laptop ? 'ok' : '');
  } catch (e) {
    running = false;
    status('Camera not available: ' + (e.message || e.name), 'bad');
  }
}

$('go').onclick = start;
$('dimBtn').onclick = () => $('dim').classList.add('on');
$('dim').onclick = () => $('dim').classList.remove('on');
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && running) { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* */ } } });

// ---------- preview ----------
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
function draw() {
  requestAnimationFrame(draw);
  const c = $('view'), x = c.getContext('2d');
  const W = (c.width = c.clientWidth * devicePixelRatio), H = (c.height = c.clientHeight * devicePixelRatio);
  x.clearRect(0, 0, W, H);
  if (lastFrame) {
    const { L, w, h } = lastFrame, s = Math.min(W / w, H / h), ox = (W - w * s) / 2, oy = (H - h * s) / 2;
    const P = (p) => [ox + p.x * s, oy + p.y * s];
    x.lineWidth = 4 * devicePixelRatio; x.lineCap = 'round'; x.strokeStyle = '#7fd0ff';
    for (const [a, b] of BONES) { x.beginPath(); x.moveTo(...P(L[a])); x.lineTo(...P(L[b])); x.stroke(); }
    const hd = P(L[0]); x.beginPath(); x.arc(hd[0], hd[1], 10 * devicePixelRatio, 0, 7); x.stroke();
    for (const [band, col] of [[bat.toe, '#ff3fa4'], [bat.sh, '#39ff6a']]) if (band.ok) { const p = P(band); x.strokeStyle = col; x.beginPath(); x.arc(p[0], p[1], 12 * devicePixelRatio, 0, 7); x.stroke(); }
  } else if (running) {
    x.fillStyle = '#9fb3a8'; x.font = `${16 * devicePixelRatio}px Inter, sans-serif`; x.fillText('Step into view', 20 * devicePixelRatio, 34 * devicePixelRatio);
  }
  const now = performance.now();
  if (now - fpsT > 1000) { fps = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now; }
  if (running) $('stats').textContent = `${Math.round(fps)} frames/s · tracker ${DEMO ? 'demo' : (tracker.lastMs.toFixed(0) + ' ms ' + (tracker.delegate || ''))} · sent ${sent}` + ($('tape').checked ? ` · bat tape: ${bat.toe.ok && bat.sh.ok ? 'both bands' : bat.toe.ok || bat.sh.ok ? 'one band' : 'not seen'}` : '');
}
draw();

// ---------- demo batter (no camera) ----------
// A synthetic right-hander who holds a stance and swings when the laptop says a ball is coming,
// so the whole phone → laptop → timing path can be tested from a browser.
let swingPeak = 0;
function demoSwingAt(t) { swingPeak = t - 20 + (Math.random() - 0.5) * 30; }
function demoLoop() {
  const W = 1280, H = 720, T = 150;
  const pts = Array.from({ length: 33 }, () => ({ x: 640, y: 200, v: 0.99 }));
  setInterval(() => {
    const t = performance.now();
    const sh = { x: 640, y: 260 }, hip = { x: 640, y: 260 + T };
    const set = (i, x, y) => { pts[i].x = x; pts[i].y = y; };
    set(0, 650, 200); set(11, 610, 262); set(12, 670, 258); set(23, 615, 410); set(24, 665, 410);
    set(25, 600, 520); set(26, 690, 520); set(27, 590, 630); set(28, 700, 630);
    // hands: stance near the back hip → slow backlift → fast swing through contact (peak speed at swingPeak) → finish
    const S0 = { x: 600, y: 420 }, B = { x: 560, y: 170 }, C = { x: 700, y: 430 }, F = { x: 780, y: 215 };
    const lerp = (p, q, k) => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
    let h = S0;
    if (swingPeak) {
      const d = t - swingPeak;
      if (d > -750 && d < -400) h = lerp(S0, B, (d + 750) / 350);
      else if (d >= -400 && d < 900) { const k = Math.tanh(d / 160); h = k < 0 ? lerp(C, B, -k) : lerp(C, F, k); }
      else if (d >= 900 && d < 1500) h = lerp(F, S0, (d - 900) / 600);
    }
    const hx = h.x, hy = h.y;
    set(15, hx - 6, hy); set(16, hx + 6, hy + 4);
    set(13, (611 + hx) / 2, (262 + hy) / 2 + 10); set(14, (670 + hx) / 2, (258 + hy) / 2 + 10);
    tracker.onFrame({ t, raw: pts, smooth: pts, vw: W, vh: H });
  }, 33);
}
