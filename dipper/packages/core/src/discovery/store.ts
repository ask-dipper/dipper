// Private switches (memory, on by default, and pattern suggestions, opt-in, completely independent)
// and 90-day-retained pattern suggestions (#1155, #1154).
import Type, { type Static } from "typebox";
import { byPerson } from "../memory/by-person.ts";
import { SubjectId, SubjectRef } from "../repo/subject.ts";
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

/** What Dipper would offer, as it is kept. Subjects go by ID, so a name is only ever read live. */
const PatternProposal = Type.Object(
  {
    source: SuggestionSource,
    count: Type.Integer(),
    commands: Type.Array(Type.String()),
    subjects: Type.Array(SubjectRef),
    schedule: Type.Optional(Type.String()),
    revision: Type.Optional(Type.String()),
    /** Words the AI wrote for a group. Shown only while every subject in it can be read. */
    title: Type.Optional(Type.String()),
    summary: Type.Optional(Type.String()),
  },
  strict,
);
export type PatternProposal = Static<typeof PatternProposal>;

/** A lasting choice Dipper worked out and never saves by itself. */
const PreferenceProposal = Type.Object(
  {
    source: Type.Literal("choice"),
    count: Type.Integer(),
    category: Type.String(),
    value: Type.String(),
    /** The private chats the evidence is in, never their words. */
    conversations: Type.Array(Type.String()),
  },
  strict,
);

const SuggestedKind = Type.Union([SuggestionKind, Type.Literal("preference")]);

export const StoredSuggestion = Type.Object(
  {
    patternKey: Type.String(),
    kind: SuggestedKind,
    dates: Type.Array(Type.String()),
    detectedAt: Type.String(),
    dismissedAt: Type.Union([Type.String(), Type.Null()]),
    takenAt: Type.Union([Type.String(), Type.Null()]),
    /** Counts the changes to what is proposed. More of the same evidence doesn't change it. */
    version: Type.Integer({ minimum: 1 }),
    /** Null once decided and erased, and for one declined before it was ever delivered. */
    proposal: Type.Union([PatternProposal, PreferenceProposal, Type.Null()]),
  },
  strict,
);
export type StoredSuggestion = Static<typeof StoredSuggestion>;

/** A pattern or choice worth suggesting, before it is kept. */
export interface Offer extends Pick<
  StoredSuggestion,
  "patternKey" | "kind" | "dates" | "detectedAt"
> {
  readonly proposal: NonNullable<StoredSuggestion["proposal"]>;
}

export type PatternOffer = Offer & {
  readonly kind: SuggestionKind;
  readonly proposal: PatternProposal;
};

export const isPattern = (offer: Offer): offer is PatternOffer =>
  offer.kind !== "preference" && offer.proposal.source !== "choice";

/** Which of the two yeses an offer needs: watching what is run, or reading what is written. */
export type ConsentTo = "patterns" | "messages";
export const consentFor = (kind: StoredSuggestion["kind"]): ConsentTo =>
  kind === "preference" ? "messages" : "patterns";

export interface Decision {
  readonly at: string;
  readonly taken: boolean;
  /** The version the person saw. Unset, the decision covers the one kept now. */
  readonly version?: number | undefined;
}

/** Someone who said yes to suggestions, and when Dipper last looked for them. */
export const Consenting = Type.Object({
  person: Type.String(),
  decidedAt: Type.String(),
  lookedAt: Type.Union([Type.String(), Type.Null()]),
});
export type Consenting = Static<typeof Consenting>;

