// A run as it is after each thing that can happen to it, and the log's line for that. Nothing here
// reads or saves.
import {
  isAsking,
  isOver,
  type Happened,
  type Line,
  type Run,
  type RunState,
  type WorkState,
} from "./schema.ts";
import type { Caller, Start } from "./types.ts";

export interface NewRun {
  readonly id: string;
  readonly task: string;
  readonly input: unknown;
  readonly title?: string | undefined;
  readonly work?: WorkState | undefined;
  readonly person: string;
  readonly askedBy: string;
  readonly via: Run["via"];
  readonly origin?: string | undefined;
  readonly parent?: { readonly id: string; readonly step: string };
  /** The setting that let it go ahead without a question. */
  readonly allowed?: string | undefined;
}

export function newRun(want: NewRun, now: string): Run {
  const { id, task, input, title, work, person, askedBy, via, origin, parent, allowed } = want;
  return {
    ...{ id, task, input, person, askedBy, via },
    title: title ?? null,
    work: work ?? null,
    origin: origin ?? null,
    parent: parent?.id ?? null,
    step: parent?.step ?? null,
    state: "ready",
    due: now,
    question: null,
    yes: null,
    agreed: allowed ?? null,
    change: false,
    passed: allowed !== undefined,
    began: false,
    stuck: false,
    poked: false,
    memo: null,
    result: null,
    error: null,
    tries: 0,
    holder: null,
    lease: null,
    created: now,
    updated: now,
    ended: null,
  };
}

/** One of a run's own runs. Its id is made from its step, so the same step twice is one run. */
export const childOf = (run: Run, { step, task, input, allowed }: Start, now: string): Run =>
  newRun(
    {
      ...{ id: `${run.id}.${step}`, task, input, allowed },
      ...{ person: run.person, askedBy: run.person, via: run.via },
      origin: run.origin ?? undefined,
      parent: { id: run.id, step },
    },
    now,
  );

type Detail = Partial<
  Pick<Line, "shown" | "seen" | "target" | "because" | "outcome" | "error" | "body">
>;

/** What happened to a run. Without a caller, Dipper did it by itself. */
export function lineOf(
  run: Run,
  what: Happened,
  at: string,
  { by, ...detail }: Detail & { readonly by?: Caller } = {},
): Line {
  return {
    run: run.id,
    ...{ task: run.task, person: run.person, origin: run.origin, at, what },
    by: by?.person ?? null,
    via: by?.via ?? "clock",
    ...{
      shown: null,
      seen: null,
      target: null,
      because: null,
      outcome: null,
      error: null,
      body: null,
    },
    ...detail,
  };
}

const LET_GO = { holder: null, lease: null, began: false } as const;

/** Over, one way or another. */
export const over = (
  run: Run,
  state: RunState,
  now: string,
  { result = null, error = null }: Partial<Pick<Run, "result" | "error">> = {},
): Run => ({
  ...run,
  ...LET_GO,
  ...{ state, result, error, updated: now, ended: now, due: null, stuck: false },
});

/** Waiting, for a time, its own runs, or a person. */
export const waiting = (run: Run, next: Partial<Run>): Run => ({
  ...run,
  ...LET_GO,
  ...{ state: "waiting", due: null },
  ...next,
});

/** Due again, with a yes that still counts. */
export const again = (run: Run, due: string, error: string): Run => ({
  ...run,
  ...LET_GO,
  ...{ state: "ready", due, error, tries: run.tries + 1 },
});

/**
 * Looks at its target again before the next try, since that did nothing yet and the target may have
 * changed by then. A yes to the same target still counts. A run that has done part of its work, or
 * that a setting let go ahead, was not asked about this.
 */
export const unpassed = (run: Run): Run => ({
  ...run,
  passed: run.passed && (run.memo !== null || run.yes === null),
});

/** Started over from what its input says, so a change asks again. */
export const restarted = (run: Run, now: string): Run => ({
  ...run,
  ...LET_GO,
  ...{ state: "ready", due: now, error: null, updated: now, ended: null, tries: 0, stuck: false },
  ...{ yes: null, agreed: null, passed: false, question: null },
});

/** Carried on from where it was. What it had passed stays passed. */
export const revived = (run: Run, now: string): Run => ({
  ...run,
  ...LET_GO,
  ...{ state: "ready", due: now, error: null, updated: now, ended: null, tries: 0, stuck: false },
});

/** Looks again because one of its own runs ended. One that waits for a person goes on waiting. */
export function woken(run: Run, now: string): Run {
  const idle = run.state === "waiting" && !isAsking(run) && !run.stuck;
  return isOver(run) ? run : { ...run, poked: true, due: idle ? now : run.due };
}

/** Whether a change may have happened that nobody has heard back from. */
export const inDoubt = ({ state, began, change }: Run): boolean =>
  state === "running" && began && change;
