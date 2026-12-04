// Thumbs up and down on the agent's answers: kept by person, conversation, and answer, with the
// comment, and never with the conversation's words (concept/chat.md#feedback).
import type { Agent } from "@dipper/agent";
import { scriptedAgent } from "@dipper/agent/testing";
import { memoryFeedback, memoryStores } from "@dipper/core";
import { afterEach, expect, it } from "vitest";
import { callJson } from "../../test/server/http-harness.ts";
import {
  closeServers,
  NO_CUBE_URL,
  repoDir,
  startTestServer,
} from "../../test/server/server-harness.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

afterEach(closeServers);

const fail = (error: unknown): void => {
  throw error;
};

/** A server whose conversations each hold two answers of the agent's. */
async function start() {
  const made = await scriptedAgent({ repoDir, apiUrl: NO_CUBE_URL, replies: [] });
  const agent: Agent = {
    ...made,
    get: async (email, id) => {
      const detail = await made.get(email, id);
      return detail === undefined
        ? undefined
        : {
            ...detail,
            history: [
              { type: "person", text: "What was net revenue?" },
              { type: "agent", text: "It was $41,200." },
              { type: "person", text: "And orders?" },
              { type: "agent", text: "There were 312." },
            ],
          };
    },
  };
  const feedback = memoryFeedback();
  const { origin } = await startTestServer({
    agent,
    stores: { ...memoryStores(fail), feedback },
  });
  const { id } = await made.create(SAM);
  return { origin, id, feedback };
}

interface Call {
  readonly method: "GET" | "POST";
  readonly url: string;
  readonly body?: unknown;
}

async function call({ method, url, body }: Call) {
  const { port, pathname, search, origin } = new URL(url);
  return callJson(Number(port), pathname + search, { method, body, headers: { origin } });
}

const path = (origin: string, id: string, rest: string, as: string): string =>
  `${origin}/api/chat/conversations/${id}/feedback${rest}?as=${as}`;

it("keeps a rating with its comment, and reads the person's ratings back", async () => {
  const { origin, id, feedback } = await start();
  const sent = await call({
    method: "POST",
    url: path(origin, id, "/1", SAM),
    body: { rating: "down", comment: "  Orders, not units.  " },
  });
  expect(sent).toEqual({ status: 200, body: { ok: true, result: null } });
  await call({ method: "POST", url: path(origin, id, "/0", SAM), body: { rating: "up" } });
  await expect(call({ method: "GET", url: path(origin, id, "", SAM) })).resolves.toEqual({
    status: 200,
    body: {
      ok: true,
      result: [
        { answer: 0, rating: "up" },
        { answer: 1, rating: "down" },
      ],
    },
  });
  // What is kept points at the conversation, and holds none of its words.
  const at: unknown = expect.any(String);
  expect(feedback.all()).toEqual([
    { at, person: SAM, conversation: id, answer: 1, rating: "down", comment: "Orders, not units." },
    { at, person: SAM, conversation: id, answer: 0, rating: "up", comment: null },
  ]);
});

it("refuses a rating of someone else's conversation, or of an answer it doesn't hold", async () => {
  const { origin, id, feedback } = await start();
  const up = { rating: "up" };
  await expect(
    call({ method: "POST", url: path(origin, id, "/0", MAYA), body: up }),
  ).resolves.toMatchObject({ status: 404 });
  await expect(call({ method: "GET", url: path(origin, id, "", MAYA) })).resolves.toMatchObject({
    status: 404,
  });
  for (const answer of ["2", "x"]) {
    await expect(
      call({ method: "POST", url: path(origin, id, `/${answer}`, SAM), body: up }),
    ).resolves.toMatchObject({ status: 400 });
  }
  await expect(
    call({ method: "POST", url: path(origin, id, "/0", SAM), body: { rating: "meh" } }),
  ).resolves.toMatchObject({ status: 400 });
  await expect(feedback.rated(SAM, id)).resolves.toEqual([]);
  await expect(feedback.rated(MAYA, id)).resolves.toEqual([]);
});
