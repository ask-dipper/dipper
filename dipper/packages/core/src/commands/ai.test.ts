// ai.settings.get, ai.model.list, ai.models.set and ai.model.test: what an admin sees of the
// workspace's AI models, and how choosing one changes dipper.config.yaml.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readClientConfig } from "../client-config/file.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import { memoryStores } from "../stores.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import { aiAdmin, fakeCatalog, GOOD_KEY, startFakeProvider } from "../test/ai.ts";
import { failed } from "../test/client-repo.ts";

const PLAIN = "timezone: America/New_York # where Acme is\n";
const SERVER = { aiServerKeys: ["openai", "anthropic"] };
const CLAUDE = { model: "anthropic/claude-large" };

let fake: Awaited<ReturnType<typeof startFakeProvider>>;
beforeAll(async () => {
  fake = await startFakeProvider();
});
afterAll(() => {
  fake.close();
});

const gateway = (path: string, more = "") => `${PLAIN}ai_providers:
  acme:
    api: openai-completions
    base_url: ${fake.base}${path}
${more}`;
const code = (name: string) => ({ ok: false, error: { code: name } });

/** The file after an admin's changes, each of which must work. */
async function after(config: string, ...inputs: unknown[]): Promise<string> {
  const admin = await aiAdmin(config, SERVER);
  for (const input of inputs) {
    expect(await admin.run("ai.models.set", input)).toMatchObject({ ok: true });
  }
  return admin.file();
}

describe("ai.settings.get", () => {
  it("lists a provider named by hand while a role uses it, and no unknown one", async () => {
    const admin = await aiAdmin(`${PLAIN}models: { primary: google/gemini-9, fast: gone/x }\n`);
    const answer = await admin.run("ai.settings.get");
    expect(answer).toMatchObject({
      result: { chat: "on", regular: { ready: true }, fast: { name: "x", ready: false } },
    });
    const text = JSON.stringify(answer);
    expect(text).toContain('"id":"google","name":"google","custom":false,"api":null');
    expect(text).not.toContain('"id":"gone"');
  });
});

describe("ai.model.list", () => {
  const models = (answer: unknown) =>
    [...JSON.stringify(answer).matchAll(/"model":"([^"]+)"/gu)].map(([, model]) => model);

  it("reads the provider's list, with the models an admin saved", async () => {
    const saved = "    models: [{ id: hidden, price: { input: 1, output: 2 } }]\n";
    const admin = await aiAdmin(gateway("/v1", saved));
    const none = await admin.run("ai.model.list", { provider: "acme" });
    expect(none).toMatchObject({
      result: { from: "dipper", problem: "acme has no key to ask with." },
    });
    expect(models(none)).toEqual(["acme/hidden"]);
    const key = { provider: "acme", key: GOOD_KEY, baseUrl: `${fake.base}/v1` };
    await admin.run("ai.key.set", key);
    const list = await admin.run("ai.model.list", { provider: "acme" });
    expect(list).toMatchObject({ result: { from: "provider" } });
    expect(models(list)).toEqual(["acme/acme-large", "acme/gpt-6.2-sol", "acme/hidden"]);
  });

  it("asks a provider that takes no key without one", async () => {
    const admin = await aiAdmin(gateway("/open", "    keyless: true\n"));
    expect(await admin.run("ai.model.list", { provider: "acme" })).toMatchObject({
      result: { from: "provider" },
    });
    expect(fake.asked.at(-1)).toBe("/open/models ");
    expect(await admin.run("ai.model.list", { provider: "nobody" })).toMatchObject(
      code("not_found"),
    );
  });
});

