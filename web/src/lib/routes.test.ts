import { describe, expect, it } from "vitest";
import {
  parseTrackNumber,
  parseVariantSlug,
  resolveWorkspaceIndex,
  reviewPath,
  variantSlug,
  workspaceNameSlug,
  workspacePath,
  workspaceRouteSlugs,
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

  it("builds workspace slugs from names and disambiguates duplicates", () => {
    expect(workspaceNameSlug("Studio instrumentals")).toBe("studio-instrumentals");
    expect(workspaceNameSlug("  Mix #2  ")).toBe("mix-2");
    expect(workspaceNameSlug("!!!")).toBe("workspace");
    expect(
      workspaceRouteSlugs([
        { name: "Studio instrumentals" },
        { name: "Other" },
        { name: "Studio instrumentals" },
      ]),
    ).toEqual(["studio-instrumentals", "other", "studio-instrumentals-2"]);
    const workspaces = [{ name: "Studio instrumentals" }, { name: "Other" }];
    expect(resolveWorkspaceIndex(workspaces, "other")).toBe(1);
    expect(resolveWorkspaceIndex(workspaces, "missing")).toBe(0);
    expect(resolveWorkspaceIndex(workspaces, undefined)).toBe(0);
  });

  it("builds review and workspace paths", () => {
    expect(reviewPath("christmas-came-early", 1, "Instrumental")).toBe(
      "/albums/christmas-came-early/tracks/1/instrumental",
    );
    expect(workspacePath("christmas-came-early", 1, "Instrumental", "studio-instrumentals")).toBe(
      "/albums/christmas-came-early/tracks/1/instrumental/studio-instrumentals",
    );
  });
});
