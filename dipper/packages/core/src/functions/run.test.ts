// function.run: which rows a function gets, what it may do, and what comes back. A stand-in
// plays the sandbox, and answers as the real Python does (packages/data-core/tests/fixtures).
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { Context } from "../command.ts";
import { contextIn, fixtureRepo } from "../test/client-repo.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import { functionSandbox, returnedFixture, Start } from "./fixtures.ts";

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
        label: "Custom calculation",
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

describe("equal runs", () => {
  const SAM = "sam@acme.com";
  const MAYA = "maya@acme.com";
  /** A function that hands its rows back, so a result shows whose rows it came from. */
  const echo = '"""Hand back."""\ndef run(data, n=0): ...\n';
  const input = { name: "workspace.echo", tables: { data: { query } } };
  const week = (count: number) => {
    const found = days("2026-11-05", "2026-11-06");
    return { ...found, data: found.data.map((row) => ({ ...row, [COUNT]: count })) };
  };

  /** Runs that go on until `open` is called, and hand back the first number they were sent. */
  function heldSandbox() {
    const gate = Promise.withResolvers<undefined>();
    const starts: Start[] = [];
    const Sent = Type.Object({
      tables: Type.Object({
        data: Type.Object({ values: Type.Array(Type.Array(Type.Unknown())) }),
      }),
    });
    const sandbox = fakeSandbox(async (run) => {
      const start = Value.Parse(Start, JSON.parse((await run.read()) ?? "null"));
      starts.push(start);
      await gate.promise;
      const values = Value.Parse(Sent, start.given).tables.data.values.flat();
      const summary = String(values.find((value) => typeof value === "number"));
      run.write(doneLine({ answer: JSON.stringify({ ...returnedFixture(), summary }) }));
    });
    return {
      sandbox,
      starts,
      open: () => {
        gate.resolve(undefined);
      },
    };
  }

  const run = async (sandbox: Sandbox, email: string, more: object = {}, signal?: AbortSignal) =>
    runCommand(
      "function.run",
      { ...input, ...more },
      as(sandbox, {
        ...contextIn(repoDir, email, cube.cube),
        now: () => new Date("2026-11-11T17:00:00Z"),
        ...(signal === undefined ? {} : { signal }),
      }),
    );

  it("start one container for everyone whose own queries return the same rows", async () => {
    await saved("echo", echo);
    const { sandbox, starts, open } = heldSandbox();
    open();
    cube.replies.push(week(7), week(7), week(9));
    expect(await run(sandbox, SAM)).toMatchObject({ result: { summary: "7" } });
    expect(await run(sandbox, MAYA)).toMatchObject({ result: { summary: "7" } });
    expect(starts).toHaveLength(1);
    // Each still asked Cube, as themselves.
    expect(cube.queries).toHaveLength(2);
    expect(await run(sandbox, MAYA)).toMatchObject({ result: { summary: "9" } });
    expect(starts).toHaveLength(2);
  });

  it("start another after a change of the arguments, the source or the day", async () => {
    await saved("echo", echo);
    const { sandbox, starts, open } = heldSandbox();
    open();
    cube.replies.push(...Array.from({ length: 4 }, () => week(7)));
    await run(sandbox, SAM);
    await run(sandbox, SAM, { params: { n: 1 } });
    await saved("echo", `${echo}# Changed.\n`);
    await run(sandbox, SAM);
    expect(starts).toHaveLength(3);
    const now = () => new Date("2026-11-12T00:00:01Z");
    await runCommand("function.run", input, as(sandbox, { now }));
    expect(starts).toHaveLength(4);
  });

  it("take one place in line however many a person asks for at once", async () => {
    await saved("echo", echo);
    const { sandbox, starts, open } = heldSandbox();
    // More than may wait in one person's line (sandbox/turns.ts).
    const asked = Array.from({ length: 24 }, async (_, i) =>
      run(sandbox, SAM, { params: { n: i % 4 } }),
    );
    cube.replies.push(...asked.map(() => week(7)));
    await eventually(() => {
      expect(starts).toHaveLength(1);
    });
    open();
    for (const answer of await Promise.all(asked)) {
      expect(answer).toMatchObject({ ok: true });
    }
    expect(starts).toHaveLength(4);
  });

  it("go on when one who asked leaves", async () => {
    await saved("echo", echo);
    const { sandbox, starts, open } = heldSandbox();
    cube.replies.push(week(7), week(7));
    const stop = new AbortController();
    const left = run(sandbox, SAM, {}, stop.signal);
    await eventually(() => {
      expect(starts).toHaveLength(1);
    });
    const stayed = run(sandbox, SAM);
    await eventually(() => {
      expect(cube.queries).toHaveLength(2);
    });
    await Bun.sleep(20);
    stop.abort();
    expect(await left).toMatchObject({ ok: false });
    open();
    expect(await stayed).toMatchObject({ ok: true });
    expect(starts).toHaveLength(1);
  });

  it("are never reused for a function that reads for itself", async () => {
    await saved("reader", '"""Read."""\nimport dipper\n\ndef run():\n    dipper.query({})\n');
    const sandbox = functionSandbox(returnedFixture, received);
    await runCommand("function.run", { name: "workspace.reader" }, as(sandbox));
    await runCommand("function.run", { name: "workspace.reader" }, as(sandbox));
    expect(received).toHaveLength(2);
  });
});

describe("a call with the wrong arguments", () => {
  const call = async (source: string, input: object) => {
    await saved("made", source);
    const sandbox = functionSandbox(returnedFixture, received);
    return runCommand("function.run", { name: "workspace.made", ...input }, as(sandbox));
  };

  it("is refused before any query or run", async () => {
    const wrong = { ...trend, params: { data: 1, value: COUNT, tme: "x" }, tables: {} };
    expect(
      await runCommand("function.run", wrong, as(functionSandbox(returnedFixture, received))),
    ).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        message: saying(
          "builtins.stats.trend can't take that. It needs time. It takes no tme. data is a table, so give its query in tables. It is run(data: pd.DataFrame,",
        ),
      },
    });
    expect(cube.queries).toEqual([]);
    expect(received).toEqual([]);
  });

  it.each([
    ["a default that is code", "def run(a=lambda: 1, *, b): ..."],
    ["a field with another name", "def run(a: Annotated[int, Field(alias='x')]): ..."],
    ["arguments by position", "def run(a, /): ..."],
    ["any name", "def run(**given): ..."],
    ["a decorator", "@wrapped\ndef run(a): ..."],
    ["a second definition", "def run(a): ...\ndef run(b): ..."],
    ["one made another way", "def run(a): ...\nrun = other(run)"],
    ["one in a branch", "def run(a): ...\nif True:\n    def run(x): ..."],
    ["one imported", "def run(a): ...\nfrom dipper import run"],
  ])("is left to Python with %s", async (_, code) => {
    const answer = await call(`"""Made."""\n${code}\n`, { params: { x: 1 } });
    expect(answer).toMatchObject({ ok: true });
    expect(received).toHaveLength(1);
  });

  it("runs when every argument without a default is given", async () => {
    const code = `"""Made."""\ndef run(a, b: dict[str, int] = {"c,": 1}, *more, d, e=(1, 2)): ...\n`;
    expect(await call(code, { params: { a: 1, d: 2 } })).toMatchObject({ ok: true });
    expect(await call(code, { params: { a: 1, more: 2 } })).toMatchObject({
      error: { message: saying("It needs d. It takes no more.") },
    });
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