describe("chat's switch in ai.models.set", () => {
  const ON = `${PLAIN}models:\n  primary: anthropic/claude-large\n  thinking: low\n`;
  const OFF = `${ON}  enabled: false\n`;

  it("stays off while models are chosen, until it is turned on", async () => {
    const admin = await aiAdmin(OFF, SERVER);
    const luna = { model: "openai/gpt-6-luna" };
    expect(await admin.run("ai.models.set", { regular: luna, routing: true })).toMatchObject({
      result: { chat: "off", regular: luna },
    });
    expect(await admin.run("ai.models.set", { regular: null })).toMatchObject({
      result: { chat: "off" },
    });
    expect(await admin.run("ai.models.set", { regular: CLAUDE, enabled: true })).toMatchObject({
      result: { chat: "on", regular: CLAUDE },
    });
  });

  it("needs a regular model first", async () => {
    const admin = await aiAdmin(PLAIN, SERVER);
    expect(await admin.run("ai.models.set", { enabled: true })).toEqual(
      failed("conflict", "Choose the regular model first, which turns chat on."),
    );
    expect(await admin.run("ai.models.set", { enabled: false })).toEqual(
      failed("conflict", "Chat isn't set up, so there is nothing to turn off."),
    );
    const pinned = { aiCatalog: fakeCatalog(undefined, "openai/gpt-6.2-sol") };
    expect(await admin.run("ai.models.set", { enabled: false }, pinned)).toEqual(
      failed(
        "conflict",
        "Chat runs on openai/gpt-6.2-sol, which the server was started with, and nobody chose a regular model yet. Choose one first, then turn chat off.",
      ),
    );
    expect(await admin.file()).toBe(PLAIN);
  });

  it("waits, like the other choices, while the server has a model of its own", async () => {
    const admin = await aiAdmin(ON, SERVER);
    const pinned = { aiCatalog: fakeCatalog(undefined, "openai/gpt-6.2-sol") };
    expect(await admin.run("ai.models.set", { enabled: false }, pinned)).toMatchObject({
      result: { chat: "on", enabled: false },
    });
    expect(await admin.run("ai.settings.get")).toMatchObject({ result: { chat: "off" } });
  });

  it("leaves routines due when chat goes off as they start", async () => {
    const { routines, work } = memoryStores(() => undefined);
    const now = new Date("2026-11-18T14:05:00.000Z");
    const admin = await aiAdmin(ON, SERVER);
    const once = { runAt: "2026-11-18T14:00:00.000Z", prompt: "How were sales?" };
    const before = { routines, now: () => new Date("2026-11-18T13:00:00.000Z") };
    expect(await admin.run("routine.create", { name: "Once", ...once }, before)).toMatchObject({
      ok: true,
    });
    const [routine] = await routines.list();
    let off = true;
    const routineRunner = fakeRunner({
      off: async () => Promise.resolve(off ? CHAT_OFF.off : undefined),
    });
    const pass = async () =>
      dueRoutines({ ...admin.context, routines, work, now: () => now }, routineRunner);
    expect(await pass()).toBe(0);
    expect(
      await admin.run("routine.run", { id: routine?.id }, { routines, work, routineRunner }),
    ).toEqual(failed("not_set_up", CHAT_OFF.off));
    expect(await routines.list()).toMatchObject([{ state: "active", lastRun: null }]);
    off = false;
    expect(await pass()).toBe(1);
    expect(await routines.list()).toMatchObject([{ state: "completed" }]);
  });

  it("says why no routine runs while chat is off", async () => {
    const admin = await aiAdmin(OFF, SERVER);
    const { routines } = memoryStores(() => undefined);
    const more = { routines, dataDir: admin.dataDir };
    const made = await admin.run(
      "routine.create",
      { name: "Sales", schedule: "0 9 * * 1", prompt: "How were sales?" },
      more,
    );
    expect(made).toMatchObject({ ok: true });
    const [routine] = await routines.list();
    expect(await admin.run("routine.run", { id: routine?.id }, more)).toEqual(
      failed("not_set_up", CHAT_OFF.off),
    );
  });
});

