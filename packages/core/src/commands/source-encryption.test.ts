import { generateKeyPairSync } from "node:crypto";
import { chmod, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { sourcesOf } from "../sources/setup.ts";
import { ENCRYPTION, expectEncrypted } from "../test/source-encryption.ts";
import { KEY, setUp, withEncryption } from "../test/sources.ts";

const FILE = "klaviyo.json";
const next = { ...KEY, values: { api_key: "pk_replacement" } };

describe("saving a source credential for ingestion", () => {
  it("writes fresh ciphertext bound to the filename and keeps the note free of credentials", async () => {
    const { context, settingsDir } = await setUp();
    const path = join(settingsDir, FILE);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    const original = await readFile(path, "utf8");
    expect(original).not.toContain(KEY.values.api_key);
    expect(await readFile(join(settingsDir, ".dipper", FILE), "utf8")).not.toContain(
      KEY.values.api_key,
    );
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    expect(await readFile(path, "utf8")).not.toEqual(original);
    await expectEncrypted(path, KEY.values);
    expect(await runCommand("source.key.set", next, context)).toMatchObject({ ok: true });
    await expectEncrypted(path, next.values);
  });

  it.each(["missing", "malformed", "writable", "link", "weak"])(
    "preserves the old file and note when the public key is %s",
    async (kind) => {
      const { context, settingsDir } = await setUp();
      const path = join(settingsDir, FILE);
      const marker = join(settingsDir, ENCRYPTION.public_key);
      const note = join(settingsDir, ".dipper", FILE);
      await runCommand("source.key.set", KEY, context);
      const original = await readFile(path, "utf8");
      const before = await readFile(note, "utf8");
      if (kind === "missing") {
        await rm(marker);
      }
      if (kind === "malformed") {
        await writeFile(marker, "invalid pem");
      }
      if (kind === "writable") {
        await chmod(marker, 0o664);
      }
      if (kind === "link") {
        await rename(marker, `${marker}.other`);
        await symlink(`${marker}.other`, marker);
      }
      if (kind === "weak") {
        const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
        await writeFile(marker, publicKey.export({ type: "spki", format: "pem" }));
      }
      const result = await runCommand("source.key.set", next, context);
      expect(result).toMatchObject({ ok: false, error: { code: "not_set_up" } });
      expect(JSON.stringify(result)).not.toContain(next.values.api_key);
      expect(await readFile(path, "utf8")).toEqual(original);
      expect(await readFile(note, "utf8")).toEqual(before);
    },
  );

  it.each([
    { kind: "old", encryption: undefined },
    { kind: "no pipe host verification", encryption: { ...ENCRYPTION, pipe_hosts: undefined } },
    { kind: "incompatible", encryption: { ...ENCRYPTION, format: "v2" } },
    {
      kind: "different algorithms",
      encryption: { ...ENCRYPTION, protected: { ...ENCRYPTION.protected, alg: "RSA-OAEP" } },
    },
  ])(
    "refuses a write on a pinned toolkit with $kind settings but allows status and removal",
    async ({ encryption }) => {
      const { context, settingsDir } = await setUp();
      const contract = await withEncryption(encryption);
      const client = { ...context, sources: { ...sourcesOf(context), contract } };
      const path = join(settingsDir, FILE);
      await writeFile(path, "legacy", { mode: 0o600 });
      expect(await runCommand("source.key.set", KEY, client)).toMatchObject({
        ok: false,
        error: { code: "not_set_up" },
      });
      expect(await readFile(path, "utf8")).toBe("legacy");
      expect(await runCommand("source.list", {}, client)).toMatchObject({ ok: true });
      expect(await runCommand("source.key.remove", { source: KEY.source }, client)).toMatchObject({
        ok: true,
      });
    },
  );

  it("bounds the UTF-8 payload before creating files", async () => {
    const { context, settingsDir } = await setUp();
    const oversized = { ...KEY, values: { api_key: `pk_${"é".repeat(25_000)}` } };
    const result = await runCommand("source.key.set", oversized, context);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(JSON.stringify(result)).not.toContain("é");
    expect(await readdir(settingsDir)).toEqual([ENCRYPTION.public_key]);
  });
});
