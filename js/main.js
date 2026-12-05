// Gesture Cricket: game flow, menus, HUD and the glue between tracking and the stadium.
import { Stadium } from './scene.js';
import { PoseTracker } from './pose.js';
import { BatTracker } from './bat.js';
import { SwingDetector } from './swing.js';
import { MotionLab } from './lab.js';
import { Sfx } from './audio.js';
import { planDelivery, buildDelivery, sample, simulateHit, ROPE, FIELD_CENTRE } from './ball.js';
import { windows, gradeTiming, resolveShot } from './shot.js';
import { fieldFor, playOut } from './field.js';
import { Match, TEAMS } from './match.js';
import { PhoneLink } from './remote.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pickOne = (a) => a[(Math.random() * a.length) | 0];
const store = {
  get(k, d) { try { const v = localStorage.getItem('gc.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gc.' + k, JSON.stringify(v)); } catch { /* storage off */ } },
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- settings ----------
const S = {
  players: store.get('players', [{ name: 'Player 1', team: 'RTK', hand: 'R' }, { name: 'Player 2', team: 'CCY', hand: 'R' }]),
  overs: store.get('overs', 1), wkts: store.get('wkts', 2), diff: store.get('diff', 'normal'),
  camera: store.get('camera', ''), model: store.get('model', 'full'), sens: store.get('sens', 1),
  offset: store.get('offset', -60), mirror: store.get('mirror', true), tape: store.get('tape', true),
  sound: store.get('sound', true), voice: store.get('voice', true), source: store.get('source', location.hostname.endsWith('github.io') ? 'laptop' : 'phone'),
};
const KB_OFFSET = -25;
const save = () => { for (const k of Object.keys(S)) store.set(k, S[k]); };
const teamOf = (id) => TEAMS.find((t) => t.id === id) || TEAMS[0];

// ---------- systems ----------
const stadium = new Stadium($('gl'));
const tracker = new PoseTracker($('cam'));
const bat = new BatTracker();
const swing = new SwingDetector();
const lab = new MotionLab($('lab'));
const setupLab = new MotionLab($('setupLab'));
const sfx = new Sfx();
const phone = new PhoneLink();
let curBat = bat;

let mode = 'loading';       // loading | menu | setup | play | card
let input = 'keys';         // camera | keys
let match = null;
let G = null;               // the ball in progress
let paused = false, pausedAt = 0;
let timers = [];
let now = performance.now();
let calib = null;           // { samples: [], n }
let labOn = false;
let handsUpSince = 0;
let cardPrimary = null;

const later = (ms, fn) => timers.push({ t: now + ms, fn });

// ---------- screens ----------
function show(id) {
  for (const s of ['loading', 'menu', 'setup', 'card']) $(s).classList.toggle('show', s === id);
}
function card(title, html, buttons) {
  $('cardTitle').textContent = title;
  $('cardBody').innerHTML = html;
  const box = $('cardBtns'); box.innerHTML = '';
  cardPrimary = null;
  buttons.forEach(([label, fn, cls], i) => {
    const b = document.createElement('button');
    b.className = 'btn ' + (cls || (i ? 'ghost' : 'big'));
    b.textContent = label; b.onclick = () => { sfx.click(); fn(); };
    box.appendChild(b);
    if (!i) cardPrimary = fn;
  });
  mode = 'card';
  show('card');
}

// ---------- menu ----------
function buildMenu() {
  document.querySelectorAll('.pcard').forEach((el) => {
    const i = +el.dataset.p, P = S.players[i];
    const name = el.querySelector('.pname');
    name.value = P.name;
    name.oninput = () => { P.name = name.value.trim() || `Player ${i + 1}`; save(); };
    const tb = el.querySelector('.teams');
    tb.innerHTML = TEAMS.map((t) => `<button class="team" data-t="${t.id}" style="--c1:${t.c1};--c2:${t.c2}"><i></i>${esc(t.name)}</button>`).join('');
    tb.onclick = (e) => {
      const b = e.target.closest('.team'); if (!b || b.disabled) return;
      P.team = b.dataset.t; save(); paintMenu();
    };
    el.querySelector('.hand').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      P.hand = b.dataset.h; save(); paintMenu();
    };
  });
  const seg = (id, key, num) => {
    $(id).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S[key] = num ? +b.dataset.v : b.dataset.v; save(); paintMenu(); };
  };
  seg('optOvers', 'overs', true); seg('optWkts', 'wkts', true); seg('optDiff', 'diff', false);
  const bind = (id, key, conv = (v) => v, prop = 'value') => {
    const el = $(id); el[prop] = S[key];
    el.onchange = () => { S[key] = conv(el[prop]); save(); applySettings(key); };
  };
  bind('optModel', 'model'); bind('optSens', 'sens', Number); bind('optOffset', 'offset', Number);
  bind('optMirror', 'mirror', Boolean, 'checked'); bind('optTape', 'tape', Boolean, 'checked');
  bind('optSound', 'sound', Boolean, 'checked'); bind('optVoice', 'voice', Boolean, 'checked');
  $('optCamera').onchange = () => { S.camera = $('optCamera').value; save(); applySettings('camera'); };
  $('btnOffReset').onclick = () => { S.offset = -60; $('optOffset').value = -60; save(); };
  $('btnCam').onclick = () => { sfx.init(); openSetup(); };
  $('btnKeys').onclick = () => { sfx.init(); input = 'keys'; startMatch(); };
  $('btnStart').onclick = () => { sfx.init(); input = 'camera'; startMatch(); };
  $('btnCalib').onclick = () => { sfx.init(); input = 'camera'; startCalibration(); };
  $('btnSetupBack').onclick = () => toMenu();
  $('optSource').onclick = (e) => { const b = e.target.closest('button'); if (!b || b.dataset.v === S.source) return; S.source = b.dataset.v; save(); openSetup(); };
  applySettings();
  paintMenu();
}

