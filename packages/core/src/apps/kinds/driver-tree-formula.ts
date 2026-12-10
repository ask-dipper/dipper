// Formula relations for driver trees (concept/apps.md#driver-trees): reads a parent's arithmetic
// over its children's ids, evaluates it, and splits its change among the children with Shapley
// values so the parts add up to the whole. Pure and browser-safe; nothing here runs as code.

export type FormulaAst =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "ref"; readonly name: string }
  | { readonly kind: "negate"; readonly arg: FormulaAst }
  | {
      readonly kind: "binary";
      readonly op: "+" | "-" | "*" | "/";
      readonly left: FormulaAst;
      readonly right: FormulaAst;
    };

export interface Formula {
  readonly ast: FormulaAst;
  /** The child ids the formula names, in the order it first names them. */
  readonly refs: readonly string[];
}

/** The most children a formula takes: attribution evaluates it once per subset of them. */
export const MAX_FORMULA_CHILDREN = 8;

class FormulaError extends Error {}

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|([a-z][a-z0-9_]*)|([-+*/()]))/y;

type Token =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "ref"; readonly name: string }
  | { readonly kind: "symbol"; readonly text: string };

function tokenAt(match: RegExpExecArray): Token {
  const [, digits, name, symbol] = match;
  if (digits !== undefined) {
    return { kind: "number", value: Number(digits) };
  }
  if (name !== undefined) {
    return { kind: "ref", name };
  }
  return { kind: "symbol", text: symbol ?? "" };
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  while (text.slice(pos).trim() !== "") {
    TOKEN.lastIndex = pos;
    const match = TOKEN.exec(text);
    if (match === null) {
      const rest = text.slice(pos).trim();
      throw new FormulaError(
        `can't read "${rest.slice(0, 12)}"; a formula takes child ids, numbers, + - * / and parentheses`,
      );
    }
    tokens.push(tokenAt(match));
    pos = TOKEN.lastIndex;
  }
  return tokens;
}

interface Cursor {
  readonly tokens: readonly Token[];
  pos: number;
}

function describeToken(token: Token | undefined): string {
  if (token === undefined) {
    return "the end of the formula";
  }
  if (token.kind === "number") {
    return String(token.value);
  }
  return token.kind === "ref" ? token.name : token.text;
}

function takeSymbol(cursor: Cursor, symbols: readonly string[]): string | undefined {
  const token = cursor.tokens[cursor.pos];
  if (token?.kind === "symbol" && symbols.includes(token.text)) {
    cursor.pos += 1;
    return token.text;
  }
  return undefined;
}

function readAtom(cursor: Cursor): FormulaAst {
  const token = cursor.tokens[cursor.pos];
  if (takeSymbol(cursor, ["-"]) !== undefined) {
    return { kind: "negate", arg: readAtom(cursor) };
  }
  if (takeSymbol(cursor, ["("]) !== undefined) {
    const inner = readSum(cursor);
    if (takeSymbol(cursor, [")"]) === undefined) {
      throw new FormulaError(`expected ")" but found ${describeToken(cursor.tokens[cursor.pos])}`);
    }
    return inner;
  }
  if (token === undefined || token.kind === "symbol") {
    throw new FormulaError(`expected a child id or a number but found ${describeToken(token)}`);
  }
  cursor.pos += 1;
  return token;
}

function readProduct(cursor: Cursor): FormulaAst {
  let left = readAtom(cursor);
  for (;;) {
    const op = takeSymbol(cursor, ["*", "/"]);
    if (op !== "*" && op !== "/") {
      return left;
    }
    left = { kind: "binary", op, left, right: readAtom(cursor) };
  }
}

function readSum(cursor: Cursor): FormulaAst {
  let left = readProduct(cursor);
  for (;;) {
    const op = takeSymbol(cursor, ["+", "-"]);
    if (op !== "+" && op !== "-") {
      return left;
    }
    left = { kind: "binary", op, left, right: readProduct(cursor) };
  }
}

