export const THEMES = [
  { id: "swiss-poster-v3", label: "Swiss poster v3" },
  { id: "prism", label: "Prism" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "swiss-poster-v3";

export function isThemeId(value: string | null): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}