function paintMenu() {
  document.querySelectorAll('.pcard').forEach((el) => {
    const i = +el.dataset.p, P = S.players[i], other = S.players[1 - i];
    el.style.setProperty('--pc', teamOf(P.team).c1);
    el.querySelectorAll('.team').forEach((b) => { b.classList.toggle('on', b.dataset.t === P.team); b.disabled = b.dataset.t === other.team; });
    el.querySelectorAll('.hand button').forEach((b) => b.classList.toggle('on', b.dataset.h === P.hand));
  });
  const mark = (id, v) => $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v == v));
  mark('optOvers', S.overs); mark('optWkts', S.wkts); mark('optDiff', S.diff);
}

function applySettings(key) {
  swing.sens = S.sens;
  tracker.mirror = S.mirror; phone.mirror = S.mirror;
  bat.enabled = S.tape;
  sfx.setOn(S.sound); sfx.voice = S.voice;
  if ((key === 'camera' || key === 'model') && tracker.running && !usingPhone()) startCamera().catch(() => {});
}

function toMenu() {
  paused = false; G = null; match = null; calib = null; timers = [];
  $('hud').classList.add('hidden');
  stadium.setView('orbit');
  stadium.bigScreen('GESTURE CRICKET', 'Night Series', '#ffd23f');
  mode = 'menu'; show('menu');
}

// ---------- camera: this laptop's camera, or the phone over Wi-Fi ----------
const usingPhone = () => S.source === 'phone';
const sensorRunning = () => (usingPhone() ? phone.live : tracker.running);
const sensorFps = () => (usingPhone() ? phone.fps : tracker.fps);

async function startCamera() {
  $('setupStatus').textContent = 'Loading body tracker…';
  await tracker.load(S.model);
  $('setupStatus').textContent = 'Starting camera…';
  await tracker.startCamera(S.camera || undefined);
  const cams = await PoseTracker.cameras();
  const sel = $('optCamera');
  sel.innerHTML = '<option value="">Default camera</option>' + cams.map((c, i) => `<option value="${esc(c.deviceId)}">${esc(c.label || 'Camera ' + (i + 1))}</option>`).join('');
  sel.value = cams.some((c) => c.deviceId === S.camera) ? S.camera : '';
}

function roomCode() {
  let c = store.get('room', '');
  if (!/^[A-Z]{4}$/.test(c)) { const L = 'ABCDEFGHJKMNPQRSTUVWXYZ'; c = Array.from({ length: 4 }, () => L[(Math.random() * L.length) | 0]).join(''); store.set('room', c); }
  return c;
}

async function showPairing() {
  const code = roomCode();
  $('pairCode').textContent = code;
  phone.mirror = S.mirror;
  let info = null;
  try { info = await (await fetch('/info', { cache: 'no-store' })).json(); } catch { /* plain static server */ }
  if (!info) {
    $('pairUrl').textContent = 'Phone pairing needs the game running from server.py on your laptop (see README). On this online copy, choose "This device\'s camera" or keyboard mode.';
    $('pairQr').innerHTML = '';
    return;
  }
  phone.connect(code);
  const url = `https://${info.ip}:${info.https}/sensor.html#${code}`;
  $('pairUrl').textContent = url;
  try {
    const q = window.qrcode(0, 'M'); q.addData(url); q.make();
    $('pairQr').innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  } catch { $('pairQr').textContent = ''; }
  $('mirrorUrl').textContent = `https://${info.ip}:${info.https}/`;
}

