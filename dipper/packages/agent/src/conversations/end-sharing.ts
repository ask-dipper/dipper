// Ends the chats people shared, from before shared chats were removed: as the agent opens, each goes
// back to its owner alone. Coworkers lose it, with everything they had going in it, so nothing they
// asked for runs with the owner's access. Their words stay in the transcript.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, Tx } from "@earendil-works/pi-durable";
import { isRoutineKey } from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { retireConversation, unlist, type Store } from "./conversations.ts";
import {
  FOLLOWED,
  FollowedDoc,
  latestDoc,
  PageDoc,
  Questions,
  type FollowedState,
  type QuestionsState,
} from "./docs.ts";

const context = BACKGROUND_CONTEXT;

const Info = Type.Object({
  owner: Type.String(),
  /** Set once the owner left the workspace, and coworkers could still read the chat. */
  ownerLeft: Type.Optional(Type.Literal(true)),
  /** The coworkers in it, by personKey. */
  members: Type.Optional(Type.Record(Type.String(), Type.Object({ at: Type.String() }))),
});

/** What an older release kept of who is in a conversation. */
export const SharedInfoDoc = latestDoc<Static<typeof Info>>("dipper.conversation", "initial", () =>
  Value.Create(Info),
);

/** The questions as an older release kept them: each says whose it is, and is the owner's if not. */
export type SharedQuestions = Omit<QuestionsState, "open" | "deliveries"> & {
  open: (QuestionsState["open"][number] & { by?: string })[];
  deliveries?: (NonNullable<QuestionsState["deliveries"]>[number] & { by?: string })[];
  /** What each coworker had settled. */
  others?: Record<string, Pick<QuestionsState, "pending" | "hosts" | "running" | "settled">>;
};

export const SharedQuestionsDoc = latestDoc<SharedQuestions>("dipper.questions", "initial", () =>
  Value.Create(Questions),
);

const WaitingDoc = latestDoc<{ messages: [] }>("dipper.waiting", "initial", () => ({
  messages: [],
}));

type SharedFollowed = FollowedState["conversations"][string] & { by?: Record<string, string> };

/** Closes what coworkers were asked. A change one allowed may have happened, so it is still told. */
async function keepOwnQuestions(tx: Tx, id: ConversationId, owner: string): Promise<void> {
  const doc = await tx.doc(SharedQuestionsDoc, id);
  const own = ({ by = owner }: { by?: string }): boolean => by === owner;
  doc.open = doc.open.filter(own);
  doc.deliveries = (doc.deliveries ?? []).filter(own);
  const cutOff = Object.values(doc.others ?? {}).flatMap(({ running = [] }) => running);
  doc.running = [...(doc.running ?? []), ...cutOff];
  delete doc.others;
}

/** Stops following the runs coworkers started. The runs go on. */
async function keepOwnRuns(tx: Tx, id: string, owner: string): Promise<void> {
  const { conversations } = await tx.doc(FollowedDoc, FOLLOWED, null);
  const kept: SharedFollowed | undefined = conversations[id];
  if (kept !== undefined) {
    const { by = {}, owner: first } = kept;
    kept.runs = kept.runs.filter((run) => (by[`${run.kind}:${run.id}`] ?? first) === owner);
    kept.owner = owner;
    delete kept.by;
  }
}

async function unshare(tx: Tx, id: ConversationId): Promise<void> {
  const info = await tx.doc(SharedInfoDoc, id);
  const { owner } = info;
  for (const person of Object.keys(info.members ?? {})) {
    await unlist(tx, id, person);
  }
  await keepOwnQuestions(tx, id, owner);
  await keepOwnRuns(tx, String(id), owner);
  // It may be a coworker's page, of an app the owner can't open.
  const page = await tx.doc(PageDoc, id);
  page.text = "";
  delete page.workbook;
  await tx.retireDoc(WaitingDoc, id);
  delete info.members;
}

/** Runs before anything resumes, or a coworker's turn would go on as the owner's. */
export async function endSharing(store: Pick<Store, "harness" | "ids">): Promise<void> {
  const { harness } = store;
  // A copy, since ending one can delete it.
  for (const id of [...store.ids.values()]) {
    const info = await harness.snapshot(SharedInfoDoc, id, context);
    if (info === undefined) {
      continue;
    }
    // Nobody is left to have it: its owner left, or was a routine the workspace once owned.
    const ownerless = info.ownerLeft === true || isRoutineKey(info.owner);
    const conversation =
      ownerless || info.members !== undefined ? await harness.conversation(id, context) : undefined;
    if (conversation === undefined) {
      continue;
    }
    await conversation.abort(context);
    await harness.commit(async (tx) => unshare(tx, id), context);
    if (ownerless) {
      await retireConversation(store, conversation);
    }
  }
}
