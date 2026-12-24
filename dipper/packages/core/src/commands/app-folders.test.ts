// Folders on the Apps page (concept/apps.md#folders): a name on each app, which moves with app.set,
// stays through a publish, goes with a copy, and shows only to people who see an app in it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AppSummary } from "@dipper/contracts";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const LI = "li@acme.com";
const ANA = "ana@acme.com";
const SAM = "sam@acme.com";
const FOLDER = "Monthly business review";

/** The folder of each app the person's list holds. */
async function foldersOf(repo: DraftsRepo, email: string): Promise<Record<string, unknown>> {
  const listed = await repo.run(email, "app.list", {});
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  const apps = Value.Parse(Type.Array(AppSummary), listed.result);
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

it("keeps the folder on a copy, as a draft and once it is published", async () => {
  const repo = await draftsRepo(fake.cube);
  await move(repo, FOLDER);
  await repo.run(LI, "app.copy", { from: "sales", app: "november", title: "November" });
  expect(await foldersOf(repo, LI)).toMatchObject({ sales: FOLDER, november: FOLDER });
  expect((await repo.run(LI, "app.publish", { app: "november" })).ok).toBe(true);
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