export interface DiscoveryStore {
  readonly consent: (workspace: string, person: string) => Promise<ConsentState>;
  /**
   * A no to suggestions covers every kind: it takes back the yes to compare messages, and erases
   * the suggestions waiting and the evidence of those decided.
   */
  readonly setConsent: (
    workspace: string,
    person: string,
    patch: { readonly memory?: boolean; readonly routineSuggestions?: boolean },
    at: string,
  ) => Promise<ConsentState>;
  /**
   * When the person agreed that Dipper may compare what they write for lasting choices, or null.
   * No command turns this on: reading messages for it has no approved provider or retention yet.
   */
  readonly messageConsent: (workspace: string, person: string) => Promise<string | null>;
  readonly setMessageConsent: (
    workspace: string,
    person: string,
    at: string | null,
  ) => Promise<void>;
  readonly suggestions: (workspace: string, person: string) => Promise<StoredSuggestion[]>;
  /**
   * Keeps an offer under the yes it was found under, and answers with it as kept. Undefined when
   * that yes was taken back meanwhile. One already decided stays decided.
   */
  readonly offer: (
    workspace: string,
    person: string,
    offer: Offer,
    consentedAt: string,
  ) => Promise<StoredSuggestion | undefined>;
  /** Decides once. False when it was already decided, or changed since the version given. */
  readonly decide: (
    workspace: string,
    person: string,
    patternKey: string,
    decision: Decision,
  ) => Promise<boolean>;
  /** Puts back a taken suggestion whose change was refused, so it can be answered again. */
  readonly reopen: (workspace: string, person: string, patternKey: string) => Promise<void>;
  /** Erases what these propose. One already decided keeps only that it was, so it stays decided. */
  readonly withdraw: (
    workspace: string,
    person: string,
    patternKeys: readonly string[],
  ) => Promise<void>;
  readonly consenting: (workspace: string) => Promise<Consenting[]>;
  readonly looked: (workspace: string, person: string, at: string) => Promise<void>;
}

/** The discovery table, including the nightly 90-day rollup run by stores.rollUp. */
export interface DiscoveryTable extends DiscoveryStore {
  /** Deletes activity patterns, and evidence days, older than 90 days, along with their usage. */
  readonly rollUp: (today: string) => Promise<void>;
}

/** What of a proposal the person agrees to. The rest is evidence for it. */
function terms({ kind, proposal }: Pick<StoredSuggestion, "kind" | "proposal">): string {
  if (proposal === null) {
    return kind;
  }
  return JSON.stringify(
    proposal.source === "choice"
      ? [kind, proposal.category, proposal.value]
      : [kind, proposal.schedule ?? "", proposal.commands],
  );
}

export const isOpen = ({ dismissedAt, takenAt }: StoredSuggestion): boolean =>
  dismissedAt === null && takenAt === null;

