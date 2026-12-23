// The ai.* commands over keys saved in a real folder and a client repo with history. The provider and
// the running agent are stand-ins: the web server's own test covers them (chat-host.test.ts).
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { fileAiKeys } from "../ai/keys.ts";
import type { AiSetup } from "../ai/port.ts";
import type { Context } from "../command.ts";
import { readClientConfig } from "../context.ts";
import { commandDefinition, runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { testContext } from "../test/context.ts";
import { memoryLedger } from "../usage/memory.ts";
import { ACCESS, clientRepoWith } from "./client-repo.ts";

const CONFIG = "timezone: America/New_York\nweek_start: monday\n";
const KEY = "made-up-key-one";
const MODEL = "anthropic/test-model";
const USE = {
  costUsd: 0.002,
  inputTokens: 20,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const listed = { id: MODEL, name: "Test model", inputUsd: 3, outputUsd: 15, testUsd: 0.002 };

async function workspace(managedBy: "workspace" | "server" = "workspace") {
  const [repoDir, dataDir] = await Promise.all([
    clientRepoWith("dipper.config.yaml", CONFIG, true),
    mkdtemp(join(tmpdir(), "dipper-ai-")),
  ]);
  const keys = fileAiKeys(dataDir);
  const ledger = memoryLedger();
  let applied = 0;
  const ai: AiSetup = {
    view: async () => {
      const { models } = await readClientConfig(repoDir);
      const note = await keys.note("anthropic");
      return {
        on: models?.enabled === true,
        managedBy,
        model: models?.primary ?? null,
        providers: [
          {
            id: "anthropic",
            name: "Anthropic",
            key: note === undefined ? { source: "none" } : { source: "workspace", ...note },
            models: [listed],
          },
        ],
      };
    },
    saveKey: async (provider, key, setBy) =>
      keys.save(provider, key, { setBy, setAt: "2026-11-18T14:00:00.000Z" }),
    removeKey: keys.remove,
    test: async () => Promise.resolve({ problem: "key_refused", usage: USE }),
    apply: async () => {
      applied += 1;
      return Promise.resolve();
    },
  };
  const as = (email: string, parts: Partial<Context> = {}): Context =>
    testContext({
      person: findPerson(ACCESS, email),
      cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
      repoDir,
      ledger,
      surface: { name: "web", via: "session" },
      ai,
      ...parts,
    });
  return { as, dataDir, ledger, repoDir, applied: () => applied };
}

const save = { provider: "anthropic", key: ` ${KEY}\n` };

describe("ai commands", () => {
  it("refuse everyone but admins, and stay out of the agent's and MCP's reach", async () => {
    const { as } = await workspace();
    const calls: [string, unknown][] = [
      ["ai.get", {}],
      ["ai.key.set", save],
      ["ai.key.remove", { provider: "anthropic" }],
      ["ai.test", { model: MODEL }],
      ["ai.set", { enabled: false }],
    ];
    for (const [name, input] of calls) {
      // omar is a developer, but not an admin.
      expect(await runCommand(name, input, as("omar@acme.com"))).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
      expect(commandDefinition(name)).toMatchObject({ admin: true, agent: false, mcp: false });
    }
  });

  it("save a key for the signed-in admin and never give it back", async () => {
    const { as, dataDir, repoDir, applied } = await workspace();
    const saved = await runCommand("ai.key.set", save, as("nia@acme.com"));
    expect(saved).toMatchObject({
      ok: true,
      result: { providers: [{ key: { source: "workspace", setBy: "nia@acme.com" } }] },
    });
    expect(applied()).toBe(1);
    const shown = await runCommand("ai.get", {}, as("nia@acme.com"));
    expect(JSON.stringify([saved, shown])).not.toContain(KEY);
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
    // A new process reads the same key.
    expect(await fileAiKeys(dataDir).read("anthropic")).toBe(KEY);
  });

  it("take a key only from a real sign-in, and only an API key", async () => {
    const { as, dataDir } = await workspace();
    const picked = as("nia@acme.com", { surface: { name: "web", via: "picker" } });
    expect(await runCommand("ai.key.set", save, picked)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    for (const key of ["sk-ant-oat01-made-up", "eyJhbGciOi", '{"access":"x"}', "two words"]) {
      const refused = await runCommand("ai.key.set", { ...save, key }, as("nia@acme.com"));
      expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      expect(JSON.stringify(refused)).not.toContain(key);
    }
    expect(await fileAiKeys(dataDir).read("anthropic")).toBeUndefined();
  });

  it("turn chat on with a model once its provider has a key, as the admin's commit", async () => {
    const { as, repoDir, applied } = await workspace();
    const nia = as("nia@acme.com");
    const on = { enabled: true, model: MODEL };
    expect(await runCommand("ai.set", { enabled: true }, nia)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await runCommand("ai.set", on, nia)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    await runCommand("ai.key.set", save, nia);
    expect(await runCommand("ai.set", { ...on, model: "anthropic/other" }, nia)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await runCommand("ai.set", on, nia)).toMatchObject({
      ok: true,
      result: { on: true, model: MODEL, ceilingUsd: null },
    });
    expect(await git(repoDir, ["log", "-1", "--format=%ae %s"])).toContain(
      `nia@acme.com Turn AI chat on with ${MODEL}`,
    );
    expect(await runCommand("ai.set", { enabled: false }, nia)).toMatchObject({
      ok: true,
      result: { on: false, model: MODEL },
    });
    expect(applied()).toBe(3);
  });

  it("leave a model the server was started with alone", async () => {
    const { as } = await workspace("server");
    expect(await runCommand("ai.set", { enabled: false }, as("nia@acme.com"))).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });

  it("count a test's cost, and refuse one past the month's ceiling", async () => {
    const { as, ledger } = await workspace();
    const caps = { fairUseUsd: 0.001, ceilingUsd: 0.002 };
    const nia = as("nia@acme.com", { caps });
    expect(await runCommand("ai.test", { model: MODEL }, nia)).toMatchObject({
      ok: true,
      result: { ok: false, problem: "key_refused", costUsd: USE.costUsd },
    });
    expect(await ledger.spend("2026-11")).toMatchObject([{ costUsd: USE.costUsd }]);
    expect(await runCommand("ai.test", { model: MODEL }, nia)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });
});

describe("fileAiKeys", () => {
  const note = { setBy: "nia@acme.com", setAt: "2026-11-18T14:00:00.000Z" };

  it("replaces and removes a key in a file only its owner reads", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-ai-"));
    const keys = fileAiKeys(dataDir);
    await Promise.all([keys.save("openai", KEY, note), keys.save("anthropic", KEY, note)]);
    await keys.save("openai", "made-up-key-two", note);
    const file = join(dataDir, "ai", "keys.json");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dataDir, "ai"))).mode & 0o777).toBe(0o700);
    expect(await readFile(file, "utf8")).not.toContain(`"openai":{"key":"${KEY}"`);
    await keys.remove("anthropic");
    expect(await keys.read("openai")).toBe("made-up-key-two");
    expect(await keys.read("anthropic")).toBeUndefined();
    expect(await readFile(file, "utf8")).not.toContain(KEY);
    expect(await keys.read("amazon-bedrock")).toBeUndefined();
  });

  it("says the file is damaged without quoting it", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-ai-"));
    const keys = fileAiKeys(dataDir);
    await keys.save("openai", KEY, note);
    await writeFile(join(dataDir, "ai", "keys.json"), `{"openai": "${KEY}`);
    const error = await keys.read("openai").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "invalid_file" });
    expect(String(error)).not.toContain(KEY);
  });
});
