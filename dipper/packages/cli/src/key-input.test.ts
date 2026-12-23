// What the CLI asks for when it sets a source's key, and what it never lets by.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "bun:test";
import type { Envelope, KeyForm } from "@dipper/core";
import { main } from "./cli.ts";
import { keyInput, type Prompter } from "./key-input.ts";

const FORM: KeyForm = {
  source: "shop",
  file: "shop.json",
  sources: ["shop", "shop_orders"],
  hosts: ["the shop you enter.example.com"],
  fields: [
    {
      name: "shop",
      label: "Shop",
      description: "The shop's name.",
      secret: false,
      kind: "text",
      required: true,
    },
    {
      name: "api_key",
      label: "API key",
      description: "A read key.",
      secret: true,
      kind: "text",
      required: true,
    },
    {
      name: "account",
      label: "Account",
      description: "Its JSON key.",
      secret: true,
      kind: "json",
      required: false,
    },
  ],
  key: { set: false },
};

/** Answers in order, recording how each question was asked. */
function answering(answers: readonly (string | undefined)[]) {
  const asked: { hidden: boolean; question: string }[] = [];
  const ask = (hidden: boolean) => async (question: string) => {
    asked.push({ hidden, question });
    return Promise.resolve(answers[asked.length - 1]);
  };
  const prompt: Prompter = { text: ask(false), hidden: ask(true) };
  return { asked, prompt };
}

const formReply = async (): Promise<Envelope> => Promise.resolve({ ok: true, result: FORM });

async function enter(answers: readonly (string | undefined)[]) {
  const { asked, prompt } = answering(answers);
  const said: string[] = [];
  const reply = await keyInput(
    { source: "shop" },
    { run: formReply, prompt, say: (text) => said.push(text) },
  );
  return { asked, reply, said };
}

const canceled = { ok: false, error: { message: "Canceled. No key was saved." } };

describe("source.key.set on the CLI", () => {
  it("asks for each field, hides a secret, and confirms where the key goes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-key-"));
    onTestFinished(async () => rm(dir, { recursive: true, force: true }));
    const path = join(dir, "account.json");
    await writeFile(path, '{\n"a": 1\n}');
    const { asked, reply, said } = await enter(["acme", "sk_1", path, "yes"]);
    expect(asked.map(({ hidden }) => hidden)).toEqual([false, true, false, false]);
    expect(asked.at(-1)?.question).toContain("only to acme.example.com?");
    expect(said).toEqual(["This key is shared by shop, shop_orders."]);
    expect(reply).toEqual({
      ok: true,
      input: {
        source: "shop",
        values: { shop: "acme", api_key: "sk_1", account: '{\n"a": 1\n}' },
        confirmed: { file: "shop.json", hosts: ["acme.example.com"] },
      },
    });
  });

  it("leaves out an optional field left empty", async () => {
    const { reply } = await enter(["acme", "sk_1", "", "yes"]);
    expect(reply).toMatchObject({ ok: true, input: { values: { shop: "acme", api_key: "sk_1" } } });
  });

  it("saves nothing when canceled or not confirmed", async () => {
    expect((await enter(["acme", undefined])).reply).toMatchObject(canceled);
    expect((await enter(["acme", "sk_1", "", "no"])).reply).toMatchObject(canceled);
  });

  it("names a JSON file it can't read", async () => {
    const { reply } = await enter(["acme", "sk_1", "/nowhere/key.json"]);
    expect(reply).toMatchObject({
      ok: false,
      error: { message: "Couldn't read /nowhere/key.json: ENOENT." },
    });
  });

  it("passes on an input that already holds the key, and refuses to ask without a terminal", async () => {
    const entry = { run: formReply, prompt: undefined, say: () => undefined };
    const whole = { source: "shop", values: { api_key: "sk_1" } };
    expect(await keyInput(whole, entry)).toEqual({ ok: true, input: whole });
    expect(await keyInput({ source: "shop" }, entry)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses a key in the command itself, without repeating it", async () => {
    const lines: string[] = [];
    const io = {
      env: {},
      out: (text: string) => lines.push(text),
      err: (text: string) => lines.push(text),
    };
    const text = '{"source":"shop","values":{"api_key":"sk_secret"}}';
    expect(await main(["--as", "dev@acme.com", "source.key.set", text], io)).toBe(1);
    expect(lines.join("\n")).toContain("--input-file");
    expect(lines.join("\n")).not.toContain("sk_secret");
  });
});
