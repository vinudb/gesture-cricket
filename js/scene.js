// The floodlit stadium, players, ball and broadcast cameras (Three.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { R, ROPE, FIELD_CENTRE } from './ball.js';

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

// ---------- athletes ----------
class Athlete {
  constructor(proto, clips, scale) {
    this.root = SkeletonUtils.clone(proto);
    this.root.scale.setScalar(scale);
    this.root.rotation.order = 'YXZ';      // lean (x) and roll (z) happen after turning to face (y)
    this.dive = null;
    this.mats = [];
    this.root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.frustumCulled = false;
        o.material = o.material.clone();
        o.material.roughness = 0.55; o.material.metalness = 0.05;
        this.mats.push(o.material);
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
  }
  tint(c1, c2) {
    for (const m of this.mats) {
      const joints = /Joint/i.test(m.name);
      m.color.set(joints ? c2 : c1);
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
      if (d < 0.15) { this.target = null; this.onArrive?.(); }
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

  _bat() {
    const g = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.56, 0.045), new THREE.MeshStandardMaterial({ color: 0xd9b779, roughness: 0.6 }));
    blade.position.y = -0.42; blade.castShadow = true;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 8), new THREE.MeshStandardMaterial({ color: 0x222222 }));
    handle.position.y = -0.0;
    g.add(blade, handle); this.scene.add(g);
    return g;
  }

  // ---------- the player's own bat, seen from behind in the batting view ----------
  _makeLiveBat() {
    const g = new THREE.Group();
    const willow = new THREE.MeshStandardMaterial({ color: 0xe2c68c, roughness: 0.5 });
    // blade: a slightly tapered box with a raised spine on the back
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.56, 0.04), willow);
    blade.position.y = -0.47;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.03), willow);
    spine.position.set(0, -0.5, -0.03);
    const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.03, 0.06, 12, 1, false), willow);
    shoulder.scale.z = 0.4; shoulder.position.y = -0.17;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.3, 12), new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.9 }));
    grip.position.y = 0.0;
    // tape bands, like the real bat
    const band = (y, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.05, 0.046), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.25 })); m.position.y = y; return m; };
    const glove = () => new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), this.gloveMat = this.gloveMat || new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.7 }));
    const g1 = glove(), g2 = glove(); g1.position.y = 0.06; g2.position.y = -0.07; g1.scale.set(1, 1.2, 0.9); g2.scale.set(1, 1.2, 0.9);
    for (const m of [blade, spine, shoulder, grip]) m.castShadow = true;
    g.add(blade, spine, shoulder, grip, band(-0.24, 0x39ff6a), band(-0.7, 0xff3fa6), g1, g2);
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

  _updateLiveBat(dt) {
    const g = this.liveBat, st = this.liveBatState;
    if (!g) return;
    g.visible = this.view === 'bat' && st.mode !== 'off';
    if (!g.visible) return;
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
        const contact = A.cross ? { h: P(0.05, 0.3, 0.3), d: rot(P(0.15, 0.95, -0.1), A.az - Math.PI / 2 * 0) } : { h: P(0.15, 0.3, -0.12), d: P(0.25, 0.25, -0.93) };
        const finish = A.def ? { h: P(0.18, 0.28, -0.05), d: P(0.15, 0.15, -0.98) }
          : A.loft ? { h: rot(P(0.3, 0.1, 0.75), A.az * 0.6), d: rot(P(-0.5, -0.2, 0.8), A.az * 0.6) }
          : { h: rot(P(0.35, 0.15, 0.35), A.az * 0.6), d: rot(P(0.2, -0.3, 0.9), A.az * 0.6) };
        const mix = (a, b, u) => ({ b: a.b + (b.b - a.b) * u, f: a.f + (b.f - a.f) * u, u: a.u + (b.u - a.u) * u });
        const back = { h: P(-0.25, 0.15, 0.4), d: P(-0.6, 0.1, 0.75) };
        let cur;
        if (k < 0.06) cur = { h: mix(back.h, contact.h, k / 0.06), d: mix(back.d, contact.d, k / 0.06) };
        else if (k < 0.36) { const u = (k - 0.06) / 0.3; cur = { h: mix(contact.h, finish.h, u), d: mix(contact.d, finish.d, u) }; }
        else if (k < 0.9) cur = finish;
        else if (k < 1.5) { const u = (k - 0.9) / 0.6; cur = { h: mix(finish.h, hh, u), d: mix(finish.d, dd, u) }; }
        else { st.anim = null; cur = { h: hh, d: dd }; }
        hh = cur.h; dd = cur.d;
      }
      this._bfu(hh, st.h); this._bfu(dd, st.d).normalize();
      h = st.h; d = st.d;
    }
    // smooth on screen without adding much delay
    const want = this._lbP || (this._lbP = new THREE.Vector3());
    want.copy(hip).add(h);
    if (!this._lbInit) { g.position.copy(want); this._lbInit = true; } else g.position.lerp(want, 1 - Math.exp(-30 * dt));
    const down = this._lbDown || (this._lbDown = new THREE.Vector3(0, -1, 0));
    const q = this._lbQ || (this._lbQ = new THREE.Quaternion());
    q.setFromUnitVectors(down, d.clone().normalize());
    g.quaternion.slerp(q, 1 - Math.exp(-30 * dt));
  }

  // Lays out the field and batters for this ball. fielders: [{x,z,keeper}]
  setupBall(field, side, batTeam, bowlTeam) {
    this.side = side;
    this.homeField = field;
    this.fielders.forEach((f, i) => {
      const p = field[i]; f.target = null; f.onArrive = null;
      f.stand(); f.override = null;
      f.root.position.set(p.x, 0, p.z); f.face(0, -6); f.play(p.keeper ? 'sneak_pose' : 'idle');
      f.root.visible = true;
      f.tint(bowlTeam.c1, bowlTeam.c2);
    });
    this.bowler.tint(bowlTeam.c1, bowlTeam.c2);
    this.striker.tint(batTeam.c1, batTeam.c2); this.nonStriker.tint(batTeam.c1, batTeam.c2);
    this.striker.target = null; this.nonStriker.target = null; this.striker.onArrive = this.nonStriker.onArrive = null;
    this.striker.root.position.set(-0.42 * side, 0, -0.95); this.striker.root.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2; this.striker.play('sneak_pose');
    this.nonStriker.root.position.set(0.9 * side, 0, -21.4); this.nonStriker.face(0.9 * side, -10); this.nonStriker.play('idle');
    this.bowler.target = null; this.bowler.override = null; this.bowler.onArrive = null;
    this.bowler.root.position.set(-0.55, 0, -34); this.bowler.face(-0.4, 0); this.bowler.play('idle');
    this.resetStumps();
    this.setBall({ x: 0, y: 0, z: 0 }, false);
  }

  // ---------- bowler ----------
  // Runs in for `runup` seconds, delivers with a full over-arm action, release at `releaseAt` (scene time).
  startRunup(kind, releaseAt) {
    const b = this.bowler, start = this.time;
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

  followThrough() {
    const b = this.bowler;
    b.runTo(-1.4, -16.8, 3.2);
    b.onArrive = () => { b.play('idle'); b.face(0, 0); };
  }

  handPos() {
    const h = this.bowler.bones.RightHand, v = new THREE.Vector3();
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
    this.time += dt;
    if (this.ready) {
      for (const a of this.athletes) {
        a.update(dt);
        a.blob.position.set(a.root.position.x, 0.012, a.root.position.z);
        a.blob.visible = a.root.visible;
      }
      this._updateBats();
      this._updateLiveBat(dt);
    }
    this._updateStumps(dt);
    if (this.crowdShader) { this.excite = Math.max(0, this.excite - dt * 0.25); this.crowdShader.uniforms.uTime.value = this.time; this.crowdShader.uniforms.uEx.value = Math.min(1, this.excite); }
    this.boardTex.offset.x = (this.time * 0.01) % 1;
    if (this.ready) this.striker.root.visible = this.nonStriker.root.visible = this.view !== 'bat';
    if (this.batMeshes) { this.batMeshes[0].visible = this.striker.root.visible; this.batMeshes[1].visible = this.nonStriker.root.visible; }
    this._updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
    this._adapt(dt);
  }

  _updateBats() {
    const v = new THREE.Vector3(), e = new THREE.Vector3(), q = new THREE.Quaternion();
    [[this.striker, this.batMeshes[0]], [this.nonStriker, this.batMeshes[1]]].forEach(([a, bat]) => {
      const h = a.bones.RightHand, f = a.bones.RightForeArm;
      if (!h || !f) return;
      h.getWorldPosition(v); f.getWorldPosition(e);
      bat.position.copy(v);
      const dir = v.clone().sub(e).normalize();
      q.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.lerp(new THREE.Vector3(0, -1, 0), 0.35).normalize());
      bat.quaternion.copy(q);
    });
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
