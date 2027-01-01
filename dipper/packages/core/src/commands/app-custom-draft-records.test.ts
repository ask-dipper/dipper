// The records saved in a custom app's draft previews, which a publish or a discard deletes.
import { beforeEach, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { namingApp, draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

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
) =>
  runCommand(
    name,
    { ...namingApp(name, app), ...input },
    { ...repo.as(email), customState, ...context },
  );

const texts = async (name: string, from: Record<string, unknown> = {}) => {
  const found = await call("app.table.find", { table: name, ...from });
  return found.ok
    ? JSON.stringify(found.result)
        .match(/"text":"[^"]*"/g)
        ?.toSorted()
    : found.error;
};

const TWO = ['"text":"One"', '"text":"Two"'];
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
    kind: "custom",
    title: "Idea Board",
    capabilities: { tables: ["cards", "notes"] },
    files: {
      "src/App.tsx": "export default function App() { return <main>Ideas</main>; }\n",
      "tables/cards.yaml": table("cards"),
      "tables/notes.yaml": table("notes"),
    },
  };
  const created = await call("app.create", board, {}, email);
  if (!created.ok) {
    throw new Error(created.error.message);
  }
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  await create();
});

it("finishes an interrupted publish, and deletes the draft's records then", async () => {
  await fillDraft();
  const sent = await call("draft.publish", { version: 1 }, unavailable());
  expect(sent).toHaveProperty(
    "result.warning",
    "Published, but the draft remains: Database unavailable.",
  );
  // The next editor who opens the app clears the draft.
  expect(await call("draft.get")).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await texts("cards")).toBeUndefined();
  const scope = { appId: app, scope: "draft", table: "cards" } as const;
  expect(await customState.countFound(scope)).toBe(0);
});

it("deletes no records when the publish itself is refused", async () => {
  await fillDraft();
  const drafts: AppDraftStore = { ...repo.drafts, update: async () => Promise.resolve(undefined) };
  expect(await call("draft.publish", { version: 1 }, { drafts })).toMatchObject({ ok: false });
  expect(await texts("cards", { draft: true })).toEqual(TWO);
});

it("keeps the draft when its records can't be deleted", async () => {
  await fillDraft();
  const failed = await rejectionOf(call("draft.discard", { version: 1 }, unavailable()));
  expect(failed.message).toBe("Database unavailable.");
  expect(await call("draft.get")).toMatchObject({ ok: true });
  expect(await texts("cards", { draft: true })).toEqual(TWO);
});

it("inserts many records or none", async () => {
  const records = [{ text: "One" }, { txt: "Two" }];
  const sent = await call("app.table.insert_many", { table: "cards", draft: true, records });
  expect(sent).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(sent)).toContain("Record 2: ");
  expect(await texts("cards", { draft: true })).toBeUndefined();
});
