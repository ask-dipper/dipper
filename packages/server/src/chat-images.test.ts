// Images and CSV files in the chat routes (concept/chat.md#images): a message may carry them, past
// the size other requests are held to, and only their owner reads images back.
import { scriptedAgent } from "@dipper/agent/testing";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, NO_CUBE_URL, repoDir, startTestServer } from "../test/server-harness.ts";

/** A one-pixel PNG, 70 bytes. */
const PNG = {
  mimeType: "image/png",
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
};

let port = 0;

async function start(textOnly = false): Promise<void> {
  const agent = await scriptedAgent({
    repoDir,
    apiUrl: NO_CUBE_URL,
    replies: ["A pixel."],
    textOnly,
  });
  ({ port } = await startTestServer({ agent }));
}

afterEach(closeServers);

/** Calls a route as the person; returns the status, the headers, and the body parsed when JSON. */
async function as(email: string, path: string, body?: unknown) {
  const reply = await call(port, `${path}?as=${email}`, body === undefined ? {} : { body });
  const json = reply.headers["content-type"]?.toString().includes("json") === true;
  const parsed: unknown = json ? JSON.parse(reply.body) : reply.body;
  return { status: reply.status, headers: reply.headers, body: parsed };
}

const SAM = "sam@acme.com";

/** A new conversation of Sam's and the path of its messages. */
async function conversation(): Promise<{ id: string; messages: string }> {
  const created = await as(SAM, "/api/chat/conversations", {});
  const id = /"id":"([^"]+)"/.exec(JSON.stringify(created.body))?.[1] ?? "";
  return { id, messages: `/api/chat/conversations/${id}/messages` };
}

describe("images in the chat routes", () => {
  it("say whether the AI model reads images", async () => {
    await start();
    expect((await as(SAM, "/api/chat")).body).toEqual({
      ok: true,
      result: {
        available: true,
        images: true,
        approvals: { default: "manual", modes: ["manual", "all"] },
      },
    });
  });

  it("take a message with images and send each back to its owner alone", async () => {
    await start();
    const { id, messages } = await conversation();
    const sent = await as(SAM, messages, { text: "", images: [PNG] });
    expect(sent).toMatchObject({ status: 200, body: { ok: true } });
    const detail = await as(SAM, `/api/chat/conversations/${id}`);
    expect(detail.headers["cache-control"]).toBe("no-store");
    const ref = /"ref":"([^"]+)"/.exec(JSON.stringify(detail.body))?.[1] ?? "";
    expect(ref).not.toBe("");
    expect(JSON.stringify(detail.body)).not.toContain(PNG.base64);
    const path = `/api/chat/conversations/${id}/images/${encodeURIComponent(ref)}`;
    const image = await as(SAM, path);
    expect(image.status).toBe(200);
    expect(image.headers).toMatchObject({
      "content-type": "image/png",
      "content-length": "70",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    expect((await as("maya@acme.com", path)).status).toBe(404);
    expect((await as(SAM, `/api/chat/conversations/${id}/images/none.0`)).status).toBe(404);
  });

  it("refuse a message with neither text nor image, or with a fifth image", async () => {
    await start();
    const { messages } = await conversation();
    const invalid = { status: 400, body: { ok: false, error: { code: "invalid_input" } } };
    expect(await as(SAM, messages, { text: "" })).toMatchObject(invalid);
    const five = { text: "Look", images: [PNG, PNG, PNG, PNG, PNG] };
    expect(await as(SAM, messages, five)).toMatchObject(invalid);
  });

  it("say why the agent refused an image", async () => {
    await start();
    const { messages } = await conversation();
    const wrong = await as(SAM, messages, { text: "Look", images: [{ ...PNG, base64: "AAAA" }] });
    const message: unknown = expect.stringMatching(/claims to be/);
    expect(wrong).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: "invalid_input", message } },
    });
  });

  it("refuse an image for an AI model that reads none", async () => {
    await start(true);
    expect((await as(SAM, "/api/chat")).body).toMatchObject({ result: { images: false } });
    const { messages } = await conversation();
    expect(await as(SAM, messages, { text: "Look", images: [PNG] })).toMatchObject({
      status: 400,
      body: { ok: false, error: { message: "This AI model can't read images." } },
    });
  });

  it("let a message alone be larger than 1 MB", async () => {
    await start();
    const { messages } = await conversation();
    // Two images of the largest size allowed, 4 MB of base64 together, each under a PNG's first
    // bytes, which is all the agent checks of them.
    const large = { mimeType: "image/png", base64: `iVBORw0KGgo${"A".repeat(1_999_985)}` };
    const logged = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const reply = await as(SAM, messages, { text: "Look", images: [large, large] });
    const elsewhere = await as(SAM, "/api/chat/conversations", { title: "x".repeat(1_100_000) });
    logged.mockRestore();
    expect(reply.status).toBe(200);
    expect(elsewhere.status).toBe(413);
  });
});

describe("CSV files in the chat routes", () => {
  const csv = (text: string) => ({
    name: "stores.csv",
    base64: Buffer.from(text).toString("base64"),
  });

  it("refuse a third file, and say why the agent refused one", async () => {
    await start();
    const { messages } = await conversation();
    const file = csv("store,region\ns1,north\n");
    expect(await as(SAM, messages, { text: "", files: [file, file, file] })).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: "invalid_input" } },
    });
    const message: unknown = expect.stringMatching(/a header row, then/);
    expect(await as(SAM, messages, { text: "", files: [csv("store,region\n")] })).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: "invalid_input", message } },
    });
  });

  it("let a message hold a file larger than other requests, even for an AI model without images", async () => {
    await start(true);
    const { messages } = await conversation();
    const large = csv(`a\n${"x".repeat(1_500_000)}\n`);
    // The scripted agent has nowhere to keep files, so it refuses this one only after the route
    // took it.
    expect(await as(SAM, messages, { text: "Keep this", files: [large] })).toMatchObject({
      status: 400,
      body: { ok: false, error: { message: "This Dipper has nowhere to keep attached files." } },
    });
  });
});
