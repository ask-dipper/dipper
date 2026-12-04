// Made-up statistics results, and a sandbox that answers with them, for offline command and chat
// tests.
import Type from "typebox";
import { Value } from "typebox/value";
import { doneLine, fakeSandbox } from "../sandbox/fake.ts";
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
export function requestOf(line: string | undefined): unknown {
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
