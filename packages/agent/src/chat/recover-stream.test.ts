import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { copyJson } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it, onTestFinished } from "bun:test";
import { openStorage } from "../setup.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { testAgent } from "../test/fixtures.ts";

const shared = sharedRepoAndCube();
const sam = "sam@acme.com";

it.each(["missing", "saved"])(
  "reopens an interrupted stream with a %s draft without losing the run or history",
  async (state) => {
    const present = state === "saved";
    const dir = await mkdtemp(join(tmpdir(), "dipper-stream-"));
    onTestFinished(async () => rm(dir, { recursive: true, force: true }));
    await mkdir(join(dir, "agent"));
    const file = join(dir, "original.sqlite");
    const snapshot = join(dir, "agent", "pi.sqlite");
    const setup = { repoDir: shared.repoDir, apiUrl: shared.cube.apiUrl };
    const { agent } = await testAgent({
      ...setup,
      file,
      responses: [
        () => {
          const db = new DatabaseSync(file);
          try {
            db.prepare("VACUUM INTO ?").run(snapshot);
          } finally {
            db.close();
          }
          return fauxAssistantMessage("Done.");
        },
      ],
    });
    const { id } = await agent.create(sam);
    await agent.send(sam, id, { text: "What sold best?" });
    await agent.idle(sam, id);
    await agent.close();

    const storage = await openStorage(dir);
    const [conversation] = (await storage.scanConversations({}, 1, undefined, context)).items;
    if (!conversation) {
      throw new Error("Missing conversation");
    }
    const live = await storage.findDocument(
      { kind: "pi.live", scope: { kind: "conversation", conversationId: conversation.id } },
      "current",
      context,
    );
    if (!live) {
      throw new Error("Missing live document");
    }
    const before = await storage.document(live.id, "current", context);
    const draft = fauxAssistantMessage("First");
    const message = {
      ...draft,
      content: [{ type: "thinking", thinking: "First" }],
    };
    const generation = { attempt: 2, ...(present ? { message: copyJson(message) } : {}) };
    await storage.commit(
      [
        {
          type: "document.change",
          id: live.id,
          content: { version: 1, kind: "delta", ops: [["s", ["generation"], generation]] },
        },
      ],
      context,
    );
    for (const text of [" second", " third"]) {
      await storage.commit(
        [
          {
            type: "document.change",
            id: live.id,
            content: {
              version: 1,
              kind: "delta",
              ops: [["a", ["generation", "message", "content", 0, "thinking"], text]],
            },
          },
        ],
        context,
      );
    }
    await storage.close(context);

    const reopened = await openStorage(dir);
    try {
      const restored = await reopened.document(live.id, "current", context);
      expect(restored?.value).toEqual({
        ...before?.value,
        generation: present
          ? {
              attempt: 2,
              message: copyJson({
                ...message,
                content: [{ type: "thinking", thinking: "First second third" }],
              }),
            }
          : { attempt: 2 },
      });
    } finally {
      await reopened.close(context);
    }
    const resumed = await testAgent({
      ...setup,
      file: snapshot,
      responses: [fauxAssistantMessage("Shoes.")],
    });
    try {
      await resumed.agent.idle(sam, id);
      const stop = await resumed.agent.watch(sam, id, () => undefined);
      await stop();
      const history = (await resumed.agent.get(sam, id))?.history;
      expect(history?.at(-1)).toMatchObject({ type: "agent", text: "Shoes." });
      expect(history).toContainEqual({
        type: "person",
        text: "What sold best?",
      });
    } finally {
      await resumed.agent.close();
    }
  },
);
