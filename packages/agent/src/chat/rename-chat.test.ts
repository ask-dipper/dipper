// Renaming a metric or a cube from the chat (concept/metrics.md#renaming-one, #renaming-a-cube):
// Dipper asks the person before the agent's rename runs, and nothing changes until they allow it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const RENAME = { kind: "metric", name: "orders.count", to: "orders_placed" };

it("asks before it renames a metric, with the new name, and changes nothing until allowed", async () => {
  const t = await openChat(cube, DEV, [runs("model.rename", RENAME, "call-1")]);
  await t.agent.send(DEV, t.id, { text: "Rename orders.count to orders_placed." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-1",
    kind: "write",
    questions: [{ header: "Permission", question: "Rename the metric orders.count?" }],
  });
  expect(JSON.stringify(asked)).toContain("orders_placed");
  const orders = await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8");
  expect(orders).not.toContain("orders_placed");
});

it("asks before it renames a cube, and changes nothing until allowed", async () => {
  const rename = { kind: "cube", name: "orders", to: "purchases" };
  const t = await openChat(cube, DEV, [runs("model.rename", rename, "call-1")]);
  await t.agent.send(DEV, t.id, { text: "Rename the orders cube to purchases." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-1",
    kind: "write",
    questions: [{ header: "Permission", question: "Rename the cube orders?" }],
  });
  expect(JSON.stringify(asked)).toContain("purchases");
  const orders = await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8");
  expect(orders).toContain("- name: orders");
});
