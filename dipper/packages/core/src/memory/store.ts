// Private, correctable, forgettable personal preferences (#1154).
// Isolated by (workspace, person), with Undo revision history and visible removable do-not-learn
// category blocks that never store forgotten values.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

export const Preference = Type.Object(
  {
    category: Type.String(),
    value: Type.String(),
    revision: Type.Integer(),
    updatedAt: Type.String(),
  },
  strict,
);
export type Preference = Static<typeof Preference>;

export const PreferenceReceipt = Type.Object(
  {
    action: Type.Enum(["added", "updated"]),
    category: Type.String(),
    value: Type.String(),
    previousValue: Type.Union([Type.String(), Type.Null()]),
    revision: Type.Integer(),
    at: Type.String(),
  },
  strict,
);
export type PreferenceReceipt = Static<typeof PreferenceReceipt>;

export const DoNotLearnEntry = Type.Object(
  {
    category: Type.String(),
    blockedAt: Type.String(),
  },
  strict,
);
export type DoNotLearnEntry = Static<typeof DoNotLearnEntry>;

export const MemorySnapshot = Type.Object(
  {
    preferences: Type.Array(Preference),
    blockedCategories: Type.Array(DoNotLearnEntry),
  },
  strict,
);
export type MemorySnapshot = Static<typeof MemorySnapshot>;

export type SaveOutcome =
  | { readonly saved: true; readonly receipt: PreferenceReceipt }
  | { readonly saved: false; readonly reason: "blocked" };

export interface UndoOutcome {
  readonly undone: boolean;
  readonly action?: "removed" | "restored";
  readonly value?: string | null;
}

export interface ForgetOutcome {
  readonly forgotten: boolean;
  readonly erasedValues: readonly string[];
}

export interface MemoryStore {
  readonly list: (workspace: string, person: string) => Promise<MemorySnapshot>;
  readonly get: (
    workspace: string,
    person: string,
    category: string,
  ) => Promise<Preference | undefined>;
  readonly receipt: (
    workspace: string,
    person: string,
    category: string,
    revision: number,
  ) => Promise<PreferenceReceipt | undefined>;
  readonly save: (
    workspace: string,
    person: string,
    category: string,
    value: string,
    at: string,
    options?: { readonly explicit?: boolean },
  ) => Promise<SaveOutcome>;
  readonly undo: (
    workspace: string,
    person: string,
    category: string,
    at: string,
  ) => Promise<UndoOutcome>;
  readonly forget: (
    workspace: string,
    person: string,
    category: string,
    at: string,
  ) => Promise<ForgetOutcome>;
  readonly unblock: (workspace: string, person: string, category: string) => Promise<boolean>;
}

interface PersonMemory {
  readonly current: Map<string, Preference>;
  readonly receipts: Map<string, PreferenceReceipt[]>;
  readonly blocks: Map<string, DoNotLearnEntry>;
}

function emptyPerson(): PersonMemory {
  return { current: new Map(), receipts: new Map(), blocks: new Map() };
}

function saveInMemory(
  bucket: PersonMemory,
  category: string,
  value: string,
  at: string,
  explicit: boolean,
): SaveOutcome {
  if (bucket.blocks.has(category)) {
    if (!explicit) {
      return { saved: false, reason: "blocked" };
    }
    bucket.blocks.delete(category);
  }
  const prev = bucket.current.get(category);
  const revision = (prev?.revision ?? 0) + 1;
  const receipt: PreferenceReceipt = {
    action: prev === undefined ? "added" : "updated",
    category,
    value,
    previousValue: prev?.value ?? null,
    revision,
    at,
  };
  bucket.current.set(category, { category, value, revision, updatedAt: at });
  const history = bucket.receipts.get(category) ?? [];
  history.push(receipt);
  bucket.receipts.set(category, history);
  return { saved: true, receipt };
}

function undoInMemory(bucket: PersonMemory, category: string, at: string): UndoOutcome {
  const history = bucket.receipts.get(category);
  const latest = history?.pop();
  if (latest === undefined) {
    return { undone: false };
  }
  if (latest.previousValue === null) {
    bucket.current.delete(category);
    return { undone: true, action: "removed", value: null };
  }
  const prevRevision = history?.at(-1)?.revision ?? Math.max(1, latest.revision - 1);
  bucket.current.set(category, {
    category,
    value: latest.previousValue,
    revision: prevRevision,
    updatedAt: at,
  });
  return { undone: true, action: "restored", value: latest.previousValue };
}

function forgetInMemory(bucket: PersonMemory, category: string, at: string): ForgetOutcome {
  const erased = new Set<string>();
  const current = bucket.current.get(category);
  if (current !== undefined) {
    erased.add(current.value);
  }
  for (const r of bucket.receipts.get(category) ?? []) {
    erased.add(r.value);
    if (r.previousValue !== null) {
      erased.add(r.previousValue);
    }
  }
  bucket.current.delete(category);
  bucket.receipts.delete(category);
  bucket.blocks.set(category, { category, blockedAt: at });
  return { forgotten: true, erasedValues: [...erased] };
}

export function memoryPreferences(): MemoryStore {
  const people = new Map<string, PersonMemory>();
  const bucketOf = (workspace: string, person: string): PersonMemory => {
    const k = `${workspace}:${person}`;
    const existing = people.get(k) ?? emptyPerson();
    people.set(k, existing);
    return existing;
  };
  return {
    list: async (workspace, person) => {
      const b = bucketOf(workspace, person);
      return Promise.resolve({
        preferences: [...b.current.values()].toSorted((a, c) =>
          a.category.localeCompare(c.category),
        ),
        blockedCategories: [...b.blocks.values()].toSorted((a, c) =>
          a.category.localeCompare(c.category),
        ),
      });
    },
    get: async (workspace, person, category) =>
      Promise.resolve(bucketOf(workspace, person).current.get(category)),
    receipt: async (workspace, person, category, revision) =>
      Promise.resolve(
        bucketOf(workspace, person)
          .receipts.get(category)
          ?.find((r) => r.revision === revision),
      ),
    save: async (workspace, person, category, value, at, options) =>
      Promise.resolve(
        saveInMemory(bucketOf(workspace, person), category, value, at, options?.explicit === true),
      ),
    undo: async (workspace, person, category, at) =>
      Promise.resolve(undoInMemory(bucketOf(workspace, person), category, at)),
    forget: async (workspace, person, category, at) =>
      Promise.resolve(forgetInMemory(bucketOf(workspace, person), category, at)),
    unblock: async (workspace, person, category) =>
      Promise.resolve(bucketOf(workspace, person).blocks.delete(category)),
  };
}
