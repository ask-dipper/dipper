// The change that removes long-running work: what run.start left open stops, other work is left as it
// was, and a saved Home loses only the In progress widget.
import { expect, it } from "bun:test";
import { sqlHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import { newRun, over, waiting } from "../kernel/moves.ts";
import type { Run } from "../kernel/schema.ts";
import { sqlWork } from "../kernel/sql.ts";
import { testDatabases } from "../test/databases.ts";
import { CHANGES } from "./changes.ts";
import { updateSchema } from "./update.ts";

const { connect } = testDatabases("long_running_removal");
const AT = "2026-11-01T10:00:00.000Z";
const removal = CHANGES.findIndex((change) => change.join(" ").includes("task = 'command:work'"));

const run = (id: string, task: string): Run =>
  newRun(
    { id, task, input: {}, person: "maya@acme.com", askedBy: "maya@acme.com", via: "person" },
    AT,
  );
const parked = (id: string, task: string): Run => waiting(run(id, task), { passed: true });

/** What run.start made, which alone had a title. */
const STARTED = [
  parked("r_open", "command:work"),
  parked("r_skill", "skill:rebuild-a-tool"),
  over(run("r_done", "command:work"), "done", AT),
  over(run("r_cancelled", "skill:rebuild-a-tool"), "stopped", AT),
];
/** Dipper's own work, each open or waiting to be settled. */
const OTHERS = [
  waiting(run("r_chat", "command:chat.call"), {
    question: { words: "Change it?", target: "v1", seen: "s1" },
  }),
  parked("r_function", "command:function.run"),
  parked("r_routine", "command:routine.run"),
  parked("r_check", "command:alert.run"),
  parked("r_inbox", "command:inbox.request"),
  run("r_ready", "command:load.start"),
  over(run("r_unknown", "command:function.apply"), "unknown", AT),
];

const HOME = (items: readonly unknown[]) => ({
  layout: { ...initialLayout([], []), items },
  pins: [],
  chosen: false,
});
const ASK = { id: "ask", kind: "ask", x: 0, y: 0, w: 4, h: 1 };
const WORK = { id: "work", kind: "work", x: 4, y: 0, w: 4, h: 2 };
const NOTE = { id: "note", kind: "note", text: "Mine", x: 8, y: 0, w: 2, h: 2 };

it("stops what run.start left open, and takes its widget off Home, and nothing else", async () => {
  const sql = connect("long_running_removal");
  await updateSchema(sql, CHANGES.slice(0, removal));
  const work = sqlWork(sql);
  for (const row of [...STARTED, ...OTHERS]) {
    await work.add(row, []);
  }
  await sql.query("UPDATE run SET title = 'Rebuild Motion' WHERE id = ANY($1)", [
    STARTED.map(({ id }) => id),
  ]);
  await sql.query(
    `INSERT INTO action_log (run, task, person, at, what, via, body)
     VALUES ('r_open', 'command:work', 'maya@acme.com', $1, 'noted', 'person', 'Legal signs off.')`,
    [AT],
  );
  await sql.query("INSERT INTO home_desk (person, version, data) VALUES ('maya', 1, $1)", [
    HOME([ASK, WORK, NOTE]),
  ]);
  await sql.query("INSERT INTO home_desk (person, version, data) VALUES ('sam', 1, $1)", [
    HOME([ASK, NOTE]),
  ]);
  const before = await Promise.all(OTHERS.map(async ({ id }) => work.read(id)));

  await updateSchema(sql);

  expect(await Promise.all(OTHERS.map(async ({ id }) => work.read(id)))).toEqual(before);
  for (const id of ["r_open", "r_skill"]) {
    const row = await work.read(id);
    expect(row).toMatchObject({ state: "stopped", task: "command:work", due: null });
    expect(row?.ended).not.toBeNull();
  }
  expect((await work.lines("r_open")).map(({ what, body }) => [what, body])).toEqual([
    ["noted", "Legal signs off."],
    ["stopped", null],
  ]);
  expect((await work.read("r_done"))?.state).toBe("done");
  expect(await work.lines("r_done")).toEqual([]);
  expect(await work.read("r_cancelled")).toMatchObject({ task: "command:work", ended: AT });

  const homes = sqlHomeDesks(sql);
  expect(await homes.get("maya")).toMatchObject({ version: 2, data: HOME([ASK, NOTE]) });
  expect((await homes.get("sam"))?.version).toBe(1);

  await work.forget("2100-01-01T00:00:00.000Z");
  expect(await work.read("r_open")).toBeUndefined();
  expect((await work.lines("r_open")).map(({ body }) => body)).toEqual([null, null]);
});
