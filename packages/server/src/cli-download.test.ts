// The dipper command as people install it: one file that runs with Node alone and works a real web
// server with a personal token.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer } from "../test/server-harness.ts";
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

/** Runs a program with these settings, and gives what it printed. */
async function run(
  program: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number | null; out: string; err: string }> {
  // A machine's proxy never carries its own addresses.
  const settings = Object.entries({ NO_PROXY: "127.0.0.1", ...env });
  const set = settings.map(([name, value]) => `${name}=${value}`);
  const child = spawn("env", [...set, program, ...args]);
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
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
  const refused = await dipper("app.discard", '{"app":"weekly-sales"}');
  expect(refused.code).toBe(1);
  expect(JSON.parse(refused.out)).toMatchObject({ ok: false, error: { code: "forbidden" } });
}, 60_000);
