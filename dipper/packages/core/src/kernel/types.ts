// What the kernel is given: the tasks it can do, how to find a person, the clock, and its store.
// It never names a task, and imports nothing from the rest of core (kernel/imports.test.ts).
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Bell } from "./bell.ts";
import type { Room } from "./room.ts";
import type { RunState, Via } from "./schema.ts";
import type { WorkStore } from "./store.ts";

/** One name for anything Dipper can do: a command, a Python function, or a skill. */
export type TaskName = `${"command" | "function" | "skill"}:${string}`;

/** Who is calling, and how. */
export interface Caller {
  readonly person: string;
  readonly via: Via;
  /** Whose work this person also starts and answers for, such as a routine's they look after. Never from input. */
  readonly for?: string;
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
  /** Fires when this server stops, for work too long to wait for. */
  readonly stopping: AbortSignal;
  /** Goes on in another room, leaving its own. False, changing nothing, while that one is full. */
  readonly moveTo: (room: Room) => boolean;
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
      /** Wakes at a time, when one of its own runs ends, or at whichever comes first. */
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
  /** For work that takes long: the places it has, so it never takes a server's lanes. */
  readonly room?: Room | undefined;
  /** Why this person may not do it now. Asked at the start, at the yes, and before each try. */
  readonly barred: (input: unknown, person: string) => Promise<string | undefined>;
  /** What to show before a yes. It may be slow, so nothing is held while it looks. */
  readonly look: (input: unknown, person: string) => Promise<Shown>;
  readonly run: (input: unknown, call: Call) => Promise<Answer>;
}

export interface TaskParts<I extends TSchema> {
  readonly name: TaskName;
  readonly input: I;
  readonly output: TSchema;
  readonly changes: (input: Static<I>) => boolean;
  readonly safeAgain?: boolean;
  readonly room?: Room | undefined;
  readonly barred: (input: Static<I>, person: string) => Promise<string | undefined>;
  readonly look: (input: Static<I>, person: string) => Promise<Shown>;
  readonly run: (input: Static<I>, call: Call) => Promise<Answer>;
}

/** A task whose parts read its input as its schema has it. */
export function defineTask<I extends TSchema>(parts: TaskParts<I>): Task {
  const read = (input: unknown): Static<I> => Value.Parse(parts.input, input);
  return {
    name: parts.name,
    input: parts.input,
    output: parts.output,
    changes: (input) => parts.changes(read(input)),
    safeAgain: parts.safeAgain ?? false,
    room: parts.room,
    barred: async (input, person) => parts.barred(read(input), person),
    look: async (input, person) => parts.look(read(input), person),
    run: async (input, call) => parts.run(read(input), call),
  };
}

export interface Person {
  readonly name: string;
  readonly admin: boolean;
}

export interface Kernel {
  readonly store: WorkStore;
  readonly tasks: ReadonlyMap<string, Task>;
  /** The person as they are now, or undefined once they have left. */
  readonly person: (id: string) => Promise<Person | undefined>;
  readonly now: () => Date;
  /** How long a process may be silent before its work is taken from it. */
  readonly leaseMs: number;
  /** Rung when there may be work due, so an answer needn't wait for the next look. */
  readonly bell: Bell;
}

/**
 * Something the caller got wrong, or that did no more than it says. Trying again would not help. Its
 * words are for whoever asked, so they hold nobody's data.
 */
export class Refused extends Error {}

/** It did nothing, and may work soon, such as when a system says to slow down. */
export class Later extends Error {
  readonly ms: number;
  constructor(message: string, ms: number) {
    super(message);
    this.ms = ms;
  }
}
