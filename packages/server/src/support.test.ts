// The Mac supplies no command identity. The signed-in session and live access
// file decide both what may be described and what can actually run.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandsFor, commandsOn, contextFor } from "@dipper/core";
import { expect, onTestFinished, test } from "bun:test";
import { callJson } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";

const support = "support@dipper.dev";

async function fixture(config = testConfig()) {
  const active = { email: support };
  const signIn = fakeSignIn({
    emailOf: async () => Promise.resolve(active.email || undefined),
  });
  const { port } = await startTestServer({ signIn }, config);
  onTestFinished(closeServers);
  const post = async (name: string, input: object, extra: object = {}) =>
    (
      await callJson(port, `/api/support/${name}`, {
        body: { expected: support, input, conversation: "local", ...extra },
      })
    ).body;
  return { active, post, port };
}

test("a real developer session can use Ask even without a hosted model", async () => {
  const { post } = await fixture();
  expect(await post("__profile", {})).toMatchObject({
    email: support,
    role: "developer",
    support: true,
  });
  expect(await post("view.set", { mode: "light" })).toMatchObject({
    ok: true,
    result: { mode: "light" },
  });
  expect(await post("view.open", { page: "app", app: "weekly-sales" })).toMatchObject({ ok: true });
  expect(await post("command.describe", { name: "answer.chart" })).toMatchObject({ ok: true });
  for (const name of ["token.create", "source.key.set", "source.raw.look"]) {
    expect(await post(name, {})).toMatchObject({ ok: false });
    expect(await post("command.describe", { name })).toMatchObject({ ok: false });
  }
});

test("a switch of account, picker, or missing session cannot borrow a developer's authority", async () => {
  const { active, post, port } = await fixture();
  expect(await post("__profile", {}, { expected: "sam@acme.com" })).toMatchObject({ ok: false });
  for (const email of ["sam@acme.com", "dev@acme.com", "maya@acme.com", ""]) {
    active.email = email;
    expect(await post("view.set", { mode: "light" })).toMatchObject({ ok: false });
    expect(await post("__prompt", {}, { expected: email })).toMatchObject({ ok: false });
  }
  const reply = await callJson(port, "/api/support/__profile", {
    as: support,
    body: { expected: support, input: {} },
  });
  expect(reply.body).toMatchObject({ ok: false });
});

test("an approved change is scoped to the original input, session and conversation and cannot be replayed", async () => {
  const { post } = await fixture();
  const pin = { app: "weekly-sales" };
  const ticket = async () => {
    const value = await post("pin.add", pin);
    if (
      typeof value !== "object" ||
      value === null ||
      !("review" in value) ||
      typeof value.review !== "string"
    ) {
      throw new Error("Missing review ticket.");
    }
    return value.review;
  };
  expect(await post("pin.add", pin, { confirmed: true })).toMatchObject({ ok: false });
  expect(await post("pin.add", pin, { conversation: "two", ticket: await ticket() })).toMatchObject(
    { ok: false },
  );
  expect(await post("pin.add", { app: "margins" }, { ticket: await ticket() })).toMatchObject({
    ok: false,
  });
  expect(await post("pin.list", {})).toMatchObject({ ok: true, result: [] });
  const once = { ticket: await ticket() };
  expect(await post("pin.add", pin, once)).toMatchObject({ ok: true });
  expect(await post("pin.add", pin, once)).toMatchObject({ ok: false });
  expect(await post("pin.list", {})).toMatchObject({ ok: true, result: [{ id: "weekly-sales" }] });
});

test("the server offers the signed-in person exactly the same descriptions as hosted Ask", async () => {
  const config = testConfig();
  const { post } = await fixture(config);
  const as = await contextFor(config, support, { name: "chat" });
  const visible = new Set(commandsFor(as));
  for (const command of commandsOn({ name: "chat" })) {
    const reply = await post("command.describe", { name: command.name });
    expect(reply, command.name).toMatchObject({ ok: visible.has(command) });
  }
});

test("CSV attachments are scoped to a local chat and return a sample to Pi", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-support-chat-"));
  onTestFinished(async () => rm(dataDir, { force: true, recursive: true }));
  const { post } = await fixture(testConfig({ dataDir }));
  const base64 = Buffer.from(
    "id,store\n1,north\n2,guest@example.org\n3,south\n4,north\n5,south\n6,hidden\n",
  ).toString("base64");
  const input = { files: [{ name: "stores.csv", base64 }] };
  const notes = await post("__files", input);
  expect(JSON.stringify(notes)).toContain("1,north");
  expect(JSON.stringify(notes)).toContain("[email]");
  expect(JSON.stringify(notes)).not.toContain("guest@example.org");
  expect(JSON.stringify(notes)).not.toContain("6,hidden");
  const id = /id: ([0-9a-f-]{36})/.exec(JSON.stringify(notes))?.[1];
  if (id === undefined) {
    throw new Error("Missing server file reference");
  }
  const as = await contextFor(testConfig({ dataDir }), support, { name: "chat" });
  expect(
    await as.attachedFiles?.read(id, { person: support, conversation: "local" }),
  ).toBeUndefined();
  expect(await post("__files", { files: [{ name: "bad.csv", base64: "!" }] })).toMatchObject({
    ok: false,
  });
});

test("ratings keep the answer number and comment, scoped to a single local conversation", async () => {
  const { post } = await fixture();
  const input = { rating: "up", answer: 0, comment: "Helpful." };
  expect(await post("__rate", input)).toMatchObject({ ok: true });
  expect(await post("__feedback", {})).toMatchObject({
    ok: true,
    result: [{ rating: "up", answer: 0 }],
  });
  expect(await post("__feedback", {}, { conversation: "other" })).toMatchObject({
    ok: true,
    result: [],
  });
  expect(await post("__rate", { ...input, rating: "other" })).toMatchObject({ ok: false });
});
