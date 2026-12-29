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

interface FormulasDocument {
  version: 1;
  scopes: Record<string, SubtractionFormula[]>;
}

const FORMULAS_STORAGE_KEY = "l16a.review.formulas";

export function formulaScopeKey(
  workspaceSlug: string,
  trackNumber: number,
  variant: string,
): string {
  return `${workspaceSlug}|${trackNumber.toString()}|${variant.toLowerCase()}`;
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

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseFormula(value: unknown): SubtractionFormula | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const data = value as Record<string, unknown>;
  if (typeof data.id !== "string" || !isStringList(data.add) || !isStringList(data.subtract)) {
    return null;
  }
  const formula: SubtractionFormula = {
    add: data.add,
    id: data.id,
    subtract: data.subtract,
  };
  if (typeof data.name === "string" && data.name.trim()) {
    formula.name = data.name;
  }
  return formula;
}

function readDocument(): FormulasDocument {
  try {
    const raw = window.localStorage.getItem(FORMULAS_STORAGE_KEY);
    if (!raw) {
      return { scopes: {}, version: 1 };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { scopes: {}, version: 1 };
    }
    const data = parsed as Record<string, unknown>;
    if (data.version !== 1 || typeof data.scopes !== "object" || data.scopes === null) {
      return { scopes: {}, version: 1 };
    }
    const scopes: Record<string, SubtractionFormula[]> = {};
    for (const [scope, value] of Object.entries(data.scopes as Record<string, unknown>)) {
      if (!Array.isArray(value)) {
        continue;
      }
      const formulas: SubtractionFormula[] = [];
      for (const item of value as unknown[]) {
        const formula = parseFormula(item);
        if (formula) {
          formulas.push(formula);
        }
      }
      scopes[scope] = dedupeFormulas(formulas);
    }
    return { scopes, version: 1 };
  } catch {
    return { scopes: {}, version: 1 };
  }
}

export function loadFormulas(scope: string): SubtractionFormula[] {
  if (!scope) {
    return [];
  }
  return readDocument().scopes[scope] ?? [];
}

export function saveFormulas(scope: string, formulas: SubtractionFormula[]): void {
  if (!scope) {
    return;
  }
  try {
    const document = readDocument();
    document.scopes[scope] = dedupeFormulas(formulas);
    window.localStorage.setItem(FORMULAS_STORAGE_KEY, JSON.stringify(document));
  } catch {
    // Storage can be unavailable in private or restricted contexts.
  }
}

export function newFormulaId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString()}-${Math.random().toString(36).slice(2)}`;
}
