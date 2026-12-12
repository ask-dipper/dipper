import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { runCommand } from "../registry.ts";
import { sourcesOf } from "../sources/setup.ts";
import { KEY, setUp } from "../test/sources.ts";

const destination = { file: "klaviyo.json", hosts: ["a.klaviyo.com"] };

it.each([
  { ...destination, file: "other.json" },
  { ...destination, hosts: ["another.example"] },
  { ...destination, hosts: [] },
])("refuses a changed destination before replacing a working key (%j)", async (confirmed) => {
  const { context, settingsDir } = await setUp();
  const first = { ...KEY, confirmed: destination };
  const saved = await runCommand("source.key.set", first, context);
  expect(saved.ok).toBe(true);
  const path = join(settingsDir, destination.file);
  const original = await stat(path);
  const stale = { ...KEY, confirmed, values: { api_key: "pk_replacement" } };
  const refused = await runCommand("source.key.set", stale, context);
  expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(JSON.stringify(refused)).not.toContain("pk_replacement");
  expect((await stat(path)).ino).toBe(original.ino);
});

it("requires the destination from the form", async () => {
  const { context, settingsDir } = await setUp();
  const input = { source: KEY.source, values: KEY.values };
  expect(await runCommand("source.key.set", input, context)).toMatchObject({ ok: false });
  expect(await rejectionOf(stat(join(settingsDir, destination.file)))).toMatchObject({
    code: "ENOENT",
  });
});

it("rejects a host template that names a secret field on display and save", async () => {
  const { context, settingsDir } = await setUp();
  const { contract } = sourcesOf(context);
  const original = await readFile(contract, "utf8");
  await writeFile(contract, original.replace("a.klaviyo.com", "{api_key}"));
  const form = await runCommand("source.key.form", { source: KEY.source }, context);
  expect(form).toMatchObject({ ok: false, error: { code: "upstream" } });
  const saved = await runCommand("source.key.set", { ...KEY, confirmed: destination }, context);
  expect(saved).toMatchObject({ ok: false, error: { code: "upstream" } });
  expect(JSON.stringify(saved)).not.toContain(KEY.values.api_key);
  expect(await rejectionOf(stat(join(settingsDir, destination.file)))).toMatchObject({
    code: "ENOENT",
  });
});

it("confirms the complete hostname when a public field has a fixed suffix", async () => {
  const { context } = await setUp();
  const { contract } = sourcesOf(context);
  const original = await readFile(contract, "utf8");
  await writeFile(contract, original.replace("{shop_domain}", "{shop_domain}.example.com"));
  const source = "shopify_orders";
  const form = await runCommand("source.key.form", { source }, context);
  expect(form).toMatchObject({
    ok: true,
    result: { hosts: ["the shop domain you enter.example.com"] },
  });
  const confirmed = { file: "shopify.json", hosts: ["acme.example.com"] };
  const values = { shop_domain: " acme ", access_token: "shpat_token" };
  const saved = await runCommand("source.key.set", { source, confirmed, values }, context);
  expect(saved).toMatchObject({ ok: true, result: { key: { hosts: confirmed.hosts } } });
});
