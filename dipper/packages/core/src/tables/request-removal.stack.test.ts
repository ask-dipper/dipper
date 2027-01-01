// What an upgrade does with what Inbox requests left behind: their unfinished runs are closed, and
// their items are kept and shown to nobody.
import { expect, it, onTestFinished } from "bun:test";
import { postgresStores } from "../stores.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { CHANGES } from "./changes.ts";
import { CLOSE_REQUEST_RUNS } from "./request-removal.ts";
import { updateSchema } from "./update.ts";

const NAME = "dipper_request_removal_test";
const ITEMS = "dipper_request_items_test";
const databases = testDatabases(NAME, ITEMS);
const SAM = "sam@acme.com";
const AT = "2026-12-30T00:00:00.000Z";

const REQUESTS = [
  { id: "r_asked", state: "waiting", began: false, memo: null },
  { id: "r_yes", state: "ready", began: false, memo: null },
  { id: "r_claimed", state: "running", began: false, memo: null },
  { id: "r_cut", state: "running", began: true, memo: null },
  { id: "r_between", state: "waiting", began: false, memo: '["Pinned to Home."]' },
  { id: "r_again", state: "ready", began: false, memo: '["Pinned to Home."]' },
  { id: "r_done", state: "done", began: false, memo: null },
];

it("closes only request runs that haven't ended, and says which may have changed something", async () => {
  const sql = databases.connect(NAME);
  await updateSchema(sql, CHANGES.slice(0, CHANGES.indexOf(CLOSE_REQUEST_RUNS)));
  const add = async (
    id: string,
    task: string,
    state: string,
    began: boolean,
    memo: string | null,
  ) =>
    sql.query(
      `INSERT INTO run (id,task,input,person,asked_by,via,origin,state,memo,change,passed,began,
         stuck,poked,tries,created,updated)
       VALUES ($1,$2,'{}',$3,$3,'person',$4,$5,$6::jsonb,true,true,$7,false,false,0,$8,$8)`,
      [id, task, SAM, `inbox:${id}`, state, memo, began, AT],
    );
  for (const { id, state, began, memo } of REQUESTS) {
    await add(id, "command:in_order", state, began, memo);
  }
  await add("r_routine", "command:routine.check", "running", true, null);
  await updateSchema(sql);
  const { rows } = await sql.query("SELECT id, state FROM run ORDER BY id");
  expect(rows).toEqual([
    { id: "r_again", state: "unknown" },
    { id: "r_asked", state: "stopped" },
    { id: "r_between", state: "unknown" },
    { id: "r_claimed", state: "stopped" },
    { id: "r_cut", state: "unknown" },
    { id: "r_done", state: "done" },
    { id: "r_routine", state: "running" },
    { id: "r_yes", state: "stopped" },
  ]);
  const logged = await sql.query("SELECT count(*)::int AS n FROM action_log");
  expect(logged.rows).toEqual([{ n: 6 }]);
});

it("hides an old request from the list, the count and its link, and keeps it", async () => {
  const stores = await postgresStores(databases.urlOf(ITEMS), fail, { makeTables: true });
  onTestFinished(stores.close);
  const sql = databases.connect(ITEMS);
  const thread = (id: string, source: string) => ({
    ...{ id, source, subject: "Pin to Home", starter: SAM, updatedAt: AT, version: 1 },
    messages: [
      {
        ...{ id, at: AT, author: SAM, text: "Approval requested" },
        ...(source === "approval" ? { request: { to: SAM, state: "pending" } } : {}),
      },
    ],
  });
  await stores.inbox.save({ ...thread("news", "news"), source: "news" }, undefined);
  const old = thread("old", "approval");
  const { messages, ...summary } = old;
  await sql.query("INSERT INTO inbox_thread (id,version,body) VALUES ('old',1,$1::jsonb)", [
    JSON.stringify(old),
  ]);
  await sql.query(
    `INSERT INTO inbox_member (thread,person,version,updated_at,summary,unread,done,needs_answer)
     VALUES ('old',$1,1,$2,$3::jsonb,true,false,true)`,
    [SAM, AT, JSON.stringify({ ...summary, preview: messages[0]?.text })],
  );
  expect((await stores.inbox.list(SAM)).map(({ id }) => id)).toEqual(["news"]);
  expect(await stores.inbox.count(SAM)).toBe(1);
  expect(await stores.inbox.get(SAM, "old")).toBeUndefined();
  expect(await stores.inbox.mark(SAM, { id: "old", done: true })).toBe(false);
  await stores.inbox.forgetPerson(SAM);
  const members = await sql.query("SELECT count(*)::int AS n FROM inbox_member");
  expect(members.rows).toEqual([{ n: 0 }]);
});
