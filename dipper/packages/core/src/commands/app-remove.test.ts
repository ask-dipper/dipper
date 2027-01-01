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
    const made = await repo.run("omar@acme.com", "app.create", {
      kind: "custom",
      app: "crm",
      title: "CRM",
      capabilities: { tables: ["notes"] },
      files: {
        "src/App.tsx": "export default function App() { return <main>CRM</main>; }\n",
        "tables/notes.yaml": NOTES,
      },
    });
    const published = await repo.run("omar@acme.com", "draft.publish", {
      kind: "app",
      name: "crm",
      version: 1,
    });
    if (!made.ok || !published.ok) {
      throw new Error("Setup publish failed");
    }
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

  it("points to draft.discard, which takes it off the list", async () => {
    expect(await removed(undefined, "the-map")).toMatchObject({
      ok: false,
      error: {
        code: "not_found",
        message: matching(/never published.*draft\.discard.*"kind":"app"/u),
      },
    });
    const discarded = await repo.run("omar@acme.com", "draft.discard", {
      kind: "app",
      name: "the-map",
    });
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
