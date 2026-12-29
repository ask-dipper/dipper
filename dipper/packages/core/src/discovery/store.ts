// Private switches (memory, on by default, and pattern suggestions, opt-in, completely independent)
// and 90-day-retained pattern suggestions (#1155, #1154).
import Type, { type Static } from "typebox";
import { SubjectId } from "../repo/subject.ts";
import { strict } from "../strict.ts";
import { dayOf, firstNamedDay } from "../usage/rollup.ts";
import { SuggestionKind } from "./settings.ts";

export const ConsentState = Type.Object(
  {
    memoryEnabled: Type.Boolean(),
    memoryDecidedAt: Type.Union([Type.String(), Type.Null()]),
    routineSuggestionsEnabled: Type.Boolean(),
    routineSuggestionsDecidedAt: Type.Union([Type.String(), Type.Null()]),
  },
  strict,
);
export type ConsentState = Static<typeof ConsentState>;

const SuggestionSource = Type.Enum(["analysis", "workflow", "ai_cluster"]);

const SuggestionView = Type.Object(
  {
    patternKey: Type.String(),
    kind: SuggestionKind,
    source: SuggestionSource,
    title: Type.String(),
    count: Type.Integer(),
    dates: Type.Array(Type.String()),
    commands: Type.Array(Type.String()),
    summary: Type.Optional(Type.String()),
    schedule: Type.Optional(Type.String()),
    subjectId: Type.Optional(SubjectId),
    analysis: Type.Optional(Type.String()),
    revision: Type.Optional(Type.String()),
    taken: Type.Optional(Type.Literal(true)),
  },
  strict,
);
export type Suggestion = Static<typeof SuggestionView>;

/** What discovery.suggestions found for the person, theirs alone. */
export const Suggestions = Type.Object({ suggestions: Type.Array(SuggestionView) }, strict);

export const StoredSuggestion = Type.Object(
  {
    patternKey: Type.String(),
    kind: SuggestionKind,
    dates: Type.Array(Type.String()),
    detectedAt: Type.String(),
    dismissedAt: Type.Union([Type.String(), Type.Null()]),
    takenAt: Type.Union([Type.String(), Type.Null()]),
  },
  strict,
);
export type StoredSuggestion = Static<typeof StoredSuggestion>;

export interface DiscoveryStore {
  readonly consent: (workspace: string, person: string) => Promise<ConsentState>;
  readonly setConsent: (
    workspace: string,
    person: string,
    patch: { readonly memory?: boolean; readonly routineSuggestions?: boolean },
    at: string,
  ) => Promise<ConsentState>;
  readonly suggestions: (workspace: string, person: string) => Promise<StoredSuggestion[]>;
  readonly saveSuggestion: (
    workspace: string,
    person: string,
    suggestion: Omit<StoredSuggestion, "dismissedAt" | "takenAt">,
  ) => Promise<void>;
  readonly dismiss: (
    workspace: string,
    person: string,
    patternKey: string,
    at: string,
    taken?: boolean,
  ) => Promise<void>;
}

/** The discovery table, including the nightly 90-day rollup run by stores.rollUp. */
export interface DiscoveryTable extends DiscoveryStore {
  /** Deletes stored activity patterns older than 90 days along with the usage they came from. */
  readonly rollUp: (today: string) => Promise<void>;
}

/** Memory is on until someone turns it off. Suggestions watch what a person does, so they wait for a yes. */
export const DEFAULT_CONSENT: ConsentState = {
  memoryEnabled: true,
  memoryDecidedAt: null,
  routineSuggestionsEnabled: false,
  routineSuggestionsDecidedAt: null,
};

export function applyConsentPatch(
  before: ConsentState,
  patch: { readonly memory?: boolean; readonly routineSuggestions?: boolean },
  at: string,
): ConsentState {
  return {
    memoryEnabled: patch.memory ?? before.memoryEnabled,
    memoryDecidedAt: patch.memory === undefined ? before.memoryDecidedAt : at,
    routineSuggestionsEnabled: patch.routineSuggestions ?? before.routineSuggestionsEnabled,
    routineSuggestionsDecidedAt:
      patch.routineSuggestions === undefined ? before.routineSuggestionsDecidedAt : at,
  };
}

export function memoryDiscovery(): DiscoveryTable {
  const consents = new Map<string, ConsentState>();
  const rows = new Map<string, Map<string, StoredSuggestion>>();
  const key = (workspace: string, person: string) => `${workspace}:${person}`;
  const tableOf = (workspace: string, person: string): Map<string, StoredSuggestion> => {
    const k = key(workspace, person);
    const map = rows.get(k) ?? new Map<string, StoredSuggestion>();
    rows.set(k, map);
    return map;
  };
  return {
    consent: async (workspace, person) =>
      Promise.resolve(consents.get(key(workspace, person)) ?? { ...DEFAULT_CONSENT }),
    setConsent: async (workspace, person, patch, at) => {
      const k = key(workspace, person);
      const next = applyConsentPatch(consents.get(k) ?? { ...DEFAULT_CONSENT }, patch, at);
      consents.set(k, next);
      return Promise.resolve(next);
    },
    suggestions: async (workspace, person) =>
      Promise.resolve([...tableOf(workspace, person).values()]),
    saveSuggestion: async (workspace, person, suggestion) => {
      const map = tableOf(workspace, person);
      const prev = map.get(suggestion.patternKey);
      map.set(suggestion.patternKey, {
        ...suggestion,
        dismissedAt: prev?.dismissedAt ?? null,
        takenAt: prev?.takenAt ?? null,
      });
      return Promise.resolve();
    },
    dismiss: async (workspace, person, patternKey, at, taken = false) => {
      const map = tableOf(workspace, person);
      const base: StoredSuggestion = map.get(patternKey) ?? {
        patternKey,
        kind: "routine",
        dates: [],
        detectedAt: at,
        dismissedAt: null,
        takenAt: null,
      };
      map.set(
        patternKey,
        taken ? { ...base, dismissedAt: null, takenAt: at } : { ...base, dismissedAt: at },
      );
      return Promise.resolve();
    },
    rollUp: async (today) => {
      const first = firstNamedDay(today);
      for (const map of rows.values()) {
        for (const [id, item] of map.entries()) {
          if (dayOf(item.detectedAt) < first) {
            map.delete(id);
          }
        }
      }
      return Promise.resolve();
    },
  };
}
