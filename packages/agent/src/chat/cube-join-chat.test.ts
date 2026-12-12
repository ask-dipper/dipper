// Joining cubes from the chat (concept/metrics.md#joining-cubes): the preview runs unasked, and
// Dipper asks the person before the agent's cube.join.add or cube.join.remove runs.
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const JOIN = { cube: "orders", to: "coverage" };

it("asks before it adds a join, naming both cubes", async () => {
  const t = await openChat(cube, DEV, [runs("cube.join.add", JOIN, "call-1")]);
  await t.agent.send(DEV, t.id, { text: "Join orders to coverage." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-1",
    kind: "write",
    questions: [{ header: "Permission", question: "Add a join from the cube orders?" }],
  });
  expect(JSON.stringify(asked)).toContain("coverage");
});

it("asks before it removes a join, and previews one unasked", async () => {
  const t = await openChat(cube, DEV, [
    runs("cube.join.preview", JOIN, "call-1"),
    runs("cube.join.remove", JOIN, "call-2"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Remove the join from orders to coverage." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]).toMatchObject({
    id: "write-call-2",
    questions: [{ question: "Remove a join from the cube orders?" }],
  });
});
