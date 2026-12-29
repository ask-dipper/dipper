// The records entered in a custom app's draft, before, during, and after its publish.
import { beforeEach, expect, it } from "bun:test";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import type { Context } from "../command.ts";
import { forgetOldRuns } from "../passes/retention.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { draftPublishApproval } from "./approvals.ts";

const fake = salesCube();
const app = "idea-board";
const owner = "omar@acme.com";
const table = (name: string) =>
  `name: ${name}\ncolumns:\n  - name: text\n    type: text\n    required: true\n`;
const DRAFT_COUNTS = [
  { table: "cards", count: 2 },
  { table: "notes", count: 1 },
];

let repo: DraftsRepo;
let customState: CustomAppStateStore;

const call = async (
  name: string,
  input: Record<string, unknown> = {},
  context: Partial<Context> = {},
  email = owner,
) => runCommand(name, { app, ...input }, { ...repo.as(email), customState, ...context });

const texts = async (name: string, from: Record<string, unknown> = {}) => {
  const found = await call("app.table.find", { table: name, ...from });
  return found.ok
    ? JSON.stringify(found.result)
        .match(/"text":"[^"]*"/g)
        ?.toSorted()
    : found.error;
};

async function fillDraft() {
  const cards = { table: "cards", draft: true, records: [{ text: "One" }, { text: "Two" }] };
  expect(await call("app.table.insert_many", cards)).toMatchObject({ ok: true });
  const note = { table: "notes", draft: true, record: { text: "Why" } };
  expect(await call("app.table.insert", note)).toMatchObject({ ok: true });
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  const created = await call("app.custom.create", {
    title: "Idea Board",
    capabilities: { tables: ["cards", "notes"] },
    files: {
      "src/App.tsx": "export default function App() { return <main>Ideas</main>; }\n",
      "tables/cards.yaml": table("cards"),
      "tables/notes.yaml": table("notes"),
    },
  });
  if (!created.ok) {
    throw new Error(created.error.message);
  }
});

it("counts the draft's records in Review, the check, and the question before a publish", async () => {
  const empty = await call("app.custom.check", { draft: true });
  expect(empty).toMatchObject({ ok: true });
  expect(empty).not.toHaveProperty("result.review.records");
  await fillDraft();
  const records = {
    firstPublish: true,
    tables: DRAFT_COUNTS,
    says: "This draft has 2 records in cards and 1 record in notes. Publishing copies them to the live app unless you choose to leave them out. Dipper keeps records you leave out for 30 days, so they can be restored.",
  };
  expect(await call("app.custom.check", { draft: true })).toMatchObject({
    result: { review: { records } },
  });
  expect(await call("app.draft.get")).toMatchObject({ result: { customReview: { records } } });
  const told = await draftPublishApproval("app.publish", { app })?.summary(
    { ...repo.as(owner), customState },
    app,
    1,
  );
  expect(told).toMatchObject({ described: null });
  expect(told?.summary).toEndWith(records.says);
});

it("copies the draft's records to the live app on a first publish", async () => {
  await fillDraft();
  const sent = await call("app.publish", { version: 1 });
  expect(sent).toMatchObject({ ok: true, result: { records: { copied: DRAFT_COUNTS, kept: [] } } });
  expect(sent).not.toHaveProperty("result.records.keptUntil");
  expect(await texts("cards")).toEqual(['"text":"One"', '"text":"Two"']);
  expect(await texts("notes")).toEqual(['"text":"Why"']);
});

it("keeps the records a person leaves out, to read and restore", async () => {
  await fillDraft();
  const sent = await call("app.publish", { version: 1, records: "keep" });
  expect(sent).toMatchObject({
    ok: true,
    result: { records: { copied: [], kept: DRAFT_COUNTS } },
  });
  expect(sent).toHaveProperty("result.records.keptUntil");
  expect(await texts("cards")).toBeUndefined();
  expect(await texts("cards", { kept: true })).toEqual(['"text":"One"', '"text":"Two"']);
  expect(await call("app.table.restore", { table: "cards" })).toEqual({
    ok: true,
    result: { app, table: "cards", restored: 2 },
  });
  expect(await texts("cards")).toEqual(['"text":"One"', '"text":"Two"']);
  expect(await call("app.table.restore", { table: "cards" })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await texts("notes", { kept: true })).toEqual(['"text":"Why"']);
});

it("shows kept records only to editors", async () => {
  await fillDraft();
  await call("app.publish", { version: 1, records: "keep" });
  await call("app.set", { visibility: "workspace" });
  const viewer = await call("app.table.find", { table: "cards", kept: true }, {}, "sam@acme.com");
  expect(viewer).toMatchObject({ ok: false, error: { code: "forbidden" } });
  const restore = await call("app.table.restore", { table: "cards" }, {}, "sam@acme.com");
  expect(restore).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await call("app.table.find", { table: "cards", kept: true, draft: true })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("never copies a later draft's records, but keeps them", async () => {
  await call("app.publish", { version: 1 });
  await call("app.custom.edit", {
    patches: [{ path: "src/App.tsx", find: "Ideas", replace: "New" }],
  });
  await fillDraft();
  const view = await call("app.draft.get");
  expect(view).toMatchObject({
    result: {
      customReview: {
        records: {
          firstPublish: false,
          says: "This draft has 2 records in cards and 1 record in notes. Publishing leaves them out of the live app and keeps them for 30 days, so they can be restored.",
        },
      },
    },
  });
  expect(await call("app.publish", { records: "copy" })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(await call("app.publish")).toMatchObject({
    ok: true,
    result: { records: { copied: [], kept: DRAFT_COUNTS } },
  });
  expect(await texts("cards")).toBeUndefined();
});

it.each([
  ["copy", {}],
  ["keep", { kept: true }],
] as const)("finishes an interrupted publish as the person chose: %s", async (records, from) => {
  await fillDraft();
  const settleDraft = async () => Promise.reject(new Error("Database unavailable."));
  const sent = await call(
    "app.publish",
    { version: 1, records },
    { customState: { ...customState, settleDraft } },
  );
  expect(sent).toHaveProperty(
    "result.warning",
    "Published, but the draft remains: Database unavailable.",
  );
  // The next editor who opens the app clears the draft.
  expect(await call("app.draft.get")).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await texts("cards", from)).toEqual(['"text":"One"', '"text":"Two"']);
});

it("moves no records when the publish itself is refused", async () => {
  await fillDraft();
  const drafts: AppDraftStore = { ...repo.drafts, update: async () => Promise.resolve(undefined) };
  expect(await call("app.publish", { version: 1 }, { drafts })).toMatchObject({ ok: false });
  expect(await customState.countRecords(app, "draft")).toEqual(DRAFT_COUNTS);
});

it("deletes kept records after 30 days", async () => {
  await fillDraft();
  await call("app.publish", { version: 1, records: "keep" });
  const forget = async (days: number) =>
    forgetOldRuns(
      {
        customState,
        work: { forget: async () => Promise.resolve(0) },
        routines: { forgetCopied: async () => Promise.resolve(0) },
      },
      new Date(repo.as(owner).now().getTime() + days * 24 * 60 * 60 * 1000),
    );
  expect(await forget(29)).toBe(0);
  expect(await forget(31)).toBe(3);
  expect(await texts("cards", { kept: true })).toBeUndefined();
});

it("inserts many records or none", async () => {
  const records = [{ text: "One" }, { txt: "Two" }];
  const sent = await call("app.table.insert_many", { table: "cards", draft: true, records });
  expect(sent).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(sent)).toContain("Record 2: ");
  expect(await customState.countRecords(app, "draft")).toEqual([]);
});
