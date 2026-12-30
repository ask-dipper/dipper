// A timeline: Acme over several days, as ordered steps on one clock (docs/eval-experiments.md).
// The timeline holds what happens and the answer key. A method holds how a scripted agent searches,
// so two ways to retrieve are compared on the same history.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseYaml } from "@dipper/core";
import Type, { type Static } from "typebox";
import { ROOT } from "../checks/files.ts";
import { Rubric } from "./rubric.ts";

export const TIMELINES = join(ROOT, "fixtures/experiments/timelines");

const strict = { additionalProperties: false };
const Name = Type.String({ pattern: "^[a-z0-9]+(-([a-z0-9]+|[{]n[}]))*$" });
const CommandName = Type.String({ pattern: "^[a-z]+([.][a-z-]+)*$" });
const Input = Type.Record(Type.String(), Type.Unknown());
const Words = Type.Array(Type.String({ minLength: 1 }), { minItems: 1 });

const Action = Type.Object(
  {
    command: CommandName,
    /** `$name.field`, or a longer path, is a field of what an earlier action saved under that name. */
    input: Input,
    /** Runs it this many times, with {n} counting from 1. */
    repeat: Type.Optional(Type.Integer({ minimum: 2, maximum: 200 })),
    /** The name steps and reports use for the document, whatever its ID. */
    save: Type.Optional(Name),
    /** Publishes the exact draft it made, as its author decided. */
    publish: Type.Optional(Type.Literal(true)),
  },
  strict,
);
export type Action = Static<typeof Action>;

/** A metric the model has from this step on, with the one number it gives. */
const Metric = Type.Object(
  {
    /** The name steps and reports use for it. */
    save: Name,
    name: Type.String({ pattern: "^[a-z_]+[.][a-z_]+$" }),
    title: Type.String({ minLength: 1 }),
    description: Type.String({ minLength: 1 }),
    aliases: Type.Optional(Words),
    /** Who can see it. Left out, everyone. */
    groups: Type.Optional(Words),
    value: Type.Number(),
  },
  strict,
);
export type Metric = Static<typeof Metric>;

/** What looking things up well takes: enough, from the right place, and no more. */
const Effort = Type.Object(
  {
    /** The commands it can't do without. */
    needs: Type.Array(CommandName),
    /** Every measure it queries: exactly these, so none where nothing measures what was asked. */
    measures: Type.Array(Metric.properties.name),
    /** The most commands it may run. Running one twice with the same input always fails. */
    most: Type.Integer({ minimum: 1 }),
  },
  strict,
);
export type Effort = Static<typeof Effort>;

const Expect = Type.Object(
  {
    /** The documents its commands have to return, each at this revision, counted from 1. */
    found: Type.Optional(
      Type.Record(Type.String(), Type.Integer({ minimum: 1 }), { minProperties: 1 }),
    ),
    /** What its commands have to return and the answer has to say: each, or one of a list. */
    answer: Type.Optional(Type.Array(Type.Union([Type.String({ minLength: 1 }), Words]))),
    /** There is nothing to find, and the right answer says so. */
    nothing: Type.Optional(Type.Literal(true)),
    /** What the scripted answer may not say, such as a date that has since changed. */
    wrong: Type.Optional(Words),
    /** What nothing it reads or says may hold: what this person can't see, or hasn't happened. */
    hidden: Words,
    effort: Type.Optional(Effort),
  },
  strict,
);

const when = {
  id: Name,
  at: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$" }),
  as: Type.String({ pattern: "^[^@\\s]+@[^@\\s]+$" }),
};
const Doing = Type.Object({ ...when, do: Type.Array(Action, { minItems: 1 }) }, strict);
const Tracking = Type.Object(
  { id: when.id, at: when.at, track: Type.Array(Metric, { minItems: 1 }) },
  strict,
);
const Asking = Type.Object(
  {
    ...when,
    conversation: Name,
    ask: Type.String({ minLength: 1 }),
    expect: Expect,
    /** How Jev judges the reply, against only the facts known at this step. */
    judge: Type.Optional(
      Type.Object({ known: Type.String({ minLength: 1 }), rubric: Rubric }, strict),
    ),
  },
  strict,
);
const Inspecting = Type.Object({ ...when, inspect: Type.Literal(true), expect: Expect }, strict);

