import { expect, it } from "bun:test";
import type { RunWindow } from "../loads/run-reader.ts";
import { runCommand } from "../registry.ts";
import { runsWith } from "../test/active-runs.ts";
import { testContext } from "../test/context.ts";

it("refuses a window whose end it can't read, and never drops it", async () => {
  const asked: RunWindow[] = [];
  const context = testContext({
    person: { email: "omar@acme.com", role: "developer", groups: [], admin: false, support: false },
    cube: { apiUrl: "http://127.0.0.1:1", secret: "unused" },
    repoDir: "/nowhere",
    runs: {
      ...runsWith([]),
      history: async (window) => {
        asked.push(window);
        return Promise.resolve({ runs: [], truncated: false });
      },
    },
  });
  const message = "until takes an ISO instant, such as 2026-11-21T00:00:00Z.";
  expect(await runCommand("run.history", { until: "yesterday" }, context)).toMatchObject({
    ...{ ok: false, error: { code: "invalid_input", message } },
  });
  expect(asked).toEqual([]);
  const until = "2026-11-21T00:00:00-05:00";
  expect(await runCommand("run.history", { until }, context)).toMatchObject({ ok: true });
  expect(asked).toMatchObject([{ until: "2026-11-21T05:00:00.000Z" }]);
});
