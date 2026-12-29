const MICROSECONDS_PER_SECOND = 1_000_000;
const MICROSECONDS_PER_MINUTE = 60 * MICROSECONDS_PER_SECOND;

export function formatNoteTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalMicros = Math.round(safe * MICROSECONDS_PER_SECOND);
  const minutes = Math.floor(totalMicros / MICROSECONDS_PER_MINUTE);
  const restMicros = totalMicros % MICROSECONDS_PER_MINUTE;
  const restSeconds = Math.floor(restMicros / MICROSECONDS_PER_SECOND);
  const micros = restMicros % MICROSECONDS_PER_SECOND;
  return `${minutes.toString().padStart(2, "0")}:${restSeconds
    .toString()
    .padStart(2, "0")}.${micros.toString().padStart(6, "0")}`;
}

export function snapTimeToSample(seconds: number, sampleRate: number): number {
  const safeRate = sampleRate > 0 ? sampleRate : 48000;
  return Math.round(seconds * safeRate) / safeRate;
}
