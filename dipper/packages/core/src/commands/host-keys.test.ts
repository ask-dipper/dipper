// The host's AI keys and the host's limit (concept/models-and-usage.md#caps): what an admin can and
// can't do while Dipper runs on a key in the server's environment, which only its host changes.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { AiCatalog } from "../ai/ai-catalog.ts";
import type { Context } from "../command.ts";
import { readClientConfig } from "../client-config/file.ts";
import { aiAdmin, fakeCatalog } from "../test/ai.ts";
import { limitMessage, type UsageAlert } from "../usage/caps.ts";
import type { LedgerRun } from "../usage/ledger.ts";
import { failed } from "../test/client-repo.ts";

const OPENAI = "https://api.openai.com/v1";
const CONFIG = `timezone: UTC
models: { primary: openai/gpt-6.2-sol }
usage: { ceiling: 50, per_person: 20 }
`;
const SERVER = { aiServerKeys: ["openai"] };

const LOCKED = failed(
  "forbidden",
  "Dipper runs on your host's AI key, so only your host can raise the workspace limit. Add your own key to raise it yourself.",
);

const code = (name: string) => ({ ok: false, error: { code: name } });

async function admin(server: Parameters<typeof aiAdmin>[1] = SERVER, config = CONFIG) {
  const found = await aiAdmin(config, server);
  const { context } = found;
  return {
    ...found,
    /** Maya enters the workspace's own key for OpenAI. */
    ownKey: async () =>
      context.aiKeys?.save({
        provider: "openai",
        address: OPENAI,
        key: "sk-made-up-key-1234",
        setBy: "maya@acme.com",
        setAt: context.now(),
      }),
    limit: async (workspaceUsd: number | null) => found.run("usage.limits.set", { workspaceUsd }),
    ceiling: async () => (await readClientConfig(context.repoDir)).caps?.ceilingUsd,
    spent: async (costUsd: number, hostKey: boolean) => context.ledger?.add(row(costUsd, hostKey)),
  };
}

const row = (costUsd: number, hostKey: boolean): LedgerRun => ({
  at: "2026-11-10T12:00:00Z",
  month: "2026-11",
  person: "sam@acme.com",
  surface: "chat",
  conversation: "c-1",
  model: "openai/gpt-6.2-sol",
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd,
  hostKey,
});

describe("the workspace's limit while the host set none for their key", () => {
  it("goes down and not back up, and each person's stays free", async () => {
    const { limit, ceiling, run, context } = await admin();
    expect(await limit(51)).toEqual(LOCKED);
    expect(await limit(null)).toEqual(LOCKED);
    expect(await limit(50)).toMatchObject({ ok: true });
    expect(await limit(40)).toMatchObject({ ok: true, result: { canRaiseWorkspace: false } });
    expect(await limit(50)).toEqual(LOCKED);
    expect(await ceiling()).toBe(40);
    expect(
      await run("usage.limits.set", {
        personUsd: 500,
        people: [{ email: "sam@acme.com", usd: null }],
      }),
    ).toMatchObject({ ok: true });
    // One raise in a change refuses all of it.
    expect(await run("usage.limits.set", { workspaceUsd: 90, personUsd: 1 })).toEqual(LOCKED);
    expect((await readClientConfig(context.repoDir)).caps?.perPersonUsd).toBe(500);
  });

  it("can be set where there is none, and then not raised", async () => {
    const { limit } = await admin(SERVER, "timezone: UTC\nmodels: {}\n");
    expect(await limit(null)).toMatchObject({ ok: true });
    expect(await limit(1000)).toMatchObject({ ok: true });
    expect(await limit(1001)).toEqual(LOCKED);
  });

  it("is free once no model in use runs on a host key", async () => {
    const { limit, ownKey, context } = await admin();
    await ownKey();
    expect(await limit(500)).toMatchObject({ ok: true, result: { canRaiseWorkspace: true } });
    expect(await limit(null)).toMatchObject({ ok: true });
    await context.aiKeys?.remove("openai");
    expect(await limit(500)).toMatchObject({ ok: true, result: { canRaiseWorkspace: false } });
    expect(await limit(501)).toEqual(LOCKED);
  });

  it.each([
    ["fast", "models: { primary: mine/large, fast: openai/gpt-6-luna }"],
    ["default fast", "models: { primary: mine/large }"],
    ["backup", "models: { primary: mine/large, fast: mine/large, fallback: openai/gpt-6-luna }"],
    ["regular, named by hand", "models: { primary: google/gemini-9, fast: mine/large }"],
  ])("holds while the %s model alone is on one", async (_role, models) => {
    const config = CONFIG.replace(/^models.*$/mu, models);
    const mine = `ai_providers:
  mine: { api: openai-completions, base_url: "https://ai.acme.com/v1", keyless: true, models: [{ id: large, price: { input: 1, output: 1 } }] }
`;
    expect(await (await admin(SERVER, config + mine)).limit(51)).toEqual(LOCKED);
  });

  it("holds while the server was started with a model on one", async () => {
    const mine = CONFIG.replace(
      /^models.*$/mu,
      `models: { primary: mine/large, fast: mine/large }
ai_providers:
  mine: { api: openai-completions, base_url: "https://ai.acme.com/v1", keyless: true, models: [] }`,
    );
    const { run, limit } = await admin(SERVER, mine);
    const aiCatalog = fakeCatalog(undefined, "openai/gpt-6.2-sol");
    expect(await run("usage.limits.set", { workspaceUsd: 51 }, { aiCatalog })).toEqual(LOCKED);
    expect(await limit(51)).toMatchObject({ ok: true });
  });

  it.each([
    ["the host said what they pay for", { ...SERVER, aiHostLimit: 5 }],
    ["the host pays for any use", { ...SERVER, aiHostLimit: "none" as const }],
    ["Dipper runs in local development", { ...SERVER, aiLocal: true as const }],
    ["the server has no key", {}],
  ])("is free when %s", async (_why, server) => {
    const { limit } = await admin(server);
    expect(await limit(500)).toMatchObject({ ok: true, result: { canRaiseWorkspace: true } });
    expect(await limit(null)).toMatchObject({ ok: true });
  });
});

