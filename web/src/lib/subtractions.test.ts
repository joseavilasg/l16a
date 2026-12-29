import { beforeEach, describe, expect, it } from "vitest";
import {
  automaticFormulaName,
  dedupeFormulas,
  formulaExpressionKey,
  formulaScopeKey,
  formulasHaveSameExpression,
  loadFormulas,
  newFormulaId,
  type SubtractionFormula,
  saveFormulas,
  validateSubtraction,
} from "./subtractions";

describe("subtractions", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("validates groups, duplicates and overlap", () => {
    expect(validateSubtraction([], [])).toContain("Add at least one");
    expect(validateSubtraction(["a"], [])).toContain("Subtract");
    expect(validateSubtraction([], ["b"])).toContain("Add");
    expect(validateSubtraction(["a", "a"], ["b"])).toBe(
      "A term cannot be repeated in the same group.",
    );
    expect(validateSubtraction(["a"], ["a"])).toBe("A term cannot appear in both groups.");
    expect(validateSubtraction(["a", "b"], ["c"])).toBeNull();
  });

  it("compares expressions regardless of term order and deduplicates saved formulas", () => {
    const first: SubtractionFormula = { add: ["a", "b"], id: "f1", subtract: ["c"] };
    const duplicate: SubtractionFormula = { add: ["b", "a"], id: "f2", subtract: ["c"] };
    const other: SubtractionFormula = { add: ["a"], id: "f3", subtract: ["c"] };
    expect(formulaExpressionKey(["b", "a"], ["c"])).toBe(formulaExpressionKey(["a", "b"], ["c"]));
    expect(formulasHaveSameExpression(first, ["b", "a"], ["c"])).toBe(true);
    expect(formulasHaveSameExpression(first, ["a"], ["c"])).toBe(false);
    expect(dedupeFormulas([first, duplicate, other])).toEqual([first, other]);
  });

  it("builds automatic names and scope keys", () => {
    expect(automaticFormulaName(["a", "b"], ["c"], (id) => id.toUpperCase())).toBe("A + B − C");
    expect(formulaScopeKey("demo", 1, "Vocals Only")).toBe("demo|1|vocals only");
    expect(newFormulaId()).toBeTruthy();
  });

  it("persists formulas per scope and ignores invalid stored data", () => {
    const first: SubtractionFormula = { add: ["a"], id: "f1", subtract: ["b"] };
    const second: SubtractionFormula = { add: ["c"], id: "f2", name: "Named", subtract: ["d"] };
    const duplicate: SubtractionFormula = { add: ["a"], id: "f-duplicate", subtract: ["b"] };
    saveFormulas("demo|1|instrumental", [first, duplicate, second]);
    saveFormulas("demo|1|360ra mix", [{ add: ["e"], id: "f3", subtract: ["f"] }]);

    expect(loadFormulas("demo|1|instrumental")).toEqual([first, second]);
    expect(loadFormulas("demo|1|360ra mix")).toHaveLength(1);
    expect(loadFormulas("")).toEqual([]);

    window.localStorage.setItem("l16a.review.formulas", "not json");
    expect(loadFormulas("demo|1|instrumental")).toEqual([]);
    window.localStorage.setItem(
      "l16a.review.formulas",
      JSON.stringify({
        scopes: {
          bad: "not-a-list",
          "demo|1|instrumental": [
            { add: "bad" },
            { add: ["a"], id: "valid", name: "  ", subtract: ["b"] },
          ],
        },
        version: 1,
      }),
    );
    expect(loadFormulas("demo|1|instrumental")).toEqual([
      { add: ["a"], id: "valid", subtract: ["b"] },
    ]);
  });
});