function paintSource() {
  document.querySelectorAll('#optSource button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.source));
  $('pairPanel').classList.toggle('hidden', !usingPhone());
}

async function openSetup() {
  mode = 'setup'; show('setup');
  $('menuError').textContent = '';
  paintSource();
  if (usingPhone()) {
    tracker.stopCamera();
    $('setupStatus').textContent = 'Waiting for the phone…';
    await showPairing();
    return;
  }
  try {
    if (!tracker.running) await startCamera();
  } catch (e) {
    console.error(e);
    $('setupStatus').textContent = 'Camera not available: ' + (e.message || e.name) + '. Check the browser camera permission, or use keyboard mode.';
  }
}

tracker.onFrame = (f) => {
  if (usingPhone()) return;
  let hands = null, rad = 0;
  if (f.raw) {
    const L = f.raw;
    hands = { x: (L[15].x + L[16].x) / 2, y: (L[15].y + L[16].y) / 2 };
    rad = 2.6 * Math.max(30, Math.hypot((L[11].x + L[12].x) / 2 - (L[23].x + L[24].x) / 2, (L[11].y + L[12].y) / 2 - (L[23].y + L[24].y) / 2));
  }
  if (f.raw) bat.process(tracker.video, f.vw, f.vh, tracker.mirror, hands, rad); else { bat.toe.ok = bat.sh.ok = false; bat.hits = 0; }
  handleFrame(f, bat);
};
phone.onFrame = (f, b) => { if (usingPhone()) handleFrame(f, b); };

function handleFrame(f, b) {
  curBat = b;
  swing.push(f, b);
  if (labOn) lab.push(f, b, swing);
  if (mode === 'setup') setupLab.push(f, b, swing);
  // Both hands above the head for a moment = press the main button on a card (no keyboard needed at the TV).
  if (f.raw && mode === 'card' && cardPrimary) {
    const L = f.raw, up = L[15].y < L[0].y && L[16].y < L[0].y && L[15].v > 0.5 && L[16].v > 0.5;
    if (up) { if (!handsUpSince) handsUpSince = f.t; else if (f.t - handsUpSince > 900) { handsUpSince = 0; const fn = cardPrimary; cardPrimary = null; fn(); } }
    else handsUpSince = 0;
  }
}

swing.onContact = ({ peakT }) => {
  if (!G || G.phase !== 'live' || G.decided || input !== 'camera') return;
  const dt = peakT + S.offset - G.tContact;
  lab.mark(peakT, 'peak', `${dt > 0 ? '+' : ''}${dt | 0} ms`);
  const w = calib ? { edge: 500 } : windows(S.diff);
  if (Math.abs(dt) > w.edge) return;
  G.cand = { peakT, dt };
  if (!calib) { const g = gradeTiming(dt, windows(S.diff)); if (g === 'perfect' || g === 'good') sfx.bat(g === 'perfect' ? 1 : 0.7); else if (g !== 'miss') sfx.edge(); }
};

swing.onSwing = (ev) => {
  if (!G || G.phase !== 'live' || G.decided || input !== 'camera') return;
  const dt = ev.peakT + S.offset - G.tContact;
  const lim = calib ? 500 : windows(S.diff).edge;
  if (Math.abs(dt) > lim) return;     // a twitch or trigger movement, not the shot
  decide(ev, ev.peakT, S.offset, true);
};

// ---------- match flow ----------
function startMatch() {
  calib = null;
  match = new Match({
    players: S.players.map((p) => ({ ...p, teamObj: teamOf(p.team) })),
    overs: S.overs, wickets: S.wkts,
  });
  $('hud').classList.remove('hidden');
  updateBug();
  stadium.bigScreen(`${teamOf(S.players[0].team).id} v ${teamOf(S.players[1].team).id}`, `${S.overs} over${S.overs > 1 ? 's' : ''} a side`, '#ffffff');
  sfx.say(`Welcome to the Night Series. ${match.batter.name} to bat first.`);
  mode = 'play'; show(null);
  nextBall(600);
}

function startCalibration() {
  calib = { samples: [], n: 6 };
  match = null;
  $('hud').classList.remove('hidden');
  updateBug();
  mode = 'play'; show(null);
  nextBall(400);
}

function nextBall(delay = 1400) {
  G = { phase: 'gap' };
  later(delay, () => setupBall());
}

function setupBall() {
  const P = calib ? S.players[0] : match.batter;
  const side = P.hand === 'L' ? -1 : 1;
  const kind = calib ? 'pace' : (match.overNo % 2 === 0 ? 'pace' : 'spin');
  const plan = calib ? { ...planDelivery('pace', 'easy'), kmh: 95, length: 'good', bounceD: 5.5, line: 'middle', lineX: 0, swing: 0, spin: 0, wide: false } : planDelivery(kind, S.diff);
  const field = fieldFor(kind, side);
  const batTeam = teamOf(P.team), bowlTeam = teamOf(calib ? S.players[1].team : match.bowlerSide.team);
  stadium.setupBall(field, side, batTeam, bowlTeam);
  stadium.setView('bat');
  G = { phase: 'wait', since: now, plan, field, side, kind, decided: false, cand: null };
  $('gun').classList.add('hidden');
  updateBug();
}

function startRunup() {
  const dur = G.kind === 'spin' ? 1.5 : 2.3;
  G.releaseScene = stadium.time + dur;
  stadium.startRunup(G.kind, G.releaseScene);
  G.phase = 'runup';
  setPrompt('');
}

function release() {
  const h = stadium.handPos();
  const rel = { x: clamp(h.x, -0.9, 0.2), y: clamp(h.y, 1.95, 2.45), z: clamp(h.z, -20.2, -18.6) };
  G.d = buildDelivery(G.plan, rel, G.side);
  G.tRelease = now;
  G.tContact = now + G.d.contact.t * 1000;
  G.phase = 'live';
  G.bounced = false;
  sfx.release();
  stadium.followThrough();
  $('gunSpeed').textContent = Math.round(G.plan.kmh);
  $('gunInfo').textContent = `${G.kind === 'spin' ? 'Spin' : 'Pace'} · ${{ yorker: 'Yorker', full: 'Full', good: 'Good length', short: 'Short', bouncer: 'Bouncer' }[G.plan.length]}`;
  later(350, () => G && G.d && $('gun').classList.remove('hidden'));
  if (input === 'camera') lab.mark(G.tContact, 'contact', 'ball');
  if (input === 'camera' && usingPhone()) phone.ballComing(G.tContact - now);
}

// sw: swing features (null = no shot offered). offset: ms correction for this input.
function decide(sw, peakT, offset, fromCamera) {
  if (G.decided) return;
  G.decided = true;
  const w = windows(S.diff);
  const dt = sw ? peakT + offset - G.tContact : null;

  if (calib) return calibSample(dt);

  const grade = sw ? gradeTiming(dt, w) : 'miss';
  const shot = sw ? resolveShot(sw, dt, grade, G.d, G.side, w) : { type: 'miss' };
  G.shot = shot; G.dt = dt; G.grade = grade; G.sw = sw;
  if (sw) showTiming(dt, grade, w);
  if (!fromCamera && sw && shot.type !== 'miss') { if (grade === 'perfect' || grade === 'good') sfx.bat(grade === 'perfect' ? 1 : 0.7); else sfx.edge(); }

  if (shot.type === 'miss' || shot.type === 'playedOn') {
    if (G.plan.wide && shot.type === 'miss') return outcomeWide();
    if (shot.type === 'playedOn' || G.d.hitsStumps) return outcomeBowled(shot.type === 'playedOn');
    return outcomeBeaten(!!sw);
  }
  launch(shot);
}

function calibSample(dt) {
  if (dt === null) { banner('NO SWING', 'Swing as the ball reaches you', '#888'); later(1600, () => nextBall(200)); return; }
  const raw = dt - S.offset;
  calib.samples.push(raw);
  banner(`${calib.samples.length} / ${calib.n}`, `${raw > 0 ? '+' : ''}${Math.round(raw)} ms`, 'rgba(127,208,255,.7)');
  if (calib.samples.length < calib.n) { later(1400, () => nextBall(200)); return; }
  const s = [...calib.samples].sort((a, b) => a - b);
  const med = s[s.length >> 1];
  S.offset = Math.round(-med / 5) * 5; save(); $('optOffset').value = S.offset;
  later(1400, () => {
    $('hud').classList.add('hidden');
    card('Timing calibrated', `<p class="big">Offset set to ${S.offset} ms</p><p>Your swings landed between ${Math.round(s[0])} and ${Math.round(s[s.length - 1])} ms of the ball. The game now cancels your delay. Run it again any time from the camera screen.</p>`,
      [['Back to camera setup', () => { calib = null; G = null; openSetup(); }], ['Main menu', toMenu]]);
  });
}

// ---------- outcomes ----------
function outcomeWide() {
  G.phase = 'after';
  banner('WIDE', '+1 run, bowl again', 'rgba(200,200,200,.6)');
  sfx.ooh();
  later(2200, () => finishBall({ wide: true, runs: 0 }));
}

function outcomeBeaten(offered) {
  G.phase = 'after';
  const sub = offered ? (G.grade === 'miss' ? 'Played and missed' : 'Beaten') : 'Left alone';
  later(250, () => { banner('DOT BALL', sub, 'rgba(255,255,255,.4)'); if (offered) sfx.ooh(); if (offered && Math.random() < 0.35) sfx.say(pickOne(['Beaten! Just past the edge.', 'Played and missed.', 'Oh, that was close!'])); });
  later(2400, () => finishBall({ runs: 0, out: null }));
}

function outcomeBowled(playedOn) {
  G.phase = 'bowled';
  const a = G.d.atStumps;
  G.stopAt = { x: a.x, y: a.y, z: -0.02 };
  stadium.hitStumps({ x: a.x, z: 1 });
  sfx.stumps(); sfx.groan();
  stadium.excite = 0.6;
  later(200, () => {
    banner('BOWLED', playedOn ? 'Dragged on to the stumps' : `${Math.round(G.plan.kmh)} km/h · ${G.plan.length === 'yorker' ? 'yorker' : 'through the gate'}`, 'rgba(255,59,74,.8)');
    sfx.say(pickOne(['Bowled him! The stumps are a mess!', 'Clean bowled!', 'Through the gate! Bowled!']));
    stadium.bigScreen('BOWLED!', match.batter.name, '#ff3b4a');
  });
  // slow-motion replay from the stumps camera
  later(1500, () => {
    if (!G) return;
    stadium.resetStumps();
    stadium.setView('stumps');
    G.phase = 'replay'; G.replayStart = now; G.replayHit = false;
  });
  later(4600, () => finishBall({ runs: 0, out: playedOn ? 'played on' : 'bowled' }));
}

function launch(shot) {
  const c = G.d.contact;
  const p0 = { x: c.x, y: clamp(c.y, 0.12, 2), z: c.z };
  const hit = simulateHit(p0, shot.vel);
  const res = playOut(hit, G.field, { x: -1.4, z: -16.8 }, S.diff);
  G.hit = hit; G.res = res; G.phase = 'play';
  G.playStart = now;
  G.skip = clamp((now - G.tContact) / 1000, 0, 0.3);
  G.ballEnd = res.kind === 'caught' || res.kind === 'runs' ? res.at.t : hit.duration;
  G.announced = false;
  stadium.excite = 0.3;
  later(120, () => G && stadium.setView('tv', stadium.ball));
  if (res.fielder !== undefined) {
    const f = res.fielder < 10 ? stadium.fielders[res.fielder] : stadium.bowler;
    const at = res.at;
    const p = f.root.position, d = Math.hypot(at.x - p.x, at.z - p.z);
    const tAvail = Math.max(0.25, at.t - G.skip - 0.3);
    later(300, () => f.runTo(at.x, at.z, clamp(d / tAvail, 2, 9)));
    f.onArrive = () => { f.play('idle'); f.face(0, -10); };
  }
  if (res.runs > 0 && res.kind === 'runs') runBetween(res.runs);
  if (res.kind === 'four' || res.kind === 'six') runBetween(1, true);
  // wagon-wheel distance
  const far = res.kind === 'six' || res.kind === 'four' ? ROPE + 4 : (res.at ? Math.hypot(res.at.x, res.at.z) : 10);
  G.shotInfo = { az: shot.az ?? 0, dist: far };
}

function runBetween(n, jog) {
  const s = stadium.striker, ns = stadium.nonStriker, side = G.side;
  for (let i = 0; i < n; i++) {
    later(450 + i * 3100, () => {
      if (!G || G.phase !== 'play') return;
      const toFar = i % 2 === 0;
      s.runTo(-1.0 * side, toFar ? -19.3 : -0.9, jog ? 3 : 6.3);
      ns.runTo(1.0 * side, toFar ? -0.9 : -19.3, jog ? 3 : 6.3);
    });
  }
}

function announce(res) {
  const shot = G.shot, P = match.batter;
  const timing = `${shot.name} · ${G.grade}`;
  if (res.kind === 'six') {
    const m = Math.round(Math.hypot(G.hit.rope.x, G.hit.rope.z) + (G.hit.carry ? 0 : 6));
    banner('SIX', `${timing} · ${m} m`, 'rgba(160,90,255,.9)');
    sfx.cheer(1.4); stadium.excite = 2.2;
    sfx.say(pickOne(["That's huge! Into the crowd!", 'Gone all the way! Maximum!', "What a strike! That's six!"]));
    stadium.bigScreen('SIX!', P.name, '#b47cff');
  } else if (res.kind === 'four') {
    banner('FOUR', timing, 'rgba(45,108,223,.9)');
    sfx.cheer(1); stadium.excite = 1.4;
    sfx.say(pickOne(['Cracking shot! Four runs!', 'Races away to the boundary!', "Beautifully timed. That's four!"]));
    stadium.bigScreen('FOUR!', P.name, '#7fd0ff');
  } else if (res.kind === 'caught') {
    banner('CAUGHT', `${res.catcher}${res.dive ? ' · diving catch' : ''}`, 'rgba(255,59,74,.8)');
    sfx.groan(); stadium.excite = 0.8;
    sfx.say(pickOne(["Caught! What a take!", 'In the air... and taken!', `Gone! Caught at ${res.catcher.toLowerCase()}.`]));
    stadium.bigScreen('OUT!', `Caught · ${res.catcher}`, '#ff3b4a');
  } else {
    const r = res.runs;
    banner(r === 0 ? 'DOT BALL' : r === 1 ? '1 RUN' : `${r} RUNS`, `${timing}${res.dropped ? ' · dropped!' : ''}`, r ? 'rgba(61,220,132,.6)' : 'rgba(255,255,255,.35)');
    if (res.dropped) { sfx.ooh(); sfx.say('Dropped! That was a chance.'); }
    else if (r >= 2) sfx.cheer(0.4);
    if (shot.name === 'Solid defence' && Math.random() < 0.3) sfx.say('Solid defence.');
  }
}

function finishBall(r) {
  if (!G) return;
  G.phase = 'done';
  if (calib) return;
  const rec = { runs: r.runs || 0, out: r.out || null, wide: !!r.wide };
  if (!r.wide && G.shotInfo) rec.shot = G.shotInfo;
  const prev = match.cur;
  const ev = match.record(rec);
  updateBug(prev);
  if (ev.matchDone) return later(900, showResult);
  if (ev.inningsDone) return later(900, () => showBreak(prev, ev.superOver));
  if (ev.overDone) {
    const runsOver = prev.log.slice(-6).reduce((a, b) => a + (b.runs || 0), 0);
    setPrompt(`End of the over · ${runsOver} run${runsOver === 1 ? '' : 's'}`);
    later(2200, () => setPrompt(''));
    return nextBall(2600);
  }
  nextBall(900);
}

// ---------- per-frame game update ----------
const ballPos = { x: 0, y: 0, z: 0 };
function update() {
  // timers
  if (timers.length) {
    const due = timers.filter((t) => t.t <= now);
    timers = timers.filter((t) => t.t > now);
    for (const t of due) t.fn();
  }
  updateTrackPill();
  if (!G) return;

  if (G.phase === 'wait') {
    const waited = now - G.since;
    if (input === 'keys') { if (waited > 1000) startRunup(); else setPrompt(''); }
    else if (swing.ready && waited > 700) startRunup();
    else setPrompt(!swing.visible ? 'Step into the camera view' : 'Take your stance and hold still');
  } else if (G.phase === 'runup') {
    if (stadium.time >= G.releaseScene) release();
  }

  if (G.phase === 'live' || (G.phase === 'after' && G.d)) {
    const tb = (now - G.tRelease) / 1000;
    sample(G.d, tb, ballPos);
    if (!G.bounced && G.d.bounceT && tb >= G.d.bounceT) { G.bounced = true; sfx.bounce(); }
    let visible = tb < G.d.duration - 0.05 && ballPos.z < 12;
    // Don't let the ball pass through the bat while a swing is under way.
    if (G.phase === 'live' && tb > G.d.contact.t && (G.cand || swing.swing)) visible = false;
    // Don't pass through the stumps before the result is known.
    if (G.d.hitsStumps && tb >= G.d.atStumps.t && !G.decided) { ballPos.x = G.d.atStumps.x; ballPos.y = G.d.atStumps.y; ballPos.z = -0.05; }
    stadium.setBall(ballPos, visible);
    if (G.phase === 'live' && !G.decided) {
      const w = windows(S.diff);
      const lim = calib ? 500 : w.edge;
      const offs = input === 'keys' ? KB_OFFSET : S.offset;
      const deadline = G.tContact + lim + Math.max(0, -offs) + (input === 'camera' ? 380 : 40);
      if (now > deadline) {
        if (G.cand && !calib) decide(fallbackSwing(), G.cand.peakT, S.offset, true);
        else if (G.cand && calib) decide({}, G.cand.peakT, S.offset, true);
        else decide(null, 0, 0, false);
      }
    }
  } else if (G.phase === 'bowled') {
    stadium.setBall(G.stopAt, true);
  } else if (G.phase === 'replay') {
    const a = G.d.atStumps;
    const tb = a.t - 0.6 + (now - G.replayStart) / 1000 * 0.3;
    if (tb < a.t) { sample(G.d, tb, ballPos); stadium.setBall(ballPos, true); }
    else { if (!G.replayHit) { G.replayHit = true; stadium.hitStumps({ x: a.x, z: 1 }); sfx.stumps(); } stadium.setBall({ x: a.x, y: a.y, z: 0.05 }, true); }
  } else if (G.phase === 'play') {
    updatePlay();
  }
}

function fallbackSwing() {
  const s = swing.swing;
  const sp = s ? s.peak.s : 5;
  return { power: clamp((sp - 2.2) / 6.8, 0, 1), upFrac: 0, finishHigh: false, crossBat: false, foot: 'still', defence: false };
}

function updatePlay() {
  const res = G.res, hit = G.hit;
  const tp = (now - G.playStart) / 1000 + G.skip;
  if (tp <= G.ballEnd) {
    sample(hit, tp, ballPos);
    stadium.setBall(ballPos, true);
    if (!G.hitBounce && hit.firstBounce && tp >= hit.firstBounce.t) { G.hitBounce = true; sfx.bounce(); }
  } else if (res.kind === 'caught') {
    const f = res.fielder < 10 ? stadium.fielders[res.fielder] : stadium.bowler;
    const p = f.root.position;
    stadium.setBall({ x: p.x, y: 1.25, z: p.z }, true);
  } else if (res.kind === 'runs') {
    // throw back to the nearer end
    if (!G.throwFrom) {
      const at = res.at;
      const toKeeper = Math.hypot(at.x, at.z) < Math.hypot(at.x, at.z + 20.12);
      G.throwFrom = { x: at.x, y: 1.6, z: at.z }; G.throwTo = { x: 0, y: 0.9, z: toKeeper ? 0.3 : -20.4 };
      G.throwT0 = tp + 0.4; G.throwDur = Math.hypot(at.x - G.throwTo.x, at.z - G.throwTo.z) / 27;
    }
    const u = clamp((tp - G.throwT0) / G.throwDur, 0, 1);
    const a = G.throwFrom, b = G.throwTo, h = G.throwDur * 4;
    stadium.setBall({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u + 4 * h * u * (1 - u) * 0.5, z: a.z + (b.z - a.z) * u }, true);
  } else {
    stadium.setBall(ballPos, tp < hit.duration + 0.5);
  }
  // announcement moment
  if (!G.announced) {
    let when;
    if (res.kind === 'six' || res.kind === 'four') when = hit.rope.t;
    else if (res.kind === 'caught') when = res.at.t;
    else when = Math.max(res.at.t + 0.6, Math.min(res.back ?? 0, res.at.t + 2.5));
    if (tp >= when) {
      G.announced = true;
      announce(res);
      const hold = res.kind === 'six' ? 3600 : res.kind === 'four' ? 3000 : res.kind === 'caught' ? 3000 : 2200;
      later(hold, () => finishBall({ runs: res.kind === 'caught' ? 0 : res.runs, out: res.kind === 'caught' ? 'caught' : null }));
    }
  }
}

// ---------- HUD ----------
let bannerTimer = 0;
function banner(big, sub, glow) {
  $('bannerBig').textContent = big; $('bannerSub').textContent = sub || '';
  $('bannerSub').style.display = sub ? '' : 'none';
  const b = $('banner'); b.style.setProperty('--glow', glow || 'rgba(255,210,63,.6)');
  b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => b.classList.remove('show'), 2300);
}

