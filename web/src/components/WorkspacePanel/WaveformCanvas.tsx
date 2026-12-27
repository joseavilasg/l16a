import { memo, useEffect, useMemo, useRef, useState } from "react";
import styles from "./WorkspacePanel.module.css";
import { drawWaveform, type WaveformSource } from "./waveform";

interface WaveformCanvasProps {
  waveform: WaveformSource;
  visibleStart: number;
  visibleSpan: number;
  displayScale: number;
  color: string;
}

function resolveCanvasColor(color: string): string {
  if (typeof document === "undefined" || !document.body) {
    return color;
  }
  const probe = document.createElement("span");
  probe.style.color = color;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const resolved = window.getComputedStyle(probe).color;
  probe.remove();
  return resolved || color;
}

export const WaveformCanvas = memo(function WaveformCanvas({
  waveform,
  visibleStart,
  visibleSpan,
  displayScale,
  color,
}: WaveformCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(0);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [themeVersion, setThemeVersion] = useState(0);
  const [inViewport, setInViewport] = useState(true);
  const stereo = waveform.channels.length > 1;
  const baseHeight = stereo ? 104 : 52;
  const height = measuredHeight > 0 ? measuredHeight : baseHeight;
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme changes must redraw the resolved color
  const drawColor = useMemo(() => resolveCanvasColor(color), [color, themeVersion]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const update = () => {
      setWidth(element.clientWidth);
      setMeasuredHeight(element.clientHeight);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setInViewport(entry.isIntersecting);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const observer =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            setThemeVersion((version) => version + 1);
          });
    observer?.observe(document.documentElement, {
      attributeFilter: ["data-theme"],
      attributes: true,
    });
    return () => {
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || !inViewport) {
      return;
    }
    const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const backingWidth = Math.max(1, Math.round(width * dpr));
    const backingHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== backingWidth) {
      canvas.width = backingWidth;
    }
    if (canvas.height !== backingHeight) {
      canvas.height = backingHeight;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWaveform(context, waveform, {
      color: drawColor,
      displayScale: displayScale * (height / baseHeight),
      height,
      visibleSpan,
      visibleStart,
      width,
    });
  }, [
    baseHeight,
    displayScale,
    drawColor,
    height,
    inViewport,
    visibleSpan,
    visibleStart,
    waveform,
    width,
  ]);

  return (
    <div
      aria-hidden="true"
      className={`${styles.waveform} ${stereo ? styles.waveformStereo : ""}`}
      data-testid="waveform"
      ref={containerRef}
    >
      <canvas className={styles.waveCanvas} ref={canvasRef} />
      {stereo ? (
        <>
          <span className={styles.channelLabelLeft}>L</span>
          <span className={styles.channelLabelRight}>R</span>
        </>
      ) : null}
    </div>
  );
});
