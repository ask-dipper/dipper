// Tests for Phase 4 custom app runtime commands: on-demand Python execution (app.python.run)
// and host-gated action preview/execution (app.custom.action.preview / app.custom.action.run).
import { beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { CustomActionPreview, CustomPythonResult } from "../apps/custom/schema.ts";
import { runCommand } from "../registry.ts";
import { doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

const APP_TSX = `export default function App() { return <main>Winback Lab</main>; }\n`;
const FORECAST_PY = `def run(params):
    return {"p50": params.get("discount", 15) * 100}
`;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await repo.run("omar@acme.com", "app.custom.create", {
    app: "winback-lab",
    title: "Winback Lab",
    capabilities: {
      functions: ["forecast"],
      actions: ["app.create"],
    },
    files: {
      "src/App.tsx": APP_TSX,
      "functions/forecast.py": FORECAST_PY,
    },
  });
  const pub = await repo.run("omar@acme.com", "app.publish", { app: "winback-lab", version: 1 });
  if (!pub.ok) {
    throw new Error("Setup publish failed");
  }
  const shared = await repo.run("omar@acme.com", "app.set", {
    app: "winback-lab",
    visibility: "workspace",
  });
  if (!shared.ok) {
    throw new Error("Setup share failed");
  }
});

describe("app.python.run", () => {
  it("runs a declared Python function as a viewer and labels output Analysis", async () => {
    let sentCode = "";
    const sandbox = fakeSandbox(async (run) => {
      sentCode = (await run.read()) ?? "";
      run.write(
        doneLine({ printed: "trials=10000\n", answer: JSON.stringify({ output: { p50: 4200 } }) }),
      );
    });
    const res = await runCommand(
      "app.python.run",
      { app: "winback-lab", fn: "functions/forecast.py", input: { discount: 20 } },
      { ...repo.as("sam@acme.com"), sandbox },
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
    const undeclared = await runCommand(
      "app.python.run",
      { app: "winback-lab", fn: "secret_fn" },
      { ...repo.as("omar@acme.com"), sandbox: okSandbox },
    );
    expect(undeclared).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const noSandbox = await runCommand(
      "app.python.run",
      { app: "winback-lab", fn: "forecast" },
      repo.as("sam@acme.com"),
    );
    expect(noSandbox).toMatchObject({ ok: false, error: { code: "not_set_up" } });

    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "winback-lab",
      files: { "functions/forecast.py": "def run(p): return {'v': 2}\n" },
    });
    const viewerDraft = await runCommand(
      "app.python.run",
      { app: "winback-lab", fn: "forecast", draft: true },
      { ...repo.as("sam@acme.com"), sandbox: okSandbox },
    );
    expect(viewerDraft).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const failingSandbox = fakeSandbox(async (run) => {
      await run.read();
      run.write(doneLine({ printed: "", error: "ZeroDivisionError: division by zero" }));
    });
    const failed = await runCommand(
      "app.python.run",
      { app: "winback-lab", fn: "forecast", draft: true },
      { ...repo.as("omar@acme.com"), sandbox: failingSandbox },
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
    const res = await runCommand(
      "app.python.run",
      { app: "winback-lab", fn: "forecast" },
      { ...repo.as("sam@acme.com"), sandbox: slowSandbox, signal: controller.signal },
    );
    expect(res).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(slowSandbox.stops).toBe(1);
  });
});

describe("app.custom.action.preview and app.custom.action.run", () => {
  it("refuses drafts, non-allowlisted commands, undeclared actions, and invalid target inputs", async () => {
    const draftBlocked = await runCommand(
      "app.custom.action.preview",
      {
        app: "winback-lab",
        command: "app.create",
        input: { app: "winback-brief", title: "Winback Brief" },
        draft: true,
      },
      repo.as("omar@acme.com"),
    );
    expect(draftBlocked).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const notAllowlisted = await runCommand(
      "app.custom.action.preview",
      { app: "winback-lab", command: "source.remove", input: { source: "shopify" } },
      repo.as("omar@acme.com"),
    );
    expect(notAllowlisted).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const undeclared = await runCommand(
      "app.custom.action.preview",
      { app: "winback-lab", command: "alert.create", input: {} },
      repo.as("omar@acme.com"),
    );
    expect(undeclared).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const badInput = await runCommand(
      "app.custom.action.preview",
      { app: "winback-lab", command: "app.create", input: { app: "INVALID ID!" } },
      repo.as("omar@acme.com"),
    );
    expect(badInput).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("blocks viewer approval and executes confirmed editor action through Dipper's registry", async () => {
    const viewerPreview = await runCommand(
      "app.custom.action.preview",
      {
        app: "winback-lab",
        command: "app.create",
        input: { app: "winback-brief", title: "Winback Brief" },
      },
      repo.as("sam@acme.com"),
    );
    expect(viewerPreview.ok).toBe(true);
    if (!viewerPreview.ok || !Value.Check(CustomActionPreview, viewerPreview.result)) {
      throw new Error("Expected valid CustomActionPreview");
    }
    expect(viewerPreview.result.canApprove).toBe(false);
    expect(viewerPreview.result.reason).toMatch(/editor/i);

    const viewerRun = await runCommand(
      "app.custom.action.run",
      {
        app: "winback-lab",
        command: "app.create",
        input: { app: "winback-brief", title: "Winback Brief" },
        confirmed: true,
      },
      repo.as("sam@acme.com"),
    );
    expect(viewerRun).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const editorPreview = await runCommand(
      "app.custom.action.preview",
      {
        app: "winback-lab",
        command: "app.create",
        input: { app: "winback-brief", title: "Winback Brief" },
      },
      repo.as("omar@acme.com"),
    );
    expect(editorPreview).toMatchObject({
      ok: true,
      result: {
        app: "winback-lab",
        command: "app.create",
        role: "editor",
        canApprove: true,
      },
    });

    const editorRun = await runCommand(
      "app.custom.action.run",
      {
        app: "winback-lab",
        command: "app.create",
        input: { app: "winback-brief", title: "Winback Brief" },
        confirmed: true,
      },
      repo.as("omar@acme.com"),
    );
    expect(editorRun).toMatchObject({
      ok: true,
      result: {
        command: "app.create",
        result: { id: "winback-brief", path: "/apps/winback-brief" },
      },
    });
  });
});
