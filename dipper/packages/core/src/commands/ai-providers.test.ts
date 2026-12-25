// ai.key.* and ai.provider.*: what is checked before a key is kept, what a change of address does
// to it, and what is written to dipper.config.yaml.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import { checkJevKey } from "../ai/jev-key.ts";
import type { Surface } from "../kernel/caller.ts";
import { aiAdmin, GOOD_KEY, startFakeProvider } from "../test/ai.ts";
import { ACCESS, failed, logOf } from "../test/client-repo.ts";

const PLAIN = "timezone: America/New_York # where Acme is\n";
const OPENAI = "https://api.openai.com/v1";

let fake: Awaited<ReturnType<typeof startFakeProvider>>;
beforeAll(async () => {
  fake = await startFakeProvider();
});
afterAll(() => {
  fake.close();
});

const gateway = (path = "/v1", more = "") => `${PLAIN}ai_providers:
  acme-gateway:
    name: Acme gateway
    api: openai-completions
    base_url: ${fake.base}${path}
${more}`;
const theKey = (key = GOOD_KEY, path = "/v1") => ({
  provider: "acme-gateway",
  key,
  baseUrl: `${fake.base}${path}`,
});
const NONE = { source: "none" };
const code = (name: string) => ({ ok: false, error: { code: name } });

describe("ai.key.set", () => {
  it("asks the provider, then keeps the key and never gives it back", async () => {
    const admin = await aiAdmin(gateway(), {}, true);
    const answer = await admin.run("ai.key.set", theKey(`  ${GOOD_KEY}\n`));
    const key = {
      source: "saved",
      setBy: "maya@acme.com",
      setAt: "2026-11-18T14:00:00.000Z",
      ending: "abcd",
    };
    expect(answer).toEqual({
      ok: true,
      result: { provider: "acme-gateway", checked: true, key },
    });
    expect(fake.asked.at(-1)).toBe(`/v1/models Bearer ${GOOD_KEY}`);
    const settings = await admin.run("ai.settings.get");
    expect(settings).toMatchObject({ result: { canSaveKeys: true } });
    expect(JSON.stringify(settings)).toContain('"ending":"abcd"');
    expect(JSON.stringify(settings)).not.toContain(GOOD_KEY);
    // A key is never a commit.
    expect((await logOf(admin.context.repoDir))[0]).toBe("setup@acme.com: Add dipper.config");
  });

  it("keeps nothing the provider refuses, and never repeats it", async () => {
    const admin = await aiAdmin(gateway());
    const answer = await admin.run("ai.key.set", theKey("sk-wrong-key-9999"));
    expect(answer).toEqual(
      failed("invalid_input", "Acme gateway refused this key. It wasn't saved."),
    );
    expect(await admin.context.aiKeys?.status("acme-gateway", `${fake.base}/v1`)).toEqual({
      source: "none",
    });
  });

  it("keeps a key it couldn't check, and says why", async () => {
    const admin = await aiAdmin(gateway().replace(fake.base, "http://127.0.0.1:1"));
    const input = { ...theKey(), baseUrl: "http://127.0.0.1:1/v1" };
    expect(await admin.run("ai.key.set", input)).toMatchObject({
      ok: true,
      result: { checked: false, note: "Dipper couldn't reach Acme gateway." },
    });
  });

  it("refuses an address other than the one the provider has now, before sending the key", async () => {
    const admin = await aiAdmin(gateway());
    const before = fake.asked.length;
    expect(await admin.run("ai.key.set", theKey(GOOD_KEY, "/v2"))).toMatchObject(code("conflict"));
    const elsewhere = { ...theKey(), baseUrl: "https://evil.example.com/v1" };
    expect(await admin.run("ai.key.set", elsewhere)).toMatchObject(code("conflict"));
    expect(fake.asked).toHaveLength(before);
  });

  it("takes one from an admin on the CLI, unless their sign-in only reads", async () => {
    const admin = await aiAdmin(gateway());
    const from = async (surface: Surface) => admin.run("ai.key.set", theKey(), { surface });
    expect(await from({ name: "cli", via: "signin", scope: "read" })).toMatchObject(
      code("forbidden"),
    );
    expect(await from({ name: "cli", via: "signin", scope: "write" })).toMatchObject({ ok: true });
  });

  it("takes one only from an admin who signed in, never with the key in an error", async () => {
    const admin = await aiAdmin(gateway());
    const refused = [
      await admin.run("ai.key.set", theKey(), { surface: { name: "web", via: "picker" } }),
      await admin.run("ai.key.set", theKey(), { surface: { name: "web", via: "token" } }),
      await admin.run("ai.key.set", theKey(), { surface: { name: "chat" } }),
      await admin.run("ai.key.set", theKey(), {
        person: findPerson(ACCESS, "omar@acme.com"),
      }),
      await admin.run("ai.key.set", theKey(), { aiKeys: undefined }),
      await admin.run("ai.key.set", { ...theKey(), provider: "Not An Id" }),
      await admin.run("ai.key.set", { ...theKey(), key: GOOD_KEY.repeat(500) }),
      await admin.run("ai.key.set", { ...theKey(), key: `${GOOD_KEY} and more` }),
      await admin.run("ai.key.set", { ...theKey(), provider: "nobody" }),
    ];
    expect(refused.map((each) => (each.ok ? "ok" : each.error.code))).toEqual([
      "forbidden",
      "forbidden",
      "unknown_command",
      "forbidden",
      "not_set_up",
      "invalid_input",
      "invalid_input",
      "invalid_input",
      "not_found",
    ]);
    expect(JSON.stringify(refused)).not.toContain(GOOD_KEY);
  });

  it("refuses a key for a provider that takes none", async () => {
    const admin = await aiAdmin(gateway("/v1", "    keyless: true\n"));
    expect(await admin.run("ai.key.set", theKey())).toEqual(
      failed("conflict", "Acme gateway takes no key."),
    );
  });

  it("keeps Jev's key for TypeSafe's address alone", async () => {
    const admin = await aiAdmin(PLAIN);
    const input = { provider: "typesafe", key: GOOD_KEY, baseUrl: "https://api.typesafe.ai" };
    // Tests can't reach TypeSafe, so this one is kept unchecked.
    expect(await admin.run("ai.key.set", input)).toMatchObject({
      ok: true,
      result: { checked: false, key: { source: "saved" } },
    });
    expect(await admin.run("ai.settings.get")).toMatchObject({
      result: { typesafe: { source: "saved" } },
    });
    expect(await admin.run("ai.key.set", { ...input, baseUrl: OPENAI })).toMatchObject(
      code("conflict"),
    );
    expect(await admin.run("ai.key.remove", { provider: "typesafe" })).toEqual({
      ok: true,
      result: { provider: "typesafe", key: NONE },
    });
  });
});

