// Captures and a saved check's replay on a hosted server, where Chromium opens pages with a render
// token. export-evidence.stack.test.ts holds what counts as evidence there.
import { runCommand, Screenshot } from "@dipper/core";
import { ExportedFile } from "@dipper/core/browser";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resultOf } from "../test/envelope.ts";
import { inputs, startHosted, type Hosted } from "../test/export-harness.ts";

describe("hosted mode (render tokens)", () => {
  let hosted: Hosted;
  beforeAll(async () => {
    hosted = await startHosted();
  }, 60_000);
  afterAll(async () => {
    await hosted.close();
  });

  it("draws the current custom draft in its sandbox rather than a blank frame", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "preview-lab";
    const pictures = new Set<string>();
    for (const color of ["red", "blue"]) {
      const files = {
        "src/App.tsx": `export default function App(){return <main style={{background: "${color}",height:"100vh"}}>Sales</main>}`,
      };
      const write =
        color === "red"
          ? await runCommand("app.custom.create", { app, title: "Preview Lab", files }, context)
          : await runCommand("app.custom.edit", { app, files }, context);
      expect(write).toMatchObject({ ok: true });
      const shot = await runCommand("view.screenshot", { app, draft: true }, context);
      pictures.add(resultOf(Screenshot, shot).base64);
    }
    expect(pictures.size).toBe(2);
  }, 120_000);

  it("replays the same saved check on a dead button, a stale result and the repaired draft", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "filter-lab";
    const test = "tests/period.interaction.json";
    const time = { dimension: "orders.ordered_at", dateRange: ["2025-03-03", "2025-03-09"] };
    const query = { measure: "orders.count", time };
    const steps = [
      { fill: "Start", value: "2025-03-03" },
      { select: "Week", value: "Second" },
      { click: "Recount", expect: { query, changed: true, text: "New count:" } },
    ];
    const source = (button: string, update: boolean) => `
import { useEffect, useState } from "react";
import { dipper } from "@dipper/app-sdk";
export default function App() {
  const [start, setStart] = useState("2025-03-01");
  const [end, setEnd] = useState("2025-03-02");
  const [label, setLabel] = useState("Not counted");
  const count = async () => {
    const result = await dipper.query({ measures: ["orders.count"],
      timeDimensions: [{dimension: "orders.ordered_at", dateRange:[start, end]}] });
    if (${String(update)}) setLabel("New count: " + String(result.rows[0]["orders.count"]));
  };
  useEffect(() => { void dipper.query({ measures: ["orders.count"], timeDimensions: [${JSON.stringify(time)}] }); }, []);
  return <form noValidate onSubmit={e => {e.preventDefault(); void count()}}>
    <label>Start<input type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
    <label>Week<select value={end} onChange={e => setEnd(e.target.value)}>
      <option value="2025-03-02">First</option><option value="2025-03-09">Second</option>
    </select></label>
    <button ${button}>Recount</button><p>{label}</p>
    <button type="button" onClick={() => dipper.preferences.set("x", "y").catch(() => {})}>Save</button>
  </form>;
}`;
    const files = {
      "src/App.tsx": source('type="submit"', true),
      [test]: JSON.stringify({ steps }),
    };
    const create = await runCommand(
      "app.custom.create",
      {
        app,
        title: "Filter lab",
        files,
        capabilities: { queries: ["orders.count", time.dimension], preferences: true },
      },
      context,
    );
    expect(create).toMatchObject({ ok: true });
    const run = async (input: object) =>
      runCommand("app.custom.interact", { app, draft: true, ...input }, context);
    const broken = await run({ test });
    expect(broken).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        initial: { reads: [expect.objectContaining({ ok: true })] },
        steps: [
          {},
          {},
          {
            reads: [],
            changed: false,
            problems: [
              expect.stringContaining("form submission"),
              expect.stringContaining("change"),
              expect.stringContaining("New count"),
              expect.stringContaining("query"),
            ],
          },
        ],
      },
    });
    for (const update of [false, true]) {
      const edited = await runCommand(
        "app.custom.edit",
        {
          app,
          files: { "src/App.tsx": source('type="button" onClick={count}', update) },
        },
        context,
      );
      expect(edited).toMatchObject({ ok: true });
      expect(await run({ test })).toMatchObject({
        ok: true,
        result: {
          status: update ? "passed" : "failed",
          steps: [
            {},
            {},
            {
              changed: update,
              reads: [
                {
                  method: "query",
                  ok: true,
                  measures: [query.measure],
                  timeDimensions: [time],
                  rows: 1,
                },
              ],
            },
          ],
        },
      });
    }
    expect(await run({ steps: [{ click: "Save" }] })).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [{ reads: [{ method: "preferences.set", ok: false }] }],
      },
    });
    expect(await run({ steps: [{ click: "Recount", expect: { query } }] })).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [{ reads: [{ ok: true }], problems: [expect.stringContaining("query")] }],
      },
    });
  }, 120_000);

  it("renders export.app and view.screenshot with a render cookie when the picker is off", async () => {
    const pdf = await runCommand(
      "export.app",
      { app: "weekly-sales", inputs, format: "pdf" },
      await hosted.context("sam@acme.com", { name: "web", via: "session" }),
    );
    const { base64 } = resultOf(ExportedFile, pdf);
    expect(Buffer.from(base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");

    const shot = await runCommand(
      "view.screenshot",
      { app: "weekly-sales", inputs, component: "rev" },
      await hosted.context("sam@acme.com", { name: "chat" }),
    );
    const picture = Buffer.from(resultOf(Screenshot, shot).base64, "base64");
    expect(picture.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  }, 120_000);
});