let timingTimer = 0;
function showTiming(dt, grade, w) {
  const el = $('timing');
  const x = clamp(dt / (w.edge * 1.15), -1, 1);
  const label = grade === 'perfect' ? 'Perfect timing' : grade === 'good' ? 'Good timing' : grade === 'miss' ? (dt < 0 ? 'Far too early' : 'Far too late') : grade === 'early' ? 'Early' : 'Late';
  el.innerHTML = `<span class="lbl">Early</span><div class="meter"><i style="left:${50 + x * 50}%"></i></div><span class="lbl">Late</span>`;
  el.title = '';
  el.classList.add('show');
  $('prompt').textContent = `${label} · ${Math.abs(Math.round(dt))} ms ${dt < 0 ? 'early' : 'late'}`;
  clearTimeout(timingTimer); timingTimer = setTimeout(() => { el.classList.remove('show'); if (G && G.phase !== 'wait') $('prompt').textContent = ''; }, 2600);
}

function setPrompt(t) { if ($('prompt').textContent !== t && !$('timing').classList.contains('show')) $('prompt').textContent = t; }

function updateBug(inn) {
  const root = document.documentElement;
  if (calib) {
    $('bugTeam').textContent = 'CAL'; $('bugName').textContent = 'Timing calibration';
    $('bugScore').textContent = `${calib.samples.length}/${calib.n}`; $('bugOvers').textContent = 'swings'; $('bugOver').innerHTML = ''; $('bugNeed').textContent = 'Swing as the ball reaches you';
    return;
  }
  if (!match) return;
  const c = inn && !match.done && match.cur !== inn ? inn : match.cur;
  const P = match.players[c.bat], T = teamOf(P.team);
  root.style.setProperty('--team', T.c1); root.style.setProperty('--team2', T.c2);
  $('bugTeam').textContent = T.id;
  $('bugName').textContent = P.name;
  $('bugScore').textContent = `${c.runs}/${c.wkts}`;
  $('bugOvers').textContent = `${Math.floor(c.balls / 6)}.${c.balls % 6} (${c.overs})`;
  $('bugOver').innerHTML = c.over.map((b) => `<i class="b${esc(b)}">${b === '0' ? '•' : esc(b)}</i>`).join('');
  const idx = match.innings.indexOf(c);
  if (idx % 2 === 1) {
    const need = match.innings[idx - 1].runs + 1 - c.runs, left = c.overs * 6 - c.balls;
    $('bugNeed').textContent = need > 0 ? `Need ${need} from ${left}` : 'Target reached';
  } else $('bugNeed').textContent = c.balls ? `Run rate ${(c.runs * 6 / c.balls).toFixed(2)}` : `${match.super ? 'Super Over' : 'First innings'}`;
}

