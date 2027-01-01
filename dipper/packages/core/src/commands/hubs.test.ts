import { expect, it } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { headAt } from "../repo/head.ts";
import { readTabsFor } from "../hubs/tabs.ts";
import { commitAll, SALES } from "../test/client-repo.ts";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();
const editor = "li@acme.com";

it("judges existing and proposed tabs from the same files for just this check", async () => {
  const repo = await draftsRepo(fake.cube);
  const li = repo.as(editor);
  const read = readTabsFor(li);
  const original = await read(["sales"]);
  expect(original.open.has("sales")).toBe(true);
  const file = join(repo.repoDir, "apps", "sales", "app.yaml");
  await writeFile(file, "broken: true");
  const proposed = await read([{ app: "sales" }, "missing"]);
  expect(proposed.open.get("sales")).toBe(original.open.get("sales"));
  expect(proposed.unseen).toEqual(["missing"]);
  const fresh = await readTabsFor(li)(["sales", "missing"]);
  expect(fresh.unseen).toEqual(["sales", "missing"]);
  expect([...fresh.hidden]).toEqual(["sales"]);
});

it("keeps private tabs in place but never offers one for editing or restoring", async () => {
  const repo = await draftsRepo(fake.cube);
  const file = join(repo.repoDir, "hubs", "weekly.yaml");
  await mkdir(join(repo.repoDir, "hubs"));
  await mkdir(join(repo.repoDir, "apps", "ads"));
  const ads = SALES.replace("id: sales", "id: ads")
    .replace("li@", "ana@")
    .replace("[finance]", "[marketing]");
  await writeFile(join(repo.repoDir, "apps", "ads", "app.yaml"), ads);
  await writeFile(file, "id: weekly\ntitle: Weekly\napps: [ads, sales]\n");
  await commitAll(repo.repoDir, "Two tabs");

  const ask = { hub: "weekly" };
  const named = { kind: "hub", name: "weekly" };
  expect(await repo.run(editor, "hub.get", ask)).toMatchObject({
    result: { apps: ["sales"], hidden: 1, tabs: [{ app: "sales" }] },
  });
  const changed = { id: "weekly", title: "Monday", apps: ["sales"] };
  for (const id of ["ads", "missing"]) {
    expect(await repo.run(editor, "hub.save", { ...changed, apps: [id] })).toMatchObject({
      error: { code: "invalid_input", message: `There is no app ${id}.` },
    });
  }
  expect(
    await repo.run(editor, "hub.save", { ...changed, filters: { days: { type: "number" } } }),
  ).toMatchObject({
    error: {
      code: "invalid_input",
      message:
        "The hub holds 1 app you can't see, so its filters keep their names, types, and order. You can change their defaults and options.",
    },
  });
  expect(await repo.run(editor, "hub.save", changed)).toMatchObject({ result: changed });
  expect(await repo.run("maya@acme.com", "hub.get", ask)).toMatchObject({
    result: { apps: ["ads", "sales"], hidden: 0 },
  });
  expect(await repo.run(editor, "version.list", named)).toMatchObject({ result: [] });
});

it("requires an active tab but keeps accessible archived apps in the editor's list", async () => {
  const repo = await draftsRepo(fake.cube);
  await mkdir(join(repo.repoDir, "apps", "old"));
  await writeFile(
    join(repo.repoDir, "apps", "old", "app.yaml"),
    SALES.replace("id: sales", "id: old"),
  );
  expect(await repo.run(editor, "app.set", { app: "old", archived: true })).toMatchObject({
    ok: true,
  });
  const hub = { id: "weekly", title: "Weekly", apps: ["sales", "old"] };
  expect(await repo.run(editor, "hub.save", { ...hub, apps: ["old"] })).toMatchObject({
    error: {
      code: "invalid_input",
      message: "The hub needs an app you can open that isn't archived.",
    },
  });
  expect(await repo.run(editor, "hub.save", hub)).toMatchObject({ result: { apps: ["sales"] } });
  expect(await repo.run(editor, "hub.get", { hub: hub.id })).toMatchObject({
    result: { apps: hub.apps, hidden: 0, tabs: [{ app: "sales" }] },
  });
});

it("checks present-day tab access again before restoring a removed hub", async () => {
  const repo = await draftsRepo(fake.cube);
  const hub = { id: "weekly", title: "Weekly", apps: ["sales"] };
  const ask = { hub: hub.id };
  const named = { kind: "hub", name: hub.id };
  expect(await repo.run(editor, "hub.save", hub)).toMatchObject({ ok: true });
  const commit = await headAt(repo.repoDir);
  expect(await repo.run(editor, "hub.remove", ask)).toMatchObject({ ok: true });
  expect(await repo.run(editor, "version.list", named)).toMatchObject({ result: [{ commit }] });
  const restore = { ...named, commit };
  expect(await repo.run("ana@acme.com", "version.restore", restore)).toMatchObject({
    error: { code: "not_found" },
  });
  expect(await repo.run(editor, "version.restore", restore)).toMatchObject({ result: ask });
  expect(await repo.run(editor, "hub.get", ask)).toMatchObject({ result: hub });
});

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
