// function.run: which rows a function gets, what it may do, and what comes back. A stand-in
// plays the sandbox, and answers as the real Python does (packages/data-core/tests/fixtures).
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { contextIn, fixtureRepo } from "../commands/client-repo.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { functionSandbox, returnedFixture, type Start } from "./fixtures.ts";

/** Text that holds these words. */
const saying = (text: string): unknown => expect.stringContaining(text);

const Contract = Type.Object({ given: Type.Unknown(), returned: Type.Unknown() });
const contract: unknown = JSON.parse(
  readFileSync(
    new URL("../../../data-core/tests/fixtures/function-contract.json", import.meta.url),
    "utf8",
  ),
);
if (!Value.Check(Contract, contract)) {
  throw new Error("Invalid function contract fixture.");
}
const { given, returned } = contract;

const COUNT = "orders.count";
const TIME = "orders.ordered_at";
const query = { measures: [COUNT], timeDimensions: [{ dimension: TIME, granularity: "day" }] };
const params = { value: COUNT, time: `${TIME}.day` };
const trend = { name: "builtins.stats.trend", tables: { data: { query } }, params };

let cube: FakeCube;
let repoDir: string;
let received: Start[];

beforeEach(async () => {
  cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: COUNT, kind: "measure", type: "number" },
    { name: TIME, kind: "dimension", type: "time" },
    { name: "orders.email", kind: "dimension", type: "string" },
  ]);
  repoDir = await fixtureRepo();
  received = [];
});
afterEach(() => {
  cube.close();
});

const as = (sandbox: Sandbox | undefined, more: Partial<Context> = {}): Context => ({
  ...contextIn(repoDir, "sam@acme.com", cube.cube),
  now: () => new Date("2026-11-11T17:00:00Z"),
  ...(sandbox === undefined ? {} : { sandbox }),
  ...more,
});

/** Cube's rows, one a day, 3 more each day. */
function days(...found: string[]) {
  return {
    annotation: {
      measures: { [COUNT]: { type: "number", title: "Orders" } },
      dimensions: {},
      timeDimensions: { [`${TIME}.day`]: { type: "time", title: "Day", granularity: "day" } },
    },
    data: found.map((day, i) => ({ [COUNT]: 3 * i + 10, [`${TIME}.day`]: `${day}T00:00:00.000` })),
  };
}

async function saved(name: string, source: string): Promise<void> {
  await mkdir(join(repoDir, "functions"), { recursive: true });
  await writeFile(join(repoDir, "functions", `${name}.py`), source);
}

describe("a function's tables", () => {
  it("are read by Dipper, a column at a time, without the period still going", async () => {
    const found = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 2).padStart(2, "0")}`);
    cube.replies.push(days(...found));
    const answer = await runCommand(
      "function.run",
      trend,
      as(functionSandbox(() => returned, received)),
    );
    expect(received[0]?.given).toEqual(given);
    expect(answer).toMatchObject({
      ok: true,
      asOf: null,
      result: {
        label: "Analysis",
        function: trend.name,
        summary: saying("3"),
        warnings: ["Unfinished periods were left out."],
        tables: { trends: { rows: [{ change_per_period: 3 }], truncated: false } },
      },
    });
  });

  it("refuse a series with a missing period, unless asked to keep it", async () => {
    const sandbox = functionSandbox(returnedFixture, received);
    cube.replies.push(days("2026-11-06", "2026-11-09"), days("2026-11-06", "2026-11-09"));
    expect(await runCommand("function.run", trend, as(sandbox))).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        message: saying("no row for 2 day periods: 2026-11-07, 2026-11-08"),
      },
    });
    expect(received).toEqual([]);
    const tables = { data: { query, includeIncomplete: true } };
    expect(await runCommand("function.run", { ...trend, tables }, as(sandbox))).toMatchObject({
      ok: true,
    });
  });

  it("hold no contact details when the answer goes to an AI model", async () => {
    const reply = {
      annotation: {
        measures: {},
        timeDimensions: {},
        dimensions: { "orders.email": { type: "string", title: "Email" } },
      },
      data: [{ "orders.email": "ana@example.com" }],
    };
    cube.replies.push(reply);
    const tables = { data: { query: { dimensions: ["orders.email"] } } };
    const sandbox = functionSandbox(returnedFixture, received);
    await runCommand(
      "function.run",
      { ...trend, tables },
      as(sandbox, { surface: { name: "chat" } }),
    );
    expect(received).toHaveLength(1);
    expect(JSON.stringify(received)).not.toContain("ana@example.com");
  });

  it("are never read for a function that isn't there, or with no sandbox", async () => {
    const missing = { ...trend, name: "workspace.nope" };
    const sandbox = functionSandbox(returnedFixture);
    expect(await runCommand("function.run", missing, as(sandbox))).toMatchObject({
      ok: false,
      error: { code: "not_found", message: saying("function.list") },
    });
    expect(await runCommand("function.run", trend, as(undefined))).toMatchObject({ ok: false });
  });
});

describe("what a function may do", () => {
  const caller = (command: string, seen: unknown[]) =>
    fakeSandbox(async (run) => {
      await run.read();
      run.write(callLine(command));
      seen.push(JSON.parse((await run.read()) ?? "null"));
      run.write(doneLine({ answer: JSON.stringify(returnedFixture()) }));
    });

  it("reads as the person when its source says so, and changes nothing", async () => {
    await saved("reader", '"""Read."""\nimport dipper\n\ndef run():\n    dipper.call("x")\n');
    const seen: unknown[] = [];
    const input = { name: "workspace.reader" };
    await runCommand("function.run", input, as(caller("event.list", seen)));
    await runCommand("function.run", input, as(caller("app.create", seen)));
    expect(seen).toMatchObject([
      { envelope: { ok: true } },
      { envelope: { ok: false, error: { code: "forbidden" } } },
    ]);
  });

  it("runs no command otherwise", async () => {
    await saved("pure", '"""Pure."""\ndef run():\n    pass\n');
    const seen: unknown[] = [];
    const answer = await runCommand(
      "function.run",
      { name: "workspace.pure" },
      as(caller("event.list", seen)),
    );
    expect(answer).toMatchObject({ ok: false });
  });

  it("is called directly in a script when it reads", async () => {
    await saved("reader", '"""Read."""\nimport dipper\n\ndef run():\n    dipper.query({})\n');
    const surface = { name: "sandbox", within: { name: "chat" } } as const;
    expect(
      await runCommand(
        "function.run",
        { name: "workspace.reader" },
        as(functionSandbox(returnedFixture), { surface }),
      ),
    ).toMatchObject({
      ok: false,
      error: { message: saying('dipper.function("workspace.reader")') },
    });
  });
});
