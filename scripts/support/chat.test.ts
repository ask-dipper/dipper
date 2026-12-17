import { expect, onTestFinished, spyOn, test } from "bun:test";
import { scriptedAgent } from "@dipper/agent/testing";
import { localChat } from "./chat.ts";

const email = "support@dipper.dev";
const base = "/api/chat/conversations";

async function fixture(lead?: object) {
  const agent = await scriptedAgent({
    repoDir: "fixtures/client",
    apiUrl: "http://127.0.0.1:1",
    replies: ["From this Mac.", "A follow-up.", "Another answer."],
  });
  onTestFinished(async () => agent.close());
  const control = { active: true };
  const sent = spyOn(agent, "send");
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
  });
  const { id } = await agent.create(email);
  const path = `${base}/${id}`;
  return { chat, path, agent, id, control, sent, posts };
}

test("a temporary Pi chat refuses to import an unavailable investigation", async () => {
  const { chat, path, sent } = await fixture();
  const working = { id: "working:00000000-1234-1234-1234-123456789abc", version: 1 };
  const reply = await chat(
    "POST",
    `${path}/messages`,
    {
      text: "Resume",
      requestId: "lead",
      working,
    },
    "opening",
  );
  expect(reply).toMatchObject({
    ok: false,
    error: {
      code: "not_found",
      message: "Reopen the working note in your workspace chat to check access.",
    },
  });
  expect(sent).not.toHaveBeenCalled();
});

test("submits only the selected working reference, not a hosted transcript", async () => {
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
  const { chat, path, sent, posts } = await fixture(lead);
  sent.mockResolvedValueOnce(undefined);
  const reply = await chat(
    "POST",
    `${path}/messages`,
    {
      text: "Resume",
      requestId: "lead",
      working,
    },
    "opening",
  );
  expect(reply.ok).toBe(true);
  expect(posts).toMatchObject([{ name: "working.resume", input: working }]);
  expect(sent.mock.calls[0]?.[2]).toEqual({ text: "Resume", requestId: "lead", page: {}, working });
});

test("local developer chat deduplicates replays and keeps answers in memory", async () => {
  const { chat, path, agent, id, sent } = await fixture();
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
  const second = { ...ask, requestId: "second" };
  expect((await chat("POST", `${path}/messages`, second, "opening")).ok).toBe(true);
  await agent.idle(email, id);
  await chat("POST", `${path}/messages`, second);
  expect(sent.mock.calls[0]?.[2].page).toEqual({ title: "Orders" });
  expect(JSON.stringify(await chat("GET", path))).toContain("From this Mac.");
  expect(
    (await agent.get(email, id))?.history.filter((item) => item.type === "person"),
  ).toHaveLength(1);
});

test("opening messages and follow-ups require a user action, not a Mac prompt", async () => {
  const { chat, path, agent, id, control } = await fixture();
  const send = async (text: string, fromComposer = true) =>
    chat("POST", `${path}/messages`, { text, requestId: text }, fromComposer);
  expect((await send("Unattended opening", false)).ok).toBe(false);
  expect((await send("First")).ok).toBe(true);
  await agent.idle(email, id);
  expect((await send("Unattended", false)).ok).toBe(false);
  expect((await send("Follow up")).ok).toBe(true);
  await agent.idle(email, id);
  expect((await send("Follow up", false)).ok).toBe(true);
  expect(
    (await chat("POST", `${path}/messages`, { text: "Wrong chat", requestId: "new" }, "opening"))
      .ok,
  ).toBe(false);
  control.active = false;
  expect((await send("After sign-out")).ok).toBe(false);
  expect(
    (await agent.get(email, id))?.history.filter((item) => item.type === "person"),
  ).toHaveLength(2);
});

test("other routes, attachments, unapproved messages, and an ended session cannot start a turn", async () => {
  const { chat, path, control, agent, id } = await fixture();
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
});

test("uses the model's image support and keeps an uploaded image in the local chat", async () => {
  const { chat, path, agent, id } = await fixture();
  const images = [{ mimeType: "image/png", base64: "iVBORw0KGgoAAAANSUhEUg==" }];
  expect(
    (await chat("POST", `${path}/messages`, { text: "", requestId: "image", images }, true)).ok,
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
});

test("only the selected local answer can be rated and the transcript stays on the Mac", async () => {
  const { chat, path, agent, id, posts } = await fixture();
  const rating = { rating: "up", comment: "Helpful." };
  expect((await chat("POST", `${path}/feedback/0`, rating)).ok).toBe(false);
  await chat("POST", `${path}/messages`, { text: "Private question", requestId: "one" }, true);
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
