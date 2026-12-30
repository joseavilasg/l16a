import styles from "./ExplicitBadge.module.css";

interface ExplicitBadgeProps {
  explicit: boolean | undefined;
}

export function ExplicitBadge({ explicit }: ExplicitBadgeProps) {
  if (!explicit) {
    return null;
  }
  return (
    <span aria-label="Explicit" className={styles.badge} role="img" title="Explicit">
      E
    </span>
  );
}
