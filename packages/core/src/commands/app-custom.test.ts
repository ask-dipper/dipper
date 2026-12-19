// End-to-end command tests for custom app lifecycle (concept/custom-apps.md):
// create, edit, get, check, publish (atomic commit), additive migrations, locked access,
// history, data-preserving code restore, discard, and remove.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it } from "bun:test";
import { commitFile, git } from "../repo/git.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { failed } from "./client-repo.ts";

const Commits = Type.Array(Type.Object({ commit: Type.String(), message: Type.String() }));

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
});

const NOTES_V1 = `name: notes
description: Customer notes
keyedBy: customer_id
columns:
  - name: customer_id
    type: text
    required: true
  - name: body
    type: text
    required: true
`;

const NOTES_V2 = `name: notes
description: Customer notes
keyedBy: customer_id
columns:
  - name: customer_id
    type: text
    required: true
  - name: body
    type: text
    required: true
  - name: stage
    type: text
    default: outreach
`;

const WHOLESALE_V2 = `name: wholesale
description: Wholesale pipeline accounts
keyedBy: account_id
columns:
  - name: account_id
    type: text
    required: true
  - name: stage
    type: text
    default: awaiting_samples
`;

const APP_V1_TSX = `import { useState } from "react";
export default function App() {
  const [tab] = useState("directory");
  return <div>Retention CRM v1 ({tab})</div>;
}
`;

const APP_V2_TSX = `import { useState } from "react";
export default function App() {
  const [tab] = useState("wholesale");
  return <div>Retention CRM v2 ({tab})</div>;
}
`;

async function createAndPublishCrm(): Promise<void> {
  const created = await repo.run("omar@acme.com", "app.custom.create", {
    app: "retention-crm",
    title: "Retention CRM",
    datasets: { directory: { measures: ["orders.count"] } },
    capabilities: {
      datasets: ["directory"],
      preferences: true,
      tables: ["notes"],
      actions: ["app.create"],
    },
    files: {
      "src/App.tsx": APP_V1_TSX,
      "tables/notes.yaml": NOTES_V1,
    },
  });
  expect(created.ok).toBe(true);
  const published = await repo.run("omar@acme.com", "app.publish", {
    app: "retention-crm",
    version: 1,
  });
  expect(published.ok).toBe(true);
}

