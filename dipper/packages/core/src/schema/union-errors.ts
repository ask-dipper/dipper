// Narrows a value's schema errors to the union members its tag picks. A value that fails a union
// gets every member's errors, so a line chart with one bad color would read as a KPI missing its
// field. A member whose tag, such as `type` or `op`, differs from the value's is left out; when
// every member's does, the problem is the tag, and the errors say which ones the union takes. A
// member that wants another shape of value, such as an object for a list, is left out the same way,
// and so is a member whose presence tag, a key it requires that marks it apart from the others
// (`presenceTag: true` on the key's schema), the value doesn't have.
import type { TSchema } from "typebox";
import { Settings } from "typebox/system";
import { Value } from "typebox/value";
import { isRecord } from "../json.ts";

type SchemaError = ReturnType<typeof Value.Errors>[number];

/** A problem as describeErrors words it. */
export interface Problem {
  readonly instancePath: string;
  readonly message: string;
}

/** A union member a value's tag or shape rules out. */
interface RuledOut {
  /** The member's schema path. */
  readonly member: string;
  /** The union's schema path. */
  readonly union: string;
  /** Where in the value the union is checked. */
  readonly at: string;
  /** The tag's key, or none when the value's shape, such as a list for an object, rules it out. */
  readonly key?: string;
}

/** A tag's const in one member of a union, or in a union of consts there. */
const TAG = /^(?<union>.*)\/anyOf\/(?<index>\d+)\/properties\/(?<key>[^/]+)(?:\/anyOf\/\d+)?$/u;

/** A member of a union, as its schema path names it. */
const MEMBER = /^(?<union>.*)\/anyOf\/\d+$/u;

function ruledOut(schema: TSchema, error: SchemaError): RuledOut | undefined {
  if (error.keyword === "required" || error.keyword === "additionalProperties") {
    return presenceRuledOut(schema, error);
  }
  if (error.keyword === "type") {
    const union = MEMBER.exec(error.schemaPath)?.groups?.["union"];
    return union === undefined
      ? undefined
      : { member: error.schemaPath, union, at: error.instancePath };
  }
  return error.keyword === "const" ? tagRuledOut(error) : undefined;
}

/** Whether the key is a presence tag of some member of the union. */
function isPresenceTag(schema: TSchema, union: string, key: unknown): boolean {
  const all: unknown = schemaAt(schema, `${union}/anyOf`);
  return (
    typeof key === "string" &&
    Array.isArray(all) &&
    all.some((member: unknown) => schemaAt(member, `#/properties/${key}/presenceTag`) === true)
  );
}

/**
 * A member ruled out by a presence tag, such as a pin's `app`: one that requires
 * a tag the value lacks, or takes no key the value has as another member's tag.
 */
function presenceRuledOut(schema: TSchema, error: SchemaError): RuledOut | undefined {
  const union = MEMBER.exec(error.schemaPath)?.groups?.["union"];
  const keys: unknown = schemaAt(
    error.params,
    error.keyword === "required" ? "#/requiredProperties" : "#/additionalProperties",
  );
  if (union === undefined || !Array.isArray(keys)) {
    return undefined;
  }
  return keys.some((key: unknown) => isPresenceTag(schema, union, key))
    ? { member: error.schemaPath, union, at: error.instancePath }
    : undefined;
}

function tagRuledOut(error: SchemaError): RuledOut | undefined {
  const { union, index, key } = TAG.exec(error.schemaPath)?.groups ?? {};
  const suffix = `/${key ?? ""}`;
  if (union === undefined || index === undefined || key === undefined) {
    return undefined;
  }
  if (!error.instancePath.endsWith(suffix)) {
    return undefined;
  }
  const at = error.instancePath.slice(0, -suffix.length);
  const member = `${union}/anyOf/${index}`;
  return { member, union, at, key };
}

const under = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}/`);

/** Whether the error comes from the schema at `schemaPath`, checking the value at `at`. */
const within = (error: SchemaError, schemaPath: string, at: string): boolean =>
  under(error.schemaPath, schemaPath) && under(error.instancePath, at);

/** The members of a union that the value failed, by schema path. */
function members(errors: readonly SchemaError[], union: string, at: string): Set<string> {
  const prefix = `${union}/anyOf/`;
  return new Set(
    errors
      .filter((error) => error.schemaPath.startsWith(prefix) && under(error.instancePath, at))
      .map((error) => `${prefix}${error.schemaPath.slice(prefix.length).split("/")[0] ?? ""}`),
  );
}

/** A schema's part at a JSON pointer, such as "#/anyOf/1/properties/type". */
function schemaAt(schema: unknown, pointer: string): unknown {
  return pointer
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null
          ? Object.entries(node).find(([name]) => name === part)?.[1]
          : undefined,
      schema,
    );
}

/** The values a tag's schema takes: its const, or each of a union's. */
function tagsOf(schema: unknown): string[] {
  const constant = schemaAt(schema, "#/const");
  if (constant !== undefined) {
    return [typeof constant === "string" ? constant : JSON.stringify(constant)];
  }
  const anyOf = schemaAt(schema, "#/anyOf");
  if (Array.isArray(anyOf)) {
    return anyOf.flatMap((member: unknown) => tagsOf(member));
  }
  const listed = schemaAt(schema, "#/enum");
  return Array.isArray(listed) ? listed.map(String) : [];
}

/** The key whose values tell a union's members apart, such as a date range's operator. */
function tagOf(union: readonly unknown[]): string | undefined {
  const properties = schemaAt(union[0], "#/properties");
  return isRecord(properties)
    ? Object.keys(properties).find((key) =>
        union.every((member) => tagsOf(schemaAt(member, `#/properties/${key}`)).length > 0),
      )
    : undefined;
}