function updateTrackPill() {
  const el = $('track');
  if (mode === 'setup') $('setupStatus').textContent = !sensorRunning() ? (usingPhone() ? (phone.phone ? 'Phone connected, starting its camera…' : 'Waiting for the phone… scan the code') : $('setupStatus').textContent) : swing.ready ? 'Ready! Start the match or calibrate.' : swing.visible ? (curBat.reliable ? 'Bat tape found. Now hold your stance.' : 'Tracking you. Hold your stance still.') : 'Step into view: whole body visible';
  if (input !== 'camera') { el.className = 'track'; $('trackText').textContent = 'Keyboard: Space drive · A lofted · P pull/cut · D defend'; return; }
  el.className = 'track' + (swing.ready ? ' ready' : swing.visible ? ' seen' : '');
  const src = usingPhone() ? `Phone · ${Math.round(phone.fps)} fps · ${Math.round(phone.delay)} ms` : `Tracking · ${Math.round(tracker.fps)} fps`;
  $('trackText').textContent = !sensorRunning() ? (usingPhone() ? 'Phone not connected' : 'No camera') : swing.ready ? (usingPhone() ? `Ready · ${src}` : 'Ready') : swing.visible ? src : 'Looking for you';
}

function scoreCardHTML() {
  return `<div class="scores">${match.innings.filter((inn) => inn.balls || inn.log.length || match.done).map((inn) => {
    const i = match.innings.indexOf(inn), P = match.players[inn.bat], T = teamOf(P.team);
    const label = i >= 2 ? 'Super Over' : i === 0 ? 'First innings' : 'Chase';
    return `<div class="sc" style="--c:${T.c1}"><h3>${esc(P.name)} · ${esc(T.name)}</h3><div class="r">${inn.runs}/${inn.wkts}</div>
      <div class="d">${label} · ${Math.floor(inn.balls / 6)}.${inn.balls % 6} overs · 4s: ${inn.fours} · 6s: ${inn.sixes} · dots: ${inn.dots}${inn.extras ? ' · wides: ' + inn.extras : ''}</div>${wagon(inn, P.hand)}</div>`;
  }).join('')}</div>`;
}

