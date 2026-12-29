import { describe, expect, it, mock } from "bun:test";
import type { Envelope } from "@dipper/core";
import type { Plan } from "../browser.ts";
import { syncPlanRun } from "./work-run.ts";

const activePlan: Plan = {
  title: "Rebuild Motion",
  steps: [
    { text: "Audit screenshots", status: "done" },
    { text: "Load Meta Ads data", status: "running", run: "dag_1" },
    { text: "Build custom app", status: "pending" },
  ],
};

const donePlan: Plan = {
  title: "Rebuild Motion",
  steps: [
    { text: "Audit screenshots", status: "done" },
    { text: "Load Meta Ads data", status: "done", run: "dag_1" },
    { text: "Build custom app", status: "done" },
  ],
};

describe("syncPlanRun", () => {
  it("starts a new run on first plan call and tracks it as active", async () => {
    const runCommand = mock(async (): Promise<Envelope> =>
      Promise.resolve({ ok: true, result: { id: "r_plan_1" } }),
    );
    const result = await syncPlanRun({
      plan: activePlan,
      conversationId: "conv_1",
      callId: "call_1",
      requestedRun: undefined,
      activeRun: undefined,
      runCommand,
    });
    expect(result).toEqual({ workRun: "r_plan_1", nextActiveRun: "r_plan_1" });
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(runCommand).toHaveBeenCalledWith("run.start", {
      title: "Rebuild Motion",
      key: "plan-conv_1-call_1",
      origin: "chat:conv_1",
      steps: [
        { title: "Audit screenshots", status: "done" },
        { title: "Load Meta Ads data", status: "running", run: "dag_1" },
        { title: "Build custom app", status: "pending" },
      ],
      artifacts: [{ kind: "conversation", id: "conv_1" }],
    });
  });

  it("updates the active run and clears activeRun once all steps are done", async () => {
    const runCommand = mock(async (): Promise<Envelope> =>
      Promise.resolve({ ok: true, result: { id: "r_plan_1" } }),
    );
    const result = await syncPlanRun({
      plan: donePlan,
      conversationId: "conv_1",
      callId: "call_2",
      requestedRun: undefined,
      activeRun: "r_plan_1",
      runCommand,
    });
    expect(result).toEqual({ workRun: "r_plan_1" });
    expect(runCommand).toHaveBeenCalledWith("run.update", {
      run: "r_plan_1",
      title: "Rebuild Motion",
      steps: [
        { title: "Audit screenshots", status: "done" },
        { title: "Load Meta Ads data", status: "done", run: "dag_1" },
        { title: "Build custom app", status: "done" },
      ],
    });
  });

  it("attaches to an explicitly requested workRun and reports an error if missing", async () => {
    const okRun = mock(async (): Promise<Envelope> =>
      Promise.resolve({ ok: true, result: { id: "r_other" } }),
    );
    const resumed = await syncPlanRun({
      plan: activePlan,
      conversationId: "conv_2",
      callId: "call_3",
      requestedRun: "r_other",
      activeRun: undefined,
      runCommand: okRun,
    });
    expect(resumed).toEqual({ workRun: "r_other", nextActiveRun: "r_other" });

    const missingRun = mock(async (): Promise<Envelope> =>
      Promise.resolve({ ok: false, error: { code: "not_found", message: "No such run." } }),
    );
    const failed = await syncPlanRun({
      plan: activePlan,
      conversationId: "conv_2",
      callId: "call_4",
      requestedRun: "r_missing",
      activeRun: undefined,
      runCommand: missingRun,
    });
    expect(failed).toEqual({ problem: "No such run." });
  });

  it("falls back cleanly when run.start is unavailable", async () => {
    const unavailable = mock(async (): Promise<Envelope> =>
      Promise.resolve({ ok: false, error: { code: "upstream", message: "No work store." } }),
    );
    const result = await syncPlanRun({
      plan: activePlan,
      conversationId: "conv_1",
      callId: "call_5",
      requestedRun: undefined,
      activeRun: undefined,
      runCommand: unavailable,
    });
    expect(result).toEqual({});
  });
});
