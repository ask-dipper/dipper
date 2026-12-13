// Images in a message (concept/chat.md#images): the AI model is sent them after the text, the
// history names them without their bytes, and only the conversation's owner reads them back.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import type { Agent } from "../agent.ts";
import type { Attachment } from "../browser.ts";
import { answerAfter, testAgent } from "../test/fixtures.ts";
import { ImageRefused, ImagesNotSupported, imageOf } from "./images.ts";

const shared = sharedRepoAndCube(async (repoDir) => {
  await mkdir(join(repoDir, "skills", "look"), { recursive: true });
  await writeFile(
    join(repoDir, "skills", "look", "SKILL.md"),
    "---\nname: look\ndescription: Looks at a picture.\n---\nDescribe the picture.\n",
  );
});

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

/** A one-pixel PNG. */
const PNG: Attachment = {
  mimeType: "image/png",
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
};

interface Sent {
  readonly text: string;
  readonly images?: readonly Attachment[];
}

/** Sends one message as Sam and returns the person's messages the AI model saw, and the agent. */
async function send(message: Sent, options: { readonly textOnly?: boolean } = {}) {
  const seen: Message[][] = [];
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [answerAfter(seen)],
    ...options,
  });
  const { id } = await agent.create(SAM);
  const sent = agent.send(SAM, id, message).then(async () => agent.idle(SAM, id));
  const person = () =>
    (seen.at(-1) ?? []).flatMap((each) => (each.role === "user" ? [each.content] : []));
  return { agent, id, sent, person };
}

const PNG_REF = { mimeType: "image/png" };

/** The conversation's first message as the history holds it, with its images' references. */
async function firstMessage(agent: Agent, id: string) {
  const [first] = (await agent.get(SAM, id))?.history ?? [];
  if (first?.type !== "person") {
    throw new Error("The history doesn't start with the person's message.");
  }
  return { ...first, images: first.images ?? [] };
}

describe("a message with images", () => {
  it("sends the AI model the text, then each image", async () => {
    const { agent, sent, person } = await send({ text: "What is this?", images: [PNG] });
    await sent;
    expect(person()).toEqual([
      [
        { type: "text", text: "What is this?" },
        { type: "image", data: PNG.base64, mimeType: "image/png" },
      ],
    ]);
    await agent.close();
  });

  it("sends an image with no text, under the title Image", async () => {
    const { agent, id, sent, person } = await send({ text: "", images: [PNG] });
    await sent;
    expect(person()).toEqual([[{ type: "image", data: PNG.base64, mimeType: "image/png" }]]);
    expect((await agent.get(SAM, id))?.title).toBe("Image");
    await agent.close();
  });

  it("keeps a skill's steps with the text", async () => {
    const { agent, id, sent, person } = await send({ text: "/look", images: [PNG] });
    await sent;
    const [content] = person();
    expect(JSON.stringify(content)).toContain("Describe the picture.");
    expect(content).toMatchObject([{ type: "text" }, { type: "image", data: PNG.base64 }]);
    expect((await agent.get(SAM, id))?.history[0]).toMatchObject({ type: "person", text: "/look" });
    await agent.close();
  });

  it("names the images in the history, without their bytes", async () => {
    const { agent, id, sent } = await send({ text: "Two of them", images: [PNG, PNG] });
    await sent;
    const first = await firstMessage(agent, id);
    expect(first).toMatchObject({ text: "Two of them", images: [PNG_REF, PNG_REF] });
    expect(first.images.map(({ ref }) => ref.split(".").at(-1))).toEqual(["0", "1"]);
    expect(JSON.stringify(first)).not.toContain(PNG.base64);
    await agent.close();
  });

  it("reads an image back for its owner alone", async () => {
    const { agent, id, sent } = await send({ text: "Mine", images: [PNG] });
    await sent;
    const { images } = await firstMessage(agent, id);
    const ref = images[0]?.ref ?? "";
    const image = await agent.image(SAM, id, ref);
    expect(image).toMatchObject({ mimeType: "image/png" });
    expect(image === undefined ? "" : Buffer.from(image.bytes).toString("base64")).toBe(PNG.base64);
    expect(await agent.image(MAYA, id, ref)).toBeUndefined();
    expect(await agent.image(SAM, id, "nothing.0")).toBeUndefined();
    expect(await agent.image(SAM, id, ref.replace(/\.0$/, ".7"))).toBeUndefined();
    await agent.close();
  });
});

describe("images the agent refuses", () => {
  it("says whether its AI model reads images", async () => {
    const sees = await send({ text: "Hi" });
    await sees.sent;
    expect(sees.agent.seesImages()).toBe(true);
    await sees.agent.close();
    const blind = await send({ text: "Hi" }, { textOnly: true });
    await blind.sent;
    expect(blind.agent.seesImages()).toBe(false);
    await blind.agent.close();
  });

  it("refuses an image for an AI model that can't read one, and keeps nothing", async () => {
    const { agent, id, sent } = await send({ text: "Look", images: [PNG] }, { textOnly: true });
    expect(await rejectionOf(sent)).toBeInstanceOf(ImagesNotSupported);
    expect((await agent.get(SAM, id))?.history).toEqual([]);
    await agent.close();
  });

  it.each([
    ["bytes that aren't the type they claim", [{ ...PNG, mimeType: "image/jpeg" as const }]],
    ["text that isn't base64", [{ ...PNG, base64: "not base64!" }]],
    ["more than four images", [PNG, PNG, PNG, PNG, PNG]],
  ])("refuses %s", async (_what, images) => {
    const { agent, id, sent } = await send({ text: "Look", images });
    expect(await rejectionOf(sent)).toBeInstanceOf(ImageRefused);
    expect((await agent.get(SAM, id))?.history).toEqual([]);
    await agent.close();
  });
});

describe("reading an image back", () => {
  it("reads only the entry its reference names, however long the conversation", async () => {
    const entries = vi.fn(async () => Promise.resolve({ items: [] }));
    expect(await imageOf({ entries }, "4812.0")).toBeUndefined();
    expect(entries).toHaveBeenCalledExactlyOnceWith(
      { minEntryId: 4812, maxEntryId: 4812 },
      1,
      undefined,
      expect.anything(),
    );
    expect(await imageOf({ entries }, "entry.0")).toBeUndefined();
    expect(await imageOf({ entries }, "0.0")).toBeUndefined();
    expect(await imageOf({ entries }, "9007199254740992.0")).toBeUndefined();
    expect(entries).toHaveBeenCalledOnce();
  });
});
