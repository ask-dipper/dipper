import { NODE } from "../../../scripts/test/node.ts";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { commandGroup, commandsOn } from "@dipper/core";
import { describe, expect, test } from "bun:test";
import { eventually } from "../../../scripts/test/eventually.ts";
import { main as run } from "./cli.ts";

const main = fileURLToPath(new URL("main.ts", import.meta.url));
const launcher = fileURLToPath(new URL("launch.ts", import.meta.url));
const fixtureRepo = fileURLToPath(new URL("../../../fixtures/client", import.meta.url));

// Settings for a Cube that isn't running: these tests stop before any request.
const env = {
  DIPPER_REPO: fixtureRepo,
  DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
  DIPPER_CUBE_SECRET: "test",
};

/**
 * Runs the CLI in this process with these settings, and returns what it printed. Starting a
 * process for each test took seconds while the other checks ran, so only one test does.
 */
async function cli(settings: Record<string, string>, ...args: string[]) {
  const [out, err]: [string[], string[]] = [[], []];
  const status = await run(args, {
    env: settings,
    out: (text) => out.push(`${text}\n`),
    err: (text) => err.push(`${text}\n`),
  });
  return { status, stdout: out.join(""), stderr: err.join("") };
}

const dipper = async (...args: string[]) => cli(env, ...args);

// Node runs workspace packages from their TypeScript source, with no build step.
// --version prints the release in the repo's VERSION file.
test("node runs the CLI and its workspace imports from source", () => {
  const released = readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim();
  const started = spawnSync(NODE, [main, "--version"], { encoding: "utf8", env });
  expect(started).toMatchObject({ status: 0, stdout: `${released}\n`, stderr: "" });
});

