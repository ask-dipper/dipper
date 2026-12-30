import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { mayRun } from "../calls/command.ts";
import { memoryDrafts } from "../drafts/store.ts";
import type { PipeDraft } from "../pipes/schema.ts";
import { pipeText } from "../pipes/draft.ts";
import { commands, runCommand } from "../registry.ts";
import { answer } from "../test/result.ts";
import { KEY, setUp } from "../test/sources.ts";
import { contextIn } from "../test/client-repo.ts";
import { openDraftStores } from "./draft.ts";
import { KeyForm, SourceKeyList } from "../sources/schemas.ts";

const PIPE: PipeDraft = {
  pipe: "helpdesk",
  description: "Tickets from the help desk.",
  hosts: ["api.helpdesk.example"],
  client: {
    base_url: "https://api.helpdesk.example",
    auth: { type: "bearer", token: { setting: "api_token" } },
  },
  resources: [{ name: "tickets", endpoint: "tickets" }],
  keys: [{ name: "api_token", label: "Help desk token", description: "Settings, then API." }],
};
const PIPE_KEY = {
  source: "helpdesk",
  confirmed: { file: "helpdesk.json", hosts: ["api.helpdesk.example"] },
  values: { api_token: "secret-token-value" },
};

/** One client seen by nia, an admin who only views, and by omar, a developer. */
async function both() {
  const { context, repoDir, settingsDir, clientYaml } = await setUp();
  const developer: Context = { ...context, draftStores: openDraftStores(memoryDrafts) };
  const as = (email: string): Context => ({
    ...developer,
    person: contextIn(repoDir, email, context.cube).person,
  });
  const listPipe = async (pipe = "helpdesk") => {
    await writeFile(
      join(repoDir, "client.yaml"),
      `${await clientYaml()}pipes:\n  ${pipe}:\n    schedule: { refresh: daily }\n`,
    );
  };
  const publish = async () => {
    await mkdir(join(repoDir, "pipes"), { recursive: true });
    await writeFile(join(repoDir, "pipes/helpdesk.yaml"), pipeText(PIPE));
    await listPipe();
  };
  const draft = async (body: PipeDraft = PIPE) => {
    answerOk(await runCommand("source.pipe.draft", { ...body }, developer));
  };
  return { developer, admin: as("nia@acme.com"), as, settingsDir, publish, draft, listPipe };
}

function answerOk(reply: Awaited<ReturnType<typeof runCommand>>): void {
  expect(reply).toMatchObject({ ok: true });
}

const listed = async (context: Context) =>
  answer(SourceKeyList, await runCommand("source.key.list", {}, context));

