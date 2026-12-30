// A check that is true each time new data comes in (concept/alerts.md#new-data), as routine.create,
// routine.update and routine.preview take one.
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../../command.ts";
import { coverageReply } from "../../cube/fake.ts";
import { memoryWork } from "../../kernel/store.ts";
import { runCommand } from "../../registry.ts";
import { clientRepo } from "../../test/client-repo.ts";
import { fakeCube } from "../../test/fake-cube.ts";
import { answer } from "../../test/result.ts";
import { withRuns } from "../history.ts";
import { RoutineView } from "../schema.ts";
import { memoryRoutines } from "../store.ts";
import { NEW_DATA_SQL } from "./new-data.ts";

const UNTIL = "2026-11-18T05:00:00.000Z";
const query = { measures: ["orders.count"] };
const preset = { measure: "orders.count", comparison: "below", threshold: 10 } as const;

let known = true;
const fake = fakeCube((cube) => {
  known = true;
  cube.members.set("everyone", [{ name: "orders.count", kind: "measure", type: "number" }]);
  cube.cubeMeta.set("orders", { sources: ["shop"] });
  cube.cubeMeta.set("coverage", { report_coverage: true });
  cube.replies.push(
    ...Array.from(
      { length: 12 },
      () => (asked: unknown) =>
        JSON.stringify(asked).includes("coverage.source")
          ? coverageReply({ shop: known ? UNTIL : null })
          : {
              annotation: {
                measures: { "orders.count": { title: "Orders", type: "number" } },
                ...{ dimensions: {}, timeDimensions: {} },
              },
              data: [{ "orders.count": "50" }],
            },
    ),
  );
});
let context: Context;
beforeEach(async () => {
  context = {
    ...fake.as("li@acme.com", await clientRepo(false)),
    routines: withRuns(memoryRoutines(), memoryWork()),
  };
});
const run = async (name: string, input: object) => runCommand(name, input, context);
const create = async (input: object) =>
  answer(RoutineView, await run("routine.create", { name: "Orders are in", ...input }));
const saying = (words: string): unknown => expect.stringContaining(words);
const refusal = (message: string) => ({
  ok: false,
  error: { code: "invalid_input", message: saying(message) },
});

it("looks each hour when nobody says how often, and starts from the data there is", async () => {
  expect(await create({ check: { query, newData: true } })).toMatchObject({
    schedule: "0 * * * *",
    checkInWords: "New data comes in",
    check: { sql: NEW_DATA_SQL, newData: { since: UNTIL } },
  });
});

it("changes to a condition on the numbers and back", async () => {
  const { id } = await create({ check: { query, newData: true } });
  const number = answer(RoutineView, await run("routine.update", { id, check: { preset } }));
  expect(number.check?.newData).toBeUndefined();
  expect(number.checkInWords).toContain("falls below 10");
  const back = answer(RoutineView, await run("routine.update", { id, check: { newData: true } }));
  expect(back.check).toMatchObject({ sql: NEW_DATA_SQL, newData: { since: UNTIL } });
  // Another setting leaves its condition alone.
  const noted = answer(RoutineView, await run("routine.update", { id, check: { note: "Look." } }));
  expect(noted.check).toMatchObject({ note: "Look.", newData: { since: UNTIL } });
});

it("refuses data whose changes nobody can tell, two conditions, and one that repeats", async () => {
  const one = { name: "Orders are in", check: { query, newData: true } };
  expect(await run("routine.create", { ...one, check: { ...one.check, preset } })).toMatchObject(
    refusal("one of preset, sql or newData"),
  );
  const options = { repeatEveryHours: 24 };
  expect(await run("routine.create", { ...one, check: { ...one.check, options } })).toMatchObject(
    refusal("can't repeat while true"),
  );
  known = false;
  expect(await run("routine.create", one)).toMatchObject(
    refusal("can't tell when this data last changed"),
  );
  expect(await run("routine.preview", one.check)).toMatchObject(
    refusal("can't tell when this data last changed"),
  );
});
