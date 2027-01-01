// What happens to an identity when its subject is moved, copied, removed, put back or damaged
// (concept/access.md#stable-references), through commands and the client repo's own Git history.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { currentViewer } from "../access/subjects.ts";
import { runCommand } from "../registry.ts";
import type { SubjectKind } from "../repo/subject.ts";
import { commitAll, logOf, SALES } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";
import { resolveSubject } from "./subjects.ts";

const fake = salesCube();
const ADMIN = "maya@acme.com";
const OWNER = "li@acme.com";
const DEVELOPER = "omar@acme.com";
const READER = "sam@acme.com";
const ID_FILE = "apps/sales/subject.id";
const OK = { ok: true };

async function initialized(): Promise<DraftsRepo> {
  const repo = await draftsRepo(fake.cube);
  await writeFile(join(repo.repoDir, "client.yaml"), "reporting_time_zone: UTC\n");
  await writeFile(join(repo.repoDir, "dipper.config.yaml"), "{}\n");
  await commitAll(repo.repoDir, "Set the time zone");
  expect(await repo.run(ADMIN, "subject.initialize", {})).toMatchObject(OK);
  return repo;
}

/** The reference a name gives today, or undefined when it opens nothing. */
async function ref(repo: DraftsRepo, name: string, kind: SubjectKind = "app") {
  const found = await resolveSubject(repo.as(ADMIN), { kind, name });
  return found && { kind: found.kind, id: found.id };
}

async function nameOf(repo: DraftsRepo, name: Awaited<ReturnType<typeof ref>>) {
  return name && (await resolveSubject(repo.as(ADMIN), name))?.name;
}

async function change(repo: DraftsRepo, file: string, edit: (text: string) => string) {
  const path = join(repo.repoDir, file);
  const before = await readFile(path, "utf8");
  const after = edit(before);
  expect(after).not.toBe(before);
  await writeFile(path, after);
}

const warningsIn = async (repo: DraftsRepo, email = DEVELOPER) =>
  repo.run(email, "workspace.validate", {});

async function another(repo: DraftsRepo, app: string): Promise<void> {
  expect(await repo.run(OWNER, "app.create", { app, title: app })).toMatchObject(OK);
  expect(await repo.run(OWNER, "app.publish", { app })).toMatchObject(OK);
}

it("leaves no identity behind when Git refuses a first publication, and keeps it when it refuses a removal", async () => {
  const repo = await initialized();
  const lock = join(repo.repoDir, ".git", "index.lock");
  const refused = async (command: string, input: object) => {
    await writeFile(lock, "");
    const reply = await repo.run(OWNER, command, input).then(
      ({ ok }) => ok,
      () => false,
    );
    await rm(lock);
    return !reply;
  };
  expect(await repo.run(OWNER, "app.create", { app: "new", title: "New" })).toMatchObject(OK);
  expect(await refused("app.publish", { app: "new" })).toBe(true);
  expect(await ref(repo, "new")).toBeUndefined();
  expect(await readFile(join(repo.repoDir, "apps/new/subject.id"), "utf8").catch(() => "")).toBe(
    "",
  );
  const app = await ref(repo, "sales");
  expect(await refused("app.remove", { app: "sales", confirm: true })).toBe(true);
  expect(await ref(repo, "sales")).toEqual(app);
});

