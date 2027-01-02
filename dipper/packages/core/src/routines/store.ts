// Where routines live (concept/routines.md): in the stack's Postgres (sql.ts), or in memory where
// there is no database. Their runs are jobs (history.ts).
import type { SendMail } from "../email.ts";
import type { InboxStore } from "../inbox/store.ts";
import { isoInstant } from "../db/sql.ts";
import type { SavedStanding } from "./checks/schema.ts";
import type { Routine, RoutineRun, StoredRoutine } from "./schema.ts";

/** A routine's new state, and when it changed. */
type RoutineStateChange = Pick<StoredRoutine, "state" | "pausedReason" | "updatedAt">;

/** The owner's editable content and timing, independent of the run's conversation and state. */
export type RoutineSettings = Pick<
  StoredRoutine,
  | "name"
  | "check"
  | "schedule"
  | "runAt"
  | "prompt"
  | "skill"
  | "skillInputs"
  | "task"
  | "delivery"
  | "channel"
  | "updatedAt"
>;

/** What of a routine can name a metric. */
export type RoutineText = Pick<StoredRoutine, "prompt" | "skillInputs" | "task" | "check">;

/** Give an edit a new revision even if two changes happened within one clock tick. */
export function nextRoutineRevision(previous: string, at: Date): string {
  return new Date(Math.max(new Date(previous).getTime() + 1, at.getTime())).toISOString();
}

interface RoutineFilter {
  readonly owner?: string | undefined;
  readonly conversation?: string | undefined;
}

export interface RoutineRunFilter {
  readonly limit: number;
  readonly query?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  /** Leaves out the runs that were only a check. */
  readonly workOnly?: boolean | undefined;
}

/** How routines' emails go out, and what they may say. */
export interface RoutineEmail {
  readonly send: SendMail;
  /** Where people open Dipper's pages. Unset, the email has no link. */
  readonly pagesUrl?: string | undefined;
  /** Whether the owner sees personal data, so a report of theirs may hold some. */
  readonly seesPersonal: (owner: string) => Promise<boolean>;
}

/**
 * Routines, with what their runs say of them (withRuns). Owners are emails in lowercase, and times
 * are ISO 8601 instants.
 */
export interface RoutineStore {
  readonly inbox?: InboxStore;
  /** What sends routines' emails. Without it, what would go by email goes to Inbox. */
  readonly email?: RoutineEmail | undefined;
  /** Told when a delivery channel fails so the other channel can still succeed. */
  readonly report?: ((error: unknown) => void) | undefined;
  readonly create: (routine: StoredRoutine) => Promise<void>;
  readonly get: (id: string) => Promise<Routine | undefined>;
  /** Routines matching the optional owner and conversation filters, ordered by creation time. */
  readonly list: (filter?: RoutineFilter) => Promise<Routine[]>;
  /** Writes editable settings only if the caller's snapshot of the routine is still current. */
  readonly setSettings: (id: string, settings: RoutineSettings, prev: string) => Promise<boolean>;
  /**
   * Swaps a renamed metric's name into the text, only while it still matches `previous`. Leaves
   * `updatedAt` alone, since a run due before it would never start.
   */
  readonly setText: (id: string, text: RoutineText, previous: RoutineText) => Promise<boolean>;
  /**
   * Sets only the routine's state when `updatedAt` still matches `prev`, preserving concurrent
   * edits made by its owner. Resolves with whether it updated.
   */
  readonly setState: (id: string, change: RoutineStateChange, prev: string) => Promise<boolean>;
  /** Links a one-off routine's newly created conversation without bumping `updatedAt`. */
  readonly setConversation: (id: string, conversation: string) => Promise<void>;
  /** Where its check stands, or undefined before a run saved that. */
  readonly standing: (id: string) => Promise<SavedStanding | undefined>;
  /** Saves where its check stands, without bumping `updatedAt`. */
  readonly setStanding: (id: string, standing: SavedStanding) => Promise<void>;
  /** Removes the routine, if present. */
  readonly remove: (id: string) => Promise<void>;
  /** Runs for a routine, newest first, optionally filtered by keyword and inclusive date bounds. */
  readonly runs: (id: string, filter: RoutineRunFilter) => Promise<RoutineRun[]>;
  /** Whether a run waits in this conversation, so it will say how the turn there went. */
  readonly waiting: (conversation: string) => Promise<boolean>;
}

