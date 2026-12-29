// Commands that take a secret, at a terminal: it is typed hidden and never printed.
import type { ServerResponse } from "node:http";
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

/** A Dipper that answers these commands, and a person who types answers at the CLI's questions. */
async function person(results: Readonly<Record<string, object>>) {
  const host = await startHost(
    Object.fromEntries(
      Object.entries(results).map(([name, result]) => [
        `/api/commands/${name}`,
        (_got: unknown, response: ServerResponse) => {
          json(response, { ok: true, result });
        },
      ]),
    ),
  );
  const { run, home } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "t" });
  const type = async (args: readonly string[], answers: readonly string[]) => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => input });
    const shown: string[] = [];
    let next = 0;
    const result = await run([...args], {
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
  return { host, run, type, home };
}

async function shop(form: object = FORM) {
  const { host, run, type, home } = await person({
    "source.key.form": form,
    "source.key.set": { source: "shopify", key: { set: true } },
  });
  const args = ["source.key.set", '{"source":"shopify"}'];
  return { host, run, home, type: async (answers: readonly string[]) => type(args, answers) };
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
  const { host, type, home } = await shop({
    ...FORM,
    hosts: ["googleapis.com"],
    fields: [account, ...none],
  });
  const file = join(home, "my key.json");
  await writeFile(file, '{"private_key":"k"}');
  for (const path of [file, `'${file}'`, '"~/my key.json"', "~/my\\ key.json"]) {
    expect((await type([path, "y"])).code).toBe(0);
    expect(host.got.at(-1)?.body).toMatchObject({ values: { account: '{"private_key":"k"}' } });
  }
  const pasted = await type(['{"private_key":"never-print-this"}']);
  expect(pasted.code).toBe(1);
  expect(pasted.err + pasted.shown + pasted.out).not.toContain("never-print-this");
  expect(host.got.at(-1)?.path).toBe("/api/commands/source.key.form");
});

test("a script gives the whole input, and a key on the command line is refused without quoting it", async () => {
  const { host, run } = await shop();
  const partial = await run(["source.key.set", '{"source":"shopify"}']);
  expect(partial.err).toContain("in a terminal to type the key");
  const input = { source: "shopify", confirmed: { file: "shopify.json", hosts: [] }, values: {} };
  const inline = await run(["source.key.set", JSON.stringify(input)]);
  expect(inline.code).toBe(1);
  expect(inline.err).toContain("--input-file");
  for (const name of ["source.key.set", "ai.key.set", "connection.save", "mcp.secret.set"]) {
    const bad = await run([name, "not-json-made-up-secret"]);
    expect(bad.code).toBe(1);
    expect(bad.err + bad.out).not.toContain("made-up");
  }
  expect(host.got).toHaveLength(0);
  const file = join(await mkdtemp(join(tmpdir(), "dipper-key-")), "input.json");
  await writeFile(file, JSON.stringify(input));
  expect((await run(["source.key.set", "--input-file", file])).err).toBe("");
  expect(host.got.at(-1)?.body).toEqual(input);
});

const AI = {
  providers: [
    { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", keyless: false },
    { id: "local", name: "Local", baseUrl: "http://ollama.internal", keyless: true },
  ],
};

test("asks for an AI provider's key, and says where it goes", async () => {
  const { host, type } = await person({ "ai.settings.get": AI, "ai.key.set": { checked: true } });
  const set = await type(["ai.key.set", '{"provider":"openai"}'], ["", "sk-made-up", "yes"]);
  expect(set.code).toBe(0);
  expect(host.got.at(-1)?.body).toEqual({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    key: "sk-made-up",
  });
  expect(set.shown).toContain("The key goes to https://api.openai.com/v1.");
  expect(set.shown + set.out + set.err).not.toContain("sk-made-up");
  const jev = await type(["ai.key.set", '{"provider":"typesafe"}'], ["ts-made-up", "y"]);
  expect(jev.shown).toContain("goes to https://api.typesafe.ai.");
  const none = await type(["ai.key.set", '{"provider":"local"}'], []);
  expect(none.err).toContain("Local takes no key.");
  const typo = await type(["ai.key.set", '{"provider":"opnai"}'], []);
  expect(typo.err).toContain("Use openai, local, typesafe.");
});

test("asks for an outside API's key, and says which host it goes to", async () => {
  const { host, type } = await person({ "connection.save": { connection: "crm" } });
  const input = { connection: "crm", title: "CRM", url: "https://api.crm.example/v1" };
  const saved = await type(["connection.save", JSON.stringify(input)], ["made-up-key", "yes"]);
  expect(saved.code).toBe(0);
  expect(saved.shown).toContain("Make a read-only key in the tool");
  expect(saved.shown).toContain("The key goes to api.crm.example.");
  expect(saved.shown).not.toContain("make changes");
  expect(saved.shown + saved.out + saved.err).not.toContain("made-up-key");
  expect(host.got.at(-1)?.body).toEqual({ ...input, key: "made-up-key" });

  const changing = { ...input, changes: true };
  const savedChanges = await type(
    ["connection.save", JSON.stringify(changing)],
    ["made-up-write-key", "yes"],
  );
  expect(savedChanges.code).toBe(0);
  expect(savedChanges.shown).toContain("can do only this job");
  expect(savedChanges.shown).toContain(
    "The key goes to api.crm.example. Functions can make changes with it.",
  );
  expect(savedChanges.shown + savedChanges.out + savedChanges.err).not.toContain(
    "made-up-write-key",
  );
  expect(host.got.at(-1)?.body).toEqual({ ...changing, key: "made-up-write-key" });

  const bare = await type(["connection.save", '{"connection":"crm"}'], []);
  expect(bare.err).toContain("Give the API's address as url");
});

const server = (id: string, signIn: string, setup: object = {}) => ({
  id,
  title: id,
  url: `https://mcp.${id}.example/mcp`,
  signIn,
  setup: { scopes: [], ...setup },
});

test("asks for an MCP server's key, or its client's secret, and says where each goes", async () => {
  const { host, type } = await person({
    "mcp.list": {
      servers: [server("wiki", "key"), server("mail", "person", { clientId: "c1" })],
    },
    "mcp.provider.get": { host: "accounts.example" },
    "mcp.secret.set": { server: "wiki" },
  });
  const key = await type(["mcp.secret.set", '{"server":"wiki"}'], ["made-up", "yes"]);
  expect(key.shown).toContain("The key goes to mcp.wiki.example.");
  expect(host.got.at(-1)?.body).toEqual({
    server: "wiki",
    url: "https://mcp.wiki.example/mcp",
    signIn: "key",
    secret: "made-up",
  });
  const client = await type(["mcp.secret.set", '{"server":"mail"}'], ["made-up", "yes"]);
  expect(client.shown).toContain("The client secret goes to accounts.example.");
  expect(client.shown + client.out + client.err).not.toContain("made-up");
  expect(host.got.at(-1)?.body).toMatchObject({ clientId: "c1", provider: "accounts.example" });
});
