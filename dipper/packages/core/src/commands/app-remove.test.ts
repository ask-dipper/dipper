// app.remove on a custom app that keeps rows in Dipper's database: the rows go with it, or Dipper
// says they don't.
import { beforeEach, describe, expect, it } from "bun:test";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const fake = salesCube();
let repo: DraftsRepo;

const NOTES = `name: notes
write: editors
columns:
  - { name: note, type: text, required: true }
`;

const removed = async (customState?: CustomAppStateStore, app = "crm") =>
  runCommand("app.remove", { app, confirm: true }, { ...repo.as("omar@acme.com"), customState });

describe("app.remove on an app with tables", () => {
  beforeEach(async () => {
    repo = await draftsRepo(fake.cube);
    const made = await repo.run("omar@acme.com", "app.custom.create", {
      app: "crm",
      title: "CRM",
      capabilities: { tables: ["notes"] },
      files: {
        "src/App.tsx": "export default function App() { return <main>CRM</main>; }\n",
        "tables/notes.yaml": NOTES,
      },
    });
    const published = await repo.run("omar@acme.com", "app.publish", { app: "crm", version: 1 });
    if (!made.ok || !published.ok) {
      throw new Error("Setup publish failed");
    }
  });

  it("refuses, and keeps the app, where the rows can't be reached", async () => {
    expect(await removed()).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(await repo.run("omar@acme.com", "app.get", { app: "crm" })).toMatchObject({ ok: true });
  });

  it("refuses a custom app that no longer declares what it stored there too", async () => {
    // Publishing keeps a table's file, and its rows, when the app stops declaring the table.
    await repo.run("omar@acme.com", "app.custom.create", {
      app: "past",
      title: "Past",
      capabilities: {},
      files: {
        "src/App.tsx": "export default function App() { return <main>Hi</main>; }\n",
        "tables/notes.yaml": NOTES,
      },
    });
    expect(
      await repo.run("omar@acme.com", "app.publish", { app: "past", version: 1 }),
    ).toMatchObject({ ok: true });
    expect(await removed(undefined, "past")).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });

  it("clears the rows with the app", async () => {
    const cleared: string[] = [];
    const store = memoryCustomState();
    const clearApp = async (id: string) => {
      cleared.push(id);
      await store.clearApp(id);
    };
    expect(await removed({ ...store, clearApp })).toMatchObject({
      ok: true,
      result: { app: "crm" },
    });
    expect(cleared).toEqual(["crm"]);
  });

  it("says when the rows are left behind", async () => {
    const clearApp = async () => Promise.reject(new Error("The database is away."));
    expect(await removed({ ...memoryCustomState(), clearApp })).toMatchObject({
      ok: true,
      result: { app: "crm", rowsLeft: matching(/The database is away\./u) },
    });
  });
});

describe("app.remove on an app that was never published", () => {
  beforeEach(async () => {
    repo = await draftsRepo(fake.cube);
    const made = await repo.run("omar@acme.com", "app.create", {
      app: "the-map",
      title: "The Map",
    });
    if (!made.ok) {
      throw new Error("Setup create failed");
    }
  });

  it("points to app.discard, which takes it off the list", async () => {
    expect(await removed(undefined, "the-map")).toMatchObject({
      ok: false,
      error: { code: "not_found", message: matching(/never published.*app\.discard/u) },
    });
    const discarded = await repo.run("omar@acme.com", "app.discard", { app: "the-map" });
    expect(discarded).toMatchObject({ ok: true });
    const listed = await repo.run("omar@acme.com", "app.list", {});
    expect(JSON.stringify(listed)).not.toContain("the-map");
  });

  it("doesn't reveal the draft to an editor who can't see it", async () => {
    const input = { app: "the-map", confirm: true };
    expect(await repo.run("li@acme.com", "app.remove", input)).toMatchObject({
      ok: false,
      error: { code: "not_found", message: "There is no app the-map." },
    });
  });
});
