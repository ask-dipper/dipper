// What a dashboard's custom card may do besides draw: save records, keep preferences, run the app's
// functions and ask for a Dipper action (concept/custom-components.md#what-a-card-may-do).
import { beforeEach, describe, expect, it } from "bun:test";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const LI = "li@acme.com";
const app = "sales";
const NOTES = "name: notes\ncolumns:\n  - name: text\n    type: text\n    required: true\n";
const SCORE = "def score(target: float) -> float:\n    return target * 2\n";
const CAPABILITIES = {
  preferences: true,
  tables: ["notes"],
  functions: ["score"],
  actions: ["routine.create"],
};
const CODE = {
  op: "component.code",
  name: "planner",
  files: { "index.tsx": "export default function Planner() { return <b>Plan</b>; }\n" },
};
const SHARED = {
  op: "app.code",
  files: { "tables/notes.yaml": NOTES, "functions/score.py": SCORE },
};
const card = (more: object = { capabilities: CAPABILITIES }) => ({
  op: "component.add",
  component: {
    id: "planner",
    type: "custom",
    title: "Planner",
    source: "components/planner/index.tsx",
    ...more,
  },
});

let repo: DraftsRepo;
let customState: CustomAppStateStore;

const call = async (name: string, input: object = {}, email = LI) =>
  runCommand(name, { app, ...input }, { ...repo.as(email), customState });
const edit = async (...ops: object[]) => call("app.edit", { ops });
const note = async (text: string, draft = false) =>
  call("app.table.insert", { table: "notes", record: { text }, draft });
const notes = async (from: object = {}) => call("app.table.find", { table: "notes", ...from });

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
});

async function publishPlanner(): Promise<void> {
  expect(await edit(CODE, SHARED, card())).toMatchObject({ ok: true, result: { problems: [] } });
  expect(await call("app.publish")).toMatchObject({ ok: true });
}

describe("a card that says what it may do", () => {
  it("shows what a publish adds, and the files behind it", async () => {
    const draft = await edit(CODE, SHARED, card());
    expect(draft).toMatchObject({
      ok: true,
      result: {
        problems: [],
        changed: ["planner"],
        customReview: {
          capabilities: {
            hasAdditions: true,
            preferences: "added",
            tables: { added: ["notes"] },
            functions: { added: ["score"] },
            actions: { added: ["routine.create"] },
          },
          migrations: { ok: true, changes: [{ kind: "add_table", table: "notes" }] },
        },
      },
    });
    expect(draft).toHaveProperty("result.code.length", 3);
    expect(draft).toHaveProperty(
      "result.changes.1.summary",
      "change tables/notes.yaml and functions/score.py",
    );
  });

  it("saves records and preferences, and asks for its actions, once published", async () => {
    await publishPlanner();
    expect(await note("Call Ann")).toMatchObject({ ok: true });
    expect(await notes()).toMatchObject({ result: { records: [{ data: { text: "Call Ann" } }] } });
    expect(await call("app.custom.pref.set", { key: "tab", value: "week" })).toMatchObject({
      ok: true,
    });
    expect(await call("app.custom.pref.get", { key: "tab" })).toMatchObject({
      result: { value: "week" },
    });
    expect(
      await call("app.custom.action.preview", { command: "routine.create", input: {} }),
    ).toMatchObject({ ok: true, result: { command: "routine.create" } });
    const other = { command: "metric.draft", input: {} };
    expect(await call("app.custom.action.preview", other)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    const named = { name: "apps.sales.score" };
    expect(await runCommand("function.get", named, repo.as(LI))).toMatchObject({ ok: true });
  });

  it("refuses what no card names", async () => {
    expect(await edit(CODE, SHARED, card({}))).toMatchObject({ ok: true });
    expect(await call("app.publish")).toMatchObject({ ok: true });
    expect(await note("Call Ann")).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await call("app.custom.pref.set", { key: "tab", value: "week" })).toMatchObject({
      error: { code: "forbidden" },
    });
  });
});

