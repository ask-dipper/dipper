// What the kernel is given: the tasks it can do, how to find a person, the clock, and its store.
// It never names a task, and imports nothing from the rest of core (kernel/imports.test.ts).
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Bell } from "./bell.ts";
import type { Act, Question, RunState, Via } from "./schema.ts";
import type { WorkStore } from "./store.ts";

/** One name for anything Dipper can do: a command, a Python function, or a skill. */
export type TaskName = `${"command" | "function" | "skill"}:${string}`;

/** Who is calling, and how. */
export interface Caller {
  readonly person: string;
  readonly via: Via;
}

/** What a person is shown before a yes. */
export interface Shown {
  readonly words: string;
  /** The state of what it would change. When this differs later, the yes no longer counts. */
  readonly target: string;
}

/** A run that a run started. */
interface Child {
  readonly id: string;
  readonly step: string;
  readonly state: RunState;
  readonly result: unknown;
  readonly error: string | null;
  /** What it waits for its person to answer, or null when it asks nothing. */
  readonly asks: Question | null;
}

/** What a task is given besides its input. */
export interface Call {
  /** The run's id, the same on every try, so an outside system can spot a repeat. */
  readonly id: string;
  readonly person: string;
  readonly now: Date;
  /** The state of the target its person said yes to, or null when nobody was asked. */
  readonly target: string | null;
  /** What the task kept the last time it waited, or null. */
  readonly memo: unknown;
  /** The runs it started, oldest first. */
  readonly runs: readonly Child[];
}

export interface Start {
  /** Its name among its parent's runs. The same one twice starts once. */
  readonly step: string;
  readonly task: TaskName;
  readonly input: unknown;
  /** The setting that lets a change go ahead unasked, such as a routine's grant. Never from input. */
  readonly allowed?: string | undefined;
}

/** Done, or waiting. A load, a question and a week's sleep are all just waiting. */
export type Answer =
  | {
      readonly result: unknown;
      /** Short words for how it went, for the log and whoever asked. They hold nobody's data. */
      readonly outcome?: string;
    }
  | {
      /** Wakes at a time, when one of its own runs ends or asks, or at whichever comes first. */
      readonly wait: { readonly until?: Date; readonly runs?: true };
      readonly start?: readonly Start[];
      readonly memo?: unknown;
    };

/** One thing Dipper can do, over inputs the kernel has checked. */
export interface Task {
  readonly name: TaskName;
  readonly input: TSchema;
  readonly output: TSchema;
  /** Whether this input changes anything outside its own run. A change asks first. */
  readonly changes: (input: unknown) => boolean;
  /** Whether a change does no harm if it is done again with the same `call.id`. */
  readonly safeAgain: boolean;
  /** Why this person may not do it now. Asked at the start, at the yes, and before each try. */
  readonly barred: (input: unknown, person: string) => Promise<string | undefined>;
  /** What to show before a yes. It may be slow, so nothing is held while it looks. */
  readonly look: (input: unknown, person: string) => Promise<Shown>;
  /** What a change says about itself. Only a task that has this can have rules. */
  readonly act: ((input: unknown, person: string) => Promise<Act>) | undefined;
  readonly run: (input: unknown, call: Call) => Promise<Answer>;
}

export interface TaskParts<I extends TSchema> {
  readonly name: TaskName;
  readonly input: I;
  readonly output: TSchema;
  readonly changes: (input: Static<I>) => boolean;
  readonly safeAgain?: boolean;
  readonly barred: (input: Static<I>, person: string) => Promise<string | undefined>;
  readonly look: (input: Static<I>, person: string) => Promise<Shown>;
  readonly act?: (input: Static<I>, person: string) => Promise<Act>;
  readonly run: (input: Static<I>, call: Call) => Promise<Answer>;
}

/** A task whose parts read its input as its schema has it. */
export function defineTask<I extends TSchema>(parts: TaskParts<I>): Task {
  const read = (input: unknown): Static<I> => Value.Parse(parts.input, input);
  const { act } = parts;
  return {
    name: parts.name,
    input: parts.input,
    output: parts.output,
    changes: (input) => parts.changes(read(input)),
    safeAgain: parts.safeAgain ?? false,
    barred: async (input, person) => parts.barred(read(input), person),
    look: async (input, person) => parts.look(read(input), person),
    act: act && (async (input, person) => act(read(input), person)),
    run: async (input, call) => parts.run(read(input), call),
  };
}

export interface Person {
  readonly name: string;
  readonly admin: boolean;
  /** The groups they are in, for a rule that asks for one's yes. */
  readonly groups: readonly string[];
}

/** What the company's rules say about a change: go ahead, never, or whose yes it needs. */
export type Verdict =
  | { readonly then: "go" | "never"; readonly because: string }
  | {
      readonly then: "ask";
      /** The groups someone else must be in to agree, or null for its own person. */
      readonly by: readonly string[] | null;
      readonly because: string;
    };

/** One change, as rules see it. */
export interface Weighed {
  readonly facts: Act["facts"];
  readonly via: Via;
  /** A fact added up over every such change in this many days, this one included. */
  readonly total: (fact: string, days: number, per?: string) => number;
}

/** The rules for one task. `weigh` throws a Refused when a rule can't be checked. */
export interface Rules {
  /** The longest time its totals look back. */
  readonly days: number;
  readonly weigh: (change: Weighed) => Verdict;
}

export interface Kernel {
  readonly store: WorkStore;
  readonly tasks: ReadonlyMap<string, Task>;
  /** The person as they are now, or undefined once they have left. */
  readonly person: (id: string) => Promise<Person | undefined>;
  /** The rules for a task as they are now, or undefined when it has none. */
  readonly rules: (task: string) => Promise<Rules | undefined>;
  readonly now: () => Date;
  /** How long a process may be silent before its work is taken from it. */
  readonly leaseMs: number;
  /** Rung when there may be work due, so an answer needn't wait for the next look. */
  readonly bell: Bell;
}

/**
 * Something the caller got wrong, or that did no more than it says. Trying again would not help. Its
 * words are for whoever asked and for the log, so they hold nobody's data. Where they might, `logged`
 * is what those get instead.
 */
export class Refused extends Error {
  readonly logged: string;
  constructor(message: string, logged = message) {
    super(message);
    this.logged = logged;
  }
}

/** It did nothing, and may work soon, such as when a system says to slow down. */
export class Later extends Error {
  readonly ms: number;
  constructor(message: string, ms: number) {
    super(message);
    this.ms = ms;
  }
}
