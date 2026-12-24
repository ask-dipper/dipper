// Tests for Phase 4 custom app runtime commands: on-demand Python execution (app.python.run)
// and host-gated action preview/execution (app.custom.action.preview / app.custom.action.run).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { CustomActionPreview, CustomPythonResult } from "../apps/custom/schema.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

const APP_TSX = `export default function App() { return <main>Winback Lab</main>; }\n`;
const FORECAST_PY = `def run(params):
    return {"p50": params.get("discount", 15) * 100}
`;

const GROWTH_PY = `import dipper

trend = dipper.function("builtins.stats.trend")


def run(params):
    return trend(params["rows"], "sales", "day")["summary"]
`;
const READS_PY = `import dipper

latest = dipper.function("workspace.latest")


def run(params):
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

const runPython = async (email: string, input: object, extras: Partial<Context> = {}) =>
  runCommand("app.python.run", { app: "winback-lab", ...input }, { ...repo.as(email), ...extras });

const CREATE_BRIEF = {
  command: "app.create",
  input: { app: "winback-brief", title: "Winback Brief" },
};

const preview = async (email: string, action: object) =>
  repo.run(email, "app.custom.action.preview", { app: "winback-lab", ...action });

const runAction = async (email: string, action: object) =>
  repo.run(email, "app.custom.action.run", { app: "winback-lab", ...action });

describe("app.python.run", () => {
  it("sends the shared functions its code uses, and refuses one that reads through Dipper", async () => {
    let sent = "";
    const sandbox = fakeSandbox(async (run) => {
      sent = (await run.read()) ?? "";
      run.write(doneLine({ answer: JSON.stringify({ output: "Growing." }) }));
    });
    expect(await runPython("sam@acme.com", { fn: "growth" }, { sandbox })).toMatchObject({
      ok: true,
      result: { output: "Growing." },
    });
    expect(sent).toContain("builtins.stats.trend");

    await mkdir(join(repo.repoDir, "functions"), { recursive: true });
    const reader = `"""The latest orders."""\nimport dipper\n\n\ndef run():\n    return dipper.query({})\n`;
    await writeFile(join(repo.repoDir, "functions/latest.py"), reader);
    const refusal: unknown = expect.stringContaining("reads through Dipper");
    expect(await runPython("sam@acme.com", { fn: "reads" }, { sandbox })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: refusal },
    });
  });

  it("runs a declared Python function as a viewer and labels output Analysis", async () => {
    let sentCode = "";
    const sandbox = fakeSandbox(async (run) => {
      sentCode = (await run.read()) ?? "";
      run.write(
        doneLine({ printed: "trials=10000\n", answer: JSON.stringify({ output: { p50: 4200 } }) }),
      );
    });
    const res = await runPython(
      "sam@acme.com",
      { fn: "functions/forecast.py", input: { discount: 20 } },
      { sandbox },
    );
    expect(res.ok).toBe(true);
    if (!res.ok || !Value.Check(CustomPythonResult, res.result)) {
      throw new Error("Expected valid CustomPythonResult");
    }
    expect(res.result).toMatchObject({
      label: "Analysis",
      function: "forecast",
      draft: false,
      output: { p50: 4200 },
      printed: "trials=10000\n",
    });
    expect(sentCode).toContain("functions/forecast.py");
    expect(sentCode).toContain("discount");
  });

  it("refuses undeclared functions, viewer draft runs, missing sandbox, and Python errors", async () => {
    const okSandbox = fakeSandbox(async (run) => {
      await run.read();
      run.write(doneLine({ printed: "", answer: JSON.stringify({ output: { ok: true } }) }));
    });
    const undeclared = await runPython(
      "omar@acme.com",
      { fn: "secret_fn" },
      { sandbox: okSandbox },
    );
    expect(undeclared).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const noSandbox = await runPython("sam@acme.com", { fn: "forecast" });
    expect(noSandbox).toMatchObject({ ok: false, error: { code: "not_set_up" } });

    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "winback-lab",
      files: { "functions/forecast.py": "def run(p): return {'v': 2}\n" },
    });
    const viewerDraft = await runPython(
      "sam@acme.com",
      { fn: "forecast", draft: true },
      { sandbox: okSandbox },
    );
    expect(viewerDraft).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const failingSandbox = fakeSandbox(async (run) => {
      await run.read();
      run.write(doneLine({ printed: "", error: "ZeroDivisionError: division by zero" }));
    });
    const failed = await runPython(
      "omar@acme.com",
      { fn: "forecast", draft: true },
      { sandbox: failingSandbox },
    );
    expect(failed).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("stops the sandbox container when the caller AbortSignal aborts", async () => {
    const controller = new AbortController();
    const slowSandbox = fakeSandbox(async (run) => {
      await run.read();
      controller.abort();
      await run.read();
    });
    const res = await runPython(
      "sam@acme.com",
      { fn: "forecast" },
      { sandbox: slowSandbox, signal: controller.signal },
    );
    expect(res).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(slowSandbox.stops).toBe(1);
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

    const undeclared = await preview("omar@acme.com", { command: "alert.create", input: {} });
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

  it("approves for the support account what the command itself lets it run", async () => {
    await shareCustomApp(repo, {
      app: "modeling",
      title: "Modeling",
      capabilities: { actions: ["metric.draft"] },
      files: { "src/App.tsx": APP_TSX },
    });
    const action = {
      app: "modeling",
      command: "metric.draft",
      input: {
        cube: "orders",
        title: "Big orders",
        description: "Orders worth over $200.",
        type: "count",
        format: "number",
        better: "higher",
      },
    };
    const sam = repo.as("sam@acme.com");
    const support: Context = { ...sam, person: { ...sam.person, admin: false, support: true } };
    expect(await runCommand("app.custom.action.preview", action, support)).toMatchObject({
      ok: true,
      result: { canApprove: true },
    });
    // Past the permission check, this repo has no cube to add the metric to.
    const input = { ...action, confirmed: true };
    const ran = await runCommand("app.custom.action.run", input, support);
    expect(ran).toMatchObject({ ok: false, error: { code: "not_found" } });

    expect(await runCommand("app.custom.action.preview", action, sam)).toMatchObject({
      ok: true,
      result: {
        canApprove: false,
        reason: "metric.draft needs the developer role or higher, or Dipper's support account.",
      },
    });
  });
});
