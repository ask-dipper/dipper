// What counts as evidence that a custom app works, on a hosted server. A file of its own, so CI can
// run it beside export-hosted.stack.test.ts.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCommand } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { startHosted, type Hosted } from "../test/export-harness.ts";

describe("hosted mode (render tokens)", () => {
  let hosted: Hosted;
  beforeAll(async () => {
    hosted = await startHosted();
  }, 60_000);
  afterAll(async () => {
    await hosted.close();
  });

  it("distinguishes inspection and delayed field reads from a working button in a published app", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "lookup-lab";
    const source = `
import { useState } from "react";
import { dipper } from "@dipper/app-sdk";
export default function App() {
  const [label, show] = useState("Idle");
  const lookup = () => setTimeout(async () => {
    await dipper.query({ measures: ["orders.count"] });
    show("Found orders");
  }, 500);
  return <main>
    <label>Lookup<input onChange={lookup} /></label>
    <button>Go</button>
    <button onClick={() => {throw new Error("cannot open details")}}>Details</button>
    <p>{label}</p>
  </main>;
}`;
    const create = await runCommand(
      "app.custom.create",
      {
        app,
        title: "Lookup lab",
        files: { "src/App.tsx": source },
        capabilities: { queries: ["orders.count"] },
      },
      context,
    );
    expect(create).toMatchObject({ ok: true });
    expect(await runCommand("app.publish", { app, version: 1 }, context)).toMatchObject({
      ok: true,
    });
    const run = async (input: object) =>
      runCommand("app.custom.interact", { app, ...input }, context);
    const inspected = await run({});
    expect(
      inspected.ok &&
        Value.Check(
          Type.Object({
            packageHash: Type.String({ pattern: "^[a-f0-9]{64}$" }),
          }),
          inspected.result,
        ),
    ).toBe(true);
    expect(inspected).toMatchObject({
      ok: true,
      result: {
        draft: false,
        status: "observed",
        controls: ['textbox "Lookup"', 'button "Go"', 'button "Details"'],
      },
    });
    const steps = [
      { fill: "Lookup", value: "Summer" },
      { click: "Go", expect: { query: { measure: "orders.count" }, changed: true } },
    ];
    expect(await run({ steps })).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [
          { reads: [{ method: "query", ok: true }], changed: true },
          { reads: [], changed: false },
        ],
      },
    });
    const error = await run({ steps: [{ click: "Details" }, { click: "Go" }] });
    expect(error).toMatchObject({
      ok: true,
      result: { status: "failed", steps: [{ target: "Details" }] },
    });
    expect(JSON.stringify(error)).toContain("cannot open details");
  }, 120_000);

  it("keeps completed steps when one step exceeds the read limit, even after the trace rolls over", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "many-reads";
    const source = `
import { dipper } from "@dipper/app-sdk";
export default function App() {
  const run = n => Promise.all(Array.from({length:n}, () => dipper.user.current()));
  return <main>
    <button onClick={() => run(17)}>Check</button>
    <button onClick={() => run(33)}>Overflow</button>
  </main>;
}`;
    expect(
      await runCommand(
        "app.custom.create",
        {
          app,
          title: "Many reads",
          files: { "src/App.tsx": source },
        },
        context,
      ),
    ).toMatchObject({ ok: true });
    const steps = [{ click: "Check" }, { click: "Check" }, { click: "Overflow" }];
    const answer = await runCommand("app.custom.interact", { app, draft: true, steps }, context);
    const reads = Array.from({ length: 17 }, () => ({ method: "user.current", ok: true }));
    expect(answer).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [
          { reads, problems: [] },
          { reads, problems: [] },
          { target: "Overflow", problems: [expect.stringContaining("32 reads")] },
        ],
      },
    });
  }, 120_000);

  it("refuses evidence if the published package changed after loading a saved check", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const sign = context.renderToken;
    if (sign === undefined) {
      throw new Error("Expected a hosted render token.");
    }
    const app = "revision-lab";
    const test = "tests/status.interaction.json";
    const check = JSON.stringify({ steps: [{ click: "Try", expect: { text: "Ready" } }] });
    const files = {
      "src/App.tsx": "export default function App(){return <main><button>Try</button>Ready</main>}",
      [test]: check,
    };
    expect(
      await runCommand("app.custom.create", { app, title: "Revision lab", files }, context),
    ).toMatchObject({ ok: true });
    expect(await runCommand("app.custom.test", { app, version: 1 }, context)).toMatchObject({
      ok: true,
      result: { checks: [{ path: test, status: "passed" }] },
    });
    expect(await runCommand("app.publish", { app, version: 1 }, context)).toMatchObject({
      ok: true,
    });
    // Token issuance is between reading the check and opening Chromium. Simulate an
    // update to the saved test in this disposable repo, without relying on a timer.
    const result = await runCommand(
      "app.custom.interact",
      { app, test },
      {
        ...context,
        renderToken: (scope) => {
          writeFileSync(
            join(hosted.config.repoDir, "apps", app, test),
            check.replace("Ready", "Done"),
          );
          return sign(scope);
        },
      },
    );
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
  }, 120_000);

  it("does not accept hidden option text or a failed query as evidence for a saved check", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "message-lab";
    const test = "tests/message.interaction.json";
    const steps = [{ click: "Refresh", expect: { text: "Complete" } }];
    const source = `
import { dipper } from "@dipper/app-sdk";
export default function App() {
  const read = () => dipper.query({measures:["orders.count"]}).catch(() => {});
  return <main>
    <select aria-label="Status"><option>Pending</option><option>Complete</option></select>
    <button>Refresh</button><button onClick={read}>Count</button>
  </main>;
}`;
    const created = await runCommand(
      "app.custom.create",
      {
        app,
        title: "Message lab",
        files: { "src/App.tsx": source, [test]: JSON.stringify({ steps }) },
      },
      context,
    );
    expect(created).toMatchObject({ ok: true });
    expect(await runCommand("app.custom.test", { app, version: 1 }, context)).toMatchObject({
      ok: true,
      result: { checks: [{ path: test, status: "failed", live: false }] },
    });
    expect(await runCommand("app.publish", { app, version: 1 }, context)).toMatchObject({
      ok: false,
    });
    const run = async (input: object) =>
      runCommand("app.custom.interact", { app, draft: true, ...input }, context);
    expect(await run({ test })).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [{ problems: [expect.stringContaining("Complete")] }],
      },
    });
    expect(
      await run({ steps: [{ click: "Count", expect: { query: { measure: "orders.count" } } }] }),
    ).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [{ reads: [{ method: "query", measures: ["orders.count"], ok: false }] }],
      },
    });
  }, 120_000);
});
