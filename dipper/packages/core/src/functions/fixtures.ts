// Made-up function results, and a sandbox that answers with them, for offline command and chat tests.
import Type from "typebox";
import { Value } from "typebox/value";
import type { FakeCube } from "../cube/fake.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import type { FunctionResult } from "./schema.ts";

/** What function.run returns for the run that `returnedFixture` answers. */
export function analysisFixture(): FunctionResult {
  return {
    label: "Custom calculation",
    function: "builtins.stats.trend",
    summary: "Orders grew by about 3 per week.",
    warnings: [],
    values: {},
    tables: {
      trends: {
        columns: [{ name: "change_per_period", title: "Change per period", type: "number" }],
        rows: [{ change_per_period: 3 }],
        truncated: false,
      },
    },
    ms: 12,
  };
}

/** The same result as the sandbox sends it (dipper_data_core.sandbox.function_run.Returned). */
export function returnedFixture(
  result: FunctionResult = analysisFixture(),
): Record<string, unknown> {
  const { summary, warnings, values, tables } = result;
  return {
    summary: summary ?? null,
    warnings,
    values,
    tables: Object.fromEntries(
      Object.entries(tables).map(([name, { columns, rows }]) => [name, { columns, rows }]),
    ),
    cut: [],
    problem: null,
    waits: false,
  };
}

export const Start = Type.Object({
  code: Type.String(),
  functions: Type.Optional(Type.Record(Type.String(), Type.String())),
  given: Type.Optional(Type.Unknown()),
});
export type Start = Type.Static<typeof Start>;

/** A sandbox that answers every function run with `reply()`, keeping what each run was sent. */
export function functionSandbox(reply: () => unknown, received: Start[] = []): Sandbox {
  return fakeSandbox(async (run) => {
    const start: unknown = JSON.parse((await run.read()) ?? "null");
    if (Value.Check(Start, start)) {
      received.push(start);
    }
    run.write(doneLine({ answer: JSON.stringify(reply()) }));
  });
}

/** A call a made-up script makes. */
export interface ScriptStep {
  readonly command: string;
  readonly input: object;
}

/**
 * A sandbox for a chat's tests. A run of the code "pass" makes these calls, then answers or fails
 * with `error`. Any other run is a function's, which gets `result`.
 */
export function chatSandbox(
  steps: readonly ScriptStep[],
  { error, result = analysisFixture() }: { error?: string; result?: FunctionResult } = {},
): Sandbox {
  return fakeSandbox(async (run) => {
    const start: unknown = JSON.parse((await run.read()) ?? "null");
    if (!Value.Check(Start, start) || start.code !== "pass") {
      run.write(doneLine({ answer: JSON.stringify(returnedFixture(result)) }));
      return;
    }
    for (const { command, input } of steps) {
      run.write(callLine(command, input));
      await run.read();
    }
    run.write(doneLine(error === undefined ? { answer: "Done." } : { error }));
  });
}

/** Steps that run a function this many times, with the days each reads queued on the fake Cube. */
export function trendSteps(cube: FakeCube, times = 1): ScriptStep[] {
  const day = "orders.ordered_at";
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: day, kind: "dimension", type: "time" },
  ]);
  const series = {
    annotation: {
      measures: { "orders.count": { type: "number", title: "Orders" } },
      dimensions: {},
      timeDimensions: { [`${day}.day`]: { type: "time", title: "Day", granularity: "day" } },
    },
    data: Array.from({ length: 9 }, (_, i) => ({
      "orders.count": i + 1,
      [`${day}.day`]: `2025-11-0${String(i + 1)}T00:00:00.000`,
    })),
  };
  const query = {
    measures: ["orders.count"],
    timeDimensions: [{ dimension: day, granularity: "day" }],
  };
  return Array.from({ length: times }, () => {
    cube.replies.push(series);
    return {
      command: "function.run",
      input: {
        name: "builtins.stats.trend",
        tables: { data: { query } },
        params: { value: "orders.count", time: `${day}.day` },
      },
    };
  });
}
