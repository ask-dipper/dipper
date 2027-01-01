// End-to-end command tests for custom app lifecycle (concept/custom-apps.md):
// create, edit, get, check, publish (atomic commit), additive migrations, locked access,
// history, data-preserving code restore, discard, and remove.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it } from "bun:test";
import { restoreCustomVersion } from "../apps/custom/draft.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import { CustomPackageView } from "../apps/custom/schema.ts";
import { runCommand } from "../registry.ts";
import { commitFiles, git } from "../repo/git.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { failed } from "../test/client-repo.ts";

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

async function draftFiles(app: string): Promise<CustomPackageView["files"]> {
  const read = await repo.run("omar@acme.com", "app.custom.get", { app, draft: true });
  if (!read.ok) {
    throw new Error(read.error.message);
  }
  return Value.Parse(CustomPackageView, read.result).files;
}

describe("app.custom.create, edit, get, and check", () => {
  it("keeps JSX punctuation in a starter title, uses @dipper/app-sdk, and passes app.custom.check", async () => {
    const title = 'Sales < 30 days {region} "East"';
    const app = "title-lab";
    await repo.run("omar@acme.com", "app.custom.create", { app, title });
    const source = (await draftFiles(app))["src/App.tsx"];
    expect(source).toContain(`{${JSON.stringify(title)}}`);
    expect(source).toContain('from "@dipper/app-sdk"');
    expect(source).toContain("dipper.user.current()");
    expect(await repo.run("omar@acme.com", "app.custom.check", { app, draft: true })).toMatchObject(
      { ok: true, result: { ok: true, problems: [] } },
    );
  });

  it("keeps the supplied files for a plain JavaScript entry without adding a starter", async () => {
    const app = "revenue";
    const entry = "src/main.js";
    const files = { [entry]: "export default function App() { return null; }" };
    const owner = "omar@acme.com";
    expect(
      (await repo.run(owner, "app.custom.create", { app, title: "Revenue", entry, files })).ok,
    ).toBe(true);
    expect(await draftFiles(app)).toEqual(files);
  });

  it("finds @dipper/app-sdk and dipper.query in docs.search and reads custom-app-sdk", async () => {
    const byPkg = await repo.run("sam@acme.com", "docs.search", { query: "@dipper/app-sdk" });
    expect(JSON.stringify(byPkg)).toContain('"name":"custom-app-sdk"');
    const byMethod = await repo.run("sam@acme.com", "docs.search", { query: "dipper.query" });
    expect(JSON.stringify(byMethod)).toContain('"name":"custom-app-sdk"');
    const doc = await repo.run("sam@acme.com", "docs.get", { name: "custom-app-sdk" });
    expect(doc).toMatchObject({ ok: true, result: { name: "custom-app-sdk" } });
  });

  it("records a file an app makes for whoever can open the app, and only for a custom app", async () => {
    await createAndPublishCrm();
    const file = async (person: string, input: object) =>
      runCommand("export.browser", { app: "retention-crm", rows: 3, ...input }, repo.as(person));
    const owner = repo.as("omar@acme.com");
    expect(
      await runCommand("export.browser", { app: "retention-crm", rows: 3 }, owner),
    ).toMatchObject({ ok: true });
    const logged = (await owner.audit?.list({})) ?? [];
    expect(logged.filter(({ command }) => command === "export.browser")).toMatchObject([
      {
        person: "omar@acme.com",
        outcome: "done",
        metadata: { part: "app", variant: "published", reportedRows: 3 },
      },
    ]);
    await repo.run("ana@acme.com", "app.custom.create", { app: "margin-lab", title: "Margin" });
    expect(await file("ana@acme.com", { app: "margin-lab", draft: true })).toMatchObject({
      ok: true,
    });
    for (const [person, input] of [
      ["li@acme.com", { app: "margin-lab", draft: true }],
      ["omar@acme.com", { app: "sales" }],
      ["omar@acme.com", { rows: 10_001 }],
      ["omar@acme.com", { name: "secret.csv" }],
      ["sam@acme.com", {}],
    ] as const) {
      expect(await file(person, input)).toMatchObject({ ok: false });
    }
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

  it("adds, replaces and removes named datasets while keeping the others", async () => {
    const app = "sales-mix";
    const count = { measures: ["orders.count"] };
    const costs = { measures: ["orders.cogs"] };
    await repo.run("omar@acme.com", "app.custom.create", {
      app,
      title: "Sales mix",
      datasets: { total: count, detail: { ...count, limit: 10 }, retired: costs },
    });

    const edited = await repo.run("omar@acme.com", "app.custom.edit", {
      app,
      version: 1,
      datasets: { detail: costs, retired: null, recent: { ...count, limit: 5 } },
    });
    expect(edited).toMatchObject({ ok: true, result: { version: 2, problems: [] } });
    expect(edited).toHaveProperty("result.app.datasets", {
      total: count,
      detail: costs,
      recent: { ...count, limit: 5 },
    });
  });

  it("removes the last dataset only when its capability is removed too", async () => {
    await createAndPublishCrm();
    const edit = { app: "retention-crm", version: 0, datasets: { directory: null } };
    expect(await repo.run("omar@acme.com", "app.custom.edit", edit)).toEqual(
      failed(
        "invalid_input",
        "Custom app capability dataset directory isn't declared in datasets.",
      ),
    );

    const edited = await repo.run("omar@acme.com", "app.custom.edit", {
      ...edit,
      capabilities: { preferences: true, tables: ["notes"], actions: ["app.create"] },
    });
    expect(edited).toMatchObject({ ok: true, result: { problems: [] } });
    expect(edited).not.toHaveProperty("result.app.datasets");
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

  it("keeps the original draft when any patch fails, including after an earlier edit", async () => {
    const app = "patch-lab";
    const path = "src/App.tsx";
    const files = { [path]: "export default function App() { return <div>foo foo bar</div>; }" };
    await repo.run("omar@acme.com", "app.custom.create", { app, title: "Patch Lab", files });
    const patch = { path, find: "bar", replace: "baz" };
    const edit = async (input: Record<string, unknown>) =>
      repo.run("omar@acme.com", "app.custom.edit", { app, ...input });
    const invalid = (reason: string) => {
      const message: unknown = expect.stringContaining(reason);
      return { ok: false, error: { code: "invalid_input", message } };
    };
    expect(await edit({ files: { [path]: null }, patches: [patch] })).toMatchObject(
      invalid("file does not exist"),
    );
    expect(await edit({ patches: [patch, patch] })).toMatchObject(invalid("app.custom.get"));
    const repeated = { path, find: "foo", replace: "qux" };
    expect(await edit({ patches: [repeated] })).toMatchObject(invalid("matched 2 times"));
    const read = async () => repo.run("omar@acme.com", "app.custom.get", { app, draft: true });
    expect(await read()).toMatchObject({ ok: true, result: { files } });

    const patched = await edit({ version: 1, patches: [{ ...repeated, all: true }, patch] });
    expect(patched).toMatchObject({ ok: true, result: { version: 2 } });
    expect(await read()).toMatchObject({
      ok: true,
      result: {
        files: { [path]: "export default function App() { return <div>qux qux baz</div>; }" },
      },
    });
  });

  it("reports not_found from app.draft.get after publish and distinguishes closed, open, and stale draft versions", async () => {
    await createAndPublishCrm();
    expect(await repo.run("omar@acme.com", "app.draft.get", { app: "retention-crm" })).toEqual(
      failed("not_found", "Retention CRM has no draft."),
    );
    const closed = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      version: 1,
      files: { "src/App.tsx": APP_V2_TSX },
    });
    expect(closed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(closed)).toContain("no open draft of retention-crm");
    expect(JSON.stringify(closed)).toContain("version: 0");

    const started = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      version: 0,
      files: { "src/App.tsx": APP_V2_TSX },
    });
    expect(started.ok).toBe(true);
    const currentVersion =
      started.ok &&
      typeof started.result === "object" &&
      started.result !== null &&
      "version" in started.result &&
      typeof started.result.version === "number"
        ? started.result.version
        : -1;
    expect(currentVersion).toBeGreaterThan(0);

    const zeroWhenOpen = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      version: 0,
      files: { "src/App.tsx": APP_V1_TSX },
    });
    expect(zeroWhenOpen).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(zeroWhenOpen)).toContain(
      `already has an open draft (version ${String(currentVersion)})`,
    );

    const stale = await repo.run("omar@acme.com", "app.custom.edit", {
      app: "retention-crm",
      version: currentVersion + 5,
      files: { "src/App.tsx": APP_V1_TSX },
    });
    expect(stale).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(stale)).toContain(
      `Expected version ${String(currentVersion + 5)}, current version is ${String(currentVersion)}`,
    );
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

  it("preserves a lock and a new column published while a restore reads history", async () => {
    await createAndPublishCrm();
    const app = "retention-crm";
    const manifest = `apps/${app}/app.yaml`;
    const table = `apps/${app}/tables/notes.yaml`;
    const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
    const text = await readFile(join(repo.repoDir, manifest), "utf8");
    let reads = 0;
    const drafts = {
      ...repo.drafts,
      get: async (id: string) => {
        // The first open checks who can restore. The next reads again under the write lock.
        reads += 1;
        if (reads === 2) {
          await writeFile(join(repo.repoDir, manifest), `${text}\nlocked: true\n`);
          await writeFile(join(repo.repoDir, table), NOTES_V2);
          await commitFiles(repo.repoDir, [manifest, table], {
            author: "omar@acme.com",
            message: "Lock the app and add a column",
          });
        }
        return repo.drafts.get(id);
      },
    };
    const context = { ...repo.as("omar@acme.com"), drafts };
    const restored = await restoreCustomVersion(context, app, commit, false);
    expect(restored).toMatchObject({ app: { locked: true }, problems: [] });
    const result = await repo.run("omar@acme.com", "app.publish", {
      app,
      version: restored.version,
    });
    expect(result.ok).toBe(true);
    expect(await readFile(join(repo.repoDir, table), "utf8")).toContain("stage");
  });

  it.each(["published", "earlier"])(
    "refuses a restore if the %s table definition cannot be read",
    async (which) => {
      await createAndPublishCrm();
      const app = "retention-crm";
      const owner = "omar@acme.com";
      const table = `apps/${app}/tables/notes.yaml`;
      const writeTable = async (text: string) => {
        await writeFile(join(repo.repoDir, table), text);
        await commitFiles(repo.repoDir, [table], { author: owner, message: "Update notes" });
      };
      if (which === "earlier") {
        await writeTable("name: notes\ncolumns: [\n");
      }
      const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
      await writeTable(which === "earlier" ? NOTES_V2 : "name: notes\ncolumns: [\n");
      const restored = await repo.run(owner, "version.restore", { kind: "app", name: app, commit });
      expect(restored).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      expect(restored).toHaveProperty(
        "error.message",
        expect.stringContaining("tables/notes.yaml"),
      );
      expect((await repo.drafts.get(app)).draft).toBeUndefined();
    },
  );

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
    const history = await repo.run("omar@acme.com", "version.list", {
      kind: "app",
      name: "retention-crm",
    });
    expect(history.ok).toBe(true);
    if (!history.ok || !Value.Check(Commits, history.result)) {
      throw new Error("Expected commits from version.list");
    }
    expect(history.result.length).toBe(2);
    const v1Commit = history.result[1]?.commit;
    if (v1Commit === undefined) {
      throw new Error("Expected v1 commit");
    }

    // Restore code to v1: src/App.tsx reverts to v1, wholesale is removed from capabilities.tables,
    // AND tables/wholesale.yaml + notes.stage column are preserved!
    const restored = await repo.run("omar@acme.com", "version.restore", {
      kind: "app",
      name: "retention-crm",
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
    await commitFiles(repo.repoDir, [file], {
      author: "dev@acme.com",
      message: "External custom app edit",
    });

    const res = await repo.run("omar@acme.com", "app.publish", { app: "retention-crm" });
    expect(res).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(res).toHaveProperty("error.message", expect.stringContaining("changed outside"));
  });

  it("removes all custom app files atomically via app.remove", async () => {
    await createAndPublishCrm();
    const removed = await runCommand(
      "app.remove",
      { app: "retention-crm", confirm: true },
      { ...repo.as("omar@acme.com"), customState: memoryCustomState() },
    );
    expect(removed).toEqual({ ok: true, result: { app: "retention-crm" } });
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/app.yaml"))).toBe(false);
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/src/App.tsx"))).toBe(false);
    expect(existsSync(join(repo.repoDir, "apps/retention-crm/tables/notes.yaml"))).toBe(false);
  });
});
