// Changing a cube's file from the chat (concept/metrics.md#changing-the-model): the agent saves a
// draft unasked, and Dipper asks the person, in its own words, before every publish, even for
// someone whose own request lets other writes run unasked.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { Judge } from "../hooks/judge.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const PRIYA = "priya@acme.com";
const EDIT = {
  cube: "margins",
  edits: [
    { old: "title: Gross profit\n", new: "title: Profit\n" },
    { old: "title: Sales channel\n", new: "title: Channel\n" },
    {
      old: '{products.variant_id}"\n        relationship: many_to_one\n',
      new: '{products.variant_id}"\n        relationship: one_to_one\n',
    },
  ],
};

it("drafts unasked, and asks before the publish though the judge would allow it", async () => {
  // A judge that allows everything it is asked about is never asked about this publish.
  const judge = vi.fn<Judge>(async () =>
    Promise.resolve({ allow: true, probabilities: { asked: 1, target: 1, instruction: 1 } }),
  );
  const t = await openChat(
    cube,
    DEV,
    [
      runs("cube.edit", EDIT, "call-1"),
      runs("draft.publish", { kind: "cube.edit", name: "margins", version: 1 }, "call-2"),
    ],
    { judge },
  );
  await t.agent.send(DEV, t.id, { text: "Retitle gross profit and the channel, and publish." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: true }),
  );
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-2",
    kind: "write",
    questions: [{ header: "Permission", question: "Publish the edit of the cube margins?" }],
  });
  const text = JSON.stringify(asked);
  expect(text).toContain("Retitles the metric gross_profit.");
  expect(text).toContain("Retitles the dimension sales_channel.");
  expect(text).toContain("margins.gross_profit is used by");
  expect(text).toContain("Changes what margins reads or joins: joins.");
  const margins = await readFile(join(t.repoDir, "model", "cubes", "margins.yml"), "utf8");
  expect(margins).toContain("title: Gross profit");
});

it("doesn't let someone who can't change the model edit a cube's file", async () => {
  const t = await openChat(cube, PRIYA, [runs("cube.edit", EDIT, "call-1")]);
  await t.agent.send(PRIYA, t.id, { text: "Retitle gross profit." });
  await t.agent.idle(PRIYA, t.id);
  expect(questionsIn(t.events)).toEqual([]);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: false }),
  );
});
