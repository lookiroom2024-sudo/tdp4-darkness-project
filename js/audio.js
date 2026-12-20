// Authentic TDP4 WebAudio Sprite Engine (sfx_game.mp3 + sfx_game.json + map music)
class TDP4Audio {
  constructor() {
    this.ctx = null;
    this.sfxBuffer = null;
    this.sprites = null;
    this.muted = false;
    this.musicEl = null;
    this.musicSrc = null;
    this.lastPlayed = new Map();
    this.activeCount = 0;
    this.ready = false;
    this._rawMp3 = null;
  }

  async init() {
    try {
      const [jsonRes, mp3Res] = await Promise.all([
        fetch('assets/audio/sfx_game.json'),
        fetch('assets/audio/sfx_game.mp3')
      ]);
      this.sprites = await jsonRes.json();
      this._rawMp3 = await mp3Res.arrayBuffer();
      this.ready = true;
    } catch (e) {
      console.warn('Audio preload failed:', e);
    }
  }

  async unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch (_) {}
    }
    if (!this.sfxBuffer && this._rawMp3 && this.ctx) {
      try {
        const copy = this._rawMp3.slice(0);
        this.sfxBuffer = await this.ctx.decodeAudioData(copy);
        this._rawMp3 = null;
      } catch (e) {
        console.warn('Audio decode failed:', e);
      }
    }
    if (this.musicEl && !this.muted && this.musicEl.paused) {
      this.musicEl.play().catch(() => {});
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.musicEl) {
      this.musicEl.muted = m;
      if (!m && this.musicEl.paused) this.musicEl.play().catch(() => {});
    }
  }

  playMusic(src) {
    if (this.musicSrc === src && this.musicEl) {
      if (!this.muted && this.musicEl.paused) this.musicEl.play().catch(() => {});
      return;
    }
    if (this.musicEl) {
      this.musicEl.pause();
      this.musicEl = null;
    }
    this.musicSrc = src;
    const el = new Audio(src);
    el.loop = true;
    el.volume = 0.24;
    el.muted = this.muted;
    this.musicEl = el;
    if (!this.muted) el.play().catch(() => {});
  }

  stopMusic() {
    if (this.musicEl) {
      this.musicEl.pause();
      this.musicEl.currentTime = 0;
    }
  }

  play(key, volume = 0.7, distPx = 0, pan = 0) {
    if (this.muted || !this.ctx || !this.sfxBuffer || !this.sprites) return;
    const sp = this.sprites[key];
    if (!sp) return;
    const now = performance.now();
    const prev = this.lastPlayed.get(key) || 0;
    if (now - prev < 35) return;
    if (this.activeCount >= 24) return;
    // Distance attenuation (audible up to 1100 px)
    let gainVal = volume;
    if (distPx > 120) {
      gainVal *= Math.max(0, 1 - (distPx - 120) / 1000);
    }
    if (gainVal < 0.03) return;
    this.lastPlayed.set(key, now);

    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.sfxBuffer;
      const gain = this.ctx.createGain();
      gain.gain.value = gainVal;
      if (this.ctx.createStereoPanner) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.value = Math.max(-0.85, Math.min(0.85, pan));
        src.connect(gain);
        gain.connect(panner);
        panner.connect(this.ctx.destination);
      } else {
        src.connect(gain);
        gain.connect(this.ctx.destination);
      }
      this.activeCount++;
      src.onended = () => { this.activeCount = Math.max(0, this.activeCount - 1); };
      src.start(0, sp.start / 1000, sp.duration / 1000);
    } catch (_) {}
  }

  playDeath(race) {
    if (race === 'race2') {
      this.play('death_robot_' + Math.floor(Math.random() * 5) + '.mp3', 0.65);
    } else if (race === 'race3') {
      this.play('death_mutant_' + Math.floor(Math.random() * 5) + '.mp3', 0.65);
    } else {
      this.play('death_human_man_' + Math.floor(Math.random() * 7) + '.mp3', 0.65);
    }
  }
}

window.TDP4Audio = TDP4Audio;