/**
 * A union that has examples answers once. A value whose tag is a member's hears from that member,
 * and any other hears the tags there are with the examples, in place of every member's complaint.
 */
function withExamples(schema: TSchema, value: unknown, errors: readonly SchemaError[]) {
  let kept = [...errors];
  for (const error of errors.filter(({ keyword }) => keyword === "anyOf")) {
    const { schemaPath: union, instancePath: at } = error;
    const examples = schemaAt(schema, `${union}/examples`);
    const all = schemaAt(schema, `${union}/anyOf`);
    const tag = Array.isArray(all) ? tagOf(all) : undefined;
    if (!Array.isArray(examples) || !Array.isArray(all) || tag === undefined) {
      continue;
    }
    const tags = all.map((member: unknown) => tagsOf(schemaAt(member, `#/properties/${tag}`)));
    const given = schemaAt(value, `#${at}/${tag}`);
    const picked = tags.findIndex((names) => typeof given === "string" && names.includes(given));
    const message = `must be an object with ${tag} set to one of ${tags.flat().join(", ")}, such as ${examples.map((each) => JSON.stringify(each)).join(" or ")}`;
    kept = kept.flatMap((each) => {
      if (each === error) {
        return picked === -1 ? [{ ...error, message }] : [];
      }
      return within(each, union, at) && !under(each.schemaPath, `${union}/anyOf/${String(picked)}`)
        ? []
        : [each];
    });
  }
  return kept;
}

/** The tags a union rules out, grouped by the union and where it's checked, outermost first. */
function byUnion(schema: TSchema, errors: readonly SchemaError[]): RuledOut[][] {
  const ruled = errors.flatMap((error) => ruledOut(schema, error) ?? []);
  const groups = Map.groupBy(ruled, ({ at, union }) => `${at}\u0000${union}`);
  return [...groups.values()].sort(([a], [b]) => (a?.union.length ?? 0) - (b?.union.length ?? 0));
}

/**
 * When the value's tag rules out every member, the problem is the tag: the errors are the tags the
 * union takes. When its shape rules them out, the errors stay as they are.
 */
function noneFits(
  schema: TSchema,
  errors: readonly SchemaError[],
  group: readonly RuledOut[],
): { errors: SchemaError[]; tag?: Problem } {
  const tagged = group.filter(({ key }) => key !== undefined);
  const [first] = tagged;
  if (first?.key === undefined) {
    return { errors: [...errors] };
  }
  const { union, at, key } = first;
  const tags = [...new Set(tagged.map(({ member }) => member))].flatMap((member) =>
    tagsOf(schemaAt(schema, `${member}/properties/${key}`)),
  );
  return {
    errors: errors.filter((error) => !within(error, union, at)),
    tag: { instancePath: `${at}/${key}`, message: `must be one of ${tags.join(", ")}` },
  };
}

/** The errors with ruled-out members and the union's own error left out, and any tag problem. */
function narrow(
  schema: TSchema,
  errors: readonly SchemaError[],
  group: readonly RuledOut[],
): { errors: SchemaError[]; tag?: Problem } {
  const [first] = group;
  if (first === undefined) {
    return { errors: [...errors] };
  }
  const { union, at } = first;
  const out = new Set(group.map(({ member }) => member));
  if ([...members(errors, union, at)].every((member) => out.has(member))) {
    return noneFits(schema, errors, group);
  }
  const own = (error: SchemaError): boolean =>
    error.keyword === "anyOf" && error.schemaPath === union && error.instancePath === at;
  return {
    errors: errors.filter(
      (error) => !own(error) && ![...out].some((member) => within(error, member, at)),
    ),
  };
}

/**
 * Enough errors that every member of a union gets its say. TypeBox stops at 8 by default, which a
 * member the tag rules out can use up before the one it picks speaks.
 */
const MOST_ERRORS = 1000;

/** Every way the value fails the schema, up to MOST_ERRORS. */
function allErrors(schema: TSchema, value: unknown): SchemaError[] {
  const { maxErrors } = Settings.Get();
  Settings.Set({ maxErrors: MOST_ERRORS });
  try {
    return Value.Errors(schema, value);
  } finally {
    Settings.Set({ maxErrors });
  }
}

/** The most of a list's values to name, so a long one, such as the icons, doesn't bury the rest. */
const MOST_VALUES = 30;

/** The error in words, with the values a constant or a list takes, which TypeBox's words leave out. */
function worded(error: SchemaError): Problem {
  if (error.keyword === "const") {
    return { ...error, message: `must be ${JSON.stringify(error.params.allowedValue)}` };
  }
  if (error.keyword === "enum") {
    const values = error.params.allowedValues.map(String);
    const more = values.length - MOST_VALUES;
    const named = values.slice(0, MOST_VALUES).join(", ");
    return {
      ...error,
      message: `must be one of ${named}${more > 0 ? `, and ${String(more)} more` : ""}`,
    };
  }
  return error;
}

/** Why the value fails the schema, without the problems of union members its tags rule out. */
export function taggedProblems(schema: TSchema, value: unknown): Problem[] {
  const errors = withExamples(schema, value, allErrors(schema, value));
  let kept = [...errors];
  const tags: Problem[] = [];
  for (const group of byUnion(schema, errors)) {
    // A union inside a member already left out has nothing left to narrow.
    const live = group.filter(({ member, at }) => kept.some((error) => within(error, member, at)));
    const narrowed = narrow(schema, kept, live);
    kept = narrowed.errors;
    tags.push(...(narrowed.tag === undefined ? [] : [narrowed.tag]));
  }
  return [...tags, ...kept.map(worded)];
}
