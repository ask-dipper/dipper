// publish_cube_drafts across kinds: a cube's draft and a join to it asked about in one question,
// and the calls kept for the person's answer in the order given.
import type { Message } from "@earendil-works/pi-ai";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { answerAfter, calls, questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";

const CATALOG = {
  mart: "dim_products",
  title: "Catalog",
  description: "One row per variant Acme sells.",
  dimensions: [{ column: "product_type", title: "Catalog type", type: "string" }],
  metrics: [
    {
      title: "Variants listed",
      description: "Variants in the catalog.",
      type: "count",
      format: "number",
      better: "higher",
    },
  ],
  groups: ["marketing"],
};

const changes = [
  { kind: "cube", name: "catalog", version: 1 },
  { kind: "cube.join", cube: "orders", to: "coverage" },
];

it("asks once about a cube's draft and a join, and makes neither when declined", async () => {
  const seen: Message[][] = [];
  const t = await openChat(cube, DEV, [
    runs("cube.draft", CATALOG, "draft"),
    calls("publish_cube_drafts", { drafts: changes }, "batch"),
    answerAfter(seen),
  ]);
  await t.agent.send(DEV, t.id, {
    text: "Publish the catalog cube and join orders to coverage.",
  });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [asked] = questionsIn(t.events);
  const [question] = asked?.questions ?? [];
  expect(question?.question).toBe("Make these 2 cube edits?");
  expect(question?.options[0]?.description).toMatch(/Catalog[\s\S]*Join orders to coverage/);
  await t.agent.answer(DEV, t.id, "write-batch", [{ question: 0, picked: ["Don't allow"] }]);
  await t.agent.idle(DEV, t.id);
  const note = JSON.stringify((seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
  expect(note).toContain("draft.publish with");
  expect(note).toContain(String.raw`cube.join.add with {\"cube\":\"orders\",\"to\":\"coverage\"}`);
});

it("refuses the same join listed twice", async () => {
  const join = { kind: "cube.join", cube: "orders", to: "coverage" };
  const t = await openChat(cube, DEV, [
    calls("publish_cube_drafts", { drafts: [join, join] }, "twice"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Join orders to coverage." });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "twice", ok: false }),
  );
  expect(questionsIn(t.events)).toHaveLength(0);
});

it("refuses an edit of a cube's file, which is asked about on its own", async () => {
  const edit = { kind: "cube.edit", name: "orders", version: 1 };
  const t = await openChat(cube, DEV, [
    calls(
      "publish_cube_drafts",
      { drafts: [edit, { kind: "cube.join", cube: "orders", to: "coverage" }] },
      "edit",
    ),
  ]);
  await t.agent.send(DEV, t.id, { text: "Publish the edit and the join." });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "edit", ok: false }),
  );
  expect(questionsIn(t.events)).toHaveLength(0);
});

it("does not ask about a dbt model with no draft", async () => {
  const t = await openChat(cube, DEV, [
    calls(
      "publish_cube_drafts",
      {
        drafts: [
          { kind: "dbt", name: "fct_missing", version: 1 },
          { kind: "dbt.seed", name: "missing_seed", version: 1 },
        ],
      },
      "missing",
    ),
  ]);
  await t.agent.send(DEV, t.id, { text: "Publish both dbt drafts." });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "missing", ok: false }),
  );
  expect(questionsIn(t.events)).toHaveLength(0);
});