describe("dipper", () => {
  test("shows a short task index without a workspace", async () => {
    const help = await cli({}, "--help");
    expect(help).toMatchObject({ status: 0, stderr: "" });
    expect((await cli({})).stdout).toBe(help.stdout);
    expect(help.stdout).toContain("Query and analyze data");
    expect(help.stdout).toContain("app.publish");
    expect(help.stdout).toContain("run.get");
    expect(help.stdout.split("\n").length).toBeLessThan(45);
  });

  test("puts every CLI workspace namespace in exactly one task", async () => {
    const { stdout } = await cli({}, "--help");
    const indexed = stdout
      .split("\n")
      .filter((line) => line.startsWith("    "))
      .flatMap((line) => line.trim().split(", "));
    const offered = commandsOn({ name: "cli" }).map(({ name }) => commandGroup(name));
    expect(indexed.toSorted()).toEqual([...new Set(offered)].toSorted());
  });

  test("lists a namespace or all commands, but not chat-only actions", async () => {
    const app = await cli({}, "help", "app");
    expect(app).toMatchObject({ status: 0, stderr: "" });
    expect(app.stdout).toContain("app.get  (read, viewer)");
    expect(app.stdout).not.toContain("query.run  (read, viewer)");
    const all = await cli({}, "help", "--all");
    expect(all.stdout).toContain("query.run  (read, viewer)");
    expect(all.stdout).not.toContain("code.run");
    expect(all.stdout).not.toContain("token.list");
  });

  test("filters scoped help by role, admin status, and support status", async () => {
    const helpAs = async (email: string, target: string) => dipper("help", "--as", email, target);
    expect((await helpAs("sam@acme.com", "app")).stdout).not.toContain("app.publish");
    expect((await helpAs("sam@acme.com", "app.publish")).status).toBe(1);
    expect((await helpAs("dev@acme.com", "model.rename")).status).toBe(0);
    expect((await helpAs("maya@acme.com", "access.edit")).status).toBe(0);
    expect((await helpAs("dev@acme.com", "feedback.file")).status).toBe(1);
    expect((await helpAs("support@dipper.dev", "feedback.file")).status).toBe(0);
    expect((await helpAs("eve@acme.com", "app")).status).toBe(1);
    expect((await helpAs("sam@acme.com", "token.list")).status).toBe(1);
    const token = await dipper("--as", "sam@acme.com", "token.list");
    expect(JSON.parse(token.stdout)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  test("shows an exact command's input schema without running it", async () => {
    const help = await cli({}, "help", "app.get");
    expect(help).toMatchObject({ status: 0, stderr: "" });
    expect(help.stdout).toContain('"properties"');
    expect(help.stdout).toContain('"app"');
    expect(help.stdout).not.toContain("query.run");
    expect(await cli({}, "app.get", "--help")).toEqual(help);
    expect((await cli({}, "help", "code.run")).status).toBe(1);
  });

  test("uses summaries when browsing and shows examples and effects in exact help", async () => {
    const all = await cli({}, "help", "--all");
    expect(all.stdout).toContain("Runs a query against the workspace's governed data.");
    expect(all.stdout).not.toContain("compareDateRange, ungrouped");
    const query = (await cli({}, "help", "query.run")).stdout;
    expect(query).toContain("compareDateRange, ungrouped");
    expect(query).toContain(
      `Example: dipper --as <email> query.run '{"measures":["sales.net_revenue"]}'`,
    );
    expect((await cli({}, "help", "app.edit")).stdout).toContain("without publishing it");
    const check = (await cli({}, "help", "draft.check")).stdout;
    expect(check).toContain("sends requests");
    expect(check).not.toContain("Changes a draft only");
    expect((await cli({}, "help", "app.publish")).stdout).toContain("Writes when run from the CLI");
    expect((await cli({}, "help", "access.edit")).stdout).toContain("Admins can also run it");
    const external = (await cli({}, "help", "feedback.file")).stdout;
    expect(external).toContain("Acts outside the workspace");
    expect(external).toContain("Support account required");
  });

  test("offers --wait in the help of a command that starts a run, and only there", async () => {
    const start = (await cli({}, "help", "load.start")).stdout;
    expect(start).toContain("[--json] [--wait]");
    expect(start).toContain("with --wait, the CLI waits until the run ends");
    expect((await cli({}, "help", "query.run")).stdout).not.toContain("--wait");
  });

  test("refuses --wait on a command that starts no run, before running it", async () => {
    const result = await dipper("--as", "sam@acme.com", "--wait", "run.list");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--wait is only for commands that start a run");
    expect((await dipper("validate", "--wait")).stderr).toContain("--wait is only for");
  });

  test("--wait returns a failed command unchanged, without waiting for runs", async () => {
    const args = ["--as", "dev@acme.com", "load.start", "{}"];
    const failed = await dipper(...args);
    expect(failed).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(failed.stdout)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await dipper(...args, "--wait")).toEqual(failed);
  });

  test("--wait leaves an unknown command for the registry to report", async () => {
    const result = await dipper("--as", "dev@acme.com", "--wait", "load.typo");
    expect(result).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
  });

  test("suggests the command when exact help has a typo", async () => {
    const help = await cli({}, "help", "app.gte");
    expect(help.status).toBe(1);
    expect(help.stderr).toContain("app.get");
  });

  test("asks for the caller and a command", async () => {
    const result = await dipper("query.run", "{}");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--as <email>");
  });

  test("returns a failure envelope for input that isn't JSON", async () => {
    const result = await dipper("--as", "sam@acme.com", "query.run", "{measures");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  test("refuses a person who isn't in access.yaml", async () => {
    const result = await dipper("--as", "eve@acme.com", "query.run", "{}");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      "dipper: eve@acme.com isn't listed in access.yaml, so they can't use Dipper.\n",
    );
  });

  test("prints the envelope and fails when a command fails", async () => {
    const result = await dipper(
      "--as",
      "sam@acme.com",
      "query.run",
      '{"measures":["orders.count"]}',
    );
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, error: { code: "upstream" } });
  });

  test("validate needs no caller, and fails when it can't check the files", async () => {
    const result = await dipper("validate");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("dipper: Can't reach Cube at http://127.0.0.1:1/cubejs-api/v1.\n");
  });
});

describe("the pnpm dipper launcher", () => {
  test("shows anonymous help even when the client's folder is invalid", () => {
    const help = spawnSync(NODE, [launcher, "--help"], {
      env: { DIPPER_CLIENT_DIR: "/dev/null" },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(help).toMatchObject({ status: 0, stderr: "" });
    expect(help.stdout).toContain("Query and analyze data");
  }, 20_000);

  test("prints one strict JSON setup failure when stack setup cannot start Node", () => {
    const failed = spawnSync(NODE, [launcher, "--json", "--as", "sam@acme.com", "app.list"], {
      env: { DIPPER_CLIENT_DIR: "/dev/null" },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("which is not a folder");
    expect(JSON.parse(failed.stdout)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  }, 20_000);
});

describe("dipper --json", () => {
  test.each([
    { args: ["--unknown"], code: "invalid_input", settings: {} },
    { args: ["app.list"], code: "invalid_input", settings: {} },
    { args: ["feedback-review"], code: "invalid_input", settings: {} },
    {
      args: ["--as", "sam@acme.com", "app.list", "--input-file", "missing.json"],
      code: "invalid_input",
      settings: {},
    },
    { args: ["--as", "sam@acme.com", "app.list", "{"], code: "invalid_input", settings: {} },
    { args: ["--as", "sam@acme.com", "app.list"], code: "not_set_up", settings: {} },
    { args: ["--as", "sam@acme.com", "app.get", "{}"], code: "invalid_input", settings: env },
  ])("prints one failure envelope for $args ($code)", async ({ args, code, settings }) => {
    const result = await cli(settings, ...args, "--json");
    expect(result).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, error: { code } });
  });

  test("does not expose private URL settings in a JSON setup failure", async () => {
    const result = await cli(
      { ...env, DIPPER_CUBE_URL: "ftp://tester:test-only-value@acme.test" },
      "--json",
      "--as",
      "sam@acme.com",
      "app.list",
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("DIPPER_CUBE_URL");
    expect(result.stdout + result.stderr).not.toContain("test-only-value");
  });

  test("keeps the existing success envelope", async () => {
    const args = ["--as", "sam@acme.com", "app.list"];
    expect(await dipper(...args, "--json")).toEqual(await dipper(...args));
  });
});

describe("dipper input files", () => {
  const who = ["--as", "sam@acme.com", "app.get"];

  test("accepts the same JSON from an inline argument, file, or pipe", async () => {
    const input = '{"app":"weekly-sales"}';
    const inline = await dipper(...who, input);
    expect(inline.status).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), "dipper-input-"));
    try {
      const file = join(dir, "app.json");
      writeFileSync(file, input);
      expect(await dipper(...who, "--input-file", file)).toEqual(inline);
      const piped = spawnSync(NODE, [main, ...who, "--input-file", "-"], {
        input,
        encoding: "utf8",
        env,
        timeout: 10_000,
      });
      expect(piped).toMatchObject(inline);
    } finally {
      rmSync(dir, { recursive: true });
    }
  }, 15_000);

  test("rejects mixed input sources before reading a file", async () => {
    const result = await cli({}, ...who, "{}", "--input-file", "missing.json");
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toContain("Use inline JSON or --input-file, not both");
  });

  test("reports a missing file on stderr and malformed piped JSON as a JSON failure", async () => {
    const result = await cli({}, ...who, "--input-file", "missing.json");
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toContain("Couldn't read JSON input");
    const piped = spawnSync(NODE, [main, ...who, "--input-file", "-"], {
      input: "{",
      encoding: "utf8",
      env: {},
      timeout: 10_000,
    });
    expect(piped.status).toBe(1);
    expect(JSON.parse(piped.stdout)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  }, 15_000);
});

describe("dipper feedback-review", () => {
  const unreachable = {
    ...env,
    DIPPER_AUTH_SECRET: "a-test-secret-that-is-at-least-32-characters",
    DIPPER_AUTH_DATABASE_URL: "postgres://dipper:hunter2@127.0.0.1:1/dipper",
    DIPPER_GOOGLE_CLIENT_ID: "id",
    DIPPER_GOOGLE_CLIENT_SECRET: "secret",
  };

  test("is listed in the help, apart from the commands a client's people run", async () => {
    const { stdout } = await dipper("--help");
    expect(stdout).toContain("dipper feedback-review [--days <days>]");
  });

  test("needs the stack's database", async () => {
    const result = await cli(env, "feedback-review");
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toContain("feedback-review reads the stack's database");
  });

  test("fails when the database can't be reached, without its password", async () => {
    // Nothing listens on port 1 of this machine.
    const result = await cli(unreachable, "feedback-review", "--days", "7");
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain("hunter2");
  });

  test("refuses days that aren't a whole number, --as, and JSON input", async () => {
    const days = await cli(env, "feedback-review", "--days", "x");
    expect(days.stderr).toBe("dipper: --days takes a whole number of days, from 1 to 3650.\n");
    const as = await cli(env, "--as", "sam@acme.com", "feedback-review");
    expect(as.stderr).toContain("feedback-review takes only --days");
    const input = await cli(env, "feedback-review", "{}");
    expect(input.stderr).toContain("feedback-review takes only --days");
  });

  test("does not accept --days for a workspace call or validation", async () => {
    const workspace = await cli({}, "--as", "sam@acme.com", "app.list", "--days", "7");
    const validate = await cli({}, "validate", "--days", "7");
    for (const result of [workspace, validate]) {
      expect(result).toMatchObject({ status: 1, stdout: "" });
      expect(result.stderr).toContain("--days is only for feedback-review");
    }
  });
});

describe("the CLI away from a stack", () => {
  test("runs a command with no database, recording nothing", async () => {
    const listed = await dipper("--as", "sam@acme.com", "app.list");
    expect(listed).toMatchObject({ status: 0, stderr: "" });
  });

  test("still runs the command when the stack's database can't be reached", async () => {
    const { status, stdout, stderr } = await cli(
      {
        ...env,
        DIPPER_AUTH_SECRET: "a-test-secret-that-is-at-least-32-characters",
        DIPPER_AUTH_DATABASE_URL: "postgres://dipper:hunter2@127.0.0.1:1/dipper",
        DIPPER_GOOGLE_CLIENT_ID: "id",
        DIPPER_GOOGLE_CLIENT_SECRET: "secret",
      },
      "--as",
      "sam@acme.com",
      "app.list",
    );
    expect(status).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true });
    expect(stderr).toContain("dipper: usage and pins are off, without the database: ");
    expect(stderr).not.toContain("hunter2");
  });
});

describe("dipper mcp", () => {
  /** Runs `dipper mcp` over in-memory streams, sends the requests, and returns the replies. */
  async function mcp(args: string[], requests: object[]) {
    const input = new PassThrough();
    const output = new PassThrough();
    const [out, err]: [string[], string[]] = [[], []];
    let replies = "";
    output.on("data", (chunk: Buffer) => (replies += chunk.toString()));
    const status = run(["mcp", ...args], {
      env,
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      streams: { input, output },
    });
    for (const [index, request] of requests.entries()) {
      input.write(`${JSON.stringify({ jsonrpc: "2.0", id: index + 1, ...request })}\n`);
      // Each reply is one line, so wait for as many lines as requests sent.
      await eventually(() => {
        expect(replies.split("\n").length - 1).toBe(index + 1);
      });
    }
    input.end();
    return { status: await status, replies, stdout: out.join(""), stderr: err.join("") };
  }

  const initialize = {
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    },
  };
  const describeAccess = {
    method: "tools/call",
    params: {
      name: "run_read_command",
      arguments: { command: "command.describe", input: { name: "access.list" } },
    },
  };

  test("serves the developer profile over stdio and prints only JSON-RPC there", async () => {
    const { status, replies, stdout, stderr } = await mcp(
      ["--as", "dev@acme.com"],
      [initialize, describeAccess],
    );
    expect(status).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain("developer profile");
    const [, described] = replies.trim().split("\n");
    expect(described).toContain("access.list");
    expect(described).not.toContain('"isError":true');
  });

  test("offers the analyst profile only what Claude and ChatGPT get", async () => {
    const { replies } = await mcp(
      ["--as", "dev@acme.com", "--profile", "analyst"],
      [initialize, describeAccess],
    );
    expect(replies.trim().split("\n")[1]).toContain('"isError":true');
  });

  test("refuses a person access.yaml doesn't list, before serving", async () => {
    const { status, replies, stderr } = await mcp(["--as", "nobody@acme.com"], []);
    expect(status).toBe(1);
    expect(replies).toBe("");
    expect(stderr).toContain("dipper:");
  });

  test("rejects --json on stderr to keep the MCP stream clear", async () => {
    const reply = await mcp(["--as", "dev@acme.com", "--json"], []);
    expect(reply).toMatchObject({ status: 1, replies: "", stdout: "" });
    expect(reply.stderr).toContain("dipper mcp takes --as");
  });

  test("refuses a profile it doesn't have, and its flags on other commands", async () => {
    const wrong = await mcp(["--as", "dev@acme.com", "--profile", "admin"], []);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("--profile analyst or developer");
    const elsewhere = await dipper("--as", "dev@acme.com", "--read-only", "app.list");
    expect(elsewhere.status).toBe(1);
    expect(elsewhere.stderr).toContain("only for mcp");
  });
});
