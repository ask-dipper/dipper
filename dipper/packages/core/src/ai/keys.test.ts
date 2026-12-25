import { beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Config } from "../config.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { aiKeyRow, aiKeysOf, type AiKeys } from "./keys.ts";
import { TYPESAFE_ORIGIN } from "./schemas.ts";

const OPENAI = "https://api.openai.com/v1";
const GATEWAY = "https://ai.acme.com/v1";
const KEY = "sk-made-up-key-1234";
const SET = { setBy: "sam@acme.com", setAt: new Date("2026-12-01T10:00:00Z") };
const STATUS = { setBy: SET.setBy, setAt: "2026-12-01T10:00:00.000Z", ending: "1234" };

let keychain = memoryKeychain();
beforeEach(() => {
  keychain = memoryKeychain();
});
const auth = (secret: string): NonNullable<Config["auth"]> => ({ secret, databaseUrl: "unused" });
const SECRET = "a sign-in secret of 32 characters";

function keysWith(
  config: Partial<Pick<Config, "auth" | "aiServerKeys" | "decisions">> = {},
): AiKeys {
  return aiKeysOf(
    { auth: auth(SECRET), ...config },
    { keychain, serverKey: (provider) => `server-key-of-${provider}` },
  );
}
const save = async (provider = "openai", address = OPENAI, key = KEY) =>
  keysWith().save({ provider, address, key, ...SET });

describe("saving a key", () => {
  it("gives it back only to code that opens it at its address", async () => {
    expect(await save()).toEqual({ source: "saved", ...STATUS });
    const keys = keysWith();
    expect(await keys.status("openai", OPENAI)).toEqual({ source: "saved", ...STATUS });
    expect(await keys.open("openai", OPENAI)).toBe(KEY);
    expect(await keys.open("anthropic", "https://api.anthropic.com")).toBeUndefined();
  });

  it("keeps nothing of it in the open", async () => {
    await save();
    const sealed = (await keychain.get(aiKeyRow("openai"))) ?? "";
    expect(sealed).not.toBe("");
    for (const text of [sealed, Buffer.from(sealed, "base64url").toString("latin1")]) {
      expect(text).not.toContain(KEY.slice(0, 6));
      expect(text).not.toContain("openai.com");
    }
  });

  it("shows no ending of a short key", async () => {
    expect(await save("openai", OPENAI, "12345678901")).not.toHaveProperty("ending");
    expect(await save("openai", OPENAI, "123456789012")).toHaveProperty("ending", "9012");
  });

  it("drops the space around a copied key and replaces the one before it", async () => {
    await save();
    await save("openai", OPENAI, "  sk-new-key-123456789\n");
    expect(await keysWith().open("openai", OPENAI)).toBe("sk-new-key-123456789");
  });

  it.each(["", "   ", "two words", "sk-1\nx-evil: 1", "sk-é", "x".repeat(4097)])(
    "refuses %p without repeating it",
    async (key) => {
      const error: unknown = await save("openai", OPENAI, key).catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: "invalid_input" });
      expect(Bun.inspect(error)).not.toContain("sk-1");
      expect(await keysWith().status("openai", OPENAI)).toEqual({ source: "none" });
    },
  );

  it.each(["../openai", "Open AI", "a/b", ""])("refuses %p as a provider", async (provider) => {
    const refused = "That isn't an AI provider's name.";
    const keys = keysWith();
    expect((await rejectionOf(save(provider))).message).toBe(refused);
    expect((await rejectionOf(keys.open(provider, OPENAI))).message).toBe(refused);
    expect((await rejectionOf(keys.remove(provider))).message).toBe(refused);
  });

  it("needs people to sign in", async () => {
    const keys = aiKeysOf({}, { keychain });
    expect(keys.canSave).toBe(false);
    expect(keysWith().canSave).toBe(true);
    expect(
      await rejectionOf(keys.save({ provider: "openai", address: OPENAI, key: KEY, ...SET })),
    ).toMatchObject({ code: "not_set_up" });
    expect(await keys.status("openai", OPENAI)).toEqual({ source: "none" });
  });

  it("never falls back on the server's key while it can't see the saved ones", async () => {
    const keys = aiKeysOf(
      { auth: auth(SECRET), aiServerKeys: ["openai"] },
      { serverKey: () => "server-key" },
    );
    expect(keys.canSave).toBe(false);
    expect(await keys.status("openai", OPENAI)).toMatchObject({ source: "unreadable" });
    expect(await keys.open("openai", OPENAI)).toBeUndefined();
    expect((await rejectionOf(keys.remove("openai"))).message).toContain("its database");
  });
});

