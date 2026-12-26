import { describe, expect, it, mock } from "bun:test";
import { checkedPlan, type RunLook, type WrittenPlan } from "./plan.ts";

const orders = {
  title: "Load the store",
  steps: [
    { text: "Read orders", status: "done", run: "load" },
    { text: "Read line items", status: "failed", run: "load" },
    { text: "Check the results", status: "pending" },
  ],
} satisfies WrittenPlan;

describe("a plan's run readings", () => {
  it("uses one result for steps sharing a run and reads it again on the next plan", async () => {
    const look = mock(async (): Promise<RunLook> =>
      Promise.resolve({ found: true, status: "succeeded" }),
    ).mockResolvedValueOnce({ found: true, status: "queued" });
    const queued = await checkedPlan(orders, look);
    expect(queued.plan.steps).toEqual([
      { text: "Read orders", status: "running", run: "load", queued: true },
      { text: "Read line items", status: "running", run: "load", queued: true },
      { text: "Check the results", status: "pending" },
    ]);
    expect(look).toHaveBeenCalledTimes(1);
    expect(look).toHaveBeenCalledWith("load");
    const finished = await checkedPlan(orders, look);
    // A successful load can still have brought the wrong line items.
    expect(finished.plan).toEqual(orders);
    expect(finished.notes).toEqual([]);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it("gives corrections in plan order even when the last run answers first", async () => {
    const first = Promise.withResolvers<RunLook>();
    const last = Promise.withResolvers<RunLook>();
    const look = mock(async (id: string) => (id === "build" ? first.promise : last.promise));
    const result = checkedPlan(
      {
        title: "Rebuild the report",
        steps: [
          { text: "Build the model", status: "done", run: "build" },
          { text: "Check counts", status: "pending" },
          { text: "Refresh the report", status: "done", run: "refresh" },
        ],
      },
      look,
    );
    expect(look).toHaveBeenCalledTimes(2);
    last.resolve({ found: true, status: "canceled" });
    await last.promise;
    first.resolve({ found: true, status: "failed" });
    const { notes } = await result;
    expect(notes).toEqual([
      'Step 1 ("Build the model") shows as failed, not done: its run failed.',
      'Step 3 ("Refresh the report") shows as failed, not done: its run was canceled.',
    ]);
  });

  it("keeps unreadable steps but flags every use of a missing run", async () => {
    const unavailable = await checkedPlan(orders, async () => Promise.resolve(undefined));
    expect(unavailable).toEqual({ plan: orders, notes: [], problems: [] });
    const missing = await checkedPlan(orders, async () => Promise.resolve({ found: false }));
    expect(missing.problems).toHaveLength(2);
    expect(missing.problems[0]).toContain('Step 1 ("Read orders") names run load');
    expect(missing.problems[1]).toContain('Step 2 ("Read line items") names run load');
    expect(missing.notes).toEqual([]);
  });
});
