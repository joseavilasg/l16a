import { describe, expect, it } from "vitest";
import {
  layoutNameSlug,
  layoutPath,
  layoutRouteSlugs,
  parseTrackNumber,
  parseVariantSlug,
  resolveLayoutIndex,
  reviewPath,
  variantSlug,
} from "./routes";

describe("routes", () => {
  it("maps variants to URL slugs and back", () => {
    expect(variantSlug("Instrumental")).toBe("instrumental");
    expect(variantSlug("Vocals Only")).toBe("vocals-only");
    expect(variantSlug("Dolby Atmos Mix")).toBe("dolby-atmos-mix");
    expect(variantSlug("360RA Mix")).toBe("360ra-mix");
    expect(parseVariantSlug("360RA-MIX")).toBe("360RA Mix");
    expect(parseVariantSlug("unknown")).toBeNull();
    expect(parseTrackNumber("1")).toBe(1);
    expect(parseTrackNumber("0")).toBeNull();
    expect(parseTrackNumber("abc")).toBeNull();
  });

  it("builds layout slugs from names and disambiguates duplicates", () => {
    expect(layoutNameSlug("Studio instrumentals")).toBe("studio-instrumentals");
    expect(layoutNameSlug("  Mix #2  ")).toBe("mix-2");
    expect(layoutNameSlug("!!!")).toBe("layout");
    expect(
      layoutRouteSlugs([
        { name: "Studio instrumentals" },
        { name: "Other" },
        { name: "Studio instrumentals" },
      ]),
    ).toEqual(["studio-instrumentals", "other", "studio-instrumentals-2"]);
    const layouts = [{ name: "Studio instrumentals" }, { name: "Other" }];
    expect(resolveLayoutIndex(layouts, "other")).toBe(1);
    expect(resolveLayoutIndex(layouts, "missing")).toBe(0);
    expect(resolveLayoutIndex(layouts, undefined)).toBe(0);
  });

  it("builds review and layout paths", () => {
    expect(reviewPath("christmas-came-early", 1, "Instrumental")).toBe(
      "/workspaces/christmas-came-early/tracks/1/instrumental",
    );
    expect(layoutPath("christmas-came-early", 1, "Instrumental", "studio-instrumentals")).toBe(
      "/workspaces/christmas-came-early/tracks/1/instrumental/studio-instrumentals",
    );
  });
});