describe("app.custom.create, edit, get, and check", () => {
  it("keeps JSX punctuation in a starter title as literal text", async () => {
    const title = 'Sales < 30 days {region} "East"';
    const app = "title-lab";
    await repo.run("omar@acme.com", "app.custom.create", { app, title });
    const pkg = await repo.run("omar@acme.com", "app.custom.get", { app, draft: true });
    const Starter = Type.Object({
      result: Type.Object({ files: Type.Object({ "src/App.tsx": Type.String() }) }),
    });
    expect(Value.Parse(Starter, pkg).result.files["src/App.tsx"]).toContain(
      `{${JSON.stringify(title)}}`,
    );
  });

  it("creates a private custom app draft visible only to owner and admins until shared", async () => {
    const created = await repo.run("ana@acme.com", "app.custom.create", {
      app: "margin-lab",
      title: "BFCM Margin Lab",
    });
    expect(created).toMatchObject({
      ok: true,
      result: {
        id: "margin-lab",
        published: false,
        path: "/apps/margin-lab",
        app: {
          title: "BFCM Margin Lab",
          owner: "ana@acme.com",
          custom: { version: 1, runtime: "v1", entry: "src/App.tsx" },
        },
        next: { command: "app.draft.get", input: { app: "margin-lab" } },
      },
    });

    // Owner and admin see it in app.list with customRuntime; other editors and viewers do not.
    const ownerList = await repo.run("ana@acme.com", "app.list", {});
    expect(ownerList).toMatchObject({
      ok: true,
      result: [{ id: "margin-lab", customRuntime: "v1", draft: { published: false } }],
    });
    expect(await repo.run("maya@acme.com", "app.draft.get", { app: "margin-lab" })).toMatchObject({
      ok: true,
    });
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "margin-lab" })).toEqual(
      failed("not_found", "There is no app margin-lab."),
    );
    expect(
      await repo.run("sam@acme.com", "app.custom.create", { app: "viewer-app", title: "Nope" }),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("edits files and capabilities in draft, runs static and Cube checks, and respects draft version", async () => {
    await repo.run("omar@acme.com", "app.custom.create", {
      app: "crm",
      title: "CRM",
    });
    const edited = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "crm",
      version: 1,
      summary: "Add customer notes table and directory dataset",
      datasets: { directory: { measures: ["orders.count"] } },
      capabilities: { datasets: ["directory"], tables: ["notes"] },
      files: { "src/App.tsx": APP_V1_TSX, "tables/notes.yaml": NOTES_V1 },
    });
    expect(edited).toMatchObject({
      ok: true,
      result: {
        version: 2,
        problems: [],
        customReview: {
          capabilities: { hasAdditions: true, tables: { added: ["notes"] } },
          migrations: { ok: true },
        },
      },
    });

    // Stale version fails with conflict.
    const stale = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "crm",
      version: 1,
      files: { "src/App.tsx": APP_V2_TSX },
    });
    expect(stale).toMatchObject({ ok: false, error: { code: "conflict" } });

    // Read package files from draft and run full check including Cube.
    const pkg = await repo.run("omar@acme.com", "app.custom.get", { app: "crm", draft: true });
    expect(pkg).toMatchObject({
      ok: true,
      result: {
        draft: true,
        files: { "src/App.tsx": APP_V1_TSX, "tables/notes.yaml": NOTES_V1 },
      },
    });
    const checked = await repo.run("omar@acme.com", "app.custom.check", {
      app: "crm",
      draft: true,
    });
    expect(checked).toMatchObject({ ok: true, result: { ok: true, problems: [] } });
  });
});