/** The routines alone, without their runs. */
export interface RoutineTable extends Omit<
  RoutineStore,
  "inbox" | "get" | "list" | "runs" | "waiting"
> {
  readonly get: (id: string) => Promise<StoredRoutine | undefined>;
  readonly list: (filter?: RoutineFilter) => Promise<StoredRoutine[]>;
}

/** Everything a rename can rewrite, to tell whether it changed meanwhile. */
const wordsOf = ({ prompt, skillInputs, task, check }: RoutineText): string =>
  JSON.stringify([prompt, skillInputs, task ?? null, check ?? null]);

function copyRoutine(routine: StoredRoutine): StoredRoutine {
  return {
    ...routine,
    runAt: routine.runAt === null ? null : isoInstant(routine.runAt),
    skillInputs: { ...routine.skillInputs },
    createdAt: isoInstant(routine.createdAt),
    updatedAt: isoInstant(routine.updatedAt),
  };
}

function matchesFilter(routine: StoredRoutine, filter: RoutineFilter | undefined): boolean {
  return (
    (filter?.owner === undefined || routine.owner === filter.owner) &&
    (filter?.conversation === undefined || routine.conversation === filter.conversation)
  );
}

/** Routines in memory. They last as long as the process. */
export function memoryRoutines(): RoutineTable {
  const routines = new Map<string, StoredRoutine>();
  const standings = new Map<string, SavedStanding>();
  const change = async (
    id: string,
    to: RoutineStateChange | RoutineSettings,
    prev: string,
  ): Promise<boolean> => {
    const existing = routines.get(id);
    const unchanged = existing?.updatedAt === isoInstant(prev);
    if (existing !== undefined && unchanged) {
      routines.set(id, copyRoutine({ ...existing, ...to }));
    }
    return Promise.resolve(unchanged);
  };
  return {
    create: async (routine) => {
      routines.set(routine.id, copyRoutine(routine));
      return Promise.resolve();
    },
    get: async (id) => {
      const found = routines.get(id);
      return Promise.resolve(found && copyRoutine(found));
    },
    list: async (filter) =>
      Promise.resolve(
        [...routines.values()]
          .filter((each) => matchesFilter(each, filter))
          .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map(copyRoutine),
      ),
    setSettings: change,
    setState: change,
    remove: async (id) => {
      routines.delete(id);
      standings.delete(id);
      return Promise.resolve();
    },
    standing: async (id) => Promise.resolve(standings.get(id)),
    setStanding: async (id, standing) => {
      if (routines.has(id)) {
        standings.set(id, structuredClone(standing));
      }
      return Promise.resolve();
    },
    ...memoryRoutineEdits(routines),
  };
}

type EditMethods = Pick<RoutineTable, "setText" | "setConversation">;

function memoryRoutineEdits(routines: Map<string, StoredRoutine>): EditMethods {
  return {
    setText: async (id, { prompt, skillInputs, task, check }, previous) => {
      const existing = routines.get(id);
      if (existing === undefined || wordsOf(existing) !== wordsOf(previous)) {
        return Promise.resolve(false);
      }
      routines.set(
        id,
        copyRoutine({
          ...{ ...existing, prompt, skillInputs },
          ...(task ? { task } : {}),
          ...(check ? { check } : {}),
        }),
      );
      return Promise.resolve(true);
    },
    setConversation: async (id, conversation) => {
      const existing = routines.get(id);
      if (existing !== undefined) {
        routines.set(id, { ...existing, conversation });
      }
      return Promise.resolve();
    },
  };
}
