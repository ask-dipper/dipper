// Made-up statistics results, and a sandbox that answers with them, for offline command and chat
// tests.
import Type from "typebox";
import { Value } from "typebox/value";
import type { FakeCube } from "../cube/fake.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import type { Sandbox } from "../sandbox/sandbox.ts";
import type { AnalysisResult } from "./schema.ts";

export function analysisFixture(): AnalysisResult {
  return {
    label: "Analysis",
    verdict: "Orders grew by about 3 per week.",
    strength: { label: "Typical change per period", value: 3, p_value: null },
    confidence: { label: "Clear trend", value: null, p_value: 0.001 },
    method: {
      name: "Mann-Kendall and Sen's slope",
      points: 8,
      settings: { minimum: 8 },
      notes: [],
    },
    warnings: [],
    table: {
      columns: [{ name: "value", title: "Value", type: "number" }],
      rows: [{ value: 3 }],
      truncated: false,
    },
  };
}

const Start = Type.Object({ code: Type.String() });

/** The request a statistics run's script holds (client.ts, scriptFor). */
function requestOf(line: string | undefined): unknown {
  const start: unknown = JSON.parse(line ?? "");
  const literal = Value.Check(Start, start) ? /answer\((".*")\)\)$/m.exec(start.code)?.[1] : "";
  const text: unknown = JSON.parse(literal ?? "");
  return typeof text === "string" ? JSON.parse(text) : undefined;
}

/** A sandbox that answers every statistics run with `reply()`, keeping each request it got. */
export function statisticsSandbox(reply: () => unknown, received: unknown[]): Sandbox {
  return fakeSandbox(async (run) => {
    received.push(requestOf(await run.read()));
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
 * with `error`. Any other run is a statistic's, which gets `statistic`.
 */
export function chatSandbox(
  steps: readonly ScriptStep[],
  { error, statistic = analysisFixture() }: { error?: string; statistic?: AnalysisResult } = {},
): Sandbox {
  return fakeSandbox(async (run) => {
    const start: unknown = JSON.parse((await run.read()) ?? "null");
    if (!Value.Check(Start, start) || start.code !== "pass") {
      run.write(doneLine({ answer: JSON.stringify(statistic) }));
      return;
    }
    for (const { command, input } of steps) {
      run.write(callLine(command, input));
      await run.read();
    }
    run.write(doneLine(error === undefined ? { answer: "Done." } : { error }));
  });
}

/** Steps that run a statistic this many times, with the days each reads queued on the fake Cube. */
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
    return { command: "stats.trend", input: { query, value: "orders.count" } };
  });
}
