import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "./ThemeProvider";

function Probe() {
  const { theme } = useTheme();
  return <span>{theme}</span>;
}

describe("ThemeProvider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.dataset.theme = "";
  });

  it("restores a valid stored theme", () => {
    window.localStorage.setItem("l16a.review.theme", "prism");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(screen.getByText("prism")).toBeInTheDocument();
  });

  it("uses the default theme when the stored value is unknown", () => {
    window.localStorage.setItem("l16a.review.theme", "unknown");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(screen.getByText("swiss-poster-v3")).toBeInTheDocument();
  });

  it("falls back to the default theme when storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(screen.getByText("swiss-poster-v3")).toBeInTheDocument();
  });

  it("ignores storage write errors", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    expect(document.documentElement.dataset.theme).toBe("swiss-poster-v3");
  });

  it("throws when useTheme is used outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<Probe />)).toThrow("useTheme must be used inside ThemeProvider");
  });
});
