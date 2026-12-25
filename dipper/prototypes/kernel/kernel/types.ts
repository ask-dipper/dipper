// The kernel's words: people, tasks, runs and things. It knows nothing of what is built on them.
import type { TSchema } from "typebox";

export interface Person {
  readonly id: string;
  readonly name: string;
  /** What they may do, as names a task can need. "*" is everything. */
  readonly can: readonly string[];
}

/** Who is calling, and how. Only a person can say yes: an agent or the clock never can. */
export interface Caller {
  readonly person: string;
  readonly via: "person" | "agent" | "clock";
}

/** One thing Dipper can do. */
export interface Task {
  readonly name: string;
  readonly about: string;
  readonly input: TSchema;
  readonly output: TSchema;
  /** Whether it changes anything outside its own run. A change asks first. */
  readonly changes: boolean;
  /** What a person must be able to do. Checked each time it runs, not only when it was started. */
  readonly needs?: string;
  /** A change that is safe to do again with the same `call.id`, such as saving rows by key. */
  readonly safeAgain?: boolean;
  /** The question in plain words. Undefined means there is nothing to ask. Left out, it asks. */
  readonly ask?: (input: never) => string | undefined;
  /** What an "always" covers, such as one table. */
  readonly target?: (input: never) => string;
  readonly run: (input: never, call: Call) => Promise<Answer>;
}

/** What a task is given besides its input. */
export interface Call {
  /** The run's own id. The same on every attempt, so an outside system can spot a repeat. */
  readonly id: string;
  readonly person: string;
  readonly now: Date;
  /** What the task kept the last time it waited. */
  readonly memo: unknown;
  /** The runs it started, oldest first. */
  readonly runs: readonly Child[];
  /** Part of what one of those runs gave. */
  readonly result: (run: string, path: readonly string[]) => Promise<unknown>;
  readonly thing: (kind: string, name: string, version?: number) => Promise<Thing | undefined>;
}

/** Done, or waiting. A load, a question and a week's sleep are all just waiting. */
export type Answer =
  | { readonly result: unknown }
  | { readonly wait: Wait; readonly start?: readonly Start[]; readonly memo?: unknown };

export interface Wait {
  readonly until?: Date;
  /** Wakes when any run it started ends. */
  readonly runs?: true;
}

export interface Start {
  /** Its name among its parent's runs. Starting the same step twice starts it once. */
  readonly step: string;
  readonly task: string;
  /** Can point at a sibling's result with `{ $run, path }`, so rows are stored once. */
  readonly input: unknown;
}

export type State = "ready" | "running" | "waiting" | "done" | "failed" | "unknown" | "stopped";

export interface Child {
  readonly id: string;
  readonly step: string;
  readonly state: State;
  readonly error: string | null;
}

export interface Question {
  readonly words: string;
  /** What exactly was shown. A yes counts only for this. */
  readonly seen: string;
}

export interface Run extends Omit<Child, "step"> {
  readonly step: string | null;
  readonly task: string;
  readonly input: unknown;
  readonly person: string;
  readonly via: Caller["via"];
  /** The saved thing it came from, such as a routine. An "always" is kept for this. */
  readonly origin: string | null;
  readonly parent: string | null;
  readonly question: Question | null;
  readonly yes: string | null;
  readonly memo: unknown;
  readonly result: unknown;
  readonly tries: number;
  readonly due: Date | null;
  readonly created: Date;
  readonly ended: Date | null;
}

/** Something saved: a workflow, a routine, later an app. Each version is kept. */
export interface Thing {
  readonly kind: string;
  readonly name: string;
  readonly version: number;
  readonly body: unknown;
  readonly by: string;
  /** The published version it was started from. */
  readonly basis: number | null;
  readonly published: boolean;
}

/** Something the caller got wrong. Trying again would not help. */
export class Refused extends Error {}

/** It may work soon, such as when a system says to slow down. The kernel tries again. */
export class Later extends Error {
  readonly ms: number;
  constructor(message: string, ms: number) {
    super(message);
    this.ms = ms;
  }
}
