// The floodlit stadium, players, ball and broadcast cameras (Three.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { R, ROPE, FIELD_CENTRE } from './ball.js';
import { aimBone, sampleAction, poseFromJoints, actionSpan, bowlingArm } from './action.js';

const PITCH_MID = FIELD_CENTRE.z;
const rnd = (a, b) => a + Math.random() * (b - a);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso || 8;
  if (opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...opts.repeat); }
  t.userData.canvas = c;
  return t;
}

function speckle(ctx, w, h, n, colors, size = 2) {
  for (let i = 0; i < n; i++) { ctx.fillStyle = colors[(Math.random() * colors.length) | 0]; ctx.fillRect(Math.random() * w, Math.random() * h, size, size); }
}

// ---------- a willow cricket bat ----------
// Origin at the middle of the grip, blade hanging down local −y, face towards +z.
let batTex = null;
function batTextures() {
  if (batTex) return batTex;
  const wood = canvasTex(256, 1024, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#9c6a33'); g.addColorStop(0.1, '#cf9b5c'); g.addColorStop(0.5, '#e6bb7c'); g.addColorStop(0.9, '#cf9b5c'); g.addColorStop(1, '#9c6a33');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    // straight willow grain running the length of the blade
    for (let i = 0; i < 46; i++) {
      const x = 6 + Math.random() * (w - 12), a = 0.06 + Math.random() * 0.2, ph = Math.random() * 9;
      c.strokeStyle = `rgba(118,70,26,${a})`; c.lineWidth = 0.6 + Math.random() * 1.8;
      c.beginPath(); c.moveTo(x, 0); for (let y = 0; y <= h; y += 24) c.lineTo(x + Math.sin(y * 0.006 + ph) * 2.2, y); c.stroke();
    }
    speckle(c, w, h, 1800, ['rgba(110,60,20,0.18)', 'rgba(255,235,200,0.12)'], 2);
    // our own maker's label, near the shoulder and on the back
    c.fillStyle = '#0e1d40'; c.fillRect(26, 70, w - 52, 150);
    c.fillStyle = '#e8343b'; c.fillRect(26, 70, w - 52, 26); c.fillRect(26, 194, w - 52, 26);
    c.fillStyle = '#ffd23f'; c.font = 'bold 60px Oswald, Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('GC', w / 2, 146);
    c.fillStyle = '#0e1d40'; c.fillRect(70, h - 230, w - 140, 54); c.fillStyle = '#ffffff'; c.font = 'bold 30px Oswald, sans-serif'; c.fillText('NIGHT', w / 2, h - 203);
  });
  const grip = canvasTex(64, 256, (c, w, h) => {
    c.fillStyle = '#151515'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#3a3a3a'; c.lineWidth = 3;
    for (let y = -w; y < h + w; y += 9) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y + w * 0.6); c.stroke(); }
    c.fillStyle = '#b8262c'; c.fillRect(0, 0, w, 10);
  }, { repeat: [1, 1] });
  batTex = { wood, grip };
  return batTex;
}

export function makeBat({ outline = false } = {}) {
  const { wood, grip } = batTextures();
  const W = 0.108, L = 0.56, E = 0.018;
  const g = new THREE.Group();
  const willow = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.55, emissive: 0xffffff, emissiveMap: wood, emissiveIntensity: 0.16 });
  // blade outline: square shoulders curving into the handle, rounded toe
  const sh = new THREE.Shape();
  const hw = W / 2, r = 0.016;
  sh.moveTo(-hw, -L / 2 + r);
  sh.quadraticCurveTo(-hw, -L / 2, -hw + r, -L / 2);
  sh.lineTo(hw - r, -L / 2); sh.quadraticCurveTo(hw, -L / 2, hw, -L / 2 + r);
  sh.lineTo(hw, L / 2 - 0.03);
  sh.quadraticCurveTo(hw, L / 2 + 0.01, 0.02, L / 2 + 0.035);
  sh.lineTo(-0.02, L / 2 + 0.035);
  sh.quadraticCurveTo(-hw, L / 2 + 0.01, -hw, L / 2 - 0.03);
  sh.closePath();
  const geo = new THREE.ExtrudeGeometry(sh, { depth: E, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 3, curveSegments: 10 });
  geo.translate(0, 0, -E / 2);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + hw) / W, (pos.getY(i) + L / 2) / (L + 0.04));
  geo.computeVertexNormals();
  const blade = new THREE.Mesh(geo, willow);
  blade.position.y = -0.47;
  // the spine: thick in the middle of the back, tapering to the shoulder and the toe
  const spineGeo = new THREE.SphereGeometry(1, 24, 16, Math.PI, Math.PI);
  const spine = new THREE.Mesh(spineGeo, willow);
  spine.scale.set(0.034, 0.25, 0.03); spine.position.set(0, -0.52, -E / 2);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.018, 0.3, 16), new THREE.MeshStandardMaterial({ map: grip, roughness: 0.9 }));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 8), handle.material);
  knob.position.y = 0.15;
  const parts = [blade, spine, handle, knob];
  for (const m of parts) { m.castShadow = true; g.add(m); }
  if (outline) {
    // a thin dark rim so the pale willow stands out against the grass
    const rim = new THREE.MeshBasicMaterial({ color: 0x2a1607, side: THREE.BackSide });
    const b2 = new THREE.Mesh(geo, rim); b2.position.copy(blade.position); b2.scale.set(1.06, 1.015, 1.5);
    const s2 = new THREE.Mesh(spineGeo, rim); s2.position.copy(spine.position); s2.scale.copy(spine.scale).multiply(new THREE.Vector3(1.1, 1.03, 1.15));
    g.add(b2, s2);
  }
  return g;
}

// ---------- athletes ----------
// ---------- cricket gear, in metres in the bone's own frame (y along the bone, z forward) ----------
const gearMat = (c, rough = 0.5) => new THREE.MeshStandardMaterial({ color: c, roughness: rough });
function gearHelmet() {
  const g = new THREE.Group();
  const shell = gearMat('#14204a', 0.35);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.125, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), shell);
  dome.scale.set(0.95, 1.05, 1.08); dome.position.set(0, 0.095, 0.0);
  const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.008, 20, 1, false, -Math.PI * 0.32, Math.PI * 0.64), shell);
  peak.position.set(0, 0.075, 0.03); peak.rotation.x = 0.12;
  const steel = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.8, roughness: 0.3 });
  const grille = new THREE.Group();
  for (const y of [0.035, -0.005, -0.045]) {
    const bar = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.0045, 6, 24, Math.PI * 0.75), steel);
    bar.rotation.x = Math.PI / 2; bar.rotation.z = Math.PI * 0.125; bar.position.set(0, y + 0.01, 0.01);
    grille.add(bar);
  }
  const ear = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.07, 0.08), shell); ear.position.set(0, 0.035, -0.025);
  g.add(dome, peak, grille, ear);
  for (const m of [dome, peak, ear]) m.castShadow = true;
  g.userData.tint = (c1, c2) => { shell.color.set(c2).lerp(new THREE.Color('#0b1020'), 0.35); };
  return g;
}
function gearCap() {
  const g = new THREE.Group();
  const cloth = gearMat('#f2b705', 0.8);
  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.112, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), cloth);
  crown.scale.set(1, 0.85, 1.08); crown.position.set(0, 0.1, -0.005);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.006, 18, 1, false, -Math.PI * 0.3, Math.PI * 0.6), cloth);
  brim.position.set(0, 0.1, 0.045); brim.rotation.x = 0.08;
  g.add(crown, brim); crown.castShadow = true;
  g.userData.tint = (c1) => cloth.color.set(c1);
  return g;
}
function gearPad() {
  const g = new THREE.Group();
  const white = gearMat('#f4f2ec', 0.7);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.56, 0.06), white);
  pad.position.set(0, -0.24, 0.075);
  const knee = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), white);
  knee.scale.set(1, 0.8, 0.6); knee.position.set(0, 0.04, 0.085);
  g.add(pad, knee);
  for (let i = -1; i <= 1; i++) { const rib = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.02), white); rib.position.set(i * 0.045, -0.25, 0.108); g.add(rib); }
  const strap = gearMat('#14204a');
  for (const y of [-0.08, -0.3]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.025, 0.075), strap); st.position.set(0, y, 0.06); g.add(st); }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.tint = (c1, c2) => strap.color.set(c2);
  return g;
}
function gearGlove(s, keeper) {
  const g = new THREE.Group();
  const k = keeper ? 1.35 : 1;
  const white = gearMat('#f4f2ec', 0.7), trim = gearMat('#f2b705');
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.12 * k, 0.1 * k, 0.06 * k), white);
  palm.position.set(0.06 * s, 0, 0);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.07, 12), trim);
  cuff.rotation.z = Math.PI / 2; cuff.position.set(-0.01 * s, 0, 0);
  g.add(palm, cuff);
  g.userData.tint = (c1) => trim.color.set(c1);
  return g;
}