describe("going back to the host's key after the workspace's limit was raised off it", () => {
  const back = (held: string) =>
    failed(
      "conflict",
      `This puts Dipper back on your host's AI key, where the workspace limit was $${held}. Lower the workspace limit to that first, or ask your host to raise it.`,
    );
  const MINE = `ai_providers:
  mine: { api: openai-completions, base_url: "https://ai.acme.com/v1", keyless: true, models: [{ id: large, price: { input: 0, output: 0 } }] }
`;
  const OF_OPENAI = { provider: "openai" };

  it.each([
    ["cleared", null],
    ["raised", 500],
  ])("is refused by taking the workspace's key away while its limit is %s", async (_how, usd) => {
    const { run, ownKey, limit, ceiling, context } = await admin();
    await ownKey();
    expect(await limit(usd)).toMatchObject({ ok: true });
    expect(await run("ai.key.remove", OF_OPENAI)).toEqual(back("50"));
    expect(await context.aiKeys?.status("openai", OPENAI)).toMatchObject({ source: "saved" });
    // Going down and up again on the way changes nothing.
    await limit(60);
    await limit(900);
    expect(await run("ai.key.remove", OF_OPENAI)).toEqual(back("50"));
    expect(await limit(50)).toMatchObject({ ok: true });
    expect(await run("ai.key.remove", OF_OPENAI)).toMatchObject({ ok: true });
    expect(await limit(51)).toEqual(LOCKED);
    expect(await ceiling()).toBe(50);
  });

  it("goes by the limit held last, not by an older one", async () => {
    const { run, ownKey, limit } = await admin();
    await ownKey();
    await limit(500);
    await limit(40);
    await run("ai.key.remove", OF_OPENAI);
    await limit(30);
    await ownKey();
    await limit(45);
    expect(await run("ai.key.remove", OF_OPENAI)).toEqual(back("30"));
  });

  it("is refused by choosing a model on the host's key", async () => {
    const { run, limit, ceiling, file } = await admin(SERVER, CONFIG + MINE);
    const mine = { model: "mine/large" };
    expect(await run("ai.models.set", { regular: mine, fast: mine })).toMatchObject({ ok: true });
    expect(await limit(null)).toMatchObject({ ok: true });
    const before = await file();
    expect(await run("ai.models.set", { regular: null, fast: null })).toEqual(back("50"));
    expect(await run("ai.models.set", { fast: null })).toEqual(back("50"));
    expect(await file()).toBe(before);
    expect(await run("ai.models.set", { thinking: "low" })).toMatchObject({ ok: true });
    await limit(50);
    expect(await run("ai.models.set", { fast: null })).toMatchObject({ ok: true });
    expect(await ceiling()).toBe(50);
  });

  it("is refused by giving a provider its own address back", async () => {
    const { run, limit } = await admin();
    const address = async (baseUrl: string | null) =>
      run("ai.provider.save", { id: "openai", baseUrl });
    expect(await address("https://ai.acme.com/v1")).toMatchObject({ ok: true });
    expect(await limit(500)).toMatchObject({ ok: true });
    expect(await address(null)).toEqual(back("50"));
    await limit(20);
    expect(await address(null)).toMatchObject({ ok: true });
  });

  it.each([
    ["there was no limit to hold", SERVER, CONFIG.replace("ceiling: 50, ", "")],
    ["the host said what they pay for", { ...SERVER, aiHostLimit: 5 }, CONFIG],
    ["Dipper runs in local development", { ...SERVER, aiLocal: true as const }, CONFIG],
  ])("is free when %s", async (_why, server, config) => {
    const { run, ownKey, limit } = await admin(server, config);
    await ownKey();
    await limit(500);
    expect(await run("ai.key.remove", OF_OPENAI)).toMatchObject({ ok: true });
  });
});

