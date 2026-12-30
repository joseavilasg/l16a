import { describe, expect, it } from "vitest";
import {
  automaticFormulaName,
  dedupeFormulas,
  formulaExpressionKey,
  formulasHaveSameExpression,
  newFormulaId,
  type SubtractionFormula,
  validateSubtraction,
} from "./subtractions";

describe("subtractions", () => {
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

  it("builds automatic names", () => {
    expect(automaticFormulaName(["a", "b"], ["c"], (id) => id.toUpperCase())).toBe("A + B − C");
    expect(newFormulaId()).toBeTruthy();
  });
});
