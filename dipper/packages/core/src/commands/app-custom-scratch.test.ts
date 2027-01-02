import { beforeEach, expect, it } from "bun:test";
import { copiedCustomState, memoryCustomState } from "../apps/custom/state-store.ts";
import type { CustomAppStateStore } from "../apps/custom/state-store.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { onScratch, scratchTarget } from "./app-custom-scratch.ts";
import { appTableFind, appTableInsert, appTableUpdate } from "./app-custom-state.ts";

const fake = salesCube();
const owner = "omar@acme.com";
const app = "board";
const at = "2026-12-01T10:00:00.000Z";
const table = { appId: app, scope: "draft", table: "cards" } as const;
const sort = { appId: app, scope: "draft", person: owner, key: "sort" } as const;
const card = (id: string, stage: string) =>
  ({ ...table, id, entityKey: null, data: { stage }, person: owner, at }) as const;

let saved: CustomAppStateStore;
beforeEach(async () => {
  saved = memoryCustomState();
  await saved.insertRecords([card("c1", "todo"), card("c2", "todo")]);
  await saved.setPreference(sort, "newest", at);
});

it("copies what the draft's previews saved, and keeps every change to itself", async () => {
  const before = await saved.findRecords({ ...table, limit: 10 });
  const copy = copiedCustomState(saved);
  expect(await copy.findRecords({ ...table, limit: 10 })).toEqual(before);
  await copy.updateRecord(card("c1", "done"));
  await copy.deleteRecord({ ...table, id: "c2" });
  await copy.insertRecords([card("c3", "todo"), card("c4", "todo")]);
  expect(await copy.countFound(table)).toBe(3);
  expect(await copy.getRecord({ ...table, id: "c1" })).toMatchObject({
    version: 2,
    data: { stage: "done" },
  });
  expect(await copy.getPreference(sort)).toBe("newest");
  await copy.deletePreference(sort);
  expect(await copy.getPreference(sort)).toBeNull();

  expect(await saved.findRecords({ ...table, limit: 10 })).toEqual(before);
  expect(await saved.getPreference(sort)).toBe("newest");
  expect(await copiedCustomState(saved).countFound(table)).toBe(2);
});

async function board(): Promise<DraftsRepo> {
  const repo = await draftsRepo(fake.cube);
  const made = await repo.run(owner, "app.create", {
    kind: "custom",
    app,
    title: "Board",
    capabilities: { tables: ["cards"] },
    files: {
      "src/App.tsx": "export default function App() { return <p>Board</p> }",
      "tables/cards.yaml":
        "name: cards\nwrite: editors\ncolumns:\n  - { name: stage, type: text, required: true }\n",
    },
  });
  expect(made).toMatchObject({ ok: true });
  return repo;
}

it("runs a save by the table's own rules, for this app's draft alone", async () => {
  const context = { ...(await board()).as(owner), customState: copiedCustomState(saved) };
  const ours = { app, table: "cards", draft: true };
  expect(
    await onScratch(appTableUpdate, { ...ours, id: "c1", patch: { stage: "done" } }, context, app),
  ).toMatchObject({ ok: true, result: { version: 2, data: { stage: "done" } } });
  expect(await onScratch(appTableFind, ours, context, app)).toMatchObject({
    ok: true,
    result: { total: 2, scope: "draft" },
  });
  for (const [input, code] of [
    [{ ...ours, record: { stage: 4 } }, "invalid_input"],
    [{ ...ours, record: "x" }, "invalid_input"],
    [{ ...ours, draft: false, record: { stage: "todo" } }, "forbidden"],
    [{ ...ours, app: "sales", record: { stage: "todo" } }, "forbidden"],
  ] as const) {
    expect(await onScratch(appTableInsert, input, context, app)).toMatchObject({
      ok: false,
      error: { code },
    });
  }
  expect(await saved.getRecord({ ...table, id: "c1" })).toMatchObject({ version: 1 });
});

it("fails the step, not the process, when the preview data can't be read", async () => {
  const countFound = async () => Promise.reject(new Error("Database unavailable."));
  const customState = copiedCustomState({ ...saved, countFound });
  const context = { ...(await board()).as(owner), customState };
  const input = { app, table: "cards", draft: true };
  expect(await onScratch(appTableFind, input, context, app)).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
});

it("only reads where the process has no storage to copy", async () => {
  const context = (await board()).as(owner);
  const target = { owner, url: "http://127.0.0.1:5173/apps/board?customCapture=draft" };
  expect(scratchTarget(target, { ...context, customState: undefined }, app)).toEqual(target);
  const { url, prepare } = scratchTarget(target, { ...context, customState: saved }, app);
  expect(url).toBe(`${target.url}&customScratch=1`);
  expect(prepare).toBeFunction();
});
