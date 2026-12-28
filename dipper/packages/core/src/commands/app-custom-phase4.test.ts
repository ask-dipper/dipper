// Tests for custom app runtime commands: the app's own Python functions (app.custom.function)
// and host-gated action preview/execution (app.custom.action.preview / app.custom.action.run).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { CustomActionPreview } from "../apps/custom/schema.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { returnedFixture, functionSandbox, type Start } from "../functions/fixtures.ts";
import { doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { matching } from "../test/matching.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

const APP_TSX = `export default function App() { return <main>Winback Lab</main>; }\n`;
const FORECAST_PY = `"""What a discount may bring in."""


def run(discount: int = 15):
    return {"p50": discount * 100}
`;

const GROWTH_PY = `import dipper
import pandas as pd

trend = dipper.function("builtins.stats.trend")


def run(rows: list[dict]):
    return trend(pd.DataFrame(rows), "sales", "day")
`;
const READS_PY = `import dipper

latest = dipper.function("workspace.latest")


def run():
    return latest()
`;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await shareCustomApp(repo, {
    app: "winback-lab",
    title: "Winback Lab",
    capabilities: {
      functions: ["forecast", "growth", "reads"],
      actions: ["app.create"],
    },
    files: {
      "src/App.tsx": APP_TSX,
      "functions/forecast.py": FORECAST_PY,
      "functions/growth.py": GROWTH_PY,
      "functions/reads.py": READS_PY,
    },
  });
});

const runFunction = async (email: string, input: object, extras: Partial<Context> = {}) =>
  runCommand(
    "app.custom.function",
    { app: "winback-lab", ...input },
    { ...repo.as(email), ...extras },
  );

const CREATE_BRIEF = {
  command: "app.create",
  input: { app: "winback-brief", title: "Winback Brief" },
};

const preview = async (email: string, action: object) =>
  repo.run(email, "app.custom.action.preview", { app: "winback-lab", ...action });

const runAction = async (email: string, action: object) =>
  repo.run(email, "app.custom.action.run", { app: "winback-lab", ...action });

/** A sandbox whose Python returned these values, keeping what each run was sent. */
const returning = (values: Record<string, unknown>, received: Start[] = []) =>
  functionSandbox(() => ({ ...returnedFixture(), summary: null, tables: {}, values }), received);

describe("app.custom.function", () => {
  it("runs the app's own function as any other, for a viewer, with the app's arguments", async () => {
    const received: Start[] = [];
    const sandbox = returning({ p50: 2000 }, received);
    const asked = { name: "forecast", params: { discount: 20 } };
    expect(await runFunction("sam@acme.com", asked, { sandbox })).toMatchObject({
      ok: true,
      result: {
        label: "Custom calculation",
        function: "apps.winback-lab.forecast",
        values: { p50: 2000 },
      },
    });
    expect(received).toMatchObject([
      {
        functions: { "apps.winback-lab.forecast": FORECAST_PY },
        given: { name: "apps.winback-lab.forecast", params: { discount: 20 } },
      },
    ]);
    const wrong = { name: "forecast", params: { price: 20 } };
    expect(await runFunction("sam@acme.com", wrong, { sandbox })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/It takes no price/u) },
    });
    expect(received).toHaveLength(1);
  });

  it("lets it use shared functions, and refuses one that reads through Dipper", async () => {
    const sandbox = returning({});
    const grown = { name: "growth", params: { rows: [] } };
    expect(await runFunction("sam@acme.com", grown, { sandbox })).toMatchObject({ ok: true });

    await mkdir(join(repo.repoDir, "functions"), { recursive: true });
    const reader = `"""The latest orders."""\nimport dipper\n\n\ndef run():\n    return dipper.query({})\n`;
    await writeFile(join(repo.repoDir, "functions/latest.py"), reader);
    expect(await runFunction("sam@acme.com", { name: "reads" }, { sandbox })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/reads through Dipper/u) },
    });
  });

  it("refuses undeclared functions, viewer draft runs, missing sandbox, and Python errors", async () => {
    const sandbox = returning({ ok: true });
    expect(await runFunction("omar@acme.com", { name: "secret_fn" }, { sandbox })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await runFunction("sam@acme.com", { name: "forecast" })).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });

    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "winback-lab",
      files: { "functions/forecast.py": "def run(): return {'v': 2}\n" },
    });
    const draft = { name: "forecast", draft: true };
    expect(await runFunction("sam@acme.com", draft, { sandbox })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    const failing = fakeSandbox(async (run) => {
      await run.read();
      run.write(doneLine({ error: "ZeroDivisionError: division by zero" }));
    });
    expect(await runFunction("omar@acme.com", draft, { sandbox: failing })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/ZeroDivisionError/u) },
    });
  });

  it("stops the sandbox container when the caller AbortSignal aborts", async () => {
    const controller = new AbortController();
    const slow = fakeSandbox(async (run) => {
      await run.read();
      controller.abort();
      await run.read();
    });
    const extras = { sandbox: slow, signal: controller.signal };
    expect(await runFunction("sam@acme.com", { name: "forecast" }, extras)).toMatchObject({
      ok: false,
    });
    expect(slow.stops).toBe(1);
  });
});

describe("app.custom.action.preview and app.custom.action.run", () => {
  it("refuses drafts, non-allowlisted commands, undeclared actions, and invalid target inputs", async () => {
    const draftBlocked = await preview("omar@acme.com", { ...CREATE_BRIEF, draft: true });
    expect(draftBlocked).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const notAllowlisted = await preview("omar@acme.com", {
      command: "source.remove",
      input: { source: "shopify" },
    });
    expect(notAllowlisted).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const undeclared = await preview("omar@acme.com", { command: "routine.create", input: {} });
    expect(undeclared).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const badInput = await preview("omar@acme.com", {
      command: "app.create",
      input: { app: "INVALID ID!" },
    });
    expect(badInput).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("blocks viewer approval and executes confirmed editor action through Dipper's registry", async () => {
    const viewerPreview = await preview("sam@acme.com", CREATE_BRIEF);
    expect(viewerPreview.ok).toBe(true);
    if (!viewerPreview.ok || !Value.Check(CustomActionPreview, viewerPreview.result)) {
      throw new Error("Expected valid CustomActionPreview");
    }
    expect(viewerPreview.result.canApprove).toBe(false);
    expect(viewerPreview.result.reason).toMatch(/editor/i);

    const viewerRun = await runAction("sam@acme.com", { ...CREATE_BRIEF, confirmed: true });
    expect(viewerRun).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const editorPreview = await preview("omar@acme.com", CREATE_BRIEF);
    expect(editorPreview).toMatchObject({
      ok: true,
      result: {
        app: "winback-lab",
        command: "app.create",
        role: "editor",
        canApprove: true,
      },
    });

    const editorRun = await runAction("omar@acme.com", { ...CREATE_BRIEF, confirmed: true });
    expect(editorRun).toMatchObject({
      ok: true,
      result: {
        command: "app.create",
        result: { id: "winback-brief", path: "/apps/winback-brief" },
      },
    });
  });
});
