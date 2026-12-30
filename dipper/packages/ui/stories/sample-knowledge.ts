// What Acme's Dipper knows: notes, an instruction, events, a word, and what it
// remembers about Sam. All made up.
import type {
  AccessList,
  AppSummary,
  ConsentState,
  ContextChange,
  ContextAlways,
  ContextChanges,
  ContextDocument,
  ContextItem,
  ContextPage,
  NoteView,
  PreferenceReceipt,
} from "@dipper/core/browser";
import { ApiError } from "../src/client/response.ts";
import { appSummary } from "../test/client/fake-api.ts";
import { ACCESS } from "../test/client/settings/people-sample.ts";
import type { ContextQuery, Memory } from "../src/client/knowledge-api.ts";

const id = (digit: number): string => `6f1c2a40-5b7d-4e21-9c3a-${String(digit).padStart(12, "0")}`;

const note = (digit: number, more: Partial<NoteView>): NoteView => ({
  id: id(digit),
  revision: id(digit + 500),
  state: "published",
  title: "",
  text: "",
  subjects: [{ kind: "workspace", id: id(1), name: "workspace" }],
  author: "maya@acme.com",
  recordedAt: "2026-11-02T15:00:00.000Z",
  publishedAt: "2026-11-02T15:00:00.000Z",
  ...more,
});

const WHOLESALE = note(10, {
  title: "Why wholesale fell in March",
  topics: ["Wholesale"],
  text: "Wholesale orders fell in March because two stockists moved to quarterly buying. They came back in April.",
  subjects: [{ kind: "member", id: id(2), name: "orders.wholesale_orders" }],
  author: "priya@acme.com",
  recordedAt: "2026-11-09T15:00:00.000Z",
  publishedAt: "2026-11-09T15:00:00.000Z",
  effective: { from: "2026-03-01", to: "2026-03-31" },
  evidenceLabels: ["Wholesale by account"],
  correctedBy: [
    {
      id: id(13),
      revision: id(513),
      title: "It was three stockists",
      author: "omar@acme.com",
      publishedAt: "2026-11-10T12:00:00.000Z",
    },
  ],
});

const THREE_STOCKISTS = note(13, {
  title: "It was three stockists",
  topics: ["Wholesale"],
  text: "Harbor Outfitters moved to quarterly buying too, a week after the other two.",
  subjects: WHOLESALE.subjects,
  author: "omar@acme.com",
  recordedAt: "2026-11-10T12:00:00.000Z",
  publishedAt: "2026-11-10T12:00:00.000Z",
  corrects: {
    id: WHOLESALE.id,
    revision: WHOLESALE.revision,
    title: WHOLESALE.title,
    author: WHOLESALE.author,
    publishedAt: "2026-11-09T15:00:00.000Z",
  },
});

const SPRING = { kind: "event", id: id(4), name: "spring-launch" } as const;
const DROP_MOVED = note(14, {
  subjects: [SPRING],
  title: "Why the spring launch moved",
  topics: ["Spring collection"],
  aliases: ["Spring drop"],
  text: "The team postponed the launch while it waited for the samples.",
  author: "sam@acme.com",
  recordedAt: "2026-11-08T15:00:00.000Z",
  publishedAt: "2026-11-08T15:00:00.000Z",
});

export const SAMPLE_NOTES: readonly NoteView[] = [
  WHOLESALE,
  note(11, {
    title: "Weekly sales stays small",
    text: "We keep Weekly sales small because the CEO reads it on her phone.",
    subjects: [{ kind: "app", id: id(3), name: "weekly-sales" }],
    author: "sam@acme.com",
    publishedAt: "2026-11-10T09:00:00.000Z",
  }),
  THREE_STOCKISTS,
  DROP_MOVED,
];

/** What a word means is a note like any other. */
const SELL_THROUGH = note(17, {
  title: "Sell-through",
  text: "The share of the units a stockist bought that it has sold.",
  aliases: ["ST%"],
  author: "sam@acme.com",
  recordedAt: "2026-11-06T14:00:00.000Z",
  publishedAt: "2026-11-06T14:00:00.000Z",
});

/** In every answer, for everyone. */
export const WHO_ACME = note(15, {
  title: "Who Acme is",
  text: "Acme sells **outdoor apparel** online and through about 40 stockists.\n\n- Most orders come from October through December.\n- “The drop” is the monthly limited release, on the first Thursday.\n- The team says “DTC” for the online store.\n",
  recordedAt: "2026-10-02T14:00:00.000Z",
  publishedAt: "2026-10-02T14:00:00.000Z",
  activation: "always",
});

/** For some people, and in every answer for fewer of them. Maya has it and Sam doesn't. */
export const MARGINS = note(16, {
  title: "How we talk about margin",
  topics: ["Margin"],
  text: "Quote contribution margin after returns. Gross margin leaves out what we pay stockists.",
  recordedAt: "2026-11-05T14:00:00.000Z",
  publishedAt: "2026-11-05T14:00:00.000Z",
  activation: "always",
  audience: { admins: true, groups: ["finance"] },
  alwaysFor: { groups: ["finance"] },
});

