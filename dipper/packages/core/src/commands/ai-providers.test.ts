// ai.key.* and ai.provider.*: what is checked before a key is kept, what a change of address does
// to it, and what is written to dipper.config.yaml.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createServer } from "node:http";
import { findPerson } from "../access/access.ts";
import { checkJevKey } from "../ai/jev-key.ts";
import { aiAdmin, GOOD_KEY, startFakeProvider } from "../test/ai.ts";
import { ACCESS, failed } from "../test/client-repo.ts";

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

describe("ai.provider.save", () => {
  it("deletes the key when requests go to another address, even on the same host", async () => {
    const admin = await aiAdmin(gateway());
    await admin.run("ai.key.set", theKey());
    const status = async (path: string) =>
      (await admin.context.aiKeys?.status("acme-gateway", `${fake.base}${path}`))?.source;
    const save = async (baseUrl: string) =>
      admin.run("ai.provider.save", { id: "acme-gateway", baseUrl });
    await save(`${fake.base}/v1/`);
    expect(await status("/v1")).toBe("saved");
    // One gateway may serve another account at another path.
    expect(await save(`${fake.base}/v2`)).toMatchObject({ ok: true });
    expect(await status("/v1")).toBe("none");
    await admin.run("ai.key.set", theKey(GOOD_KEY, "/v2"));
    expect(await status("/v2")).toBe("saved");
    expect(await save("https://ai.acme.com/v2")).toMatchObject({ ok: true });
    expect(await status("/v2")).toBe("none");
    expect(await admin.file()).toContain("name: Acme gateway");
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
