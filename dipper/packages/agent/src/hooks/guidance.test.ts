// Saved instructions reach the agent before its first change (concept/apps.md#instructions).
import { appendFile, mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, fixtureRepo, startFakeCube } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";
import { guidanceBlocks } from "./guidance.ts";

const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const EMAIL = "maya@acme.com";
const SAYS = "Keep dashboards to six cards.";
interface Asked {
  readonly command: string;
  readonly input: Readonly<Record<string, string>>;
}

/** Has the agent make these calls, and returns what it read after each. */
async function calls(asked: readonly Asked[], guided = true) {
  await using data = await mkdtempDisposable(join(tmpdir(), "guidance-"));
  const repoDir = await fixtureRepo();
  if (guided) {
    await appendFile(join(repoDir, "dipper.config.yaml"), `\ninstructions: ${SAYS}\n`);
  }
  const config = { repoDir, cube: cube.cube, dataDir: data.path };
  let read: readonly Message[] = [];
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: async (who) => contextFor(config, who, { name: "chat" }),
    responses: [
      ...asked.map((call) =>
        fauxAssistantMessage(fauxToolCall("run_command", { ...call }), { stopReason: "toolUse" }),
      ),
      ({ messages }) => {
        read = messages;
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id } = await agent.create(EMAIL);
  await agent.send(EMAIL, id, { text: "Make a dashboard." });
  await agent.idle(EMAIL, id);
  await agent.close();
  return read
    .filter((message) => message.role === "toolResult")
    .map(({ content }) => messageText(content));
}

const create = (app: string) => ({ command: "app.create", input: { app, title: app } });
const READ = { command: "command.describe", input: { name: "app.create" } };

it("holds the first change until the agent has the instructions, then lets it through", async () => {
  const [, held, again, next] = await calls([READ, create("one"), create("one"), create("two")]);
  expect(held).toContain(`<guidance>\nThe workspace's instructions`);
  expect(held).toContain(SAYS);
  expect(held).not.toContain('"ok":true');
  expect(again).toContain("/apps/one");
  expect(again).not.toContain("<guidance>");
  expect(next).toContain("/apps/two");
});

it("holds nothing where nobody saved instructions", async () => {
  const [, made] = await calls([READ, create("one")], false);
  expect(made).toContain("/apps/one");
});

it("gives the workspace's once for two apps, and any again once its words change", async () => {
  let own = "Six cards.";
  const as = {
    guidance: async (app: string | undefined) =>
      Promise.resolve(app === "one" ? [SAYS, own] : [SAYS]),
  };
  const before = await guidanceBlocks(as, new Set(["one", "two"]));
  expect(before.map(({ block }) => block)).toEqual([
    `<guidance>\n${SAYS}\n</guidance>`,
    `<guidance>\n${own}\n</guidance>`,
  ]);
  own = "Eight cards.";
  const after = await guidanceBlocks(as, new Set(["one"]));
  expect(after[0]?.key).toBe(before[0]?.key ?? "");
  expect(after[1]?.key).not.toBe(before[1]?.key);
});
