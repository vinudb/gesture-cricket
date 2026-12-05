// Gesture Cricket: game flow, menus, HUD and the glue between tracking and the stadium.
import { Stadium } from './scene.js';
import { PoseTracker } from './pose.js';
import { BatTracker } from './bat.js';
import { SwingDetector } from './swing.js';
import { MotionLab } from './lab.js';
import { Sfx } from './audio.js';
import { planDelivery, buildDelivery, sample, simulateHit, ROPE, FIELD_CENTRE, BOWLERS, BOWLER_ORDER, VARIATION_LABEL } from './ball.js';
import { windows, gradeTiming, resolveShot } from './shot.js';
import { fieldFor, playOut } from './field.js';
import { Match, TEAMS } from './match.js';
import { PhoneLink } from './remote.js';
import { loadAction } from './action.js';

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
  overs: store.get('overs', 1), wkts: store.get('wkts', 2), diff: store.get('diff', 'normal'), bowl: store.get('bowl', 'ball'), crowd: store.get('crowd', 'six'), voiceName: store.get('voiceName', ''),
  camera: store.get('camera', ''), model: store.get('model', 'full'), sens: store.get('sens', 1),
  offset: store.get('offset', -60), mirror: store.get('mirror', true), tape: store.get('tape', true),
  sound: store.get('sound', true), voice: store.get('voice', true), replays: store.get('replays', true),
  nets: store.get('nets', { type: 'mix', length: '', line: '' }), source: store.get('source', location.hostname.endsWith('github.io') ? 'laptop' : 'phone'),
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
let nets = null;            // nets practice: { balls, runs, ... }
let challenge = null;       // the challenge being played
let freeHit = false;        // next ball is a free hit (after a no-ball)
let tutorial = null;        // camera tutorial step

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
  seg('optOvers', 'overs', true); seg('optWkts', 'wkts', true); seg('optDiff', 'diff', false); seg('optBowl', 'bowl', false);
  const bind = (id, key, conv = (v) => v, prop = 'value') => {
    const el = $(id); el[prop] = S[key];
    el.onchange = () => { S[key] = conv(el[prop]); save(); applySettings(key); };
  };
  bind('optModel', 'model'); bind('optSens', 'sens', Number); bind('optOffset', 'offset', Number);
  bind('optMirror', 'mirror', Boolean, 'checked'); bind('optTape', 'tape', Boolean, 'checked');
  bind('optSound', 'sound', Boolean, 'checked'); bind('optCrowd', 'crowd'); bind('optReplays', 'replays', Boolean, 'checked'); bind('optVoice', 'voice', Boolean, 'checked');
  const vs = $('optVoiceName');
  const fillVoices = () => {
    const list = sfx.voices();
    vs.innerHTML = '<option value="">Best available (auto)</option>' + list.map((v) => `<option value="${esc(v.name)}">${esc(v.name)} · ${esc(v.lang)}</option>`).join('');
    vs.value = list.some((v) => v.name === S.voiceName) ? S.voiceName : '';
  };
  fillVoices();
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = fillVoices;
  vs.onchange = () => { S.voiceName = vs.value; save(); applySettings(); sfx.init(); sfx.say("What a shot! That's gone all the way!", 2); };
  $('optCamera').onchange = () => { S.camera = $('optCamera').value; save(); applySettings('camera'); };
  $('btnOffReset').onclick = () => { S.offset = -60; $('optOffset').value = -60; save(); };
  $('btnCam').onclick = () => { sfx.init(); afterSetup = null; openSetup(); };
  $('btnKeys').onclick = () => { sfx.init(); input = 'keys'; startMatch(); };
  $('btnStart').onclick = () => { sfx.init(); input = 'camera'; tutorial = null; paintTutorial(); (afterSetup || startMatch)(); afterSetup = null; };
  $('btnCalib').onclick = () => { sfx.init(); input = 'camera'; startCalibration(); };
  $('btnSetupBack').onclick = () => { tutorial = null; paintTutorial(); toMenu(); };
  $('btnTut').onclick = () => { sfx.init(); startTutorial(); };
  $('btnNets').onclick = () => { sfx.init(); netsCard(); };
  $('btnChal').onclick = () => { sfx.init(); challengesCard(); };
  $('btnRecords').onclick = () => { sfx.init(); recordsCard(); };
  $('btnHow').onclick = () => { sfx.init(); howCard(); };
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
  mark('optOvers', S.overs); mark('optWkts', S.wkts); mark('optDiff', S.diff); mark('optBowl', S.bowl);
}

function applySettings(key) {
  swing.sens = S.sens;
  tracker.mirror = S.mirror; phone.mirror = S.mirror;
  bat.enabled = S.tape;
  sfx.setOn(S.sound); sfx.voice = S.voice; sfx.voiceName = S.voiceName; sfx.setCrowd(S.crowd);
  if ((key === 'camera' || key === 'model') && tracker.running && !usingPhone()) startCamera().catch(() => {});
}

let afterSetup = null;      // what "Start" on the camera screen begins (match, nets or a challenge)

function toMenu() {
  if (stadium.replay) stadium.stopReplay(false);
  $('replayTag').classList.add('hidden');
  paused = false; G = null; match = null; calib = null; timers = []; nets = null; challenge = null; freeHit = false;
  stadium.keyBat(false);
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
  if (f.raw && mode === 'play' && stadium.replay) {
    const L = f.raw, up = L[15].y < L[0].y && L[16].y < L[0].y && L[15].v > 0.5 && L[16].v > 0.5;
    if (up) { if (!handsUpSince) handsUpSince = f.t; else if (f.t - handsUpSince > 600) { handsUpSince = 0; stadium.stopReplay(false); } } else handsUpSince = 0;
  }
  if (f.raw && mode === 'setup' && tutorial && TUT[tutorial.i]?.hands) {
    const L = f.raw, up = L[15].y < L[0].y && L[16].y < L[0].y && L[15].v > 0.5 && L[16].v > 0.5;
    if (up) { if (!handsUpSince) handsUpSince = f.t; else if (f.t - handsUpSince > 900) { handsUpSince = 0; tutNext('That works on every card between balls.'); } } else handsUpSince = 0;
  }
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
  if (mode === 'setup' && tutorial) return tutSwing(ev);
  if (!G || G.phase !== 'live' || G.decided || input !== 'camera') return;
  const dt = ev.peakT + S.offset - G.tContact;
  const lim = calib ? 500 : windows(S.diff).edge;
  if (Math.abs(dt) > lim) return;     // a twitch or trigger movement, not the shot
  decide(ev, ev.peakT, S.offset, true);
};

