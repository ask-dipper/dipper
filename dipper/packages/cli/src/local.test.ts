// Commands with --as: on the stack's web server when one runs, and in this process otherwise.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import { verifyOperatorToken, writeServerAddress } from "@dipper/core";
import { closeHosts, json, laptop, printed, startHost } from "../test/fake-host.ts";

afterEach(closeHosts);

const repoDir = fileURLToPath(new URL("../../../fixtures/client", import.meta.url));
const SECRET = "a-made-up-secret-of-32-characters-or-more";
const AS_SAM = ["--as", "sam@acme.com"];

/** Acme's stack, with nothing running but what the test starts. */
async function stack(more: Readonly<Record<string, string>> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-stack-"));
  const { run } = await laptop({
    DIPPER_REPO: repoDir,
    DIPPER_DATA_DIR: dataDir,
    DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
    DIPPER_CUBE_SECRET: "test",
    ...more,
  });
  return { run, dataDir };
}

const SIGN_IN = {
  DIPPER_AUTH_SECRET: SECRET,
  DIPPER_AUTH_DATABASE_URL: "postgres://nobody@127.0.0.1:1/none",
  DIPPER_GOOGLE_CLIENT_ID: "id",
  DIPPER_GOOGLE_CLIENT_SECRET: "secret",
};

/** A web server that answers every calendar.get with this. */
const answers = async (value: unknown, status = 200) =>
  startHost({
    "/api/commands/calendar.get": (_got, response) => {
      json(response, value, status);
    },
  });

const FORWARDED = { ok: true, result: { from: "the web server" } };

