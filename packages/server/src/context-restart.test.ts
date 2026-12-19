// Exercise the browser command endpoint with the real private store across a
// server restart. Links from a private note must stay private too.
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, runCommand, startFakeCube } from "@dipper/core";
import { NoteDetail } from "@dipper/core/browser";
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
  const note = await request(
    port,
    "note.save",
    {
      home: "personal",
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
  return note;
}
async function afterRestart(port: number, note: NoteDetail) {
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
}

it("preserves private Context decisions and links across server restarts", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "dipper-context-"));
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
    expect(await runCommand("note.get", { id: work.id }, cli)).toMatchObject({
      result: work,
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
