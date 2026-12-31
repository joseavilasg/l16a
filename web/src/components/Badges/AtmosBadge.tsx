import styles from "./ExplicitBadge.module.css";

interface AtmosBadgeProps {
  atmos: boolean | undefined;
}

export function AtmosBadge({ atmos }: AtmosBadgeProps) {
  if (!atmos) {
    return null;
  }
  return (
    <span aria-label="Dolby Atmos" className={styles.badge} role="img" title="Dolby Atmos">
      A
    </span>
  );
}