it.each([
  ["<<<<<<< ours\nID\n=======\nOTHER\n>>>>>>> theirs\n", "still has Git conflict markers"],
  ["ID\nOTHER\n", "has more than one permanent ID"],
  ["not-an-id\n", "has a permanent ID that can't be read"],
  ["", "has a permanent ID that can't be read"],
])("never replaces or guesses at a damaged app ID (%j)", async (written, said) => {
  const repo = await initialized();
  await another(repo, "other");
  const other = await ref(repo, "other");
  const app = await ref(repo, "sales");
  const store = memoryUsage();
  const usage = usageLog(store, (error) => {
    throw error;
  });
  const damaged = written
    .replace("ID", app?.id ?? "")
    .replace("OTHER", "9b2f8c1e-0000-4000-8000-000000000000");
  const file = join(repo.repoDir, ID_FILE);
  await writeFile(file, damaged);
  // Something else also lacks an ID, so initializing has work it could have done.
  await mkdir(join(repo.repoDir, "apps/late"));
  await writeFile(join(repo.repoDir, "apps/late/app.yaml"), SALES.replace("id: sales", "id: late"));
  await commitAll(repo.repoDir, "Merge");
  const before = await logOf(repo.repoDir);
  const refused = await repo.run(ADMIN, "subject.initialize", {});
  expect(refused).toMatchObject({ ok: false, error: { code: "invalid_file" } });
  expect(JSON.stringify(refused)).toContain(`${ID_FILE} ${said}`);
  expect(await readFile(file, "utf8")).toBe(damaged);
  expect(await logOf(repo.repoDir)).toEqual(before);
  expect(await nameOf(repo, app)).toBeUndefined();
  expect(await ref(repo, "sales")).toBeUndefined();
  expect(await ref(repo, "other")).toEqual(other);
  expect(await repo.run(OWNER, "app.history", { app: "other" })).toMatchObject({
    ok: true,
    result: [{}],
  });
  // Opened while damaged, it has no reference, and its name never stands in for one.
  const li = { ...(await currentViewer(repo.as(OWNER))), usage };
  expect(await runCommand("app.get", { app: "sales" }, li)).toMatchObject(OK);
  expect(await runCommand("app.get", { app: "other" }, li)).toMatchObject(OK);
  await usage.settled();
  expect(await runCommand("app.recent", {}, li)).toMatchObject({ result: [{ id: "other" }] });
  // Putting the ID back brings the links back.
  await writeFile(file, app?.id ?? "");
  expect(await ref(repo, "sales")).toEqual(app);
  await commitAll(repo.repoDir, "Repair");
  expect(await repo.run(ADMIN, "subject.initialize", {})).toMatchObject({
    result: { changed: true },
  });
  expect(await ref(repo, "sales")).toEqual(app);
  expect(await ref(repo, "late")).toBeDefined();
});