describe("turning chat off and on", () => {
  const MINE = `ai_providers:
  mine: { api: openai-completions, base_url: "https://ai.acme.com/v1", keyless: true, models: [{ id: large, price: { input: 0, output: 0 } }] }
`;
  const own = { regular: { model: "mine/large" }, fast: { model: "mine/large" } };
  const host = { regular: null, fast: null };

  it("is not a way off the host's key, so its limit still can't be raised", async () => {
    const { run, limit, ceiling, context } = await admin();
    expect(await run("ai.models.set", { enabled: false })).toMatchObject({ ok: true });
    expect(await run("usage.status")).toMatchObject({ result: { canRaiseWorkspace: false } });
    expect(await limit(500)).toEqual(LOCKED);
    expect(await limit(null)).toEqual(LOCKED);
    expect(await run("ai.models.set", { enabled: true })).toMatchObject({ ok: true });
    expect(await limit(500)).toEqual(LOCKED);
    expect(await ceiling()).toBe(50);
    expect(await context.aiKeys?.heldLimit.read()).toBeUndefined();
  });

  it("doesn't let a limit raised while off go with the host's key", async () => {
    const { run, limit, context } = await admin(SERVER, CONFIG + MINE);
    await run("ai.models.set", { enabled: false });
    expect(await run("ai.models.set", own)).toMatchObject({ ok: true, result: { chat: "off" } });
    expect(await context.aiKeys?.heldLimit.read()).toBe(50);
    expect(await limit(500)).toMatchObject({ ok: true });
    const refused = { ok: false, error: { code: "conflict" } };
    expect(await run("ai.models.set", host)).toMatchObject(refused);
    expect(await run("ai.models.set", { ...host, enabled: true })).toMatchObject(refused);
    expect(await run("ai.models.set", { enabled: true })).toMatchObject({ ok: true });
    expect(await run("ai.models.set", { ...host, enabled: false })).toMatchObject(refused);
    expect(await context.aiKeys?.heldLimit.read()).toBe(50);
    await limit(50);
    expect(await run("ai.models.set", host)).toMatchObject({ ok: true });
  });
});

