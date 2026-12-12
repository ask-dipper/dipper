// Screenshots the agent takes (concept/chat.md#screenshots): its AI model is sent the picture as an
// image, the chat shows the same picture by reference, and only the conversation's owner reads it
// back. A stand-in captures pages in place of Chromium.
import type { Capture } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { answerAfter, calls, testAgent, toolTexts } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

/** The first bytes of a JPEG, which is all the stand-in captures. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const BASE64 = JPEG.toString("base64");

const SHOOT = calls("run_command", {
  command: "view.screenshot",
  input: { app: "weekly-sales", inputs: { channel: "web" } },
});

/** Has the agent take one screenshot as Sam, and returns what it saw, sent, and kept. */
async function shoot(options: { readonly textOnly?: boolean } = {}) {
  const seen: Message[][] = [];
  const captures: Capture[] = [];
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [SHOOT, answerAfter(seen)],
    capture: async (capture) => {
      captures.push(capture);
      return Promise.resolve(JPEG);
    },
    ...options,
  });
  const { id } = await agent.create(SAM);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(SAM, id, (event) => events.push(event));
  await agent.send(SAM, id, { text: "Why is the sparkline missing?" });
  await agent.idle(SAM, id);
  await eventually(() => {
    expect(events.some((event) => event.type === "run_end")).toBe(true);
  });
  await stop();
  const results = (seen.at(-1) ?? []).flatMap((message) =>
    message.role === "toolResult" ? [message] : [],
  );
  return { agent, id, captures, events, results };
}

const ends = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event.type === "tool_end" ? [event] : []));

describe("a screenshot the agent takes", () => {
  it("sends the AI model the picture as an image, not its bytes as text", async () => {
    const { agent, captures, results } = await shoot();
    expect(captures).toHaveLength(1);
    const content = results[0]?.content ?? [];
    expect(content).toContainEqual({ type: "image", data: BASE64, mimeType: "image/jpeg" });
    const text = toolTexts(results).join("");
    expect(text).toContain('<tool-result source="view.screenshot">');
    expect(text).toContain('"app":"weekly-sales"');
    expect(text).not.toContain(BASE64);
    await agent.close();
  });

  it("shows the chat the picture by reference, live and in the history", async () => {
    const { agent, id, events } = await shoot();
    const [end] = ends(events);
    expect(end).toMatchObject({
      tool: "view.screenshot",
      ok: true,
      image: { mimeType: "image/jpeg" },
    });
    const history = (await agent.get(SAM, id))?.history ?? [];
    const result = history.find((item) => item.type === "tool_result");
    expect(result).toMatchObject({ ok: true, image: { ref: end?.image?.ref } });
    expect(JSON.stringify(history)).not.toContain(BASE64);
    await agent.close();
  });

  it("reads the picture back for the conversation's owner alone", async () => {
    const { agent, id, events } = await shoot();
    const ref = ends(events)[0]?.image?.ref ?? "";
    const image = await agent.image(SAM, id, ref);
    expect(image).toMatchObject({ mimeType: "image/jpeg" });
    expect(image === undefined ? "" : Buffer.from(image.bytes).toString("base64")).toBe(BASE64);
    expect(await agent.image(MAYA, id, ref)).toBeUndefined();
    await agent.close();
  });

  it("fails without capturing when the AI model can't read images", async () => {
    const { agent, captures, events, results } = await shoot({ textOnly: true });
    expect(captures).toEqual([]);
    expect(results[0]?.isError).toBe(true);
    expect(toolTexts(results).join("")).toContain("This AI model can't read images");
    expect(ends(events)[0]).toMatchObject({ ok: false });
    expect(ends(events)[0]).not.toHaveProperty("image");
    await agent.close();
  });
});
