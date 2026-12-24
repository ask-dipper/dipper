// What a custom app's tests/*.test.ts import as @dipper/app-test. The bundler compiles this file
// into the test page, so it imports nothing and only throws plain errors.
type Body = () => unknown;

interface Result {
  readonly name: string;
  readonly problem?: string;
}

const TEST_TIMEOUT = 5000;
const tests: { readonly name: string; readonly body: Body }[] = [];

export function test(name: string, body: Body): void {
  tests.push({ name, body });
}

function shown(value: unknown): string {
  if (typeof value === "string" || (typeof value === "object" && value !== null)) {
    const text = value instanceof Error ? value.message : JSON.stringify(value);
    return text.length > 120 ? `${text.slice(0, 120)}…` : text;
  }
  return typeof value === "function" ? "a function" : String(value);
}

function sameKeys(a: object, b: object): boolean {
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = new Map(Object.entries(b).filter(([, value]) => value !== undefined));
  return (
    left.length === right.size &&
    left.every(([key, value]) => right.has(key) && same(value, right.get(key)))
  );
}

const isTruthy = (value: unknown): boolean => Boolean(value);

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** What to compare in place of a value that keeps its contents out of its own keys. */
function contents(value: object): unknown {
  if (value instanceof Date) {
    return value.getTime();
  }
  return value instanceof Map || value instanceof Set ? [...value] : undefined;
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (!isObject(a) || !isObject(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) {
    return false;
  }
  const inside = contents(a);
  return inside === undefined ? sameKeys(a, b) : same(inside, contents(b));
}

function contains(actual: unknown, wanted: unknown): boolean {
  return typeof actual === "string"
    ? actual.includes(String(wanted))
    : Array.isArray(actual) && actual.some((item) => Object.is(item, wanted));
}

function lengthOf(value: unknown): unknown {
  return typeof value === "string" || Array.isArray(value) ? value.length : undefined;
}

/** The message a function throws, or undefined when it returns. */
function thrownBy(actual: unknown): string | undefined {
  if (typeof actual !== "function") {
    throw new Error("toThrow needs a function: expect(() => work()).toThrow().");
  }
  try {
    Reflect.apply(actual, undefined, []);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function numbers(actual: unknown, wanted: unknown): [number, number] {
  if (typeof actual !== "number" || typeof wanted !== "number") {
    throw new TypeError(`Expected numbers, got ${shown(actual)} and ${shown(wanted)}.`);
  }
  return [actual, wanted];
}

function compared(
  actual: unknown,
  holds: (a: number, b: number) => boolean,
): (wanted: number) => boolean {
  return (wanted) => holds(...numbers(actual, wanted));
}

function matchers(actual: unknown, wants: boolean) {
  const check = <T extends unknown[]>(words: string, holds: (...wanted: T) => boolean) => {
    return (...wanted: T): void => {
      if (holds(...wanted) !== wants) {
        const said = [wants ? words : `not ${words}`, ...wanted.map(shown)].join(" ");
        throw new Error(`Expected ${said}, got ${shown(actual)}.`);
      }
    };
  };
  return {
    toBe: check("exactly", (wanted: unknown) => Object.is(actual, wanted)),
    toEqual: check("to equal", (wanted: unknown) => same(actual, wanted)),
    toBeCloseTo: (wanted: number, digits = 2): void => {
      check(
        "close to",
        compared(actual, (a, b) => Math.abs(a - b) < 10 ** -digits / 2),
      )(wanted);
    },
    toBeGreaterThan: check(
      "more than",
      compared(actual, (a, b) => a > b),
    ),
    toBeGreaterThanOrEqual: check(
      "at least",
      compared(actual, (a, b) => a >= b),
    ),
    toBeLessThan: check(
      "less than",
      compared(actual, (a, b) => a < b),
    ),
    toBeLessThanOrEqual: check(
      "at most",
      compared(actual, (a, b) => a <= b),
    ),
    toContain: check("to contain", (wanted: unknown) => contains(actual, wanted)),
    toHaveLength: check("a length of", (wanted: number) => lengthOf(actual) === wanted),
    toMatch: check("to match", (wanted: RegExp) => wanted.test(String(actual))),
    toBeNull: check("null", () => actual === null),
    toBeUndefined: check("undefined", () => actual === undefined),
    toBeDefined: check("a value", () => actual !== undefined),
    toBeTruthy: check("a truthy value", () => isTruthy(actual)),
    toBeFalsy: check("a falsy value", () => !isTruthy(actual)),
    toThrow: check(
      "to throw",
      (...[part = ""]: [message?: string]) => thrownBy(actual)?.includes(part) === true,
    ),
  };
}

export function expect(
  actual: unknown,
): ReturnType<typeof matchers> & { readonly not: ReturnType<typeof matchers> } {
  return { ...matchers(actual, true), not: matchers(actual, false) };
}

async function settled(body: Body): Promise<unknown> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    late.reject(new Error(`Took longer than ${String(TEST_TIMEOUT / 1000)} seconds.`));
  }, TEST_TIMEOUT);
  try {
    return await Promise.race([body(), late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** Loads a test file, then runs its tests in order. The bundler's entry calls it. */
export async function runTests(load: () => Promise<unknown>): Promise<Result[]> {
  try {
    await load();
  } catch (error) {
    return [{ name: "Loading the file", problem: shown(error) }];
  }
  const results: Result[] = [];
  for (const { name, body } of tests) {
    try {
      await settled(body);
      results.push({ name });
    } catch (error) {
      results.push({ name, problem: shown(error) });
    }
  }
  return results;
}
