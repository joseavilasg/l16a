import { vi } from "vitest";

export class FakeAudioParam {
  value = 0;
}

export class FakeAudioNode {
  connects: unknown[] = [];
  connect = vi.fn((target: unknown) => {
    this.connects.push(target);
    return target;
  });
  disconnect = vi.fn();
}

export class FakeGainNode extends FakeAudioNode {
  gain = new FakeAudioParam();
}

export class FakePannerNode extends FakeAudioNode {
  pan = new FakeAudioParam();
}

export class FakeSplitterNode extends FakeAudioNode {
  connections: { outputIndex: number; target: unknown }[] = [];
  outputs: number;
  override connect = vi.fn((target: unknown, outputIndex = 0) => {
    this.connections.push({ outputIndex, target });
    this.connects.push(target);
    return target;
  });

  constructor(outputs: number) {
    super();
    this.outputs = outputs;
  }
}

export class FakeBufferSource extends FakeAudioNode {
  buffer: AudioBuffer | null = null;
  started: { when: number; offset: number }[] = [];
  start = vi.fn((when: number, offset: number) => {
    this.started.push({ offset, when });
  });
  stop = vi.fn();
}

interface DecodedPayload {
  id?: string;
  duration?: number;
  channels?: number;
  sampleRate?: number;
}

export class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  currentTime = 0;
  destination = new FakeAudioNode();
  state = "running";
  sources: FakeBufferSource[] = [];
  gains: FakeGainNode[] = [];
  panners: FakePannerNode[] = [];
  splitters: FakeSplitterNode[] = [];
  resume = vi.fn(() => Promise.resolve());
  createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => {
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      duration: length / sampleRate,
      getChannelData: (channel: number) => channelData[channel] ?? new Float32Array(length),
      length,
      numberOfChannels: channels,
      sampleRate,
    } as AudioBuffer;
  });
  decodeAudioData = vi.fn((data: ArrayBuffer): Promise<AudioBuffer> => {
    let payload: DecodedPayload = {};
    try {
      payload = JSON.parse(new TextDecoder().decode(data)) as DecodedPayload;
    } catch {
      payload = {};
    }
    const sampleRate = payload.sampleRate ?? 1000;
    const duration = payload.duration ?? 10;
    const channelCount = Math.max(1, payload.channels ?? 2);
    const frameCount = Math.max(1, Math.round(duration * sampleRate));
    const channelData = Array.from({ length: channelCount }, (_, channel) =>
      Float32Array.from(
        { length: frameCount },
        (_, frame) =>
          Math.sin((frame / Math.max(1, sampleRate)) * Math.PI * 2 * (channel + 1)) * 0.4,
      ),
    );
    const buffer = {
      duration,
      getChannelData: (channel: number) => channelData[channel] ?? new Float32Array(frameCount),
      id: payload.id ?? "audio",
      length: frameCount,
      numberOfChannels: channelCount,
      sampleRate,
    } as AudioBuffer & { id: string };
    return Promise.resolve(buffer);
  });

  createBufferSource = vi.fn(() => {
    const source = new FakeBufferSource();
    this.sources.push(source);
    return source;
  });

  createGain = vi.fn(() => {
    const gain = new FakeGainNode();
    this.gains.push(gain);
    return gain;
  });

  createStereoPanner = vi.fn(() => {
    const panner = new FakePannerNode();
    this.panners.push(panner);
    return panner;
  });

  createChannelSplitter = vi.fn((outputs = 6) => {
    const splitter = new FakeSplitterNode(outputs);
    this.splitters.push(splitter);
    return splitter;
  });

  constructor() {
    FakeAudioContext.instances.push(this);
  }
}

export function resetAudioFakes(): void {
  FakeAudioContext.instances = [];
}