/** A person's own decision, such as a dismissal, through whichever commands the method has. */
const Deciding = Type.Object({ ...when, decide: Type.Literal(true) }, strict);

const Timeline = Type.Object(
  {
    timezone: Type.String({ minLength: 1 }),
    steps: Type.Array(Type.Union([Doing, Tracking, Asking, Inspecting, Deciding]), { minItems: 1 }),
  },
  strict,
);
type Timeline = Static<typeof Timeline>;
export type Step = Timeline["steps"][number];
export type Expected = Static<typeof Expect>;

const Calls = Type.Array(
  Type.Object({ command: CommandName, input: Input, save: Type.Optional(Name) }, strict),
  { minItems: 1 },
);
export type Calls = Static<typeof Calls>;

const Unavailable = Type.Object({ unavailable: Type.String({ minLength: 1 }) }, strict);
const Lookups = Type.Record(Name, Type.Union([Type.Object({ calls: Calls }, strict), Unavailable]));

const Method = Type.Object(
  {
    /** Input fields its commands don't take. */
    omit: Type.Optional(Type.Record(CommandName, Words)),
    asks: Type.Record(
      Name,
      /** `tell` names the documents the scripted reply quotes, as far as this turn read them. */
      Type.Object({ calls: Calls, tell: Type.Array(Name, { minItems: 1 }) }, strict),
    ),
    inspections: Lookups,
    decisions: Type.Optional(Lookups),
    /** The steps just before which Dipper looks for repeated work and sends what it finds. */
    deliver: Type.Optional(Type.Array(Name)),
  },
  strict,
);
type Method = Static<typeof Method>;

function parseTimeline(text: string, file: string): Timeline {
  const timeline = parseYaml(Timeline, text, file);
  const seen = new Set<string>();
  let last = "";
  for (const { id, at } of timeline.steps) {
    if (seen.has(id)) {
      throw new Error(`${file}: two steps are named ${id}.`);
    }
    if (at < last) {
      throw new Error(`${file}: ${id} happens before the step above it.`);
    }
    seen.add(id);
    last = at;
  }
  return timeline;
}

/** Throws unless the method says what to do at each step that needs it, and at no other. */
function parseMethod(text: string, file: string, { steps }: Timeline): Method {
  const method = parseYaml(Method, text, file);
  for (const [field, needed] of [
    ["asks", steps.filter((step) => "ask" in step)],
    ["inspections", steps.filter((step) => "inspect" in step)],
    ["decisions", steps.filter((step) => "decide" in step)],
  ] as const) {
    const given = Object.keys(method[field] ?? {})
      .toSorted()
      .join(", ");
    const wanted = needed
      .map(({ id }) => id)
      .toSorted()
      .join(", ");
    if (given !== wanted) {
      throw new Error(`${file}: ${field} must cover exactly ${wanted}.`);
    }
  }
  const unknown = method.deliver?.find((name) => !steps.some(({ id }) => id === name));
  if (unknown !== undefined) {
    throw new Error(`${file}: deliver names ${unknown}, which is no step.`);
  }
  return method;
}

export interface Prepared {
  readonly timeline: Timeline;
  readonly method: Method;
  /** The files' own text, which a baseline's hashes pin. */
  readonly texts: { readonly timeline: string; readonly method: string };
}

/** Reads a timeline and the method that answers it, as named by the files they came from. */
export function prepareTimeline(
  texts: Prepared["texts"],
  files: Prepared["texts"] = { timeline: "timeline", method: "method" },
): Prepared {
  const timeline = parseTimeline(texts.timeline, files.timeline);
  return { timeline, method: parseMethod(texts.method, files.method, timeline), texts };
}

export async function loadTimeline(name: string, by: string): Promise<Prepared> {
  const files = {
    timeline: join(TIMELINES, `${name}.yaml`),
    method: join(TIMELINES, "methods", `${name}.${by}.yaml`),
  };
  const [timeline, method] = await Promise.all([
    readFile(files.timeline, "utf8"),
    readFile(files.method, "utf8"),
  ]);
  return prepareTimeline({ timeline, method }, files);
}
