// export.app and view.screenshot end to end: the web server draws the fixture app over the local
// Cube, and Chromium captures it once the page marks itself ready.
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, mkdtempDisposable, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  memoryStores,
  memoryAudit,
  memoryLedger,
  Screenshot,
  readTestStack,
  runCommand,
  type Config,
  type Context,
  type SummaryWriter,
  type Surface,
} from "@dipper/core";
import { ExportedFile } from "@dipper/core/browser";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resultOf } from "../test/envelope.ts";
import { call, portOf } from "../test/http-harness.ts";
import { copyRepoSnapshot } from "../test/repo-copy.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import { onFreePort } from "./free-port.ts";
import { startServer } from "./server.ts";

const settings = readTestStack();
const stores = memoryStores(() => undefined, { testAudit: true });

async function isolatedDirs(root: string): Promise<{ dataDir: string; repoDir: string }> {
  const dataDir = join(root, "data");
  const repoDir = join(root, "repo");
  await mkdir(dataDir, { recursive: true });
  await copyRepoSnapshot(settings.repoDir, repoDir);
  return { dataDir, repoDir };
}

// Three weeks of Acme's made-up orders (`pnpm acme`).
const inputs = { range: { operator: "between", start: "2025-02-24", end: "2025-03-16" } };

let server: Server;
let config: Config;

beforeAll(async () => {
  // Port 0 picks a free port; export.app then opens pages on the port the server got.
  server = await startServer({ ...settings, webUrl: "http://127.0.0.1:0" }, { dev: false, stores });
  const port = portOf(server);
  config = { ...settings, webUrl: `http://127.0.0.1:${String(port)}` };
}, 60_000);

afterAll(() => {
  server.close();
});

async function exportAs(email: string, input: object) {
  return runCommand(
    "export.app",
    input,
    await contextFor(config, email, { name: "cli", via: "process", scope: "write" }, { stores }),
  );
}

async function exported(email: string, input: object) {
  const file = resultOf(ExportedFile, await exportAs(email, input));
  return { ...file, bytes: Buffer.from(file.base64, "base64") };
}

