// Folders on the Apps page (concept/apps.md#folders): a name on each app, which moves with app.set,
// stays through a publish, goes with a copy, and shows only to people who see an app in it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AppSummary } from "@dipper/contracts";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { git } from "../repo/git.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const LI = "li@acme.com";
const ANA = "ana@acme.com";
const OMAR = "omar@acme.com";
const SAM = "sam@acme.com";
const FOLDER = "Monthly business review";

async function appsOf(repo: DraftsRepo, email: string): Promise<AppSummary[]> {
  const listed = await repo.run(email, "app.list", {});
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  return Value.Parse(Type.Array(AppSummary), listed.result);
}

/** The folder of each app the person's list holds. */
async function foldersOf(repo: DraftsRepo, email: string): Promise<Record<string, unknown>> {
  const apps = await appsOf(repo, email);
  return Object.fromEntries(apps.map(({ id, folder }) => [id, folder]));
}

const move = async (repo: DraftsRepo, folder: string | null) =>
  repo.run(LI, "app.set", { app: "sales", folder });

it("moves an app into a folder and out again, each in the app's file", async () => {
  const repo = await draftsRepo(fake.cube);
  const file = () => readFileSync(join(repo.repoDir, "apps/sales/app.yaml"), "utf8");
  expect(await move(repo, FOLDER)).toMatchObject({ ok: true, result: { folder: FOLDER } });
  expect(file()).toContain(`folder: ${FOLDER}\n`);
  expect(await foldersOf(repo, LI)).toMatchObject({ sales: FOLDER });
  expect((await move(repo, null)).ok).toBe(true);
  expect(file()).not.toContain("folder:");
});

it("shows a folder only to people who can see an app in it, with only those apps", async () => {
  const repo = await draftsRepo(fake.cube);
  await move(repo, FOLDER);
  // The app is finance's. Sam is in finance, and Ana, an editor, isn't.
  expect(await foldersOf(repo, SAM)).toEqual({ sales: FOLDER });
  expect(await foldersOf(repo, ANA)).toEqual({});

  await repo.run(LI, "app.copy", { from: "sales", app: "open", title: "Open to all" });
  // Marketing can't see costs, so the app they are to share leaves them out.
  await repo.run(LI, "app.edit", {
    app: "open",
    ops: [
      { op: "component.remove", id: "margin" },
      { op: "dataset.update", name: "totals", set: { measures: ["orders.count"] } },
    ],
  });
  await repo.run(LI, "app.publish", { app: "open" });
  const shared = await repo.run(LI, "app.set", { app: "open", visibility: "workspace" });
  expect(shared.ok).toBe(true);
  expect(await foldersOf(repo, ANA)).toEqual({ open: FOLDER });
});

it("lets no viewer move an app, and no editor move one they can't see", async () => {
  const repo = await draftsRepo(fake.cube);
  const input = { app: "sales", folder: "Mine" };
  expect(await repo.run(SAM, "app.set", input)).toMatchObject({ error: { code: "forbidden" } });
  expect(await repo.run(ANA, "app.set", input)).toMatchObject({ error: { code: "not_found" } });
});

it("refuses a folder with no name", async () => {
  const repo = await draftsRepo(fake.cube);
  expect(await move(repo, " ")).toMatchObject({ ok: false, error: { code: "invalid_input" } });
});

it("lists the same folder, icon, color and description on a copy before and after publish", async () => {
  const repo = await draftsRepo(fake.cube);
  const details = {
    folder: FOLDER,
    description: "How many orders we received.",
    icon: "shopping-cart",
    color: "sky",
  };
  expect((await repo.run(LI, "app.set", { app: "sales", ...details })).ok).toBe(true);
  const copy = { app: "november", title: "November" };
  expect((await repo.run(LI, "app.copy", { from: "sales", ...copy })).ok).toBe(true);
  const summary = {
    id: copy.app,
    title: copy.title,
    ...details,
    groups: [],
    visibility: "restricted",
  };
  const findCopy = async () => (await appsOf(repo, LI)).find(({ id }) => id === copy.app);
  expect(await findCopy()).toMatchObject({ ...summary, draft: { published: false } });
  expect(await foldersOf(repo, SAM)).toEqual({ sales: FOLDER });
  expect((await repo.run(LI, "app.publish", { app: copy.app })).ok).toBe(true);
  expect(await findCopy()).toMatchObject(summary);
  expect(await foldersOf(repo, LI)).toMatchObject({ sales: FOLDER, november: FOLDER });
});