function wagon(inn, hand) {
  const s = hand === 'L' ? -1 : 1, k = 52 / (ROPE + 6);
  const lines = inn.shots.map((sh) => {
    const a = sh.az * Math.PI / 180, d = Math.min(sh.dist, ROPE + 6) * k;
    const col = sh.out ? '#ff3b4a' : sh.runs === 6 ? '#b47cff' : sh.runs === 4 ? '#4f8dff' : sh.runs ? '#ffffff' : '#7a8a82';
    return `<line x1="0" y1="8" x2="${(Math.sin(a) * d * s).toFixed(1)}" y2="${(8 - Math.cos(a) * d).toFixed(1)}" stroke="${col}" stroke-width="1.6" stroke-linecap="round"/>`;
  }).join('');
  return `<svg viewBox="-60 -60 120 120" role="img" aria-label="Wagon wheel"><circle r="56" cy="0" fill="#1d5a2c"/><circle r="22" fill="none" stroke="rgba(255,255,255,.25)" stroke-dasharray="2 2"/><rect x="-1.5" y="-6" width="3" height="14" fill="#cdb581"/>${lines}</svg>`;
}

function showBreak(prev, superOver) {
  const next = match.batter, T = teamOf(next.team);
  const need = match.target, balls = match.cur.overs * 6;
  stadium.setView('orbit');
  $('hud').classList.add('hidden');
  stadium.bigScreen(superOver ? 'SUPER OVER' : 'INNINGS BREAK', `${next.name} needs ${need}`, '#ffd23f');
  sfx.say(superOver ? "It's a tie! We're going to a Super Over!" : `${next.name} needs ${need} to win.`);
  card(superOver ? "It's a tie! Super Over" : 'Innings break',
    `<p class="big">${esc(next.name)} (${esc(T.name)}) needs ${need} run${need === 1 ? '' : 's'} from ${balls} balls</p>${scoreCardHTML()}<p class="hint">${esc(next.name)}: take guard. Raise both hands above your head, or press the button, to start.</p>`,
    [['Start the chase', resumePlay], ['Quit to menu', toMenu]]);
}

