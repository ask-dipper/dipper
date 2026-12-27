import { mkdir, writeFile } from "node:fs/promises";
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { pipeText } from "../pipes/draft.ts";
import { turnOnPipe } from "../pipes/turn-on.ts";
import { runCommand } from "../registry.ts";
import { newSubjectId, subjectIdOf } from "../repo/subject.ts";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";
import { commitAll } from "../test/client-repo.ts";
import { setUp } from "../test/sources.ts";
import { clientBlocks, parseClientYaml } from "../toolkit/client-yaml.ts";
import { prepareSourceSubjects, sourceSubjects } from "../pipes/subjects.ts";

async function idFor(context: Context, name: string) {
  const entry = (await sourceSubjects(context)).find((item) => item.name === name);
  expect(entry?.visible).toBe(true);
  const id = subjectIdOf(entry?.id);
  if (id === undefined) {
    throw new Error(`Missing ID for ${name}`);
  }
  return id;
}

it("backfills installations, not families or tables, and follows a renamed connection", async () => {
  const { context, repoDir, clientYaml } = await setUp();
  const file = `${repoDir}/client.yaml`;
  const settings =
    "{project: p, dataset: d, billing_project: b, location: US, tables: {orders: null}}";
  const before = `${await clientYaml()}  klaviyo:
  bigquery:
    west: ${settings}
    east: ${settings}
`;
  await writeFile(file, before);
  const entries = await sourceSubjects(context);
  expect(entries.map((entry) => entry.name).sort()).toEqual([
    "bigquery.east",
    "bigquery.west",
    "klaviyo",
    "shopify_orders",
  ]);
  expect(entries.every((entry) => entry.id === undefined)).toBe(true);
  const changes = await prepareSourceSubjects(context);
  expect(changes).toHaveLength(1);
  expect(await clientYaml()).toBe(before);
  const [change] = changes;
  if (change?.file !== "client.yaml" || change.text === undefined) {
    throw new Error("Expected client.yaml");
  }
  expect(parseClientYaml(change.text).toJS()).toEqual(parseClientYaml(before).toJS());
  expect(clientBlocks(change.text).has(["sources", "klaviyo"])).toBe(true);
  await writeFile(file, change.text);
  expect(await prepareSourceSubjects(context)).toEqual([]);
  const id = await idFor(context, "bigquery.west");
  expect(await idFor(context, "bigquery.east")).not.toBe(id);
  await writeFile(file, change.text.replace("west:", "north:"));
  expect(await idFor(context, "bigquery.north")).toBe(id);
  const revoked: Context = {
    ...context,
    person: { ...context.person, role: "viewer", admin: true, support: false },
  };
  expect(await sourceSubjects(revoked)).toContainEqual({
    kind: "source",
    name: "bigquery.north",
    id,
    visible: false,
  });
  await writeFile(file, before);
  expect((await sourceSubjects(context)).every((entry) => entry.id === undefined)).toBe(true);
});

it("source.add assigns a fresh ID, source.set preserves it and source.remove retires it", async () => {
  const { context, settingsDir } = await setUp();
  const { loads: _loads, ...offline } = context;
  await writeFile(`${settingsDir}/bigquery_vendor.json`, "sealed", { mode: 0o600 });
  const place = { source: "bigquery", connection: "vendor" };
  const input = {
    ...place,
    settings: {
      project: "p",
      dataset: "d",
      billing_project: "b",
      location: "US",
      tables: { orders: null },
    },
  };
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: true });
  const id = await idFor(context, "bigquery.vendor");
  expect(
    await runCommand("source.set", { ...place, settings: { billing_project: "new" } }, offline),
  ).toMatchObject({ ok: true });
  expect(await idFor(context, "bigquery.vendor")).toBe(id);
  expect(await runCommand("source.remove", place, offline)).toMatchObject({ ok: true });
  expect((await sourceSubjects(context)).some((entry) => entry.id === id)).toBe(false);
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: true });
  expect(await idFor(context, "bigquery.vendor")).not.toBe(id);
});

