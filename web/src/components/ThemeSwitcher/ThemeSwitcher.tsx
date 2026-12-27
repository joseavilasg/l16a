import { useTheme } from "../../theme/ThemeProvider";
import { isThemeId } from "../../theme/themes";
import styles from "./ThemeSwitcher.module.css";

export function ThemeSwitcher() {
  const { theme, setTheme, themes } = useTheme();

  return (
    <label className={styles.root}>
      <span className={styles.label}>Theme</span>
      <select
        aria-label="Theme"
        className={styles.select}
        onChange={(event) => {
          const value = event.target.value;
          if (isThemeId(value)) {
            setTheme(value);
          }
        }}
        value={theme}
      >
        {themes.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
