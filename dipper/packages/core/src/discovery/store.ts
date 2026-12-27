// Private opt-in consent switches (memory and routine suggestions, completely independent)
// and 90-day-retained routine suggestions (#1155, #1154).
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { dayOf, firstNamedDay } from "../usage/rollup.ts";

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

export const StoredSuggestion = Type.Object(
  {
    subjectId: Type.String(),
    revision: Type.String(),
    dates: Type.Array(Type.String()),
    detectedAt: Type.String(),
    dismissedAt: Type.Union([Type.String(), Type.Null()]),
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
    suggestion: Omit<StoredSuggestion, "dismissedAt">,
  ) => Promise<void>;
  readonly dismiss: (
    workspace: string,
    person: string,
    subjectId: string,
    revision: string,
    at: string,
  ) => Promise<void>;
}

/** The discovery table, including the nightly 90-day rollup run by stores.rollUp. */
export interface DiscoveryTable extends DiscoveryStore {
  /** Deletes stored activity patterns older than 90 days along with the usage they came from. */
  readonly rollUp: (today: string) => Promise<void>;
}

const DEFAULT_CONSENT: ConsentState = {
  memoryEnabled: false,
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
      const prev = map.get(suggestion.subjectId);
      const dismissedAt = prev?.revision === suggestion.revision ? prev.dismissedAt : null;
      map.set(suggestion.subjectId, { ...suggestion, dismissedAt });
      return Promise.resolve();
    },
    dismiss: async (workspace, person, subjectId, revision, at) => {
      const map = tableOf(workspace, person);
      const prev = map.get(subjectId);
      map.set(subjectId, {
        subjectId,
        revision,
        dates: prev?.dates ?? [],
        detectedAt: prev?.detectedAt ?? at,
        dismissedAt: at,
      });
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
