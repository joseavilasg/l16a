export interface SubtractionFormula {
  id: string;
  name?: string;
  add: string[];
  subtract: string[];
}

export interface VirtualSubtraction {
  add: string[];
  audioUrl: string;
  channels: number;
  durationSeconds: number;
  fileId: string;
  formulaId: string;
  name: string;
  resultId: string;
  sampleRate: number;
  subtract: string[];
}

export function formulaExpressionKey(add: string[], subtract: string[]): string {
  const positive = [...add].sort().join("\u0000");
  const negative = [...subtract].sort().join("\u0000");
  return `${positive}\u0001${negative}`;
}

export function formulasHaveSameExpression(
  formula: SubtractionFormula,
  add: string[],
  subtract: string[],
): boolean {
  return (
    formulaExpressionKey(formula.add, formula.subtract) === formulaExpressionKey(add, subtract)
  );
}

export function dedupeFormulas(formulas: SubtractionFormula[]): SubtractionFormula[] {
  const seen = new Set<string>();
  const unique: SubtractionFormula[] = [];
  for (const formula of formulas) {
    const key = formulaExpressionKey(formula.add, formula.subtract);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(formula);
    }
  }
  return unique;
}

export function validateSubtraction(add: string[], subtract: string[]): string | null {
  if (add.length === 0 && subtract.length === 0) {
    return "Add at least one track to Add and one to Subtract.";
  }
  if (add.length === 0) {
    return "Add at least one track to Add.";
  }
  if (subtract.length === 0) {
    return "Add at least one track to Subtract.";
  }
  if (new Set(add).size !== add.length || new Set(subtract).size !== subtract.length) {
    return "A term cannot be repeated in the same group.";
  }
  if (add.some((term) => subtract.includes(term))) {
    return "A term cannot appear in both groups.";
  }
  return null;
}

export function automaticFormulaName(
  add: string[],
  subtract: string[],
  labelFor: (termId: string) => string,
): string {
  const positive = add.map(labelFor);
  const negative = subtract.map(labelFor);
  return `${positive.join(" + ")} − ${negative.join(" + ")}`;
}

export function newFormulaId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString()}-${Math.random().toString(36).slice(2)}`;
}
