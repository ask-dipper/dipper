// A run's steps as the host's tracer gets them: the run, each AI model call, and each tool call, in
// one trace, with names and numbers and never the conversation's words.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import type { StepAttributes, StepTracer } from "../types.ts";

const shared = sharedRepoAndCube();

interface Recorded {
  readonly id: string;
  readonly trace: string;
  readonly parent: string | undefined;
  name: string;
  readonly op: string;
  readonly attributes: Record<string, StepAttributes[string]>;
  failed?: string;
  ended: boolean;
}

/** A tracer that keeps every step, with carriers that name the trace and the step. */
function recordingTracer(): { tracer: StepTracer; steps: Recorded[] } {
  const steps: Recorded[] = [];
  const tracer: StepTracer = {
    step: async (start, parent, run) => {
      const id = `step-${String(steps.length + 1)}`;
      const recorded: Recorded = {
        id,
        trace: parent?.["trace"] ?? id,
        parent: parent?.["step"],
        name: start.name,
        op: start.op,
        attributes: { ...start.attributes },
        ended: false,
      };
      steps.push(recorded);
      try {
        return await run({
          carrier: { trace: recorded.trace, step: id },
          rename: (name) => (recorded.name = name),
          set: (attributes) => Object.assign(recorded.attributes, attributes),
          fail: (code) => (recorded.failed = code),
        });
      } finally {
        recorded.ended = true;
      }
    },
  };
  return { tracer, steps };
}

describe("a run's trace", () => {
  it("holds the run, its AI model calls, and its commands, never their words", async () => {
    const { tracer, steps } = recordingTracer();
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      tracer,
      responses: [
        calls("query_run", { measures: ["sales.net_revenue"] }),
        calls("run_command", { command: "tell-me-about-jo", input: { note: "secret-words" } }),
        fauxAssistantMessage("Net revenue was $41,200."),
      ],
    });
    const { id } = await agent.create("sam@acme.com");
    await agent.send("sam@acme.com", id, { text: "What was net revenue last week?" });
    await agent.idle("sam@acme.com", id);
    await agent.close();

    const [run, ...rest] = steps;
    expect(run).toMatchObject({
      name: "invoke_agent dipper",
      op: "gen_ai.invoke_agent",
      parent: undefined,
      attributes: { "gen_ai.agent.name": "dipper", "dipper.conversation_id": id },
    });
    // Every step is in the run's trace, right under the run.
    expect(rest.map((step) => [step.trace, step.parent])).toEqual(
      rest.map(() => [run?.id, run?.id]),
    );
    expect(rest.map((step) => step.name)).toEqual([
      "chat faux-1",
      "execute_tool query.run",
      "chat faux-1",
      "execute_tool unknown command",
      "chat faux-1",
    ]);
    expect(steps.every((step) => step.ended)).toBe(true);

    const chat = rest[0];
    const attributes = chat?.attributes ?? {};
    expect(chat?.op).toBe("gen_ai.chat");
    expect(attributes).toMatchObject({
      "gen_ai.provider.name": "faux",
      "gen_ai.request.model": "faux-1",
      "gen_ai.cost.total_tokens": 0,
    });
    expect(attributes["gen_ai.usage.input_tokens"]).toBeGreaterThan(0);
    expect(attributes["gen_ai.usage.total_tokens"]).toBe(
      Number(attributes["gen_ai.usage.input_tokens"]) +
        Number(attributes["gen_ai.usage.output_tokens"]),
    );

    expect(rest[1]).toMatchObject({
      op: "gen_ai.execute_tool",
      attributes: {
        "gen_ai.tool.name": "query_run",
        "dipper.command": "query.run",
        "dipper.ok": true,
      },
    });
    expect(rest[1]?.failed).toBeUndefined();
    expect(rest[3]).toMatchObject({
      attributes: {
        "gen_ai.tool.name": "run_command",
        "dipper.ok": false,
        "dipper.error_code": "unknown_command",
      },
      failed: "unknown_command",
    });

    const sent = JSON.stringify(steps);
    for (const word of [
      "net revenue",
      "sales.net_revenue",
      "41,200",
      "41200",
      "tell-me-about-jo",
      "secret-words",
      "sam@acme.com",
    ]) {
      expect(sent).not.toContain(word);
    }
  });
});
