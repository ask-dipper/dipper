// Exercise the browser command endpoint with the real private store across a
// server restart. Developer requests are shared, while the checklist and notes aren't.
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, runCommand, startFakeCube } from "@dipper/core";
import { Checklist, NoteDetail, RequestPreview, RequestView } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import Type, { type TSchema, type Static } from "typebox";
import { Value } from "typebox/value";
import { callJson } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";

const owner = "maya@acme.com";
const reviewer = "dev@acme.com";
const denied = { ok: false, error: { code: "not_found" } };

async function invoke(port: number, as: string, name: string, body: object) {
  const reply = await callJson(port, `/api/commands/${name}`, { as, body });
  expect(reply.status).toBe(200);
  return reply.body;
}
async function request<S extends TSchema>(
  port: number,
  name: string,
  body: object,
  schema: S,
): Promise<Static<S>> {
  const reply = await invoke(port, owner, name, body);
  const envelope = Type.Object({ ok: Type.Literal(true), result: Type.Unknown() });
  if (!Value.Check(envelope, reply) || !Value.Check(schema, reply.result)) {
    throw new Error(`Unexpected result from ${name}.`);
  }
  return reply.result;
}
async function start(port: number) {
  const { id, version } = await request(
    port,
    "collection.start",
    { id: "collection:stock" },
    Checklist,
  );
  const reused = await request(
    port,
    "collection.change",
    { id, version, step: "template:cover", action: "Reuse", app: "products" },
    Checklist,
  );
  const chosen = await request(
    port,
    "collection.change",
    { id, version: reused.version, step: "example:buy", action: "Skip" },
    Checklist,
  );
  const dependency = "Inventory";
  const { audience } = await request(port, "request.preview", { dependency }, RequestPreview);
  const sent = await request(port, "request.send", { dependency, audience }, RequestView);
  const list = await request(
    port,
    "collection.verify",
    { id, version: chosen.version, step: "template:cover", evidence: "Compared product counts." },
    Checklist,
  );
  const note = await request(
    port,
    "note.save",
    {
      home: id,
      type: "Decision",
      title: "Private lead time",
      body: "Order with ten days left.",
      days: 30,
      onChange: false,
      inclusion: "Reference",
    },
    NoteDetail,
  );
  expect(
    await invoke(port, owner, "note.link", { from: note.id, to: "app:products" }),
  ).toMatchObject({ ok: true });
  return { list, note, sent };
}
async function afterRestart(port: number, { list, note, sent }: Awaited<ReturnType<typeof start>>) {
  const id = list.id;
  const saved = await request(port, "collection.get", { id }, Checklist);
  expect(saved).toEqual(list);
  expect(saved).toMatchObject({ verified: 1, total: 2, complete: false });
  for (const part of [
    "Product performance",
    "Skipped",
    "Waiting on developer",
    "Compared product counts.",
  ]) {
    expect(saved.markdown).toContain(part);
  }
  expect(await invoke(port, reviewer, "request.get", { id: sent.id })).toMatchObject({
    result: { canReview: true },
  });
  expect(await invoke(port, reviewer, "collection.get", { id })).toMatchObject(denied);
  expect(await invoke(port, reviewer, "note.get", { id: note.id })).toMatchObject(denied);
  const others = await invoke(port, reviewer, "note.references", { id: "app:products" });
  expect(others).toMatchObject({ ok: true });
  expect(JSON.stringify(others)).not.toContain(note.id);
  expect(await invoke(port, owner, "note.references", { id: note.id })).toMatchObject({
    result: { links: [{ id: "app:products" }] },
  });
  const checked = await request(
    port,
    "note.verify",
    { id: note.id, version: note.version, evidence: "Supplier confirmation." },
    NoteDetail,
  );
  expect(checked.status).toBe("Verified");
  expect(await request(port, "collection.get", { id }, Checklist)).toEqual(list);
}

it("restores Discover and Context across server restarts without sharing decisions or counting note verification as progress", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "dipper-discover-"));
  const cube = await startFakeCube();
  try {
    const config = testConfig({
      dataDir: temp.path,
      cube: cube.cube,
    });
    const first = await startTestServer({}, config);
    const work = await start(first.port);
    await closeServers();
    const cli = await contextFor(config, owner, { name: "cli" });
    expect(await runCommand("collection.get", { id: work.list.id }, cli)).toMatchObject({
      result: work.list,
    });
    const second = await startTestServer({}, config);
    await afterRestart(second.port, work);
  } finally {
    await closeServers();
    cube.close();
  }
});

it("expires old private investigations at startup even when nobody opens Personal", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "dipper-working-"));
  const cube = await startFakeCube();
  try {
    const config = testConfig({ dataDir: temp.path, cube: cube.cube });
    const conversation = "investigation";
    const createdAt = "2020-01-01T12:00:00.000Z";
    const chat = {
      ...(await contextFor(config, owner, { name: "chat" })),
      origin: { conversation },
      conversations: async () => Promise.resolve([{ id: conversation, createdAt }]),
    };
    const then = { ...chat, now: () => new Date(createdAt) };
    const lead = { next: "Compare processing dates", evidence: ["app:products"] };
    expect(await runCommand("working.save", { ...lead, topic: "Orders" }, chat)).toMatchObject({
      ok: true,
    });
    expect(await runCommand("working.save", { ...lead, topic: "Refunds" }, then)).toMatchObject({
      ok: true,
    });
    // Keep the reader's clock fixed so only the startup sweep can erase the old row.
    const refunds = async () => runCommand("working.resume", { topic: "Refunds" }, then);
    expect(await refunds()).toMatchObject({ ok: true });
    await startTestServer({}, config);
    expect(await refunds()).toMatchObject(denied);
    expect(await runCommand("working.resume", { topic: "Orders" }, chat)).toMatchObject({
      ok: true,
    });
  } finally {
    await closeServers();
    cube.close();
  }
});
