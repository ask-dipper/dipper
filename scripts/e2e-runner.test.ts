// The launcher must not forward the operator's client or warehouse settings to either stack.
import { NODE } from "./test/node.ts";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { rejectionOf } from "./test/rejection.ts";

const run = promisify(execFile);
const script = join(import.meta.dirname, "../stack/e2e.sh");
let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "e2e-launcher-test-"));
  const bin = join(folder, "bin");
  await mkdir(bin);
  await mkdir(join(folder, "pipelines", "scripts"), { recursive: true });
  await writeFile(join(folder, "pipelines", "scripts", "run_context.py"), "");
  const stubs = {
    docker: `
      echo "docker $*" >> "$HOME/trace"
      case " $* " in
        *" context inspect "*) echo "$(<"$HOME/docker-endpoint")";;
        *" port "*) echo 127.0.0.1:12400;;
      esac`,
    python3: `
      echo "platform $*" >> "$HOME/trace"
      test -z "\${SNOWFLAKE_ACCOUNT:-}\${DIPPER_CLIENT_DIR:-}\${E2E_SHOPIFY_SETTINGS_FILE:-}" || exit 71
      test "$SOURCE_SETTINGS_KEY_HOST_PATH" = "$(dirname "$CLIENT_DIR")/private/key.pem" || exit 77
      grep -q '^warehouse: ducklake$' "$CLIENT_DIR/client.yaml" || exit 72
      case " $* " in
        *" port "*) echo 127.0.0.1:12300;;
      esac`,
    pnpm: `
      echo "driver $*" >> "$HOME/trace"
      test -z "\${SNOWFLAKE_ACCOUNT:-}\${DIPPER_CLIENT_DIR:-}\${E2E_SHOPIFY_SETTINGS_FILE:-}" || exit 73
      test "$DIPPER_DAGSTER_URL" = http://127.0.0.1:12300 || exit 74
      test "$DIPPER_CUBE_URL" = http://127.0.0.1:12400/cubejs-api/v1 || exit 75
      test "$CUBEJS_DB_TYPE" = duckdb || exit 76
      test -z "\${SOURCE_SETTINGS_KEY_HOST_PATH:-}\${ANALYTICS_SOURCE_KEY_PATH:-}" || exit 78`,
  };
  await writeFile(join(folder, "docker-endpoint"), "unix:///local.sock\n");
  for (const [file, body] of Object.entries(stubs)) {
    await writeFile(join(bin, file), `#!/usr/bin/env bash\nset -eu\n${body}\n`, { mode: 0o755 });
  }
});

afterEach(async () => rm(folder, { recursive: true, force: true }));

async function launch(...args: string[]) {
  return run("/bin/bash", [script, ...args], {
    timeout: 10_000,
    env: {
      PATH: [join(folder, "bin"), dirname(NODE), "/usr/bin", "/bin"].join(":"),
      HOME: folder,
      TMPDIR: folder,
      DIPPER_E2E_PIPELINES_DIR: join(folder, "pipelines"),
      DIPPER_CLIENT_DIR: "/path/to/a/real/client",
      SOURCE_SETTINGS_KEY_HOST_PATH: "/path/to/real/private-key",
      ANALYTICS_SOURCE_KEY_PATH: "/path/to/real/private-key",
      E2E_SHOPIFY_SETTINGS_FILE: "/path/to/real/credentials",
      SNOWFLAKE_ACCOUNT: "not-for-tests",
    },
  });
}

it("runs on local DuckLake without settings and tears down only its projects", async () => {
  await launch();
  const trace = await readFile(join(folder, "trace"), "utf8");
  expect(trace).toContain("ducklake.yaml");
  expect(trace).toContain("analytics_ingestion.kit.prepare_settings create-key");
  expect(trace).toContain("analytics_ingestion.kit.prepare_settings prepare");
  expect(trace.indexOf("prepare_settings prepare")).toBeLessThan(trace.indexOf(" -- up "));
  expect(trace).not.toContain("snowflake.yaml");
  expect(trace).toMatch(/platform .* -p dipper-e2e-[\w-]+-pipelines .* down --volumes/u);
  expect(trace).toMatch(/docker compose .* -p dipper-e2e-[\w-]+-cube .* down --volumes/u);
  expect(trace).toContain("exec node scripts/e2e/main.ts --report");
  expect(trace).not.toContain("--path");
});

it("rejects a warehouse override before starting any service", async () => {
  expect((await rejectionOf(launch("--marts", "EXTERNAL.MARTS"))).message).toMatch(
    /Unknown end-to-end argument: --marts/u,
  );
  expect(await rejectionOf(readFile(join(folder, "trace"), "utf8"))).toMatchObject({
    code: "ENOENT",
  });
});

it("rejects a Docker context that does not use a local socket", async () => {
  await writeFile(join(folder, "docker-endpoint"), "tcp://test.invalid:2376\n");
  expect((await rejectionOf(launch())).message).toMatch(/needs a local Docker socket/u);
  expect(await readFile(join(folder, "trace"), "utf8")).not.toContain(" up ");
});
