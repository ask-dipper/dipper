import { mkdir, mkdtemp, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import * as yaml from "./parse.ts";
import { KINDS } from "./commands/draft.ts";
import { memoryStores } from "./stores.ts";
import { commandsFor, runCommand } from "./registry.ts";
import type { Config } from "./config.ts";
import { contextFor, readClientConfig } from "./context.ts";
import { jobReplies, startFakeDagster } from "./dagster/fake.ts";
import listing from "./dagster/fixtures/history-listing.json" with { type: "json" };
import whole from "./dagster/fixtures/history-whole.json" with { type: "json" };

const cube = { apiUrl: "http://localhost:1", secret: "test" };
const fixtureRepo = fileURLToPath(new URL("../../../fixtures/client", import.meta.url));

async function repoWith(clientConfig: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dipper-context-"));
  await writeFile(join(dir, "access.yaml"), "people:\n  - { email: sam@acme.com, role: viewer }\n");
  await writeFile(join(dir, "dipper.config.yaml"), clientConfig);
  return dir;
}

it("defaults routed chat to Sol without an explicit primary model", async () => {
  const repoDir = await repoWith("timezone: UTC\nmodels: { router: {} }\n");
  expect((await readClientConfig(repoDir)).models?.primary).toBe("openai/gpt-6.2-sol");
});

describe("contextFor", () => {
  it("parses unchanged settings and access once while giving each command its own copy", async () => {
    const repoDir = await repoWith("week_start: sunday\nhome: { metrics: [orders.count] }\n");
    await writeFile(join(repoDir, "client.yaml"), "reporting_time_zone: America/Denver\n");
    const access =
      "people:\n  - { email: Sam@acme.com, role: viewer, scopes: [pii] }\n  - { email: li@acme.com, role: editor }\n";
    await writeFile(join(repoDir, "access.yaml"), access);
    const parse = vi.spyOn(yaml, "parseYaml");
    const read = async (name: string) =>
      contextFor({ repoDir, cube }, `${name}@acme.com`, { name: "cli" });
    const [sam, li] = await Promise.all([read("sam"), read("li")]);
    expect(li.person).toMatchObject({ role: "editor", groups: ["everyone"] });
    if (sam.homeMetrics === undefined) {
      throw new Error("Expected the configured Home metrics.");
    }
    Object.assign(sam.person.groups, { 0: "changed" });
    Object.assign(sam.homeMetrics, { 0: "changed" });
    expect(await read("SAM")).toMatchObject({
      person: { email: "Sam@acme.com", role: "viewer", groups: ["everyone"], scopes: ["pii"] },
      homeMetrics: ["orders.count"],
    });
    expect(parse.mock.calls.map(([, , file]) => file).toSorted()).toEqual([
      "access.yaml",
      "client.yaml",
      "dipper.config.yaml",
    ]);
  });

  it("honors role changes at the same timestamp and refuses broken, revoked and missing access", async () => {
    const repoDir = await repoWith("timezone: UTC\n");
    const file = join(repoDir, "access.yaml");
    const first = "people: [{ email: sam@acme.com, role: editor }]\n";
    const stamp = new Date("2026-11-11T11:11:11Z");
    const read = async () => contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" });
    await writeFile(file, first);
    await utimes(file, stamp, stamp);
    expect((await read()).person.role).toBe("editor");
    await writeFile(file, first.replace("editor", "viewer"));
    await utimes(file, stamp, stamp);
    expect((await read()).person.role).toBe("viewer");
    await writeFile(file, "people: [");
    expect((await rejectionOf(read())).message).toMatch("access.yaml is invalid");
    await writeFile(file, "people: []");
    expect(await rejectionOf(read())).toMatchObject({ code: "forbidden" });
    await unlink(file);
    expect(await rejectionOf(read())).toMatchObject({ code: "ENOENT" });
  });

  it("uses the current contents of both settings files, including removal of client.yaml", async () => {
    const repoDir = await repoWith("week_start: monday\n");
    const client = join(repoDir, "client.yaml");
    await writeFile(client, "reporting_time_zone: UTC\n");
    expect((await readClientConfig(repoDir)).timezone).toBe("UTC");
    await writeFile(client, "reporting_time_zone: America/New_York\n");
    expect((await readClientConfig(repoDir)).timezone).toBe("America/New_York");
    await writeFile(join(repoDir, "dipper.config.yaml"), "week_start: sunday\n");
    expect((await readClientConfig(repoDir)).weekStart).toBe("sunday");
    await unlink(client);
    expect((await rejectionOf(readClientConfig(repoDir))).message).toMatch("Set timezone");
  });

  it("reads the person and the client's settings from the client repo", async () => {
    const context = await contextFor({ repoDir: fixtureRepo, cube }, "maya@acme.com", {
      name: "cli",
    });
    expect(context).toMatchObject({
      person: { email: "maya@acme.com", groups: ["everyone", "finance"], scopes: ["pii"] },
      timezone: "America/New_York",
      weekStart: "monday",
      repoDir: fixtureRepo,
    });
  });

  it("keeps drafts in the data folder, where there is one", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-data-"));
    const config = { repoDir: fixtureRepo, cube, dataDir };
    const context = await contextFor(config, "sam@acme.com", { name: "cli" });
    expect(await context.drafts?.get("sales")).toEqual({ version: 0, draft: undefined });
    expect(Object.keys(context.draftStores ?? {}).sort()).toEqual(
      KINDS.map(({ noun }) => noun).sort(),
    );
    const without = await contextFor({ repoDir: fixtureRepo, cube }, "sam@acme.com", {
      name: "cli",
    });
    expect(without.drafts).toBeUndefined();
    expect(without.draftStores).toBeUndefined();
  });

  it("reads an existing cube access draft at its stored version", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-data-"));
    const folder = join(dataDir, "cube-audiences");
    await mkdir(folder);
    const draft = {
      name: "orders",
      definition: { cube: "orders", groups: ["finance"] },
      by: "dev@acme.com",
      at: "2025-06-01T12:00:00Z",
    };
    await writeFile(join(folder, "orders.json"), JSON.stringify({ version: 3, draft }));
    const context = await contextFor({ repoDir: fixtureRepo, cube, dataDir }, "dev@acme.com", {
      name: "cli",
    });
    expect(await runCommand("draft.get", { kind: "cube.access", name: "orders" }, context)).toEqual(
      { ok: true, result: { ...draft, version: 3 } },
    );
  });

  it("lets a viewer list loads and read their history through the configured Dagster", async () => {
    const dagster = await startFakeDagster();
    try {
      const config = { repoDir: fixtureRepo, cube, dagsterUrl: dagster.url };
      const viewer = await contextFor(config, "sam@acme.com", { name: "cli" });
      dagster.replies.push(
        { body: listing },
        ...jobReplies(listing, "whole_load"),
        ...jobReplies(listing, "whole_load"),
        {
          body: whole,
        },
      );
      expect(await runCommand("load.list", {}, viewer)).toMatchObject({
        ok: true,
        result: {
          loads: [{ name: "solo_load" }, { name: "toy_load", byDay: true }, { name: "whole_load" }],
        },
      });
      // This load reads the whole source each time, so it has no past days to load.
      expect(await runCommand("load.history", { load: "whole_load" }, viewer)).toEqual({
        ok: true,
        result: { load: "whole_load", historyLoads: [] },
      });
    } finally {
      dagster.close();
    }
  });

  it("keeps a configured chat connection discoverable after an outage, but omits disconnected controls", async () => {
    const dagster = await startFakeDagster();
    const config = { repoDir: fixtureRepo, cube };
    const command = { name: "load.start" };
    try {
      const disconnected = await contextFor(config, "dev@acme.com", { name: "chat" });
      expect(await runCommand("command.describe", command, disconnected)).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
      const developer = await contextFor({ ...config, dagsterUrl: dagster.url }, "dev@acme.com", {
        name: "chat",
      });
      dagster.replies.push({ status: 503, body: {} }, { body: listing });
      expect(await runCommand("load.list", {}, developer)).toMatchObject({
        ok: false,
        error: { code: "upstream", message: "Dagster failed (503)." },
      });
      expect(commandsFor(developer).map(({ name }) => name)).toContain("run.cancel");
      expect(await runCommand("command.describe", command, developer)).toMatchObject({ ok: true });
      expect(await runCommand("load.list", {}, developer)).toMatchObject({
        ok: true,
        result: { loads: [{ name: "solo_load" }, { name: "toy_load" }, { name: "whole_load" }] },
      });
      expect(dagster.received).toHaveLength(2);
    } finally {
      dagster.close();
    }
  });

  it("reports that loads and their history need Dagster when no address is set", async () => {
    const viewer = await contextFor({ repoDir: fixtureRepo, cube }, "sam@acme.com", {
      name: "cli",
    });
    const unavailable = {
      ok: false,
      error: { code: "not_set_up", message: "Loads aren't set up here. Set DIPPER_DAGSTER_URL." },
    } as const;
    expect(await runCommand("load.list", {}, viewer)).toEqual(unavailable);
    expect(await runCommand("load.history", { load: "whole_load" }, viewer)).toEqual(unavailable);
  });

  it("files feedback through GitHub, where its token is set", async () => {
    const feedback = { token: "github-token", repo: "dipper/dipper" };
    const config = { repoDir: fixtureRepo, cube, feedback };
    const context = await contextFor(config, "support@dipper.dev", { name: "cli" });
    expect(context.person.support).toBe(true);
    expect(context.issues).toBeDefined();
    const without = await contextFor({ repoDir: fixtureRepo, cube }, "support@dipper.dev", {
      name: "cli",
    });
    expect(without.issues).toBeUndefined();
  });

  it("uses the reporting time zone from client.yaml when Dipper runs with Pipelines", async () => {
    const repoDir = await repoWith("week_start: sunday\n");
    await writeFile(join(repoDir, "client.yaml"), "reporting_time_zone: America/Los_Angeles\n");
    const context = await contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" });
    expect(context).toMatchObject({ timezone: "America/Los_Angeles", weekStart: "sunday" });
  });

  it("refuses a duplicate time zone even when the values agree", async () => {
    const repoDir = await repoWith("timezone: UTC\n");
    await writeFile(join(repoDir, "client.yaml"), "reporting_time_zone: UTC\n");
    expect((await rejectionOf(readClientConfig(repoDir))).message).toMatch(
      "Remove timezone from dipper.config.yaml; set reporting_time_zone only in client.yaml.",
    );
  });

  it.each([
    ["warehouse: ducklake\n", /client\.yaml is invalid: .*reporting_time_zone/u],
    ["reporting_time_zone: America/Gotham\n", "client.yaml names an unknown time zone"],
  ])("refuses an invalid Pipelines time zone in %j", async (client, error) => {
    const repoDir = await repoWith("{}\n");
    await writeFile(join(repoDir, "client.yaml"), client);
    expect((await rejectionOf(readClientConfig(repoDir))).message).toMatch(error);
  });

  it("requires a time zone in dipper.config.yaml for standalone clients", async () => {
    const repoDir = await repoWith("{}\n");
    expect((await rejectionOf(readClientConfig(repoDir))).message).toMatch(
      "Set timezone in dipper.config.yaml.",
    );
  });

  it("reads the client's week start", async () => {
    const repoDir = await repoWith("timezone: UTC\nweek_start: sunday\n");
    const context = await contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" });
    expect(context.weekStart).toBe("sunday");
  });

  it("reads the client's metrics for Home, and none when the file names none", async () => {
    const named = await repoWith(
      "timezone: UTC\nhome: { metrics: [a.b, a.c, a.d, a.e, a.f, a.g, a.h, a.i] }\n",
    );
    const context = await contextFor({ repoDir: named, cube }, "sam@acme.com", { name: "cli" });
    expect(context.homeMetrics).toEqual(["a.b", "a.c", "a.d", "a.e", "a.f", "a.g", "a.h", "a.i"]);
    const plain = await repoWith("timezone: UTC\n");
    const without = await contextFor({ repoDir: plain, cube }, "sam@acme.com", { name: "cli" });
    expect(without.homeMetrics).toEqual([]);
  });

  it.each([
    ["more than eight", "[a.b, a.c, a.d, a.e, a.f, a.g, a.h, a.i, a.j]"],
    ["one twice", "[a.b, a.b]"],
  ])("refuses metrics for Home that name %s", async (_what, metrics) => {
    const repoDir = await repoWith(`timezone: UTC\nhome: { metrics: ${metrics} }\n`);
    expect(
      (await rejectionOf(contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" }))).message,
    ).toMatch("dipper.config.yaml is invalid: /home/metrics");
  });

  it("reads the alert settings, with the numbers the file leaves out", async () => {
    const none = await readClientConfig(await repoWith("timezone: UTC\n"));
    expect(none.alertSettings).toEqual({
      quiet: undefined,
      failures: { intraday: 3, daily: 2, pauseAfterDays: 7 },
    });
    const set = await readClientConfig(
      await repoWith(
        'timezone: UTC\nalerts:\n  quiet: { start: "22:00", end: "06:00" }\n  failures: { daily: 1, pause_after_days: 3 }\n',
      ),
    );
    expect(set.alertSettings).toEqual({
      quiet: { start: "22:00", end: "06:00" },
      failures: { intraday: 3, daily: 1, pauseAfterDays: 3 },
    });
  });

  it.each([
    ["a time that isn't one", 'quiet: { start: "25:00", end: "06:00" }', "/alerts/quiet/start"],
    ["no failed runs", "failures: { daily: 0 }", "/alerts/failures/daily"],
  ])("refuses alert settings with %s", async (_what, alerts, path) => {
    const repoDir = await repoWith(`timezone: UTC\nalerts:\n  ${alerts}\n`);
    expect((await rejectionOf(readClientConfig(repoDir))).message).toMatch(
      `dipper.config.yaml is invalid: ${path}`,
    );
  });

  it("reads when the Home mirror refreshes, five past midnight unless the file says", async () => {
    const none = await readClientConfig(await repoWith("timezone: UTC\n"));
    expect(none.homeRefresh).toBe("5 0 * * *");
    const set = await readClientConfig(
      await repoWith('timezone: UTC\nhome: { metrics: [], refresh: "0  6 * * *" }\n'),
    );
    expect(set.homeRefresh).toBe("0 6 * * *");
  });

  it("refuses a Home refresh that isn't a schedule", async () => {
    const repoDir = await repoWith('timezone: UTC\nhome: { metrics: [], refresh: "at dawn" }\n');
    expect((await rejectionOf(readClientConfig(repoDir))).message).toMatch(
      "dipper.config.yaml is invalid: home.refresh",
    );
  });

  it("refuses a theme file outside the themes folder", async () => {
    const repoDir = await repoWith("timezone: UTC\ntheme: ../elsewhere.yaml\n");
    expect(
      (await rejectionOf(contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" }))).message,
    ).toMatch("dipper.config.yaml is invalid: /theme");
  });

  it("reads a separate fast thinking level and rejects unsupported values", async () => {
    const repo = await repoWith("timezone: UTC\nmodels: { thinking: high, fast_thinking: low }\n");
    expect((await readClientConfig(repo)).models).toMatchObject({
      thinking: "high",
      fastThinking: "low",
    });
    const bad = await repoWith("timezone: UTC\nmodels: { fast_thinking: extreme }\n");
    expect((await rejectionOf(readClientConfig(bad))).message).toContain("/models/fast_thinking");
  });

  it("reads models.thinking and refuses an unknown thinking level", async () => {
    const set = await readClientConfig(
      await repoWith(
        "timezone: UTC\nmodels: { primary: anthropic/claude-sonnet, thinking: medium }\n",
      ),
    );
    expect(set.models).toEqual({ primary: "anthropic/claude-sonnet", thinking: "medium" });
    const bad = await repoWith(
      "timezone: UTC\nmodels: { primary: anthropic/claude-sonnet, thinking: extreme }\n",
    );
    expect((await rejectionOf(readClientConfig(bad))).message).toMatch(
      "dipper.config.yaml is invalid: /models/thinking",
    );
  });

  it("passes webUrl with renderToken when auth is set, and webUrl alone only when the picker is on", async () => {
    const auth = {
      secret: "a-secret-with-at-least-thirty-two-characters",
      databaseUrl: "postgres://localhost/test",
    };
    const local = { repoDir: fixtureRepo, cube, webUrl: "http://127.0.0.1:5173" };
    const tunneled = { ...local, publicUrl: "https://dipper.example.ts.net" };
    const hosted = { ...local, webUrl: "https://acme.dipper.example" };
    const contextOf = async (
      config: Config,
      surface: Parameters<typeof contextFor>[2] = { name: "cli" },
    ) => contextFor(config, "sam@acme.com", surface);

    const localCtx = await contextOf(local);
    expect(localCtx.webUrl).toBe("http://127.0.0.1:5173");
    expect(localCtx.renderToken).toBeUndefined();

    expect((await contextOf(tunneled)).webUrl).toBeUndefined();
    expect((await contextOf(hosted)).webUrl).toBeUndefined();

    const tunneledAuth = await contextOf({ ...tunneled, auth });
    expect(tunneledAuth.webUrl).toBe("http://127.0.0.1:5173");
    expect(tunneledAuth.renderToken).toBeDefined();

    const hostedAuth = await contextOf({ ...hosted, auth });
    expect(hostedAuth.webUrl).toBe("https://acme.dipper.example");
    expect(hostedAuth.renderToken).toBeDefined();

    // A headless render request itself never gets webUrl or renderToken (no recursive captures).
    const rendering = await contextOf({ ...tunneled, auth }, { name: "web", via: "render" });
    expect(rendering.webUrl).toBeUndefined();
    expect(rendering.renderToken).toBeUndefined();
  });

  it("reads the client's monthly AI model amounts as caps, leaving the usage log alone", async () => {
    const repoDir = await repoWith("timezone: UTC\nusage: { fair_use: 50, ceiling: 150 }\n");
    const context = await contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" });
    expect(context.caps).toEqual({ fairUseUsd: 50, ceilingUsd: 150 });
    expect(context.usage).toBeUndefined();
  });

  it("refuses a fair-use amount above the ceiling", async () => {
    const repoDir = await repoWith("timezone: UTC\nusage: { fair_use: 200, ceiling: 150 }\n");
    expect(
      (await rejectionOf(contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" }))).message,
    ).toMatch("usage.fair_use can't be above usage.ceiling");
  });

  it("wires web from outboundProxyUrl and forwards command stores without leaking lifecycle fields", async () => {
    const stores = memoryStores(() => undefined);
    const withProxy = await contextFor(
      { repoDir: fixtureRepo, cube, outboundProxyUrl: "http://127.0.0.1:1" },
      "sam@acme.com",
      { name: "cli" },
      { stores },
    );
    expect(withProxy.web).toBeDefined();
    expect(withProxy.usage).toBe(stores.usage);
    expect(withProxy.alerts).toBe(stores.alerts);
    expect(withProxy).not.toHaveProperty("feedback");
    expect(withProxy).not.toHaveProperty("close");

    const withoutProxy = await contextFor({ repoDir: fixtureRepo, cube }, "sam@acme.com", {
      name: "cli",
    });
    expect(withoutProxy.web).toBeUndefined();
  });

  it("refuses a time zone that doesn't exist", async () => {
    const repoDir = await repoWith("timezone: America/Gotham\n");
    expect(
      (await rejectionOf(contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" }))).message,
    ).toMatch("unknown time zone: America/Gotham");
  });

  it("reads OpenRouter model names, models.fast, and models.router settings", async () => {
    const repoDir = await repoWith(
      [
        "timezone: UTC",
        "models:",
        "  primary: openrouter/anthropic/claude-sonnet-4-5",
        "  fast: openrouter/google/gemini-2.5-flash",
        "  thinking: low",
        "  router:",
        "    sample_rate: 0.5",
        "    threshold: 0.6",
        "",
      ].join("\n"),
    );
    expect((await readClientConfig(repoDir)).models).toEqual({
      primary: "openrouter/anthropic/claude-sonnet-4-5",
      fast: "openrouter/google/gemini-2.5-flash",
      thinking: "low",
      router: { sampleRate: 0.5, threshold: 0.6 },
    });
  });

  it("refuses out-of-range router sample_rate or threshold", async () => {
    const badRate = await repoWith(
      "timezone: UTC\nmodels:\n  primary: openrouter/anthropic/claude-sonnet-4-5\n  router: { sample_rate: 1.5 }\n",
    );
    expect((await rejectionOf(readClientConfig(badRate))).message).toMatch(
      "dipper.config.yaml is invalid",
    );
    const badThreshold = await repoWith(
      "timezone: UTC\nmodels:\n  primary: openrouter/anthropic/claude-sonnet-4-5\n  router: { threshold: -0.1 }\n",
    );
    expect((await rejectionOf(readClientConfig(badThreshold))).message).toMatch(
      "dipper.config.yaml is invalid",
    );
  });
});
