import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SidePanel } from "./SidePanel";

describe("SidePanel", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("resizes with pointer drag, keyboard and double click", () => {
    render(
      <SidePanel ariaLabel="Resize panel" open side="left" storageKey="test.panel">
        <p>Content</p>
      </SidePanel>,
    );
    const separator = screen.getByRole("separator", { name: "Resize panel" });
    expect(separator).toHaveAttribute("aria-valuenow", "380");

    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(separator).toHaveAttribute("aria-valuenow", "400");
    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(separator).toHaveAttribute("aria-valuenow", "380");
    fireEvent.keyDown(separator, { key: "Home" });
    expect(separator).toHaveAttribute("aria-valuenow", "280");
    fireEvent.keyDown(separator, { key: "End" });
    expect(separator).toHaveAttribute("aria-valuenow", "640");
    fireEvent.keyDown(separator, { key: "Enter" });
    expect(separator).toHaveAttribute("aria-valuenow", "640");

    fireEvent.pointerDown(separator, { button: 2, pointerId: 1 });
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 450, pointerId: 2 });
    expect(separator).toHaveAttribute("aria-valuenow", "640");
    fireEvent.pointerMove(window, { clientX: 450, pointerId: 1 });
    expect(separator).toHaveAttribute("aria-valuenow", "450");
    fireEvent.pointerUp(window, { pointerId: 2 });
    fireEvent.pointerUp(window, { pointerId: 1 });

    fireEvent.doubleClick(separator);
    expect(separator).toHaveAttribute("aria-valuenow", "380");
  });

  it("uses right-side width direction and disables interaction when closed", () => {
    const { rerender } = render(
      <SidePanel ariaLabel="Resize panel" open side="right" storageKey="test.panel">
        <p>Content</p>
      </SidePanel>,
    );
    const separator = screen.getByRole("separator", { name: "Resize panel" });
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: window.innerWidth - 420, pointerId: 1 });
    expect(separator).toHaveAttribute("aria-valuenow", "420");
    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(separator).toHaveAttribute("aria-valuenow", "440");

    rerender(
      <SidePanel ariaLabel="Resize panel" open={false} side="right" storageKey="test.panel">
        <p>Content</p>
      </SidePanel>,
    );
    expect(screen.queryByRole("separator", { name: "Resize panel" })).not.toBeInTheDocument();
    const hiddenSeparator = screen.getByRole("separator", {
      hidden: true,
      name: "Resize panel",
    });
    expect(hiddenSeparator).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(hiddenSeparator, { key: "ArrowLeft" });
    fireEvent.pointerDown(hiddenSeparator, { button: 0, pointerId: 2 });
    expect(hiddenSeparator).toHaveAttribute("aria-valuenow", "440");
  });
});
