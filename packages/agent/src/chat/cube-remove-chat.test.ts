// Removing a cube from the chat (concept/metrics.md#removing-a-cube): Dipper asks the person
// before the agent's cube.remove runs, and nothing goes until they allow it.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const PRIYA = "priya@acme.com";

it("asks before it removes a cube, and removes nothing until the person allows it", async () => {
  const t = await openChat(cube, DEV, [runs("cube.remove", { cube: "coverage" }, "call-1")]);
  await t.agent.send(DEV, t.id, { text: "Remove the coverage cube." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]).toMatchObject({
    id: "write-call-1",
    kind: "write",
    questions: [{ header: "Permission", question: "Remove the cube coverage?" }],
  });
  expect((await stat(join(t.repoDir, "model", "cubes", "coverage.yml"))).isFile()).toBe(true);
});

it("doesn't let someone who can't change the model remove a cube", async () => {
  const t = await openChat(cube, PRIYA, [runs("cube.remove", { cube: "coverage" }, "call-1")]);
  await t.agent.send(PRIYA, t.id, { text: "Remove the coverage cube." });
  await t.agent.idle(PRIYA, t.id);
  expect(questionsIn(t.events)).toEqual([]);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: false }),
  );
});