function resumePlay() {
  mode = 'play'; show(null);
  $('hud').classList.remove('hidden');
  updateBug();
  nextBall(500);
}

function showResult() {
  const r = match.result;
  stadium.setView('orbit');
  $('hud').classList.add('hidden');
  stadium.bigScreen(r.winner === null ? 'TIED!' : 'WINNER', r.winner === null ? '' : match.players[r.winner].name, '#ffd23f');
  stadium.excite = 3; sfx.cheer(1.5);
  sfx.say(r.text + '!');
  card(r.winner === null ? 'Match tied' : `${match.players[r.winner].name} wins!`, `<p class="big">${esc(r.text)}</p>${scoreCardHTML()}`,
    [['Rematch', () => { startMatch(); }], ['Main menu', toMenu]]);
}

// ---------- input ----------
const KEYSHOT = {
  Space: { upFrac: 0, finishHigh: false, crossBat: false, defence: false },
  KeyA: { upFrac: 0.6, finishHigh: true, crossBat: false, defence: false },
  KeyP: { upFrac: 0.1, finishHigh: false, crossBat: true, defence: false },
  KeyD: { upFrac: 0, finishHigh: false, crossBat: false, defence: true },
};
function keyShot(code, shift, t) {
  if (!G || G.phase !== 'live' || G.decided || input !== 'keys') return false;
  const base = KEYSHOT[code]; if (!base) return false;
  decide({ ...base, power: base.defence ? 0.1 : shift ? 1 : 0.82, foot: 'still', speed: 6, path: 3 }, t, KB_OFFSET, false);
  return true;
}

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Escape') { if (mode === 'play') pause(); else if (paused) resume(); else if (mode === 'setup') toMenu(); return; }
  if (e.code === 'KeyL') { labOn = !labOn; $('lab').classList.toggle('hidden', !labOn); return; }
  if (e.code === 'KeyM') { S.sound = !S.sound; $('optSound').checked = S.sound; save(); applySettings(); return; }
  if (e.code === 'KeyF') { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {}); else document.exitFullscreen?.(); return; }
  if (e.code === 'KeyR' && labOn) {
    if (!lab.rec) { lab.startRec(); banner('REC', 'Recording joints (no video)', 'rgba(255,59,74,.7)'); }
    else { const r = lab.stopRec(); if (r) { const a = document.createElement('a'); a.href = r.url; a.download = `swings-${Date.now()}.json`; a.click(); banner('SAVED', `${r.n} frames`, 'rgba(61,220,132,.6)'); } }
    return;
  }
  if (mode === 'play' && keyShot(e.code, e.shiftKey, e.timeStamp)) { e.preventDefault(); return; }
  if (mode === 'card' && (e.code === 'Space' || e.code === 'Enter') && cardPrimary) { e.preventDefault(); const fn = cardPrimary; cardPrimary = null; fn(); }
});
$('gl').addEventListener('pointerdown', (e) => { if (mode === 'play') keyShot('Space', false, e.timeStamp); });