describe("a limit held from the host's key", () => {
  const LUNA = { model: "openai/gpt-6-luna" };
  const USED_UP = failed("conflict", limitMessage("host"));
  const OFF_HOST = `ai_providers:
  mine: { api: openai-completions, base_url: "https://ai.acme.com/v1", keyless: true, models: [{ id: large, price: { input: 0, output: 0 } }] }
`;
  const mine = { regular: { model: "mine/large" }, fast: { model: "mine/large" } };

  /** Dipper moved off the host's key, with its limit then cleared. */
  async function moved(server: Parameters<typeof aiAdmin>[1] = SERVER, config = CONFIG) {
    const found = await admin(server, config + OFF_HOST);
    expect(await found.run("ai.models.set", mine)).toMatchObject({ ok: true });
    expect(await found.limit(null)).toMatchObject({ ok: true });
    return found;
  }

  it("still stops what runs on that key, whatever models Dipper has now", async () => {
    const { run, spent, ownKey } = await moved();
    await spent(49, true);
    expect(await run("ai.model.test", LUNA)).toMatchObject({ result: { ok: true } });
    await spent(1, false);
    expect(await run("ai.model.test", LUNA)).toEqual(USED_UP);
    await ownKey();
    expect(await run("ai.model.test", LUNA)).toMatchObject({ result: { ok: true } });
  });

  it.each([
    ["the host said what they pay for", { ...SERVER, aiHostLimit: "none" as const }, CONFIG],
    ["Dipper runs in local development", { ...SERVER, aiLocal: true as const }, CONFIG],
    ["there was no limit to hold", SERVER, CONFIG.replace("ceiling: 50, ", "")],
  ])("stops nothing when %s", async (_why, server, config) => {
    const { run, spent } = await moved(server, config);
    await spent(500, true);
    expect(await run("ai.model.test", LUNA)).toMatchObject({ result: { ok: true } });
  });

  it("is held for a provider only the server's settings reach, such as Google's", async () => {
    const google = CONFIG.replace("openai/gpt-6.2-sol", "google/gemini-9, fast: google/gemini-9");
    const { run, spent, context } = await moved({}, google);
    expect(await context.aiKeys?.heldLimit.read()).toBe(50);
    await spent(50, true);
    expect(await run("ai.model.test", { model: "google/gemini-9" })).toEqual(USED_UP);
  });

  it.each([["garbage"], ['{"usd":"x"}'], ['{"usd":-1}'], [""]])(
    "lets nothing on that key when its file reads %j",
    async (text) => {
      const { run, limit, ownKey, dataDir, context } = await admin();
      await ownKey();
      await limit(9000);
      await writeFile(join(dataDir, "ai-keys", "_workspace-limit.json"), text);
      expect(await run("ai.key.remove", { provider: "openai" })).toEqual(
        failed(
          "conflict",
          "This puts Dipper back on your host's AI key, but it can't read what the workspace limit was there. Ask your host to check Dipper's data folder, or keep your own key.",
        ),
      );
      expect(await context.aiKeys?.status("openai", OPENAI)).toMatchObject({ source: "saved" });
      const { run: other, dataDir: folder } = await moved();
      await writeFile(join(folder, "ai-keys", "_workspace-limit.json"), text);
      expect(await other("ai.model.test", LUNA)).toEqual(USED_UP);
    },
  );
});

it("says which saved key has the host's behind it", async () => {
  const { run, ownKey } = await admin();
  await ownKey();
  expect(JSON.stringify(await run("ai.settings.get"))).toContain('"hostKeyBehind":true');
  const other = await admin({});
  await other.ownKey();
  expect(JSON.stringify(await other.run("ai.settings.get"))).not.toContain("hostKeyBehind");
});

it("says at the workspace's limit whether an admin may raise it", async () => {
  const { run, spent } = await admin();
  await spent(50, true);
  const caps = { ceilingUsd: 50, people: {} };
  expect(await run("ai.model.test", { model: "openai/gpt-6-luna" }, { caps })).toMatchObject({
    error: { message: limitMessage("workspace", { canRaise: false }) },
  });
});

describe("usage.status", () => {
  it("shows admins what went on the host's keys against the host's limit", async () => {
    const { run, spent, ownKey } = await admin({ ...SERVER, aiHostLimit: 10 });
    const host = async () => run("usage.status");
    expect(await host()).toMatchObject({
      result: { host: { spentUsd: 0, limitUsd: 10, used: false }, canRaiseWorkspace: true },
    });
    await spent(4, true);
    await spent(30, false);
    expect(await host()).toMatchObject({
      result: { spentUsd: 34, host: { spentUsd: 4, limitUsd: 10, used: false } },
    });
    await spent(6, true);
    // What was spent still shows once the workspace is on its own key.
    await ownKey();
    expect(await host()).toMatchObject({ result: { host: { spentUsd: 10, used: true } } });
  });

  it("says nothing of a host's key where none is used, nor to anyone but admins", async () => {
    const { run, spent } = await admin({ ...SERVER, aiHostLimit: 10 });
    await spent(30, true);
    const sam: Context["person"] = {
      email: "sam@acme.com",
      role: "viewer",
      groups: [],
      admin: false,
      support: false,
    };
    expect(await run("usage.status", {}, { person: sam })).toMatchObject({
      result: { yours: true, host: null, canRaiseWorkspace: false },
    });
    const other = await admin({ ...SERVER, aiHostLimit: "none" });
    expect(await other.run("usage.status")).toMatchObject({
      result: { host: { spentUsd: 0, limitUsd: null, used: false } },
    });
    await other.ownKey();
    expect(await other.run("usage.status")).toMatchObject({ result: { host: null } });
  });
});

