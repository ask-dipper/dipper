import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";

// The small slice of Pi-Bolt's API used here, so tests can run without the host installed.
interface Context {
  cwd: string;
  signal?: AbortSignal | undefined;
  hasUI: boolean;
  ui: { notify(message: string, severity: "warning"): void };
}
export interface Events {
  tool_result(
    event: { toolName: string; input: { path?: unknown }; isError: boolean },
    ctx: Context,
  ): void;
  turn_end(
    event: { entries: readonly unknown[]; outcome: string },
    ctx: Context,
  ): Promise<{ entries: readonly unknown[] } | undefined>;
}
interface Host {
  on<K extends keyof Events>(event: K, handler: Events[K]): void;
  exec(
    command: string,
    args: string[],
    options: { cwd: string; signal: AbortSignal | undefined; timeout: number; maxBuffer: number },
  ): Promise<{ code: number; stdout: string; killed: boolean }>;
}

const UI_FILE = /\.(?:[jt]sx?|css|s[ac]ss|less|html|vue|svelte|astro)$/i;
const LOCAL_LAUNCHER = resolve(homedir(), ".agents/skills/impeccable/scripts/impeccable");

function localFile(root: string, path: string): string | undefined {
  try {
    const file = realpathSync(path);
    const rel = relative(root, file);
    if (rel.startsWith(`..${sep}`) || isAbsolute(rel) || !UI_FILE.test(file)) {
      return undefined;
    }
    return statSync(file).isFile() ? file : undefined;
  } catch {
    // A later tool call can remove a file before the turn ends.
    return undefined;
  }
}

interface Finding {
  file: string;
  line: number;
  antipattern: string;
  snippet: string;
}

function isFinding(value: unknown): value is Finding {
  return (
    typeof value === "object" &&
    value !== null &&
    "file" in value &&
    typeof value.file === "string" &&
    "line" in value &&
    typeof value.line === "number" &&
    "antipattern" in value &&
    typeof value.antipattern === "string" &&
    "snippet" in value &&
    typeof value.snippet === "string"
  );
}

async function scan(pi: Host, ctx: Context, paths: readonly string[]): Promise<string | undefined> {
  const root = realpathSync(ctx.cwd);
  const files = paths.map((path) => localFile(root, path)).filter((path) => path !== undefined);
  const targets = [...new Set(files)];
  if (targets.length === 0) {
    return undefined;
  }

  const command = existsSync(LOCAL_LAUNCHER) ? LOCAL_LAUNCHER : "impeccable";
  const result = await pi.exec(command, ["detect", "--json", ...targets], {
    cwd: ctx.cwd,
    signal: ctx.signal,
    timeout: 5000,
    maxBuffer: 256 * 1024,
  });
  if (result.killed || (result.code !== 0 && result.code !== 2)) {
    throw new Error(`Detector exited with status ${String(result.code)}`);
  }

  const report: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(report)) {
    throw new Error("Expected a list of findings");
  }
  const findings = report.filter(isFinding);
  if (findings.length === 0) {
    return undefined;
  }

  const lines = findings.slice(0, 5).map(({ file, line, antipattern, snippet }) => {
    const location = relative(root, resolve(root, file));
    return `- ${location}:${String(line)} [${antipattern}] ${snippet.replace(/\s+/g, " ").slice(0, 240)}`;
  });
  const more =
    findings.length > lines.length
      ? ` (${String(lines.length)} of ${String(findings.length)})`
      : "";
  return `Impeccable design lint${more}. Review these findings against the brief:\n${lines.join("\n")}`;
}

export default function impeccable(pi: Host): void {
  const touched = new Set<string>();
  let warned = false;

  pi.on("tool_result", (event, ctx) => {
    if (event.isError || (event.toolName !== "edit" && event.toolName !== "write")) {
      return;
    }
    const path = event.input.path;
    if (typeof path === "string" && UI_FILE.test(path)) {
      touched.add(resolve(ctx.cwd, path));
    }
  });

  pi.on("turn_end", async (event, ctx) => {
    const paths = [...touched];
    touched.clear();
    if (paths.length === 0 || event.outcome !== "completed") {
      return undefined;
    }

    try {
      const content = await scan(pi, ctx, paths);
      if (content === undefined) {
        return undefined;
      }
      return {
        entries: [
          ...event.entries,
          { type: "custom_message", customType: "impeccable-findings", content, display: false },
        ],
      };
    } catch (error) {
      if (!warned && ctx.signal?.aborted !== true && ctx.hasUI) {
        warned = true;
        const reason = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Impeccable scan did not run: ${reason}.`, "warning");
      }
      return undefined;
    }
  });
}
