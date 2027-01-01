// What becomes of chats people shared, from before shared chats were removed (end-sharing.ts).
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { expect, it } from "bun:test";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { knownIds } from "./conversations.ts";
import { FOLLOWED, FollowedDoc, InfoDoc, OwnerIndexDoc, PageDoc, without } from "./docs.ts";
import { SharedInfoDoc, SharedQuestionsDoc } from "./end-sharing.ts";
import { MESSAGE_ENTRY } from "./message-entry.ts";
import { MAYA, open, SAM } from "../test/conversation.ts";

const context = BACKGROUND_CONTEXT;
const AT = "2026-11-18T14:00:00.000Z";

/** Changes what the closed agent's file holds. */
async function rewrite(file: string, work: (harness: Harness) => Promise<void>): Promise<void> {
  const harness = await Harness.open(
    await openNodeSqliteStorage(file),
    { models: createModels(), registry: createRegistry() },
    context,
  );
  await work(harness);
  await harness.close(context);
}

it("gives a shared chat back to its owner alone, with nothing of a coworker's going on", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "end-sharing-"));
  const file = join(folder.path, "chat.sqlite");
  const first = await open({ file });
  const ids: string[] = [];
  for (const title of ["Shared", "Left behind", "A routine's"]) {
    ids.push((await first.agent.create(MAYA, { title })).id);
  }
  await first.agent.close();
  const [shared = "", left = "", routine = ""] = ids;

  await rewrite(file, async (harness) => {
    const known = await knownIds(harness);
    const change = async (id: string, work: (tx: Tx, key: ConversationId) => Promise<void>) => {
      const key = known.get(id);
      if (key === undefined) {
        throw new Error("The chat wasn't kept.");
      }
      await harness.commit(async (tx) => {
        const info = await tx.doc(SharedInfoDoc, key);
        info.members = { [SAM]: { at: AT } };
        (await tx.doc(InfoDoc, key)).shared = true;
        const mine = (await tx.doc(OwnerIndexDoc, MAYA, null)).conversations[id];
        if (mine !== undefined) {
          (await tx.doc(OwnerIndexDoc, SAM, null)).conversations[id] = { ...mine };
        }
        await work(tx, key);
      }, context);
    };
    await change(shared, async (tx, key) => {
      const asked = (id: string) => ({ id, kind: "ask" as const, questions: [] });
      const questions = await tx.doc(SharedQuestionsDoc, key);
      questions.open = [asked("own"), { ...asked("sams"), by: SAM }];
      questions.deliveries = [{ id: "sams-answer", by: SAM, text: "Go on", sets: [] }];
      (await tx.doc(PageDoc, key)).text = "Sam's page";
      const sams = { kind: "run" as const, id: "sams-run" };
      (await tx.doc(FollowedDoc, FOLLOWED, null)).conversations[shared] = {
        owner: SAM,
        runs: [sams],
        quiet: 0,
      };
      const data = { by: SAM, text: "Publish it", requestId: "s1" };
      const model = [{ role: "user" as const, content: "Publish it", timestamp: 0 }];
      await tx.appendEntry(key, { kind: MESSAGE_ENTRY, data, model });
    });
    await change(left, async (tx, key) => {
      (await tx.doc(SharedInfoDoc, key)).ownerLeft = true;
    });
    await change(routine, async (tx, key) => {
      (await tx.doc(SharedInfoDoc, key)).owner = "routine:r1";
      const listed = await tx.doc(OwnerIndexDoc, MAYA, null);
      listed.conversations = without(listed.conversations, routine);
    });
  });

  let asked = 0;
  const { agent } = await open({
    file,
    judge: async () => Promise.resolve({ allow: true }),
    responses: [
      () => {
        asked += 1;
        return fauxAssistantMessage("Hello.");
      },
    ],
  });
  expect(await agent.list(SAM)).toEqual([]);
  for (const id of ids) {
    expect(await agent.get(SAM, id)).toBeUndefined();
  }
  expect((await agent.list(MAYA)).map(({ id }) => id)).toEqual([shared]);
  const chat = await agent.get(MAYA, shared);
  expect(chat).toMatchObject({
    questions: [{ id: "own" }],
    history: [{ type: "dipper", text: `${SAM} wrote: Publish it` }],
    // A coworker's words could otherwise approve what runs as the owner.
    approval: "manual",
    approvals: ["manual"],
  });
  expect(chat?.following ?? []).toEqual([]);
  expect(asked).toBe(0);
  await agent.close();

  await rewrite(file, async (harness) => {
    const known = await knownIds(harness);
    expect([...known.keys()]).toEqual([shared]);
    const key = known.get(shared);
    if (key === undefined) {
      throw new Error("The chat wasn't kept.");
    }
    expect((await harness.snapshot(PageDoc, key, context))?.text).toBe("");
    expect((await harness.snapshot(SharedQuestionsDoc, key, context))?.deliveries).toEqual([]);
    expect(await harness.snapshot(SharedInfoDoc, key, context)).not.toHaveProperty("members");
  });
});
