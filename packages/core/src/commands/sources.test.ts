import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { expectEncrypted } from "../test/source-encryption.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import { KEY, messageOf, setUp } from "../test/sources.ts";

describe("source.list", () => {
  it("lists the library's sources, which are on, and whether each key is set", async () => {
    const { context } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const listed = await runCommand("source.list", {}, context);
    expect(listed).toEqual({
      ok: true,
      result: {
        sources: [
          {
            source: "bigquery",
            file: "bigquery_<connection>.json",
            form: true,
            added: false,
            key: { set: false },
            connections: [],
            cadences: ["daily", "weekly"],
            needs: ["project", "dataset", "billing_project", "location", "tables"],
            takes: {
              project: "The project that holds the dataset.",
              dataset: "The dataset to read tables from.",
              billing_project: "The project queries are billed to.",
              location: "The dataset's location.",
              tables: "Each table to load.",
            },
          },
          {
            source: "impact_radius",
            file: "impact_radius.json",
            form: false,
            added: false,
            key: { set: false },
            cadences: [],
            needs: [],
            takes: {},
          },
          {
            source: "klaviyo",
            file: "klaviyo.json",
            form: true,
            added: false,
            key: {
              set: true,
              setBy: "omar@acme.com",
              setAt: "2026-11-18T14:00:00.000Z",
              hosts: ["a.klaviyo.com"],
            },
            cadences: ["daily", "weekly"],
            needs: [],
            takes: {},
          },
          expect.objectContaining({
            source: "loop_returns",
            cadences: ["every_15_minutes", "hourly", "daily", "weekly"],
            needs: ["shop_id", "history_start"],
            takes: {
              shop_id: "The Shopify store the returns belong to.",
              max_removed_rows: "Defaults to 0.",
            },
          }),
          expect.objectContaining({
            source: "shopify_orders",
            added: true,
            cadences: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"],
          }),
        ],
      },
    });
    expect(JSON.stringify(listed)).not.toContain("pk_live_secret");
  });

  it("is for admins and developers", async () => {
    const { context } = await setUp("sam@acme.com");
    expect(await runCommand("source.list", {}, context)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("says sources aren't set up without the library", async () => {
    const { context } = await setUp();
    const { sources: _left, ...without } = context;
    expect(await runCommand("source.list", {}, without)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});

describe("source.key.form", () => {
  it("gives the form's fields and hosts, and every source that reads the file", async () => {
    const { context } = await setUp();
    const form = await runCommand("source.key.form", { source: "shopify_orders" }, context);
    expect(form).toMatchObject({
      ok: true,
      result: {
        source: "shopify_orders",
        file: "shopify.json",
        sources: ["shopify_orders"],
        hosts: ["the shop domain you enter"],
        fields: [{ name: "shop_domain" }, { name: "access_token", secret: true }],
        key: { set: false },
      },
    });
  });

  it("refuses a file an operator writes by hand", async () => {
    const { context } = await setUp();
    expect(await runCommand("source.key.form", { source: "impact_radius" }, context)).toMatchObject(
      { ok: false, error: { code: "invalid_input" } },
    );
  });
});

describe("source.key.set", () => {
  it("writes the settings file for its owner alone, and never answers with the key", async () => {
    const { context, settingsDir } = await setUp();
    const set = await runCommand("source.key.set", KEY, context);
    expect(set).toMatchObject({ ok: true, result: { key: { set: true }, reloaded: false } });
    expect(JSON.stringify(set)).not.toContain("pk_live_secret");
    const file = join(settingsDir, "klaviyo.json");
    await expectEncrypted(file, { api_key: "pk_live_secret" });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it.each([
    { file: "klaviyo.json", first: KEY, next: { api_key: "pk_replacement" } },
    {
      file: "bigquery_vendor.json",
      first: {
        source: "bigquery",
        connection: "vendor",
        confirmed: {
          file: "bigquery_vendor.json",
          hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
        },
        values: { service_account: '{"type":"service_account","private_key":"first"}' },
      },
      next: { service_account: '{"type":"service_account","private_key":"replacement"}' },
    },
  ])("shares $file with Dagster on save and replacement", async ({ file, first, next }) => {
    const { context, settingsDir } = await setUp();
    await chmod(settingsDir, 0o2750);
    const folder = await stat(settingsDir);
    const path = join(settingsDir, file);

    expect(await runCommand("source.key.set", first, context)).toMatchObject({ ok: true });
    const initial = await stat(path);
    expect(initial.mode & 0o777).toBe(0o640);
    expect(initial.gid).toBe(folder.gid);

    // A legacy owner-only file is also fixed by the next save.
    await chmod(path, 0o600);
    const replacement = await runCommand("source.key.set", { ...first, values: next }, context);
    expect(replacement).toMatchObject({ ok: true });
    const saved = await stat(path);
    expect(saved.mode & 0o777).toBe(0o640);
    expect(saved.gid).toBe(folder.gid);
    expect(saved.ino).not.toBe(initial.ino);
  });

  it.each([0o2770, 0o2755, 0o2700])(
    "refuses to save a key in a misconfigured shared folder (mode %i)",
    async (mode) => {
      const { context, settingsDir } = await setUp();
      await chmod(settingsDir, mode);
      const saved = await runCommand("source.key.set", KEY, context);
      expect(messageOf(saved)).toContain("must have mode 2750");
      expect(await rejectionOf(stat(join(settingsDir, "klaviyo.json")))).toMatchObject({
        code: "ENOENT",
      });
    },
  );

  it("leaves an existing group-readable key alone until its folder opts into sharing", async () => {
    const { context, settingsDir } = await setUp();
    await chmod(settingsDir, 0o750);
    const file = join(settingsDir, "klaviyo.json");
    await writeFile(file, '{"api_key":"pk_original"}');
    await chmod(file, 0o640);
    const saved = await runCommand("source.key.set", KEY, context);
    expect(messageOf(saved)).toContain("Set up the folder for Dagster group access");
    expect(await readFile(file, "utf8")).toBe('{"api_key":"pk_original"}');
  });

  it("names the field that is wrong, never its value", async () => {
    const { context } = await setUp();
    const wrong = { ...KEY, values: { api_key: "sk_wrong" } };
    const set = await runCommand("source.key.set", wrong, context);
    expect(set).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "The Private API key must be a private API key (pk_...).",
      },
    });
  });

  it("is never run from the chat", async () => {
    const { context } = await setUp();
    const chat: Context = { ...context, surface: { name: "chat" } };
    expect(await runCommand("source.key.set", KEY, chat)).toMatchObject({
      ok: false,
    });
  });

  it("has Dagster load a source client.yaml already turns on", async () => {
    const { context, loads } = await setUp();
    const values = { shop_domain: "acme.myshopify.com", access_token: "shpat_token" };
    const set = await runCommand(
      "source.key.set",
      {
        source: "shopify_orders",
        confirmed: { file: "shopify.json", hosts: [values.shop_domain] },
        values,
      },
      context,
    );
    expect(set).toMatchObject({
      ok: true,
      result: { key: { hosts: ["acme.myshopify.com"] }, reloaded: true },
    });
    expect(loads.reload).toHaveBeenCalledOnce();
  });

  it("removes the key with source.key.remove", async () => {
    const { context } = await setUp();
    await runCommand("source.key.set", KEY, context);
    await runCommand("source.key.remove", { source: "klaviyo" }, context);
    const form = await runCommand("source.key.form", { source: "klaviyo" }, context);
    expect(form).toMatchObject({ ok: true, result: { key: { set: false } } });
  });

  it("never sets a connection's key over a listed pipe's of the same file", async () => {
    const { context, settingsDir, repoDir, clientYaml } = await setUp();
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "bigquery_vendor.json"), '{"token": "t"}');
    await writeFile(
      join(repoDir, "client.yaml"),
      `${await clientYaml()}pipes:\n  bigquery_vendor:\n`,
    );
    const account = '{"type":"service_account","private_key":"k"}';
    const input = {
      source: "bigquery",
      connection: "vendor",
      confirmed: {
        file: "bigquery_vendor.json",
        hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
      },
      values: { service_account: account },
    };
    const set = await runCommand("source.key.set", input, context);
    expect(messageOf(set)).toBe(
      "bigquery_vendor.json is the key of the pipe bigquery_vendor, which client.yaml lists. source.pipe.remove unpublishes it first.",
    );
    const file = await readFile(join(settingsDir, "bigquery_vendor.json"), "utf8");
    expect(JSON.parse(file)).toEqual({ token: "t" });
  });

  it("never sets a library key over a listed pipe's of the same name", async () => {
    const { context, settingsDir, repoDir, clientYaml } = await setUp();
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "klaviyo.json"), '{"token": "t"}');
    await writeFile(join(repoDir, "client.yaml"), `${await clientYaml()}pipes:\n  klaviyo:\n`);
    const set = await runCommand("source.key.set", KEY, context);
    expect(messageOf(set)).toBe(
      "klaviyo.json is the key of the pipe klaviyo, which client.yaml lists. source.pipe.remove unpublishes it first.",
    );
    const file = await readFile(join(settingsDir, "klaviyo.json"), "utf8");
    expect(JSON.parse(file)).toEqual({ token: "t" });
  });
});

describe("source.key.remove", () => {
  it("removes a key from the chat for a developer, and for nobody else", async () => {
    const { context, settingsDir } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const surface: Context["surface"] = { name: "chat" };
    const editor = (await setUp("li@acme.com")).context;
    const input = { source: "klaviyo" };
    const refused = await runCommand("source.key.remove", input, { ...editor, surface });
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const removed = await runCommand("source.key.remove", input, { ...context, surface });
    expect(removed).toEqual({ ok: true, result: { source: "klaviyo", key: { set: false } } });
    expect((await rejectionOf(stat(join(settingsDir, "klaviyo.json")))).message).toMatch(/ENOENT/u);
  });

  it("refuses while client.yaml turns on a source that reads the key", async () => {
    const { context, settingsDir } = await setUp();
    const values = { shop_domain: "acme.myshopify.com", access_token: "shpat_token" };
    await runCommand(
      "source.key.set",
      {
        source: "shopify_orders",
        confirmed: { file: "shopify.json", hosts: [values.shop_domain] },
        values,
      },
      context,
    );
    const removed = await runCommand("source.key.remove", { source: "shopify_orders" }, context);
    expect(removed).toEqual({
      ok: false,
      error: {
        code: "conflict",
        message:
          "shopify.json stays: client.yaml turns on shopify_orders, which reads it, and Dagster refuses to load the client while a source it turns on has no key. source.remove turns it off first.",
      },
    });
    await expectEncrypted(join(settingsDir, "shopify.json"), values);
  });

  it("removes the key a client's own pipe left once its draft and its file are gone", async () => {
    const { context, settingsDir } = await setUp();
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "helpdesk.json"), '{"token": "t"}');
    const input = { source: "helpdesk" };
    const missing = { ok: false, error: { code: "not_found" } };
    expect(await runCommand("source.key.form", input, context)).toMatchObject(missing);
    expect(
      await runCommand(
        "source.key.set",
        {
          ...input,
          confirmed: { file: "helpdesk.json", hosts: ["api.helpdesk.example"] },
          values: { token: "replacement" },
        },
        context,
      ),
    ).toMatchObject(missing);
    const removed = await runCommand("source.key.remove", input, context);
    expect(removed).toEqual({ ok: true, result: { source: "helpdesk", key: { set: false } } });
    expect((await rejectionOf(stat(join(settingsDir, "helpdesk.json")))).message).toMatch(
      /ENOENT/u,
    );
    const again = await runCommand("source.key.remove", { source: "helpdesk" }, context);
    expect(again).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("leaves a turned-on connection's key that a pipe-shaped name would read", async () => {
    const { context, settingsDir, repoDir, clientYaml } = await setUp();
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "bigquery_vendor.json"), '{"service_account": "s"}');
    await writeFile(
      join(repoDir, "client.yaml"),
      `${await clientYaml()}  bigquery:\n    vendor:\n`,
    );
    const removed = await runCommand("source.key.remove", { source: "bigquery_vendor" }, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await stat(join(settingsDir, "bigquery_vendor.json"))).toBeDefined();
  });

  it("refuses while client.yaml lists a pipe whose file is the connection's key", async () => {
    const { context, settingsDir, repoDir, clientYaml } = await setUp();
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "bigquery_vendor.json"), '{"service_account": "s"}');
    await writeFile(
      join(repoDir, "client.yaml"),
      `${await clientYaml()}pipes:\n  bigquery_vendor:\n`,
    );
    const input = { source: "bigquery", connection: "vendor" };
    const removed = await runCommand("source.key.remove", input, context);
    expect(messageOf(removed)).toBe(
      "bigquery_vendor.json stays: client.yaml lists the pipe bigquery_vendor, which reads it. source.pipe.remove unpublishes it first.",
    );
    expect(await stat(join(settingsDir, "bigquery_vendor.json"))).toBeDefined();
  });

  it("refuses while client.yaml lists the pipe that reads the key", async () => {
    const { context, settingsDir, repoDir, clientYaml } = await setUp();
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "helpdesk.json"), '{"token": "t"}');
    await writeFile(join(repoDir, "client.yaml"), `${await clientYaml()}pipes:\n  helpdesk:\n`);
    const removed = await runCommand("source.key.remove", { source: "helpdesk" }, context);
    expect(messageOf(removed)).toBe(
      "helpdesk.json stays: client.yaml lists the pipe helpdesk, which reads it. source.pipe.remove unpublishes it first.",
    );
    expect(await stat(join(settingsDir, "helpdesk.json"))).toBeDefined();
  });
});

