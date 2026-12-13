import { expect, onTestFinished, test } from "bun:test";
import { scriptedAgent } from "@dipper/agent/testing";
import { localChat } from "./chat.ts";

const email = "support@dipper.dev";
const base = "/api/chat/conversations";

async function fixture(jev = false) {
  const agent = await scriptedAgent({
    repoDir: "fixtures/client",
    apiUrl: "http://127.0.0.1:1",
    replies: ["From this Mac.", "A follow-up.", "Another answer."],
  });
  onTestFinished(async () => agent.close());
  const control = { approved: false, active: true };
  const prompts: string[] = [];
  const check = async () => {
    if (!control.active) {
      throw new Error("signed out");
    }
    return Promise.resolve();
  };
  const chat = localChat({
    agent,
    email,
    check,
    jev,
    approve: async (text) => {
      prompts.push(text);
      return Promise.resolve(control.approved);
    },
  });
  const { id } = await agent.create(email);
  const path = `${base}/${id}`;
  return { chat, path, agent, id, control, prompts };
}

test("local developer chat confirms the opening message, deduplicates replays and keeps answers in memory", async () => {
  const { chat, path, agent, id, control, prompts } = await fixture();
  expect(await chat("GET", "/api/chat")).toMatchObject({
    ok: true,
    result: { available: true, images: false },
  });
  const ask = {
    text: "What changed?",
    requestId: "first",
    page: { title: "Orders", path: "/app?private", inputs: { secret: "hidden" } },
  };
  expect((await chat("POST", `${path}/messages`, ask)).ok).toBe(false);
  expect((await agent.get(email, id))?.history).toHaveLength(0);
  control.approved = true;
  const second = { ...ask, requestId: "second" };
  expect((await chat("POST", `${path}/messages`, second)).ok).toBe(true);
  await agent.idle(email, id);
  await chat("POST", `${path}/messages`, second);
  expect(prompts).toHaveLength(2);
  expect(prompts[0]).toContain("What changed?");
  expect(prompts[0]).toContain("Orders");
  expect(prompts[0]).not.toContain("private");
  expect(prompts[0]).not.toContain("hidden");
  expect(JSON.stringify(await chat("GET", path))).toContain("From this Mac.");
  expect(
    (await agent.get(email, id))?.history.filter((item) => item.type === "person"),
  ).toHaveLength(1);
});

test("only an approved chat accepts a follow-up from the composer without asking again", async () => {
  const { chat, path, agent, id, control, prompts } = await fixture();
  const send = async (text: string, fromComposer = true) =>
    chat("POST", `${path}/messages`, { text, requestId: text }, fromComposer);
  expect((await send("Cancelled")).ok).toBe(false);
  control.approved = true;
  expect((await send("First")).ok).toBe(true);
  await agent.idle(email, id);
  control.approved = false;
  expect((await send("Unattended", false)).ok).toBe(false);
  expect((await send("Follow up")).ok).toBe(true);
  await agent.idle(email, id);
  expect((await send("Follow up", false)).ok).toBe(true);
  expect(prompts).toHaveLength(2);
  const other = await agent.create(email);
  expect(
    (
      await chat(
        "POST",
        `${base}/${other.id}/messages`,
        {
          text: "First in another chat",
          requestId: "First",
        },
        true,
      )
    ).ok,
  ).toBe(false);
  expect(prompts).toHaveLength(3);
  control.active = false;
  expect((await send("After sign-out")).ok).toBe(false);
  expect(
    (await agent.get(email, id))?.history.filter((item) => item.type === "person"),
  ).toHaveLength(2);
});

test("other routes, attachments, unapproved messages, and an ended session cannot start a turn", async () => {
  const { chat, path, control, prompts, agent, id } = await fixture();
  for (const input of [
    { text: "What?" },
    { text: "", requestId: "a" },
    { text: "What?", requestId: "b", images: [{}] },
    { text: "What?", requestId: "c", node: {} },
    { text: "What?", requestId: "d", files: [{}] },
  ]) {
    expect((await chat("POST", `${path}/messages`, input)).ok).toBe(false);
  }
  expect((await chat("POST", `${path}/answers`, {})).ok).toBe(false);
  expect((await chat("POST", "/api/commands/app.edit", {})).ok).toBe(false);
  control.active = false;
  expect((await chat("POST", `${path}/messages`, { text: "Hi", requestId: "e" })).ok).toBe(false);
  expect((await agent.get(email, id))?.history).toHaveLength(0);
  expect(prompts).toEqual([]);
});

test("only explicitly enabled, original opening words go in the Mac Jev preview", async () => {
  const ask = { text: "Expanded", requestId: "review", typed: "What changed?" };
  const off = await fixture();
  await off.chat("POST", `${off.path}/messages`, ask);
  expect(off.prompts[0]).not.toContain(ask.typed);
  const { chat, path, control, agent, id, prompts } = await fixture(true);
  const send = async (input: object) => chat("POST", `${path}/messages`, input);
  await send({ text: "Generated", requestId: "generated" });
  await send({ ...ask, typed: "x".repeat(4001) });
  expect(prompts.join(" ")).not.toContain("typeSafeOpeningText");
  control.approved = true;
  expect((await send(ask)).ok).toBe(true);
  await agent.idle(email, id);
  expect(prompts[2]).toContain('"typeSafeOpeningText": "What changed?"');
  expect((await send({ ...ask, typed: "Replacement" })).ok).toBe(false);
  control.approved = false;
  expect(
    (await chat("POST", `${path}/messages`, { ...ask, requestId: "follow-up" }, true)).ok,
  ).toBe(true);
  await agent.idle(email, id);
  expect(prompts).toHaveLength(3);
});
