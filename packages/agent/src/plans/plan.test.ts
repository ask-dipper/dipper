// The agent's plan (concept/chat.md#plans): a step that names a run takes its state from the run,
// and the chat is sent the plan as each `plan` call left it, live and from the stored history.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import { statusFrom } from "../browser.ts";
import { checkedPlan, type RunLook, type WrittenPlan } from "./plan.ts";
import { PLAN_DESCRIPTION } from "../tools/plan.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const PLAN: WrittenPlan = {
  title: "Bring in your Klaviyo data",
  steps: [
    { text: "Connect to Klaviyo", status: "done" },
    { text: "Load a week of emails to test", status: "done", run: "run-1" },
    { text: "Build the emails table", status: "pending" },
  ],
};

const looks =
  (found: Record<string, RunLook>) =>
  async (run: string): Promise<RunLook> =>
    Promise.resolve(found[run]);

describe("a step that names a run", () => {
  it("is running, not done, while its run waits its turn", async () => {
    const { plan, notes } = await checkedPlan(
      PLAN,
      looks({ "run-1": { found: true, status: "queued" } }),
    );
    expect(plan.steps[1]).toEqual({
      text: "Load a week of emails to test",
      status: "running",
      run: "run-1",
      queued: true,
    });
    expect(notes).toEqual([
      'Step 2 ("Load a week of emails to test") shows as running, not done: its run is still waiting its turn.',
    ]);
  });

  it("keeps the agent's word where the run agrees, with nothing to note", async () => {
    const { plan, notes, problems } = await checkedPlan(
      PLAN,
      looks({ "run-1": { found: true, status: "succeeded" } }),
    );
    expect(plan.steps.map(({ status }) => status)).toEqual(["done", "done", "pending"]);
    expect([...notes, ...problems]).toEqual([]);
  });

  it("fails when its run failed or was canceled, whatever the agent wrote", () => {
    expect(statusFrom("failed", "done")).toBe("failed");
    expect(statusFrom("canceled", "running")).toBe("failed");
  });

  it("stays failed when the agent says so of a run that succeeded", () => {
    expect(statusFrom("succeeded", "failed")).toBe("failed");
    expect(statusFrom("succeeded", "running")).toBe("done");
  });

  it("is a problem when Dagster has no such run", async () => {
    const { problems } = await checkedPlan(PLAN, looks({ "run-1": { found: false } }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("run-1");
  });

  it("keeps the agent's word when the run can't be read", async () => {
    const { plan, notes, problems } = await checkedPlan(PLAN, looks({}));
    expect(plan.steps[1]).toEqual(PLAN.steps[1]);
    expect([...notes, ...problems]).toEqual([]);
  });
});

async function chat(steps: WrittenPlan["steps"]) {
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [
      calls("plan", { title: PLAN.title, steps: [...steps] }, "call-1"),
      fauxAssistantMessage("Klaviyo is connected. Next I'll load a week of emails."),
    ],
  });
  const { id } = await agent.create("Sam@acme.com");
  const events: AgentEvent[] = [];
  const stop = await agent.watch("Sam@acme.com", id, (event) => events.push(event));
  await agent.send("Sam@acme.com", id, { text: "Bring in our Klaviyo data" });
  await agent.idle("Sam@acme.com", id);
  await eventually(() => {
    expect(events.at(-1)).toMatchObject({ type: "run_end" });
  });
  await stop();
  const detail = await agent.get("Sam@acme.com", id);
  await agent.close();
  return { events, history: detail?.history ?? [] };
}

describe("the plan tool", () => {
  it("sends the chat the plan, as the run goes and from the history", async () => {
    // Acme's test agent has no Dagster, so the step's run can't be read and its word stands.
    const { events, history } = await chat(PLAN.steps);
    const plan = { title: PLAN.title, steps: PLAN.steps };
    expect(events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", tool: "plan", ok: true, plan }),
    );
    expect(history).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_result", callId: "call-1", ok: true, plan }),
    );
  });

  it("refuses a plan of fewer than three steps", async () => {
    const { events } = await chat(PLAN.steps.slice(0, 2));
    const end = events.find((each) => each.type === "tool_end");
    expect(end).toMatchObject({ tool: "plan", ok: false });
    expect(end).not.toHaveProperty("plan");
  });
});

it("says with the tool when to plan and how to keep a plan true", () => {
  expect(PLAN_DESCRIPTION).toContain("Never use it for one question, one chart, or one change.");
  expect(PLAN_DESCRIPTION).toContain(
    "When a step fails, mark it failed, leave the later steps pending",
  );
  expect(PLAN_DESCRIPTION).toContain("read from Dipper, not from memory");
});
