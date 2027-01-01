// The change that replaces the workflow engine: what becomes of work in each state it could be in.
import { expect, it } from "bun:test";
import { sqlJobs } from "../jobs/sql.ts";
import { testDatabases } from "../test/databases.ts";
import { releaseTables } from "../test/release-database.ts";
import { updateSchema } from "./update.ts";

const NAME = "one_job_table";
const { connect } = testDatabases(NAME);
const AT = "2026-11-01T10:00:00.000Z";
const SAM = "sam@acme.com";
const MEMO = { conversation: "c", turn: { beforeCost: 0 }, waiting: true };

interface Old {
  readonly id: string;
  readonly task?: string;
  readonly state: string;
  readonly parent?: string;
  readonly change?: boolean;
  readonly began?: boolean;
  readonly stuck?: boolean;
  readonly memo?: unknown;
  readonly question?: unknown;
}

const PLAIN = "command:routine.task";
const CHAT = "command:routine.run";
const OLD: readonly Old[] = [
  { id: "r_ready", state: "ready" },
  { id: "r_read", state: "running", began: true },
  { id: "r_claimed", state: "running", change: true },
  { id: "r_cut", state: "running", change: true, began: true },
  { id: "r_done", state: "done" },
  { id: "r_failed", state: "failed" },
  { id: "r_unknown", state: "unknown" },
  { id: "r_stopped", state: "stopped" },
  { id: "r_stuck", state: "ready", stuck: true },
  { id: "r_asks", state: "waiting", question: { words: "Change it?" } },
  // A routine waiting for its owner's answer in its chat.
  { id: "r_turn", task: CHAT, state: "waiting", memo: MEMO },
  // Routines whose own work was a run of its own.
  { id: "r_child", state: "waiting" },
  { id: "r_child.task", task: "command:one", parent: "r_child", state: "ready", change: true },
  { id: "r_changing", state: "waiting" },
  {
    ...{ id: "r_changing.task", task: "command:one", parent: "r_changing" },
    ...{ state: "running", change: true, began: true },
  },
  { id: "r_changed", task: CHAT, state: "waiting" },
  {
    ...{ id: "r_changed.task", task: "command:one", parent: "r_changed" },
    ...{ state: "done", change: true },
  },
  // What nothing does any more.
  { id: "r_chat", task: "command:chat.call", state: "ready" },
  { id: "r_set", task: "command:chat.allowed", state: "waiting" },
  {
    ...{ id: "r_set.0", task: "command:chat.call", parent: "r_set" },
    ...{ state: "done", change: true },
  },
];

it("moves each kind of old work, and never queues a change that may have happened", async () => {
  const sql = connect(NAME);
  await releaseTables(sql);
  for (const old of OLD) {
    const ended = ["done", "failed", "unknown", "stopped"].includes(old.state) ? AT : null;
    await sql.query(
      `INSERT INTO run (id, task, input, person, asked_by, via, origin, parent, state, change,
         passed, began, stuck, poked, tries, memo, question, created, updated, ended)
       VALUES ($1, $2, '{"routine":"1"}', $3, $3, 'clock', 'routine:1', $4, $5, $6, true, $7, $8,
         false, 0, $9::jsonb, $10::jsonb, $11, $11, $12)`,
      [
        ...[old.id, old.task ?? PLAIN, SAM, old.parent ?? null, old.state, old.change ?? false],
        ...[old.began ?? false, old.stuck ?? false],
        ...[old.memo, old.question].map((value) =>
          value === undefined ? null : JSON.stringify(value),
        ),
        ...[AT, ended],
      ],
    );
  }

  await updateSchema(sql);

  const { rows } = await sql.query("SELECT id, status, changing FROM job ORDER BY id");
  expect(rows).toEqual([
    { id: "r_asks", status: "cancelled", changing: false },
    { id: "r_changed", status: "running", changing: true },
    { id: "r_changing", status: "running", changing: true },
    { id: "r_chat", status: "cancelled", changing: false },
    { id: "r_child", status: "queued", changing: false },
    { id: "r_claimed", status: "queued", changing: false },
    { id: "r_cut", status: "running", changing: true },
    { id: "r_done", status: "done", changing: false },
    { id: "r_failed", status: "failed", changing: false },
    { id: "r_read", status: "queued", changing: false },
    { id: "r_ready", status: "queued", changing: false },
    { id: "r_set", status: "unknown", changing: false },
    { id: "r_stopped", status: "cancelled", changing: false },
    { id: "r_stuck", status: "failed", changing: false },
    { id: "r_turn", status: "queued", changing: false },
    { id: "r_unknown", status: "unknown", changing: false },
  ]);
  const jobs = sqlJobs(sql);
  expect((await jobs.read("r_turn"))?.progress).toEqual(MEMO);
  expect((await jobs.lines("r_set")).map(({ what }) => what)).toEqual(["unknown"]);
  expect(await jobs.read("r_done")).toMatchObject({ ended: AT, updated: AT });
  // What was cut off is found by the first look, as it would be had its process died.
  const lease = "2100-01-01T00:00:00.000Z";
  const now = new Date().toISOString();
  const which = { kinds: [PLAIN], quick: true, slow: true, only: "r_cut" };
  expect(await jobs.claim({ ...which, now, lease, holder: "h" })).toMatchObject({
    ...{ id: "r_cut", changing: true },
  });
  expect((await sql.query("SELECT to_regclass('run') AS kept")).rows).toEqual([{ kept: null }]);
});
