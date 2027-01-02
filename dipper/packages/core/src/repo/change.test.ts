import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { applyRepoChanges } from "./change.ts";
import { fileAt, git } from "./git.ts";

const person = { email: "sam@acme.com" };

/** A repo with apps/old/app.yaml committed, and apps/new/app.yaml copied in but never committed. */
async function repoWithStray(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-change-"));
  await git(repoDir, ["init", "--quiet"]);
  for (const app of ["old", "new"]) {
    await mkdir(join(repoDir, "apps", app), { recursive: true });
    await writeFile(join(repoDir, "apps", app, "app.yaml"), "title: App\n");
  }
  const committed = [{ file: "apps/old/app.yaml", before: undefined, text: "title: App\n" }];
  await applyRepoChanges({ repoDir, person }, committed, "Add old", true, false);
  return repoDir;
}

const removal = (app: string) => ({
  file: `apps/${app}/app.yaml`,
  before: "title: App\n",
  text: undefined,
});

const messages = async (repoDir: string): Promise<string[]> =>
  (await git(repoDir, ["log", "--format=%s"])).trim().split("\n");

it.each([
  ["nobody added to git", false],
  ["somebody staged", true],
])("removes a file %s and never committed", async (_what, staged) => {
  const repoDir = await repoWithStray();
  if (staged) {
    await git(repoDir, ["add", "apps/new/app.yaml"]);
  }
  await applyRepoChanges({ repoDir, person }, [removal("new")], "Remove new", true, false);
  expect(await readdir(join(repoDir, "apps"))).toEqual(["old"]);
  expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
  const kept = "Keep apps/new/app.yaml before its removal";
  expect(await messages(repoDir)).toEqual(["Remove new", kept, "Add old"]);
  // Dipper says git keeps what it removes, so the file can be brought back.
  expect(await fileAt(repoDir, "HEAD~1", "apps/new/app.yaml")).toBe("title: App\n");
});

it("commits the removal of the files git has beside one it never had", async () => {
  const repoDir = await repoWithStray();
  const both = [removal("old"), removal("new")];
  await applyRepoChanges({ repoDir, person }, both, "Remove both", true, false);
  expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
  const kept = "Keep apps/new/app.yaml before its removal";
  expect(await messages(repoDir)).toEqual(["Remove both", kept, "Add old"]);
});

it("saves the first file of a repo git has no index for yet", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-change-"));
  await git(repoDir, ["init", "--quiet"]);
  const first = [{ file: "client.yaml", before: undefined, text: "sources: {}\n" }];
  await applyRepoChanges({ repoDir, person }, first, "Add client.yaml", true, true);
  expect(await messages(repoDir)).toEqual(["Add client.yaml"]);
  expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
});
