// Synthesised stadium sound: crowd bed, bat crack, stumps, cheers. No audio files.
export class Sfx {
  constructor() { this.ctx = null; this.on = true; this.voice = true; }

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
    this.bed = c.createGain(); this.bed.gain.value = 0.16;
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.13; lg.gain.value = 0.04; lfo.connect(lg); lg.connect(this.bed.gain); lfo.start();
    src.connect(f); f.connect(this.bed); this.bed.connect(this.master); src.start();
  }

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
  cheer(size = 1) {
    const c = this.ctx; if (!c) return;
    this._noise(2.4 + size, { f: 900, type: 'bandpass', q: 0.5, vol: 0.35 + 0.3 * size, attack: 0.25 });
    this._noise(1.8 + size, { f: 2600, type: 'bandpass', q: 0.8, vol: 0.12 + 0.12 * size, attack: 0.3 });
    if (size >= 1) {
      // horn + drum fanfare
      const n = c.currentTime;
      [0, 0.18, 0.36, 0.54].forEach((d, i) => this._tone([392, 392, 523, 659][i], 0.16, { type: 'sawtooth', vol: 0.06, at: n + 0.2 + d }));
      [0, 0.12, 0.24, 0.48, 0.6].forEach((d) => this._tone(90, 0.18, { to: 50, vol: 0.4, at: n + 0.15 + d }));
    }
  }
  groan() { this._noise(1.4, { f: 450, type: 'bandpass', q: 0.6, vol: 0.3, attack: 0.15 }); }
  ooh() { this._noise(1.0, { f: 650, type: 'bandpass', q: 1.2, vol: 0.32, attack: 0.08 }); }
  click() { this._tone(900, 0.05, { vol: 0.15 }); }

  say(text) {
    if (!this.voice || !this.on || !window.speechSynthesis) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.08; u.pitch = 1; u.volume = 1;
      const v = speechSynthesis.getVoices().find((x) => /en[-_](IN|GB|AU)/i.test(x.lang)) || speechSynthesis.getVoices().find((x) => /^en/i.test(x.lang));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch { /* speech not available */ }
  }
}
