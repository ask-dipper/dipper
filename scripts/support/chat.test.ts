import { expect, onTestFinished, test } from "bun:test";
import { scriptedAgent } from "@dipper/agent/testing";
import { localChat } from "./chat.ts";

const email = "support@dipper.dev";
const base = "/api/chat/conversations";

async function fixture(jev = false, lead?: object) {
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
  const posts: unknown[] = [];
  const chat = localChat({
    post: async (name, input, options) => {
      posts.push({ name, input, options });
      if (name === "working.resume") {
        return Promise.resolve({ ok: true, result: lead ?? null });
      }
      return Promise.resolve({ ok: true, result: name === "__feedback" ? [] : null });
    },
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
  return { chat, path, agent, id, control, prompts, posts };
}

test("a temporary Pi chat refuses to import an unavailable investigation", async () => {
  const { chat, path, control, prompts } = await fixture();
  control.approved = true;
  const working = { id: "working:00000000-1234-1234-1234-123456789abc", version: 1 };
  const reply = await chat("POST", `${path}/messages`, {
    text: "Resume",
    requestId: "lead",
    working,
  });
  expect(reply).toMatchObject({
    ok: false,
    error: {
      code: "not_found",
      message: "Reopen the working note in your workspace chat to check access.",
    },
  });
  expect(prompts).toHaveLength(0);
});

test("shows the selected next step at local approval without sending a hosted transcript", async () => {
  const working = { id: "working:00000000-1234-1234-1234-123456789abc", version: 1 };
  const lead = {
    ...working,
    topic: "Refunds",
    next: "Compare processing dates",
    conversation: "private-id",
    evidence: [
      {
        id: "app:weekly-sales",
        title: "Weekly sales",
        kind: "App",
        audience: "Workspace",
        canEdit: false,
      },
    ],
    createdAt: "2026-12-10T12:00:00Z",
    expiresAt: "2026-12-17T12:00:00Z",
  };
  const { chat, path, agent, id, prompts, posts } = await fixture(false, lead);
  const reply = await chat("POST", `${path}/messages`, {
    text: "Resume",
    requestId: "lead",
    working,
  });
  expect(reply.ok).toBe(false);
  expect(prompts[0]).toContain("Compare processing dates");
  expect(prompts[0]).not.toContain("private-id");
  expect(posts).toMatchObject([{ name: "working.resume", input: working }]);
  expect((await agent.get(email, id))?.history).toHaveLength(0);
});

test("local developer chat confirms the opening message, deduplicates replays and keeps answers in memory", async () => {
  const { chat, path, agent, id, control, prompts } = await fixture();
  expect(await chat("GET", "/api/chat")).toMatchObject({
    ok: true,
    result: { available: true, images: true },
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

test("uses the model's image support and keeps an uploaded image in the local chat", async () => {
  const { chat, path, control, agent, id, prompts } = await fixture();
  control.approved = true;
  const images = [{ mimeType: "image/png", base64: "iVBORw0KGgoAAAANSUhEUg==" }];
  expect(
    (await chat("POST", `${path}/messages`, { text: "", requestId: "image", images })).ok,
  ).toBe(true);
  await agent.idle(email, id);
  const detail = await agent.get(email, id);
  const message = detail?.history.find((item) => item.type === "person");
  const ref = message?.images?.[0]?.ref;
  expect(ref).toBeDefined();
  expect(await chat("GET", `${path}/images/${encodeURIComponent(ref ?? "")}`)).toEqual({
    ok: true,
    result: images[0],
  });
  expect(prompts[0]).toContain("image/png");
  expect(prompts[0]).not.toContain("iVBOR");
});

test("only the selected local answer can be rated and the transcript stays on the Mac", async () => {
  const { chat, path, agent, id, control, posts } = await fixture();
  control.approved = true;
  const rating = { rating: "up", comment: "Helpful." };
  expect((await chat("POST", `${path}/feedback/0`, rating)).ok).toBe(false);
  await chat("POST", `${path}/messages`, { text: "Private question", requestId: "one" });
  await agent.idle(email, id);
  expect((await chat("GET", `${path}/answers/unknown/png`)).ok).toBe(false);
  expect((await chat("POST", `${path}/feedback/1`, rating)).ok).toBe(false);
  expect((await chat("POST", `${path}/feedback/0`, rating)).ok).toBe(true);
  expect((await chat("GET", `${path}/feedback`)).ok).toBe(true);
  expect(posts).toEqual([
    { name: "__rate", input: { ...rating, answer: 0 }, options: { conversation: id } },
    { name: "__feedback", input: {}, options: { conversation: id } },
  ]);
});
