// What counts as evidence that a custom app works, on a hosted server. A file of its own, so CI can
// run it beside export-hosted.stack.test.ts.
import { runCommand, Screenshot } from "@dipper/core";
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
      "app.create",
      {
        kind: "custom",
        app,
        title: "Lookup lab",
        files: { "src/App.tsx": source },
        capabilities: { queries: ["orders.count"] },
      },
      context,
    );
    expect(create).toMatchObject({ ok: true });
    expect(
      await runCommand("draft.publish", { kind: "app", name: app, version: 1 }, context),
    ).toMatchObject({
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

  it("pictures a dialog that steps open, and takes none when a step fails", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "card-board";
    const source = `
import { useState } from "react";
export default function App() {
  const [open, setOpen] = useState(false);
  return <main>
    <button onClick={() => setOpen(true)}>Open card</button>
    {open ? <dialog open>Card details</dialog> : null}
  </main>;
}`;
    expect(
      await runCommand(
        "app.create",
        { kind: "custom", app, title: "Card board", files: { "src/App.tsx": source } },
        context,
      ),
    ).toMatchObject({ ok: true });
    const draw = async (input: object) => {
      const shot = await runCommand("view.screenshot", { app, draft: true, ...input }, context);
      return shot.ok ? Value.Parse(Screenshot, shot.result).base64 : shot.error.message;
    };
    const closed = await draw({});
    const opened = await draw({
      steps: [{ click: "Open card", expect: { text: "Card details" } }],
    });
    expect(opened).toStartWith("/9j/");
    expect(opened).not.toBe(closed);
    expect(await draw({ steps: [{ click: "Missing" }] })).toContain("Couldn't click “Missing”");
  }, 120_000);
});