const SAMPLE_DRAFT = note(12, {
  title: "Was the June spike the jacket recall?",
  text: "Ask Priya whether the June return spike was the jacket recall.",
  state: "draft",
  author: "sam@acme.com",
  recordedAt: "2026-11-10T16:00:00.000Z",
});

const deliveryIn = ({ activation = "on_demand", audience, alwaysFor }: NoteView) => ({
  activation,
  ...(audience === undefined ? {} : { audience }),
  ...(alwaysFor === undefined ? {} : { alwaysFor }),
});

/** A note as the context commands give it. */
function noteDocument(raw: NoteView): ContextDocument {
  const corrected = (raw.correctedBy ?? []).length > 0;
  return {
    id: `note:${raw.id}`,
    revision: raw.revision,
    type: "note",
    title: raw.title,
    excerpt: raw.text,
    topics: raw.topics ?? [],
    aliases: raw.aliases ?? [],
    subjects: raw.subjects,
    source: "Workspace notes",
    ...deliveryIn(raw),
    author: raw.author,
    at: raw.publishedAt ?? raw.recordedAt,
    ...raw.effective,
    state: raw.state === "erased" ? "withdrawn" : raw.state,
    ...(corrected ? { corrected: true as const } : {}),
    ...(raw.corrects === undefined
      ? {}
      : { corrects: `note:${raw.corrects.id}`, correctsRevision: raw.corrects.revision }),
    text: raw.text,
    note: raw,
  };
}

const document = (
  more: Pick<ContextDocument, "id" | "type" | "title" | "source" | "activation" | "text"> &
    Partial<ContextDocument>,
): ContextDocument => ({
  revision: `${more.id}@2`,
  excerpt: more.text,
  topics: [],
  aliases: [],
  subjects: [],
  state: "published",
  ...more,
});

const LAUNCH = document({
  id: "event:spring-launch",
  subjects: [SPRING],
  type: "event",
  title: "Spring collection launch",
  source: "Company calendar",
  activation: "on_demand",
  text: "",
  topics: ["Spring collection"],
  author: "sam@acme.com",
  at: "2026-11-08T14:00:00.000Z",
  from: "2027-03-10",
  event: {
    id: "spring-launch",
    type: "launch",
    title: "Spring collection launch",
    topics: ["Spring collection"],
    dates: { start: "2027-03-10" },
    added: { by: "sam@acme.com", at: "2026-11-04" },
    revision: id(700),
  },
});

const LAUNCH_BEFORE: ContextDocument = {
  ...LAUNCH,
  revision: "event:spring-launch@1",
  state: "replaced",
  from: "2027-03-08",
  at: "2026-11-04T14:00:00.000Z",
};

const DOCUMENTS: readonly ContextDocument[] = [
  ...SAMPLE_NOTES.map(noteDocument),
  LAUNCH,
  document({
    id: "event:black-friday-2026",
    type: "event",
    title: "Black Friday sale, 25% off sitewide",
    source: "Company calendar",
    activation: "on_demand",
    text: "",
    author: "maya@acme.com",
    at: "2026-11-05",
    from: "2026-11-24",
    to: "2026-12-01",
    event: {
      id: "black-friday-2026",
      type: "promotion",
      title: "Black Friday sale, 25% off sitewide",
      dates: { start: "2026-11-24", end: "2026-12-01" },
      added: { by: "maya@acme.com", at: "2026-11-05" },
    },
  }),
  document({
    id: "instruction:small-dashboards",
    type: "instruction",
    title: "Keep Weekly sales to six cards",
    source: "Skill",
    activation: "automatic",
    description: "Suggest a second dashboard before adding more.",
    text: "Keep this dashboard to six cards. Suggest a second one before adding more.",
    summary: "Six cards at most.",
    name: "small-dashboards",
    subjects: [{ kind: "app", id: id(3), name: "weekly-sales" }],
  }),
  noteDocument(SELL_THROUGH),
  noteDocument(WHO_ACME),
];

const WHOLESALE_BEFORE = noteDocument({
  ...WHOLESALE,
  revision: id(900),
  state: "replaced",
  title: "Wholesale fell in March",
  text: "Wholesale orders fell in March.",
  correctedBy: [],
  publishedAt: "2026-11-07T15:00:00.000Z",
});

/** Every version anyone may open, the current one of each entry first. */
const VERSIONS: readonly ContextDocument[] = [
  ...DOCUMENTS,
  noteDocument(MARGINS),
  LAUNCH_BEFORE,
  WHOLESALE_BEFORE,
];

/** An entry as a list has it, without its whole text. */
function itemOf(entry: ContextDocument): ContextItem {
  const {
    text: _text,
    note: _note,
    event: _event,
    name: _name,
    summary: _summary,
    description,
    ...item
  } = entry;
  return { ...item, excerpt: description ?? item.excerpt };
}

