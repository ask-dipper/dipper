// An app's draft keeps the groups its app had when it began, removed ones too
// (concept/access.md#renaming-and-removing-a-group). Who opens it follows the published app instead,
// so a new group by a removed one's name gets nothing from it.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { identityIn } from "../access/access.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { commitAll } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const MAYA = "maya@acme.com";
const LI = "li@acme.com";
const OMAR = "omar@acme.com";
const KIM = "kim@acme.com";

const NOTES = "name: notes\ncolumns:\n  - name: text\n    type: text\n    required: true\n";
const SHOWN = "export default function App() { return <main>Ideas</main>; }\n";
const IDEAS = {
  ...{ app: "ideas", title: "Secret ideas", capabilities: { tables: ["notes"] } },
  files: { "src/App.tsx": SHOWN, "tables/notes.yaml": NOTES },
};

let repo: DraftsRepo;
let shared: Partial<Context>;

/** Runs the command with the groups access.yaml gives the person now, as each request does. */
async function run(email: string, name: string, input: object) {
  const access = await readFile(join(repo.repoDir, "access.yaml"), "utf8");
  const { person, principalId } = identityIn(access, email);
  return runCommand(name, input, { ...repo.as(MAYA), ...shared, person, principalId });
}

async function works(email: string, name: string, input: object): Promise<unknown> {
  const reply = await run(email, name, input);
  expect(reply).toMatchObject({ ok: true });
  return reply.ok ? reply.result : undefined;
}

const edit = async (op: object) => works(MAYA, "access.edit", { ops: [op] });
const group = (people: string[]) => ({
  ...{ op: "group.create", group: "brand", description: "Brand", people },
});

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  shared = { customState: memoryCustomState() };
  fake.members.set("brand", [{ name: "orders.cogs", kind: "measure" }]);
  await edit({ op: "person.add", email: KIM, role: "editor" });
});

/** What of the app the person reaches, by each command that reads one. */
async function reached(email: string, app: string, table?: string): Promise<string[]> {
  const calls: [string, object][] = [
    ["app.get", { app }],
    ["app.draft.get", { app }],
    ["app.history", { app }],
    ["app.discard", { app, version: 99 }],
    ...(table === undefined
      ? []
      : [true, false].flatMap((draft): [string, object][] => [
          ["app.table.find", { app, table, draft }],
          ["app.table.insert", { app, table, draft, record: { text: "Hi" } }],
        ])),
  ];
  const found: string[] = [];
  for (const [name, input] of calls) {
    const reply = await run(email, name, input);
    if (reply.ok || reply.error.code !== "not_found") {
      found.push(name);
    }
  }
  // Search, pins and links find apps through the subjects a person can resolve.
  const lookups: [string, object][] = [
    ["app.list", {}],
    ["subject.resolve", { kind: "app", name: app }],
  ];
  for (const [name, input] of lookups) {
    const reply = await run(email, name, input);
    if (reply.ok && JSON.stringify(reply.result).includes(`"${app}"`)) {
      found.push(name);
    }
  }
  return found;
}

const patch = { app: "ideas", patches: [{ path: "src/App.tsx", find: "Ideas", replace: "New" }] };

/** A dashboard of Li's and a custom app of Omar's, shared with a group, each with an open draft. */
async function sharedWithBrand(people: string[]): Promise<void> {
  await edit(group(people));
  const restricted = { visibility: "restricted", groups: ["brand"] };
  await works(LI, "app.set", { app: "sales", ...restricted });
  await works(LI, "app.edit", { app: "sales", ops: [{ op: "component.remove", id: "margin" }] });
  await works(OMAR, "app.custom.create", IDEAS);
  await works(OMAR, "app.publish", { app: "ideas" });
  await works(OMAR, "app.set", { app: "ideas", ...restricted });
  await works(OMAR, "app.custom.edit", patch);
  for (const draft of [true, false]) {
    const note = { app: "ideas", table: "notes", draft, record: { text: "Hi" } };
    await works(OMAR, "app.table.insert", note);
  }
}

