import type { ReactNode } from "react";
import { AtmosBadge } from "./AtmosBadge";
import { ExplicitBadge } from "./ExplicitBadge";
import styles from "./TitleWithBadges.module.css";

interface TitleWithBadgesProps {
  atmos?: boolean | undefined;
  children: ReactNode;
  explicit: boolean | undefined;
}

export function TitleWithBadges({ atmos, children, explicit }: TitleWithBadgesProps) {
  if (!explicit && !atmos) {
    return children;
  }
  return (
    <span className={styles.title}>
      {children}
      <ExplicitBadge explicit={explicit} />
      <AtmosBadge atmos={atmos} />
    </span>
  );
}