function pause() {
  if (paused) return;
  paused = true; pausedAt = performance.now();
  card('Paused', '<p>Take a breather. Press Esc or raise both hands to carry on.</p>', [['Resume', resume], ['Quit to menu', toMenu]]);
}
function resume() {
  if (!paused) return;
  const d = performance.now() - pausedAt;
  paused = false;
  for (const t of timers) t.t += d;
  if (G) for (const k of ['since', 'tRelease', 'tContact', 'playStart', 'replayStart']) if (typeof G[k] === 'number') G[k] += d;
  if (G && G.cand) G.cand.peakT += d;
  mode = 'play'; show(null);
}

// ---------- main loop ----------
let last = performance.now();
function frame(t) {
  requestAnimationFrame(frame);
  now = t;
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  if (!paused && mode === 'play') update();
  else updateTrackPill();
  stadium.render(paused ? 0 : dt);
  if (labOn) lab.draw(labInfo());
  if (mode === 'setup') setupLab.draw(labInfo());
}

function labInfo() {
  const s = swing.lastSwing;
  return [
    usingPhone() ? `phone ${Math.round(phone.fps)} fps · tracker ${phone.lastMs} ms · capture→laptop ${Math.round(phone.delay)} ms · clock ±${phone.rtt === null ? '?' : (phone.rtt / 2).toFixed(1)} ms` : `pose ${Math.round(tracker.fps)} fps · ${tracker.lastMs.toFixed(1)} ms · ${tracker.delegate || '–'}`,
    `bat tape: ${curBat.reliable ? 'both bands' : curBat.toe.ok || curBat.sh.ok ? 'one band' : 'not seen'} · offset ${S.offset} ms`,
    s ? `last swing: power ${(s.power * 100) | 0}% · ${s.crossBat ? 'cross bat' : 'straight bat'} · ${s.defence ? 'defence' : (s.finishHigh && s.upFrac > 0.1) || s.upFrac > 0.45 ? 'lofted' : 'along ground'}` : 'last swing: –',
    s ? `foot ${s.foot} · up ${(s.upFrac * 100) | 0}% · ${stadium.frameAvg.toFixed(1)} ms/frame${lab.rec ? ' · REC' : ''}` : `${stadium.frameAvg.toFixed(1)} ms/frame · press R to record joints`,
  ];
}

// ---------- boot ----------
async function boot() {
  buildMenu();
  stadium.setView('orbit');
  requestAnimationFrame(frame);
  try {
    await stadium.loadPlayers('assets/player.glb', (l, tot) => {
      const p = tot ? l / tot : 0.5;
      $('loadBar').style.width = `${10 + p * 85}%`;
      $('loadText').textContent = `Players walking out… ${Math.round(p * 100)}%`;
    });
    $('loadBar').style.width = '100%';
    setTimeout(() => { mode = 'menu'; show('menu'); }, 250);
  } catch (e) {
    console.error(e);
    $('loadText').textContent = 'Could not load the players. Run it from a local server (see README).';
  }
}
window.__gc = { get G() { return G; }, get match() { return match; }, stadium, swing, S, phone };
boot();
