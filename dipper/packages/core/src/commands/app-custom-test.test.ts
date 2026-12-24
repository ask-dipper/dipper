// What a custom app's saved checks mean for Review and publishing. The browser runs themselves are
// covered in scripts/browser/custom-tests.stack.test.ts.
import { beforeEach, describe, expect, it } from "bun:test";
import type { CustomSavedCheck } from "@dipper/contracts";
import { readCustomPackage } from "../apps/custom/draft.ts";
import { packageHashOf } from "../apps/custom/files.ts";
import { storeOf } from "../drafts/store.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const app = "count-lab";
const owner = "omar@acme.com";
const unit = "tests/count.test.ts";
const replay = "tests/count.interaction.json";
const files = {
  "src/App.tsx": "export default function App() { return <button>Count</button> }",
  [unit]:
    'import { expect, test } from "@dipper/app-test";\ntest("adds", () => expect(2).toBe(2));',
  [replay]: JSON.stringify({ steps: [{ click: "Count", expect: { text: "Ready" } }] }),
};
let repo: DraftsRepo;

const passed = (path: string): CustomSavedCheck => ({
  path,
  status: "passed",
  live: false,
  problems: [],
});

/** Keeps a run on the draft as it is now, as app.custom.test does. */
async function ran(checks: CustomSavedCheck[], by = owner): Promise<void> {
  const context = repo.as(owner);
  const pkg = await readCustomPackage(context, app, true);
  const store = storeOf(context.checkRuns);
  await store.update(app, (await store.get(app)).version, {
    ranAt: "2026-11-18T14:00:00.000Z",
    by,
    packageHash: packageHashOf(pkg.app, pkg.files),
    checks,
  });
}

const publish = async (input: object = {}) => repo.run(owner, "app.publish", { app, ...input });
const containing = (text: string): unknown => expect.stringContaining(text);
const refused = (message: string) => ({
  ok: false,
  error: { code: "invalid_input", message: containing(message) },
});

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.custom.create", { app, title: "Count", files });
});

describe("publishing a custom app with saved checks", () => {
  it("needs a run on the exact version, and an edit needs another", async () => {
    expect(await publish()).toMatchObject(refused("haven't run on this version"));
    await ran([passed(replay), passed(unit)]);
    await repo.run(owner, "app.custom.edit", {
      app,
      files: { "src/App.tsx": "export default function App() { return <button>Add</button> }" },
    });
    expect(await publish()).toMatchObject(refused("haven't run on this version"));
    expect(await repo.run(owner, "app.draft.get", { app })).toMatchObject({
      ok: true,
      result: {
        customReview: { saved: { checks: [{ status: "not_run" }, { status: "not_run" }] } },
      },
    });
    await ran([passed(replay), passed(unit)]);
    expect(await publish()).toMatchObject({ ok: true });
  });

  it("refuses a failed check whatever the caller acknowledges", async () => {
    const problems = ["adds: Expected exactly 3, got 2."];
    await ran([passed(replay), { path: unit, status: "failed", live: false, problems }]);
    expect(await publish({ acknowledge: [unit] })).toMatchObject(refused("Expected exactly 3"));
    expect(await repo.run(owner, "app.custom.check", { app, draft: true })).toMatchObject({
      ok: true,
      result: { ok: false, problems: [expect.stringContaining(unit)] },
    });
  });

  it("asks for each live failure and each check that couldn't run", async () => {
    await ran([
      { path: replay, status: "failed", live: true, problems: ["No rows."] },
      { path: unit, status: "unavailable", live: false, problems: ["No browser."] },
    ]);
    expect(await publish()).toMatchObject(refused(`${replay} and ${unit}`));
    expect(await publish({ acknowledge: [replay] })).toMatchObject(refused(unit));
    expect(await publish({ acknowledge: [replay, unit] })).toMatchObject({ ok: true });
  });

  it("keeps what an interaction saw from an editor it didn't run as", async () => {
    const problems = ["Browser error: jo@example.com has no orders"];
    await ran(
      [{ path: replay, status: "failed", live: true, problems }, passed(unit)],
      "li@acme.com",
    );
    const draft = JSON.stringify(await repo.run(owner, "app.draft.get", { app }));
    expect(draft).toContain("li@acme.com");
    expect(draft).not.toContain("jo@example.com");
  });

  it("calls out a published check the draft removes or rewrites", async () => {
    await ran([passed(replay), passed(unit)]);
    expect(await publish()).toMatchObject({ ok: true });
    await repo.run(owner, "app.custom.edit", { app, files: { [unit]: null, [replay]: "{}" } });
    const draft = await repo.run(owner, "app.draft.get", { app });
    expect(JSON.stringify(draft)).toContain(`Removed ${unit}. Edited ${replay}.`);
  });
});

describe("app.custom.test", () => {
  it("records checks it can't run as unavailable, for the version it read", async () => {
    expect(await repo.run(owner, "app.custom.test", { app, version: 7 })).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await repo.run(owner, "app.custom.test", { app, version: 1 })).toMatchObject({
      ok: true,
      result: {
        version: 1,
        checks: [
          { path: replay, status: "unavailable" },
          { path: unit, status: "unavailable" },
        ],
      },
    });
    expect(await publish()).toMatchObject(refused("couldn't run"));
  });

  it("refuses viewers, broken drafts and apps with no saved checks", async () => {
    expect(await repo.run("sam@acme.com", "app.custom.test", { app })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    await repo.run(owner, "app.custom.edit", { app, files: { [replay]: "{" } });
    expect(await repo.run(owner, "app.custom.test", { app })).toMatchObject(
      refused("Fix the draft"),
    );
    await repo.run(owner, "app.custom.edit", { app, files: { [unit]: null, [replay]: null } });
    expect(await repo.run(owner, "app.custom.test", { app })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});
