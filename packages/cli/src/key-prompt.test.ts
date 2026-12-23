// source.key.set at a terminal: the key is typed hidden and never printed.
import { PassThrough } from "node:stream";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { closeHosts, json, laptop, printed, startHost } from "../test/fake-host.ts";

afterEach(closeHosts);

const FORM = {
  source: "shopify",
  file: "shopify.json",
  sources: ["shopify"],
  hosts: ["the store you enter.myshopify.com"],
  fields: [
    {
      name: "store",
      label: "Store",
      description: "Its name.",
      secret: false,
      kind: "text",
      required: true,
    },
    {
      name: "token",
      label: "Token",
      description: "From the admin.",
      secret: true,
      kind: "text",
      required: true,
    },
    {
      name: "note",
      label: "Note",
      description: "Anything.",
      secret: false,
      kind: "text",
      required: false,
    },
  ],
  key: { set: false },
};

async function shop(form: object = FORM) {
  const host = await startHost({
    "/api/commands/source.key.form": (_got, response) => {
      json(response, { ok: true, result: form });
    },
    "/api/commands/source.key.set": (_got, response) => {
      json(response, { ok: true, result: { source: "shopify", key: { set: true } } });
    },
  });
  const { run } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "t" });
  const type = async (answers: readonly string[]) => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => input });
    const shown: string[] = [];
    let next = 0;
    const result = await run(["source.key.set", '{"source":"shopify"}'], {
      streams: { input, output: new PassThrough() },
      prompt: (text) => {
        shown.push(text);
        if (text.endsWith(": ")) {
          const answer = answers[next] ?? "";
          next += 1;
          setTimeout(() => input.write(`${answer}\r`), 5);
        }
      },
    });
    return { ...result, shown: shown.join("") };
  };
  return { host, run, type };
}

test("asks for each field, shows where the key goes, and never shows a secret", async () => {
  const { host, type } = await shop();
  const set = await type(["acme", "s3cret-key", "", "yes"]);
  expect(set.code).toBe(0);
  expect(printed(set)).toMatchObject({ ok: true, result: { key: { set: true } } });
  expect(host.got.at(-1)?.body).toEqual({
    source: "shopify",
    confirmed: { file: "shopify.json", hosts: ["acme.myshopify.com"] },
    values: { store: "acme", token: "s3cret-key" },
  });
  expect(set.shown).toContain("The key goes to acme.myshopify.com.");
  expect(set.shown + set.out + set.err).not.toContain("s3cret-key");
});

test("anything but yes saves nothing", async () => {
  const { host, type } = await shop();
  const set = await type(["acme", "s3cret-key", "", "no"]);
  expect(set.code).toBe(1);
  expect(set.err).toContain("Nothing was saved.");
  expect(host.got.map(({ path }) => path)).toEqual(["/api/commands/source.key.form"]);
});

test("reads a JSON key from its file", async () => {
  const [, , , ...none] = FORM.fields;
  const account = { ...FORM.fields[1], name: "account", kind: "json" };
  const { host, type } = await shop({
    ...FORM,
    hosts: ["googleapis.com"],
    fields: [account, ...none],
  });
  const file = join(await mkdtemp(join(tmpdir(), "dipper-key-")), "key.json");
  await writeFile(file, '{"private_key":"k"}');
  expect((await type([file, "y"])).code).toBe(0);
  expect(host.got.at(-1)?.body).toMatchObject({ values: { account: '{"private_key":"k"}' } });
});

test("a script gives the whole input, and a key on the command line gets a warning", async () => {
  const { host, run } = await shop();
  const partial = await run(["source.key.set", '{"source":"shopify"}']);
  expect(partial.err).toContain("in a terminal to type the key");
  const input = { source: "shopify", confirmed: { file: "shopify.json", hosts: [] }, values: {} };
  const inline = await run(["source.key.set", JSON.stringify(input)]);
  expect(inline.code).toBe(0);
  expect(inline.err).toContain("your shell's history has it");
  const file = join(await mkdtemp(join(tmpdir(), "dipper-key-")), "input.json");
  await writeFile(file, JSON.stringify(input));
  expect((await run(["source.key.set", "--input-file", file])).err).toBe("");
  expect(host.got.at(-1)?.body).toEqual(input);
});
