import { audioUrl, parseChannelRowId } from "../api/review";

export interface TrackMixState {
  muted: boolean;
  gain: number;
  balance: number;
}

export interface MixerOptions {
  audioUrlFor?: (fileId: string) => string;
  contextFactory?: () => AudioContext;
  fetchImpl?: typeof fetch;
}

interface TrackNodes {
  source: AudioBufferSourceNode;
  gain: GainNode;
  panner: StereoPannerNode;
  splitter: ChannelSplitterNode | null;
}

const DEFAULT_STATE: TrackMixState = {
  balance: 0,
  gain: 0,
  muted: false,
};

const AUDIO_LOAD_ATTEMPTS = 3;
const AUDIO_RETRY_DELAY_MS = 150;

interface WavInfo {
  audioFormat: number;
  bitsPerSample: number;
  blockAlign: number;
  channels: number;
  dataLength: number;
  dataOffset: number;
  sampleRate: number;
}

function fourCc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function parseWavInfo(data: ArrayBuffer): WavInfo | null {
  if (data.byteLength < 44) {
    return null;
  }
  const view = new DataView(data);
  if (fourCc(view, 0) !== "RIFF" || fourCc(view, 8) !== "WAVE") {
    return null;
  }
  let audioFormat = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let channels = 0;
  let sampleRate = 0;
  let dataOffset = -1;
  let dataLength = 0;
  let offset = 12;
  while (offset + 8 <= data.byteLength) {
    const id = fourCc(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= data.byteLength) {
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      blockAlign = view.getUint16(body + 12, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === "data") {
      dataOffset = body;
      dataLength = Math.min(size, data.byteLength - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (dataOffset < 0 || channels <= 0 || sampleRate <= 0 || blockAlign <= 0 || bitsPerSample <= 0) {
    return null;
  }
  return { audioFormat, bitsPerSample, blockAlign, channels, dataLength, dataOffset, sampleRate };
}

function decodePcmWav(data: ArrayBuffer, info: WavInfo, context: AudioContext): AudioBuffer | null {
  const bytesPerSample = info.bitsPerSample / 8;
  const frameCount = Math.floor(info.dataLength / info.blockAlign);
  if (frameCount <= 0 || !Number.isInteger(bytesPerSample)) {
    return null;
  }
  const pcm = info.audioFormat === 1;
  const float = info.audioFormat === 3;
  if ((!pcm && !float) || (float && info.bitsPerSample !== 32 && info.bitsPerSample !== 64)) {
    return null;
  }
  if (pcm && ![8, 16, 24, 32].includes(info.bitsPerSample)) {
    return null;
  }
  const buffer = context.createBuffer(info.channels, frameCount, info.sampleRate);
  const view = new DataView(data);
  const channelCount = info.channels;
  const blockAlign = info.blockAlign;
  const baseOffset = info.dataOffset;
  for (let channel = 0; channel < channelCount; channel += 1) {
    const output = buffer.getChannelData(channel);
    let position = baseOffset + channel * bytesPerSample;
    for (let frame = 0; frame < frameCount; frame += 1) {
      let value = 0;
      if (pcm && info.bitsPerSample === 8) {
        value = (view.getUint8(position) - 128) / 128;
      } else if (pcm && info.bitsPerSample === 16) {
        value = view.getInt16(position, true) / 32768;
      } else if (pcm && info.bitsPerSample === 24) {
        const sample =
          view.getUint8(position) |
          (view.getUint8(position + 1) << 8) |
          (view.getInt8(position + 2) << 16);
        value = sample / 8388608;
      } else if (pcm && info.bitsPerSample === 32) {
        value = view.getInt32(position, true) / 2147483648;
      } else if (info.bitsPerSample === 32) {
        value = view.getFloat32(position, true);
      } else {
        value = view.getFloat64(position, true);
      }
      output[frame] = value;
      position += blockAlign;
    }
  }
  return buffer;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function gainValue(state: TrackMixState): number {
  if (state.muted) {
    return 0;
  }
  return 10 ** (state.gain / 20);
}

export class LayoutMixer {
  private readonly audioUrlFor: (fileId: string) => string;
  private readonly contextFactory: () => AudioContext;
  private readonly fetchImpl: typeof fetch;
  private context: AudioContext | null = null;
  private readonly bufferPromises = new Map<string, Promise<AudioBuffer | null>>();
  private readonly decoded = new Map<string, AudioBuffer>();
  private readonly loadErrors = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private readonly nodes = new Map<string, TrackNodes>();
  private readonly states = new Map<string, TrackMixState>();
  private playing = false;
  private offset = 0;
  private startedAt = 0;
  private activeIds: string[] = [];

  constructor(options: MixerOptions = {}) {
    this.audioUrlFor = options.audioUrlFor ?? audioUrl;
    this.contextFactory = options.contextFactory ?? (() => new AudioContext());
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  load(fileIds: string[]): void {
    for (const rowId of fileIds) {
      const sourceId = parseChannelRowId(rowId).fileId;
      if (this.decoded.has(sourceId) || this.bufferPromises.has(sourceId)) {
        continue;
      }
      if (this.loadErrors.delete(sourceId)) {
        this.notify();
      }
      const promise = this.fetchBuffer(sourceId)
        .then((buffer) => {
          this.decoded.set(sourceId, buffer);
          this.loadErrors.delete(sourceId);
          this.notify();
          return buffer;
        })
        .catch((error: unknown) => {
          this.loadErrors.set(
            sourceId,
            error instanceof Error ? error.message : "Could not load audio",
          );
          this.bufferPromises.delete(sourceId);
          this.notify();
          return null;
        });
      this.bufferPromises.set(sourceId, promise);
    }
  }

  getBuffer(fileId: string): AudioBuffer | null {
    return this.decoded.get(parseChannelRowId(fileId).fileId) ?? null;
  }

  getLoadError(fileId: string): string | null {
    return this.loadErrors.get(parseChannelRowId(fileId).fileId) ?? null;
  }

  async ensureLoaded(fileIds: string[]): Promise<void> {
    this.load(fileIds);
    const pending = fileIds
      .map((fileId) => this.bufferPromises.get(parseChannelRowId(fileId).fileId))
      .filter((promise): promise is Promise<AudioBuffer | null> => promise !== undefined);
    await Promise.all(pending);
  }

  private getContext(): AudioContext {
    if (this.context === null) {
      this.context = this.contextFactory();
    }
    return this.context;
  }

  private async fetchBuffer(fileId: string): Promise<AudioBuffer> {
    let lastError: unknown = new Error("Could not load audio");
    for (let attempt = 1; attempt <= AUDIO_LOAD_ATTEMPTS; attempt += 1) {
      try {
        return await this.fetchBufferOnce(fileId);
      } catch (error: unknown) {
        lastError = error;
        if (attempt < AUDIO_LOAD_ATTEMPTS) {
          await new Promise((resolve) => {
            setTimeout(resolve, AUDIO_RETRY_DELAY_MS * attempt);
          });
        }
      }
    }
    throw lastError;
  }

  private async fetchBufferOnce(fileId: string): Promise<AudioBuffer> {
    const response = await this.fetchImpl(this.audioUrlFor(fileId));
    if (!response.ok) {
      throw new Error(`Could not load audio: ${response.status.toString()}`);
    }
    const data = await response.arrayBuffer();
    const lengthHeader = response.headers?.get("Content-Length");
    if (lengthHeader) {
      const expected = Number(lengthHeader);
      if (Number.isFinite(expected) && data.byteLength !== expected) {
        throw new Error("Incomplete audio download");
      }
    }
    const context = this.getContext();
    const wavInfo = parseWavInfo(data);
    if (wavInfo && wavInfo.audioFormat === 1 && wavInfo.bitsPerSample === 32) {
      const decoded = decodePcmWav(data, wavInfo, context);
      if (decoded) {
        return decoded;
      }
    }
    const copy = data.slice(0);
    try {
      return await context.decodeAudioData(data);
    } catch (error: unknown) {
      if (wavInfo) {
        const decoded = decodePcmWav(copy, wavInfo, context);
        if (decoded) {
          return decoded;
        }
      }
      throw error;
    }
  }

  setTrackState(fileId: string, state: TrackMixState): void {
    this.states.set(fileId, state);
    const nodes = this.nodes.get(fileId);
    if (nodes) {
      this.applyState(nodes, state);
    }
  }

  private applyState(nodes: Pick<TrackNodes, "gain" | "panner">, state: TrackMixState): void {
    nodes.gain.gain.value = gainValue(state);
    nodes.panner.pan.value = clamp(state.balance / 100, -1, 1);
  }

  private stateFor(fileId: string): TrackMixState {
    return this.states.get(fileId) ?? DEFAULT_STATE;
  }

  private startTrack(fileId: string, startTime: number, offset: number): boolean {
    const { channel, fileId: sourceId } = parseChannelRowId(fileId);
    const buffer = this.decoded.get(sourceId);
    if (!buffer || offset >= buffer.duration) {
      return false;
    }
    const context = this.getContext();
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    const panner = context.createStereoPanner();
    let splitter: ChannelSplitterNode | null = null;
    if (channel !== null) {
      if (channel > buffer.numberOfChannels) {
        return false;
      }
      splitter = context.createChannelSplitter(buffer.numberOfChannels);
      source.connect(splitter);
      splitter.connect(gain, channel - 1);
    } else {
      source.connect(gain);
    }
    gain.connect(panner);
    panner.connect(context.destination);
    this.applyState({ gain, panner }, this.stateFor(fileId));
    source.start(startTime, offset);
    this.nodes.set(fileId, { gain, panner, source, splitter });
    return true;
  }

  private startSources(fileIds: string[], offset: number): number {
    this.stopSources();
    const context = this.getContext();
    const startTime = context.currentTime;
    let started = 0;
    for (const fileId of fileIds) {
      if (this.startTrack(fileId, startTime, offset)) {
        started += 1;
      }
    }
    this.startedAt = startTime;
    return started;
  }

  private stopNode(nodes: TrackNodes): void {
    try {
      nodes.source.stop();
    } catch {
      // A source that already ended cannot be stopped again.
    }
    nodes.source.disconnect();
    nodes.splitter?.disconnect();
    nodes.gain.disconnect();
    nodes.panner.disconnect();
  }

  private stopSources(): void {
    for (const nodes of this.nodes.values()) {
      this.stopNode(nodes);
    }
    this.nodes.clear();
  }

  private addMissingSources(): void {
    const position = this.getPosition();
    const startTime = this.getContext().currentTime;
    for (const fileId of this.activeIds) {
      if (!this.nodes.has(fileId)) {
        this.startTrack(fileId, startTime, position);
      }
    }
  }

  async syncTracks(fileIds: string[]): Promise<void> {
    this.load(fileIds);
    if (!this.playing) {
      return;
    }
    const active = new Set(fileIds);
    for (const [fileId, nodes] of [...this.nodes.entries()]) {
      if (!active.has(fileId)) {
        this.stopNode(nodes);
        this.nodes.delete(fileId);
      }
    }
    this.activeIds = [...fileIds];
    this.addMissingSources();
    const pending = fileIds
      .map((fileId) => this.bufferPromises.get(parseChannelRowId(fileId).fileId))
      .filter((promise): promise is Promise<AudioBuffer | null> => promise !== undefined);
    if (pending.length > 0) {
      await Promise.all(pending);
    }
    if (this.playing) {
      this.addMissingSources();
    }
  }

  async play(fileIds: string[], startAt: number): Promise<boolean> {
    const context = this.getContext();
    this.load(fileIds);
    const resumePromise = context.resume();
    const pending = fileIds
      .map((fileId) => this.bufferPromises.get(parseChannelRowId(fileId).fileId))
      .filter((promise): promise is Promise<AudioBuffer | null> => promise !== undefined);
    await Promise.all([resumePromise, ...pending]);
    this.activeIds = [...fileIds];
    this.offset = startAt;
    const started = this.startSources(fileIds, startAt);
    if (started === 0) {
      return false;
    }
    this.playing = true;
    return true;
  }

  pause(): number {
    if (!this.playing) {
      return this.offset;
    }
    const position = this.getPosition();
    this.stopSources();
    this.offset = position;
    this.playing = false;
    return position;
  }

  seek(time: number): void {
    const next = Math.max(0, time);
    if (this.playing) {
      this.offset = next;
      const started = this.startSources(this.activeIds, next);
      if (started === 0) {
        this.stopSources();
        this.playing = false;
        this.offset = next;
      }
      return;
    }
    this.offset = next;
  }

  getPosition(): number {
    if (!this.playing || this.context === null) {
      return this.offset;
    }
    return this.offset + Math.max(0, this.context.currentTime - this.startedAt);
  }

  reset(): void {
    this.stopSources();
    this.playing = false;
    this.offset = 0;
    this.startedAt = 0;
    this.activeIds = [];
  }
}
