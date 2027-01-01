// The records saved in a custom app's draft previews, which a publish or a discard deletes.
import { beforeEach, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const app = "idea-board";
const owner = "omar@acme.com";
const table = (name: string) =>
  `name: ${name}\ncolumns:\n  - name: text\n    type: text\n    required: true\n`;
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

const TWO = ['"text":"One"', '"text":"Two"'];
const EDIT = { patches: [{ path: "src/App.tsx", find: "Ideas", replace: "New" }] };
const unavailable = () => ({
  customState: {
    ...customState,
    clearDraftScope: async () => Promise.reject(new Error("Database unavailable.")),
  },
});

async function fillDraft() {
  const cards = { table: "cards", draft: true, records: [{ text: "One" }, { text: "Two" }] };
  expect(await call("app.table.insert_many", cards)).toMatchObject({ ok: true });
  const note = { table: "notes", draft: true, record: { text: "Why" } };
  expect(await call("app.table.insert", note)).toMatchObject({ ok: true });
}

async function create(email = owner) {
  const board = {
    title: "Idea Board",
    capabilities: { tables: ["cards", "notes"] },
    files: {
      "src/App.tsx": "export default function App() { return <main>Ideas</main>; }\n",
      "tables/cards.yaml": table("cards"),
      "tables/notes.yaml": table("notes"),
    },
  };
  const created = await call("app.custom.create", board, {}, email);
  if (!created.ok) {
    throw new Error(created.error.message);
  }
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  await create();
});

it("deletes the draft's records on a first publish, and copies none to the live app", async () => {
  await fillDraft();
  const sent = await call("app.publish", { version: 1 });
  expect(sent).toMatchObject({ ok: true });
  expect(sent).not.toHaveProperty("result.records");
  expect(await texts("cards")).toBeUndefined();
  // A later draft starts empty too.
  expect(await call("app.custom.edit", EDIT)).toMatchObject({ ok: true });
  expect(await texts("cards", { draft: true })).toBeUndefined();
});

it("leaves live records alone when a later draft is published or discarded", async () => {
  await call("app.publish", { version: 1 });
  await call("app.table.insert", { table: "cards", record: { text: "Real" } });
  for (const end of ["app.discard", "app.publish"]) {
    expect(await call("app.custom.edit", EDIT)).toMatchObject({ ok: true });
    await fillDraft();
    expect(await texts("cards", { draft: true })).toEqual(TWO);
    expect(await call(end)).toMatchObject({ ok: true });
    expect(await texts("cards")).toEqual(['"text":"Real"']);
  }
  expect(await call("app.custom.edit", { files: { "src/b.ts": "export {};\n" } })).toMatchObject({
    ok: true,
  });
  expect(await texts("cards", { draft: true })).toBeUndefined();
});

it("finishes an interrupted publish, and deletes the draft's records then", async () => {
  await fillDraft();
  const sent = await call("app.publish", { version: 1 }, unavailable());
  expect(sent).toHaveProperty(
    "result.warning",
    "Published, but the draft remains: Database unavailable.",
  );
  // The next editor who opens the app clears the draft.
  expect(await call("app.draft.get")).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await texts("cards")).toBeUndefined();
  const scope = { appId: app, scope: "draft", table: "cards" } as const;
  expect(await customState.countFound(scope)).toBe(0);
});

it("deletes no records when the publish itself is refused", async () => {
  await fillDraft();
  const drafts: AppDraftStore = { ...repo.drafts, update: async () => Promise.resolve(undefined) };
  expect(await call("app.publish", { version: 1 }, { drafts })).toMatchObject({ ok: false });
  expect(await texts("cards", { draft: true })).toEqual(TWO);
});

it("leaves nothing of a discarded draft for whoever next uses its ID", async () => {
  await fillDraft();
  const sort = { appId: app, scope: "draft", person: owner, key: "sort" } as const;
  await customState.setPreference(sort, "newest", "2026-12-01T10:00:00.000Z");
  expect(await call("app.discard", { version: 1 })).toEqual({ ok: true, result: { app } });
  expect(await customState.getPreference(sort)).toBeNull();
  await create("li@acme.com");
  const found = await call("app.table.find", { table: "cards", draft: true }, {}, "li@acme.com");
  expect(found).toMatchObject({ ok: true, result: { records: [], total: 0 } });
});

it("keeps the draft when its records can't be deleted", async () => {
  await fillDraft();
  const failed = await rejectionOf(call("app.discard", { version: 1 }, unavailable()));
  expect(failed.message).toBe("Database unavailable.");
  expect(await call("app.draft.get")).toMatchObject({ ok: true });
  expect(await texts("cards", { draft: true })).toEqual(TWO);
});

it("inserts many records or none", async () => {
  const records = [{ text: "One" }, { txt: "Two" }];
  const sent = await call("app.table.insert_many", { table: "cards", draft: true, records });
  expect(sent).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(sent)).toContain("Record 2: ");
  expect(await texts("cards", { draft: true })).toBeUndefined();
});