describe("the check before a publish", () => {
  const problems = async (...ops: object[]) => {
    const draft = await edit(...ops);
    expect(await call("app.publish")).toMatchObject({ ok: false });
    return draft;
  };

  it("needs the table and the function a card names", async () => {
    expect(await problems(CODE, card())).toHaveProperty("result.problems", [
      "Declared table notes is missing tables/notes.yaml.",
      "Declared Python function score is missing functions/score.py.",
    ]);
  });

  it("refuses them on a component everyone here shares", async () => {
    const draft = await problems(
      CODE,
      SHARED,
      card({ source: "workspace.planner", capabilities: { preferences: true } }),
    );
    expect(JSON.stringify(draft)).toContain("it can't have capabilities");
  });

  it("refuses a change that would lose saved records", async () => {
    await publishPlanner();
    const gone = { op: "app.code", files: { "tables/notes.yaml": null } };
    const renamed = {
      op: "app.code",
      files: { "tables/notes.yaml": NOTES.replace("name: text", "name: body") },
    };
    expect(JSON.stringify(await problems(gone))).toContain("stored records would be lost");
    expect(await call("app.discard")).toMatchObject({ ok: true });
    expect(JSON.stringify(await problems(renamed))).toContain("cannot drop existing column text");
  });
});

describe("records saved while trying the draft", () => {
  const first = async () => {
    const made = await call("app.create", { app: "plans", title: "Plans" });
    expect(made).toMatchObject({ ok: true, result: { id: "plans" } });
    expect(await call("app.edit", { app: "plans", ops: [CODE, SHARED, card()] })).toMatchObject({
      ok: true,
    });
    const record = { app: "plans", table: "notes", record: { text: "Try" }, draft: true };
    expect(await call("app.table.insert", record)).toMatchObject({ ok: true });
  };

  it("stay out of a published app, and can be restored", async () => {
    await publishPlanner();
    expect(
      await edit({ op: "component.update", id: "orders", set: { title: "Sold" } }),
    ).toMatchObject({ ok: true });
    expect(await note("Only a try", true)).toMatchObject({ ok: true });
    expect(await call("app.draft.get")).toMatchObject({
      result: {
        customReview: { records: { firstPublish: false } },
        discard: { tables: [{ count: 1 }] },
      },
    });
    expect(await call("app.publish")).toMatchObject({
      result: { records: { copied: [], kept: [{ table: "notes", count: 1 }] } },
    });
    expect(await notes()).toMatchObject({ result: { records: [] } });
    expect(await call("app.table.restore", { table: "notes" })).toMatchObject({
      result: { restored: 1 },
    });
  });

  it("go live with the app's first publish, unless the person says not to", async () => {
    await first();
    expect(await call("app.publish", { app: "plans" })).toMatchObject({
      result: { records: { copied: [{ table: "notes", count: 1 }], kept: [] } },
    });
    expect(await notes({ app: "plans" })).toMatchObject({ result: { records: [{}] } });
  });

  it("are kept when the draft is discarded", async () => {
    await first();
    expect(await call("app.discard", { app: "plans" })).toMatchObject({
      result: { records: { kept: [{ table: "notes", count: 1 }] } },
    });
  });
});

it("keeps the table when its last card goes, and its columns when an older version returns", async () => {
  await publishPlanner();
  const wider = `${NOTES}  - name: owner\n    type: text\n`;
  expect(await edit({ op: "app.code", files: { "tables/notes.yaml": wider } })).toMatchObject({
    ok: true,
  });
  expect(await call("app.publish")).toMatchObject({ ok: true });
  const history = await call("app.history");
  const commits = JSON.stringify(history).match(/"commit":"([0-9a-f]+)"/g) ?? [];
  const commit = commits[1]?.slice('"commit":"'.length, -1);
  const restored = await call("app.restore_version", { commit });
  expect(restored).toMatchObject({ ok: true, result: { problems: [] } });
  expect(await call("app.discard")).toMatchObject({ ok: true });

  expect(await edit({ op: "component.remove", id: "planner" })).toMatchObject({
    result: { problems: [] },
  });
  expect(await call("app.publish")).toMatchObject({ ok: true });
  const back = await edit(CODE, { op: "app.code", files: { "functions/score.py": SCORE } }, card());
  expect(back).toMatchObject({ ok: true, result: { problems: [] } });
});

it("goes with a copy of the app", async () => {
  await publishPlanner();
  expect(await call("app.copy", { from: app, app: "sales-two", title: "Two" })).toMatchObject({
    ok: true,
    result: { problems: [] },
  });
});
