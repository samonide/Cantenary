import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NaveAudioEngine } from "./audio-engine.js";

function createMockAudioContext() {
  const createdNodes = {
    gains: 0,
    oscillators: 0,
    filters: 0,
    convolvers: 0,
    bufferSources: 0,
  };
  let state: AudioContextState = "running";

  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    exponentialRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    cancelScheduledValues: vi.fn(),
  });
  let param = makeParam();

  const makeNode = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  });

  const ctx = {
    sampleRate: 44100,
    currentTime: 10,
    get state() {
      return state;
    },
    destination: {},
    resume: vi.fn(async () => {
      state = "running";
    }),
    suspend: vi.fn(async () => {
      state = "suspended";
    }),
    close: vi.fn(async () => {
      state = "closed";
    }),
    createGain: vi.fn(() => {
      createdNodes.gains++;
      const p = makeParam(1);
      param = p;
      return { ...makeNode(), gain: p };
    }),
    createOscillator: vi.fn(() => {
      createdNodes.oscillators++;
      return {
        ...makeNode(),
        type: "sine",
        frequency: makeParam(440),
        start: vi.fn(),
        stop: vi.fn(),
      };
    }),
    createBiquadFilter: vi.fn(() => {
      createdNodes.filters++;
      return {
        ...makeNode(),
        type: "lowpass",
        frequency: makeParam(180),
        Q: makeParam(0.7),
      };
    }),
    createConvolver: vi.fn(() => {
      createdNodes.convolvers++;
      return { ...makeNode(), buffer: null };
    }),
    createBufferSource: vi.fn(() => {
      createdNodes.bufferSources++;
      return {
        ...makeNode(),
        buffer: null,
        loop: false,
        start: vi.fn(),
        stop: vi.fn(),
      };
    }),
    createBuffer: vi.fn((channels: number, length: number) => ({
      numberOfChannels: channels,
      length,
      getChannelData: () => new Float32Array(length),
    })),
  };

  return { ctx: ctx as unknown as AudioContext, mock: ctx, createdNodes };
}

describe("NaveAudioEngine (§3.3)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays muted with zero AudioContext creation until first unmute click", () => {
    const factory = vi.fn(() => createMockAudioContext().ctx);
    const engine = new NaveAudioEngine({ createContext: factory });

    expect(engine.isMuted()).toBe(true);
    engine.triggerHoistDescent();
    engine.triggerStoneContact();
    expect(factory).not.toHaveBeenCalled();

    engine.toggle();
    expect(engine.isMuted()).toBe(false);
    expect(factory).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it("cancels pending suspendTimer on rapid mute -> unmute so context stays active", () => {
    const { ctx, mock } = createMockAudioContext();
    const engine = new NaveAudioEngine({ createContext: () => ctx });

    engine.setMuted(false);
    engine.setMuted(true);
    vi.advanceTimersByTime(100);
    // Unmute before the 280ms suspend timer fires
    engine.setMuted(false);
    vi.advanceTimersByTime(300);

    expect(mock.suspend).not.toHaveBeenCalled();
    expect(engine.isMuted()).toBe(false);
    engine.dispose();
  });

  it("suspends on document.hidden and resumes on visible when unmuted", () => {
    const { ctx, mock, createdNodes } = createMockAudioContext();
    const engine = new NaveAudioEngine({ createContext: () => ctx });

    engine.setMuted(false);
    engine.setDocumentHidden(true);
    expect(mock.suspend).toHaveBeenCalledTimes(1);

    engine.setDocumentHidden(false);
    expect(mock.resume).toHaveBeenCalled();

    engine.triggerHoistDescent();
    engine.triggerStoneContact();
    // 2 continuous sources (room, wind) + 4 hoist clicks + 1 contact scrape
    expect(createdNodes.bufferSources).toBe(7);
    expect(createdNodes.convolvers).toBe(1);
    engine.dispose();
  });
});
