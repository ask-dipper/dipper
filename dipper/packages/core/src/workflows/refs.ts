// How a step's input takes a value from an input or an earlier step: "$week", or "$customers.rows".
// The value stays where it is until a step needs it, so rows are never copied from step to step.
import { isRecord } from "../json.ts";

/** What a "$…" value names: an input or a step, and where in what it gave. */
export interface Ref {
  readonly name: string;
  readonly path: readonly string[];
}

const REF = /^\$([a-z][a-z0-9_]*)((?:\.[^.]+)*)$/u;

export function refOf(value: unknown): Ref | undefined {
  const [, name, path = ""] = (typeof value === "string" ? REF.exec(value) : null) ?? [];
  return name === undefined ? undefined : { name, path: path.split(".").slice(1) };
}

/** A value that isn't a reference. "$$" at its start is one "$". */
const plain = (value: unknown): unknown =>
  typeof value === "string" && value.startsWith("$$") ? value.slice(1) : value;

/** Every reference in a value, with where it is, as a schema's error says it: /tables/data. */
export function refsIn(value: unknown, at = ""): { readonly ref: Ref; readonly at: string }[] {
  const ref = refOf(value);
  if (ref !== undefined) {
    return [{ ref, at }];
  }
  return typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, each]) => refsIn(each, `${at}/${key}`))
    : [];
}

/** The value with each reference replaced by what it names. What that holds is never read again. */
export async function fill(value: unknown, find: (ref: Ref) => Promise<unknown>): Promise<unknown> {
  const ref = refOf(value);
  if (ref !== undefined) {
    return find(ref);
  }
  if (Array.isArray(value)) {
    return Promise.all(value.map(async (each: unknown) => fill(each, find)));
  }
  if (!isRecord(value)) {
    return plain(value);
  }
  const entries = Object.entries(value).map(
    async ([key, each]) => [key, await fill(each, find)] as const,
  );
  return Object.fromEntries(await Promise.all(entries));
}

/**
 * What is at a path, or undefined when nothing is. A name with dots in it, such as a column's,
 * orders.net_revenue, is found too.
 */
export function inside(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0) {
    return value;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  for (let taken = 1; taken <= path.length; taken++) {
    const key = path.slice(0, taken).join(".");
    if (Object.hasOwn(value, key)) {
      return inside(Reflect.get(value, key), path.slice(taken));
    }
  }
  return undefined;
}

const WRITTEN = /(\$[a-z][a-z0-9_]*(?:\.\w+)+)/gu;

/** Each end of "$rows.rows.0.orders.count" that may be a name with a dot in it, longest first. */
const endsOf = (ref: string): number[] => [...ref.matchAll(/\./gu)].map(({ index }) => index + 1);

/** Whether a workflow's text, or a value it takes from a step, names it. */
export const flowMatches = (text: string, matches: (text: string) => boolean): boolean =>
  text
    .split(WRITTEN)
    .some((part, at) =>
      at % 2 === 1 ? endsOf(part).some((end) => matches(part.slice(end))) : matches(part),
    );

/**
 * A workflow's text changed. What "$orders.rows.0.orders.count" takes from the step orders is
 * changed in its column's name, never in the step's.
 */
export const changeFlow = (text: string, change: (text: string) => string): string =>
  text
    .split(WRITTEN)
    .map((part, at) => {
      if (at % 2 === 0) {
        return change(part);
      }
      const end = endsOf(part).find((from) => change(part.slice(from)) !== part.slice(from));
      return end === undefined ? part : `${part.slice(0, end)}${change(part.slice(end))}`;
    })
    .join("");
