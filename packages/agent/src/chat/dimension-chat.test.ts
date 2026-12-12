// Changing a dimension from the chat (concept/metrics.md#adding-a-dimension): the agent reads the
// dimension and saves a draft unasked, and Dipper asks the person, in its own words, before the
// draft is published.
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

/** The orders cube's date, read as a timestamp. */
const ORDERED = {
  cube: "orders",
  name: "ordered_at",
  title: "Ordered at",
  type: "time",
  sql: "CAST(ordered_at AS TIMESTAMP)",
};

const started = async (email: string, responses: FauxResponseStep[]) =>
  openChat(cube, email, responses);

it("reads and drafts unasked, refuses a publish with no version, and asks before one with it", async () => {
  const t = await started(DEV, [
    runs("cube.get", { cube: "orders" }, "call-1"),
    runs("dimension.draft", ORDERED, "call-2"),
    runs("draft.publish", { kind: "dimension", name: "orders.ordered_at" }, "call-3"),
    runs("draft.publish", { kind: "dimension", name: "orders.ordered_at", version: 1 }, "call-4"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Read the order date as a timestamp and publish it." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  for (const callId of ["call-1", "call-2"]) {
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", callId, ok: true }),
    );
  }
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-4",
    kind: "write",
    questions: [{ header: "Permission", question: "Publish the dimension orders.ordered_at?" }],
  });
  const allowing = JSON.stringify(asked);
  expect(allowing).toContain('Changes the dimension \\"Ordered at\\" in orders, which ');
  expect(allowing).toContain("Reads CAST(ordered_at AS TIMESTAMP) as a time.");
  expect(allowing).toContain(
    "orders.ordered_at is the date the cube's metrics are counted by, so publishing moves which day every metric of orders counts a row on.",
  );
  // Nothing is in the model until the person allows it.
  const orders = await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8");
  expect(orders).not.toContain("CAST(ordered_at AS TIMESTAMP)");
});

it("doesn't let someone who can't change the model read or draft a dimension", async () => {
  const t = await started(PRIYA, [
    runs("cube.get", { cube: "orders" }, "call-1"),
    runs("dimension.draft", ORDERED, "call-2"),
  ]);
  await t.agent.send(PRIYA, t.id, { text: "Change the order date." });
  await t.agent.idle(PRIYA, t.id);
  expect(questionsIn(t.events)).toEqual([]);
  for (const callId of ["call-1", "call-2"]) {
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", callId, ok: false }),
    );
  }
});
