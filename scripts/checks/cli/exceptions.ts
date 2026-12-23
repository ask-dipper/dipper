// cli-exceptions.json: what Dipper does that the CLI doesn't reach yet or never needs to, each with
// a written reason. Like suppressions.json, only the user adds to it, and `pnpm fix` drops an entry
// once the code no longer needs it.

/** What a rule found, by a name that stays the same while the code around it moves. */
export type Problems = ReadonlyMap<string, string>;

/** The rules, in the order the check reports them. */
export const RULES = [
  "commands",
  "routes",
  "browser",
  "changes",
  "drawing",
  "settings",
  "refusals",
] as const;
export type Rule = (typeof RULES)[number];

export type Found = Readonly<Record<Rule, Problems>>;

type Reasons = Readonly<Record<string, string>>;
export type Exceptions = Readonly<Record<Rule, Reasons>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function reasonsOf(rule: Rule, value: unknown): Reasons {
  if (!isRecord(value)) {
    throw new Error(`cli-exceptions.json needs an object of reasons under ${rule}.`);
  }
  const reasons: Record<string, string> = {};
  for (const [name, reason] of Object.entries(value)) {
    if (typeof reason !== "string" || reason.trim().length < 10) {
      throw new Error(`cli-exceptions.json: ${rule}: ${name} needs a written reason.`);
    }
    reasons[name] = reason;
  }
  return reasons;
}

/** Reads the file's contents. A rule it leaves out has no exceptions. */
export function parseExceptions(parsed: unknown): Exceptions {
  if (!isRecord(parsed)) {
    throw new Error("cli-exceptions.json must hold an object of rules.");
  }
  const rules: readonly string[] = RULES;
  const unknown = Object.keys(parsed).find((name) => !rules.includes(name));
  if (unknown !== undefined) {
    throw new Error(
      `cli-exceptions.json names ${unknown}, which isn't one of ${rules.join(", ")}.`,
    );
  }
  const of = (rule: Rule): Reasons => reasonsOf(rule, parsed[rule] ?? {});
  return {
    commands: of("commands"),
    routes: of("routes"),
    browser: of("browser"),
    changes: of("changes"),
    drawing: of("drawing"),
    settings: of("settings"),
    refusals: of("refusals"),
  };
}

/** Every problem no exception covers, and every exception no problem needs. */
export function compareExceptions(found: Found, exceptions: Exceptions): string[] {
  return RULES.flatMap((rule) => {
    const reasons = exceptions[rule];
    const uncovered = [...found[rule]]
      .filter(([name]) => !Object.hasOwn(reasons, name))
      .map(([, message]) => `${message} Only the user adds an exception to cli-exceptions.json.`);
    const stale = Object.keys(reasons)
      .filter((name) => !found[rule].has(name))
      .map((name) => `cli-exceptions.json no longer needs ${rule}: ${name}. Run \`pnpm fix\`.`);
    return [...uncovered, ...stale];
  });
}

/** The exceptions the code still needs. It never adds one. */
export function tightenedExceptions(found: Found, exceptions: Exceptions): Partial<Exceptions> {
  const kept = RULES.map((rule) => {
    const needed = Object.entries(exceptions[rule]).filter(([name]) => found[rule].has(name));
    return [rule, Object.fromEntries(needed)] as const;
  });
  return Object.fromEntries(kept.filter(([, reasons]) => Object.keys(reasons).length > 0));
}