/** Removes the group, then gives its name to another that Kim alone is in. */
async function reuseBrand(): Promise<void> {
  await edit({ op: "group.remove", group: "brand" });
  await edit(group([KIM]));
}

const kimReaches = async () => [
  ...(await reached(KIM, "sales")),
  ...(await reached(KIM, "ideas", "notes")),
];

it("shows a group both apps, their drafts and the records while they are shared with it", async () => {
  await sharedWithBrand([KIM]);
  const opens = ["app.get", "app.draft.get", "app.history", "app.discard"];
  const table = ["app.table.find", "app.table.insert"];
  // The sales app has no ID yet, so nothing links to it.
  expect(await kimReaches()).toEqual([
    ...[...opens, "app.list"],
    ...[...opens, ...table, ...table, "app.list", "subject.resolve"],
  ]);
});

it("opens neither app, draft nor records to a new group by a removed one's name", async () => {
  await sharedWithBrand([MAYA]);
  await reuseBrand();
  expect(await kimReaches()).toEqual([]);
  // Nor does publishing the draft share the app with that name again.
  await works(LI, "app.publish", { app: "sales" });
  await works(OMAR, "app.publish", { app: "ideas" });
  expect(await kimReaches()).toEqual([]);
});

async function deleteByHand(app: string): Promise<void> {
  await rm(join(repo.repoDir, "apps", app), { recursive: true });
  await commitAll(repo.repoDir, `Delete ${app} by hand`);
}

it("opens neither draft to a reused name once its app was deleted by hand in Git", async () => {
  await sharedWithBrand([MAYA]);
  await deleteByHand("sales");
  await deleteByHand("ideas");
  await reuseBrand();
  expect(await kimReaches()).toEqual([]);
});

it("keeps a draft from a group its app stopped being shared with once that is deleted by hand", async () => {
  await sharedWithBrand([KIM]);
  await works(OMAR, "app.set", { app: "ideas", visibility: "restricted" });
  expect(await reached(KIM, "ideas", "notes")).toEqual([]);
  await deleteByHand("ideas");
  expect(await reached(KIM, "ideas", "notes")).toEqual([]);
});

it("keeps a custom app's draft and records for its owner and admins once it is deleted by hand", async () => {
  await sharedWithBrand([KIM]);
  await deleteByHand("ideas");
  const drafted = { app: "ideas", table: "notes", draft: true };
  for (const email of [OMAR, MAYA]) {
    expect(await works(email, "app.draft.get", { app: "ideas" })).toMatchObject({
      app: { title: "Secret ideas" },
    });
    expect(await works(email, "app.table.find", drafted)).toMatchObject({
      records: [{ data: { text: "Hi" } }],
    });
  }
  expect(await reached(KIM, "ideas", "notes")).toEqual([]);
  const { version } = await repo.drafts.get("ideas");
  await works(OMAR, "app.discard", { app: "ideas", version });
  // app.discard sets the records aside, for the same people.
  const kept = { app: "ideas", table: "notes", kept: true };
  for (const email of [OMAR, MAYA]) {
    expect(await works(email, "app.table.find", kept)).toMatchObject({
      records: [{ data: { text: "Hi" } }],
    });
  }
  expect(await run(KIM, "app.table.find", kept)).toMatchObject({ ok: false });
});

it("lets nobody share an app before it is published, so its draft names no group", async () => {
  await works(LI, "app.create", { app: "pay", title: "Pay review" });
  await works(LI, "app.custom.create", IDEAS);
  await edit(group([KIM]));
  for (const app of ["pay", "ideas"]) {
    const to = { app, visibility: "restricted", groups: ["brand"] };
    expect(await run(LI, "app.set", to)).toMatchObject({ ok: false, error: { code: "not_found" } });
  }
  expect(await reached(KIM, "pay")).toEqual([]);
  expect(await reached(KIM, "ideas", "notes")).toEqual([]);
});
