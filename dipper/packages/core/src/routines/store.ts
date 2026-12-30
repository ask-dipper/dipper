// Where routines live (concept/routines.md): in the stack's Postgres (sql.ts), or in memory where
// there is no database. Their runs are the kernel's (history.ts).
import type { SendMail } from "../email.ts";
import type { InboxStore } from "../inbox/store.ts";
import { isoInstant, memoryItemStore } from "../schedule/store.ts";
import type { SavedStanding } from "./checks/schema.ts";
import type { Routine, RoutineGrant, RoutineRun, StoredRoutine } from "./schema.ts";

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

/** Who has the routine, and what goes with that. */
export type RoutineHolding = Pick<
  StoredRoutine,
  "owner" | "workspace" | "conversation" | "grants" | "updatedAt"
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

/**
 * Routines, with what their runs say of them (withRuns). Owners are emails in lowercase, and times
 * are ISO 8601 instants.
 */
export interface RoutineStore {
  readonly inbox?: InboxStore;
  /** Sends routine emails when a routine's channel includes email. */
  readonly mail?: SendMail | undefined;
  /** Told when a delivery channel fails so the other channel can still succeed. */
  readonly report?: ((error: unknown) => void) | undefined;
  /** Who looks after a routine the workspace owns, by email in lowercase. */
  readonly managers?: (owner: string) => Promise<string[]>;
  readonly create: (routine: StoredRoutine) => Promise<void>;
  readonly get: (id: string) => Promise<Routine | undefined>;
  /** Routines matching the optional owner and conversation filters, ordered by creation time. */
  readonly list: (filter?: RoutineFilter) => Promise<Routine[]>;
  /** Writes editable settings only if the caller's snapshot of the routine is still current. */
  readonly setSettings: (id: string, settings: RoutineSettings, prev: string) => Promise<boolean>;
  /** Gives the routine to someone else, only while the caller's snapshot of it is still current. */
  readonly setHolding: (id: string, holding: RoutineHolding, prev: string) => Promise<boolean>;
  /**
   * Swaps a renamed metric's name into the text, only while it still matches `previous`. Leaves
   * `updatedAt` alone, since a run due before it would never start.
   */
  readonly setText: (id: string, text: RoutineText, previous: RoutineText) => Promise<boolean>;
  /** Replaces the grant list only if the previous list still matches. */
  readonly setGrants: (
    id: string,
    grants: StoredRoutine["grants"],
    previous: readonly RoutineGrant[],
    at: string,
  ) => Promise<boolean>;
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
  /** Deletes old runs from the table that they were kept in before the kernel had them. */
  readonly forgetCopied: (before: string) => Promise<number>;
  /** Runs for a routine, newest first, optionally filtered by keyword and inclusive date bounds. */
  readonly runs: (id: string, filter: RoutineRunFilter) => Promise<RoutineRun[]>;
  /** Whether a run waits in this conversation, so it will say how the turn there went. */
  readonly waiting: (conversation: string) => Promise<boolean>;
}

/** The routines alone, without their runs. */
export interface RoutineTable extends Omit<
  RoutineStore,
  "inbox" | "managers" | "get" | "list" | "runs" | "waiting"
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
    grants: routine.grants.map((grant) => ({ ...grant })),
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
  const { listMatching, ...crud } = memoryItemStore<
    StoredRoutine,
    StoredRoutine,
    RoutineStateChange | RoutineSettings | RoutineHolding
  >(routines, {
    normalize: copyRoutine,
    hydrate: copyRoutine,
    onRemove: (id) => standings.delete(id),
  });
  return {
    ...crud,
    list: async (filter) => listMatching((each) => matchesFilter(each, filter)),
    setSettings: async (id, settings, prev) => crud.setState(id, settings, prev),
    setHolding: async (id, holding, prev) => crud.setState(id, holding, prev),
    forgetCopied: async () => Promise.resolve(0),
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

type EditMethods = Pick<RoutineTable, "setGrants" | "setText" | "setConversation">;

function memoryRoutineEdits(routines: Map<string, StoredRoutine>): EditMethods {
  return {
    setGrants: async (id, grants, previous, at) => {
      const existing = routines.get(id);
      if (existing === undefined || JSON.stringify(existing.grants) !== JSON.stringify(previous)) {
        return Promise.resolve(false);
      }
      routines.set(
        id,
        copyRoutine({
          ...existing,
          grants,
          updatedAt: nextRoutineRevision(existing.updatedAt, new Date(at)),
        }),
      );
      return Promise.resolve(true);
    },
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
