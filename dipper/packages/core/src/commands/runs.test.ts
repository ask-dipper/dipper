// The window run.history reads.
import { expect, it, vi } from "bun:test";
import type { Runs } from "../loads/run-reader.ts";
import { runCommand } from "../registry.ts";
import { runsWith } from "../test/active-runs.ts";
import { testContext } from "../test/context.ts";
import { matching } from "../test/matching.ts";

function setUp() {
  const history = vi.fn<Runs["history"]>().mockResolvedValue({ runs: [], truncated: false });
  const context = testContext({
    person: {
      email: "sam@acme.com",
      role: "viewer",
      groups: [],
      admin: false,
      support: false,
    },
    cube: { apiUrl: "http://127.0.0.1:1", secret: "unused" },
    repoDir: "/nowhere",
    runs: { ...runsWith([]), history },
  });
  return { context, history };
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

it("asks Dagster for the window's end as an instant", async () => {
  const { context, history } = setUp();
  const until = hoursAgo(1);
  const offset = until.replace("Z", "+00:00");
  expect(await runCommand("run.history", { until: offset }, context)).toMatchObject({ ok: true });
  expect(history.mock.calls[0]?.[0]).toMatchObject({ until });
});

it.each([
  ["an end it can't read", { until: "last tuesday" }, /^until takes an ISO instant/u],
  ["an end before its start", { since: hoursAgo(2), until: hoursAgo(3) }, /^until must be after/u],
  ["an end before the usual day", { until: hoursAgo(30) }, /^until must be after/u],
])("refuses %s, and asks Dagster nothing", async (_which, input, message) => {
  const { context, history } = setUp();
  expect(await runCommand("run.history", input, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: matching(message) },
  });
  expect(history).not.toHaveBeenCalled();
});
