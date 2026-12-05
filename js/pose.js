// Camera + MediaPipe Pose. Runs once per camera frame (requestVideoFrameCallback),
// separate from the 60 fps render loop, and stamps every result with the frame's
// capture time so swing timing never depends on how fast the screen draws.
import { FilesetResolver, PoseLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MODELS = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

class LowPass {
  constructor() { this.y = null; }
  f(x, a) { this.y = this.y === null ? x : a * x + (1 - a) * this.y; return this.y; }
}

// One-Euro filter: steady when still, responsive when moving fast. Used for display only;
// the swing detector reads the raw points so the filter can't shift the timing.
export class OneEuro {
  constructor(minCutoff = 1.4, beta = 0.015, dCutoff = 1.0) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; this.reset(); }
  reset() { this.x = new LowPass(); this.dx = new LowPass(); this.t = null; }
  alpha(c, dt) { const tau = 1 / (2 * Math.PI * c); return 1 / (1 + tau / dt); }
  filter(v, t) {
    if (this.t === null) { this.t = t; this.dx.f(0, 1); return this.x.f(v, 1); }
    const dt = Math.max(1e-3, t - this.t); this.t = t;
    const ed = this.dx.f((v - this.x.y) / dt, this.alpha(this.dCutoff, dt));
    return this.x.f(v, this.alpha(this.minCutoff + this.beta * Math.abs(ed), dt));
  }
}

export class PoseTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.model = null;
    this.stream = null;
    this.mirror = true;
    this.onFrame = null;      // ({ t, raw, smooth, vw, vh }) per camera frame
    this.lastTs = 0;
    this.lastMs = 0;
    this.fps = 0;
    this._fpsT = 0; this._fpsN = 0;
    this.filters = Array.from({ length: 33 }, () => ({ x: new OneEuro(), y: new OneEuro() }));
    this.raw = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
    this.smooth = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
    // 3D joints in metres around the hips (x right, y down, z away from the camera): gives
    // the swing's direction towards or away from the camera, which a flat image can't.
    this.world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    this.running = false;
  }

  async load(model = 'full') {
    if (this.landmarker && this.model === model) return;
    if (this.landmarker) { this.landmarker.close(); this.landmarker = null; }
    const fileset = await FilesetResolver.forVisionTasks(WASM);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MODELS[model] || MODELS.full, delegate },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { this.landmarker = await PoseLandmarker.createFromOptions(fileset, opts('GPU')); this.delegate = 'GPU'; }
    catch (e) { console.warn('GPU delegate failed, using CPU', e); this.landmarker = await PoseLandmarker.createFromOptions(fileset, opts('CPU')); this.delegate = 'CPU'; }
    this.model = model;
  }

  static async cameras() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); }
    catch { return []; }
  }

  async startCamera(deviceId, facing = 'user') {
    this.stopCamera();
    const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } };
    if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: facing };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    const v = this.video;
    v.muted = true; v.playsInline = true; v.srcObject = this.stream;
    await v.play();
    if (v.readyState < 2) await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
    for (const f of this.filters) { f.x.reset(); f.y.reset(); }
    this.running = true;
    this._schedule();
  }

  stopCamera() {
    this.running = false;
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
  }

  get size() { return { w: this.video.videoWidth || 1280, h: this.video.videoHeight || 720 }; }

  _schedule() {
    if (!this.running) return;
    const v = this.video;
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback((now, meta) => { this._frame(meta.captureTime || meta.expectedDisplayTime || now); this._schedule(); });
    else requestAnimationFrame((now) => { this._frame(now); this._schedule(); });
  }

  _frame(capture) {
    const v = this.video;
    if (!this.landmarker || v.readyState < 2 || !v.videoWidth) return;
    const ts = Math.max(capture, this.lastTs + 0.5);
    this.lastTs = ts;
    let res;
    const t0 = performance.now();
    try { res = this.landmarker.detectForVideo(v, ts); } catch (e) { console.warn(e); return; }
    this.lastMs = performance.now() - t0;
    this._fpsN++;
    if (t0 - this._fpsT > 1000) { this.fps = this._fpsN * 1000 / (t0 - this._fpsT); this._fpsN = 0; this._fpsT = t0; }
    const L = res && res.landmarks && res.landmarks[0];
    const vw = v.videoWidth, vh = v.videoHeight, t = ts / 1000;
    if (!L) { for (const f of this.filters) { f.x.reset(); f.y.reset(); } this.onFrame?.({ t: ts, raw: null, smooth: null, vw, vh }); return; }
    for (let i = 0; i < 33; i++) {
      const p = L[i];
      let x = p.x * vw; if (this.mirror) x = vw - x;
      const r = this.raw[i]; r.x = x; r.y = p.y * vh; r.v = p.visibility ?? 1;
      const s = this.smooth[i]; s.x = this.filters[i].x.filter(r.x, t); s.y = this.filters[i].y.filter(r.y, t); s.v = r.v;
    }
    const W = res.worldLandmarks && res.worldLandmarks[0];
    if (W) for (let i = 0; i < 33; i++) { const w = this.world[i]; w.x = W[i].x; w.y = W[i].y; w.z = W[i].z; }
    this.onFrame?.({ t: ts, raw: this.raw, smooth: this.smooth, world: W ? this.world : null, vw, vh });
  }
}