describe("source.add", () => {
  it("defaults to a daily schedule starting at the current whole second", async () => {
    const { context, clientYaml } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const result = await runCommand(
      "source.add",
      { source: "klaviyo" },
      {
        ...context,
        now: () => new Date("2026-11-01T07:15:23.987Z"),
      },
    );
    expect(result.ok).toBe(true);
    expect(await clientYaml()).toContain('start: "2026-11-01T07:15:23Z"\n      refresh: daily');
  });

  it("adds the block to client.yaml as the person, and Dagster lists the load", async () => {
    const { context, clientYaml, repoDir } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const added = await runCommand(
      "source.add",
      { source: "klaviyo", start: "2025-01-01T00:00:00Z" },
      context,
    );
    expect(added).toMatchObject({
      ok: true,
      result: {
        source: "klaviyo",
        wrote: 'klaviyo:\n  schedule:\n    start: "2025-01-01T00:00:00Z"\n    refresh: daily',
        load: { name: "klaviyo_load" },
      },
    });
    const text = await clientYaml();
    expect(text).toContain("# Sources the brand loads.");
    expect(text).toContain(
      '  klaviyo:\n    schedule:\n      start: "2025-01-01T00:00:00Z"\n      refresh: daily\n',
    );
    expect((await logOf(repoDir))[0]).toContain("Turn on klaviyo");
  });

  it("leaves malformed YAML and a source with no settings untouched", async () => {
    const { context, loads, clientYaml, repoDir } = await setUp();
    await runCommand("source.key.set", KEY, context);
    for (const { text, code } of [
      { text: "sources: [", code: "invalid_input" },
      { text: "sources:\n  klaviyo:\n", code: "conflict" },
    ]) {
      await writeFile(join(repoDir, "client.yaml"), text);
      const added = await runCommand("source.add", { source: "klaviyo" }, context);
      expect(added).toMatchObject({ ok: false, error: { code } });
      expect(await clientYaml()).toBe(text);
    }
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses until the source's key is set, since Dagster can't load it without one", async () => {
    const { context, loads, clientYaml } = await setUp();
    const added = await runCommand("source.add", { source: "klaviyo" }, context);
    expect(added).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(loads.reload).not.toHaveBeenCalled();
    expect(await clientYaml()).not.toContain("klaviyo");
  });

  it("takes the block back out and reports both reload refusals", async () => {
    const { context, clientYaml, loads } = await setUp("omar@acme.com", {
      ok: false,
      reason: "the code location is unavailable",
    });
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "bad schedule start" });
    const before = await clientYaml();
    await runCommand("source.key.set", KEY, context);
    const added = await runCommand("source.add", { source: "klaviyo" }, context);
    expect(await clientYaml()).toBe(before);
    expect(loads.reload).toHaveBeenCalledTimes(2);
    expect(added).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(added)).toMatch(
      /bad schedule start\nDipper removed the new block from client\.yaml\. Recovery reload failed.*the code location is unavailable/u,
    );
  });

  it("refuses a value the source's block can't hold before it commits", async () => {
    const { context, clientYaml, loads } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const added = await runCommand("source.add", { source: "klaviyo", start: "nope" }, context);
    expect(added).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(added)).toMatch(/^client\.yaml's sources\.klaviyo\.schedule\.start /u);
    expect(await clientYaml()).not.toContain("klaviyo");
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses a cadence faster than the source's lane, and a source already on", async () => {
    const { context } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const fast = await runCommand("source.add", { source: "klaviyo", cadence: "hourly" }, context);
    expect(fast).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const values = { shop_domain: "acme.myshopify.com", access_token: "shpat_token" };
    await runCommand(
      "source.key.set",
      {
        source: "shopify_orders",
        confirmed: { file: "shopify.json", hosts: [values.shop_domain] },
        values,
      },
      context,
    );
    const again = await runCommand("source.add", { source: "shopify_orders" }, context);
    expect(again).toMatchObject({ ok: false, error: { code: "conflict" } });
  });
});
