// The dipper command as people install it: one file that runs with Node alone and works a real web
// server, signed in by a person or with a personal token. Also the CLI on the server's own machine.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeServerAddress } from "@dipper/core";
import { scriptedAgent } from "@dipper/agent/testing";
import { afterEach, beforeAll, expect, it, onTestFinished } from "bun:test";
import { call } from "../test/http-harness.ts";
import { answerCode, openRequest } from "../test/device-harness.ts";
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

it("prints the line that makes dipper a command in the person's own shell", async () => {
  const { origin } = await startTestServer();
  const home = await mkdtemp(join(tmpdir(), "dipper-path-"));
  onTestFinished(async () => rm(home, { recursive: true, force: true }));
  const path = join(home, "install.sh");
  await writeFile(path, installScript(origin));
  const bin = join(home, ".local/bin");
  const fake = join(home, "fake");
  await mkdir(fake);
  /** Installs from this shell, with `first` at the front of its PATH. */
  const install = async (shell: string, first = fake) => {
    const script = 'PATH="$1:$PATH" exec sh "$2"';
    return (await run("sh", ["-c", script, "sh", first, path], { HOME: home, SHELL: shell })).out;
  };

  const line = `echo 'export PATH="${bin}:$PATH"' >>`;
  expect(await install("/bin/zsh")).toContain(`  ${line} ~/.zshrc && source ~/.zshrc\n`);
  expect(await install("/usr/bin/fish")).toContain(`  fish_add_path '${bin}'\n`);
  expect(await install("/bin/dash")).toContain(`  ${line} ~/.profile && . ~/.profile\n`);

  // Each system's uname, so the test reads the same on a Mac and on Linux.
  const on = async (system: string) => {
    await writeFile(join(fake, "uname"), `#!/bin/sh\necho ${system}\n`, { mode: 0o755 });
    return install("/bin/bash");
  };
  expect(await on("Darwin")).toContain(`${line} ~/.bash_profile && source ~/.bash_profile\n`);
  const printed = await on("Linux");
  expect(printed).toContain(`${line} ~/.bashrc && source ~/.bashrc\n`);

  // The printed line works as it is, and a second install has nothing left to say.
  const add = printed.split("\n").find((text) => text.startsWith("  echo")) ?? "";
  const found = await run("bash", ["-c", `${add}\ncommand -v dipper`], { HOME: home });
  expect(found.out.trim()).toBe(join(bin, "dipper"));
  const again = await install("/bin/bash", bin);
  expect(again).not.toContain("Run this once");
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
  const refused = await dipper("app.discard", '{"app":"weekly-sales"}');
  expect(refused.code).toBe(1);
  expect(JSON.parse(refused.out)).toMatchObject({ ok: false, error: { code: "forbidden" } });
}, 60_000);

/** Sam's laptop, with the installed CLI and a signed-in browser at a real server. */
async function laptop(withChat = false) {
  // Sign-in names the address the server has, so the port is chosen before either starts.
  const spare = await startTestServer();
  const { origin, port } = spare;
  await closeServers();
  const signIn = await start({ baseUrl: origin });
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-laptop-data-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const config = testConfig({ webUrl: origin, dataDir });
  const agent = withChat
    ? await scriptedAgent({
        repoDir,
        dataDir,
        apiUrl: config.cube.apiUrl,
        replies: ["Four orders."],
      })
    : undefined;
  await startTestServer({ signIn: signIn.signIn, agent }, config);
  const site = { ...signIn, port };
  const cookie = await signInAs(site, "sam@acme.com");
  const home = await mkdtemp(join(tmpdir(), "dipper-laptop-"));
  const file = join(home, "dipper.mjs");
  await writeFile(file, built.code);
  // CI=1 keeps the CLI from opening a browser.
  const env = { HOME: home, CI: "1" };
  const dipper = async (args: string[], more: Parameters<typeof run>[3] = {}) =>
    run("node", [file, ...args], env, more);
  const login = async (...flags: string[]) => {
    let approved: Promise<unknown> | undefined;
    const approve = async (user: string) => {
      expect((await openRequest(site, user, cookie)).status).toBe(200);
      expect((await answerCode(site, user, "approve", { cookie })).status).toBe(200);
    };
    const watch = (err: string) => {
      const user = /user_code=([A-Z0-9-]+)\n/i.exec(err)?.[1];
      approved ??= user === undefined ? undefined : approve(user);
    };
    const ran = await dipper(["login", origin, ...flags], { watch });
    await approved;
    return ran;
  };
  return { origin, dipper, login, listed: signIn.listed };
}