// ---------- match flow ----------
function startMatch() {
  calib = null; G0.lastType = null; nets = null; challenge = null; freeHit = false;
  stadium.keyBat(input === 'keys'); aimStep = 2;
  match = new Match({
    players: S.players.map((p) => ({ ...p, teamObj: teamOf(p.team) })),
    overs: S.overs, wickets: S.wkts,
  });
  $('hud').classList.remove('hidden');
  updateBug();
  stadium.bigScreen(`${teamOf(S.players[0].team).id} v ${teamOf(S.players[1].team).id}`, `${S.overs} over${S.overs > 1 ? 's' : ''} a side`, '#ffffff');
  sfx.say(`Welcome to the Night Series! What a crowd we have here tonight! ${match.batter.name} to bat first.`, 1);
  mode = 'play'; show(null);
  nextBall(600);
}

// ---------- nets practice: endless balls, no wickets, pick the bowling ----------
function startNets() {
  calib = null; match = null; challenge = null; freeHit = false; G0.lastType = null;
  stadium.keyBat(input === 'keys'); aimStep = 2;
  nets = { balls: 0, runs: 0, fours: 0, sixes: 0, outs: 0, perfect: 0, streak: 0, best: 0 };
  $('hud').classList.remove('hidden');
  updateBug();
  stadium.bigScreen('NETS', 'Practice session', '#7fd0ff');
  mode = 'play'; show(null);
  nextBall(600);
}

// ---------- challenges: one innings, one goal ----------
const CHALLENGES = [
  { id: 'last-over', name: 'Last-over thriller', text: '12 runs off the final over against the quicks.', overs: 1, wkts: 2, bowl: 'pace', goal: { type: 'runs', n: 12 } },
  { id: 'spin-test', name: 'Read the spin', text: '10 off an over of leg spin and googlies, one wicket.', overs: 1, wkts: 1, bowl: 'leg', goal: { type: 'runs', n: 10 } },
  { id: 'six-machine', name: 'Six machine', text: 'Clear the rope twice in one over.', overs: 1, wkts: 3, bowl: 'ball', goal: { type: 'sixes', n: 2 } },
  { id: 'yorkers', name: 'Survive the yorkers', text: 'Last six balls from the fast bowler. Don\'t get out.', overs: 1, wkts: 1, bowl: 'fast', goal: { type: 'survive' } },
  { id: 'boundary-rush', name: 'Boundary rush', text: 'Four boundaries in two overs, three wickets.', overs: 2, wkts: 3, bowl: 'over', goal: { type: 'boundaries', n: 4 } },
  { id: 'big-chase', name: 'The big chase', text: '30 off two overs against everyone, two wickets.', overs: 2, wkts: 2, bowl: 'ball', goal: { type: 'runs', n: 30 } },
];