const SKINS = ['#8d5a3b', '#a8714a', '#c68e64', '#6e4429', '#d8a77f', '#9a6342'];
// Kit zones, worked out on the model's rest pose (metres, T-pose): trousers below the waist,
// shoes at the floor, skin on the head, neck and forearms, collar and cuff trim, shirt elsewhere.
const KIT_VERT = `#include <begin_vertex>
  vKit = position;`;
const KIT_FRAG = `#include <color_fragment>
  {
    vec3 k = uShirt;
    float ax = abs(vKit.x);
    if (ax > 0.2 && vKit.y > 1.3) {            // arms, held out flat in the rest pose
      if (ax > 0.47) k = uSkin; else if (ax > 0.43) k = uTrim;
    }
    else if (vKit.y < 0.085) k = uShoe;
    else if (vKit.y < 1.0) k = uTrouser;
    else if (vKit.y > 1.53) k = uSkin;
    else if (vKit.y > 1.47) k = uTrim;
    diffuseColor.rgb = k * uShade;
  }`;

export class Athlete {
  constructor(proto, clips, scale) {
    this.root = SkeletonUtils.clone(proto);
    this.root.scale.setScalar(scale);
    this.root.rotation.order = 'YXZ';      // lean (x) and roll (z) happen after turning to face (y)
    this.dive = null;
    this.mats = [];
    const skin = new THREE.Color(SKINS[(Math.random() * SKINS.length) | 0]);
    this.kit = { uShirt: { value: new THREE.Color('#dddddd') }, uTrouser: { value: new THREE.Color('#eeeeee') }, uTrim: { value: new THREE.Color('#333333') }, uSkin: { value: skin }, uShoe: { value: new THREE.Color('#f2f2f2') } };
    this.root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.frustumCulled = false;
        const joints = /Joint/i.test(o.material.name);
        const m = o.material = o.material.clone();
        m.roughness = 0.62; m.metalness = 0.0;
        m.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, this.kit, { uShade: { value: joints ? 0.86 : 1 } });
          sh.vertexShader = 'varying vec3 vKit;\n' + sh.vertexShader.replace('#include <begin_vertex>', KIT_VERT);
          sh.fragmentShader = 'varying vec3 vKit; uniform vec3 uShirt, uTrouser, uTrim, uSkin, uShoe; uniform float uShade;\n' + sh.fragmentShader.replace('#include <color_fragment>', KIT_FRAG);
        };
        m.customProgramCacheKey = () => 'kit' + (joints ? 'j' : 's');
        this.mats.push(m);
      }
    });
    this.bones = {};
    this.root.traverse((o) => { if (o.isBone) this.bones[o.name.replace(/^mixamorig:?/, '')] = o; });
    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    for (const c of clips) this.actions[c.name] = this.mixer.clipAction(c);
    this.cur = null;
    this.target = null;
    this.speed = 0;
    this.override = null;
    this.gear = [];
  }
  // c1 shirt, c2 trousers and trim.
  tint(c1, c2) {
    this.kit.uShirt.value.set(c1);
    this.kit.uTrouser.value.set(c2).lerp(new THREE.Color('#ffffff'), 0.15);
    this.kit.uTrim.value.set(c2);
    for (const g of this.gear) g.userData.tint?.(c1, c2);
  }
  // Helmet, pads and gloves for batters, pads and big gloves for the keeper, a cap for everyone else.
  dress(role) {
    if (this.role === role) return;
    this.role = role;
    for (const g of this.gear) g.parent?.remove(g);
    this.gear = [];
    const put = (boneName, obj) => {
      const b = this.bones[boneName]; if (!b) return;
      this.root.updateMatrixWorld(true);
      const ws = new THREE.Vector3(); b.getWorldScale(ws);
      obj.scale.multiplyScalar(this.root.scale.x / ws.x);
      b.add(obj); this.gear.push(obj);
    };
    if (role === 'bat') put('Head', gearHelmet());
    else put('Head', gearCap());
    if (role === 'bat' || role === 'keeper') {
      put('LeftLeg', gearPad(1)); put('RightLeg', gearPad(-1));
      put('LeftHand', gearGlove(1, role === 'keeper')); put('RightHand', gearGlove(-1, role === 'keeper'));
    }
  }
  play(name, fade = 0.25, timeScale = 1) {
    const a = this.actions[name];
    if (!a) return;
    a.timeScale = timeScale;
    if (this.cur === a) return;
    a.reset().setEffectiveWeight(1).fadeIn(fade).play();
    // Pose clips (e.g. the batting crouch) are two keyframes 0.07 s apart: looping them makes
    // the figure flicker between frames, so hold the final pose instead.
    if (a.getClip().duration < 0.2) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.time = a.getClip().duration; }
    if (this.cur) this.cur.fadeOut(fade);
    this.cur = a;
  }
  face(x, z) { this.root.rotation.y = Math.atan2(x - this.root.position.x, z - this.root.position.z); }
  runTo(x, z, speed) { this.target = { x, z }; this.speed = speed; }
  // Full-length dive forward, then back on the feet.
  startDive() { this.dive = { t: 0 }; this.target = null; }
  stand() { this.dive = null; this.root.rotation.x = 0; this.root.position.y = 0; }
  update(dt) {
    if (this.target) {
      const p = this.root.position, dx = this.target.x - p.x, dz = this.target.z - p.z, d = Math.hypot(dx, dz);
      // Arrived: stop the run cycle (onArrive may choose a different pose).
      if (d < 0.15) { this.target = null; this.play('idle', 0.2); this.onArrive?.(); }
      else {
        const s = Math.min(d, this.speed * dt);
        p.x += dx / d * s; p.z += dz / d * s;
        const want = Math.atan2(dx, dz);
        let diff = want - this.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        this.root.rotation.y += diff * Math.min(1, dt * 10);
        this.play(this.speed > 3 ? 'run' : 'walk', 0.2, this.speed > 3 ? this.speed / 6.5 : 1);
      }
    }
    if (this.dive) {
      const d = this.dive; d.t += dt;
      const lean = d.t < 0.3 ? d.t / 0.3 : d.t < 1.0 ? 1 : Math.max(0, 1 - (d.t - 1.0) / 0.5);
      this.root.rotation.x = lean * 1.3; this.root.position.y = -lean * 0.1;
      if (d.t > 1.5) this.stand();
    }
    this.mixer.update(dt);
    if (this.override) { this.root.updateMatrixWorld(true); this.override(this); }
  }
}

