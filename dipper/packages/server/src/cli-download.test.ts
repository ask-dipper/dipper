// The dipper command as people install it: one file that runs with Node alone and works a real web
// server, signed in by a person or with a personal token. Also the CLI on the server's own machine.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeServerAddress } from "@dipper/core";
import { afterEach, beforeAll, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, repoDir, startTestServer, testConfig } from "../test/server-harness.ts";
import { closeServers as closeSignIns, signInAs, start } from "../test/sign-in-harness.ts";
import { buildCli, installScript } from "./cli-download.ts";

afterEach(async () => {
  await closeServers();
  closeSignIns();
});

let built: Awaited<ReturnType<typeof buildCli>>;

beforeAll(async () => {
  built = await buildCli();
}, 60_000);

interface Ran {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
}

/** Runs a program with these settings, and gives what it printed. `watch` sees stderr as it comes. */
async function run(
  program: string,
  args: string[],
  env: Record<string, string>,
  { watch, input = "" }: { watch?: (err: string) => void; input?: string } = {},
): Promise<Ran> {
  // A machine's proxy never carries its own addresses.
  const settings = Object.entries({ NO_PROXY: "127.0.0.1", ...env });
  const set = settings.map(([name, value]) => `${name}=${value}`);
  const child = spawn("env", [...set, program, ...args]);
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => {
    err += chunk.toString();
    watch?.(err);
  });
  child.stdin.end(input);
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { code, out, err };
}

it("holds nothing a stack needs", () => {
  const paths = built.modules.join("\n");
  expect(paths).toContain("cli/src/remote-main.ts");
  expect(paths).not.toMatch(/core\/src\/(registry|cube|warehouse|datasets)|duckdb|\/pg\//);
  expect(built.code.length).toBeLessThan(1_000_000);
});

it("is served to anyone, with an installer that names this Dipper's address", async () => {
  const { origin, port } = await startTestServer();
  const file = await call(port, "/cli/dipper.mjs");
  expect(file.status).toBe(200);
  expect(file.headers["content-type"]).toContain("javascript");
  expect(file.body).toBe(built.code);
  const script = await call(port, "/cli/install.sh");
  expect(script.status).toBe(200);
  expect(script.body).toContain("from='http://127.0.0.1:");

  const home = await mkdtemp(join(tmpdir(), "dipper-install-"));
  const path = join(home, "install.sh");
  await writeFile(path, installScript(origin));
  const installed = await run("sh", [path], { HOME: home });
  expect(installed.err).toBe("");
  expect(installed.out).toContain(`Sign in with: dipper login ${origin}`);
  const command = join(home, ".local/bin/dipper");
  expect((await stat(command)).mode & 0o777).toBe(0o755);
  expect(await readFile(command, "utf8")).toBe(built.code);
  expect((await run(command, ["--version"], { HOME: home })).out).toMatch(/^\d+\.\d+\.\d+/);
}, 60_000);

it("runs commands, help and status on a real server with a personal token", async () => {
  const signIn = await start();
  await signInAs(signIn, "sam@acme.com");
  const { origin } = await startTestServer({ signIn: signIn.signIn });
  const { token } = await signIn.signIn.tokens.create("sam@acme.com", "CI", 7);
  const home = await mkdtemp(join(tmpdir(), "dipper-client-"));
  const file = join(home, "dipper.mjs");
  await writeFile(file, built.code);
  const env = { HOME: home, DIPPER_HOST_URL: origin, DIPPER_TOKEN: token };
  const dipper = async (...args: string[]) => run("node", [file, ...args], env);

  const calendar = await dipper("calendar.get");
  expect(calendar.err).toBe("");
  expect(JSON.parse(calendar.out)).toMatchObject({ ok: true });
  const status = await dipper("status");
  expect(JSON.parse(status.out)).toMatchObject({
    result: { url: origin, via: "token", scope: "read" },
  });
  expect((await dipper("help")).out).toContain(`Commands you can use on ${origin}`);
  expect((await dipper("help", "calendar.get")).out).toContain("Input schema:");
  const all = await dipper("help", "--all");
  expect(all.out).toContain("calendar.get");
  expect(all.err).toBe("");
  const refused = await dipper("draft.discard", '{"kind":"app","name":"weekly-sales"}');
  expect(refused.code).toBe(1);
  expect(JSON.parse(refused.out)).toMatchObject({ ok: false, error: { code: "forbidden" } });
}, 60_000);

const resultOf = ({ out }: Ran): unknown => JSON.parse(out);

it("takes commands from the CLI on the server's own machine, as the person --as names", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-operator-"));
  const auth = { secret: randomUUID() };
  const signIn = await start({ secret: auth.secret });
  const { origin } = await startTestServer(
    { signIn: signIn.signIn },
    testConfig({ auth, dataDir }),
  );
  await writeServerAddress({ repoDir, dataDir }, origin);
  const cli = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
  const env = {
    HOME: dataDir,
    DIPPER_REPO: repoDir,
    DIPPER_DATA_DIR: dataDir,
    DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
    DIPPER_CUBE_SECRET: "test",
    DIPPER_AUTH_SECRET: auth.secret,
    DIPPER_AUTH_DATABASE_URL: "postgres://nobody@127.0.0.1:1/none",
    DIPPER_GOOGLE_CLIENT_ID: "id",
    DIPPER_GOOGLE_CLIENT_SECRET: "secret",
  };
  const as = async (...args: string[]) => run("node", [cli, "--as", "sam@acme.com", ...args], env);
  // Only the web server holds tokens. In the CLI's own process there are none to list.
  expect(resultOf(await as("token.list"))).toMatchObject({ ok: true });
  const here = await as("--local", "token.list");
  expect(resultOf(here)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
}, 90_000);
