import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import styles from "./SplitPanel.module.css";

export interface SplitPanelSection {
  bodyClassName?: string | undefined;
  children: ReactNode;
  meta?: ReactNode;
  onToggle: () => void;
  open: boolean;
  testId?: string | undefined;
  title: ReactNode;
}

interface SplitPanelProps {
  ariaLabel: string;
  first: SplitPanelSection;
  second: SplitPanelSection;
  storageKey: string;
}

const MIN_SPLIT = 0.25;
const MAX_SPLIT = 0.75;
const DEFAULT_SPLIT = 0.5;
const KEYBOARD_SPLIT_STEP = 0.05;

function clampSplit(value: number): number {
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value));
}

function readStoredSplit(storageKey: string): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === null) {
      return DEFAULT_SPLIT;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? clampSplit(value) : DEFAULT_SPLIT;
  } catch {
    return DEFAULT_SPLIT;
  }
}

export function SplitPanel({ ariaLabel, first, second, storageKey }: SplitPanelProps) {
  const [splitRatio, setSplitRatio] = useState(() => readStoredSplit(storageKey));
  const firstSectionRef = useRef<HTMLElement | null>(null);
  const secondSectionRef = useRef<HTMLElement | null>(null);
  const splitDragCleanupRef = useRef<(() => void) | null>(null);
  const bothSectionsOpen = first.open && second.open;

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, splitRatio.toString());
    } catch {
      // Storage can be unavailable in private or restricted contexts.
    }
  }, [splitRatio, storageKey]);

  useEffect(() => {
    return () => {
      splitDragCleanupRef.current?.();
    };
  }, []);

  const updateSplitFromPointer = (clientY: number) => {
    const firstSection = firstSectionRef.current;
    const secondSection = secondSectionRef.current;
    if (!firstSection || !secondSection) {
      return;
    }
    const firstRect = firstSection.getBoundingClientRect();
    const secondRect = secondSection.getBoundingClientRect();
    const total = firstRect.height + secondRect.height;
    if (total <= 0) {
      return;
    }
    setSplitRatio(clampSplit((clientY - firstRect.top) / total));
  };

  const startSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !bothSectionsOpen) {
      return;
    }
    event.preventDefault();
    splitDragCleanupRef.current?.();
    const pointerId = event.pointerId;
    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      splitDragCleanupRef.current = null;
    };
    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      updateSplitFromPointer(moveEvent.clientY);
    };
    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) {
        return;
      }
      cleanup();
    };
    splitDragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!bothSectionsOpen) {
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSplitRatio((current) => clampSplit(current - KEYBOARD_SPLIT_STEP));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setSplitRatio((current) => clampSplit(current + KEYBOARD_SPLIT_STEP));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSplitRatio(MIN_SPLIT);
    } else if (event.key === "End") {
      event.preventDefault();
      setSplitRatio(MAX_SPLIT);
    }
  };

  const firstStyle = bothSectionsOpen
    ? ({ "--section-flex": splitRatio.toString() } as CSSProperties)
    : undefined;
  const secondStyle = bothSectionsOpen
    ? ({ "--section-flex": (1 - splitRatio).toString() } as CSSProperties)
    : undefined;

  const renderSection = (
    section: SplitPanelSection,
    sectionStyle: CSSProperties | undefined,
    ref: React.RefObject<HTMLElement | null>,
  ) => (
    <section
      className={`${styles.section} ${section.open ? "" : styles.sectionClosed}`}
      data-testid={section.testId}
      ref={ref}
      style={sectionStyle}
    >
      <button
        aria-expanded={section.open}
        className={styles.sectionHeader}
        onClick={section.onToggle}
        type="button"
      >
        <span>{section.title}</span>
        {section.meta !== undefined ? <em>{section.meta}</em> : null}
      </button>
      <div
        className={`${styles.sectionBody} ${section.bodyClassName ?? ""}`}
        hidden={!section.open}
      >
        {section.children}
      </div>
    </section>
  );

  return (
    <>
      {renderSection(first, firstStyle, firstSectionRef)}
      {/* biome-ignore lint/a11y/useSemanticElements: horizontal separator widget with pointer drag and keyboard resize */}
      <div
        aria-disabled={!bothSectionsOpen}
        aria-label={ariaLabel}
        aria-orientation="horizontal"
        aria-valuemax={Math.round(MAX_SPLIT * 100)}
        aria-valuemin={Math.round(MIN_SPLIT * 100)}
        aria-valuenow={Math.round(splitRatio * 100)}
        className={`${styles.splitter} ${bothSectionsOpen ? "" : styles.splitterDisabled}`}
        onDoubleClick={(event) => {
          if (!bothSectionsOpen) {
            return;
          }
          event.preventDefault();
          setSplitRatio(DEFAULT_SPLIT);
        }}
        onKeyDown={handleSplitKeyDown}
        onPointerDown={startSplitDrag}
        role="separator"
        tabIndex={bothSectionsOpen ? 0 : -1}
        title="Drag to resize; double-click to reset"
      />
      {renderSection(second, secondStyle, secondSectionRef)}
    </>
  );
}
