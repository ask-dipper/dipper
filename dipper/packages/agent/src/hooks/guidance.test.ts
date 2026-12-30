// Guidance people saved reaches the agent before its first change (concept/skills.md#scoped-skills).
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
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
const SKILL = `---
type: instruction
title: Small dashboards
name: small-dashboards
description: How big a dashboard may get.
activation: automatic
applies:
  tasks: [edit]
summary: ${SAYS}
---

${SAYS}
`;

interface Asked {
  readonly command: string;
  readonly input: Readonly<Record<string, string>>;
}

/** Has the agent make these calls, and returns what it read after each. */
async function calls(asked: readonly Asked[], guided = true) {
  await using data = await mkdtempDisposable(join(tmpdir(), "guidance-"));
  const repoDir = await fixtureRepo();
  if (guided) {
    await mkdir(join(repoDir, "skills/small-dashboards"), { recursive: true });
    await writeFile(join(repoDir, "skills/small-dashboards/SKILL.md"), SKILL);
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

it("holds the first change until the agent has the guidance, then lets it through", async () => {
  const [, held, again, next] = await calls([READ, create("one"), create("one"), create("two")]);
  expect(held).toContain(`<guidance>\nPeople here saved this`);
  expect(held).toContain(SAYS);
  expect(held).not.toContain('"ok":true');
  expect(again).toContain("/apps/one");
  expect(again).not.toContain("<guidance>");
  expect(next).toContain("/apps/two");
});

it("holds nothing where nobody saved guidance", async () => {
  const [, made] = await calls([READ, create("one")], false);
  expect(made).toContain("/apps/one");
});

it("asks for the guidance of each app once, and says whether anyone is there to settle it", async () => {
  const asked: unknown[] = [];
  const as = {
    guidance: async (app: string | undefined, unattended: boolean) => {
      asked.push([app, unattended]);
      return Promise.resolve({ text: SAYS, stop: unattended });
    },
  };
  // Two apps under the same words need them once.
  expect(await guidanceBlocks(as, new Set(["one", "two"]))).toHaveLength(1);
  expect(asked).toEqual([
    ["one", false],
    ["two", false],
  ]);
});
