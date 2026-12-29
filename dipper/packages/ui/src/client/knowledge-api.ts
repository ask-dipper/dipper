// Commands for the page What Dipper knows (concept/interface.md#what-dipper-knows) and the chat's
// memory receipt. api.ts passes its own `run` here so fetch stays in api.ts alone.
import {
  ConsentState,
  MemorySnapshot,
  NoteView,
  PreferenceReceipt,
  type SubjectRef,
  type Suggestion,
  Suggestions,
} from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { ApiError } from "./response.ts";
import type { Run } from "./stack-api.ts";

const NotePage = Type.Object({ notes: Type.Array(NoteView), more: Type.Boolean() });
const Versions = Type.Object({ versions: Type.Array(NoteView) });
const Memory = Type.Object({ enabled: Type.Boolean(), ...MemorySnapshot.properties });
const Brand = Type.Object({ text: Type.Union([Type.String(), Type.Null()]) });
const Steps = Type.Object({ instructions: Type.String() });
const Receipt = Type.Object({ receipt: Type.Union([PreferenceReceipt, Type.Null()]) });
const Subject = Type.Object({ name: Type.String() });
const Edited = Type.Object({ receipt: PreferenceReceipt });

/** One audited action, as far as the page shows it. */
const Change = Type.Object({
  operation: Type.String(),
  command: Type.String(),
  person: Type.String(),
  at: Type.String(),
  outcome: Type.Union([Type.String(), Type.Null()]),
});
export type Change = Static<typeof Change>;
const Changes = Type.Object({ actions: Type.Array(Change) });

export type Memory = Static<typeof Memory>;

/** What a person writes down, and the app it is about. Without one, it is about the company. */
interface NewNote {
  readonly text: string;
  readonly app?: string | undefined;
}

/** More pages than anyone reads by hand, so a list that never ends can't hold the page. */
const MAX_PAGES = 40;

function buildKnowledgeCommands(run: Run) {
  const notes = async (show: "published" | "mine"): Promise<NoteView[]> => {
    const found: NoteView[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const after = found.at(-1)?.id;
      // Each page starts after the last note of the one before, so they can't be read together.
      const next = await run(
        "note.list",
        { show, ...(after === undefined ? {} : { after }) },
        NotePage,
      );
      found.push(...next.notes);
      if (!next.more) {
        break;
      }
    }
    return found;
  };
  const publishNote = async ({ id, revision }: Pick<NoteView, "id" | "revision">) =>
    run("note.publish", { id, revision }, NoteView);
  return {
    /** Every published note the person may read, or their own drafts. */
    listNotes: notes,
    publishNote,
    noteHistory: async (id: string): Promise<NoteView[]> =>
      (await run("note.history", { id }, Versions)).versions,
    addNote: async ({ text, app }: NewNote): Promise<NoteView> =>
      publishNote(
        await run(
          "note.create",
          { text, ...(app === undefined ? {} : { subjects: [{ kind: "app", name: app }] }) },
          NoteView,
        ),
      ),
    /** New words for the person's own note. */
    reviseNote: async (note: NoteView, text: string): Promise<NoteView> =>
      publishNote(
        await run("note.revise", { id: note.id, revision: note.revision, text }, NoteView),
      ),
    /** A correction beside someone else's note, which keeps their words. */
    correctNote: async (note: NoteView, text: string): Promise<NoteView> =>
      publishNote(
        await run(
          "note.create",
          { text, corrects: { id: note.id, revision: note.revision } },
          NoteView,
        ),
      ),
    withdrawNote: async ({ id, revision }: NoteView): Promise<unknown> =>
      run("note.withdraw", { id, revision }, NoteView),
    getBrandContext: async (): Promise<string | null> => (await run("context.get", {}, Brand)).text,
    removeTerm: async (id: string): Promise<unknown> => run("term.remove", { id }, Type.Unknown()),
    removeEvent: async (id: string, revision: string | undefined): Promise<unknown> =>
      run("event.remove", { id, ...(revision === undefined ? {} : { revision }) }, Type.Unknown()),
    /** What a subject is called today. Refused for one the person can't open. */
    getSubjectName: async (subject: SubjectRef): Promise<string> =>
      (await run("subject.resolve", subject, Subject)).name,
    getSkillSteps: async (name: string): Promise<string> =>
      (await run("skill.get", { name }, Steps)).instructions,
    /** The latest things people did, for developers and admins. */
    listChanges: async (): Promise<Change[]> => (await run("usage.audit", {}, Changes)).actions,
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
    editMemory: async (category: string, value: string): Promise<PreferenceReceipt> =>
      (await run("memory.edit", { category, value }, Edited)).receipt,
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
    listSuggestions: async (): Promise<Suggestion[]> =>
      (await run("discovery.suggestions", {}, Suggestions)).suggestions,
    dismissSuggestion: async (patternKey: string, taken?: boolean): Promise<unknown> =>
      run(
        "discovery.dismiss",
        { patternKey, ...(taken === true ? { taken: true } : {}) },
        Type.Unknown(),
      ),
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