describe("source keys for an admin who only views", () => {
  it("opens the key commands to them and nothing else about sources", async () => {
    const { admin, as } = await both();
    const sources = commands.filter(({ name }) => name.startsWith("source."));
    const open = (context: Context) =>
      sources.filter((each) => mayRun(context.person, each)).map(({ name }) => name);
    expect(open(admin).toSorted()).toEqual([
      "source.key.check",
      "source.key.form",
      "source.key.list",
      "source.key.remove",
      "source.key.set",
    ]);
    expect(open(as("sam@acme.com"))).toEqual([]);
    expect(open(as("li@acme.com"))).toEqual([]);
    expect(await runCommand("source.list", {}, admin)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("shows the form, saves the key as them, and removes it", async () => {
    const { admin, settingsDir } = await both();
    const form = answer(KeyForm, await runCommand("source.key.form", { source: "klaviyo" }, admin));
    expect(form).toMatchObject({ hosts: ["a.klaviyo.com"], key: { set: false } });
    const saved = await runCommand("source.key.set", KEY, admin);
    expect(saved).toMatchObject({
      ok: true,
      result: { key: { set: true, setBy: "nia@acme.com" } },
    });
    expect(JSON.stringify(saved)).not.toContain(KEY.values.api_key);
    const list = await listed(admin);
    expect(JSON.stringify(list)).not.toContain(KEY.values.api_key);
    expect(list.connections.find(({ source }) => source === "klaviyo")).toEqual({
      source: "klaviyo",
      label: "Klaviyo",
      source_label: "Klaviyo",
      file: "klaviyo.json",
      sources: ["klaviyo"],
      form: true,
      on: false,
      pipe: false,
      connector: "klaviyo",
      key: {
        set: true,
        setBy: "nia@acme.com",
        setAt: "2026-11-18T14:00:00.000Z",
        hosts: ["a.klaviyo.com"],
      },
    });
    answerOk(await runCommand("source.key.remove", { source: "klaviyo" }, admin));
    expect((await listed(admin)).connections.map(({ file }) => file)).toEqual(["shopify.json"]);
    expect(await readFile(join(settingsDir, "klaviyo.json")).catch(() => "gone")).toBe("gone");
  });

  it("still sets a key only for someone signed in to the web app", async () => {
    const { admin } = await both();
    const script: Context = { ...admin, surface: { name: "web", via: "token" } };
    expect(await runCommand("source.key.set", KEY, script)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("keeps the key of a source that is on, and says who turns it off", async () => {
    const { admin } = await both();
    const removed = await runCommand("source.key.remove", { source: "shopify_orders" }, admin);
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(removed)).toContain(
      "A developer turns it off first, with source.remove.",
    );
  });

  it("learns nothing of an unpublished pipe's draft", async () => {
    const { admin, developer, draft } = await both();
    await draft();
    const input = { source: "helpdesk" };
    expect(await runCommand("source.key.form", input, developer)).toMatchObject({ ok: true });
    const refused = [
      await runCommand("source.key.form", input, admin),
      await runCommand("source.key.set", PIPE_KEY, admin),
      await runCommand("source.key.remove", input, admin),
    ];
    const unknown = await runCommand("source.key.form", { source: "nothing" }, admin);
    for (const reply of refused) {
      expect(reply).toMatchObject({ ok: false, error: { code: "not_found" } });
      expect(JSON.stringify(reply)).toBe(JSON.stringify(unknown).replace("nothing", "helpdesk"));
    }
    expect((await listed(admin)).connections.map(({ source }) => source)).not.toContain("helpdesk");
  });

  it("replaces a published pipe's key from its own file, never from a changed draft", async () => {
    const { admin, developer, draft, publish } = await both();
    await publish();
    expect(await listed(admin)).toMatchObject({
      connections: [
        {
          source: "helpdesk",
          label: "Helpdesk",
          source_label: "Helpdesk",
          pipe: true,
          on: true,
          form: true,
          key: { set: false },
        },
        { source: "shopify_orders" },
      ],
    });
    await draft({
      ...PIPE,
      hosts: ["api.helpdesk.example", "new.helpdesk.example"],
      keys: [{ name: "api_token", label: "Secret plan", description: "Not public yet." }],
    });
    const form = await runCommand("source.key.form", { source: "helpdesk" }, admin);
    expect(form).toMatchObject({
      ok: true,
      result: {
        file: "helpdesk.json",
        hosts: ["api.helpdesk.example"],
        fields: [{ name: "api_token", label: "API token", secret: true }],
      },
    });
    expect(JSON.stringify(form)).not.toContain("Secret plan");
    expect(await runCommand("source.key.set", PIPE_KEY, admin)).toMatchObject({
      ok: true,
      result: { key: { setBy: "nia@acme.com", hosts: ["api.helpdesk.example"] } },
    });
    // The developer's form is the draft's, as before.
    expect(await runCommand("source.key.form", { source: "helpdesk" }, developer)).toMatchObject({
      result: { fields: [{ label: "Secret plan" }] },
    });
  });

  it("never offers a published pipe as a source to turn on", async () => {
    const { developer, publish } = await both();
    await publish();
    answerOk(await runCommand("source.key.set", PIPE_KEY, developer));
    expect(await runCommand("source.add", { source: "helpdesk" }, developer)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("removes a key a pipe left, but not a file an operator wrote", async () => {
    const { admin, developer, draft, settingsDir } = await both();
    await draft();
    answerOk(await runCommand("source.key.set", PIPE_KEY, developer));
    await writeFile(join(settingsDir, "operator_file.json"), "{}", { mode: 0o600 });
    const { connections } = await listed(admin);
    expect(connections.map(({ source }) => source)).toEqual(["shopify_orders", "helpdesk"]);
    expect(connections[1]).toMatchObject({ on: false, pipe: true, form: false });
    expect(await runCommand("source.key.remove", { source: "operator_file" }, admin)).toMatchObject(
      { ok: false, error: { code: "not_found" } },
    );
    answerOk(await runCommand("source.key.remove", { source: "helpdesk" }, admin));
  });
});

describe("a pipe named like a source's connection", () => {
  it("is refused before a key is entered, and a name that only resembles one isn't", async () => {
    const { developer, draft } = await both();
    for (const [pipe, taken] of [
      ["bigquery_2024", "bigquery, bigquery_<connection>.json"],
      ["bigquery_vendor", "bigquery, bigquery_<connection>.json"],
      ["klaviyo", "klaviyo, klaviyo.json"],
    ] as const) {
      expect(await runCommand("source.pipe.draft", { ...PIPE, pipe }, developer)).toMatchObject({
        ok: false,
        error: {
          code: "invalid_input",
          message: `${pipe} is taken by the connector library (${taken}). Name the pipe something else.`,
        },
      });
    }
    await draft({ ...PIPE, pipe: "bigqueryish" });
  });

  it("still has its key removed when one was entered under the name", async () => {
    const { developer, settingsDir } = await both();
    const file = join(settingsDir, "bigquery_2024.json");
    await writeFile(file, "sealed", { mode: 0o600 });
    answerOk(await runCommand("source.key.remove", { source: "bigquery_2024" }, developer));
    expect(await readFile(file).catch(() => "gone")).toBe("gone");
  });
});

describe("source.key.list", () => {
  it("lists named connections and a file several sources read once", async () => {
    const { admin, settingsDir } = await both();
    await writeFile(join(settingsDir, "bigquery_vendor.json"), "sealed", { mode: 0o600 });
    const { set_up: setUpHere, connections, others } = await listed(admin);
    expect(setUpHere).toBe(true);
    expect(connections).toMatchObject([
      { source: "shopify_orders", file: "shopify.json", on: true, key: { set: false } },
      {
        source: "bigquery",
        connection: "vendor",
        label: "BigQuery Vendor",
        source_label: "BigQuery",
        on: false,
        key: { set: true },
      },
    ]);
    expect(others).toEqual([
      { source: "klaviyo", label: "Klaviyo", connections: false },
      { source: "loop_returns", label: "Loop Returns", connections: false },
    ]);
  });

  it("gives a pipe the library came to share a name with its own row, with no form", async () => {
    const { admin, developer, listPipe } = await both();
    answerOk(await runCommand("source.key.set", KEY, developer));
    await listPipe("klaviyo");
    const { connections } = await listed(admin);
    expect(connections.filter(({ file }) => file === "klaviyo.json")).toMatchObject([
      { source: "klaviyo", pipe: true, on: true, form: false },
    ]);
  });

  it("is empty where sources aren't set up", async () => {
    const { admin } = await both();
    const { sources: _sources, ...bare } = admin;
    const empty = { set_up: false, connections: [], others: [] };
    expect(await listed(bare)).toEqual(empty);
    const setup = { contract: "/nowhere/contract.json", settingsDir: "/nowhere" };
    const missing = { ...setup, repoDir: admin.repoDir };
    expect(await listed({ ...admin, sources: missing })).toEqual(empty);
  });
});
