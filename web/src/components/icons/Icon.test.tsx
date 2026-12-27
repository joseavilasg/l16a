import { render, screen } from "@testing-library/react";
import { Play } from "lucide-react";
import { describe, expect, it } from "vitest";
import { Icon } from "./Icon";

describe("Icon", () => {
  it("renders decorative icons hidden from assistive technology", () => {
    const { container } = render(<Icon icon={Play} />);
    const svg = container.querySelector("svg");

    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).not.toHaveAttribute("role");
    expect(svg?.getAttribute("class")).toContain("md");
  });

  it("renders labeled icons with role img and custom size and class", () => {
    render(<Icon className="extra" icon={Play} label="Play track" size="lg" />);
    const icon = screen.getByRole("img", { name: "Play track" });

    expect(icon).not.toHaveAttribute("aria-hidden");
    expect(icon.getAttribute("class")).toContain("lg");
    expect(icon.getAttribute("class")).toContain("extra");
  });

  it("supports the small and extra-small sizes", () => {
    const { container, rerender } = render(<Icon icon={Play} size="sm" />);

    expect(container.querySelector("svg")?.getAttribute("class")).toContain("sm");
    rerender(<Icon icon={Play} size="xs" />);
    expect(container.querySelector("svg")?.getAttribute("class")).toContain("xs");
  });
});