describe("a saved key that can't be used", () => {
  const unreadable = async (keys: AiKeys, provider = "openai", address = OPENAI) => {
    expect(await keys.open(provider, address)).toBeUndefined();
    return keys.status(provider, address);
  };

  it.each([
    "https://eu.api.openai.com/v1",
    "https://api.openai.com:8443/v1",
    "http://api.openai.com/v1",
    // One gateway may serve an account at each path.
    "https://api.openai.com/v2",
    "https://api.openai.com/V1",
    "https://api.openai.com/v1/other",
    "https://api.openai.com",
  ])("is never sent to another address: %s", async (address) => {
    await save();
    expect(await unreadable(keysWith(), "openai", address)).toEqual({
      source: "unreadable",
      ...STATUS,
    });
  });

  it("still goes to its own address written with a slash on the end", async () => {
    await save("acme", `${GATEWAY}/`);
    expect(await keysWith().open("acme", GATEWAY)).toBe(KEY);
    expect(await keysWith().open("acme", "https://AI.acme.com:443/v1/")).toBe(KEY);
  });

  it("is unreadable once the sign-in secret changes", async () => {
    await save();
    const keys = keysWith({ auth: auth("another sign-in secret, 32 characters") });
    expect(await unreadable(keys)).toEqual({ source: "unreadable" });
  });

  it("doesn't give way to the server's key", async () => {
    await save("openai", GATEWAY);
    expect(await unreadable(keysWith({ aiServerKeys: ["openai"] }))).toMatchObject({
      source: "unreadable",
    });
  });

  it("can't be moved to another provider", async () => {
    await save("acme", GATEWAY);
    await keychain.set(aiKeyRow("other"), (await keychain.get(aiKeyRow("acme"))) ?? "");
    expect(await unreadable(keysWith(), "other", GATEWAY)).toEqual({ source: "unreadable" });
  });
});

describe("removing a key", () => {
  it("goes back to the server's, and does nothing when there is none", async () => {
    const keys = keysWith({ aiServerKeys: ["openai"] });
    await keys.remove("openai");
    await save();
    expect(await keys.open("openai", OPENAI)).toBe(KEY);
    await keys.remove("openai");
    expect(await keys.status("openai", OPENAI)).toEqual({ source: "server" });
    expect(await keys.open("openai", OPENAI)).toBe("server-key-of-openai");
  });
});

describe("a key set on the server", () => {
  it("is used only at the provider's own address", async () => {
    const keys = keysWith({ aiServerKeys: ["openai"] });
    expect(await keys.status("openai", GATEWAY)).toEqual({ source: "none" });
    expect(await keys.open("openai", GATEWAY)).toBeUndefined();
    const nearby = "https://api.openai.com/v2";
    expect(keys.hasServerKey("openai", nearby)).toBe(false);
    expect(await keys.open("openai", nearby)).toBeUndefined();
    expect(await keys.open("openai", `${OPENAI}/`)).toBe("server-key-of-openai");
  });

  it("is never read for a custom provider or one with no key", async () => {
    const keys = keysWith({ aiServerKeys: ["openai", "acme"] });
    expect(await keys.open("acme", GATEWAY)).toBeUndefined();
    expect(await keys.open("groq", "https://api.groq.com/openai/v1")).toBeUndefined();
  });

  it("works for TypeSafe, whose saved key also comes first", async () => {
    const keys = keysWith({ decisions: { key: "ts-server", model: "jev" } });
    expect(await keys.status("typesafe", TYPESAFE_ORIGIN)).toEqual({ source: "server" });
    expect(await keys.open("typesafe", TYPESAFE_ORIGIN)).toBe("ts-server");
    expect(await keys.open("typesafe", GATEWAY)).toBeUndefined();
    await save("typesafe", TYPESAFE_ORIGIN, "ts-saved-key-0000");
    expect(await keys.open("typesafe", TYPESAFE_ORIGIN)).toBe("ts-saved-key-0000");
  });
});
