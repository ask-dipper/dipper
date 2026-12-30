// The records entered in a custom app's draft once it is discarded (concept/custom-apps.md): kept for
// 30 days, for the people who could use the draft, whether or not the app was ever published.
import { beforeEach, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { removeSummary } from "./approvals.ts";

const fake = salesCube();
const app = "idea-board";
const [OWNER, EDITOR, ADMIN] = ["omar@acme.com", "li@acme.com", "maya@acme.com"] as const;
const COUNTS = [
  { table: "cards", count: 2 },
  { table: "notes", count: 1 },
];
const HELD = "This draft has 2 records in cards and 1 record in notes.";
const table = (name: string, more = "") =>
  `name: ${name}\ncolumns:\n  - name: text\n    type: text\n    required: true\n${more}`;
const FILES = {
  "src/App.tsx": "export default function App() { return <main>Ideas</main>; }\n",
  "tables/cards.yaml": table("cards"),
  "tables/notes.yaml": table("notes"),
};
const NEW_APP = {
  title: "Idea Board",
  capabilities: { tables: ["cards", "notes"] },
  files: FILES,
};
const EDIT = { patches: [{ path: "src/App.tsx", find: "Ideas", replace: "New" }] };

let repo: DraftsRepo;
let customState: CustomAppStateStore;

const call = async (
  name: string,
  input: Record<string, unknown> = {},
  email: string = OWNER,
  context: Partial<Context> = {},
) => runCommand(name, { app, ...input }, { ...repo.as(email), customState, ...context });

/** The text of each record found, or why none could be read. */
async function texts(name: string, from: Record<string, unknown>, email: string = OWNER) {
  const found = await call("app.table.find", { table: name, ...from }, email);
  return found.ok
    ? [...JSON.stringify(found.result).matchAll(/"text":"([^"]*)"/g)]
        .map(([, text]) => text)
        .toSorted((a = "", b = "") => a.localeCompare(b))
    : found.error.code;
}

async function ok(name: string, input: Record<string, unknown> = {}, email: string = OWNER) {
  const done = await call(name, input, email);
  if (!done.ok) {
    throw new Error(done.error.message);
  }
  return done.result;
}

async function fillDraft() {
  const cards = { table: "cards", draft: true, records: [{ text: "One" }, { text: "Two" }] };
  await ok("app.table.insert_many", cards);
  await ok("app.table.insert", { table: "notes", draft: true, record: { text: "Why" } });
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  await ok("app.custom.create", NEW_APP);
});

it("says what becomes of the records before a discard, and in its result", async () => {
  expect(await ok("app.draft.get")).not.toHaveProperty("discard");
  await fillDraft();
  const says = `${HELD} Discarding keeps them for 30 days. The app's owner or an admin can restore them to a new draft with the ID ${app}.`;
  expect(await ok("app.draft.get")).toMatchObject({ discard: { tables: COUNTS, says } });
  const as = { ...repo.as(OWNER), customState };
  const asked = await removeSummary(as, "app.discard", { app, version: 1 });
  expect(asked).toStartWith("Throws away these changes: ");
  expect(asked).toEndWith(says);
  // A restore leaves the draft's records where they are.
  const restore = { app, version: 1, commit: "abc1234", replace: true };
  expect(await removeSummary(as, "app.restore_version", restore)).not.toContain("records");

  const at = repo.as(OWNER).now().getTime();
  const keptUntil = new Date(at + 30 * 24 * 60 * 60 * 1000).toISOString();
  const result = await ok("app.discard", { version: 1 });
  expect(result).toMatchObject({ app, records: { kept: COUNTS, keptUntil } });
  expect(JSON.stringify(result)).toContain("Dipper keeps 2 records in cards and 1 record in notes");
});

it("says nothing of records when the draft holds none", async () => {
  expect(await ok("app.discard", { version: 1 })).toEqual({ app });
});

it("restores a published app's discarded records to the live app", async () => {
  await ok("app.publish", { version: 1 });
  await ok("app.set", { visibility: "workspace" });
  await ok("app.custom.edit", EDIT);
  await fillDraft();
  expect(await ok("app.draft.get")).toMatchObject({
    discard: { says: `${HELD} Discarding keeps them for 30 days, so they can be restored.` },
  });
  await ok("app.discard");
  expect(await texts("cards", {})).toEqual([]);
  // Any editor who can open the app could use its draft, so they can use what it held.
  expect(await texts("cards", { kept: true }, EDITOR)).toEqual(["One", "Two"]);
  expect(await texts("cards", { kept: true }, "sam@acme.com")).toBe("forbidden");
  expect(await ok("app.table.restore", { table: "cards" }, EDITOR)).toMatchObject({ restored: 2 });
  expect(await texts("cards", {})).toEqual(["One", "Two"]);
  expect(await texts("notes", { kept: true })).toEqual(["Why"]);
});

