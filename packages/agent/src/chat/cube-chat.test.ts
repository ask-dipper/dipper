// Adding a cube from the chat (concept/metrics.md#adding-a-cube): the agent reads the mart and
// saves a draft unasked, and Dipper asks the person, in its own words, before the draft is
// published.
import { existsSync } from "node:fs";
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

/** A second cube on Acme's products mart, for marketing. */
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

const run = runs;
const questions = questionsIn;
const started = async (email: string, responses: FauxResponseStep[]) =>
  openChat(cube, email, responses);

it("reads the mart and drafts unasked, refuses a publish with no version, and asks before one with it", async () => {
  const t = await started(DEV, [
    run("mart.get", { mart: "dim_products" }, "call-1"),
    run("cube.draft", CATALOG, "call-2"),
    run("draft.publish", { kind: "cube", name: "catalog" }, "call-3"),
    run("draft.publish", { kind: "cube", name: "catalog", version: 1 }, "call-4"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Add a catalog cube for marketing and publish it." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questions(t.events)).toHaveLength(1);
  });
  for (const callId of ["call-1", "call-2"]) {
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", callId, ok: true }),
    );
  }
  expect(questions(t.events)).toEqual<unknown>([
    expect.objectContaining({
      id: "write-call-4",
      kind: "write",
      questions: [
        {
          header: "Permission",
          question: "Publish the cube catalog?",
          options: [
            {
              label: "Allow",
              description:
                'Adds the cube "Catalog" on the dbt mart dim_products, for marketing to query, with 1 metric and 1 dimension. One row per variant Acme sells. Takes effect straight away.',
            },
            { label: "Don't allow", description: "Don't run it." },
          ],
        },
      ],
    }),
  ]);
  // Nothing is in the model until the person allows it.
  expect(existsSync(join(t.repoDir, "model", "cubes", "catalog.yml"))).toBe(false);
});

it("doesn't let someone who can't add cubes read a mart or draft one", async () => {
  const t = await started(PRIYA, [
    run("mart.get", { mart: "dim_products" }, "call-1"),
    run("cube.draft", CATALOG, "call-2"),
  ]);
  await t.agent.send(PRIYA, t.id, { text: "Add a catalog cube." });
  await t.agent.idle(PRIYA, t.id);
  expect(questions(t.events)).toEqual([]);
  for (const callId of ["call-1", "call-2"]) {
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", callId, ok: false }),
    );
  }
});

it("asks before it changes a cube's icon, and changes nothing until the person allows it", async () => {
  const t = await started(DEV, [
    run("cube.change", { cube: "orders", icon: "warehouse" }, "call-1"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Give the orders cube a warehouse icon." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questions(t.events)).toHaveLength(1);
  });
  expect(questions(t.events)).toEqual<unknown>([
    expect.objectContaining({
      id: "write-call-1",
      kind: "write",
      questions: [
        expect.objectContaining({
          question: "Change the cube orders?",
          options: [
            {
              label: "Allow",
              description: 'With icon "warehouse". Takes effect straight away.',
            },
            { label: "Don't allow", description: "Don't run it." },
          ],
        }),
      ],
    }),
  ]);
  expect(await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8")).not.toContain(
    "warehouse",
  );
});