/** The row an offer leaves, over the one kept before. */
export function withOffer(prev: StoredSuggestion | undefined, offer: Offer): StoredSuggestion {
  if (prev === undefined) {
    return { ...offer, version: 1, dismissedAt: null, takenAt: null };
  }
  if (!isOpen(prev)) {
    // The answer lasts as long as the work goes on, and is forgotten 90 days after it stops.
    return { ...prev, detectedAt: offer.detectedAt };
  }
  const version = terms(prev) === terms(offer) ? prev.version : prev.version + 1;
  return { ...prev, ...offer, version };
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

interface Person {
  consent: ConsentState;
  messages: string | null;
  lookedAt: string | null;
  readonly rows: Map<string, StoredSuggestion>;
}

const nobody = (): Person => ({
  consent: { ...DEFAULT_CONSENT },
  messages: null,
  lookedAt: null,
  rows: new Map(),
});

function eraseRow(rows: Person["rows"], row: StoredSuggestion): void {
  if (isOpen(row)) {
    rows.delete(row.patternKey);
  } else {
    rows.set(row.patternKey, { ...row, dates: [], proposal: null });
  }
}

function eraseEvidence({ rows }: Person, to: ConsentTo): void {
  for (const row of rows.values()) {
    if (consentFor(row.kind) === to) {
      eraseRow(rows, row);
    }
  }
}

const agreedAt = ({ consent, messages }: Person, to: ConsentTo): string | null => {
  if (to === "messages") {
    return messages;
  }
  return consent.routineSuggestionsEnabled ? consent.routineSuggestionsDecidedAt : null;
};

function decideIn({ rows }: Person, patternKey: string, { at, taken, version }: Decision): boolean {
  const old = rows.get(patternKey);
  if (
    old === undefined ? version !== undefined : version !== undefined && version !== old.version
  ) {
    return false;
  }
  if (old !== undefined && (old.dismissedAt !== null || (taken && old.takenAt !== null))) {
    return false;
  }
  const row: StoredSuggestion = old ?? {
    ...{ patternKey, kind: "routine", dates: [], detectedAt: at },
    ...{ dismissedAt: null, takenAt: null, version: 1, proposal: null },
  };
  rows.set(patternKey, taken ? { ...row, takenAt: at } : { ...row, dismissedAt: at });
  return true;
}

function rollUpRows({ rows }: Person, first: string): void {
  for (const [id, row] of rows) {
    if (dayOf(row.detectedAt) < first) {
      rows.delete(id);
    } else {
      rows.set(id, { ...row, dates: row.dates.filter((day) => day >= first) });
    }
  }
}

type Answers = Pick<DiscoveryTable, "suggestions" | "offer" | "decide" | "reopen" | "withdraw">;

function memoryAnswers(of: (workspace: string, person: string) => Person): Answers {
  return {
    suggestions: async (workspace, person) =>
      Promise.resolve(structuredClone([...of(workspace, person).rows.values()])),
    offer: async (workspace, person, offer, consentedAt) => {
      const who = of(workspace, person);
      if (agreedAt(who, consentFor(offer.kind)) !== consentedAt) {
        return Promise.resolve(undefined);
      }
      const row = structuredClone(withOffer(who.rows.get(offer.patternKey), offer));
      who.rows.set(offer.patternKey, row);
      return Promise.resolve(structuredClone(row));
    },
    decide: async (workspace, person, patternKey, decision) =>
      Promise.resolve(decideIn(of(workspace, person), patternKey, decision)),
    reopen: async (workspace, person, patternKey) => {
      const { rows } = of(workspace, person);
      const row = rows.get(patternKey);
      if (row !== undefined) {
        rows.set(patternKey, { ...row, takenAt: null });
      }
      return Promise.resolve();
    },
    withdraw: async (workspace, person, patternKeys) => {
      const { rows } = of(workspace, person);
      for (const key of patternKeys) {
        const row = rows.get(key);
        if (row !== undefined) {
          eraseRow(rows, row);
        }
      }
      return Promise.resolve();
    },
  };
}

export function memoryDiscovery(): DiscoveryTable {
  const { of, all } = byPerson(nobody);
  return {
    consent: async (workspace, person) => Promise.resolve(of(workspace, person).consent),
    setConsent: async (workspace, person, patch, at) => {
      const who = of(workspace, person);
      who.consent = applyConsentPatch(who.consent, patch, at);
      if (patch.routineSuggestions === false) {
        eraseEvidence(who, "patterns");
        eraseEvidence(who, "messages");
        who.messages = null;
      }
      return Promise.resolve(who.consent);
    },
    messageConsent: async (workspace, person) => Promise.resolve(of(workspace, person).messages),
    setMessageConsent: async (workspace, person, at) => {
      const who = of(workspace, person);
      who.messages = at;
      if (at === null) {
        eraseEvidence(who, "messages");
      }
      return Promise.resolve();
    },
    ...memoryAnswers(of),
    consenting: async (workspace) =>
      Promise.resolve(
        all().flatMap(({ workspace: at, person, value }) => {
          const decidedAt = agreedAt(value, "patterns");
          return decidedAt === null || at !== workspace
            ? []
            : [{ person, decidedAt, lookedAt: value.lookedAt }];
        }),
      ),
    looked: async (workspace, person, at) => {
      of(workspace, person).lookedAt = at;
      return Promise.resolve();
    },
    rollUp: async (today) => {
      for (const { value } of all()) {
        rollUpRows(value, firstNamedDay(today));
      }
      return Promise.resolve();
    },
  };
}
