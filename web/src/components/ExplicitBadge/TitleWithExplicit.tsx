import type { ReactNode } from "react";
import { ExplicitBadge } from "./ExplicitBadge";
import styles from "./TitleWithExplicit.module.css";

interface TitleWithExplicitProps {
  children: ReactNode;
  explicit: boolean | undefined;
}

export function TitleWithExplicit({ children, explicit }: TitleWithExplicitProps) {
  if (!explicit) {
    return children;
  }
  return (
    <span className={styles.title}>
      {children}
      <ExplicitBadge explicit={explicit} />
    </span>
  );
}
