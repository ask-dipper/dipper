import { expect, it } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();
const editor = "li@acme.com";

it("returns the saved hub even when another hub has an unreadable app file", async () => {
  const repo = await draftsRepo(fake.cube);
  const folder = join(repo.repoDir, "hubs");
  await mkdir(folder);
  await writeFile(join(folder, "other.yaml"), "id: other\ntitle: Other\napps: [broken]\n");
  await mkdir(join(repo.repoDir, "apps", "broken", "app.yaml"), { recursive: true });

  const hub = { id: "weekly", title: "Weekly", apps: ["sales"] };
  const saved = await repo.run(editor, "hub.save", hub);
  expect(await readFile(join(folder, "weekly.yaml"), "utf8")).toContain("title: Weekly");
  expect(saved).toMatchObject({ ok: true, result: { ...hub, filters: [], can: { edit: true } } });
});