describe("a model whose price Dipper doesn't know", () => {
  const model = "openai/gpt-6-unlisted";
  const price = { input: 0, output: 0 };
  const chosen = { regular: { model, details: { price } } };
  const refusal = failed(
    "conflict",
    "Dipper doesn't know what gpt-6-unlisted costs, so it can't run on your host's AI key. Use your own key for this model.",
  );
  const saved = `${CONFIG}ai_providers: { openai: { models: [{ id: gpt-6-unlisted, price: { input: 0, output: 0 } }] } }
`;

  it("can't be chosen or tried on the host's key at a price an admin typed", async () => {
    const { run, file, ownKey } = await admin();
    expect(await run("ai.models.set", chosen)).toEqual(refusal);
    expect(await run("ai.models.set", { fast: chosen.regular })).toEqual(refusal);
    expect(await file()).toBe(CONFIG);
    const typed = await admin(SERVER, saved);
    expect(await typed.run("ai.model.test", { model })).toEqual(refusal);
    expect(await typed.context.ledger?.spend("2026-11")).toEqual([]);
    await ownKey();
    expect(await run("ai.models.set", chosen)).toMatchObject({
      result: { chat: "on", regular: { ready: true } },
    });
    await typed.ownKey();
    expect(await typed.run("ai.model.test", { model })).toMatchObject({ result: { ok: true } });
  });

  it("isn't ready on the host's key, so the workspace's own can't be removed from under it", async () => {
    const config = saved.replace("openai/gpt-6.2-sol", model);
    const { run, ownKey } = await admin(SERVER, config);
    expect(await run("ai.settings.get")).toMatchObject({
      result: { chat: "needs_key", regular: { ready: false } },
    });
    await ownKey();
    expect(await run("ai.settings.get")).toMatchObject({ result: { chat: "on" } });
    expect(await run("ai.key.remove", { provider: "openai" })).toMatchObject(code("conflict"));
  });

  it("is refused where Dipper's own catalog lists it at zero, as it does a router", async () => {
    const catalog = fakeCatalog();
    const router = "openrouter/openrouter/auto";
    const free = { ...catalog.known("openai")[0], model: router, name: "Auto", price, known: true };
    const aiCatalog: AiCatalog = {
      ...catalog,
      find: (name) =>
        name === router
          ? { contextWindow: null, maxOutput: null, images: null, reasoning: null, ...free }
          : catalog.find(name),
    };
    const { run } = await admin({ aiServerKeys: ["openai", "openrouter"] });
    const more: Partial<Context> = { aiCatalog };
    expect(await run("ai.models.set", { regular: { model: router } }, more)).toMatchObject(
      code("conflict"),
    );
    expect(await run("ai.model.test", { model: router }, more)).toMatchObject(code("conflict"));
  });
});

describe("ai.model.test at the host's limit", () => {
  const MODEL = { model: "openai/gpt-6-luna" };

  it("stops on the host's key alone", async () => {
    const { run, spent, ownKey } = await admin({ ...SERVER, aiHostLimit: 3 });
    await spent(3, true);
    expect(await run("ai.model.test", MODEL)).toEqual(failed("conflict", limitMessage("host")));
    await ownKey();
    expect(await run("ai.model.test", MODEL)).toMatchObject({ result: { ok: true } });
  });

  it("books whose key the request went out on, and tells the host at 80%", async () => {
    const { run, spent, context } = await admin({ ...SERVER, aiHostLimit: 1 });
    await spent(0.6, true);
    const alerts: UsageAlert[] = [];
    const tried = async (hostKey: boolean) => {
      const usage = {
        costUsd: 0.25,
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };
      return run("ai.model.test", MODEL, {
        // No summaryWriter, as while chat is off: the host still hears of a trial's cost.
        aiCatalog: {
          ...fakeCatalog({ ok: true, usage, hostKey }),
          alert: (alert) => alerts.push(alert),
        },
      });
    };
    await tried(false);
    expect(await context.ledger?.hostSpend("2026-11")).toBe(0.6);
    await tried(true);
    expect(await context.ledger?.hostSpend("2026-11")).toBe(0.85);
    expect(alerts).toEqual([
      { alert: "host_80", month: "2026-11", spentUsd: 0.85, hostLimitUsd: 1 },
    ]);
  });
});

it("gives no command a way to read, change or remove the host's key or limit", async () => {
  const { run, ownKey, context } = await admin({ ...SERVER, aiHostLimit: 7 });
  const settings = JSON.stringify(await run("ai.settings.get"));
  expect(settings).not.toContain("server-key-of");
  await run("ai.key.remove", { provider: "openai" });
  expect(await context.aiKeys?.status("openai", OPENAI)).toEqual({ source: "server" });
  // The workspace's own key takes its place, and removing that one brings it back.
  await ownKey();
  await run("ai.key.remove", { provider: "openai" });
  expect(await context.aiKeys?.open("openai", OPENAI)).toBe("server-key-of-openai");
  expect(await run("usage.limits.set", { hostUsd: 1 })).toMatchObject(code("invalid_input"));
});
