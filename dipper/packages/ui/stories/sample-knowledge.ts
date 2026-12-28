// What Acme's Dipper knows: notes, an instruction, events, words, brand context, and what it
// remembers about Sam. All made up.
import type {
  AppSummary,
  ConsentState,
  Event,
  NoteView,
  PreferenceReceipt,
  SkillSummary,
  Suggestion,
} from "@dipper/core/browser";
import { appSummary } from "../test/client/fake-api.ts";
import type { Change, Memory } from "../src/client/knowledge-api.ts";

const id = (digit: number): string => `6f1c2a40-5b7d-4e21-9c3a-${String(digit).padStart(12, "0")}`;

const note = (digit: number, more: Partial<NoteView>): NoteView => ({
  id: id(digit),
  revision: id(digit + 500),
  state: "published",
  text: "",
  subjects: [{ kind: "workspace", id: id(1), name: "workspace" }],
  author: "maya@acme.com",
  recordedAt: "2026-11-02T15:00:00.000Z",
  publishedAt: "2026-11-02T15:00:00.000Z",
  ...more,
});

const WHOLESALE = note(10, {
  text: "Wholesale orders fell in March because two stockists moved to quarterly buying. They came back in April.",
  subjects: [{ kind: "member", id: id(2), name: "orders.wholesale_orders" }],
  author: "priya@acme.com",
  recordedAt: "2026-11-09T15:00:00.000Z",
  publishedAt: "2026-11-09T15:00:00.000Z",
  effective: { from: "2026-03-01", to: "2026-03-31" },
  evidenceLabels: ["Wholesale by account"],
});

export const SAMPLE_NOTES: readonly NoteView[] = [
  WHOLESALE,
  note(11, {
    text: "We keep Weekly sales small because the CEO reads it on her phone.",
    subjects: [{ kind: "app", id: id(3), name: "weekly-sales" }],
    author: "sam@acme.com",
    publishedAt: "2026-11-10T09:00:00.000Z",
  }),
];

const SAMPLE_DRAFT = note(12, {
  text: "Ask Priya whether the June return spike was the jacket recall.",
  state: "draft",
  author: "sam@acme.com",
  recordedAt: "2026-11-10T16:00:00.000Z",
});

const HISTORY: readonly NoteView[] = [
  WHOLESALE,
  {
    ...WHOLESALE,
    revision: id(900),
    state: "replaced",
    text: "Wholesale orders fell in March.",
    publishedAt: "2026-11-07T15:00:00.000Z",
  },
];

const INSTRUCTION: SkillSummary = {
  name: "small-dashboards",
  kind: "client",
  description: "Keep Weekly sales to six cards. Suggest a second dashboard before adding more.",
  activation: "automatic",
  applies: { subjects: [{ kind: "app", id: id(3) }], tasks: ["edit"] },
};

const SALE: Event = {
  id: "black-friday-2026",
  type: "promotion",
  title: "Black Friday sale, 25% off sitewide",
  dates: { start: "2026-11-24", end: "2026-12-01" },
  added: { by: "maya@acme.com", at: "2026-11-05" },
};

const CHANGE: Change = {
  operation: "op-1",
  command: "app.publish",
  person: "maya@acme.com",
  at: "2026-11-10T14:00:00.000Z",
  outcome: "succeeded",
};

const SAMPLE_MEMORY: Memory = {
  enabled: true,
  preferences: [
    ["store", "Look at the US store unless I say otherwise"],
    ["comparison", "Compare with last year, not the period before"],
    ["answers", "Keep answers short, with the number first"],
  ].map(([category = "", value = ""]) => ({
    category,
    value,
    revision: 1,
    updatedAt: "2026-11-09T15:00:00.000Z",
  })),
  blockedCategories: [{ category: "warehouse", blockedAt: "2026-11-08T15:00:00.000Z" }],
};

export const SAMPLE_SUGGESTION: Suggestion = {
  patternKey: "returns",
  kind: "routine",
  source: "analysis",
  title: "Returns check",
  count: 5,
  dates: ["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"],
  commands: ["analysis.run"],
};

const RECEIPT: PreferenceReceipt = {
  action: "added",
  category: "store",
  value: "Look at the US store unless I say otherwise",
  previousValue: null,
  revision: 1,
  at: "2026-11-09T15:00:00.000Z",
};

const done = async (): Promise<null> => Promise.resolve(null);

/** The commands of the page What Dipper knows, over Acme's made-up entries. */
export const sampleKnowledge = {
  listNotes: async (show: "published" | "mine"): Promise<NoteView[]> =>
    Promise.resolve(show === "mine" ? [SAMPLE_DRAFT] : [...SAMPLE_NOTES]),
  noteHistory: async (): Promise<NoteView[]> => Promise.resolve([...HISTORY]),
  addNote: async (): Promise<NoteView> => Promise.resolve(WHOLESALE),
  listApps: async (): Promise<AppSummary[]> =>
    Promise.resolve([appSummary("weekly-sales", "Weekly sales")]),
  listSkills: async (): Promise<SkillSummary[]> => Promise.resolve([INSTRUCTION]),
  getSubjectName: async (): Promise<string> => Promise.resolve("weekly-sales"),
  getSkillSteps: async (): Promise<string> =>
    Promise.resolve("Keep this dashboard to six cards. Suggest a second one before adding more."),
  listEvents: async (): Promise<Event[]> => Promise.resolve([SALE]),
  canKeepKnowledge: async (): Promise<boolean> => Promise.resolve(true),
  turnOnKnowledge: async (): Promise<unknown> => Promise.resolve({ changed: true }),
  getBrandContext: async (): Promise<string> =>
    Promise.resolve(
      "# Who Acme is\n\nAcme sells **outdoor apparel** online and through about 40 stockists.\n\n- Most orders come from October through December.\n- “The drop” is the monthly limited release, on the first Thursday.\n- The team says “DTC” for the online store.\n",
    ),
  listChanges: async (): Promise<Change[]> => Promise.resolve([CHANGE]),
  getMemory: async (): Promise<Memory> => Promise.resolve(SAMPLE_MEMORY),
  memoryReceipt: async (): Promise<PreferenceReceipt> => Promise.resolve(RECEIPT),
  getConsent: async (): Promise<ConsentState> =>
    Promise.resolve({
      memoryEnabled: true,
      memoryDecidedAt: null,
      routineSuggestionsEnabled: true,
      routineSuggestionsDecidedAt: "2026-10-01T15:00:00.000Z",
    }),
  setConsent: async (): Promise<ConsentState> => sampleKnowledge.getConsent(),
  listSuggestions: async (): Promise<Suggestion[]> => Promise.resolve([SAMPLE_SUGGESTION]),
  dismissSuggestion: done,
  forgetMemory: done,
};