describe("export.app", () => {
  it("renders the app as a PDF once the page is ready", async () => {
    const file = await exported("sam@acme.com", { app: "weekly-sales", inputs, format: "pdf" });
    expect(file).toMatchObject({ filename: "weekly-sales.pdf", type: "application/pdf" });
    expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
  }, 120_000);

  it("renders the app, and one component, as PNGs", async () => {
    const app = await exported("sam@acme.com", { app: "weekly-sales", inputs, format: "png" });
    const tile = await exported("sam@acme.com", {
      app: "weekly-sales",
      inputs,
      format: "png",
      component: "rev",
    });
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    expect(app).toMatchObject({ filename: "weekly-sales.png", type: "image/png" });
    expect(app.bytes.subarray(0, 4)).toEqual(signature);
    expect(tile.filename).toBe("weekly-sales-rev.png");
    expect(tile.bytes.subarray(0, 4)).toEqual(signature);
    // The tile is a part of the page, so its image is smaller.
    expect(tile.bytes.length).toBeLessThan(app.bytes.length);
  }, 120_000);

  it("answers not_found for an app outside the person's groups", async () => {
    expect(await exportAs("sam@acme.com", { app: "margins", format: "pdf" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});

describe("view.screenshot", () => {
  it("draws the app and one component as JPEGs small enough for the AI model", async () => {
    const context = await contextFor(config, "sam@acme.com", { name: "chat" });
    const sizes: number[] = [];
    for (const input of [
      { app: "weekly-sales", inputs },
      { app: "weekly-sales", inputs, component: "rev" },
    ]) {
      const shot = resultOf(Screenshot, await runCommand("view.screenshot", input, context));
      const bytes = Buffer.from(shot.base64, "base64");
      expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(bytes.length).toBeLessThanOrEqual(1_500_000);
      sizes.push(bytes.length);
    }
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
  }, 120_000);
});

it("summarizes Acme's chart in a private draft with real rows and a Chromium capture", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "summary-draft-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const local = { ...settings, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const preview = await startServer(local, { dev: false, stores });
  try {
    const ctx = await contextFor(
      { ...local, webUrl: `http://127.0.0.1:${String(portOf(preview))}` },
      "maya@acme.com",
      { name: "web", via: "picker" },
      { stores },
    );
    const app = "weekly-sales";
    const component = {
      id: "briefing",
      type: "dynamic_summary",
      prompt: "Describe the weekly trend.",
      context: ["rev_trend"],
      screenshots: true,
      refresh: { kind: "manual" },
    };
    const edited = await runCommand(
      "app.edit",
      { app, ops: [{ op: "component.add", component }] },
      ctx,
    );
    expect(edited).toMatchObject({ ok: true, result: { problems: [] } });
    const calls: Parameters<SummaryWriter["generate"]>[0][] = [];
    const summaryWriter: SummaryWriter = {
      model: "test/fast",
      supportsImages: true,
      generate: async (input) => {
        calls.push(input);
        return Promise.resolve({
          text: "**Weekly sales**",
          usage: {
            costUsd: 0,
            inputTokens: 1,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          hostKey: false,
        });
      },
    };
    const target = { app, component: component.id, inputs, draft: true };
    const result = await runCommand("app.summary", target, {
      ...ctx,
      summaryWriter,
      ledger: memoryLedger(),
    });
    expect(result).toMatchObject({ ok: true, result: { text: "**Weekly sales**" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.data).toContain("sales.net_revenue");
    expect(calls[0]?.data).not.toContain("orders.average_order_value");
    expect(calls[0]?.images).toHaveLength(1);
    expect(calls[0]?.images[0]).toStartWith("/9j/");
    expect(await runCommand("app.summary.get", target, ctx)).toEqual(result);
  } finally {
    preview.close();
  }
}, 120_000);

/** Draws one bar for each of the answer's rows. It throws when it isn't given its column. */
const SHARED = `// Horizontal bars, one for each row.
import type { ComponentProps } from "@dipper/component-sdk";
export default function Bars({ data, options, size }: ComponentProps) {
  if (size.height < 150) throw new Error("The body is " + size.height + " pixels tall.");
  const values = (data?.rows ?? []).map((row) => Number(row[String(options.value)] ?? 0));
  if (values.length === 0 || values.some(Number.isNaN)) throw new Error("No values.");
  const most = Math.max(...values);
  return <div>{values.map((value, i) => (
    <p key={i} style={{ background: "var(--theme-good)", height: 24, width: 100 * value / most + "%" }}>{value}</p>
  ))}</div>;
}`;

it("draws a chat answer with a component everyone here shares", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "shared-answer-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const folder = join(repoDir, "components/bars");
  await mkdir(folder, { recursive: true });
  writeFileSync(join(folder, "index.tsx"), SHARED);
  const value = { type: "field", title: "Value", required: true };
  writeFileSync(join(folder, "options.json"), JSON.stringify({ value }));
  // The server draws the answer on its own page, so its settings name the port it gets.
  const webUrl = await onFreePort("http://127.0.0.1:5790");
  const local = { ...settings, dataDir, repoDir, webUrl };
  const preview = await startServer(local, { dev: false, stores });
  try {
    const measure = "sales.net_revenue";
    const asked = await call(portOf(preview), "/api/commands/answer.export?as=maya@acme.com", {
      method: "POST",
      body: {
        format: "png",
        line: "Net revenue by channel",
        dataset: { measures: [measure], dimensions: ["sales.sales_channel"] },
        component: {
          type: "custom",
          source: "workspace.bars",
          title: "Net revenue",
          options: { value: measure },
        },
      },
    });
    expect(asked.body).toStartWith('{"ok":true');
    const Answer = Type.Object({ ok: Type.Literal(true), result: ExportedFile });
    const { result } = Value.Parse(Answer, JSON.parse(asked.body));
    expect(result.type).toBe("image/png");
  } finally {
    preview.close();
  }
}, 120_000);

/** Fails unless its frame measures the card's body, which a capture at 2x once halved. */
const MEASURES = `import type { ComponentProps } from "@dipper/component-sdk";
export default function Measures({ data, size }: ComponentProps) {
  if (size.height < 150) throw new Error("The body is " + size.height + " pixels tall.");
  return <p>{data?.rows.length} rows</p>;
}`;

it("draws a custom component at its full size, and refuses to publish one that throws", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "custom-component-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const local = { ...settings, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const preview = await startServer(local, { dev: false, stores });
  try {
    const context = await contextFor(
      { ...local, webUrl: `http://127.0.0.1:${String(portOf(preview))}` },
      "maya@acme.com",
      { name: "web", via: "picker" },
      { stores },
    );
    const app = "weekly-sales";
    const edit = async (ops: readonly object[]) => runCommand("app.edit", { app, ops }, context);
    const code = (text: string) => ({
      op: "component.code",
      name: "measures",
      files: { "index.tsx": text },
    });
    const component = {
      id: "measures",
      type: "custom",
      source: "components/measures/index.tsx",
      dataset: "by_channel",
      at: { x: 0, y: 200, w: 6, h: 14 },
    };
    expect(await edit([code(MEASURES), { op: "component.add", component }])).toMatchObject({
      ok: true,
      result: { problems: [] },
    });
    expect(await runCommand("app.publish", { app }, context)).toMatchObject({ ok: true });
    await edit([code('export default function Broken() { throw new Error("No good"); }')]);
    const refused = await runCommand("app.publish", { app }, context);
    expect(JSON.stringify(refused)).toContain("measures doesn't draw: No good");
  } finally {
    preview.close();
  }
}, 120_000);

/** The same chart and 3D drawing twice: as libraries draw them unasked, and made easy to capture. */
const CHART = (animation: boolean) => `import ReactECharts from "echarts-for-react";
export default function Chart() {
  return <ReactECharts style={{ height: 180 }} option={{ animation: ${String(animation)},
    xAxis: { type: "category", data: ["Hoodie", "Tee"] }, yAxis: { type: "value" },
    series: [{ type: "bar", data: [48, 12] }] }} />;
}`;
const BOX = (preserveDrawingBuffer: boolean) => `import { Canvas } from "@react-three/fiber";
export default function Box() {
  return <Canvas ${preserveDrawingBuffer ? "gl={{ preserveDrawingBuffer: true }}" : ""} camera={{ position: [2, 2, 3] }}>
    <mesh><boxGeometry args={[2, 2, 2]} /><meshBasicMaterial color="#06c" /></mesh>
  </Canvas>;
}`;

it("captures an ECharts chart and a 3D drawing finished, with the libraries' own defaults", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "library-defaults-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const local = { ...settings, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const preview = await startServer(local, { dev: false, stores });
  try {
    const context = await contextFor(
      { ...local, webUrl: `http://127.0.0.1:${String(portOf(preview))}` },
      "maya@acme.com",
      { name: "web", via: "picker" },
      { stores },
    );
    const app = "weekly-sales";
    const codes = {
      // Its shadow falls on the next card, so each pair below has the same kind of card above it.
      above: CHART(false),
      moving: CHART(true),
      still: CHART(false),
      box: BOX(false),
      kept: BOX(true),
    };
    const ops = Object.entries(codes).flatMap(([id, text], index) => [
      { op: "component.code", name: id, files: { "index.tsx": text } },
      {
        op: "component.add",
        component: {
          id,
          type: "custom",
          title: "Card",
          source: `components/${id}/index.tsx`,
          at: { x: 0, y: 200 + index * 14, w: 6, h: 14 },
        },
      },
    ]);
    expect(await runCommand("app.edit", { app, ops }, context)).toMatchObject({
      ok: true,
      result: { problems: [] },
    });
    const picture = async (component: string) => {
      const shot = await runCommand("view.screenshot", { app, draft: true, component }, context);
      if (!shot.ok || !Value.Check(Screenshot, shot.result)) {
        throw new Error(`view.screenshot failed: ${JSON.stringify(shot)}`);
      }
      return shot.result.base64;
    };
    expect((await picture("moving")) === (await picture("still"))).toBe(true);
    expect((await picture("box")) === (await picture("kept"))).toBe(true);
  } finally {
    preview.close();
  }
}, 120_000);

describe("hosted mode (render tokens)", () => {
  let hostedRoot = "";
  let hostedServer: Server | undefined;
  let hostedConfig: Config;

  // Writes need an audit log, which a signed-in workspace gets from its stores, not its config.
  async function hostedContext(email: string, surface: Surface): Promise<Context> {
    const context = await contextFor(hostedConfig, email, surface);
    return { ...context, audit: memoryAudit() };
  }

  beforeAll(async () => {
    const auth = {
      secret: "hosted-stack-test-secret-with-32-plus-chars",
    };
    hostedRoot = await mkdtemp(join(tmpdir(), "hosted-export-"));
    const { dataDir, repoDir } = await isolatedDirs(hostedRoot);
    const hosted = {
      ...settings,
      dataDir,
      repoDir,
      webUrl: "http://127.0.0.1:0",
      publicUrl: "https://acme.dipper.example",
      auth,
    };
    const signIn = fakeSignIn({ methods: ["email"] });
    hostedServer = await startServer(hosted, { dev: false, signIn });
    hostedConfig = { ...hosted, webUrl: `http://127.0.0.1:${String(portOf(hostedServer))}` };
  }, 60_000);

  afterAll(async () => {
    hostedServer?.close();
    if (hostedRoot !== "") {
      await rm(hostedRoot, { recursive: true, force: true });
    }
  });

  it("draws the current custom draft in its sandbox rather than a blank frame", async () => {
    const context = await hostedContext("maya@acme.com", { name: "chat" });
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
    const context = await hostedContext("maya@acme.com", { name: "chat" });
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

  it("distinguishes inspection and delayed field reads from a working button in a published app", async () => {
    const context = await hostedContext("maya@acme.com", { name: "chat" });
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
    const context = await hostedContext("maya@acme.com", { name: "chat" });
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
    const context = await hostedContext("maya@acme.com", { name: "chat" });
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
            join(hostedConfig.repoDir, "apps", app, test),
            check.replace("Ready", "Done"),
          );
          return sign(scope);
        },
      },
    );
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
  }, 120_000);

  it("does not accept hidden option text or a failed query as evidence for a saved check", async () => {
    const context = await hostedContext("maya@acme.com", { name: "chat" });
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

  it("renders export.app and view.screenshot with a render cookie when the picker is off", async () => {
    const pdf = await runCommand(
      "export.app",
      { app: "weekly-sales", inputs, format: "pdf" },
      await hostedContext("sam@acme.com", { name: "web", via: "session" }),
    );
    const { base64 } = resultOf(ExportedFile, pdf);
    expect(Buffer.from(base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");

    const shot = await runCommand(
      "view.screenshot",
      { app: "weekly-sales", inputs, component: "rev" },
      await hostedContext("sam@acme.com", { name: "chat" }),
    );
    const picture = Buffer.from(resultOf(Screenshot, shot).base64, "base64");
    expect(picture.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  }, 120_000);
});
