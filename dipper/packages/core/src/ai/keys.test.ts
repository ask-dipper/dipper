import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { mkdtempSync, rmSync } from "node:fs";
import {
  chmod,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../config.ts";
import { aiKeysOf, type AiKeys } from "./keys.ts";
import { TYPESAFE_ORIGIN } from "./schemas.ts";

const root = mkdtempSync(join(tmpdir(), "dipper-ai-keys-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const OPENAI = "https://api.openai.com/v1";
const GATEWAY = "https://ai.acme.com/v1";
const KEY = "sk-made-up-key-1234";
const SET = { setBy: "sam@acme.com", setAt: new Date("2026-12-01T10:00:00Z") };
const STATUS = { setBy: SET.setBy, setAt: "2026-12-01T10:00:00.000Z", ending: "1234" };

let dataDir = "";
beforeEach(() => {
  dataDir = mkdtempSync(join(root, "data-"));
});
const auth = (secret: string): NonNullable<Config["auth"]> => ({ secret, databaseUrl: "unused" });
const SECRET = "a sign-in secret of 32 characters";

function keysWith(
  config: Partial<Pick<Config, "auth" | "dataDir" | "aiServerKeys" | "decisions">> = {},
): AiKeys {
  return aiKeysOf(
    { auth: auth(SECRET), dataDir, ...config },
    { serverKey: (provider) => `server-key-of-${provider}` },
  );
}
const fileOf = (provider: string) => join(dataDir, "ai-keys", `${provider}.json`);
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

  it("seals it in a private file that shows only its last four characters", async () => {
    await save();
    const text = await readFile(fileOf("openai"), "utf8");
    expect(text).not.toContain(KEY.slice(0, 12));
    expect(JSON.parse(text)).toMatchObject({ note: { ending: "1234" } });
    expect((await stat(fileOf("openai"))).mode & 0o777).toBe(0o600);
    expect((await stat(join(dataDir, "ai-keys"))).mode & 0o777).toBe(0o700);
    expect(await readdir(join(dataDir, "ai-keys"))).toEqual(["openai.json"]);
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

  it.each([{ auth: undefined }, { dataDir: undefined }])(
    "needs a sign-in secret and a data folder: %p",
    async (missing) => {
      const { auth: signIn, dataDir: folder } = { auth: auth(SECRET), dataDir, ...missing };
      const keys = aiKeysOf({
        ...(signIn === undefined ? {} : { auth: signIn }),
        ...(folder === undefined ? {} : { dataDir: folder }),
      });
      expect(keys.canSave).toBe(false);
      expect(keysWith().canSave).toBe(true);
      expect(
        await rejectionOf(keys.save({ provider: "openai", address: OPENAI, key: KEY, ...SET })),
      ).toMatchObject({ code: "not_set_up" });
      expect(await keys.status("openai", OPENAI)).toEqual({ source: "none" });
    },
  );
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
    expect(await unreadable(keys)).toEqual({ source: "unreadable", ...STATUS });
  });

  it("doesn't give way to the server's key", async () => {
    await save("openai", GATEWAY);
    expect(await unreadable(keysWith({ aiServerKeys: ["openai"] }))).toMatchObject({
      source: "unreadable",
    });
  });

  it("can't be moved to another provider", async () => {
    await save("acme", GATEWAY);
    await rename(fileOf("acme"), fileOf("other"));
    expect(await unreadable(keysWith(), "other", GATEWAY)).toMatchObject({ source: "unreadable" });
  });

  it("can't be sent elsewhere by editing the file", async () => {
    await save();
    const text = await readFile(fileOf("openai"), "utf8");
    await writeFile(
      fileOf("openai"),
      text.replace("https://api.openai.com", "https://evil.example"),
    );
    expect(await unreadable(keysWith())).toMatchObject({ source: "unreadable" });
    expect(await unreadable(keysWith(), "openai", "https://evil.example/v1")).toMatchObject({
      source: "unreadable",
    });
  });

  it("is unreadable when a character of the seal changes", async () => {
    await save();
    const text = await readFile(fileOf("openai"), "utf8");
    const at = text.lastIndexOf(".") - 5;
    const swapped = text[at] === "A" ? "B" : "A";
    await writeFile(fileOf("openai"), text.slice(0, at) + swapped + text.slice(at + 1));
    expect(await unreadable(keysWith())).toEqual({ source: "unreadable", ...STATUS });
  });

  it.each(["", "not json", "{}", '{"note":{},"sealed":"x"}'])(
    "is unreadable when the file says %p",
    async (text) => {
      await save();
      await writeFile(fileOf("openai"), text);
      expect(await unreadable(keysWith())).toEqual({ source: "unreadable" });
    },
  );
});

describe("links", () => {
  it.each([
    ["a symbolic link", symlink],
    ["a second name", link],
  ])("reads nothing through %s, and a save replaces it alone", async (_, make) => {
    await save("acme", GATEWAY);
    const elsewhere = join(dataDir, "elsewhere.json");
    await rename(fileOf("acme"), elsewhere);
    const before = await readFile(elsewhere, "utf8");
    await make(elsewhere, fileOf("acme"));
    expect(await keysWith().status("acme", GATEWAY)).toEqual({ source: "unreadable" });
    expect(await keysWith().open("acme", GATEWAY)).toBeUndefined();

    await save("acme", GATEWAY, "sk-another-key-9999");
    expect((await lstat(fileOf("acme"))).isFile()).toBe(true);
    expect(await keysWith().open("acme", GATEWAY)).toBe("sk-another-key-9999");
    expect(await readFile(elsewhere, "utf8")).toBe(before);
  });

  it("neither reads, saves nor removes in a folder that is a link", async () => {
    const elsewhere = join(dataDir, "elsewhere");
    await mkdir(elsewhere);
    await writeFile(join(elsewhere, "openai.json"), "mine");
    await symlink(elsewhere, join(dataDir, "ai-keys"));
    expect(await keysWith().status("openai", OPENAI)).toEqual({ source: "unreadable" });
    expect(await rejectionOf(save())).toBeInstanceOf(Error);
    expect(await rejectionOf(keysWith().remove("openai"))).toBeInstanceOf(Error);
    expect(await readFile(join(elsewhere, "openai.json"), "utf8")).toBe("mine");
  });

  it("closes a folder and file others could read", async () => {
    await save();
    await chmod(fileOf("openai"), 0o644);
    await chmod(join(dataDir, "ai-keys"), 0o755);
    expect(await keysWith().open("openai", OPENAI)).toBe(KEY);
    expect((await stat(fileOf("openai"))).mode & 0o777).toBe(0o600);
    expect((await stat(join(dataDir, "ai-keys"))).mode & 0o777).toBe(0o700);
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