function collectRefs(ast: FormulaAst, out: string[]): void {
  if (ast.kind === "ref") {
    if (!out.includes(ast.name)) {
      out.push(ast.name);
    }
    return;
  }
  if (ast.kind === "negate") {
    collectRefs(ast.arg, out);
    return;
  }
  if (ast.kind === "binary") {
    collectRefs(ast.left, out);
    collectRefs(ast.right, out);
  }
}

/** Reads a formula, or says what is wrong with it. */
export function parseFormula(text: string): Formula | { readonly problem: string } {
  try {
    const cursor: Cursor = { tokens: tokenize(text), pos: 0 };
    const ast = readSum(cursor);
    if (cursor.pos < cursor.tokens.length) {
      throw new FormulaError(
        `expected an operator but found ${describeToken(cursor.tokens[cursor.pos])}`,
      );
    }
    const refs: string[] = [];
    collectRefs(ast, refs);
    return { ast, refs };
  } catch (error) {
    if (error instanceof FormulaError) {
      return { problem: error.message };
    }
    throw error;
  }
}

function applyBinary(op: "+" | "-" | "*" | "/", left: number, right: number): number {
  if (op === "+") {
    return left + right;
  }
  if (op === "-") {
    return left - right;
  }
  return op === "*" ? left * right : left / right;
}

function evaluate(ast: FormulaAst, values: ReadonlyMap<string, number>): number {
  if (ast.kind === "number") {
    return ast.value;
  }
  if (ast.kind === "ref") {
    return values.get(ast.name) ?? Number.NaN;
  }
  if (ast.kind === "negate") {
    return -evaluate(ast.arg, values);
  }
  return applyBinary(ast.op, evaluate(ast.left, values), evaluate(ast.right, values));
}

/** The formula's value, or null when a child is missing or the arithmetic has no finite answer. */
export function evaluateFormula(
  ast: FormulaAst,
  values: ReadonlyMap<string, number>,
): number | null {
  const value = evaluate(ast, values);
  return Number.isFinite(value) ? value : null;
}

function factorials(upTo: number): number[] {
  const out = [1];
  for (let index = 1; index <= upTo; index += 1) {
    out.push((out[index - 1] ?? 1) * index);
  }
  return out;
}

function bitCount(mask: number): number {
  let count = 0;
  for (let rest = mask; rest > 0; rest >>= 1) {
    count += rest & 1;
  }
  return count;
}

export interface FormulaPeriods {
  readonly prior: ReadonlyMap<string, number>;
  readonly current: ReadonlyMap<string, number>;
}

/** The formula's value for every mix of prior and current children: bit i set reads names[i] now. */
function valuesBySubset(
  ast: FormulaAst,
  names: readonly string[],
  periods: FormulaPeriods,
): number[] | undefined {
  const out: number[] = [];
  for (let mask = 0; mask < 1 << names.length; mask += 1) {
    const mixed = new Map<string, number>();
    names.forEach((name, index) => {
      const from = (mask >> index) & 1 ? periods.current : periods.prior;
      const value = from.get(name);
      if (value !== undefined) {
        mixed.set(name, value);
      }
    });
    const value = evaluateFormula(ast, mixed);
    if (value === null) {
      return undefined;
    }
    out.push(value);
  }
  return out;
}

/**
 * Each child's share of the formula's change from prior to current: its Shapley value, the average
 * effect of moving it over every order the children could move in. The shares add up to the
 * change exactly, and for a product of two they are the midpoint attribution.
 */
export function shapleyImpacts(
  ast: FormulaAst,
  names: readonly string[],
  periods: FormulaPeriods,
): (number | null)[] {
  const count = names.length;
  const values = count > MAX_FORMULA_CHILDREN ? undefined : valuesBySubset(ast, names, periods);
  if (values === undefined) {
    return names.map(() => null);
  }
  const fact = factorials(count);
  const total = fact[count] ?? 1;
  return names.map((_, index) => {
    const bit = 1 << index;
    let impact = 0;
    for (let mask = 0; mask < values.length; mask += 1) {
      if ((mask & bit) === 0) {
        const size = bitCount(mask);
        const weight = ((fact[size] ?? 1) * (fact[count - size - 1] ?? 1)) / total;
        impact += weight * ((values[mask | bit] ?? 0) - (values[mask] ?? 0));
      }
    }
    return impact;
  });
}
