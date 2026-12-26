// A single query in an app draft can keep a join in use (concept/metrics.md#joining-cubes).
import { beforeAll, expect, it } from "bun:test";
import { entriesOf, memoryAppDrafts } from "./apps/drafts/draft.ts";
import type { DraftBody } from "./apps/drafts/schema.ts";
import type { Context } from "./command.ts";
import { hashOf } from "./drafts/text-edit.ts";
import { CommandError } from "./errors.ts";
import { refuseUsedJoin } from "./model-uses.ts";
import { clientRepo, contextIn, SALES } from "./test/client-repo.ts";

let omar: Context;
beforeAll(async () => {
  omar = contextIn(await clientRepo(false), "omar@acme.com", {
    apiUrl: "http://127.0.0.1:1",
    secret: "test",
  });
});

const MADE = "2026-11-10T09:00:00.000Z";
const joined = SALES.replace("orders.cogs]", "orders.cogs], dimensions: [customers.country]");
const dataset = { measures: ["orders.count"], dimensions: ["customers.country"] };

async function joinConflict(changes: Partial<DraftBody>): Promise<string | undefined> {
  const draft: DraftBody = {
    app: "sales",
    base: { text: SALES, hash: hashOf(SALES) },
    entries: [],
    createdAt: MADE,
    createdBy: omar.person.email,
    updatedAt: MADE,
    ...changes,
  };
  const drafts = memoryAppDrafts();
  await drafts.update(draft.app, 0, draft);
  try {
    await refuseUsedJoin({ ...omar, drafts }, [], "orders", "customers");
    return undefined;
  } catch (error) {
    if (error instanceof CommandError && error.code === "conflict") {
      return error.message;
    }
    throw error;
  }
}

it("finds a query in the initial YAML, keeping a hidden draft's name private", async () => {
  const base = { text: joined.replace("id: sales", "id: unpublished"), hash: null };
  const conflict = await joinConflict({ app: "unpublished", base });
  expect(conflict).toContain("one app draft you can't open");
  expect(conflict).not.toContain("unpublished");
});

it("combines the original measures with dimensions added later", async () => {
  const entries = entriesOf(omar, [
    { op: "dataset.update", name: "totals", set: { dimensions: ["customers.country"] } },
  ]);
  expect(await joinConflict({ entries })).toContain("the draft of the app sales");
});

it("checks the restored version", async () => {
  const restore = {
    kind: "restore",
    id: "old",
    at: MADE,
    by: omar.person.email,
    text: joined,
    commit: "abc",
  } as const;
  expect(await joinConflict({ entries: [restore] })).toContain("the draft of the app sales");
});

it("checks a custom app's current YAML", async () => {
  const appYaml = joined.replace(
    /layout:[\s\S]*/,
    `layout: []
custom:
  version: 1
  runtime: v1
  entry: src/App.tsx
  capabilities: { datasets: [totals] }
`,
  );
  const custom = { appYaml, baseFilesHash: null, files: {}, changes: [] };
  expect(await joinConflict({ custom })).toContain("the draft of the app sales");
});

it("still checks the current query in a spreadsheet's warehouse tab", async () => {
  const workbook: DraftBody["workbook"] = {
    current: {
      hash: "before",
      book: {
        version: 1,
        revision: 2,
        sheets: [
          {
            kind: "warehouse",
            id: "orders",
            name: "Orders",
            cells: {},
            source: { dataset, layout: "flat" },
            placement: { rows: [], columns: [], preview: "a".repeat(64), refreshedAt: MADE },
          },
        ],
      },
    },
    changes: [],
  };
  expect(await joinConflict({ workbook })).toContain("the draft of the app sales");
});

it("allows separate queries on opposite sides of the join", async () => {
  const entries = entriesOf(omar, [
    { op: "dataset.add", name: "more", dataset: { measures: ["customers.count"] } },
  ]);
  expect(await joinConflict({ entries })).toBeUndefined();
});

it("ignores a joined dataset the draft has since removed", async () => {
  const entries = entriesOf(omar, [
    { op: "dataset.add", name: "more", dataset },
    { op: "dataset.remove", name: "more" },
  ]);
  expect(await joinConflict({ entries })).toBeUndefined();
});
