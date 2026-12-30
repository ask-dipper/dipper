// Commands for the page What Dipper knows (concept/interface.md#what-dipper-knows) and the chat's
// memory receipt. api.ts passes its own `run` here so fetch stays in api.ts alone.
import {
  type DocumentAudience as Audience,
  ContextAlways,
  type ContextItem,
  type ContextKind,
  ConsentState,
  ContextChanges,
  ContextDocument,
  ContextPage,
  MemorySnapshot,
  NoteView,
  PreferenceReceipt,
  type SubjectRef,
} from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { ApiError } from "./response.ts";
import type { Run } from "./stack-api.ts";

const NotePage = Type.Object({ notes: Type.Array(NoteView), more: Type.Boolean() });
const Memory = Type.Object({ enabled: Type.Boolean(), ...MemorySnapshot.properties });
const Receipt = Type.Object({ receipt: Type.Union([PreferenceReceipt, Type.Null()]) });
const Subject = Type.Object({ name: Type.String() });
const Edited = Type.Object({ receipt: PreferenceReceipt });

export type Memory = Static<typeof Memory>;
interface PreferenceLabels {
  readonly title: string;
  readonly topics?: readonly string[];
  readonly aliases?: readonly string[];
}

/** What a person writes in a note. A revision that sends an empty list clears the topics. */
export interface NoteWords {
  readonly title: string;
  readonly text: string;
  readonly topics: readonly string[];
  /** Other names someone might look for it by. */
  readonly aliases: readonly string[];
}

/**
 * Who may read a note and when Dipper reads it, which only an admin sets. What is left out stays as
 * it is, and null takes a limit away.
 */
export interface NoteDelivery {
  readonly activation?: "always" | "on_demand";
  readonly audience?: Audience | null;
  readonly alwaysFor?: Audience | null;
}

/** What a form for a note saves. */
export type NoteChange = NoteWords & NoteDelivery;

/** Without a subject it is about the company. */
type NewNote = NoteChange &
  (
    | { readonly app?: string; readonly event?: never }
    | { readonly event: string; readonly app?: never }
  );

/** Which entries to read. Each part narrows the others, and none lists everything. */
export interface ContextQuery {
  readonly contains?: string;
  readonly type?: ContextKind;
  readonly topic?: string;
  readonly subject?: SubjectRef | { readonly kind: SubjectRef["kind"]; readonly name: string };
  readonly author?: string;
  readonly source?: string;
  readonly activation?: ContextItem["activation"];
  /** An instant. Only what was written from then on. */
  readonly since?: string;
}

/** The next page of a list, which starts where the page before it said. */
const following = (after: string | undefined) => (after === undefined ? {} : { after });

/** More pages than anyone reads by hand, so a list that never ends can't hold the page. */
const MAX_PAGES = 40;

async function privateDrafts(run: Run): Promise<NoteView[]> {
  const found: NoteView[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const after = found.at(-1)?.id;
    // Each page starts after the last note of the one before, so they can't be read together.
    const next = await run("note.list", { show: "mine", ...following(after) }, NotePage);
    found.push(...next.notes);
    if (!next.more) {
      break;
    }
  }
  return found;
}

