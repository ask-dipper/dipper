import { beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Config } from "../config.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { aiKeysOf, type AiKeys } from "./keys.ts";
import { TYPESAFE_ORIGIN } from "./schemas.ts";

const OPENAI = "https://api.openai.com/v1";
const GATEWAY = "https://ai.acme.com/v1";
const KEY = "sk-made-up-key-1234";
const SET = { setBy: "sam@acme.com", setAt: new Date("2026-12-01T10:00:00Z") };

let keychain = memoryKeychain();
beforeEach(() => {
  keychain = memoryKeychain();
});
const auth = (secret: string): NonNullable<Config["auth"]> => ({ secret });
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
  it("shows no ending of a short key", async () => {
    expect(await save("openai", OPENAI, "12345678901")).not.toHaveProperty("ending");
    expect(await save("openai", OPENAI, "123456789012")).toHaveProperty("ending", "9012");
  });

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

  it("is unreadable once the sign-in secret changes", async () => {
    await save();
    const keys = keysWith({ auth: auth("another sign-in secret, 32 characters") });
    expect(await unreadable(keys)).toEqual({ source: "unreadable" });
  });
});

describe("a key set on the server", () => {
  it("works for TypeSafe, whose saved key also comes first", async () => {
    const keys = keysWith({ decisions: { key: "ts-server", model: "jev" } });
    expect(await keys.status("typesafe", TYPESAFE_ORIGIN)).toEqual({ source: "server" });
    expect(await keys.open("typesafe", TYPESAFE_ORIGIN)).toBe("ts-server");
    expect(await keys.open("typesafe", GATEWAY)).toBeUndefined();
    await save("typesafe", TYPESAFE_ORIGIN, "ts-saved-key-0000");
    expect(await keys.open("typesafe", TYPESAFE_ORIGIN)).toBe("ts-saved-key-0000");
  });
});