export class Stadium {
  constructor(canvas) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x0a1424, 160, 420);
    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 1200);
    this.view = 'orbit';
    this.look = new THREE.Vector3(0, 1, PITCH_MID);
    this.lookTarget = new THREE.Vector3(0, 1, PITCH_MID);
    this.fov = 42;
    this.side = 1;
    this.time = 0;
    this.excite = 0;
    this.pr = r.getPixelRatio();
    this.frameAvg = 16;
    this._sky(); this._lights(); this._ground(); this._pitch(); this._stumps(); this._boundary(); this._stands(); this._screens(); this._ball();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  // ---------- environment ----------
  _sky() {
    const g = new THREE.SphereGeometry(600, 32, 16);
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {},
      vertexShader: 'varying vec3 vp; void main(){ vp = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 vp; float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
        void main(){ float y = vp.y; vec3 top = vec3(0.012,0.02,0.055), hor = vec3(0.10,0.15,0.26);
          vec3 c = mix(hor, top, smoothstep(0.0, 0.55, y));
          vec2 st = floor(vp.xz/ max(0.2,y) * 220.0); float s = step(0.9975, h(st)) * smoothstep(0.15, 0.6, y);
          gl_FragColor = vec4(c + s*0.6, 1.); }`,
    });
    this.scene.add(new THREE.Mesh(g, m));
  }

  _lights() {
    this.scene.add(new THREE.HemisphereLight(0x9fb8ff, 0x1d3a1a, 0.55));
    const towers = [45, 135, 225, 315];
    this.glows = [];
    const glowTex = canvasTex(128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,250,230,1)'); g.addColorStop(0.25, 'rgba(255,240,200,0.55)'); g.addColorStop(1, 'rgba(255,240,200,0)');
      c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    });
    towers.forEach((deg, i) => {
      const a = deg * Math.PI / 180, x = Math.sin(a) * 112, z = PITCH_MID + Math.cos(a) * 112;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.6, 58, 10), new THREE.MeshStandardMaterial({ color: 0x5a6270, roughness: 0.7 }));
      pole.position.set(x, 29, z); this.scene.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(16, 9, 1.5), new THREE.MeshStandardMaterial({ color: 0x20242c, emissive: 0xfff6dd, emissiveIntensity: 1.6, emissiveMap: canvasTex(64, 32, (c) => { c.fillStyle = '#222'; c.fillRect(0, 0, 64, 32); c.fillStyle = '#fff'; for (let yy = 2; yy < 32; yy += 6) for (let xx = 2; xx < 64; xx += 6) c.fillRect(xx, yy, 4, 4); }) }));
      head.position.set(x, 60, z); head.lookAt(0, 0, PITCH_MID); this.scene.add(head);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9, fog: false }));
      sp.scale.set(55, 55, 1); sp.position.set(x * 0.985, 60, PITCH_MID + (z - PITCH_MID) * 0.985); this.scene.add(sp);
      this.glows.push(sp);
      const L = new THREE.DirectionalLight(0xfff3df, i === 0 ? 2.1 : 0.75);
      L.position.set(x, 60, z); L.target.position.set(0, 0, PITCH_MID);
      if (i === 0) {
        L.castShadow = true;
        L.shadow.mapSize.set(2048, 2048);
        const s = L.shadow.camera; s.left = -40; s.right = 40; s.top = 40; s.bottom = -40; s.near = 40; s.far = 220;
        L.shadow.bias = -0.0004; L.shadow.normalBias = 0.02;
      }
      this.scene.add(L, L.target);
    });
  }

  _ground() {
    const S = 2048, M = 150; // texture covers 150 m
    const px = S / M;
    const tex = canvasTex(S, S, (c) => {
      c.fillStyle = '#2f7d34'; c.fillRect(0, 0, S, S);
      const stripe = 5.5 * px;
      for (let i = 0; i * stripe < S; i++) { c.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)'; c.fillRect(0, i * stripe, S, stripe); }
      speckle(c, S, S, 90000, ['rgba(20,60,20,0.25)', 'rgba(120,180,90,0.12)', 'rgba(10,40,15,0.2)'], 2);
      // the square: lighter rolled area around the pitch
      c.fillStyle = 'rgba(190,220,150,0.10)'; c.fillRect(S / 2 - 12 * px, S / 2 - 15 * px, 24 * px, 30 * px);
      // 30-yard circle (dashed)
      c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 0.12 * px; c.setLineDash([1.2 * px, 1.2 * px]);
      c.beginPath(); c.ellipse(S / 2, S / 2, 27.4 * px, 27.4 * px, 0, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      // worn ring beyond the rope
      c.strokeStyle = 'rgba(40,70,30,0.5)'; c.lineWidth = 6 * px; c.beginPath(); c.arc(S / 2, S / 2, (ROPE + 3.5) * px, 0, Math.PI * 2); c.stroke();
    }, { aniso: 16 });
    const g = new THREE.CircleGeometry(74, 128);
    // map the circle's UVs to the 150 m texture
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / M + 0.5, pos.getY(i) / M + 0.5);
    const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
    ground.rotation.x = -Math.PI / 2; ground.position.z = PITCH_MID; ground.receiveShadow = true;
    this.scene.add(ground);
  }

  _pitch() {
    const W = 3.05, Lm = 24, ppm = 90;
    const tex = canvasTex(Math.round(W * ppm), Math.round(Lm * ppm), (c, w, h) => {
      const gr = c.createLinearGradient(0, 0, w, 0);
      gr.addColorStop(0, '#b9a06a'); gr.addColorStop(0.5, '#cdb581'); gr.addColorStop(1, '#b9a06a');
      c.fillStyle = gr; c.fillRect(0, 0, w, h);
      speckle(c, w, h, 26000, ['rgba(90,70,40,0.25)', 'rgba(240,225,180,0.2)', 'rgba(110,130,70,0.18)'], 2);
      // worn patches on a good length at both ends and footmarks near the creases
      for (const end of [0, 1]) {
        const z0 = end ? h - (2 + 5.5) * ppm : (2 + 5.5) * ppm;
        const rg = c.createRadialGradient(w / 2, z0, 0, w / 2, z0, 1.4 * ppm);
        rg.addColorStop(0, 'rgba(120,95,55,0.35)'); rg.addColorStop(1, 'rgba(120,95,55,0)');
        c.fillStyle = rg; c.fillRect(0, z0 - 2 * ppm, w, 4 * ppm);
      }
      c.fillStyle = '#f4f1e8';
      const line = 0.05 * ppm, stumpsAt = [2 * ppm, h - 2 * ppm];
      stumpsAt.forEach((y, i) => {
        const dir = i === 0 ? 1 : -1;
        c.fillRect(w / 2 - 1.32 * ppm, y - line / 2, 2.64 * ppm, line);                       // bowling crease
        c.fillRect(0, y + dir * 1.22 * ppm - line / 2, w, line);                                // popping crease
        for (const s of [-1, 1]) c.fillRect(w / 2 + s * 1.32 * ppm - line / 2, Math.min(y - dir * 0.3 * ppm, y + dir * 2.44 * ppm), line, 2.74 * ppm); // return creases
        c.fillRect(w / 2 - 0.89 * ppm - line / 2, y - 0.2 * ppm, line, 1.42 * ppm * 0); // (wide guide hidden)
      });
      // wide guidelines
      for (const y of [2 * ppm + 1.22 * ppm, h - 2 * ppm - 1.22 * ppm]) for (const s of [-1, 1]) c.fillRect(w / 2 + s * 0.89 * ppm - line / 2, y - 0.4 * ppm, line, 0.8 * ppm);
    }, { aniso: 16 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, Lm), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
    m.rotation.x = -Math.PI / 2; m.position.set(0, 0.004, PITCH_MID); m.receiveShadow = true;
    // texture's top (v=1) maps to -z after rotation: stumps at 2 m from each end
    this.scene.add(m);
  }

  _stumps() {
    const stumpMat = new THREE.MeshStandardMaterial({ color: 0xf0ece0, roughness: 0.4 });
    this.bailMat = new THREE.MeshStandardMaterial({ color: 0xf6f0e0, emissive: 0x000000, roughness: 0.3 });
    const make = (z) => {
      const set = [];
      for (const x of [-0.1143 + 0.0175, 0, 0.1143 - 0.0175]) {
        const s = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.711, 12), stumpMat);
        s.position.set(x, 0.3555, z); s.castShadow = true; this.scene.add(s); set.push(s);
      }
      for (const x of [-0.055, 0.055]) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.016, 0.016), this.bailMat);
        b.position.set(x, 0.72, z); b.castShadow = true; this.scene.add(b); set.push(b);
      }
      return set;
    };
    this.stumpsBat = make(0); make(-20.12);
    this.stumpsHome = this.stumpsBat.map((o) => ({ p: o.position.clone(), q: o.quaternion.clone() }));
    this.flying = null;
  }

  _boundary() {
    const rope = new THREE.Mesh(new THREE.TorusGeometry(ROPE, 0.07, 6, 220), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x333333 }));
    rope.rotation.x = Math.PI / 2; rope.position.set(0, 0.07, PITCH_MID); this.scene.add(rope);
    const msgs = ['GESTURE CRICKET LEAGUE', 'SIX HIT ZONE', 'NIGHT SERIES', 'FEEL THE TIMING', 'MAXIMUM!', 'STAND TALL · SWING HARD'];
    const cols = ['#ff2d6f', '#ffd23f', '#00e5ff', '#7cff6b', '#ff8a00', '#b47cff'];
    this.boardTex = canvasTex(4096, 96, (c, w, h) => {
      const seg = w / 12;
      for (let i = 0; i < 12; i++) {
        c.fillStyle = i % 2 ? '#05060a' : '#0b0f1c'; c.fillRect(i * seg, 0, seg, h);
        c.fillStyle = cols[i % cols.length]; c.font = 'bold 52px Oswald, Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(msgs[i % msgs.length], i * seg + seg / 2, h / 2 + 2);
      }
    }, { repeat: [-3, 1] });
    const boards = new THREE.Mesh(new THREE.CylinderGeometry(67.5, 67.5, 1.0, 160, 1, true), new THREE.MeshBasicMaterial({ map: this.boardTex, side: THREE.DoubleSide, toneMapped: false }));
    boards.position.set(0, 0.5, PITCH_MID); this.scene.add(boards);
    // sight screens (dark, behind both ends)
    for (const z of [PITCH_MID - 71, PITCH_MID + 71]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(26, 10, 0.5), new THREE.MeshStandardMaterial({ color: 0x0d1626, roughness: 1 }));
      s.position.set(0, 5, z); this.scene.add(s);
    }
  }

  _stands() {
    // Concrete bowl
    const prof = [[69.5, 0], [69.5, 1.6], [72, 1.6], [102, 24], [102, 27], [108, 27], [108, 36], [112, 36], [112, 0]].map(([x, y]) => new THREE.Vector2(x, y));
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(prof, 160), new THREE.MeshStandardMaterial({ color: 0x232a36, roughness: 0.95, side: THREE.DoubleSide }));
    bowl.position.z = PITCH_MID; this.scene.add(bowl);
    // roof light strip
    const strip = new THREE.Mesh(new THREE.CylinderGeometry(107.5, 107.5, 0.6, 160, 1, true), new THREE.MeshBasicMaterial({ color: 0xbfe0ff, side: THREE.DoubleSide, toneMapped: false }));
    strip.position.set(0, 34.5, PITCH_MID); this.scene.add(strip);
    // Crowd: one instanced mesh, animated in the shader
    const shirt = ['#f2b705', '#00a6a6', '#ff7a1a', '#2d6cdf', '#1f9d55', '#d62828', '#ffffff', '#1b1b1b', '#7b3fa0', '#e0e0e0'];
    const pts = [];
    for (let row = 0; row < 40; row++) {
      const t = row / 40, r = 72.6 + t * 29, y = 1.6 + t * 22.2 + 0.35;
      const n = Math.floor(2 * Math.PI * r / 0.58);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const deg = ((a * 180 / Math.PI) + 360) % 360;
        if (deg < 7 || deg > 353 || (deg > 173 && deg < 187)) continue;  // sight screens
        if (Math.random() < 0.08) continue;
        pts.push([Math.sin(a) * r, y, Math.cos(a) * r + PITCH_MID, a]);
      }
    }
    const geo = new THREE.PlaneGeometry(0.56, 0.95);
    geo.translate(0, 0.47, 0);
    // a spectator silhouette: head (skin, hair) and shoulders (shirt, tinted per person)
    const fan = canvasTex(64, 128, (c) => {
      c.fillStyle = '#ffffff';
      c.beginPath(); c.moveTo(6, 128); c.lineTo(6, 72); c.quadraticCurveTo(8, 50, 32, 48); c.quadraticCurveTo(56, 50, 58, 72); c.lineTo(58, 128); c.fill();
      c.fillStyle = '#c99272'; c.beginPath(); c.ellipse(32, 26, 13, 15, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#2a1d16'; c.beginPath(); c.ellipse(32, 18, 13.5, 9, 0, Math.PI, Math.PI * 2); c.fill();
    });
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, map: fan, alphaTest: 0.5 });
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb *= mix(vColor, vec3(1.0), step(0.6, vMapUv.y));');
      sh.uniforms.uTime = { value: 0 }; sh.uniforms.uEx = { value: 0 };
      this.crowdShader = sh;
      sh.vertexShader = 'uniform float uTime; uniform float uEx;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float ph = float(gl_InstanceID) * 1.731;
        float bob = sin(uTime * (2.0 + mod(ph, 3.0)) + ph) * 0.04;
        float jump = max(0.0, sin(uTime * 9.0 + ph * 3.1)) * 0.55 * uEx * step(0.35, fract(ph * 0.37));
        transformed.y += bob + jump;`);
    };
    const crowd = new THREE.InstancedMesh(geo, mat, pts.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    pts.forEach(([x, y, z, a], i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a + Math.PI);
      m4.compose(new THREE.Vector3(x + rnd(-0.1, 0.1), y, z), q, new THREE.Vector3(rnd(0.9, 1.1), rnd(0.85, 1.15), 1));
      crowd.setMatrixAt(i, m4);
      col.set(shirt[(Math.random() * shirt.length) | 0]).multiplyScalar(rnd(0.55, 1));
      crowd.setColorAt(i, col);
    });
    this.scene.add(crowd);
    this.crowdCount = pts.length;
    // Advertising-free light bars along the tiers
    const tierLights = new THREE.Mesh(new THREE.CylinderGeometry(86, 86, 0.25, 160, 1, true), new THREE.MeshBasicMaterial({ color: 0x223a66, side: THREE.DoubleSide }));
    tierLights.position.set(0, 13, PITCH_MID); this.scene.add(tierLights);
  }

  _screens() {
    this.bigTex = canvasTex(1024, 512, () => {});
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(30, 15), new THREE.MeshBasicMaterial({ map: this.bigTex, toneMapped: false }));
    const a = -0.85; // over long-on for a right-hander's view
    scr.position.set(Math.sin(a) * 104, 44, PITCH_MID + Math.cos(a) * 104 * -1);
    scr.lookAt(0, 20, PITCH_MID);
    this.scene.add(scr);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(31.5, 16.5, 0.8), new THREE.MeshStandardMaterial({ color: 0x111111 }));
    frame.position.copy(scr.position); frame.quaternion.copy(scr.quaternion); frame.translateZ(-0.5); this.scene.add(frame);
    this.bigScreen('GESTURE CRICKET', 'Night Series', '#ffd23f');
  }

  bigScreen(title, sub, color = '#ffffff') {
    const c = this.bigTex.userData.canvas, x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, '#0a1430'); g.addColorStop(1, '#02060f');
    x.fillStyle = g; x.fillRect(0, 0, 1024, 512);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = color; x.font = 'bold 150px Oswald, Impact, sans-serif'; x.fillText(title, 512, 220);
    x.fillStyle = '#dfe8ff'; x.font = '500 58px Inter, sans-serif'; x.fillText(sub || '', 512, 380);
    this.bigTex.needsUpdate = true;
  }

  _ball() {
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(R * 1.25, 20, 14), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.28, roughness: 0.35 }));
    this.ball.castShadow = true; this.ball.visible = false;
    this.scene.add(this.ball);
    this.streak = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.1, R * 0.15, 1, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.streak.visible = false; this.scene.add(this.streak);
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(R * 1.3, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    this.ballShadow.rotation.x = -Math.PI / 2; this.scene.add(this.ballShadow); this.ballShadow.visible = false;
    this._prevBall = new THREE.Vector3();
  }

  setBall(p, visible = true) {
    this.ball.visible = visible; this.ballShadow.visible = visible && p.y < 30;
    if (!visible) { this.streak.visible = false; return; }
    this._prevBall.copy(this.ball.position);
    this.ball.position.set(p.x, p.y, p.z);
    this.ballShadow.position.set(p.x, 0.01, p.z);
    const d = this.ball.position.clone().sub(this._prevBall), len = d.length();
    if (len > 0.08 && len < 4) {
      this.streak.visible = true;
      this.streak.position.copy(this._prevBall).addScaledVector(d, 0.5);
      this.streak.scale.set(1, len, 1);
      this.streak.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    } else this.streak.visible = false;
  }

  // ---------- players ----------
  async loadPlayers(url, onProgress) {
    const gltf = await new GLTFLoader().loadAsync(url, (e) => onProgress?.(e.loaded, e.total));
    const proto = gltf.scene;
    const box = new THREE.Box3().setFromObject(proto);
    const scale = 1.8 / (box.max.y - box.min.y);
    const clips = gltf.animations;
    const mk = () => { const a = new Athlete(proto, clips, scale); this.scene.add(a.root); this._blob(a); return a; };
    this.bowler = mk();
    this.fielders = Array.from({ length: 10 }, mk);
    this.striker = mk();
    this.nonStriker = mk();
    this.batMeshes = [this._bat(), this._bat()];
    this._makeLiveBat();
    this.athletes = [this.bowler, ...this.fielders, this.striker, this.nonStriker];
    this.striker.dress('bat'); this.nonStriker.dress('bat'); this.bowler.dress('field');
    this.fielders.forEach((f, i) => f.dress(i === 0 ? 'keeper' : 'field'));
    this._initTape(); this._initFireworks();
    this.striker.play('sneak_pose'); this.nonStriker.play('idle');
    this.fielders.forEach((f) => f.play('idle'));
    this.bowler.play('idle');
    this.ready = true;
  }

  _blob(a) {
    const tex = this._blobTex || (this._blobTex = canvasTex(64, 64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, 64, 64); }));
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.012; this.scene.add(m); a.blob = m;
  }

  _bat() { const g = makeBat(); this.scene.add(g); return g; }

  // ---------- the player's own bat, seen from behind in the batting view ----------
  _makeLiveBat() {
    const g = makeBat({ outline: true });
    g.visible = false;
    this.scene.add(g);
    this.liveBat = g;
    this.liveBatState = { mode: 'off', h: new THREE.Vector3(), d: new THREE.Vector3(0, -1, 0), anim: null };
  }

  // Batter-frame vector (b towards the bowler, f to the off side, u up) → scene.
  _bfu(v, out) { return out.set(v.f * this.side, v.u, -v.b); }

  // live: { h: hands from the hips, d: bat direction } in the batter's frame, from the camera. null = not seen.
  setLiveBat(live) {
    const st = this.liveBatState;
    if (!live) { if (st.mode === 'cam') st.mode = 'off'; return; }
    st.mode = 'cam';
    this._bfu(live.h, st.h); this._bfu(live.d, st.d);
  }

  // Keyboard mode: a short canned swing towards az (degrees, + off side).
  keySwing(az, shot) {
    this.liveBatState.anim = { t: 0, az: (az || 0) * Math.PI / 180, loft: !!shot?.finishHigh, cross: !!shot?.crossBat, def: !!shot?.defence };
  }
  keyBat(on) { this.liveBatState.mode = on ? 'keys' : 'off'; this.liveBatState.anim = null; }

  // Works out where the bat is (camera or canned keyboard swing) as this.batPose: grip position and
  // the direction down the blade, in the scene. The on-screen bat and the batter's arms both use it.
  _stepBat(dt) {
    const st = this.liveBatState;
    if (!st || st.mode === 'off') return false;
    const hip = this._hipV || (this._hipV = new THREE.Vector3());
    hip.set(-0.42 * this.side, 0.98, -0.95);
    let h = st.h, d = st.d;
    if (st.mode === 'keys') {
      // rest: hands by the back hip, bat down behind the toes; swing: through the line and up into the finish
      const P = (b, f, u) => ({ b, f, u });
      const rot = (v, a) => ({ b: v.b * Math.cos(a) - v.f * Math.sin(a), f: v.b * Math.sin(a) + v.f * Math.cos(a), u: v.u });
      let hh = P(-0.12, 0.22, 0.02), dd = P(-0.25, 0.2, -0.95);
      const A = st.anim;
      if (A) {
        A.t += dt;
        const k = A.t;
        const contact = A.cross ? { h: P(0.05, 0.3, 0.3), d: rot(P(0.15, 0.95, -0.1), A.az) } : { h: P(0.15, 0.3, -0.12), d: P(0.25, 0.25, -0.93) };
        const finish = A.def ? { h: P(0.18, 0.28, -0.05), d: P(0.15, 0.15, -0.98) }
          : A.loft ? { h: rot(P(0.3, 0.1, 0.75), A.az * 0.6), d: rot(P(-0.5, -0.2, 0.8), A.az * 0.6) }
          : { h: rot(P(0.35, 0.15, 0.35), A.az * 0.6), d: rot(P(0.2, -0.3, 0.9), A.az * 0.6) };
        const mix = (a, b, u) => ({ b: a.b + (b.b - a.b) * u, f: a.f + (b.f - a.f) * u, u: a.u + (b.u - a.u) * u });
        const back = { h: P(-0.25, 0.15, 0.4), d: P(-0.6, 0.1, 0.75) };
        let cur;
        if (k < 0.06) cur = { h: mix(back.h, contact.h, k / 0.06), d: mix(back.d, contact.d, k / 0.06) };
        else if (k < 0.36) { const u = (k - 0.06) / 0.3; cur = { h: mix(contact.h, finish.h, u), d: mix(contact.d, finish.d, u) }; }
        else if (k < 1.6) cur = finish;
        else if (k < 2.2) { const u = (k - 1.6) / 0.6; cur = { h: mix(finish.h, hh, u), d: mix(finish.d, dd, u) }; }
        else { st.anim = null; cur = { h: hh, d: dd }; }
        hh = cur.h; dd = cur.d;
      }
      this._bfu(hh, st.h); this._bfu(dd, st.d).normalize();
      h = st.h; d = st.d;
    }
    // smooth on screen without adding much delay
    const bp = this.batPose || (this.batPose = { p: new THREE.Vector3(), q: new THREE.Quaternion(), d: new THREE.Vector3(0, -1, 0), init: false });
    const want = this._lbP || (this._lbP = new THREE.Vector3());
    want.copy(hip).add(h);
    const k = 1 - Math.exp(-30 * dt);
    const q = this._lbQ || (this._lbQ = new THREE.Quaternion());
    q.setFromUnitVectors(this._down || (this._down = new THREE.Vector3(0, -1, 0)), d.clone().normalize());
    if (!bp.init) { bp.p.copy(want); bp.q.copy(q); bp.init = true; } else { bp.p.lerp(want, k); bp.q.slerp(q, k); }
    bp.d.set(0, -1, 0).applyQuaternion(bp.q);
    return true;
  }

  _updateLiveBat(dt) {
    const g = this.liveBat;
    if (!g) return;
    this.batOn = this._stepBat(dt);
    g.visible = this.batOn && this.view === 'bat';
    if (this.batOn) { g.position.copy(this.batPose.p); g.quaternion.copy(this.batPose.q); }
  }

  // Puts the 3D batter's hands on the handle, wherever the bat is (two-bone reach for each arm),
  // so the TV angles and replays show the swing that was played.
  _strikerIK() {
    const a = this.striker, B = a.bones, bp = this.batPose;
    if (!B.LeftArm || !bp) return false;
    const home = this._stance || (this._stance = new THREE.Vector3());
    home.set(-0.42 * this.side, 0, -0.95);
    if (a.root.position.distanceTo(home) > 0.3 || a.target) return false;
    a.root.updateMatrixWorld(true);
    const top = this._ikT || (this._ikT = new THREE.Vector3()), bot = this._ikB || (this._ikB = new THREE.Vector3());
    top.copy(bp.p).addScaledVector(bp.d, -0.07); bot.copy(bp.p).addScaledVector(bp.d, 0.05);
    const lead = this.side > 0 ? 'Left' : 'Right', back = this.side > 0 ? 'Right' : 'Left';
    this._reach(a, lead, top, new THREE.Vector3(0.4 * this.side, -0.3, -1));
    this._reach(a, back, bot, new THREE.Vector3(-0.3 * this.side, -1, 0.3));
    const h1 = new THREE.Vector3(), h2 = new THREE.Vector3();
    B[lead + 'Hand'].getWorldPosition(h1); B[back + 'Hand'].getWorldPosition(h2);
    const bat = this.batMeshes[0];
    bat.position.addVectors(h1, h2).multiplyScalar(0.5).addScaledVector(bp.d, 0.02);
    bat.quaternion.copy(bp.q);
    return true;
  }

  _reach(a, side, target, pole) {
    const B = a.bones, arm = B[side + 'Arm'], fore = B[side + 'ForeArm'], hand = B[side + 'Hand'];
    if (!arm || !fore || !hand) return;
    const ws = new THREE.Vector3(); arm.getWorldScale(ws);
    const l1 = fore.position.length() * ws.x, l2 = hand.position.length() * ws.x;
    const S = new THREE.Vector3(); arm.getWorldPosition(S);
    const to = target.clone().sub(S);
    const d = Math.min(Math.max(to.length(), 0.05), (l1 + l2) * 0.999);
    to.normalize();
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const p = pole.clone().addScaledVector(to, -pole.dot(to)).normalize();
    const E = S.clone().addScaledVector(to, along).addScaledVector(p, h);
    aimBone(arm, fore, E.clone().sub(S));
    const W = S.clone().addScaledVector(to, d);
    aimBone(fore, hand, W.sub(E));
  }

  // Lays out the field and batters for this ball. fielders: [{x,z,keeper}]
  setupBall(field, side, batTeam, bowlTeam) {
    this.side = side;
    this.homeField = field;
    this.fielders.forEach((f, i) => {
      const p = field[i]; f.target = null; f.onArrive = null;
      f.stand(); f.override = null;
      f.root.position.set(p.x, 0, p.z); f.face(0, -6); f.play(p.keeper ? 'sneak_pose' : 'idle');
      f.dress(p.keeper ? 'keeper' : 'field');
      f.root.visible = true;
      f.tint(bowlTeam.c1, bowlTeam.c2);
    });
    this.bowler.tint(bowlTeam.c1, bowlTeam.c2);
    this.striker.tint(batTeam.c1, batTeam.c2); this.nonStriker.tint(batTeam.c1, batTeam.c2);
    this.striker.target = null; this.nonStriker.target = null; this.striker.onArrive = this.nonStriker.onArrive = null;
    this.striker.root.position.set(-0.42 * side, 0, -0.95); this.striker.root.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2; this.striker.play('sneak_pose');
    this.nonStriker.root.position.set(0.9 * side, 0, -21.4); this.nonStriker.face(0.9 * side, -10); this.nonStriker.play('idle');
    this.bowler.target = null; this.bowler.override = null; this.bowler.onArrive = null; this.bowler.actionOn = false; this.bowler.actionArm = null;
    this.bowler.root.position.set(-0.55, 0, -34); this.bowler.face(-0.4, 0); this.bowler.play('idle');
    this.resetStumps();
    this.setBall({ x: 0, y: 0, z: 0 }, false);
  }

  // ---------- bowler ----------
  // Runs in for `runup` seconds, delivers with a full over-arm action, release at `releaseAt` (scene time).
  startRunup(kind, releaseAt, action) {
    const b = this.bowler, start = this.time;
    if (action) return this._runupAction(kind, releaseAt, action);
    const dur = releaseAt - start;
    const fromZ = kind === 'spin' ? -26 : -34;
    b.root.position.set(-0.55, 0, fromZ);
    b.face(-0.45, 0);
    const toZ = -20.1;
    b.runTo(-0.45, toZ, (toZ - fromZ) / Math.max(0.5, dur - 0.05));
    b.play('run', 0.2, kind === 'spin' ? 0.8 : 1.15);
    const arm = new THREE.Vector3(), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    b.override = (a) => {
      const t = this.time - releaseAt;              // seconds relative to release
      if (t < -0.42 || t > 0.5) return;
      // over-arm windmill: back → up → release just past vertical → down across the body
      const k = Math.max(0, Math.min(1, (t + 0.42) / 0.62));
      const ang = (250 - 320 * k) * Math.PI / 180;
      arm.set(-0.08, Math.sin(ang), Math.cos(ang)).normalize();
      arm.applyQuaternion(a.root.quaternion);
      const bone = a.bones.RightArm, fore = a.bones.RightForeArm;
      if (!bone) return;
      bone.parent.getWorldQuaternion(pq);
      const local = arm.clone().applyQuaternion(pq.invert());
      q.setFromUnitVectors(up, local.normalize());
      bone.quaternion.copy(q);
      if (fore) fore.quaternion.identity();
      a.root.updateMatrixWorld(true);
    };
  }

  // Overarm throw towards (x, z): turn, wind the arm back and whip it through. Takes about half a second.
  throwBall(a, x, z) {
    a.target = null; a.stand(); a.face(x, z); a.play('idle', 0.1);
    const start = this.time;
    const arm = new THREE.Vector3(), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    a.override = (b) => {
      const t = this.time - start;
      if (t > 0.7) { b.override = null; return; }
      const k = Math.max(0, Math.min(1, t / 0.5));
      const ang = (200 - 260 * k * k) * Math.PI / 180;     // back and low → over the top → down in front
      arm.set(-0.25, Math.sin(ang), Math.cos(ang)).normalize().applyQuaternion(b.root.quaternion);
      const bone = b.bones.RightArm; if (!bone) return;
      bone.parent.getWorldQuaternion(pq);
      q.setFromUnitVectors(up, arm.applyQuaternion(pq.invert()).normalize());
      bone.quaternion.copy(q);
      b.bones.RightForeArm?.quaternion.identity();
      b.root.updateMatrixWorld(true);
    };
  }

  // Run-up with our own recorded bowling action: the run cycle carries the bowler in, then the
  // recorded joints take over the body for the last strides, the release and the follow-through.
  _runupAction(kind, releaseAt, clip) {
    const b = this.bowler, start = this.time;
    const span = actionSpan(clip);
    const pre = Math.min(span.pre, 1.1), post = Math.min(span.post, 1.0);
    const dur = releaseAt - start;
    const fromZ = kind === 'spin' ? -26 : -34, toZ = -20.1;
    b.root.position.set(-0.55, 0, fromZ); b.face(-0.45, 0);
    b.runTo(-0.45, toZ, (toZ - fromZ) / Math.max(0.5, dur - 0.05));
    b.play('run', 0.2, kind === 'spin' ? 0.8 : 1.15);
    b.actionOn = true;
    const J = Array.from({ length: 33 }, () => new THREE.Vector3());
    const arm = bowlingArm(clip);
    b.actionArm = arm;
    b.override = (a) => {
      const t = this.time - releaseAt;
      if (t < -pre) return;
      if (t > post) { a.override = null; a.actionOn = false; this.followThrough(); return; }
      if (!sampleAction(clip, t, J)) return;
      const w = Math.min(1, (t + pre) / 0.18);       // blend in from the run cycle
      poseFromJoints(a, J, w);
    };
  }

  followThrough() {
    if (this.bowler.actionOn) return;
    const b = this.bowler;
    b.runTo(-1.4, -16.8, 3.2);
    b.onArrive = () => { b.play('idle'); b.face(0, 0); };
  }

  handPos() {
    const h = this.bowler.bones[(this.bowler.actionArm || 'Right') + 'Hand'], v = new THREE.Vector3();
    if (h) h.getWorldPosition(v); else v.set(-0.45, 2.2, -19);
    return v;
  }

  // ---------- stumps ----------
  hitStumps(dir) {
    this.flying = this.stumpsBat.map((o, i) => ({
      o, v: new THREE.Vector3(dir.x * 0.3 + rnd(-1, 1), i > 2 ? rnd(2.5, 4) : rnd(0.5, 1.8), Math.abs(dir.z) * (i > 2 ? 0.45 : 0.22) + rnd(0.5, 2)),
      w: new THREE.Vector3(rnd(-12, 12), rnd(-6, 6), rnd(-12, 12)) .multiplyScalar(i > 2 ? 1.5 : 0.6), base: i < 3,
    }));
    this.bailFlash = 2.2;
  }

  resetStumps() {
    this.flying = null; this.bailFlash = 0;
    this.stumpsBat.forEach((o, i) => { o.position.copy(this.stumpsHome[i].p); o.quaternion.copy(this.stumpsHome[i].q); });
    this.bailMat.emissive.set(0x000000);
  }

  _updateStumps(dt) {
    if (this.bailFlash > 0) { this.bailFlash -= dt; this.bailMat.emissive.set(Math.sin(this.bailFlash * 30) > 0 ? 0xff1030 : 0x550010); if (this.bailFlash <= 0) this.bailMat.emissive.set(0x220004); }
    if (!this.flying) return;
    for (const f of this.flying) {
      if (f.base) {
        // stumps tilt back out of the ground rather than fly
        const tilt = Math.min(1.1, (f.tilt = (f.tilt || 0) + dt * 6));
        f.o.rotation.x = tilt * 0.9; f.o.rotation.z = f.v.x * 0.15 * tilt;
        f.o.position.y = 0.3555 - 0.05 * tilt; f.o.position.z = this.stumpsHome[0].p.z + Math.sin(tilt * 0.9) * 0.33;
        continue;
      }
      f.v.y -= 9.81 * dt;
      f.o.position.addScaledVector(f.v, dt);
      if (f.o.position.y < 0.01) { f.o.position.y = 0.01; f.v.multiplyScalar(0.4); f.v.y = Math.abs(f.v.y) * 0.3; f.w.multiplyScalar(0.5); }
      f.o.rotation.x += f.w.x * dt; f.o.rotation.y += f.w.y * dt; f.o.rotation.z += f.w.z * dt;
    }
  }

  // ---------- cameras ----------
  // 'bat' batter's eye · 'tv' broadcast follow from behind the batter, high · 'stumps' low side cam · 'orbit' menu
  setView(v, follow) {
    this.view = v;
    this.follow = follow || null;
    const c = this.camera;
    if (v === 'bat') { c.position.set(0.12 * this.side, 1.72, 3.3); this.lookTarget.set(0, 1.0, -16); this.fov = 40; }
    if (v === 'tv') { c.position.set(-6 * this.side, 21, 40); this.fov = 30; }
    if (v === 'stumps') { c.position.set(2.3 * this.side, 0.55, -2.4); this.lookTarget.set(0, 0.45, -0.2); this.fov = 34; }
    if (v === 'end') { c.position.set(0, 14, -86); this.lookTarget.set(0, 0, -4); this.fov = 26; }
    // replay angles: front-on to the batter from the off side, and the long lens from behind the bowler
    if (v === 'front') { c.position.set(4.6 * this.side, 1.45, -2.2); this.lookTarget.set(-0.3 * this.side, 0.95, -0.9); this.fov = 30; }
    if (v === 'tele') { c.position.set(0.6, 3.2, -27); this.lookTarget.set(-0.2 * this.side, 0.9, -0.6); this.fov = 11; }
    if (v === 'wide') { c.position.set(-34 * this.side, 9, -6); this.lookTarget.set(0, 1, -10); this.fov = 32; }
    this.look.copy(this.lookTarget);
    c.fov = this.fov; c.updateProjectionMatrix();
  }

  _updateCamera(dt) {
    const c = this.camera;
    if (this.view === 'orbit') {
      const a = this.time * 0.05;
      c.position.set(Math.sin(a) * 78, 26, PITCH_MID + Math.cos(a) * 78);
      this.lookTarget.set(0, 0, PITCH_MID);
      this.look.copy(this.lookTarget);
    } else if (this.view === 'tv' && this.follow) {
      const p = this.follow.position;
      this.lookTarget.set(p.x, Math.max(0.5, p.y * 0.85), p.z);
      this.look.set(damp(this.look.x, this.lookTarget.x, 7, dt), damp(this.look.y, this.lookTarget.y, 7, dt), damp(this.look.z, this.lookTarget.z, 7, dt));
      const d = c.position.distanceTo(this.look);
      const want = THREE.MathUtils.clamp(2 * Math.atan(26 / d) * 180 / Math.PI, 14, 42);
      c.fov = damp(c.fov, want, 3, dt); c.updateProjectionMatrix();
    } else if (this.view === 'bat') {
      // a tiny bit of breathing so the view never feels frozen
      c.position.y = 1.72 + Math.sin(this.time * 1.3) * 0.006;
    }
    c.lookAt(this.look);
  }

  // ---------- frame ----------
  render(dt) {
    if (this.replay) { this._stepReplay(dt); return this._draw(dt); }
    this.time += dt;
    if (this.ready) {
      for (const a of this.athletes) {
        a.update(dt);
        a.blob.position.set(a.root.position.x, 0.012, a.root.position.z);
        a.blob.visible = a.root.visible;
      }
      this._updateLiveBat(dt);
      this._updateBats();
    }
    this._updateStumps(dt);
    this.boardTex.offset.x = (this.time * 0.01) % 1;
    if (this.ready) {
      this.striker.root.visible = this.nonStriker.root.visible = this.view !== 'bat';
      // From behind the stumps the keeper (and anyone else standing behind the batter) blocks the ball.
      for (const f of this.fielders) f.root.visible = this.view !== 'bat' || f.root.position.z < -0.5;
    }
    if (this.batMeshes) { this.batMeshes[0].visible = this.striker.root.visible; this.batMeshes[1].visible = this.nonStriker.root.visible; }
    if (this.ready && this.taping) this._recTape();
    this._draw(dt);
  }

  _draw(dt) {
    this._updateFireworks(dt);
    if (this.crowdShader) { this.excite = Math.max(0, this.excite - dt * 0.25); this.crowdShader.uniforms.uTime.value += dt; this.crowdShader.uniforms.uEx.value = Math.min(1, this.excite); }
    this._updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
    this._adapt(dt);
  }

  _updateBats() {
    const v = new THREE.Vector3(), e = new THREE.Vector3(), q = new THREE.Quaternion();
    const ik = this.batOn && this._strikerIK();
    [[this.striker, this.batMeshes[0]], [this.nonStriker, this.batMeshes[1]]].forEach(([a, bat], i) => {
      if (i === 0 && ik) return;
      const h = a.bones.RightHand, f = a.bones.RightForeArm;
      if (!h || !f) return;
      h.getWorldPosition(v); f.getWorldPosition(e);
      bat.position.copy(v);
      const dir = v.clone().sub(e).normalize();
      q.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.lerp(new THREE.Vector3(0, -1, 0), 0.35).normalize());
      bat.quaternion.copy(q);
    });
  }

  // ---------- broadcast replays: a rolling recording of the last few seconds ----------
  // Every frame stores where everyone is (body and limbs, not fingers), the ball, the stumps and the
  // bats. A replay plays a stretch of it back slowly from another camera.
  _initTape() {
    const objs = [], rots = [];
    for (const a of this.athletes) {
      objs.push(a.root);
      for (const [n, b] of Object.entries(a.bones)) {
        if (/Hand(Thumb|Index|Middle|Ring|Pinky)|_End|Eye/.test(n)) continue;
        if (n === 'Hips') objs.push(b); else rots.push(b);
      }
    }
    objs.push(...this.stumpsBat, ...this.batMeshes);
    this.tape = { objs, rots, size: objs.length * 8 + rots.length * 4 + 5, n: 0, head: 0, N: 900, frames: [], times: new Float64Array(900) };
    for (let i = 0; i < this.tape.N; i++) this.tape.frames.push(new Float32Array(this.tape.size));
    this.taping = false;
  }

  tapeStart() { if (this.tape) { this.tape.n = 0; this.tape.head = 0; this.taping = true; } }
  tapeStop() { this.taping = false; }

  _recTape() {
    const T = this.tape, f = T.frames[T.head];
    let k = 0;
    for (const o of T.objs) { f[k++] = o.position.x; f[k++] = o.position.y; f[k++] = o.position.z; f[k++] = o.quaternion.x; f[k++] = o.quaternion.y; f[k++] = o.quaternion.z; f[k++] = o.quaternion.w; f[k++] = o.visible ? 1 : 0; }
    for (const o of T.rots) { f[k++] = o.quaternion.x; f[k++] = o.quaternion.y; f[k++] = o.quaternion.z; f[k++] = o.quaternion.w; }
    const b = this.ball.position; f[k++] = b.x; f[k++] = b.y; f[k++] = b.z; f[k++] = this.ball.visible ? 1 : 0; f[k++] = this.bailMat.emissive.r;
    T.times[T.head] = this.time;
    T.head = (T.head + 1) % T.N; T.n = Math.min(T.N, T.n + 1);
  }

  get tapeSpan() { const T = this.tape; if (!T || !T.n) return null; return { from: T.times[(T.head - T.n + T.N) % T.N], to: T.times[(T.head - 1 + T.N) % T.N] }; }

  _applyTape(t) {
    const T = this.tape; if (!T.n) return;
    // newest frame at or before t
    let lo = 0, hi = T.n - 1;
    const at = (i) => (T.head - T.n + i + T.N) % T.N;
    if (t <= T.times[at(0)]) hi = 0;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (T.times[at(m)] <= t) lo = m; else hi = m - 1; }
    const i0 = at(lo), i1 = at(Math.min(T.n - 1, lo + 1));
    const t0 = T.times[i0], t1 = T.times[i1], u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
    const A = T.frames[i0], Bf = T.frames[i1];
    const qa = this._qa || (this._qa = new THREE.Quaternion()), qb = this._qb || (this._qb = new THREE.Quaternion());
    let k = 0;
    for (const o of T.objs) {
      o.position.set(A[k] + (Bf[k] - A[k]) * u, A[k + 1] + (Bf[k + 1] - A[k + 1]) * u, A[k + 2] + (Bf[k + 2] - A[k + 2]) * u);
      qa.set(A[k + 3], A[k + 4], A[k + 5], A[k + 6]); qb.set(Bf[k + 3], Bf[k + 4], Bf[k + 5], Bf[k + 6]);
      o.quaternion.slerpQuaternions(qa, qb, u);
      o.visible = true;          // replays show everyone, even those hidden in the batting view
      k += 8;
    }
    for (const o of T.rots) { qa.set(A[k], A[k + 1], A[k + 2], A[k + 3]); qb.set(Bf[k], Bf[k + 1], Bf[k + 2], Bf[k + 3]); o.quaternion.slerpQuaternions(qa, qb, u); k += 4; }
    this.setBall({ x: A[k] + (Bf[k] - A[k]) * u, y: A[k + 1] + (Bf[k + 1] - A[k + 1]) * u, z: A[k + 2] + (Bf[k + 2] - A[k + 2]) * u }, A[k + 3] > 0.5);
    this.bailMat.emissive.setRGB(A[k + 4], 0, 0);
    for (const a of this.athletes) { a.blob.position.set(a.root.position.x, 0.012, a.root.position.z); a.blob.visible = a.root.visible; }
    this.liveBat.visible = false;
  }

  // segs: [{ from, to, speed, view }] in scene time. onDone runs when the last one ends.
  startReplay(segs, onDone) {
    const span = this.tapeSpan; if (!span) { onDone?.(); return; }
    this.taping = false;
    const list = segs.map((s) => ({ ...s, from: Math.max(span.from, s.from), to: Math.min(span.to, s.to) })).filter((s) => s.to > s.from + 0.05);
    if (!list.length) { onDone?.(); return; }
    this.replay = { segs: list, i: -1, t: 0, onDone, prevView: this.view };
    this._nextSeg();
  }
  _nextSeg() {
    const R = this.replay; R.i++;
    if (R.i >= R.segs.length) return this.stopReplay(true);
    const s = R.segs[R.i]; R.t = s.from;
    this._applyTape(R.t);
    this.setView(s.view, s.view === 'tv' ? this.ball : null);
    if (s.view === 'tv') { this.camera.position.set(-10 * this.side, 14, 22); }
  }
  _stepReplay(dt) {
    const R = this.replay, s = R.segs[R.i];
    R.t += dt * s.speed;
    if (R.t >= s.to) { this._nextSeg(); return; }
    this._applyTape(R.t);
  }
  stopReplay(finished) {
    const R = this.replay; if (!R) return;
    this.replay = null;
    R.onDone?.(finished);
  }

  // ---------- fireworks over the stands for a six ----------
  _initFireworks() {
    const N = 1500;
    const g = new THREE.BufferGeometry();
    this.fw = { N, pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), col: new Float32Array(N * 3), life: new Float32Array(N), next: 0 };
    g.setAttribute('position', new THREE.BufferAttribute(this.fw.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.fw.col, 3));
    const dot = canvasTex(32, 32, (c) => { const gr = c.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(0, 0, 32, 32); });
    const m = new THREE.PointsMaterial({ size: 1.6, map: dot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.fwPoints = new THREE.Points(g, m); this.fwPoints.frustumCulled = false;
    this.scene.add(this.fwPoints);
    this.fwQueue = [];
  }

  // Bursts of fireworks above the stands, around azimuth `az` (radians, scene), over a couple of seconds.
  fireworks(az = 0, bursts = 7) {
    for (let i = 0; i < bursts; i++) this.fwQueue.push({ at: this.time + i * 0.28 + Math.random() * 0.15, az: az + (Math.random() - 0.5) * 1.4 });
  }

  _updateFireworks(dt) {
    const F = this.fw; if (!F) return;
    const cols = [[1, 0.82, 0.25], [1, 0.25, 0.45], [0.3, 0.9, 1], [0.6, 1, 0.4], [0.8, 0.5, 1], [1, 1, 1]];
    for (let q = this.fwQueue.length - 1; q >= 0; q--) {
      const b = this.fwQueue[q]; if (this.time < b.at) continue;
      this.fwQueue.splice(q, 1);
      const r = 92 + Math.random() * 14, cx = Math.sin(b.az) * r, cz = PITCH_MID - Math.cos(b.az) * r, cy = 42 + Math.random() * 16;
      const c = cols[(Math.random() * cols.length) | 0];
      for (let n = 0; n < 160; n++) {
        const i = F.next; F.next = (F.next + 1) % F.N;
        const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = 9 + Math.random() * 5, rr = Math.sqrt(1 - u * u);
        F.pos.set([cx, cy, cz], i * 3); F.vel.set([rr * Math.cos(th) * s, u * s + 2, rr * Math.sin(th) * s], i * 3);
        F.col.set(c, i * 3); F.life[i] = 1.6 + Math.random() * 0.6;
      }
    }
    let any = false;
    for (let i = 0; i < F.N; i++) {
      if (F.life[i] <= 0) continue;
      any = true;
      F.life[i] -= dt;
      const j = i * 3;
      F.vel[j + 1] -= 6 * dt; F.vel[j] *= 1 - 1.2 * dt; F.vel[j + 1] *= 1 - 1.2 * dt; F.vel[j + 2] *= 1 - 1.2 * dt;
      F.pos[j] += F.vel[j] * dt; F.pos[j + 1] += F.vel[j + 1] * dt; F.pos[j + 2] += F.vel[j + 2] * dt;
      if (F.life[i] <= 0) { F.pos[j + 1] = -50; continue; }
      const fade = Math.min(1, F.life[i] / 0.8);
      F.col[j] *= 0.995 + 0.005 * fade; F.col[j + 1] *= 0.99 + 0.01 * fade; F.col[j + 2] *= 0.99 + 0.01 * fade;
      if (F.life[i] < 0.5) { F.col[j] *= 0.92; F.col[j + 1] *= 0.92; F.col[j + 2] *= 0.92; }
    }
    if (any || this._fwAny) { this.fwPoints.geometry.attributes.position.needsUpdate = true; this.fwPoints.geometry.attributes.color.needsUpdate = true; }
    this._fwAny = any;
  }

  // Keeps 60 fps: lowers resolution a little if frames get slow, raises it back when there's room.
  _adapt(dt) {
    this.frameAvg = this.frameAvg * 0.97 + dt * 1000 * 0.03;
    this._adaptT = (this._adaptT || 0) + dt;
    if (this._adaptT < 2) return;
    this._adaptT = 0;
    const max = Math.min(window.devicePixelRatio, 1.5);
    if (this.frameAvg > 19 && this.pr > 0.7) this.pr = Math.max(0.7, this.pr - 0.1);
    else if (this.frameAvg < 14.5 && this.pr < max) this.pr = Math.min(max, this.pr + 0.1);
    else return;
    this.renderer.setPixelRatio(this.pr); this.resize();
  }
}