function buildKnowledgeCommands(run: Run) {
  const publishNote = async ({ id, revision }: Pick<NoteView, "id" | "revision">) =>
    run("note.publish", { id, revision }, NoteView);
  const reviseNote = async ({ id, revision }: NoteView, words: NoteChange): Promise<NoteView> =>
    run("note.revise", { id, revision, ...words }, NoteView);
  return {
    /** Everything written down that the person may read, a page at a time. */
    searchContext: async (query: ContextQuery, after?: string): Promise<ContextPage> =>
      run("context.search", { ...query, ...following(after) }, ContextPage),
    /** One entry as it is today, or one exact version of it. */
    getContext: async (id: string, revision?: string): Promise<ContextDocument> =>
      run("context.get", { id, ...(revision === undefined ? {} : { revision }) }, ContextDocument),
    contextHistory: async (id: string, after?: string): Promise<ContextPage> =>
      run("context.history", { id, ...following(after) }, ContextPage),
    /** What changed across every entry, for developers and admins. */
    contextChanges: async (query: ContextQuery, after?: string): Promise<ContextChanges> =>
      run("context.changes", { ...query, ...following(after) }, ContextChanges),
    /** What Dipper reads before every answer to the person, or to someone an admin picks. */
    getAlways: async (as?: string): Promise<ContextAlways> =>
      run("context.always", as === undefined ? {} : { as }, ContextAlways),
    /** The person's own notes that nobody else can read yet. */
    listDrafts: async () => privateDrafts(run),
    publishNote,
    addNote: async ({ app, event, ...words }: NewNote): Promise<NoteView> => {
      const about =
        event !== undefined
          ? { kind: "event", id: event }
          : app !== undefined
            ? { kind: "app", name: app }
            : undefined;
      return publishNote(
        await run(
          "note.create",
          {
            ...words,
            ...(about && { subjects: [about] }),
          },
          NoteView,
        ),
      );
    },
    /** New words for the person's own draft, which nobody else can read until they share it. */
    reviseDraft: reviseNote,
    /** New words for the person's own published note, which everyone who read it now reads. */
    reviseNote: async (note: NoteView, words: NoteChange): Promise<NoteView> =>
      publishNote(await reviseNote(note, words)),
    /** A correction beside someone else's note, which keeps their words. */
    correctNote: async (note: NoteView, words: NoteChange): Promise<NoteView> =>
      publishNote(
        await run(
          "note.create",
          { ...words, corrects: { id: note.id, revision: note.revision } },
          NoteView,
        ),
      ),
    withdrawNote: async ({ id, revision }: NoteView): Promise<unknown> =>
      run("note.withdraw", { id, revision }, NoteView),
    removeTerm: async (id: string, revision: string): Promise<unknown> =>
      run("term.remove", { id, revision }, Type.Unknown()),
    removeEvent: async (id: string, revision: string | undefined): Promise<unknown> =>
      run("event.remove", { id, ...(revision === undefined ? {} : { revision }) }, Type.Unknown()),
  };
}

function buildSetUpCommands(run: Run) {
  return {
    /** Whether the workspace has the lasting IDs that notes and preferences are kept by. */
    canKeepKnowledge: async (): Promise<boolean> => {
      try {
        await run("subject.resolve", { kind: "workspace", name: "workspace" }, Subject);
        return true;
      } catch (error) {
        if (error instanceof ApiError && error.code === "not_found") {
          return false;
        }
        throw error;
      }
    },
    turnOnKnowledge: async (): Promise<unknown> => run("subject.initialize", {}, Type.Unknown()),
  };
}

/** What Dipper remembers about the person and saw them repeat. Theirs alone. */
function buildPersonalCommands(run: Run) {
  return {
    getMemory: async (): Promise<Memory> => run("memory.list", {}, Memory),
    memoryReceipt: async (category: string): Promise<PreferenceReceipt | null> =>
      (await run("memory.receipt", { category }, Receipt)).receipt,
    /** A new value for a preference. Its labels go with it, since the command drops any left out. */
    editMemory: async (
      category: string,
      value: string,
      { title, topics, aliases }: PreferenceLabels,
    ): Promise<PreferenceReceipt> =>
      (
        await run(
          "memory.edit",
          {
            category,
            value,
            title,
            ...(topics === undefined ? {} : { topics }),
            ...(aliases === undefined ? {} : { aliases }),
          },
          Edited,
        )
      ).receipt,
    undoMemory: async (category: string): Promise<unknown> =>
      run("memory.undo", { category }, Type.Unknown()),
    forgetMemory: async (category: string): Promise<unknown> =>
      run("memory.forget", { category }, Type.Unknown()),
    allowMemory: async (category: string): Promise<unknown> =>
      run("memory.block.remove", { category }, Type.Unknown()),
    getConsent: async (): Promise<ConsentState> => run("discovery.consent.get", {}, ConsentState),
    setConsent: async (change: {
      readonly memory?: boolean;
      readonly routineSuggestions?: boolean;
    }): Promise<ConsentState> => run("discovery.consent.set", change, ConsentState),
  };
}

export type KnowledgeCommands = ReturnType<typeof buildSetUpCommands> &
  ReturnType<typeof buildKnowledgeCommands> &
  ReturnType<typeof buildPersonalCommands>;

/** Builds the commands over api.ts's `run`. */
export const knowledgeCommands = (run: Run): KnowledgeCommands => ({
  ...buildSetUpCommands(run),
  ...buildKnowledgeCommands(run),
  ...buildPersonalCommands(run),
});