describe("checkJevKey", () => {
  it.each([
    [200, '{"answers":{"greeting":{"noul":0.98}}}', { result: "accepted" }],
    [200, "{}", { result: "unknown", problem: "TypeSafe's answer isn't one Dipper can read." }],
    [401, "no", { result: "refused", problem: "TypeSafe refused this key." }],
    [429, "slow", { result: "unknown", problem: "TypeSafe answered with an error (429)." }],
  ])("reads a %p with %p", async (status, body, expected) => {
    const server = createServer((_, response) => {
      response.statusCode = status;
      response.end(body);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const checked = await checkJevKey(GOOD_KEY, { url: `http://127.0.0.1:${String(port)}` });
    server.closeAllConnections();
    server.close();
    expect(checked).toMatchObject(expected);
  });
});

describe("ai.key.remove", () => {
  it("refuses while a model in use would have no key", async () => {
    const admin = await aiAdmin(
      `${gateway("/v1", "    models: [{ id: acme-large, price: { input: 1, output: 2 } }]\n")}models: { primary: acme-gateway/acme-large }\n`,
    );
    await admin.run("ai.key.set", theKey());
    expect(await admin.run("ai.key.remove", { provider: "acme-gateway" })).toEqual(
      failed(
        "conflict",
        "The regular model runs on this key. Choose a regular model from another provider than Acme gateway first, or replace the key.",
      ),
    );
    expect(await admin.context.aiKeys?.open("acme-gateway", `${fake.base}/v1`)).toBe(GOOD_KEY);
  });

  it("goes back to the server's key, even for a model in use", async () => {
    const admin = await aiAdmin(`${PLAIN}models: {}\n`, { aiServerKeys: ["openai"] });
    await admin.context.aiKeys?.save({
      provider: "openai",
      address: OPENAI,
      key: GOOD_KEY,
      setBy: "maya@acme.com",
      setAt: new Date(),
    });
    expect(await admin.run("ai.key.remove", { provider: "openai" })).toEqual({
      ok: true,
      result: { provider: "openai", key: { source: "server" } },
    });
  });
});

describe("ai.provider.save", () => {
  it("adds one with an ID from its name, and keeps the file's comments", async () => {
    const admin = await aiAdmin(PLAIN, {}, true);
    const input = {
      name: " Acme  gateway",
      api: "openai-completions",
      baseUrl: "https://ai.acme.com/v1/",
      keyless: false,
    };
    const answer = await admin.run("ai.provider.save", input);
    expect(answer).toMatchObject({ ok: true });
    expect(await admin.file()).toBe(`${PLAIN}ai_providers:
  acme-gateway:
    name: Acme gateway
    api: openai-completions
    base_url: https://ai.acme.com/v1
`);
    expect((await logOf(admin.context.repoDir))[0]).toBe(
      "maya@acme.com: Change AI provider Acme gateway",
    );
    await admin.run("ai.provider.save", input);
    expect(await admin.file()).toContain("  acme-gateway-2:\n");
  });

  it("deletes the key when requests go to another address, even on the same host", async () => {
    const admin = await aiAdmin(gateway());
    await admin.run("ai.key.set", theKey());
    const status = async () => {
      const file = join(admin.dataDir, "ai-keys", "acme-gateway.json");
      return readFile(file, "utf8").then(
        () => "kept",
        () => "gone",
      );
    };
    const save = async (baseUrl: string) =>
      admin.run("ai.provider.save", { id: "acme-gateway", baseUrl });
    await save(`${fake.base}/v1/`);
    expect(await status()).toBe("kept");
    // One gateway may serve another account at another path.
    expect(await save(`${fake.base}/v2`)).toMatchObject({ ok: true });
    expect(await status()).toBe("gone");
    await admin.run("ai.key.set", theKey(GOOD_KEY, "/v2"));
    expect(await status()).toBe("kept");
    expect(await save("https://ai.acme.com/v2")).toMatchObject({ ok: true });
    expect(await status()).toBe("gone");
    expect(await admin.file()).toContain("name: Acme gateway");
  });

  it("moves a provider Dipper comes with, and puts it back", async () => {
    const admin = await aiAdmin(PLAIN, { aiServerKeys: ["openai"] });
    const moved = { id: "openai", baseUrl: "https://eu.api.openai.com/v1" };
    const answer = await admin.run("ai.provider.save", moved);
    expect(await admin.file()).toBe(
      `${PLAIN}ai_providers:\n  openai:\n    base_url: https://eu.api.openai.com/v1\n`,
    );
    // The server's key is only for the provider's own address.
    expect(JSON.stringify(answer)).toContain(
      `"baseUrl":"https://eu.api.openai.com/v1","defaultBaseUrl":"${OPENAI}","keyless":false,"key":{"source":"none"}`,
    );
    for (const baseUrl of [null, OPENAI]) {
      await admin.run("ai.provider.save", moved);
      expect(await admin.run("ai.provider.save", { id: "openai", baseUrl })).toMatchObject({
        ok: true,
      });
      expect(await admin.file()).toBe(PLAIN);
    }
  });

  it.each([
    [{ baseUrl: "https://ai.acme.com" }, "Give the provider a name."],
    [{ name: "Acme", baseUrl: "https://ai.acme.com" }, "Say which request format"],
    [{ name: "Acme", api: "openai-completions", baseUrl: null }, "Give the provider's address."],
    [
      { name: "Acme", api: "openai-completions", baseUrl: "http://169.254.169.254/v1" },
      "Dipper never sends requests to 169.254.169.254.",
    ],
    [
      { name: "Acme", api: "openai-completions", baseUrl: "https://me:pw@ai.acme.com" },
      "Leave the user name and password out",
    ],
    [{ id: "openai", api: "anthropic-messages", baseUrl: OPENAI }, "Dipper comes with OpenAI"],
    [
      { id: "google", api: "openai-completions", baseUrl: "https://ai.acme.com" },
      "google is the name of another provider.",
    ],
  ])("refuses %p", async (input, message) => {
    const admin = await aiAdmin(PLAIN);
    const answer = await admin.run("ai.provider.save", input);
    expect(answer).toMatchObject(code("invalid_input"));
    expect(answer.ok ? "" : answer.error.message).toStartWith(message);
    expect(await admin.file()).toBe(PLAIN);
  });

  it("refuses a private address where the server isn't on this machine", async () => {
    const admin = await aiAdmin(PLAIN);
    const input = { name: "Local", api: "openai-completions", baseUrl: "https://10.0.0.8/v1" };
    const answer = await admin.run("ai.provider.save", input, { aiNetwork: undefined });
    expect(answer).toMatchObject(code("invalid_input"));
  });
});

describe("ai.provider.remove", () => {
  it("removes one no model uses, with its key", async () => {
    const admin = await aiAdmin(gateway());
    await admin.run("ai.key.set", theKey());
    expect(await admin.run("ai.provider.remove", { id: "acme-gateway" })).toMatchObject({
      ok: true,
    });
    expect(await admin.file()).toBe(PLAIN);
    expect(await admin.context.aiKeys?.status("acme-gateway", `${fake.base}/v1`)).toEqual({
      source: "none",
    });
  });

  it("refuses one in use, one Dipper comes with, and one that isn't there", async () => {
    const config = `${gateway()}models: { fallback: acme-gateway/acme-large }\n`;
    const admin = await aiAdmin(config);
    expect(await admin.run("ai.provider.remove", { id: "acme-gateway" })).toEqual(
      failed(
        "conflict",
        "The backup model is one of Acme gateway's. Change models.fallback with settings.set first.",
      ),
    );
    expect(await admin.run("ai.provider.remove", { id: "openai" })).toMatchObject(
      code("invalid_input"),
    );
    expect(await admin.run("ai.provider.remove", { id: "nobody" })).toMatchObject(
      code("not_found"),
    );
    expect(await admin.file()).toBe(config);
  });
});