it("restores records of a table only the discarded draft had, to a draft that has it", async () => {
  await ok("app.publish", { version: 1 });
  const extra = {
    capabilities: { tables: ["cards", "notes", "votes"] },
    files: { "tables/votes.yaml": table("votes") },
  };
  await ok("app.custom.edit", extra);
  await ok("app.table.insert", { table: "votes", draft: true, record: { text: "Yes" } });
  await ok("app.discard");
  expect(await texts("votes", { kept: true })).toEqual(["Yes"]);
  expect(await call("app.table.restore", { table: "votes" })).toMatchObject({ ok: false });
  await ok("app.custom.edit", extra);
  await ok("app.table.restore", { table: "votes", draft: true });
  expect(await texts("votes", { draft: true })).toEqual(["Yes"]);
});

it("restores the records of an app that was never published to a new draft of the same ID", async () => {
  await fillDraft();
  await ok("app.discard", { version: 1 });
  expect(await texts("cards", { kept: true })).toEqual(["One", "Two"]);
  // Whoever has only the ID learns which tables there are.
  const wrong = await call("app.table.find", { table: "card", kept: true });
  expect(JSON.stringify(wrong)).toContain("are in cards and notes, not card.");
  const early = await call("app.table.restore", { table: "cards" });
  expect(JSON.stringify(early)).toContain("create the app again with app.custom.create");

  await ok("app.custom.create", NEW_APP);
  expect(await texts("cards", { draft: true })).toEqual([]);
  expect(await ok("app.table.restore", { table: "cards", draft: true })).toEqual({
    app,
    table: "cards",
    restored: 2,
  });
  expect(await texts("cards", { draft: true })).toEqual(["One", "Two"]);
  // As records entered in it, the first publish takes them along.
  await ok("app.publish");
  expect(await texts("cards", {})).toEqual(["One", "Two"]);
  // What wasn't restored can still go to the live app.
  await ok("app.table.restore", { table: "notes" });
  expect(await texts("notes", {})).toEqual(["Why"]);
});

it("never shows them to someone else who takes the ID", async () => {
  await fillDraft();
  await ok("app.discard", { version: 1 });
  expect(await texts("cards", { kept: true }, EDITOR)).toBe("not_found");

  await ok("app.custom.create", NEW_APP, EDITOR);
  expect(await texts("cards", { kept: true }, EDITOR)).toBe("not_found");
  const restore = { table: "cards", draft: true };
  expect(await call("app.table.restore", restore, EDITOR)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  await ok("app.publish", {}, EDITOR);
  expect(await texts("cards", { kept: true }, EDITOR)).toEqual([]);

  // The owner and admins still have them, even once the other app is deleted.
  await ok("app.remove", { confirm: true }, EDITOR);
  expect(await texts("cards", { kept: true })).toEqual(["One", "Two"]);
  expect(await texts("cards", { kept: true }, ADMIN)).toEqual(["One", "Two"]);
});

it("never shows them to whoever is given the owner's address next, only to admins", async () => {
  await fillDraft();
  await ok("app.discard", { version: 1 });
  for (const op of [
    { op: "person.remove", email: OWNER },
    { op: "person.add", email: OWNER, role: "editor" },
  ]) {
    const as = { ...repo.as(ADMIN), customState };
    expect(await runCommand("access.edit", { ops: [op] }, as)).toMatchObject({ ok: true });
  }
  expect(await texts("cards", { kept: true })).toBe("not_found");
  await ok("app.custom.create", NEW_APP);
  expect(await call("app.table.restore", { table: "cards", draft: true })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  await ok("app.discard", { version: 3 });

  expect(await texts("cards", { kept: true }, ADMIN)).toEqual(["One", "Two"]);
  await ok("app.custom.create", NEW_APP, ADMIN);
  await ok("app.table.restore", { table: "cards", draft: true }, ADMIN);
  expect(await texts("cards", { draft: true }, ADMIN)).toEqual(["One", "Two"]);
});

it("restores nothing when a record doesn't fit the table as it is now", async () => {
  await fillDraft();
  await ok("app.discard", { version: 1 });
  const stricter = table("cards", "  - name: size\n    type: integer\n    required: true\n");
  await ok("app.custom.create", { ...NEW_APP, files: { ...FILES, "tables/cards.yaml": stricter } });
  const refused = await call("app.table.restore", { table: "cards", draft: true });
  expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(refused)).toContain("Nothing was restored");
  expect(await texts("cards", { kept: true })).toEqual(["One", "Two"]);
});

it("keeps the draft when its records can't be set aside", async () => {
  await fillDraft();
  const settleDraft = async () => Promise.reject(new Error("Database unavailable."));
  const broken = { customState: { ...customState, settleDraft } };
  const failed = await rejectionOf(call("app.discard", { version: 1 }, OWNER, broken));
  expect(failed.message).toBe("Database unavailable.");
  expect(await ok("app.draft.get")).toMatchObject({ discard: { tables: COUNTS } });
  expect(await texts("cards", { draft: true })).toEqual(["One", "Two"]);
});
