// The change that removes long-running work: what run.start left open stops, other work is left as it
// was, and a saved Home loses only the In progress widget.
import { expect, it } from "bun:test";
import { sqlHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import { testDatabases } from "../test/databases.ts";
import { changesThrough, releaseTables } from "../test/release-database.ts";

const { connect } = testDatabases("long_running_removal");
const AT = "2026-11-01T10:00:00.000Z";

interface Row {
  readonly id: string;
  readonly task: string;
  readonly state: string;
}
const row = (id: string, task: string, state = "waiting"): Row => ({ id, task, state });

/** What run.start made, which alone had a title. */
const STARTED = [
  row("r_open", "command:work"),
  row("r_skill", "skill:rebuild-a-tool"),
  row("r_done", "command:work", "done"),
  row("r_cancelled", "skill:rebuild-a-tool", "stopped"),
];
/** Dipper's own work, each open or waiting to be settled. */
const OTHERS = [
  row("r_chat", "command:chat.call"),
  row("r_function", "command:function.run"),
  row("r_routine", "command:routine.run"),
  row("r_check", "command:alert.run"),
  row("r_ready", "command:load.start", "ready"),
  row("r_unknown", "command:function.apply", "unknown"),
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
  await releaseTables(sql);
  for (const { id, task, state } of [...STARTED, ...OTHERS]) {
    const over = ["done", "stopped", "unknown"].includes(state);
    await sql.query(
      `INSERT INTO run (id, task, input, person, asked_by, via, state, due, change, passed, began,
         stuck, poked, tries, created, updated, ended)
       VALUES ($1, $2, '{}', 'maya@acme.com', 'maya@acme.com', 'person', $3, $4, false, true,
         false, false, false, 0, $5, $5, $6)`,
      [id, task, state, over ? null : AT, AT, over ? AT : null],
    );
  }
  const rowsNow = async (ids: readonly string[]) =>
    (await sql.query("SELECT * FROM run WHERE id = ANY($1) ORDER BY seq", [ids])).rows;
  const others = OTHERS.map(({ id }) => id);
  const linesOf = async (id: string) =>
    (await sql.query("SELECT what, body FROM action_log WHERE run = $1 ORDER BY seq", [id])).rows;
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
  const before = await rowsNow(others);

  await changesThrough(sql, 72);

  expect(await rowsNow(others)).toEqual(before);
  const opened = await rowsNow(["r_open", "r_skill"]);
  const stopped = { state: "stopped", task: "command:work", due: null };
  expect(opened).toMatchObject([stopped, stopped]);
  expect(opened).not.toContainEqual(expect.objectContaining({ ended: null }));
  expect(await linesOf("r_open")).toEqual([
    { what: "noted", body: "Legal signs off." },
    { what: "stopped", body: null },
  ]);
  expect(await rowsNow(["r_done"])).toMatchObject([{ state: "done" }]);
  expect(await linesOf("r_done")).toEqual([]);
  expect(await rowsNow(["r_cancelled"])).toMatchObject([
    { task: "command:work", ended: new Date(AT) },
  ]);

  const homes = sqlHomeDesks(sql);
  expect(await homes.get("maya")).toMatchObject({ version: 2, data: HOME([ASK, NOTE]) });
  expect((await homes.get("sam"))?.version).toBe(1);
});
