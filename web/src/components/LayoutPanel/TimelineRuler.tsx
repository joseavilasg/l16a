import type { ReactNode } from "react";
import styles from "./LayoutPanel.module.css";

const MAX_RULER_LABELS = 6;
const RULER_STEPS = [
  0.00001, 0.00002, 0.00005, 0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1,
  0.2, 0.5, 1, 2, 5, 10, 15, 30, 60,
];

function rulerDecimals(step: number): number {
  if (step >= 1) {
    return 0;
  }
  let decimals = 0;
  let resolution = 1;
  while (resolution > step + 1e-12 && decimals < 6) {
    resolution /= 10;
    decimals += 1;
  }
  return decimals;
}

export function formatRulerTime(seconds: number, step: number): string {
  const safe = Math.max(0, seconds);
  const decimals = rulerDecimals(step);
  let minutes = Math.floor(safe / 60);
  let rest = safe - minutes * 60;
  if (decimals === 0) {
    return `${minutes.toString().padStart(2, "0")}:${Math.floor(rest).toString().padStart(2, "0")}`;
  }
  const factor = 10 ** decimals;
  rest = Math.round(rest * factor) / factor;
  if (rest >= 60) {
    minutes += 1;
    rest -= 60;
  }
  return `${minutes.toString().padStart(2, "0")}:${rest.toFixed(decimals).padStart(decimals + 3, "0")}`;
}

function formatEndTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toFixed(3).padStart(6, "0")}`;
}

export interface RulerTick {
  time: number;
  major: boolean;
  percent: number;
  label?: string | undefined;
}

export function rulerStep(visibleSpan: number): number {
  return RULER_STEPS.find((step) => visibleSpan / step <= MAX_RULER_LABELS) ?? 60;
}

export function rulerTicks(visibleStart: number, visibleSpan: number): RulerTick[] {
  const majorStep = rulerStep(visibleSpan);
  const minorStep = majorStep / 5;
  const firstIndex = Math.ceil(visibleStart / minorStep - 1e-9);
  const lastIndex = Math.floor((visibleStart + visibleSpan) / minorStep + 1e-9);
  const ticks: RulerTick[] = [];
  for (let index = firstIndex; index <= lastIndex; index += 1) {
    const time = index * minorStep;
    const major = ((index % 5) + 5) % 5 === 0;
    const percent = ((time - visibleStart) / visibleSpan) * 100;
    if (percent < -0.01 || percent > 100.01) {
      continue;
    }
    ticks.push({
      label: major ? formatRulerTime(time, majorStep) : undefined,
      major,
      percent,
      time,
    });
  }
  return ticks;
}

interface RulerScaleProps {
  visibleStart: number;
  visibleSpan: number;
  duration: number;
  rulerWidth: number;
  children?: ReactNode;
}

export function RulerScale({
  visibleStart,
  visibleSpan,
  duration,
  rulerWidth,
  children,
}: RulerScaleProps) {
  const ticks = rulerTicks(visibleStart, visibleSpan);
  const rulerEndTime = Math.min(duration, visibleStart + visibleSpan);
  const step = rulerStep(visibleSpan);
  const rulerEndLabel =
    step < 1 ? formatRulerTime(rulerEndTime, step) : formatEndTime(rulerEndTime);
  return (
    <>
      {ticks.map((tick) => (
        <span
          className={`${styles.rulerTick} ${tick.major ? styles.rulerTickMajor : ""}`}
          key={`tick-${tick.time.toString()}`}
          style={{ left: `${tick.percent}%` }}
        />
      ))}
      {ticks.map((tick) =>
        tick.label &&
        tick.percent <= 90 &&
        (rulerWidth === 0 ||
          ((100 - tick.percent) / 100) * rulerWidth > rulerEndLabel.length * 8 + 16) ? (
          <span
            className={styles.rulerLabel}
            key={`label-${tick.time.toString()}`}
            style={{
              left: `${tick.percent}%`,
              transform:
                tick.percent <= 0
                  ? "none"
                  : tick.percent >= 100
                    ? "translateX(-100%)"
                    : "translateX(-50%)",
            }}
          >
            {tick.label}
          </span>
        ) : null,
      )}
      <span
        className={`${styles.rulerLabel} ${styles.rulerEndLabel}`}
        data-testid="ruler-end-label"
        style={{ left: "100%", transform: "translateX(-100%)" }}
      >
        {rulerEndLabel}
      </span>
      {children}
    </>
  );
}
