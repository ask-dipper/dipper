// Changing who sees a cube from the chat (concept/metrics.md#changing-who-sees-a-cube): the agent
// saves a draft unasked, and Dipper asks the person, in its own words, before it is published.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const PRIYA = "priya@acme.com";
const WIDER = { cube: "margins", groups: ["finance", "marketing"] };

const started = async (email: string, responses: FauxResponseStep[]) =>
  openChat(cube, email, responses);

it("drafts unasked, refuses a publish with no version, and asks before one with it", async () => {
  const t = await started(DEV, [
    runs("cube.access.draft", WIDER, "call-1"),
    runs("draft.publish", { kind: "cube.access", name: "margins" }, "call-2"),
    runs("draft.publish", { kind: "cube.access", name: "margins", version: 1 }, "call-3"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Show the margins cube to marketing too." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: true }),
  );
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-3",
    kind: "write",
    questions: [{ header: "Permission", question: "Change who sees the cube margins?" }],
  });
  expect(JSON.stringify(asked)).toContain(
    "Shows the cube margins to finance, marketing, and to no other group. Publishing shows margins to marketing: ",
  );
  // The policy stays as it was until the person allows it.
  const margins = await readFile(join(t.repoDir, "model", "cubes", "margins.yml"), "utf8");
  expect(margins).not.toContain("group: marketing");
});

it("doesn't let someone who can't change the model draft who sees a cube", async () => {
  const t = await started(PRIYA, [runs("cube.access.draft", WIDER, "call-1")]);
  await t.agent.send(PRIYA, t.id, { text: "Show me the margins cube." });
  await t.agent.idle(PRIYA, t.id);
  expect(questionsIn(t.events)).toEqual([]);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: false }),
  );
});