function startChallenge(ch) {
  calib = null; nets = null; freeHit = false; G0.lastType = null;
  challenge = ch;
  stadium.keyBat(input === 'keys'); aimStep = 2;
  const P = S.players[0], cpu = TEAMS.find((t) => t.id !== P.team);
  match = new Match({ players: [{ ...P, teamObj: teamOf(P.team) }, { name: cpu.name, team: cpu.id, hand: 'R', teamObj: cpu }], overs: ch.overs, wickets: ch.wkts, goal: ch.goal });
  $('hud').classList.remove('hidden');
  updateBug();
  stadium.bigScreen('CHALLENGE', ch.name, '#ffd23f');
  sfx.say(`${ch.name}! ${ch.text}`, 1);
  mode = 'play'; show(null);
  nextBall(900);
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

// Which kind of bowler bowls this ball (menu: change every ball, every over, pace only or spin only).
const G0 = { lastType: null };
function bowlerType() {
  const m = nets ? (S.nets.type === 'mix' ? 'ball' : S.nets.type) : challenge ? challenge.bowl : S.bowl;
  if (BOWLERS[m]) return m;
  if (m === 'leg') return 'legspin';
  const o = match ? match.overNo + match.cur.bat : 0;
  if (m === 'pace') return o % 2 ? 'medium' : 'fast';
  if (m === 'spin') return o % 2 ? 'legspin' : 'offspin';
  if (m === 'over') return BOWLER_ORDER[o % 4];
  // every ball: never the same type twice in a row
  let t; do t = pickOne(BOWLER_ORDER); while (t === G0.lastType);
  return t;
}

function setupBall() {
  const P = calib || nets ? S.players[0] : match.batter;
  const side = P.hand === 'L' ? -1 : 1;
  const type = calib ? 'medium' : bowlerType();
  const opts = nets ? { length: S.nets.length || undefined, line: S.nets.line || undefined } : {};
  let plan = calib ? { ...planDelivery('medium', 'easy'), kmh: 95, length: 'good', bounceD: 5.5, line: 'middle', lineX: 0, swing: 0, spin: 0, skid: false, variation: 'stock', wide: false, noBall: false } : planDelivery(type, S.diff, opts);
  if (challenge?.id === 'yorkers') plan = planDelivery(type, S.diff, { length: 'yorker' });
  if (nets || freeHit) plan.noBall = false;
  const kind = plan.kind;
  swing.side = side;
  if (!calib && (!G0.lastType || G0.lastType !== type)) {
    G0.lastType = type;
    stadium.bigScreen(BOWLERS[type].label.toUpperCase(), 'Into the attack', '#ffd23f');
    if (match && (S.bowl !== 'ball' ? match.cur.balls > 0 : Math.random() < 0.35)) later(300, () => sfx.say(pickOne([`${BOWLERS[type].label} now.`, `Change of bowling. ${BOWLERS[type].label}.`, `Here comes some ${BOWLERS[type].label.toLowerCase()}.`]), 0));
  }
  const pp = isPowerplay();
  const field = fieldFor(kind, side, pp);
  const batTeam = teamOf(P.team), bowlTeam = teamOf(calib || nets ? S.players[1].team : match.bowlerSide.team);
  stadium.setupBall(field, side, batTeam, bowlTeam);
  stadium.setView('bat');
  stadium.tapeStart();
  G = { phase: 'wait', since: now, plan, field, side, kind, type, decided: false, cand: null, freeHit };
  $('gun').classList.add('hidden');
  updateBug();
  if (freeHit) { banner('FREE HIT', "You can't be bowled or caught", 'rgba(255,138,0,.8)'); if (Math.random() < 0.6) speak(LINES.freeHit, 1); }
  else if (pp && match.cur.balls === 0 && !G0.ppSaid) { G0.ppSaid = true; setPrompt('Powerplay: only two fielders in the deep'); later(2500, () => setPrompt('')); }
}

// Powerplay in 5- and 10-over games: the first over (5 overs) or first two (10 overs).
function isPowerplay() {
  if (!match || match.goal || match.super || match.cur.overs < 5) return false;
  return match.overNo < (match.cur.overs >= 10 ? 2 : 1);
}
const safeBall = () => G && (G.freeHit || G.plan?.noBall);

function startRunup() {
  const dur = G.kind === 'spin' ? 1.5 : G.type === 'medium' ? 1.9 : 2.3;
  G.releaseScene = stadium.time + dur;
  stadium.startRunup(G.kind, G.releaseScene, loadAction(G.kind));
  G.phase = 'runup';
  setPrompt('');
}

function release() {
  const h = stadium.handPos();
  const rel = { x: clamp(h.x, -0.9, 0.2), y: clamp(h.y, 1.95, 2.45), z: clamp(h.z, -20.2, -18.6) };
  G.d = buildDelivery(G.plan, rel, G.side);
  G.tRelease = now;
  G.tContact = now + G.d.contact.t * 1000;
  G.relScene = stadium.time;
  G.phase = 'live';
  if (G.plan.noBall) later(250, () => { if (G && !G.decided) { setPrompt('No ball!'); sfx.say('No ball!', 1); } });
  G.bounced = false;
  sfx.release();
  stadium.followThrough();
  $('gunSpeed').textContent = Math.round(G.plan.kmh);
  const vl = VARIATION_LABEL[G.plan.variation] || '';
  const ll = { yorker: 'Yorker', full: 'Full', good: 'Good length', short: 'Short', bouncer: 'Bouncer' }[G.plan.length];
  $('gunInfo').textContent = [BOWLERS[G.type]?.label || 'Pace', vl && vl !== ll ? vl : '', ll, G.plan.noBall ? 'No ball' : '', G.freeHit ? 'Free hit' : ''].filter(Boolean).join(' · ');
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
  later(250, () => { banner('DOT BALL', sub, 'rgba(255,255,255,.4)'); if (offered) sfx.ooh(); if (offered && Math.random() < 0.5) speak(LINES.beaten, 1); });
  later(2400, () => finishBall({ runs: 0, out: null }));
}

function outcomeBowled(playedOn) {
  G.phase = 'bowled';
  const safe = safeBall();
  const a = G.d.atStumps;
  G.stopAt = { x: a.x, y: a.y, z: -0.02 };
  stadium.hitStumps({ x: a.x, z: 1 });
  sfx.stumps(); sfx.groan();
  stadium.excite = 0.6;
  later(200, () => {
    if (safe) { banner('BOWLED', `…but it's a ${G.freeHit ? 'free hit' : 'no-ball'}! Not out`, 'rgba(255,138,0,.8)'); speak(LINES.reprieve, 2); return; }
    banner('BOWLED', playedOn ? 'Dragged on to the stumps' : `${Math.round(G.plan.kmh)} km/h · ${G.plan.length === 'yorker' ? 'yorker' : 'through the gate'}`, 'rgba(255,59,74,.8)');
    speak(LINES.bowled, 2);
    stadium.bigScreen('BOWLED!', batterName(), '#ff3b4a');
  });
  later(1700, () => replayThen('bowled', () => finishBall({ runs: 0, out: safe || nets ? null : playedOn ? 'played on' : 'bowled', bowled: true })));
}

const batterName = () => (match ? match.batter.name : S.players[0].name);

// Slow-motion replay from other cameras, then carry on. Space, a click or both hands up skips it.
function replayThen(kind, done) {
  if (!S.replays || !G || G.relScene === undefined) return done();
  const c = G.relScene + G.d.contact.t;
  let segs;
  if (kind === 'bowled') { const a = G.relScene + G.d.atStumps.t; segs = [{ from: a - 0.9, to: a + 0.9, speed: 0.3, view: 'stumps' }, { from: a - 1.2, to: a + 0.6, speed: 0.45, view: 'tele' }]; }
  else {
    const flight = kind === 'caught' ? G.res.at.t + 0.7 : Math.min(G.hit.rope?.t ?? 3, 3.4) + 0.4;
    segs = [{ from: c - 0.9, to: c + 0.5, speed: 0.35, view: Math.random() < 0.5 ? 'front' : 'tele' }, { from: c + 0.05, to: c + flight, speed: 0.8, view: kind === 'caught' && G.res.at && Math.hypot(G.res.at.x, G.res.at.z) < 20 ? 'wide' : 'tv' }];
  }
  G.phase = 'replay';
  $('replayTag').classList.remove('hidden');
  stadium.startReplay(segs, () => { $('replayTag').classList.add('hidden'); if (G) done(); });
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
  moveFielders(res, hit);
  if (res.runs > 0 && res.kind === 'runs') runBetween(res.runs);
  if (res.kind === 'four' || res.kind === 'six') runBetween(1, true);
  // wagon-wheel distance
  const far = res.kind === 'six' || res.kind === 'four' ? ROPE + 4 : (res.at ? Math.hypot(res.at.x, res.at.z) : 10);
  G.shotInfo = { az: shot.az ?? 0, dist: far };
}

// Everyone reacts to the shot: the fielder who gets there sprints (and dives if it's tight),
// two more back up or chase it to the rope, the keeper and bowler go to the stumps for the throw.
function moveFielders(res, hit) {
  const all = [...stadium.fielders, stadium.bowler];
  const skip = G.skip;
  const ms = (t) => Math.max(0, (t - skip) * 1000);
  const n = hit.pts.length / 4;
  const end = res.kind === 'four' || res.kind === 'six' ? hit.rope : res.at || { x: hit.pts[(n - 1) * 4 + 1], z: hit.pts[(n - 1) * 4 + 3] };
  const main = res.fielder !== undefined ? all[res.fielder] : null;
  if (main) {
    const at = res.at, p = main.root.position, d = Math.hypot(at.x - p.x, at.z - p.z);
    const react = 0.22;
    const tAvail = Math.max(0.25, at.t - react - (res.dive ? 0.25 : 0));
    later(ms(react), () => {
      if (!G || G.res !== res) return;
      main.runTo(at.x, at.z, clamp(d / tAvail, 4.5, 8.5));
      main.onArrive = () => { main.play(main === stadium.fielders[0] ? 'sneak_pose' : 'idle', 0.15); main.face(at.x, at.z - 3); };
    });
    if (res.dive) later(ms(at.t - 0.28), () => { if (G && G.res === res) { main.face(at.x, at.z); main.startDive(); } });
    if (res.kind === 'caught') later(ms(at.t + (res.dive ? 1.6 : 0.4)), () => { if (G && G.res === res) { main.stand(); main.play('agree', 0.2); } });
    if (res.kind === 'runs') {
      const toKeeper = Math.hypot(at.x, at.z) < Math.hypot(at.x, at.z + 20.12);
      later(ms(at.t + (res.dive ? 0.9 : 0.25)), () => { if (G && G.res === res) stadium.throwBall(main, 0, toKeeper ? 0.3 : -20.4); });
    }
  }
  // Two nearest others chase or back up, stopping short of the ball.
  const others = all.map((f, i) => ({ f, i, d: Math.hypot(end.x - f.root.position.x, end.z - f.root.position.z) }))
    .filter((o) => o.f !== main && o.i !== 0 && o.f !== stadium.bowler).sort((a, b) => a.d - b.d).slice(0, 2);
  others.forEach((o, k) => {
    const p = o.f.root.position;
    const stop = res.kind === 'six' ? 6 : 2.5 + k * 2;
    const dx = end.x - p.x, dz = end.z - p.z, dd = Math.hypot(dx, dz);
    if (dd < stop + 1) return;
    const tx = p.x + dx / dd * (dd - stop), tz = p.z + dz / dd * (dd - stop);
    later(250 + k * 120, () => {
      if (!G || G.res !== res) return;
      o.f.runTo(tx, tz, res.kind === 'six' ? 4 : 7.2);
      o.f.onArrive = () => { o.f.play('idle', 0.2); o.f.face(end.x, end.z); };
    });
  });
  // Keeper up to the stumps, bowler to his, ready for the return.
  const keeper = stadium.fielders[0];
  if (keeper !== main && res.kind !== 'six') later(400, () => { if (G && G.res === res) { keeper.runTo(0.05, 0.75, 5.5); keeper.onArrive = () => { keeper.play('sneak_pose', 0.2); keeper.face(end.x, end.z); }; } });
  if (stadium.bowler !== main && res.kind === 'runs') later(500, () => { if (G && G.res === res) { stadium.bowler.runTo(-0.3, -20.9, 5); stadium.bowler.onArrive = () => { stadium.bowler.play('idle'); stadium.bowler.face(end.x, end.z); }; } });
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

// ---------- commentary ----------
const shotWord = (n) => (n || 'shot').replace(/^Lofted /, '').toLowerCase();
const LINES = {
  six: (sh, m) => [
    `Oh, that's HUGE! ${m} metres! Into the crowd!`,
    `He's picked the length and launched it! Six!`,
    `That is out of here! What a strike! Maximum!`,
    `Up, up and away! That's gone miles! Six runs!`,
    `Oh my word! Clean as a whistle! Six!`,
    `Massive! The ${shotWord(sh.name)} goes all the way!`,
  ],
  four: (sh) => [
    `Cracking ${shotWord(sh.name)}! Four!`,
    `Shot! Races away to the fence! Four runs!`,
    `Timed to perfection! Nobody's stopping that! Four!`,
    `What a shot! Pierces the gap! Boundary!`,
    `That's in the gap, and it's four!`,
    `Gorgeous ${shotWord(sh.name)}! The fielder just watched it go!`,
  ],
  caught: (res) => [
    `In the air... and taken! Caught at ${res.catcher.toLowerCase()}!`,
    `Gone! Straight down the fielder's throat!`,
    `Caught! What a take!`,
    res.dive ? `Oh, what a catch! Full length dive! Brilliant!` : `Safe hands! He's out!`,
  ],
  bowled: [`Bowled him! The stumps are a mess!`, `Clean bowled! Timber!`, `Through the gate! Bowled!`, `Oh, he's knocked him over! What a delivery!`],
  beaten: [`Beaten! Just past the edge!`, `Played and missed!`, `Oh, that was close! Lovely bowling!`, `Too good! Whistled past the bat!`],
  dropped: [`Dropped! Oh, he's put it down!`, `That's a chance, and it's gone down!`],
  runs: (r, sh) => r >= 3 ? [`Great running! They come back for three!`, `Three runs! Excellent between the wickets!`] : r === 2 ? [`Good running! They'll get two.`, `Pushed into the gap, and back for two!`, `Two more! Lovely placement.`] : [`Just a single.`, `Nudged away for one.`, `Quick single!`, `Rotates the strike.`],
  defence: [`Solid defence.`, `Blocked. Good, compact technique.`, `Dead bat. Nothing doing.`],
  freeHit: [`Free hit coming up! Swing away!`, `It's a free hit! Nothing to lose here!`, `Free hit! The crowd wants a big one!`],
  reprieve: [`Oh, but it doesn't count! He survives!`, `Out? No! Not on this ball! What a let-off!`],
  chWon: [`Challenge complete! Brilliant batting!`, `He's done it! Mission accomplished!`],
  chLost: [`So close! Not this time.`, `Oh, he's fallen short! Have another go!`],
};
function speak(lines, level) { sfx.say(pickOne(lines), level); }

function announce(res) {
  const shot = G.shot, P = { name: batterName() };
  const safe = safeBall();
  const timing = `${shot.name} · ${G.grade}`;
  if (res.kind === 'six') {
    const m = Math.round(Math.hypot(G.hit.rope.x, G.hit.rope.z) + (G.hit.carry ? 0 : 6));
    G.sixM = m;
    banner('SIX', `${timing} · ${m} m`, 'rgba(160,90,255,.9)');
    sfx.cheer(1.6, true); stadium.excite = 2.2;
    stadium.fireworks(Math.atan2(G.hit.rope.x, FIELD_CENTRE.z - G.hit.rope.z));
    speak(LINES.six(shot, m), 2);
    stadium.bigScreen('SIX!', P.name, '#b47cff');
  } else if (res.kind === 'four') {
    banner('FOUR', timing, 'rgba(45,108,223,.9)');
    sfx.cheer(1); stadium.excite = 1.4;
    speak(LINES.four(shot), 2);
    stadium.bigScreen('FOUR!', P.name, '#7fd0ff');
  } else if (res.kind === 'caught') {
    if (safe) { banner('CAUGHT', `…but it's a ${G.freeHit ? 'free hit' : 'no-ball'}! Not out`, 'rgba(255,138,0,.8)'); speak(LINES.reprieve, 2); return; }
    banner('CAUGHT', `${res.catcher}${res.dive ? ' · diving catch' : ''}`, 'rgba(255,59,74,.8)');
    sfx.groan(); stadium.excite = 0.8;
    speak(LINES.caught(res), 2);
    stadium.bigScreen('OUT!', `Caught · ${res.catcher}`, '#ff3b4a');
  } else {
    const r = res.runs;
    banner(r === 0 ? 'DOT BALL' : r === 1 ? '1 RUN' : `${r} RUNS`, `${timing}${res.dropped ? ' · dropped!' : ''}`, r ? 'rgba(61,220,132,.6)' : 'rgba(255,255,255,.35)');
    if (res.dropped) { sfx.ooh(); speak(LINES.dropped, 2); }
    else if (r >= 2) { sfx.cheer(0.4); speak(LINES.runs(r, shot), 1); }
    else if (shot.name === 'Solid defence') { if (Math.random() < 0.4) speak(LINES.defence, 0); }
    else if (r === 1 && Math.random() < 0.5) speak(LINES.runs(1, shot), 0);
  }
}

function finishBall(r) {
  if (!G) return;
  G.phase = 'done';
  stadium.tapeStop();
  if (calib) return;
  const noBall = !!G.plan.noBall && !r.wide;
  if (!r.wide) freeHit = noBall;          // a wide keeps the free hit for the next ball
  const perfect = G.grade === 'perfect';
  if (G.sixM) noteRecord('bigSix', G.sixM, batterName());
  if (nets) {
    if (!r.wide) {
      nets.balls++; nets.runs += r.runs || 0;
      if (r.runs === 4) nets.fours++; if (r.runs === 6) nets.sixes++;
      if (r.bowled || r.caught) nets.outs++;
      nets.streak = perfect ? nets.streak + 1 : 0; nets.best = Math.max(nets.best, nets.streak);
      if (perfect) nets.perfect++;
      noteRecord('netsStreak', nets.best, S.players[0].name);
    }
    updateBug();
    return nextBall(900);
  }
  const rec = { runs: r.runs || 0, out: r.out || null, wide: !!r.wide, noBall, perfect, six: G.sixM || 0 };
  if (!r.wide && G.shotInfo) rec.shot = G.shotInfo;
  const prev = match.cur;
  const ev = match.record(rec);
  updateBug(prev);
  if (noBall) later(400, () => { setPrompt('No ball · free hit next'); later(2000, () => setPrompt('')); });
  if (ev.inningsDone && !match.goal) noteInnings(prev, match.players[prev.bat].name);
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
      G.throwT0 = Math.max(tp, at.t + (res.dive ? 1.2 : 0.55)); G.throwDur = Math.hypot(at.x - G.throwTo.x, at.z - G.throwTo.z) / 27;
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
      const fin = () => finishBall({ runs: res.kind === 'caught' ? 0 : res.runs, out: res.kind === 'caught' && !safeBall() && !nets ? 'caught' : null, caught: res.kind === 'caught' });
      if (res.kind === 'six' || res.kind === 'four' || res.kind === 'caught') later(hold * 0.7, () => replayThen(res.kind, fin));
      else later(hold, fin);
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
  if (nets) {
    $('bugTeam').textContent = 'NETS'; $('bugName').textContent = S.players[0].name;
    $('bugScore').textContent = `${nets.runs}`; $('bugOvers').textContent = `${nets.balls} ball${nets.balls === 1 ? '' : 's'}`;
    $('bugOver').innerHTML = '';
    $('bugNeed').textContent = `4s ${nets.fours} · 6s ${nets.sixes} · perfect ${nets.perfect} · best streak ${nets.best}${nets.outs ? ` · out ${nets.outs}` : ''}`;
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
  if (match.goal) {
    const g = match.goal, left = Math.max(0, match.goalLeft), balls = c.overs * 6 - c.balls;
    $('bugNeed').textContent = g.type === 'runs' ? `Need ${left} from ${balls}` : g.type === 'sixes' ? `${left} more six${left === 1 ? '' : 'es'} · ${balls} balls` : g.type === 'boundaries' ? `${left} more boundar${left === 1 ? 'y' : 'ies'} · ${balls} balls` : `Survive ${balls} more`;
    sfx.setTension(g.type === 'runs' && balls ? clamp(left / balls / 2, 0, 1) : 0.3);
  } else if (idx % 2 === 1) {
    const need = match.innings[idx - 1].runs + 1 - c.runs, left = c.overs * 6 - c.balls;
    $('bugNeed').textContent = need > 0 ? `Need ${need} from ${left}` : 'Target reached';
    sfx.setTension(left ? clamp(need / left / 2.2, 0, 1) : 0);
  } else $('bugNeed').textContent = (isPowerplay() ? 'Powerplay · ' : '') + (c.balls ? `Run rate ${(c.runs * 6 / c.balls).toFixed(2)}` : `${match.super ? 'Super Over' : 'First innings'}`);
}

function updateTrackPill() {
  paintAim();
  tutTick();
  const el = $('track');
  if (mode === 'setup') $('setupStatus').textContent = !sensorRunning() ? (usingPhone() ? (phone.phone ? 'Phone connected, starting its camera…' : 'Waiting for the phone… scan the code') : $('setupStatus').textContent) : swing.ready ? 'Ready! Start the match or calibrate.' : swing.visible ? (curBat.reliable ? 'Bat tape found. Now hold your stance.' : 'Tracking you. Hold your stance still.') : 'Step into view: whole body visible';
  if (input !== 'camera') { el.className = 'track'; $('trackText').textContent = stadium.replay ? 'Replay · Space to skip' : 'Keyboard: ← → aim · Space hit along the ground · A hit in the air · P pull/cut · D defend'; return; }
  el.className = 'track' + (swing.ready ? ' ready' : swing.visible ? ' seen' : '');
  const src = usingPhone() ? `Phone · ${Math.round(phone.fps)} fps · ${Math.round(phone.delay)} ms` : `Tracking · ${Math.round(tracker.fps)} fps`;
  $('trackText').textContent = !sensorRunning() ? (usingPhone() ? 'Phone not connected' : 'No camera') : swing.ready ? (usingPhone() ? `Ready · ${src}` : 'Ready') : swing.visible ? src : 'Looking for you';
}

function scoreCardHTML() {
  return `<div class="scores">${match.innings.filter((inn) => inn.balls || inn.log.length || match.done).map((inn) => {
    const i = match.innings.indexOf(inn), P = match.players[inn.bat], T = teamOf(P.team);
    const label = match.goal ? 'Challenge' : i >= 2 ? 'Super Over' : i === 0 ? 'First innings' : 'Chase';
    const sr = inn.faced ? Math.round(inn.batRuns * 100 / inn.faced) : 0;
    const wd = inn.extras - inn.nb;
    return `<div class="sc" style="--c:${T.c1}"><h3>${esc(P.name)} · ${esc(T.name)}</h3><div class="r">${inn.runs}/${inn.wkts}</div>
      <div class="d">${label} · ${Math.floor(inn.balls / 6)}.${inn.balls % 6} overs · ${inn.batRuns} off ${inn.faced} (SR ${sr})</div>
      <div class="d">4s ${inn.fours} · 6s ${inn.sixes} · dots ${inn.dots} · perfect ${inn.perfect}${inn.longest ? ` · longest six ${inn.longest} m` : ''}${inn.extras ? ` · extras ${inn.extras} (wd ${wd}, nb ${inn.nb})` : ''}</div>
      <div class="viz">${wagon(inn, P.hand)}${manhattan(inn)}</div></div>`;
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

// Runs per over as bars (wickets marked), like the TV graphic.
function manhattan(inn) {
  const per = [...inn.overs_];
  const done = per.reduce((a, b) => a + b, 0);
  if (inn.balls % 6 || (!per.length && inn.balls)) per.push(inn.runs - done);
  if (!per.length) return '';
  const wk = []; let b = 0;
  for (const l of inn.log) { if (l.wide || l.noBall) continue; if (l.out) wk.push(Math.floor(b / 6)); b++; }
  const max = Math.max(12, ...per), w = 100 / Math.max(per.length, 5);
  const bars = per.map((v, i) => `<rect x="${(i * w + w * 0.15).toFixed(1)}" y="${(60 - v / max * 52).toFixed(1)}" width="${(w * 0.7).toFixed(1)}" height="${(v / max * 52).toFixed(1)}" rx="1.5" fill="var(--c,#ffd23f)"/><text x="${(i * w + w / 2).toFixed(1)}" y="68" text-anchor="middle">${i + 1}</text>${wk.filter((o) => o === i).map((_, k) => `<circle cx="${(i * w + w / 2).toFixed(1)}" cy="${(54 - v / max * 52 - k * 6).toFixed(1)}" r="2.4" fill="#ff3b4a"/>`).join('')}`).join('');
  return `<svg class="mh" viewBox="0 0 100 70" role="img" aria-label="Runs per over">${bars}</svg>`;
}

function showBreak(prev, superOver) {
  const next = match.batter, T = teamOf(next.team);
  const need = match.target, balls = match.cur.overs * 6;
  stadium.setView('orbit');
  $('hud').classList.add('hidden');
  const lead = need === null ? `${next.name} bats first in the Super Over: one over, two wickets` : `${next.name} needs ${need} run${need === 1 ? '' : 's'} from ${balls} balls`;
  stadium.bigScreen(superOver ? 'SUPER OVER' : 'INNINGS BREAK', need === null ? `${next.name} to bat` : `${next.name} needs ${need}`, '#ffd23f');
  sfx.say(superOver ? "It's a tie! We're going to a Super Over!" : `${next.name} needs ${need} to win.`);
  card(superOver ? "It's a tie! Super Over" : 'Innings break',
    `<p class="big">${esc(lead)} (${esc(T.name)})</p>${scoreCardHTML()}<p class="hint">${esc(next.name)}: take guard. Raise both hands above your head, or press the button, to start.</p>`,
    [[need === null ? 'Start the Super Over' : 'Start the chase', resumePlay], ['Quit to menu', toMenu]]);
}

function resumePlay() {
  mode = 'play'; show(null);
  $('hud').classList.remove('hidden');
  updateBug();
  nextBall(500);
}

function showResult() {
  const r = match.result;
  if (match.goal) return showChallengeResult();
  noteRecord('matches', 1, null);
  if (r.winner !== null) noteWin(match.players[r.winner].name);
  const pm = match.potm();
  stadium.setView('orbit');
  $('hud').classList.add('hidden');
  stadium.bigScreen(r.winner === null ? 'TIED!' : 'WINNER', r.winner === null ? '' : match.players[r.winner].name, '#ffd23f');
  stadium.excite = 3; sfx.cheer(1.5, true);
  sfx.say(r.text + '! What a game of cricket!', 2);
  stadium.fireworks(0, 10); later(1500, () => stadium.fireworks(Math.PI, 8));
  const potm = pm ? `<p class="potm">Player of the match: <b>${esc(pm.player.name)}</b></p>` : '';
  card(r.winner === null ? 'Match tied' : `${match.players[r.winner].name} wins!`, `<p class="big">${esc(r.text)}</p>${potm}${scoreCardHTML()}`,
    [['Rematch', () => { startMatch(); }], ['Main menu', toMenu]]);
}

function showChallengeResult() {
  const won = !match.result.lost, ch = challenge;
  stadium.setView('orbit');
  $('hud').classList.add('hidden');
  const inn = match.innings[0];
  if (won) {
    const done = store.get('chDone', {}); done[ch.id] = Math.max(done[ch.id] || 0, 1 + (inn.wkts === 0 ? 1 : 0) + (inn.balls < ch.overs * 6 ? 1 : 0)); store.set('chDone', done);
    stadium.excite = 3; sfx.cheer(1.5, true); stadium.fireworks(0, 9);
  }
  stadium.bigScreen(won ? 'DONE IT!' : 'SO CLOSE', ch.name, won ? '#3ddc84' : '#ff3b4a');
  speak(won ? LINES.chWon : LINES.chLost, 2);
  const stars = won ? store.get('chDone', {})[ch.id] : 0;
  card(won ? 'Challenge complete!' : 'Challenge failed', `<p class="big">${esc(ch.name)}${won ? ` · ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}` : ''}</p><p>${esc(ch.text)}</p>${won ? '<p class="hint">Three stars: finish without losing a wicket, with balls to spare.</p>' : ''}${scoreCardHTML()}`,
    [['Try again', () => startChallenge(ch)], ['Challenges', challengesCard], ['Main menu', toMenu]]);
}

// ---------- records kept on this device ----------
function noteRecord(key, v, name) {
  const R = store.get('records', {});
  if (key === 'matches') R.matches = (R.matches || 0) + 1;
  else if (v > 0 && (!R[key] || v > R[key].v)) R[key] = { v, name, at: Date.now() };
  store.set('records', R);
}
function noteInnings(inn, name) {
  noteRecord('bestScore', inn.runs, name);
  noteRecord('mostSixes', inn.sixes, name);
  if (inn.faced >= 6) noteRecord('bestSR', Math.round(inn.batRuns * 100 / inn.faced), name);
}
function noteWin(name) { const R = store.get('records', {}); R.wins = R.wins || {}; R.wins[name] = (R.wins[name] || 0) + 1; store.set('records', R); }

function recordsCard() {
  const R = store.get('records', {}), done = store.get('chDone', {});
  const row = (label, rec, unit = '') => `<tr><td>${label}</td><td>${rec ? `<b>${rec.v}${unit}</b> · ${esc(rec.name || '')}` : '–'}</td></tr>`;
  const wins = Object.entries(R.wins || {}).sort((a, b) => b[1] - a[1]).map(([n, w]) => `${esc(n)} ${w}`).join(' · ') || '–';
  const stars = CHALLENGES.reduce((a, c) => a + (done[c.id] || 0), 0);
  card('Records', `<table class="rec-t">${row('Highest innings', R.bestScore)}${row('Most sixes in an innings', R.mostSixes)}${row('Biggest six', R.bigSix, ' m')}${row('Best strike rate (6+ balls)', R.bestSR)}${row('Longest perfect-timing streak in the nets', R.netsStreak)}
    <tr><td>Matches played</td><td><b>${R.matches || 0}</b></td></tr><tr><td>Wins</td><td>${wins}</td></tr><tr><td>Challenge stars</td><td><b>${stars}</b> of ${CHALLENGES.length * 3}</td></tr></table>
    <p class="hint">Kept in this browser on this computer.</p>`,
    [['Back', toMenu], ['Clear records', () => { store.set('records', {}); store.set('chDone', {}); recordsCard(); }, 'tiny']]);
}

function chooseInput(start) {
  card('Camera or keyboard?', '<p>Play this with your body in front of the camera, or try it with the keyboard.</p>',
    [['Camera', () => { afterSetup = start; show(null); openSetup(); }], ['Keyboard', () => { input = 'keys'; start(); }], ['Back', toMenu]]);
}

function challengesCard() {
  const done = store.get('chDone', {});
  card('Challenges', `<div class="chal">${CHALLENGES.map((c, i) => `<button class="ch" data-i="${i}"><b>${esc(c.name)}</b><span>${esc(c.text)}</span><em>${'★'.repeat(done[c.id] || 0)}${'☆'.repeat(3 - (done[c.id] || 0))}</em></button>`).join('')}</div>
    <p class="hint">${esc(S.players[0].name)} bats. Bowling: ${esc(S.diff)}.</p>`, [['Back', toMenu]]);
  $('cardBody').querySelectorAll('.ch').forEach((b) => { b.onclick = () => { sfx.click(); const ch = CHALLENGES[+b.dataset.i]; chooseInput(() => startChallenge(ch)); }; });
}

function netsCard() {
  const N = S.nets;
  const seg = (key, opts) => `<div class="seg" data-k="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${N[key] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  card('Nets practice', `<p>Face as many balls as you like. No wickets, no overs: just your timing.</p>
    <div class="opts nets">
      <div class="opt"><span>Bowler</span>${seg('type', [['mix', 'Mix'], ['fast', 'Fast'], ['medium', 'Medium'], ['offspin', 'Off spin'], ['legspin', 'Leg spin']])}</div>
      <div class="opt"><span>Length</span>${seg('length', [['', 'Any'], ['yorker', 'Yorker'], ['full', 'Full'], ['good', 'Good'], ['short', 'Short']])}</div>
      <div class="opt"><span>Line</span>${seg('line', [['', 'Any'], ['outsideOff', 'Outside off'], ['off', 'Off stump'], ['middle', 'Middle'], ['leg', 'Leg']])}</div>
    </div><p class="hint">Esc to stop.</p>`,
    [['Camera', () => { afterSetup = startNets; show(null); openSetup(); }], ['Keyboard', () => { input = 'keys'; startNets(); }], ['Back', toMenu]]);
  $('cardBody').querySelectorAll('.seg').forEach((g) => { g.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; N[g.dataset.k] = b.dataset.v; save(); g.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); }; });
}

function howCard() {
  card('How to play', `<div class="how">
    <div><h3>With the camera</h3><ol>
      <li>Camera at waist height, 2.5 to 3 m away. Stand side-on, the TV where the bowler is.</li>
      <li>Hold your stance still until the skeleton turns green: the bowler runs in.</li>
      <li>Swing as the ball reaches you. <b>Timing</b> decides how sweetly you hit it, the <b>way your bat travels</b> decides where it goes.</li>
      <li>Finish with your hands <b>above your head</b> to hit it in the air. Finish at shoulder height to keep it down.</li>
      <li>Hands at chest height and a flat bat plays a <b>pull</b> or <b>cut</b>. A small soft push is <b>defence</b>.</li>
      <li>Between balls, raise both hands above your head to press the button on screen (or skip a replay).</li>
    </ol><p class="hint">First time? Run the <b>Tutorial</b> and <b>Calibrate timing</b> on the camera screen.</p></div>
    <div><h3>With the keyboard</h3><ol>
      <li><b>←</b> <b>→</b> move the aim (shown bottom left), <b>↑</b> back to straight.</li>
      <li>As the ball arrives: <b>Space</b> along the ground, <b>A</b> in the air, <b>P</b> pull or cut, <b>D</b> defend. Hold <b>Shift</b> for full power.</li>
      <li><b>Space</b> skips a replay. <b>Esc</b> pauses.</li>
    </ol>
    <h3>Rules</h3><ol><li>A no-ball gives a run and a <b>free hit</b>: you can't be bowled or caught off it.</li><li>5- and 10-over games start with a <b>powerplay</b>: only two fielders in the deep.</li><li>A tie goes to a <b>Super Over</b>.</li></ol></div></div>`,
    [['Got it', toMenu]]);
}

// ---------- tutorial: "show me your stance" ----------
const TUT = [
  { say: 'Step back until your whole body is in the picture, bat and feet too.', check: () => swing.visible, hold: 800 },
  { say: 'Take your stance: side-on, bat down by your back foot, and hold still until the skeleton turns green.', check: () => swing.ready },
  { say: 'Play a straight drive: swing through towards the TV and finish at shoulder height.', swing: (e) => !e.crossBat && !e.defence && !((e.finishHigh && e.upFrac > 0.1) || e.upFrac > 0.45), tip: 'Keep it along the ground: finish at shoulder height, not above your head.' },
  { say: 'Now hit one in the air: swing from low to high and finish with your hands above your head.', swing: (e) => (e.finishHigh && e.upFrac > 0.1) || e.upFrac > 0.45, tip: 'Finish higher: hands above your head.' },
  { say: 'Pull shot: meet the ball at chest height with a flat bat, across your body.', swing: (e) => e.crossBat, tip: 'Bring your hands up to chest height and swing flat, across the line.' },
  { say: 'Defence: a small, soft push towards the TV.', swing: (e) => e.defence, tip: 'Smaller and softer: just a short push.' },
  { say: 'Last one: raise both hands above your head and hold them there. That presses buttons on the screen.', hands: true },
];

function startTutorial() {
  if (!sensorRunning()) { $('setupStatus').textContent = 'Connect the camera first, then start the tutorial.'; return; }
  tutorial = { i: 0, since: 0, msg: '' };
  paintTutorial();
  sfx.say(TUT[0].say, 0);
}
function tutNext(msg) {
  tutorial.i++; tutorial.since = 0; tutorial.msg = msg || '';
  if (tutorial.i >= TUT.length) {
    tutorial.msg = "You're ready! Run Calibrate timing next, so the game knows your delay.";
    sfx.say("Well played! You're ready for the middle.", 1);
  } else sfx.say((msg ? msg + ' ' : '') + TUT[tutorial.i].say, 0);
  paintTutorial();
}
function tutSwing(e) {
  const st = TUT[tutorial.i]; if (!st?.swing) return;
  const where = e.dirAz === null ? 'straight' : aimName(e.dirAz).toLowerCase();
  const fb = `Power ${Math.round(e.power * 100)}%, towards ${where}.`;
  if (st.swing(e)) tutNext(`Good! ${fb}`);
  else { tutorial.msg = `${fb} ${st.tip} Take your stance and try again.`; paintTutorial(); }
}
function tutTick() {
  if (!tutorial || mode !== 'setup') return;
  const st = TUT[tutorial.i]; if (!st?.check) return;
  if (st.check()) { if (!tutorial.since) tutorial.since = now; else if (now - tutorial.since > (st.hold || 300)) tutNext('Good.'); }
  else tutorial.since = 0;
}
function paintTutorial() {
  const el = $('tut'); if (!el) return;
  el.classList.toggle('hidden', !tutorial);
  if (!tutorial) return;
  const done = tutorial.i >= TUT.length;
  el.innerHTML = `<span>Tutorial · ${done ? 'done' : `step ${tutorial.i + 1} of ${TUT.length}`}</span><b>${esc(done ? 'All done' : TUT[tutorial.i].say)}</b>${tutorial.msg ? `<em>${esc(tutorial.msg)}</em>` : ''}`;
}

// ---------- input ----------
const KEYSHOT = {
  Space: { upFrac: 0, finishHigh: false, crossBat: false, defence: false },
  KeyA: { upFrac: 0.6, finishHigh: true, crossBat: false, defence: false },
  KeyP: { upFrac: 0.1, finishHigh: false, crossBat: true, defence: false },
  KeyD: { upFrac: 0, finishHigh: false, crossBat: false, defence: true },
};
// Keyboard aiming: ← and → move the aim one step around the field (screen left / right) and it
// stays there until you change it. ↑ resets to straight. The aim dial at the bottom shows where.
const AIMS = [-80, -38, 0, 38, 80];   // the gaps: square, mid-wicket/cover, straight (+ = screen right for a right-hander)
let aimStep = 2;
function aimAz() { return AIMS[aimStep] * (G ? G.side : 1); }   // in shot terms: + off side
function aimName(az) {
  const a = Math.abs(az), off = az > 0;
  return a < 12 ? 'Straight' : a < 60 ? (off ? 'Cover' : 'Mid-wicket') : (off ? 'Point' : 'Square leg');
}
function paintAim() {
  const el = $('aim'); if (!el) return;
  el.classList.toggle('hidden', !(mode === 'play' && input === 'keys' && !calib));
  const scr = AIMS[aimStep];
  el.querySelector('.needle').style.transform = `rotate(${scr}deg)`;
  el.querySelector('b').textContent = aimName(aimAz());
}
function keyShot(code, shift, t) {
  if (!G || G.phase !== 'live' || G.decided || input !== 'keys') return false;
  const base = KEYSHOT[code]; if (!base) return false;
  decide({ ...base, dirAz: aimAz(), power: base.defence ? 0.1 : shift ? 1 : 0.82, foot: 'still', speed: 6, path: 3 }, t, KB_OFFSET, false);
  stadium.keySwing(aimAz(), base);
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
  if (mode === 'play' && input === 'keys' && /^Arrow(Left|Right|Up)$/.test(e.code)) {
    e.preventDefault();
    aimStep = e.code === 'ArrowUp' ? 2 : Math.max(0, Math.min(AIMS.length - 1, aimStep + (e.code === 'ArrowRight' ? 1 : -1)));
    paintAim(); return;
  }
  if (mode === 'play' && stadium.replay && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); stadium.stopReplay(false); return; }
  if (mode === 'play' && keyShot(e.code, e.shiftKey, e.timeStamp)) { e.preventDefault(); return; }
  if (mode === 'card' && (e.code === 'Space' || e.code === 'Enter') && cardPrimary) { e.preventDefault(); const fn = cardPrimary; cardPrimary = null; fn(); }
});
$('gl').addEventListener('pointerdown', (e) => { if (mode === 'play') { if (stadium.replay) stadium.stopReplay(false); else keyShot('Space', false, e.timeStamp); } });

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
  if (!paused && mode === 'play') { update(); if (input === 'camera') stadium.setLiveBat(swing.live); }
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
