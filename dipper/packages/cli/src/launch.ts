// `pnpm dipper` adds local stack settings. Anonymous help doesn't need them.
import { spawnSync } from "node:child_process";
import { enableCompileCache } from "node:module";
import { fileURLToPath } from "node:url";
import { needsStack, wantsJson } from "./arguments.ts";
import { compileCacheDir } from "./compile-cache.ts";
import { runCli } from "./main.ts";
import { terminal } from "./terminal.ts";

const setup = fileURLToPath(new URL("../../../stack/client.sh", import.meta.url));
const cli = fileURLToPath(new URL("./main.ts", import.meta.url));

async function launch(args: string[]): Promise<number> {
  // The setup script can fail without starting the CLI. Flag a successful handoff on fd 3,
  // separate from stdin, stderr and the result the caller reads on stdout. The address is where
  // `pnpm web` starts unless told otherwise. Once the CLI runs, a server that is up says its own.
  const handoff =
    'export DIPPER_WEB_URL="${DIPPER_WEB_URL:-http://127.0.0.1:5173}"; printf 1 >&3; exec 3>&-; exec "$@"';
  const child = spawnSync(
    "bash",
    [setup, "bash", "-c", handoff, "dipper", process.execPath, cli, ...args],
    { stdio: ["inherit", "inherit", "inherit", "pipe"], encoding: "utf8" },
  );
  if (child.error !== undefined) {
    terminal.err(`dipper: ${child.error.message}`);
  }
  const started = child.error === undefined && child.output[3] === "1";
  if (wantsJson(args) && !started) {
    const { failure } = await import("@dipper/core");
    terminal.out(
      JSON.stringify(
        failure("not_set_up", "Couldn't load the local stack settings. See stderr."),
        null,
        2,
      ),
    );
    return 1;
  }
  return child.status ?? 1;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (needsStack(args)) {
    process.exitCode = await launch(args);
  } else {
    const cache = compileCacheDir();
    if (cache !== undefined) {
      enableCompileCache(cache);
    }
    process.exitCode = await runCli(args);
  }
}
