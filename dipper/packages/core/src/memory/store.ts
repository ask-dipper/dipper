// Private, correctable, forgettable personal preferences (#1154).
// Isolated by (workspace, person), with Undo revision history and visible removable do-not-learn
// category blocks that never store forgotten values.
import Type, { type Static } from "typebox";
import { DocumentFields, Title } from "../schema/document.ts";
import { strict } from "../strict.ts";
import { byPerson } from "./by-person.ts";
import { preferenceDocument, savedPreference, type PreferenceLabels } from "./document.ts";

export const Preference = Type.Object(
  {
    category: Type.String(),
    ...DocumentFields,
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
    title: Title,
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
  /** Only for removing finished work copies. Never returned by memory.undo. */
  readonly erasedValue?: string;
  readonly action?: "removed" | "restored";
  readonly value?: string | null;
}

export interface ForgetOutcome {
  readonly forgotten: boolean;
  readonly erasedValues: readonly string[];
}

/** Labels left out go back to the usual title and no topics, since the old ones described the old value. */
export interface SaveOptions extends PreferenceLabels {
  readonly explicit?: boolean;
}

export interface MemoryStore {
  readonly list: (workspace: string, person: string) => Promise<MemorySnapshot>;
  readonly get: (
    workspace: string,
    person: string,
    category: string,
  ) => Promise<Preference | undefined>;
  /** The latest change to a preference, which is the one `undo` takes back. */
  readonly receipt: (
    workspace: string,
    person: string,
    category: string,
  ) => Promise<PreferenceReceipt | undefined>;
  readonly save: (
    workspace: string,
    person: string,
    category: string,
    value: string,
    at: string,
    options?: SaveOptions,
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
  /** Each change, with the preference as it left it. */
  readonly receipts: Map<string, { receipt: PreferenceReceipt; saved: Preference }[]>;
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
  { explicit, ...labels }: SaveOptions,
): SaveOutcome {
  if (bucket.blocks.has(category)) {
    if (explicit !== true) {
      return { saved: false, reason: "blocked" };
    }
    bucket.blocks.delete(category);
  }
  const prev = bucket.current.get(category);
  const revision = (prev?.revision ?? 0) + 1;
  const words = savedPreference(preferenceDocument(category, value, labels), category, "");
  const receipt: PreferenceReceipt = {
    action: prev === undefined ? "added" : "updated",
    category,
    title: words.title,
    value,
    previousValue: prev?.value ?? null,
    revision,
    at,
  };
  const saved = { category, ...words, revision, updatedAt: at };
  bucket.current.set(category, saved);
  const history = bucket.receipts.get(category) ?? [];
  history.push({ receipt, saved });
  bucket.receipts.set(category, history);
  return { saved: true, receipt };
}

function undoInMemory(bucket: PersonMemory, category: string, at: string): UndoOutcome {
  const history = bucket.receipts.get(category);
  const latest = history?.pop()?.receipt;
  if (latest === undefined) {
    return { undone: false };
  }
  if (latest.previousValue === null) {
    bucket.current.delete(category);
    return { undone: true, action: "removed", value: null, erasedValue: latest.value };
  }
  const before = history?.at(-1)?.saved;
  if (before === undefined) {
    throw new Error("The preference's change before this one is missing.");
  }
  bucket.current.set(category, { ...before, updatedAt: at });
  return {
    undone: true,
    action: "restored",
    value: latest.previousValue,
    erasedValue: latest.value,
  };
}

function forgetInMemory(bucket: PersonMemory, category: string, at: string): ForgetOutcome {
  const erased = new Set<string>();
  const current = bucket.current.get(category);
  if (current !== undefined) {
    erased.add(current.value);
  }
  for (const { receipt: r } of bucket.receipts.get(category) ?? []) {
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
  const { of: bucketOf } = byPerson(emptyPerson);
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
    receipt: async (workspace, person, category) =>
      Promise.resolve(bucketOf(workspace, person).receipts.get(category)?.at(-1)?.receipt),
    save: async (workspace, person, category, value, at, options) =>
      Promise.resolve(
        saveInMemory(bucketOf(workspace, person), category, value, at, options ?? {}),
      ),
    undo: async (workspace, person, category, at) =>
      Promise.resolve(undoInMemory(bucketOf(workspace, person), category, at)),
    forget: async (workspace, person, category, at) =>
      Promise.resolve(forgetInMemory(bucketOf(workspace, person), category, at)),
    unblock: async (workspace, person, category) =>
      Promise.resolve(bucketOf(workspace, person).blocks.delete(category)),
  };
}
