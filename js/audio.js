// Synthesised stadium sound: crowd bed, bat crack, stumps, cheers. No audio files.
export class Sfx {
  constructor() { this.ctx = null; this.on = true; this.voice = true; this.voiceName = ''; this.crowd = 'six'; }
  // crowd: 'six' = silent except a roar for sixes (and the winning moment), 'all' = full crowd, 'off' = none
  setCrowd(m) { this.crowd = m; if (this.bed) this.bed.gain.value = m === 'all' ? 0.16 : 0; }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    const comp = c.createDynamicsCompressor(); comp.connect(c.destination);
    this.master = c.createGain(); this.master.gain.value = this.on ? 0.9 : 0; this.master.connect(comp);
    const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
    this.pink = buf;
    // crowd bed: looping pink noise through a voice-band filter, gently swelling
    const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 0.6;
    this.bed = c.createGain(); this.bed.gain.value = this.crowd === 'all' ? 0.16 : 0;
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.13; lg.gain.value = this.crowd === 'all' ? 0.04 : 0; lfo.connect(lg); lg.connect(this.bed.gain); lfo.start();
    src.connect(f); f.connect(this.bed); this.bed.connect(this.master); src.start();
  }

  // Full-crowd mode only: the murmur builds as a chase gets tight (0 calm … 1 nail-biter).
  setTension(x) { if (this.bed && this.crowd === 'all') this.bed.gain.value = 0.16 + 0.2 * Math.max(0, Math.min(1, x)); }

  setOn(v) { this.on = v; if (this.master) this.master.gain.value = v ? 0.9 : 0; }

  _noise(dur, { f = 2000, type = 'lowpass', q = 0.7, vol = 0.4, at, attack = 0.004 } = {}) {
    const c = this.ctx; if (!c) return;
    const t = at ?? c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.pink;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  _tone(fr, dur, { type = 'sine', to, vol = 0.3, at } = {}) {
    const c = this.ctx; if (!c) return;
    const t = at ?? c.currentTime;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(fr, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }

  // q: 0..1 how sweetly it was timed
  bat(q = 1) {
    this._noise(0.09, { f: 2400 + q * 1800, type: 'bandpass', q: 1.4, vol: 0.9 });
    this._tone(820 + q * 300, 0.12, { type: 'triangle', to: 500, vol: 0.35 * (0.5 + q) });
    if (q > 0.85) this._tone(1650, 0.08, { vol: 0.15 });
  }
  edge() { this._noise(0.06, { f: 4200, type: 'highpass', vol: 0.45 }); this._tone(1500, 0.05, { vol: 0.12 }); }
  bounce() { this._noise(0.07, { f: 350, vol: 0.35 }); }
  release() { this._noise(0.12, { f: 900, type: 'bandpass', vol: 0.12 }); }
  stumps() {
    const n = this.ctx?.currentTime || 0;
    [0, 0.03, 0.07].forEach((d, i) => { this._tone(520 - i * 70, 0.18, { type: 'square', to: 300, vol: 0.12, at: n + d }); this._noise(0.12, { f: 1800, type: 'bandpass', vol: 0.4, at: n + d }); });
  }
  cheer(size = 1, big = false) {
    const c = this.ctx; if (!c || this.crowd === 'off' || (this.crowd === 'six' && !big)) return;
    this._noise(2.4 + size, { f: 900, type: 'bandpass', q: 0.5, vol: 0.35 + 0.3 * size, attack: 0.25 });
    this._noise(1.8 + size, { f: 2600, type: 'bandpass', q: 0.8, vol: 0.12 + 0.12 * size, attack: 0.3 });
    if (size >= 1) {
      // horn + drum fanfare
      const n = c.currentTime;
      [0, 0.18, 0.36, 0.54].forEach((d, i) => this._tone([392, 392, 523, 659][i], 0.16, { type: 'sawtooth', vol: 0.06, at: n + 0.2 + d }));
      [0, 0.12, 0.24, 0.48, 0.6].forEach((d) => this._tone(90, 0.18, { to: 50, vol: 0.4, at: n + 0.15 + d }));
    }
  }
  groan() { if (this.crowd !== 'all') return; this._noise(1.4, { f: 450, type: 'bandpass', q: 0.6, vol: 0.3, attack: 0.15 }); }
  ooh() { if (this.crowd !== 'all') return; this._noise(1.0, { f: 650, type: 'bandpass', q: 1.2, vol: 0.32, attack: 0.08 }); }
  click() { this._tone(900, 0.05, { vol: 0.15 }); }

  // English voices this browser offers, best first.
  voices() {
    if (!window.speechSynthesis) return [];
    const score = (v) => {
      let k = 0;
      if (/natural|neural|premium|enhanced|online/i.test(v.name)) k += 40;      // the newer, far more human voices
      if (/en[-_](GB|AU|NZ|ZA|IE)/i.test(v.lang)) k += 20;                      // a British or Australian commentator
      else if (/en[-_]US/i.test(v.lang)) k += 8;
      if (/google uk english male|ryan|william|daniel|arthur|oliver|thomas|lee|gordon|guy|liam/i.test(v.name)) k += 12;
      if (/female|samantha|karen|moira|tessa|zira|susan|serena/i.test(v.name)) k -= 4;
      if (/compact|eloquence|bad news|bells|bubbles|cellos|jester|organ|trinoids|whisper|wobble|zarvox|albert|boing|superstar|grandpa|grandma|rocko|shelley|flo|eddy|reed|sandy/i.test(v.name)) k -= 60;
      return k;
    };
    return speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)).sort((a, b) => score(b) - score(a));
  }

  // level 0 = calm, 1 = lively, 2 = big moment (six, wicket, win): faster and higher, like a commentator off his seat.
  say(text, level = 1) {
    if (!this.voice || !this.on || !window.speechSynthesis) return;
    try {
      speechSynthesis.cancel();
      const list = this.voices();
      const v = (this.voiceName && list.find((x) => x.name === this.voiceName)) || list[0];
      // Short bursts sound more excited than one long sentence: speak each sentence on its own.
      const parts = Array.isArray(text) ? text : String(text).match(/[^.!?]+[.!?]*/g) || [text];
      parts.forEach((part, i) => {
        const u = new SpeechSynthesisUtterance(part.trim());
        const first = i === 0;
        u.rate = [1.0, 1.1, 1.18][level] + (first && level === 2 ? 0.05 : 0);
        u.pitch = [1.0, 1.08, first && level === 2 ? 1.28 : 1.16][level];
        u.volume = 1;
        if (v) { u.voice = v; u.lang = v.lang; }
        speechSynthesis.speak(u);
      });
    } catch { /* speech not available */ }
  }
}
