import type { LucideIcon, LucideProps } from "lucide-react";
import styles from "./Icon.module.css";

export type IconSize = "xs" | "sm" | "md" | "lg";

interface IconProps extends Omit<LucideProps, "size"> {
  icon: LucideIcon;
  label?: string;
  size?: IconSize;
}

export function Icon({ className, icon: IconComponent, label, size = "md", ...props }: IconProps) {
  const classes = [styles.icon, styles[size], className].filter(Boolean).join(" ");
  return (
    <IconComponent
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={classes}
      focusable="false"
      role={label ? "img" : undefined}
      {...props}
    />
  );
}
