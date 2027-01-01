// function.run: which rows a function gets, what it may do, and what comes back. A stand-in
// plays the sandbox, and answers as the real Python does (packages/data-core/tests/fixtures).
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { contextIn, fixtureRepo } from "../test/client-repo.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import type { Start } from "./fixtures.ts";
import { functionSandbox, returnedFixture } from "./fixtures.ts";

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

async function saved(name: string, source: string): Promise<void> {
  await mkdir(join(repoDir, "functions"), { recursive: true });
  await writeFile(join(repoDir, "functions", `${name}.py`), source);
}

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
    await runCommand("function.run", input, as(caller("app.list", seen)));
    await runCommand("function.run", input, as(caller("app.create", seen)));
    expect(seen).toMatchObject([
      { envelope: { ok: true } },
      { envelope: { ok: false, error: { code: "forbidden" } } },
    ]);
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
