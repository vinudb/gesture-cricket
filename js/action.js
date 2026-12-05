// Recorded bowling actions: 3D joints from a phone video (MediaPipe world landmarks), cleaned up
// in the recorder and replayed on the 3D bowler by turning each limb to match.
import * as THREE from 'three';

// A clip: { v: 1, kind: 'pace'|'spin', fps, view: 'front'|'right'|'left', mirror, release, start, end,
//           frames: [[x,y,z × 33] in mm, MediaPipe world axes: x right, y down, z away from the camera]] }
const KEY = (kind) => `gc.action.${kind}`;
export function loadAction(kind) {
  try { const c = JSON.parse(localStorage.getItem(KEY(kind)) || 'null'); return c && c.frames?.length ? c : null; } catch { return null; }
}
export function saveAction(clip) { localStorage.setItem(KEY(clip.kind), JSON.stringify(clip)); }
export function deleteAction(kind) { localStorage.removeItem(KEY(kind)); }

const VIEW_ROT = { front: 0, right: -Math.PI / 2, left: Math.PI / 2 };
// MediaPipe pairs to swap when mirroring a left-arm action into a right-arm one (or back).
const SWAP = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];

// Joint i of frame f as a point in the bowler's own frame (metres, y up, facing +z, its left at +x).
function jointsOf(clip, f, out) {
  const fr = clip.frames[f], a = VIEW_ROT[clip.view] || 0, ca = Math.cos(a), sa = Math.sin(a);
  for (let i = 0; i < 33; i++) {
    // front-on camera: image right is the bowler's left (+x), y down → up, z away → behind the bowler
    const x = fr[i * 3] / 1000, y = -fr[i * 3 + 1] / 1000, z = -fr[i * 3 + 2] / 1000;
    out[i].set(x * ca + z * sa, y, -x * sa + z * ca);
  }
  if (clip.mirror) {
    for (const p of out) p.x = -p.x;
    for (const [i, j] of SWAP) { const t = out[i].clone(); out[i].copy(out[j]); out[j].copy(t); }
  }
  return out;
}

const tmpA = Array.from({ length: 33 }, () => new THREE.Vector3());
const tmpB = Array.from({ length: 33 }, () => new THREE.Vector3());
// Joints at time t seconds from the release frame (interpolated), or null outside the trimmed clip.
export function sampleAction(clip, t, out) {
  const fi = clip.release + t * clip.fps;
  const lo = clip.start ?? 0, hi = clip.end ?? clip.frames.length - 1;
  if (fi < lo || fi > hi) return null;
  const f0 = Math.floor(fi), f1 = Math.min(hi, f0 + 1), u = fi - f0;
  jointsOf(clip, f0, tmpA); jointsOf(clip, f1, tmpB);
  for (let i = 0; i < 33; i++) out[i].lerpVectors(tmpA[i], tmpB[i], u);
  return out;
}
export const actionSpan = (clip) => ({ pre: (clip.release - (clip.start ?? 0)) / clip.fps, post: ((clip.end ?? clip.frames.length - 1) - clip.release) / clip.fps });
// Which arm bowls: the wrist that is higher at release.
export function bowlingArm(clip) {
  const j = jointsOf(clip, clip.release, tmpA);
  return j[15].y > j[16].y ? 'Left' : 'Right';
}

// ---------- turning bones to match joint positions ----------
const _pq = new THREE.Quaternion(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _m = new THREE.Matrix4();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();

// Turns `bone` so that its child (the next joint along) lies in world direction `dir`.
export function aimBone(bone, child, dir, weight = 1) {
  if (!bone || !child || dir.lengthSq() < 1e-8) return;
  bone.parent.getWorldQuaternion(_pq).invert();
  _v.copy(dir).applyQuaternion(_pq).normalize();
  _q.setFromUnitVectors(child.position.clone().normalize(), _v);
  if (weight >= 1) bone.quaternion.copy(_q); else bone.quaternion.slerp(_q, weight);
  bone.updateMatrixWorld(true);
}

// Sets a bone's world orientation from a basis (x = the body's left, y = up), keeping its rest frame.
function orientBone(bone, left, up, weight) {
  _y.copy(up).normalize();
  _x.copy(left).addScaledVector(_y, -left.dot(_y)).normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z);
  _q.setFromRotationMatrix(_m);
  bone.parent.getWorldQuaternion(_pq).invert();
  _q.premultiply(_pq);
  if (weight >= 1) bone.quaternion.copy(_q); else bone.quaternion.slerp(_q, weight);
  bone.updateMatrixWorld(true);
}