it("keeps an installation's ID when Dagster can't load the client without it", async () => {
  const { context, repoDir, clientYaml, loads } = await setUp();
  for (const change of await prepareSourceSubjects(context)) {
    await writeFile(`${repoDir}/${change.file}`, change.text ?? "");
  }
  await commitAll(repoDir, "Give sources IDs");
  const id = await idFor(context, "shopify_orders");
  const before = await clientYaml();
  loads.reload.mockResolvedValueOnce({ ok: false, reason: "code rejected" });
  const place = { source: "shopify_orders" };
  expect(await runCommand("source.remove", place, context)).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
  expect(await clientYaml()).toBe(before);
  expect(await idFor(context, "shopify_orders")).toBe(id);
});

it("records only the new installation ID on a successful source.add, never on a rejected add", async () => {
  const { context, settingsDir } = await setUp();
  const { loads: _loads, ...offline } = context;
  const store = memoryUsage();
  const usage = usageLog(store, (error) => {
    throw error;
  });
  await writeFile(`${settingsDir}/klaviyo.json`, "sealed", { mode: 0o600 });
  const add = async () => runCommand("source.add", { source: "klaviyo" }, { ...offline, usage });
  expect(await add()).toMatchObject({ ok: true });
  const id = await idFor(context, "klaviyo");
  expect(await add()).toMatchObject({ ok: false });
  await usage.settled();
  const [success, failure] = store.events();
  expect(success?.activity?.subject).toEqual({ kind: "source", id });
  expect(failure?.ok).toBe(false);
  expect(failure?.activity?.subject).toBeUndefined();
});

it("does not guess when the contract, configured connections or IDs are missing", async () => {
  const { context, repoDir } = await setUp();
  const { sources: _sources, ...unconfigured } = context;
  expect(await sourceSubjects(unconfigured)).toEqual([]);
  expect(await prepareSourceSubjects(unconfigured)).toEqual([]);
  await writeFile(
    `${repoDir}/client.yaml`,
    "sources: {bigquery: null, unknown: {}, &existing klaviyo: null}\n",
  );
  expect(await sourceSubjects(context)).toEqual([
    { kind: "source", name: "klaviyo", id: undefined, visible: true },
  ]);
  expect(await prepareSourceSubjects(context)).toEqual([]);
});

it("keeps unknown anchored installations hidden for duplicate checks and fails closed on invalid YAML", async () => {
  const { context, repoDir } = await setUp();
  const { sources: _sources, ...unconfigured } = context;
  const file = `${repoDir}/client.yaml`;
  const id = newSubjectId();
  await writeFile(file, `sources: {bigquery: {&dipper_source_${id} west: {}}}\n`);
  expect(await sourceSubjects(unconfigured)).toEqual([
    { kind: "source", name: "bigquery.west", id, visible: false },
  ]);
  expect(await prepareSourceSubjects(unconfigured)).toEqual([]);
  await writeFile(file, "sources: {klaviyo: null, klaviyo: {}}\n");
  expect(await sourceSubjects(context)).toEqual([]);
});

it("a pipe listing keeps its ID across publish and is visible to support, unlike presets", async () => {
  const { context, repoDir } = await setUp();
  const { loads: _loads, ...offline } = context;
  const draft = {
    pipe: "helpdesk",
    description: "Tickets",
    hosts: ["api.example.com"],
    client: { base_url: "https://api.example.com/" },
    resources: [{ name: "tickets", endpoint: "tickets" }],
    keys: [],
  };
  await mkdir(`${repoDir}/pipes`, { recursive: true });
  await writeFile(`${repoDir}/pipes/helpdesk.yaml`, pipeText(draft));
  await turnOnPipe(offline, draft);
  const id = await idFor(context, "pipe.helpdesk");
  await turnOnPipe(offline, draft);
  const support: Context = {
    ...offline,
    person: { ...context.person, role: "viewer", support: true, admin: false },
  };
  expect(await idFor(support, "pipe.helpdesk")).toBe(id);
  await commitAll(repoDir, "Publish the pipe");
  const removed = await runCommand("source.pipe.remove", { pipe: "helpdesk" }, offline);
  expect(removed).toMatchObject({ ok: true });
  expect((await sourceSubjects(context)).some((entry) => entry.id === id)).toBe(false);
  await mkdir(`${repoDir}/pipes`, { recursive: true });
  await writeFile(`${repoDir}/pipes/helpdesk.yaml`, pipeText(draft));
  await turnOnPipe(offline, draft);
  expect(await idFor(context, "pipe.helpdesk")).not.toBe(id);
  expect(await sourceSubjects(support)).toContainEqual({
    kind: "source",
    name: "shopify_orders",
    id: undefined,
    visible: false,
  });
});