describe("--as", () => {
  test("stack.migrate reaches the configured database even when stores cannot open", async () => {
    const { run } = await stack(SIGN_IN);
    const reply = await run(["--as", "dev@acme.com", "--local", "stack.migrate"]);
    expect(printed(reply)).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(reply.err).not.toContain("usage and pins are off");
  });

  test("runs on the stack's web server, signed as this machine's operator", async () => {
    const host = await answers(FORWARDED);
    const { run, dataDir } = await stack(SIGN_IN);
    await writeServerAddress({ repoDir, dataDir }, host.url);
    expect(printed(await run([...AS_SAM, "calendar.get"]))).toEqual(FORWARDED);
    const [scheme, token = ""] = (host.got[0]?.headers.authorization ?? "").split(" ");
    expect(scheme).toBe("Bearer");
    expect(verifyOperatorToken(SECRET, token)).toEqual({ email: "sam@acme.com" });
  });

  test("picks the person on a stack without sign-in", async () => {
    const host = await answers(FORWARDED);
    const { run, dataDir } = await stack();
    await writeServerAddress({ repoDir, dataDir }, host.url);
    expect(printed(await run([...AS_SAM, "calendar.get"]))).toEqual(FORWARDED);
    expect(host.got[0]?.path).toBe("/api/commands/calendar.get?as=sam%40acme.com");
    expect(host.got[0]?.headers.authorization).toBeUndefined();
  });

  test.each([
    ["it doesn't know the operator", { ok: false, error: { code: "forbidden", message: "" } }, 401],
    [
      "it lacks the command",
      { ok: false, error: { code: "unknown_command", message: "No such command." } },
      404,
    ],
  ])("runs in this process when the server can't: %s", async (_why, value, status) => {
    const host = await answers(value, status);
    const { run, dataDir } = await stack();
    await writeServerAddress({ repoDir, dataDir }, host.url);
    const ran = await run([...AS_SAM, "calendar.get"]);
    expect(printed(ran)).toMatchObject({ ok: true });
    expect(ran.out).toContain("weekStart");
    expect(host.got).toHaveLength(1);
  });

  test("runs in this process with --local, and when the server is gone", async () => {
    const host = await answers(FORWARDED);
    const { run, dataDir } = await stack();
    await writeServerAddress({ repoDir, dataDir }, host.url);
    const here = await run([...AS_SAM, "--local", "calendar.get"]);
    expect(printed(here)).not.toEqual(FORWARDED);
    expect(host.got).toEqual([]);
    closeHosts();
    expect(printed(await run([...AS_SAM, "calendar.get"]))).toEqual(printed(here));
  });

  test("a refusal from the server is the answer, and isn't tried again here", async () => {
    const refusal = { ok: false, error: { code: "conflict", message: "Someone else did it." } };
    const host = await answers(refusal, 409);
    const { run, dataDir } = await stack();
    await writeServerAddress({ repoDir, dataDir }, host.url);
    const ran = await run([...AS_SAM, "calendar.get"]);
    expect(ran.code).toBe(1);
    expect(printed(ran)).toEqual(refusal);
  });

  test("never sends the operator's credential off this machine", async () => {
    const { run, dataDir } = await stack();
    await writeServerAddress({ repoDir, dataDir }, "https://dipper.example");
    expect((await run([...AS_SAM, "calendar.get"])).code).toBe(0);
  });

  test("a person access.yaml doesn't list is refused", async () => {
    const { run } = await stack();
    const ran = await run(["--as", "nobody@acme.com", "calendar.get", "--json"]);
    expect(ran.code).toBe(1);
    expect(printed(ran)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  test("--as is refused while DIPPER_HOST_URL names another Dipper, unless --local", async () => {
    const { run } = await stack({ DIPPER_TOKEN: "t", DIPPER_HOST_URL: "http://127.0.0.1:1" });
    expect((await run([...AS_SAM, "calendar.get"])).err).toContain("unset DIPPER_HOST_URL");
    expect((await run([...AS_SAM, "--local", "calendar.get"])).code).toBe(0);
    expect((await run(["--local", "calendar.get"])).err).toContain("--as");
  });
});

test("--wait is refused for a command that starts no run", async () => {
  const { run } = await stack();
  expect((await run([...AS_SAM, "calendar.get", "--wait"])).err).toContain("starts none");
});

test("help says who may run a command, as running it does", async () => {
  const { run } = await stack();
  for (const [name, why] of [
    ["app.publish", "app.publish needs the editor role or higher."],
    ["ai.key.set", "ai.key.set is for admins only."],
  ] as const) {
    const help = await run([...AS_SAM, "help", name]);
    expect(help).toMatchObject({ code: 1, err: `dipper: ${why}` });
    expect(printed(await run([...AS_SAM, "--local", name, "{}"]))).toMatchObject({
      ok: false,
      error: { code: "forbidden", message: why },
    });
  }
  expect((await run([...AS_SAM, "help", "app.nothing"])).err).toContain("There is no CLI command");
});

test("help says what a command needs that isn't set up here, only to someone who may run it", async () => {
  const { run } = await stack();
  const dagster = (name: string) =>
    `dipper: ${name} isn't offered here, because Dagster isn't connected. Set DIPPER_DAGSTER_URL.`;
  const dev = ["--as", "dev@acme.com", "help"];
  for (const name of ["dbt.draft", "load.list", "load"]) {
    expect(await run([...dev, name])).toMatchObject({ code: 1, err: dagster(name) });
  }
  expect((await run([...dev, "function.draft"])).err).toContain("Set DIPPER_SANDBOX_IMAGE.");
  expect(await run([...AS_SAM, "help", "dbt.draft"])).toMatchObject({
    code: 1,
    err: "dipper: dbt.draft needs the developer role or higher, or Dipper's support account.",
  });
  // Set up, it is the help, though nothing answers there.
  const connected = await stack({ DIPPER_DAGSTER_URL: "http://127.0.0.1:1" });
  expect((await connected.run([...dev, "dbt.draft"])).out).toContain(
    "dbt.draft  (write, developer)",
  );
});

test("help lists the registry's commands without a sign-in", async () => {
  const { run } = await stack();
  expect((await run([])).out).toContain("Topics (use dipper help <namespace> to browse)");
  expect((await run(["help", "export.dataset"])).out).toContain("[--out <path|->]");
  expect((await run(["help", "nothing.here"])).code).toBe(1);
  expect((await run(["--version"])).out).toMatch(/^\d+\.\d+\.\d+/);
  expect((await run(["calendar.get", "--nope"])).code).toBe(1);
});