/** The literal, unranked search the command does, over the sample. */
function finds(entry: ContextDocument, query: ContextQuery): boolean {
  const words = [entry.title, entry.text, ...entry.topics, ...entry.aliases];
  const { contains = "", type, topic, subject, author, source, activation, since } = query;
  const wanted: readonly (readonly [unknown, unknown])[] = [
    [type, entry.type],
    [author, entry.author],
    [source, entry.source],
    [activation, entry.activation],
  ];
  return (
    words.some((each) => each.toLowerCase().includes(contains.toLowerCase())) &&
    wanted.every(([asked, has]) => asked === undefined || asked === has) &&
    (topic === undefined || entry.topics.includes(topic)) &&
    (subject === undefined ||
      entry.subjects.some((each) => "id" in subject && each.id === subject.id)) &&
    (since === undefined || (entry.at ?? "") >= since)
  );
}

const CHANGES: readonly ContextChange[] = [
  {
    ...itemOf(noteDocument(THREE_STOCKISTS)),
    action: "corrected",
    changes: [],
  },
  {
    ...itemOf(noteDocument(WHOLESALE)),
    action: "updated",
    previous: WHOLESALE_BEFORE.revision,
    changes: [
      { field: "title", before: WHOLESALE_BEFORE.title, after: WHOLESALE.title },
      { field: "text", before: WHOLESALE_BEFORE.text, after: WHOLESALE.text },
    ],
  },
  {
    ...itemOf(LAUNCH),
    action: "updated",
    previous: LAUNCH_BEFORE.revision,
    changes: [{ field: "from", before: "2027-03-08", after: "2027-03-10" }],
  },
];

const SAMPLE_MEMORY: Memory = {
  enabled: true,
  preferences: [
    ["store", "My store", "Look at the US store unless I say otherwise"],
    ["comparison", "Weekly comparisons", "Compare with last year, not the period before"],
    ["answers", "How I like answers", "Keep answers short, with the number first"],
  ].map(([category = "", title = "", value = ""]) => ({
    category,
    title,
    value,
    revision: 1,
    updatedAt: "2026-11-09T15:00:00.000Z",
    ...(category === "store" ? { topics: ["Stores"] } : {}),
  })),
  blockedCategories: [{ category: "warehouse", blockedAt: "2026-11-08T15:00:00.000Z" }],
};

const RECEIPT: PreferenceReceipt = {
  action: "added",
  category: "store",
  title: "My store",
  value: "Look at the US store unless I say otherwise",
  previousValue: null,
  revision: 1,
  at: "2026-11-09T15:00:00.000Z",
};

const done = async (): Promise<null> => Promise.resolve(null);

/** The entries as an admin finds them, with the one only some people can read. */
export const adminSearch = async (query: ContextQuery): Promise<ContextPage> =>
  Promise.resolve({
    items: [...DOCUMENTS, noteDocument(MARGINS)].filter((entry) => finds(entry, query)).map(itemOf),
    unavailable: [],
  });

/** The commands of the page What Dipper knows, over Acme's made-up entries. */
export const sampleKnowledge = {
  searchContext: async (query: ContextQuery): Promise<ContextPage> =>
    Promise.resolve({
      items: DOCUMENTS.filter((entry) => finds(entry, query)).map(itemOf),
      unavailable: [],
    }),
  getContext: async (entry: string, revision?: string): Promise<ContextDocument> => {
    const found = VERSIONS.find(
      (each) => each.id === entry && (revision === undefined || each.revision === revision),
    );
    return found === undefined
      ? Promise.reject(new ApiError("There is no such entry.", { code: "not_found" }))
      : Promise.resolve(found);
  },
  contextHistory: async (entry: string): Promise<ContextPage> =>
    Promise.resolve({
      items: VERSIONS.filter((each) => each.id === entry).map(itemOf),
      unavailable: [],
    }),
  contextChanges: async ({ contains = "", topic }: ContextQuery): Promise<ContextChanges> =>
    Promise.resolve({
      items: CHANGES.filter(
        ({ title, topics }) =>
          title.toLowerCase().includes(contains.toLowerCase()) &&
          (topic === undefined || topics.includes(topic)),
      ),
      unavailable: [],
    }),
  getAlways: async (as?: string): Promise<ContextAlways> => {
    const notes = as === "maya@acme.com" ? [WHO_ACME, MARGINS] : [WHO_ACME];
    return Promise.resolve({
      items: notes.map(noteDocument).map(itemOf),
      estimatedTokens: as === "maya@acme.com" ? 104 : 78,
      unavailable: [],
    });
  },
  listAccess: async (): Promise<AccessList> => Promise.resolve(ACCESS),
  listDrafts: async (): Promise<NoteView[]> => Promise.resolve([SAMPLE_DRAFT]),
  addNote: async (): Promise<NoteView> => Promise.resolve(WHOLESALE),
  listApps: async (): Promise<AppSummary[]> =>
    Promise.resolve([appSummary("weekly-sales", "Weekly sales")]),
  canKeepKnowledge: async (): Promise<boolean> => Promise.resolve(true),
  turnOnKnowledge: async (): Promise<unknown> => Promise.resolve({ changed: true }),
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
  forgetMemory: done,
};
