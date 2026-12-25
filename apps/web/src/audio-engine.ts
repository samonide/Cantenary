export interface NaveAudioOptions {
  createContext?: () => AudioContext;
}

/** Deterministic Mulberry32 PRNG for reproducible noise buffers & nave impulse response. */
function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Procedural WebAudio nave soundscape (§3.3):
 * - Muted by default; lazily initializes AudioContext only on first unmute click.
 * - Cancels pending mute suspendTimer on unmute to avoid mute/unmute race conditions.
 * - Layer 1: 4s pink/brown room tone + 55Hz/82.4Hz stone drones with 0.07Hz LFO.
 * - Layer 2: Hoist pulley band-passed clicks + low timber creak.
 * - Layer 3: Limestone seat thud + scrape routed through 2.2s procedural nave ConvolverNode.
 */
export class NaveAudioEngine {
  private readonly createContextFn: (() => AudioContext) | undefined;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuffer4s: AudioBuffer | null = null;
  private shortNoiseBuffer: AudioBuffer | null = null;
  private muted = true;
  private documentHidden = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: NaveAudioOptions = {}) {
    this.createContextFn = options.createContext;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggle(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (!nextMuted) {
      if (this.suspendTimer !== null) {
        clearTimeout(this.suspendTimer);
        this.suspendTimer = null;
      }
      this.ensureInitialized();
      if (!this.ctx || !this.masterGain) return;
      if (!this.documentHidden) {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(1, now + 0.35);
      return;
    }

    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0, now + 0.25);

    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
    }
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.muted && this.ctx) {
        void this.ctx.suspend();
      }
    }, 280);
  }

  public setDocumentHidden(hidden: boolean): void {
    this.documentHidden = hidden;
    if (!this.ctx) return;
    if (hidden) {
      void this.ctx.suspend();
    } else if (!this.muted) {
      if (this.suspendTimer !== null) {
        clearTimeout(this.suspendTimer);
        this.suspendTimer = null;
      }
      void this.ctx.resume();
    }
  }

  /** Layer 2: Hoist pulley band-passed clicks (800-1150 Hz) + low timber creak (140 -> 95 Hz). */
  public triggerHoistDescent(): void {
    if (this.muted || this.documentHidden || !this.ctx || !this.dryBus || !this.shortNoiseBuffer) {
      return;
    }
    if (this.ctx.state !== "running") return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const clickOffsets = [0.02, 0.24, 0.52, 0.84];
    const clickFreqs = [840, 980, 1120, 910];

    for (let i = 0; i < clickOffsets.length; i++) {
      const start = now + clickOffsets[i]!;
      const src = ctx.createBufferSource();
      src.buffer = this.shortNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(clickFreqs[i]!, start);
      bp.Q.setValueAtTime(6.0, start);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.065, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.08);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.dryBus);
      if (this.reverbSend) g.connect(this.reverbSend);

      src.start(start);
      src.stop(start + 0.09);
    }

    // Soft low triangle timber creak (140 Hz -> 95 Hz over 0.45s)
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(140, now + 0.04);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.49);

    const creakFilter = ctx.createBiquadFilter();
    creakFilter.type = "lowpass";
    creakFilter.frequency.setValueAtTime(320, now + 0.04);

    const creakGain = ctx.createGain();
    creakGain.gain.setValueAtTime(0.0001, now + 0.04);
    creakGain.gain.linearRampToValueAtTime(0.035, now + 0.12);
    creakGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.49);

    osc.connect(creakFilter);
    creakFilter.connect(creakGain);
    creakGain.connect(this.dryBus);
    if (this.reverbSend) creakGain.connect(this.reverbSend);

    osc.start(now + 0.04);
    osc.stop(now + 0.51);
  }

  /** Layer 3: Limestone seat thud (92 -> 34 Hz) + scrape + 2.2s procedural nave reverb. */
  public triggerStoneContact(): void {
    if (this.muted || this.documentHidden || !this.ctx || !this.dryBus || !this.shortNoiseBuffer) {
      return;
    }
    if (this.ctx.state !== "running") return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Dry limestone thud
    const thud = ctx.createOscillator();
    thud.type = "sine";
    thud.frequency.setValueAtTime(92, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.14);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.16, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    thud.connect(thudGain);
    thudGain.connect(this.dryBus);
    if (this.reverbSend) thudGain.connect(this.reverbSend);
    thud.start(now);
    thud.stop(now + 0.18);

    // Limestone mortar scrape (400-1600 Hz bandpass)
    const scrape = ctx.createBufferSource();
    scrape.buffer = this.shortNoiseBuffer;

    const scrapeBp = ctx.createBiquadFilter();
    scrapeBp.type = "bandpass";
    scrapeBp.frequency.setValueAtTime(900, now);
    scrapeBp.Q.setValueAtTime(1.1, now);

    const scrapeGain = ctx.createGain();
    scrapeGain.gain.setValueAtTime(0.045, now);
    scrapeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

    scrape.connect(scrapeBp);
    scrapeBp.connect(scrapeGain);
    scrapeGain.connect(this.dryBus);
    if (this.reverbSend) scrapeGain.connect(this.reverbSend);
    scrape.start(now);
    scrape.stop(now + 0.07);
  }

  /** A mallet on a chisel: three short, slightly detuned partials. */
  public triggerChisel(): void {
    const detune = 0.97 + Math.random() * 0.06;
    this.ring([[1870, 0.03], [2710, 0.018], [4100, 0.009]], 0.22, "triangle", detune);
  }

  /** A far bell. */
  public triggerBell(): void {
    this.ring([[196, 0.06], [233.5, 0.034], [294, 0.024], [392, 0.02], [523, 0.01]], 8, "sine", 1);
  }

  private ring(partials: [number, number][], seconds: number, type: OscillatorType, detune: number): void {
    if (this.muted || this.documentHidden || !this.ctx || !this.dryBus || this.ctx.state === "closed") return;
    const now = this.ctx.currentTime;
    for (const [frequency, level] of partials) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(frequency * detune, now);
      gain.gain.setValueAtTime(level, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
      osc.connect(gain);
      gain.connect(this.dryBus);
      if (this.reverbSend) gain.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + seconds);
    }
  }

  public dispose(): void {
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.masterGain = null;
    this.dryBus = null;
    this.reverbSend = null;
  }

  private ensureInitialized(): void {
    if (this.ctx) return;

    const AudioCtxCtor =
      typeof window !== "undefined"
        ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    const ctx = this.createContextFn ? this.createContextFn() : AudioCtxCtor ? new AudioCtxCtor() : null;
    if (!ctx) return;

    this.ctx = ctx;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0, ctx.currentTime);
    masterGain.connect(ctx.destination);
    this.masterGain = masterGain;

    const dryBus = ctx.createGain();
    dryBus.gain.setValueAtTime(1, ctx.currentTime);
    dryBus.connect(masterGain);
    this.dryBus = dryBus;

    // 2.2s deterministic stereo nave impulse response through 1200 Hz lowpass
    const irLen = Math.floor(ctx.sampleRate * 2.2);
    const irBuffer = ctx.createBuffer(2, irLen, ctx.sampleRate);
    const prng = makePrng(1163);
    for (let ch = 0; ch < 2; ch++) {
      const data = irBuffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < irLen; i++) {
        const t = i / ctx.sampleRate;
        const env = Math.pow(Math.max(0, 1 - t / 2.2), 2.8);
        const white = prng() * 2 - 1;
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env;
      }
    }

    const convolver = ctx.createConvolver();
    convolver.buffer = irBuffer;
    const wetFilter = ctx.createBiquadFilter();
    wetFilter.type = "lowpass";
    wetFilter.frequency.setValueAtTime(1200, ctx.currentTime);

    const reverbSend = ctx.createGain();
    reverbSend.gain.setValueAtTime(0.32, ctx.currentTime);
    reverbSend.connect(convolver);
    convolver.connect(wetFilter);
    wetFilter.connect(masterGain);
    this.reverbSend = reverbSend;

    // 4s pink/brown noise buffer for Layer 1 room tone
    const roomLen = Math.floor(ctx.sampleRate * 4);
    const roomBuf = ctx.createBuffer(1, roomLen, ctx.sampleRate);
    const roomData = roomBuf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < roomLen; i++) {
      const white = prng() * 2 - 1;
      brown = (brown + 0.02 * white) / 1.02;
      roomData[i] = Math.max(-1, Math.min(1, brown * 3.4));
    }
    this.noiseBuffer4s = roomBuf;

    // 0.15s white noise buffer for hoist clicks & limestone scrape
    const shortLen = Math.floor(ctx.sampleRate * 0.15);
    const shortBuf = ctx.createBuffer(1, shortLen, ctx.sampleRate);
    const shortData = shortBuf.getChannelData(0);
    for (let i = 0; i < shortLen; i++) {
      shortData[i] = prng() * 2 - 1;
    }
    this.shortNoiseBuffer = shortBuf;

    // Layer 1: Nave room tone + 55 Hz / 82.4 Hz stone resonance drones + 0.07 Hz LFO
    const roomSrc = ctx.createBufferSource();
    roomSrc.buffer = this.noiseBuffer4s;
    roomSrc.loop = true;

    const roomFilter = ctx.createBiquadFilter();
    roomFilter.type = "lowpass";
    roomFilter.frequency.setValueAtTime(180, ctx.currentTime);
    roomFilter.Q.setValueAtTime(0.7, ctx.currentTime);

    const roomGain = ctx.createGain();
    roomGain.gain.setValueAtTime(0.035, ctx.currentTime);

    roomSrc.connect(roomFilter);
    roomFilter.connect(roomGain);
    roomGain.connect(masterGain);
    roomSrc.start(ctx.currentTime);

    // wind: the same noise, higher and slowly wandering
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer4s;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.frequency.setValueAtTime(320, ctx.currentTime);
    windFilter.Q.setValueAtTime(0.8, ctx.currentTime);
    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.11, ctx.currentTime);
    const windLfo = ctx.createOscillator();
    windLfo.frequency.setValueAtTime(0.07, ctx.currentTime);
    const windDepth = ctx.createGain();
    windDepth.gain.setValueAtTime(130, ctx.currentTime);
    windLfo.connect(windDepth);
    windDepth.connect(windFilter.frequency);
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);
    windSrc.start(ctx.currentTime);
    windLfo.start(ctx.currentTime);

    const droneA1 = ctx.createOscillator();
    droneA1.type = "sine";
    droneA1.frequency.setValueAtTime(55, ctx.currentTime);
    const droneA1Gain = ctx.createGain();
    droneA1Gain.gain.setValueAtTime(0.012, ctx.currentTime);
    droneA1.connect(droneA1Gain);
    droneA1Gain.connect(masterGain);
    droneA1.start(ctx.currentTime);

    const droneE2 = ctx.createOscillator();
    droneE2.type = "sine";
    droneE2.frequency.setValueAtTime(82.4, ctx.currentTime);
    const droneE2Gain = ctx.createGain();
    droneE2Gain.gain.setValueAtTime(0.008, ctx.currentTime);
    droneE2.connect(droneE2Gain);
    droneE2Gain.connect(masterGain);
    droneE2.start(ctx.currentTime);

    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(0.07, ctx.currentTime);
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(0.003, ctx.currentTime);
    lfo.connect(lfoDepth);
    lfoDepth.connect(droneA1Gain.gain);
    lfoDepth.connect(droneE2Gain.gain);
    lfo.start(ctx.currentTime);
  }
}