it("warns whoever builds the workspace about damaged and copied IDs, naming each file", async () => {
  const repo = await initialized();
  await another(repo, "other");
  expect(await warningsIn(repo)).toMatchObject({ result: { ok: true, files: [] } });
  const id = await readFile(join(repo.repoDir, ID_FILE), "utf8");
  await writeFile(join(repo.repoDir, "apps/other/subject.id"), id);
  await mkdir(join(repo.repoDir, "model/cubes"), { recursive: true });
  await writeFile(
    join(repo.repoDir, "model/cubes/orders.yml"),
    "cubes: [{ name: orders, measures: [{ name: count, type: count, meta: { subject_id: x } }, { name: cogs, type: count }] }]\n",
  );
  await writeFile(
    join(repo.repoDir, "client.yaml"),
    `reporting_time_zone: UTC\nsources:\n  bigquery:\n    &dipper_source_${id.trim()} west: {}\n    &dipper_source_${id.trim()} east: {}\npipes: { &dipper_source_bad desk: {} }\n`,
  );
  const reply = await warningsIn(repo);
  const same = (text: string): unknown =>
    expect.stringContaining(`the same permanent ID as ${text}`);
  expect(reply).toMatchObject({
    result: {
      ok: true,
      files: [
        {
          file: "model/cubes/orders.yml",
          problems: [],
          warnings: [expect.stringContaining("orders.count has a permanent ID that can't be read")],
        },
        {
          file: "client.yaml",
          warnings: [
            expect.stringContaining("pipes.desk has a permanent ID that can't be read"),
            same("sources.bigquery.east"),
            same("sources.bigquery.west"),
          ],
        },
        { file: "apps/other/subject.id", warnings: [same("The app in apps/sales/subject.id")] },
        { file: ID_FILE, warnings: [same("The app in apps/other/subject.id")] },
      ],
    },
  });
  for (const email of [READER, OWNER, "nia@acme.com"]) {
    expect(await warningsIn(repo, email)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  }
});

it("names a damaged file only to an admin who may see it, and counts the rest", async () => {
  const repo = await initialized();
  await writeFile(join(repo.repoDir, ID_FILE), "oops\n");
  // Nobody can tell who may open an app whose own file is unreadable.
  await mkdir(join(repo.repoDir, "apps/secret-merger"));
  await writeFile(join(repo.repoDir, "apps/secret-merger/app.yaml"), "id: [\n");
  await writeFile(join(repo.repoDir, "apps/secret-merger/subject.id"), "oops\n");
  await mkdir(join(repo.repoDir, "model/cubes"), { recursive: true });
  const cube = "model/cubes/payroll.yml";
  await writeFile(
    join(repo.repoDir, cube),
    "cubes:\n<<<<<<< ours\n  - name: pay\n=======\n  - name: wages\n>>>>>>> theirs\n",
  );
  await commitAll(repo.repoDir, "Damage");
  const before = await logOf(repo.repoDir);
  const told = async (person: object) => {
    const maya = repo.as(ADMIN);
    const context = { ...maya, person: { ...maya.person, ...person } };
    const reply = await runCommand("subject.initialize", {}, context);
    expect(reply).toMatchObject({ ok: false, error: { code: "invalid_file" } });
    return JSON.stringify(reply);
  };
  const admin = await told({});
  expect(admin).toContain(ID_FILE);
  expect(admin).toContain("2 more files you can't see here need repair. Ask a developer");
  expect(admin).not.toMatch(/secret|payroll|pay|wages|<<<</u);
  await change(repo, "access.yaml", (text) =>
    text.replace(/(maya@acme\.com,\s+role: )editor/u, "$1developer"),
  );
  const developer = await told({ role: "developer" });
  for (const file of [ID_FILE, "apps/secret-merger/subject.id", `${cube} still has Git conflict`]) {
    expect(developer).toContain(file);
  }
  expect(developer).not.toMatch(/you can't see|wages/u);
  expect(await logOf(repo.repoDir)).toEqual(before);
});

it("fails validation for a cube file that isn't YAML, and only warns about Jinja, beside a managed view", async () => {
  const repo = await initialized();
  const [cubes, views] = ["model/cubes", "model/views"].map((dir) => join(repo.repoDir, dir));
  await mkdir(cubes ?? "", { recursive: true });
  await mkdir(views ?? "", { recursive: true });
  await writeFile(
    join(views ?? "", "margin.yml"),
    "views: [{ name: margin, meta: { made_in_dipper: true } }]\n",
  );
  const jinja = "{% set day = 1 %}\ncubes:\n  - name: visits\n";
  await writeFile(join(cubes ?? "", "visits.yml"), jinja);
  const file = "model/cubes/visits.yml";
  const warned = await warningsIn(repo);
  expect(warned).toMatchObject({
    result: {
      ok: true,
      files: [{ file, problems: [], warnings: [expect.stringContaining("can't read it")] }],
    },
  });
  await writeFile(join(cubes ?? "", "visits.yml"), "cubes: [\n");
  expect(await warningsIn(repo)).toMatchObject({
    result: {
      ok: false,
      files: [{ file, problems: [expect.stringContaining("can't read it")], warnings: [] }],
    },
  });
  // A merge left halfway is broken, whatever else the file holds.
  await writeFile(join(cubes ?? "", "visits.yml"), `${jinja}<<<<<<< ours\n>>>>>>> theirs\n`);
  expect(await warningsIn(repo)).toMatchObject({ result: { ok: false } });
});
