class AudioManager {
  constructor() {
    this.context = null;
    this.enabled = true;
  }

  ensureContext() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) this.context = new AudioContext();
    }
    if (this.context?.state === "suspended") this.context.resume();
    return this.context;
  }

  tone(frequency, duration, options = {}) {
    if (!this.enabled) return;
    const context = this.ensureContext();
    if (!context) return;

    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    oscillator.type = options.type || "sine";
    oscillator.frequency.setValueAtTime(frequency, now);
    if (options.to) oscillator.frequency.exponentialRampToValueAtTime(options.to, now + duration);
    gain.gain.setValueAtTime(options.volume || 0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  playScan() {
    this.tone(180, 0.45, { to: 520, type: "sine", volume: 0.018 });
  }

  playDetection(critical = false) {
    if (critical) {
      this.tone(420, 0.45, { to: 260, type: "sawtooth", volume: 0.035 });
      setTimeout(() => this.tone(280, 0.32, { type: "square", volume: 0.022 }), 180);
      return;
    }
    this.tone(720, 0.18, { to: 1040, type: "sine", volume: 0.03 });
    setTimeout(() => this.tone(1160, 0.16, { type: "sine", volume: 0.025 }), 150);
  }

  playSuccess() {
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      setTimeout(() => this.tone(frequency, 0.32, { type: "sine", volume: 0.022 }), index * 100);
    });
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.playSuccess();
    return this.enabled;
  }
}

window.AudioManager = AudioManager;
