// Bowler recorder: reads a bowling video frame by frame with the body tracker, lets you trim it,
// mark the release and smooth it, previews it on the 3D bowler and saves it for the game.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FilesetResolver, PoseLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
import { Athlete, makeBat } from './scene.js';
import { loadAction, saveAction, deleteAction, sampleAction, poseFromJoints, smoothFrames, guessRelease } from './action.js';

const $ = (id) => document.getElementById(id);
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
const STEP = 1 / 30;            // seconds of video between analysed frames
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];

let raw = null;                 // { frames (mm), img (normalised 2D), times }
let clip = null;                // the edited clip (what gets saved)
let frame = 0, playing = false;
let landmarker = null;

// ---------- 3D preview ----------
const cv = $('view3d');
const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0b1424);
const cam = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x203018, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(4, 8, 6); scene.add(sun);
const ground = new THREE.Mesh(new THREE.CircleGeometry(8, 48), new THREE.MeshStandardMaterial({ color: 0x2f7d34, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; scene.add(ground);
const strip = new THREE.Mesh(new THREE.PlaneGeometry(3, 16), new THREE.MeshStandardMaterial({ color: 0xc8b07c, roughness: 0.9 }));
strip.rotation.x = -Math.PI / 2; strip.position.y = 0.002; scene.add(strip);
let bowler = null;
const J = Array.from({ length: 33 }, () => new THREE.Vector3());
let orbit = 0.6;

new GLTFLoader().loadAsync('assets/player.glb').then((g) => {
  const box = new THREE.Box3().setFromObject(g.scene);
  bowler = new Athlete(g.scene, g.animations, 1.8 / (box.max.y - box.min.y));
  bowler.dress('field'); bowler.tint('#f2b705', '#10224a');
  bowler.play('idle');
  scene.add(bowler.root);
});
cv.addEventListener('pointermove', (e) => { if (e.buttons) orbit -= e.movementX * 0.01; });

function size() {
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * devicePixelRatio)) { renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
}

let lastT = performance.now();
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
  size();
  if (playing && clip) {
    frame += dt * clip.fps * 0.5;          // half speed so you can see it
    if (frame > clip.end) frame = clip.start;
    showFrame(Math.floor(frame), false);
  }
  if (bowler) {
    bowler.mixer.update(clip ? 0 : dt);
    if (clip) {
      const tt = (Math.min(Math.max(frame, clip.start), clip.end) - clip.release) / clip.fps;
      if (sampleAction(clip, tt, J)) poseFromJoints(bowler, J, 1);
    }
  }
  cam.position.set(Math.sin(orbit) * 5.5, 1.6, Math.cos(orbit) * 5.5);
  cam.lookAt(0, 1, 0);
  renderer.render(scene, cam);
}
requestAnimationFrame(loop);

// ---------- video in, joints out ----------
const video = $('video'), overlay = $('overlay');
$('file').onchange = () => {
  const f = $('file').files[0]; if (!f) return;
  video.src = URL.createObjectURL(f);
  video.onloadedmetadata = () => { $('analyse').disabled = false; status(`${f.name}: ${video.duration.toFixed(1)} s. Now find the joints.`); };
};

function status(t) { $('status').textContent = t; }
const seek = (t) => new Promise((r) => { video.onseeked = () => r(); video.currentTime = t; });

$('analyse').onclick = async () => {
  $('analyse').disabled = true;
  try {
    if (!landmarker) {
      status('Loading the body tracker…');
      const fs = await FilesetResolver.forVisionTasks(WASM);
      const opts = (delegate) => ({ baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
      try { landmarker = await PoseLandmarker.createFromOptions(fs, opts('GPU')); } catch { landmarker = await PoseLandmarker.createFromOptions(fs, opts('CPU')); }
    }
    const frames = [], img = [], times = [];
    let missing = 0, last = null, lastImg = null;
    const n = Math.floor(video.duration / STEP);
    for (let i = 0; i <= n; i++) {
      const t = Math.min(video.duration - 0.01, i * STEP);
      await seek(t);
      const res = landmarker.detectForVideo(video, Math.round(t * 1000) + 1 + i);
      const W = res.worldLandmarks?.[0], L = res.landmarks?.[0];
      if (W && L) {
        last = W.flatMap((p) => [Math.round(p.x * 1000), Math.round(p.y * 1000), Math.round(p.z * 1000)]);
        lastImg = L.flatMap((p) => [+p.x.toFixed(4), +p.y.toFixed(4)]);
      } else missing++;
      if (last) { frames.push(last); img.push(lastImg); times.push(t); }
      $('prog').style.width = `${(i / n) * 100}%`;
      if (i % 5 === 0) status(`Reading frame ${i} of ${n}…`);
    }
    if (!frames.length) { status('No person found in this video. Film in good light with the whole body in view.'); return; }
    raw = { frames, img, times };
    status(`Found the bowler in ${frames.length - missing} of ${n + 1} frames. Check the release frame, then save.`);
    rebuild(true);
  } catch (e) {
    console.error(e); status('Could not read the video: ' + (e.message || e));
  } finally { $('analyse').disabled = false; }
};

// Rebuilds the clip from the raw frames and the current settings.
function rebuild(fresh) {
  if (!raw) return;
  const slow = +$('slow').value;
  const prev = clip;
  clip = {
    v: 1, kind: $('kind').value, view: $('view').value, mirror: $('mirror').checked,
    fps: Math.round(30 * slow), frames: smoothFrames(raw.frames, +$('smooth').value),
    start: 0, end: raw.frames.length - 1, release: 0,
  };
  if (fresh || !prev) {
    clip.release = guessRelease(clip);
    clip.start = Math.max(0, clip.release - Math.round(1.1 * clip.fps));
    clip.end = Math.min(clip.frames.length - 1, clip.release + Math.round(0.9 * clip.fps));
  } else { clip.start = prev.start; clip.end = prev.end; clip.release = prev.release; }
  const s = $('scrub'); s.max = clip.frames.length - 1; s.disabled = false;
  for (const id of ['setStart', 'setRelease', 'setEnd', 'save', 'download']) $(id).disabled = false;
  frame = clip.release;
  showFrame(clip.release, true);
  paintMarks();
}
for (const id of ['view', 'kind', 'mirror', 'smooth', 'slow']) $(id).onchange = () => rebuild(false);

function paintMarks() {
  const n = Math.max(1, clip.frames.length - 1);
  $('marks').innerHTML = [[clip.start, 'var(--green)'], [clip.end, 'var(--green)'], [clip.release, 'var(--gold)']]
    .map(([f, c]) => `<i style="left:${(f / n) * 100}%;background:${c}"></i>`).join('');
}

async function showFrame(f, seekVideo = true) {
  if (!raw) return;
  f = Math.max(0, Math.min(raw.frames.length - 1, f));
  if (!playing) frame = f;
  $('scrub').value = f;
  const rel = clip ? ((f - clip.release) / clip.fps * 1000) | 0 : 0;
  $('fr').textContent = `frame ${f} · ${rel >= 0 ? '+' : ''}${rel} ms from release`;
  if (seekVideo || playing) video.currentTime = raw.times[f];
  drawOverlay(f);
}

function drawOverlay(f) {
  const ctx = overlay.getContext('2d');
  const W = overlay.width = overlay.clientWidth * devicePixelRatio, H = overlay.height = overlay.clientHeight * devicePixelRatio;
  ctx.clearRect(0, 0, W, H);
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const k = Math.min(W / vw, H / vh), ox = (W - vw * k) / 2, oy = (H - vh * k) / 2;
  const P = raw.img[f]; if (!P) return;
  const pt = (i) => [ox + P[i * 2] * vw * k, oy + P[i * 2 + 1] * vh * k];
  ctx.lineWidth = 3 * devicePixelRatio; ctx.strokeStyle = f === clip?.release ? '#ffd23f' : '#3ddc84';
  for (const [a, b] of BONES) { const p = pt(a), q = pt(b); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
}

$('scrub').oninput = () => { playing = false; $('play').textContent = 'Play'; showFrame(+$('scrub').value); };
$('play').onclick = () => { if (!clip) return; playing = !playing; $('play').textContent = playing ? 'Pause' : 'Play'; if (playing) frame = clip.start; };
$('setStart').onclick = () => { clip.start = Math.min(+$('scrub').value, clip.release); paintMarks(); };
$('setEnd').onclick = () => { clip.end = Math.max(+$('scrub').value, clip.release); paintMarks(); };
$('setRelease').onclick = () => { clip.release = +$('scrub').value; clip.start = Math.min(clip.start, clip.release); clip.end = Math.max(clip.end, clip.release); paintMarks(); showFrame(clip.release, false); };
window.addEventListener('keydown', (e) => {
  if (!raw || e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') { e.preventDefault(); playing = false; showFrame(+$('scrub').value + (e.code === 'ArrowRight' ? 1 : -1)); }
});

// ---------- save / load ----------
function trimmed() {
  // keep only the trimmed part, so the saved action is small
  const c = { ...clip, frames: clip.frames.slice(clip.start, clip.end + 1) };
  c.release -= clip.start; c.end = clip.end - clip.start; c.start = 0;
  c.name = $('file').files[0]?.name || c.name || 'Recorded action';
  return c;
}
$('save').onclick = () => {
  try { saveAction(trimmed()); status(`Saved. The game's ${clip.kind === 'pace' ? 'pace bowlers' : 'spinners'} now bowl with this action.`); paintSaved(); }
  catch (e) { status('Could not save: ' + e.message); }
};
$('download').onclick = () => {
  const blob = new Blob([JSON.stringify(trimmed())], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `bowling-action-${clip.kind}.json`; a.click();
};
$('load').onchange = async () => {
  const f = $('load').files[0]; if (!f) return;
  try {
    const c = JSON.parse(await f.text());
    if (!c.frames?.length || c.frames[0].length !== 99) throw new Error('not an action file');
    raw = { frames: c.frames, img: c.frames.map(() => null), times: c.frames.map((_, i) => i / c.fps) };
    clip = c; $('kind').value = c.kind; $('view').value = c.view; $('mirror').checked = !!c.mirror;
    const s = $('scrub'); s.max = c.frames.length - 1; s.disabled = false;
    for (const id of ['setStart', 'setRelease', 'setEnd', 'save', 'download']) $(id).disabled = false;
    frame = c.release; showFrame(c.release, false); paintMarks();
    status(`Loaded ${c.name || f.name}. Save it to use it in the game.`);
  } catch (e) { status('That file is not a bowling action: ' + e.message); }
};

function paintSaved() {
  const box = $('saved'); box.innerHTML = '';
  for (const kind of ['pace', 'spin']) {
    const c = loadAction(kind);
    const span = document.createElement('span');
    span.textContent = `${kind === 'pace' ? 'Pace' : 'Spin'}: ${c ? (c.name || 'recorded action') : 'built-in action'}`;
    box.appendChild(span);
    if (c) {
      const b = document.createElement('button'); b.className = 'btn tiny'; b.textContent = 'Use built-in';
      b.onclick = () => { deleteAction(kind); paintSaved(); };
      box.appendChild(b);
    }
  }
}
paintSaved();