describe("ai.models.set", () => {
  it("goes back to the defaults and leaves chat on", async () => {
    const config = `${PLAIN}models:\n  primary: anthropic/claude-large\n  thinking: low\n`;
    expect(await after(config, { regular: null, thinking: null })).toBe(`${PLAIN}models: {}\n`);
  });

  it("asks for the price of a model Dipper doesn't know, and saves what it is told", async () => {
    const config = gateway("/open", "    keyless: true\n");
    const admin = await aiAdmin(config);
    const model = "acme/acme-large";
    const refused = await admin.run("ai.models.set", { regular: { model } });
    expect(refused).toMatchObject(code("invalid_input"));
    expect(await admin.file()).toBe(config);
    const details = {
      name: "Acme Large",
      contextWindow: 200_000,
      price: { input: 3, output: 15, cacheRead: 0.3 },
    };
    const answer = await admin.run("ai.models.set", { regular: { model, details } });
    expect(answer).toMatchObject({
      result: { chat: "on", regular: { name: "Acme Large", price: details.price, ready: true } },
    });
    expect((await readClientConfig(admin.context.repoDir)).aiProviders["acme"]?.models).toEqual([
      { id: "acme-large", ...details },
    ]);
    // Known by now, so it needs no details, and new ones take the place of the old.
    await admin.run("ai.models.set", { fast: { model } });
    const cheaper = { price: { input: 1, output: 2 } };
    await admin.run("ai.models.set", { fast: { model, details: cheaper } });
    expect((await readClientConfig(admin.context.repoDir)).aiProviders["acme"]?.models).toEqual([
      { id: "acme-large", ...cheaper },
    ]);
  });

  it("goes by Dipper's price once its catalog has a model an admin saved", async () => {
    const config = `${PLAIN}ai_providers:
  openai: { models: [{ id: gpt-6-luna, price: { input: 500, output: 900 } }] }
models: { fast: openai/gpt-6-luna }
`;
    const admin = await aiAdmin(config, SERVER);
    const price = { input: 2, output: 10 };
    expect(await admin.run("ai.settings.get")).toMatchObject({ result: { fast: { price } } });
    const list = await admin.run("ai.model.list", { provider: "openai" });
    expect(JSON.stringify(list).match(/"openai\/gpt-6-luna"/gu)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("500");
    const details = { price: { input: 1, output: 1 } };
    const again = { fast: { model: "openai/gpt-6-luna", details } };
    expect(await admin.run("ai.models.set", again)).toMatchObject({ ok: true });
    expect(await admin.file()).toBe(config);
  });

  it("doesn't call a model unknown where there is no catalog to look in", async () => {
    const config = `${PLAIN}models: {}\n`;
    const admin = await aiAdmin(config, SERVER);
    const cli = {
      surface: { name: "cli", via: "process", scope: "write" } as const,
      aiCatalog: undefined,
    };
    for (const details of [{}, { details: { price: { input: 1, output: 2 } } }]) {
      const input = { regular: { ...CLAUDE, ...details } };
      expect(await admin.run("ai.models.set", input, cli)).toEqual(
        failed(
          "not_set_up",
          "Looking up an AI model needs Dipper's running web server. Start it, or run dipper login to use a hosted one.",
        ),
      );
    }
    expect(await admin.file()).toBe(config);
  });

  it("refuses a provider that isn't there or has no key", async () => {
    const admin = await aiAdmin(`${PLAIN}models: {}\n`);
    expect(await admin.run("ai.models.set", { regular: { model: "gone/x" } })).toMatchObject(
      code("invalid_input"),
    );
    expect(await admin.run("ai.models.set", { regular: CLAUDE })).toEqual(
      failed("conflict", "Anthropic has no key to use. Add its key first."),
    );
  });
});

describe("ai.model.test", () => {
  const MODEL = { model: "openai/gpt-6-luna" };

  it("stops at a limit, and for a model Dipper doesn't know", async () => {
    const admin = await aiAdmin(PLAIN, SERVER);
    const caps = { perPersonUsd: 0, people: {} };
    expect(await admin.run("ai.model.test", MODEL, { caps })).toMatchObject(code("conflict"));
    expect(await admin.run("ai.model.test", { model: "openai/nope" })).toMatchObject(
      code("not_found"),
    );
    expect(await admin.run("ai.model.test", MODEL, { aiCatalog: undefined })).toMatchObject(
      code("not_set_up"),
    );
  });
});