const W = Array.from({ length: 33 }, () => new THREE.Vector3());
const mid = (a, b, out) => out.addVectors(a, b).multiplyScalar(0.5);
const hipM = new THREE.Vector3(), shM = new THREE.Vector3(), lft = new THREE.Vector3(), up = new THREE.Vector3(), dir = new THREE.Vector3();

// Poses athlete `a` from 33 joints in its own frame (facing +z). weight blends in from the animation.
export function poseFromJoints(a, J, weight = 1) {
  const B = a.bones, rootQ = a.root.quaternion;
  for (let i = 0; i < 33; i++) W[i].copy(J[i]).applyQuaternion(rootQ);
  a.root.updateMatrixWorld(true);
  mid(W[23], W[24], hipM); mid(W[11], W[12], shM);
  // hips and chest
  up.subVectors(shM, hipM);
  if (B.Hips) orientBone(B.Hips, lft.subVectors(W[23], W[24]), up, weight);
  if (B.Spine2) {
    lft.subVectors(W[11], W[12]);
    if (B.Spine) aimBone(B.Spine, B.Spine1, up, weight * 0.5);
    orientBone(B.Spine2, lft, up, weight);
  }
  // arms and legs, from the root of each limb outwards
  const limb = (b1, b2, b3, i1, i2, i3) => {
    aimBone(B[b1], B[b2], dir.subVectors(W[i2], W[i1]), weight);
    aimBone(B[b2], B[b3], dir.subVectors(W[i3], W[i2]), weight);
  };
  limb('LeftArm', 'LeftForeArm', 'LeftHand', 11, 13, 15);
  limb('RightArm', 'RightForeArm', 'RightHand', 12, 14, 16);
  limb('LeftUpLeg', 'LeftLeg', 'LeftFoot', 23, 25, 27);
  limb('RightUpLeg', 'RightLeg', 'RightFoot', 24, 26, 28);
  aimBone(B.LeftFoot, B.LeftToeBase, dir.subVectors(W[31], W[27]), weight);
  aimBone(B.RightFoot, B.RightToeBase, dir.subVectors(W[32], W[28]), weight);
  // keep the lowest foot on the ground: lift or drop the hips
  if (B.Hips && weight > 0.5) {
    const low = Math.min(W[27].y, W[28].y, W[31].y, W[32].y, W[29].y, W[30].y);
    const hipH = -low + 0.06;           // ankle markers sit a little above the sole
    const ws = new THREE.Vector3(); B.Hips.parent.getWorldScale(ws);
    B.Hips.position.y = hipH / ws.y;
    B.Hips.updateMatrixWorld(true);
  }
}

// Joints straight from the athlete's own bones (used to test the retargeting).
export function jointsFromAthlete(a, out) {
  const B = a.bones, inv = a.root.quaternion.clone().invert(), base = a.root.position;
  const set = (i, name) => { if (B[name]) { B[name].getWorldPosition(out[i]); out[i].sub(base).applyQuaternion(inv); } };
  set(11, 'LeftArm'); set(12, 'RightArm'); set(13, 'LeftForeArm'); set(14, 'RightForeArm'); set(15, 'LeftHand'); set(16, 'RightHand');
  set(23, 'LeftUpLeg'); set(24, 'RightUpLeg'); set(25, 'LeftLeg'); set(26, 'RightLeg'); set(27, 'LeftFoot'); set(28, 'RightFoot');
  set(31, 'LeftToeBase'); set(32, 'RightToeBase'); set(29, 'LeftFoot'); set(30, 'RightFoot'); set(0, 'Head');
  const hm = new THREE.Vector3().addVectors(out[23], out[24]).multiplyScalar(0.5);
  for (const p of out) p.sub(hm);
  return out;
}

// Smooths a clip in place: a centred moving average over `k` frames on each side.
export function smoothFrames(frames, k) {
  if (k < 1) return frames;
  const n = frames.length, out = frames.map((f) => f.slice());
  for (let f = 0; f < n; f++) {
    for (let j = 0; j < 99; j++) {
      let s = 0, w = 0;
      for (let d = -k; d <= k; d++) { const g = f + d; if (g < 0 || g >= n) continue; const wt = k + 1 - Math.abs(d); s += frames[g][j] * wt; w += wt; }
      out[f][j] = Math.round(s / w);
    }
  }
  return out;
}

// Release frame guess: the bowling wrist at its highest above the shoulders.
export function guessRelease(clip) {
  let best = 0, bh = -1e9;
  for (let f = 0; f < clip.frames.length; f++) {
    const fr = clip.frames[f];
    const h = Math.max(-fr[15 * 3 + 1], -fr[16 * 3 + 1]) - Math.max(-fr[11 * 3 + 1], -fr[12 * 3 + 1]);
    if (h > bh) { bh = h; best = f; }
  }
  return best;
}
