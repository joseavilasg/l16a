import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import styles from "./SidePanel.module.css";

interface SidePanelProps {
  ariaLabel: string;
  children: ReactNode;
  defaultWidth?: number;
  maxWidth?: number;
  minWidth?: number;
  open: boolean;
  side?: "left" | "right";
  storageKey: string;
}

const DEFAULT_MIN_WIDTH = 280;
const DEFAULT_MAX_WIDTH = 640;
const DEFAULT_WIDTH = 380;
const KEYBOARD_WIDTH_STEP = 20;

function clampWidth(value: number, minWidth: number, maxWidth: number): number {
  return Math.min(maxWidth, Math.max(minWidth, value));
}

function readStoredWidth(storageKey: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === null) {
      return fallback;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function SidePanel({
  ariaLabel,
  children,
  defaultWidth = DEFAULT_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  minWidth = DEFAULT_MIN_WIDTH,
  open,
  side = "right",
  storageKey,
}: SidePanelProps) {
  const [width, setWidth] = useState(() =>
    clampWidth(readStoredWidth(storageKey, defaultWidth), minWidth, maxWidth),
  );
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, width.toString());
    } catch {
      // Storage can be unavailable in private or restricted contexts.
    }
  }, [storageKey, width]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const updateWidthFromPointer = (clientX: number) => {
    const nextWidth = side === "left" ? clientX : window.innerWidth - clientX;
    setWidth(clampWidth(nextWidth, minWidth, maxWidth));
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !open) {
      return;
    }
    event.preventDefault();
    dragCleanupRef.current?.();
    const pointerId = event.pointerId;
    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      dragCleanupRef.current = null;
    };
    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      updateWidthFromPointer(moveEvent.clientX);
    };
    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) {
        return;
      }
      cleanup();
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setWidth((current) =>
        clampWidth(
          side === "left" ? current - KEYBOARD_WIDTH_STEP : current + KEYBOARD_WIDTH_STEP,
          minWidth,
          maxWidth,
        ),
      );
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setWidth((current) =>
        clampWidth(
          side === "left" ? current + KEYBOARD_WIDTH_STEP : current - KEYBOARD_WIDTH_STEP,
          minWidth,
          maxWidth,
        ),
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      setWidth(minWidth);
    } else if (event.key === "End") {
      event.preventDefault();
      setWidth(maxWidth);
    }
  };

  return (
    <div
      className={`${styles.wrapper} ${side === "left" ? styles.sideLeft : styles.sideRight} ${
        open ? "" : styles.closed
      }`}
      hidden={!open}
      style={{ "--side-panel-width": `${width}px` } as CSSProperties}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: vertical separator widget with pointer drag and keyboard resize */}
      <div
        aria-disabled={!open}
        aria-label={ariaLabel}
        aria-orientation="vertical"
        aria-valuemax={maxWidth}
        aria-valuemin={minWidth}
        aria-valuenow={width}
        className={styles.resizeHandle}
        onDoubleClick={(event) => {
          event.preventDefault();
          setWidth(defaultWidth);
        }}
        onKeyDown={handleKeyDown}
        onPointerDown={startResize}
        role="separator"
        tabIndex={open ? 0 : -1}
        title="Drag to resize; double-click to reset"
      />
      <aside className={styles.panel}>{children}</aside>
    </div>
  );
}