describe("custom app publish, migrations, lock, history, and data-preserving restore", () => {
  it("publishes atomically in one git commit and enforces lock permissions", async () => {
    await createAndPublishCrm();
    // Share with finance so Li (editor in finance) can see it.
    await repo.run("omar@acme.com", "app.set", {
      app: "retention-crm",
      visibility: "restricted",
      groups: ["finance"],
    });
    expect(await readFile(join(repo.repoDir, "apps/retention-crm/src/App.tsx"), "utf8")).toBe(
      APP_V1_TSX,
    );
    expect(await git(repo.repoDir, ["status", "--porcelain"])).toBe("");

    // Any editor who can see it can edit and publish while unlocked.
    const liEdit = await repo.run("li@acme.com", "app.custom.edit", {
      app: "retention-crm",
      summary: "Update copy",
      files: { "src/App.tsx": APP_V2_TSX },
    });
    expect(liEdit.ok).toBe(true);
    await repo.run("li@acme.com", "app.discard", { app: "retention-crm" });

    // Lock the app: non-owner editor Li can no longer edit, owner Omar and admin Maya still can.
    await repo.run("omar@acme.com", "app.set", { app: "retention-crm", locked: true });
    const blocked = await repo.run("li@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": APP_V2_TSX },
    });
    expect(blocked).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const adminAllowed = await repo.run("maya@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": APP_V2_TSX },
    });
    expect(adminAllowed.ok).toBe(true);
  });

  it("refuses unsafe code and destructive table migrations on publish", async () => {
    await createAndPublishCrm();
    // Unsafe browser pattern fails publish.
    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: {
        "src/App.tsx": `export default function App() { return <div>{document.cookie}</div>; }`,
      },
    });
    const unsafePublish = await repo.run("omar@acme.com", "app.publish", { app: "retention-crm" });
    expect(unsafePublish).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    await repo.run("omar@acme.com", "app.discard", { app: "retention-crm" });

    // Destructive table drop fails publish.
    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      capabilities: { datasets: ["directory"], preferences: true, tables: [] },
      files: { "tables/notes.yaml": null },
    });
    const destructivePublish = await repo.run("omar@acme.com", "app.publish", {
      app: "retention-crm",
    });
    expect(destructivePublish).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(destructivePublish).toHaveProperty("error.message", expect.stringContaining("notes"));
  });

  it("publishes additive v2 and restores v1 code while preserving v2 tables and columns", async () => {
    await createAndPublishCrm();

    // Publish additive v2 with new wholesale table + new stage column on notes.
    const v2Edit = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      summary: "Add wholesale kanban board",
      capabilities: {
        datasets: ["directory"],
        preferences: true,
        tables: ["notes", "wholesale"],
        actions: ["app.create"],
      },
      files: {
        "src/App.tsx": APP_V2_TSX,
        "tables/notes.yaml": NOTES_V2,
        "tables/wholesale.yaml": WHOLESALE_V2,
      },
    });
    expect(v2Edit).toMatchObject({
      ok: true,
      result: {
        problems: [],
        customReview: {
          capabilities: { tables: { added: ["wholesale"], unchanged: ["notes"] } },
          migrations: { ok: true },
        },
      },
    });
    const v2Published = await repo.run("omar@acme.com", "app.publish", { app: "retention-crm" });
    expect(v2Published.ok).toBe(true);

    // History lists both v2 and v1 commits.
    const history = await repo.run("omar@acme.com", "app.history", { app: "retention-crm" });
    expect(history.ok).toBe(true);
    if (!history.ok || !Value.Check(Commits, history.result)) {
      throw new Error("Expected commits from app.history");
    }
    expect(history.result.length).toBe(2);
    const v1Commit = history.result[1]?.commit;
    if (v1Commit === undefined) {
      throw new Error("Expected v1 commit");
    }

    // Restore code to v1: src/App.tsx reverts to v1, wholesale is removed from capabilities.tables,
    // AND tables/wholesale.yaml + notes.stage column are preserved!
    const restored = await repo.run("omar@acme.com", "app.restore_version", {
      app: "retention-crm",
      commit: v1Commit,
    });
    expect(restored).toMatchObject({
      ok: true,
      result: {
        problems: [],
        customReview: {
          capabilities: { tables: { removed: ["wholesale"], unchanged: ["notes"] } },
          migrations: { ok: true },
        },
      },
    });

    const publishRollback = await repo.run("omar@acme.com", "app.publish", {
      app: "retention-crm",
    });
    expect(publishRollback.ok).toBe(true);
    expect(await readFile(join(repo.repoDir, "apps/retention-crm/src/App.tsx"), "utf8")).toBe(
      APP_V1_TSX,
    );
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/tables/wholesale.yaml"))).toBe(true);
    const notesAfter = await readFile(
      join(repo.repoDir, "apps/retention-crm/tables/notes.yaml"),
      "utf8",
    );
    expect(notesAfter).toContain("stage");
  });

  it("refuses to publish a drifted custom draft when published files changed outside the draft", async () => {
    await createAndPublishCrm();
    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      files: { "src/App.tsx": APP_V2_TSX },
    });
    const file = "apps/retention-crm/src/App.tsx";
    await writeFile(
      join(repo.repoDir, file),
      "export default function App() { return <main>External Git edit</main>; }\n",
      "utf8",
    );
    await commitFile(repo.repoDir, file, {
      author: "dev@acme.com",
      message: "External custom app edit",
    });

    const res = await repo.run("omar@acme.com", "app.publish", { app: "retention-crm" });
    expect(res).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(res).toHaveProperty("error.message", expect.stringContaining("changed outside"));
  });

  it("removes all custom app files atomically via app.remove", async () => {
    await createAndPublishCrm();
    const removed = await repo.run("omar@acme.com", "app.remove", {
      app: "retention-crm",
      confirm: true,
    });
    expect(removed).toEqual({ ok: true, result: { app: "retention-crm" } });
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/app.yaml"))).toBe(false);
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/src/App.tsx"))).toBe(false);
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/tables/notes.yaml"))).toBe(false);
  });
});
