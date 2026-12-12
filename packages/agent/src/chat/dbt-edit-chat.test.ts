// Changing a dbt model's files from the chat (concept/data-stack.md#changing-dbt-models): the
// agent reads with dbt.get and saves a draft with dbt.edit unasked, and Dipper asks the person
// before draft.publish (kind 'dbt'), even when the judge would allow it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const PRIYA = "priya@acme.com";
const EDIT = {
  model: "fct_sales",
  sql: [
    {
      old: "        signed_quantity as quantity,\n",
      new: "        signed_quantity as quantity, -- unit count\n",
    },
  ],
};

it("drafts with dbt.get and dbt.edit unasked, and asks before draft.publish (kind dbt)", async () => {
  const t = await openChat(cube, DEV, [
    runs("dbt.get", { model: "fct_sales" }, "call-1"),
    runs("dbt.edit", EDIT, "call-2"),
    runs("draft.publish", { kind: "dbt", name: "fct_sales", version: 1 }, "call-3"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Add a comment to quantity in fct_sales and publish." });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: true }),
  );
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-2", ok: true }),
  );
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [asked] = questionsIn(t.events);
  expect(asked).toMatchObject({
    id: "write-call-3",
    kind: "write",
    questions: [{ header: "Permission", question: "Publish the dbt model fct_sales?" }],
  });
  const sql = await readFile(
    join(t.repoDir, "transform", "models", "marts", "shopify_sales", "fct_sales.sql"),
    "utf8",
  );
  expect(sql).not.toContain("-- unit count");
});

it("doesn't let someone who isn't a developer edit a dbt model's files", async () => {
  const t = await openChat(cube, PRIYA, [runs("dbt.edit", EDIT, "call-1")]);
  await t.agent.send(PRIYA, t.id, { text: "Add a comment to fct_sales." });
  await t.agent.idle(PRIYA, t.id);
  expect(questionsIn(t.events)).toEqual([]);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: false }),
  );
});