it("keeps a move made while a draft was open when the draft is published", async () => {
  const repo = await draftsRepo(fake.cube);
  await repo.run(LI, "app.edit", {
    app: "sales",
    ops: [{ op: "component.update", id: "orders", set: { title: "All orders" } }],
  });
  await move(repo, FOLDER);
  expect((await repo.run(LI, "app.publish", { app: "sales" })).ok).toBe(true);
  expect(await foldersOf(repo, LI)).toMatchObject({ sales: FOLDER });
});

describe("app.folder.rename", () => {
  const RENAME = { folder: FOLDER, to: "Reviews" };

  it("renames every app in the folder in one commit, those the editor can't see too", async () => {
    const repo = await draftsRepo(fake.cube);
    await move(repo, FOLDER);
    // Ana makes an app of her own in the folder, restricted to her and admins.
    await repo.run(ANA, "app.create", { app: "ads", title: "Ads" });
    await repo.run(ANA, "app.publish", { app: "ads" });
    expect((await repo.run(ANA, "app.set", { app: "ads", folder: FOLDER })).ok).toBe(true);
    await repo.run(LI, "app.copy", { from: "sales", app: "november", title: "November" });
    const before = await git(repo.repoDir, ["rev-list", "--count", "HEAD"]);

    expect(await repo.run(LI, "app.folder.rename", RENAME)).toMatchObject({
      ok: true,
      result: { folder: "Reviews", apps: ["sales", "november"] },
    });
    expect(await foldersOf(repo, LI)).toEqual({ sales: "Reviews", november: "Reviews" });
    expect(await foldersOf(repo, ANA)).toEqual({ ads: "Reviews" });
    const after = await git(repo.repoDir, ["rev-list", "--count", "HEAD"]);
    expect(Number(after) - Number(before)).toBe(1);
    // The draft publishes into the folder's new name.
    expect((await repo.run(LI, "app.publish", { app: "november" })).ok).toBe(true);
    expect(await foldersOf(repo, LI)).toMatchObject({ november: "Reviews" });
  });

  it("takes in a locked app and an archived one", async () => {
    const repo = await draftsRepo(fake.cube);
    await move(repo, FOLDER);
    await repo.run(LI, "app.copy", { from: "sales", app: "old", title: "Old" });
    await repo.run(LI, "app.publish", { app: "old" });
    await repo.run(LI, "app.set", { app: "old", archived: true });
    await repo.run(LI, "app.set", { app: "sales", locked: true });
    expect((await repo.run(OMAR, "app.folder.rename", RENAME)).ok).toBe(true);
    await repo.run(LI, "app.set", { app: "old", archived: false });
    expect(await foldersOf(repo, LI)).toEqual({ sales: "Reviews", old: "Reviews" });
  });

  it("refuses a viewer, a folder the person can't see, and a name that is taken", async () => {
    const repo = await draftsRepo(fake.cube);
    await move(repo, FOLDER);
    const rename = async (email: string, input: object) =>
      repo.run(email, "app.folder.rename", input);
    expect(await rename(SAM, RENAME)).toMatchObject({ error: { code: "forbidden" } });
    expect(await rename(ANA, RENAME)).toMatchObject({ error: { code: "not_found" } });
    await repo.run(LI, "app.copy", { from: "sales", app: "other", title: "Other" });
    await repo.run(LI, "app.publish", { app: "other" });
    await repo.run(LI, "app.set", { app: "other", folder: "reviews" });
    expect(await rename(LI, RENAME)).toMatchObject({ error: { code: "conflict" } });
    expect(await foldersOf(repo, LI)).toEqual({ sales: FOLDER, other: "reviews" });
    // Only its capitals change.
    expect((await rename(LI, { folder: "reviews", to: "Reviews" })).ok).toBe(true);
    expect(await foldersOf(repo, LI)).toMatchObject({ other: "Reviews" });
  });
});