const resultOf = ({ out }: Ran): unknown => JSON.parse(out);

it("signs in through the browser, works as the person, and signs out", async () => {
  const { origin, dipper, login } = await laptop(true);
  const signedIn = await login("--name", "acme");
  expect(signedIn.err).toContain("Check that the page shows this code");
  expect(resultOf(signedIn)).toMatchObject({
    ok: true,
    result: { url: origin, name: "acme", scope: "write", current: true, email: "sam@acme.com" },
  });
  expect(resultOf(await dipper(["status"]))).toMatchObject({ result: { email: "sam@acme.com" } });
  expect(resultOf(await dipper(["person.name.set", '{"name":"Sam River"}']))).toMatchObject({
    ok: true,
    result: { name: "Sam River" },
  });
  expect(resultOf(await dipper(["whoami"]))).toMatchObject({ result: { name: "Sam River" } });
  const asked = await dipper(["ask", "How many orders?"]);
  expect(asked.code).toBe(0);
  expect(asked.out).toContain("Four orders.");
  expect(resultOf(await dipper(["home.steps.get"]))).toHaveProperty(
    "result.list.title",
    "Get to know Dipper",
  );
  expect(resultOf(await dipper(["calendar.get"]))).toMatchObject({ ok: true });
  // A sign-in that may write reaches the tokens, as the person does in Settings.
  expect(resultOf(await dipper(["token.list"]))).toMatchObject({ ok: true });

  const messages = [
    { id: 1, method: "initialize", params: INITIALIZE },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list", params: {} },
  ].map((message) => JSON.stringify({ jsonrpc: "2.0", ...message }));
  const mcp = await dipper(["mcp"], { input: `${messages.join("\n")}\n` });
  expect(mcp.code).toBe(0);
  expect(mcp.out).toContain('"serverInfo"');
  expect(mcp.out).toContain("run_write_command");

  expect(resultOf(await dipper(["logout"]))).toEqual({
    ok: true,
    result: { url: origin, signedOut: true, endedOnServer: true },
  });
  expect((await dipper(["calendar.get"])).err).toContain("You aren't signed in to a Dipper");
}, 90_000);

const INITIALIZE = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test", version: "1" },
};

it("--read-only gives a sign-in the server never lets write, and removal ends it", async () => {
  const { origin, dipper, login, listed } = await laptop();
  expect(resultOf(await login("--read-only"))).toMatchObject({ result: { scope: "read" } });
  expect(resultOf(await dipper(["calendar.get"]))).toMatchObject({ ok: true });
  const rename = await dipper(["person.name.set", '{"name":"Sam River"}']);
  expect(resultOf(rename)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  const refused = await dipper(["app.discard", '{"app":"weekly-sales"}']);
  expect(resultOf(refused)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  listed.delete("sam@acme.com");
  const ended = await dipper(["calendar.get"]);
  expect(ended.code).toBe(1);
  expect(ended.err).toContain(`Your sign-in to ${origin} has ended.`);
}, 90_000);

it("takes commands from the CLI on the server's own machine, as the person --as names", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-operator-"));
  const auth = { secret: randomUUID(), databaseUrl: "postgres://nobody@127.0.0.1:1/none" };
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
    DIPPER_AUTH_DATABASE_URL: auth.databaseUrl,
    DIPPER_GOOGLE_CLIENT_ID: "id",
    DIPPER_GOOGLE_CLIENT_SECRET: "secret",
  };
  const as = async (...args: string[]) => run("node", [cli, "--as", "sam@acme.com", ...args], env);
  // Only the web server holds tokens. In the CLI's own process there are none to list.
  expect(resultOf(await as("token.list"))).toMatchObject({ ok: true });
  const here = await as("--local", "token.list");
  expect(resultOf(here)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
}, 90_000);
