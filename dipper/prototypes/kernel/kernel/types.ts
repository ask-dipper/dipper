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
  /** What a rule can look at, such as a cost. Numbers can be added up over time. */
  readonly facts?: (input: never) => Facts;
  /** What this may be done to only once, ever, such as one order. A second run is refused. */
  readonly once?: (input: never) => string;
  /** What it works on. Two changes that touch the same thing never run at the same time. */
  readonly touches?: (input: never) => readonly string[];
  /** How long its question stays open, in milliseconds, when a late yes would be no use. */
  readonly askFor?: number;
  readonly run: (input: never, call: Call) => Promise<Answer>;
}

export type Facts = Readonly<Record<string, number | string>>;

/** A change about to happen, as the rules see it. */
export interface Act {
  readonly task: string;
  readonly facts: Facts;
  readonly caller: Caller;
  /** A fact added up over every such change in the last days, this one included, whoever made them.
      With `per`, only over those where that fact is the same as here. */
  readonly total: (fact: string, days: number, per?: string) => Promise<number>;
}

/** Let it, ask first, or never. `by` is what whoever says yes must be able to do. Null asks the person it is for. */
export type Verdict =
  | { readonly then: "go" | "never"; readonly because: string }
  | { readonly then: "ask"; readonly by: readonly string[] | null; readonly because: string };

/** The company's rules. Undefined means no rule speaks of it, so it asks as the task says. */
export type Rules = (act: Act, thing: Call["thing"]) => Promise<Verdict | undefined>;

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
  /** The newest version of each, published or not. */
  readonly things: (kind: string) => Promise<readonly Thing[]>;
  /** What came of every run of a task in the last days, newest first, whoever it was for. */
  readonly past: (task: string, days: number) => Promise<readonly Past[]>;
  /** Saves a version after the one it was made from, and refuses if someone saved another since. */
  readonly save: (want: Pick<Thing, "kind" | "name" | "body">, after?: number) => Promise<number>;
  readonly publish: (kind: string, name: string, version: number) => Promise<void>;
}

/** Done, or waiting. A load, a question and a week's sleep are all just waiting. */
export type Answer =
  /** What it starts as it ends runs on its own, and may outlive whatever started this. */
  | { readonly result: unknown; readonly start?: readonly Start[] }
  /** `drop` withdraws runs it started, by id, unless one has already begun to change something. */
  | { readonly wait: Wait; readonly start?: readonly Start[]; readonly drop?: readonly string[]; readonly memo?: unknown };

export interface Wait {
  readonly until?: Date;
  /** Wakes when any run it started ends, or has to ask a person. */
  readonly runs?: true;
}

export interface Start {
  /** Its name among its parent's runs, or its id when it runs on its own. The same one twice starts once. */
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
  /** Whether it, or anything it started, is waiting for a person's answer. */
  readonly asking: boolean;
}

export interface Question {
  readonly words: string;
  /** What exactly was shown. A yes counts only for this. */
  readonly seen: string;
  /** What whoever answers must be able to do. Null is the person it is for. */
  readonly by: readonly string[] | null;
  readonly because: string | null;
}

export interface Run extends Omit<Child, "step" | "asking"> {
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
  /** Who said yes, and the rule that let it or asked. Kept for good, with the facts it was decided on. */
  readonly agreed: string | null;
  /** Who said no. */
  readonly no: string | null;
  readonly because: string | null;
  readonly facts: Facts | null;
  readonly acted: Date | null;
  readonly memo: unknown;
  readonly result: unknown;
  readonly tries: number;
  readonly due: Date | null;
  readonly created: Date;
  readonly ended: Date | null;
}

export type Past = Pick<Run, "id" | "state" | "facts" | "agreed" | "no" | "created" | "acted" | "ended">;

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
