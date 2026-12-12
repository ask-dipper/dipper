// The TypeSafe client against a local server standing in for TypeSafe: what it sends, what it reads
// back, and that every failure comes back as a reason instead of an error.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { typesafeDecider, type YesNo } from "./client.ts";

const SETTINGS = { key: "ts-test-key", model: "jev-1.14.0" };
const QUESTIONS: Record<string, YesNo> = {
  asked: { instructions: "Did the person ask?", yes: "They asked.", no: "They didn't." },
  target: { instructions: "Is it the same thing?", yes: "The same.", no: "Another." },
};
const STATE = { person_message: "Delete it." };

interface Seen {
  url?: string;
  authorization?: string;
  body?: unknown;
}

let server: Server | undefined;

afterEach(async () => {
  await new Promise((resolve) => {
    if (server === undefined) {
      resolve(undefined);
    } else {
      server.close(resolve);
    }
  });
  server = undefined;
});

/** Starts a server that answers every request with this status and body, after a wait. */
async function typesafe(status: number, body: string, waitMs = 0) {
  const seen: Seen = {};
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.url = request.url ?? "";
      seen.authorization = request.headers.authorization ?? "";
      seen.body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      setTimeout(() => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(body);
      }, waitMs);
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { seen, url: `http://127.0.0.1:${String(port)}` };
}

const answers = (noul: Record<string, number>) =>
  JSON.stringify({
    answers: Object.fromEntries(Object.entries(noul).map(([key, value]) => [key, { noul: value }])),
  });

describe("the TypeSafe client", () => {
  it("retains the reported input token count for experiment costs", async () => {
    const { url } = await typesafe(
      200,
      JSON.stringify({
        answers: { asked: { noul: 0.7 }, target: { noul: 0.81 } },
        usage: { input_tokens: 512 },
      }),
    );
    expect(
      await typesafeDecider(SETTINGS, { url })({ state: STATE, questions: QUESTIONS }),
    ).toMatchObject({ ok: true, inputTokens: 512 });
  });
  it("asks every question about the state in one request and reads each probability", async () => {
    const { seen, url } = await typesafe(200, answers({ asked: 0.98, target: 0.12 }));
    const decided = await typesafeDecider(SETTINGS, { url })({
      state: STATE,
      questions: QUESTIONS,
    });
    expect(decided).toEqual({ ok: true, probabilities: { asked: 0.98, target: 0.12 } });
    expect(seen.url).toBe("/v1/systemone");
    expect(seen.authorization).toBe("Bearer ts-test-key");
    expect(seen.body).toEqual({
      model: "jev-1.14.0",
      state: STATE,
      questions: {
        asked: {
          type: "noul",
          instructions: "Did the person ask?",
          criteria: { true: "They asked.", false: "They didn't." },
        },
        target: {
          type: "noul",
          instructions: "Is it the same thing?",
          criteria: { true: "The same.", false: "Another." },
        },
      },
    });
  });

  it.each([
    ["a reply missing one question", 200, answers({ asked: 0.98 }), "malformed"],
    ["a probability above 1", 200, answers({ asked: 0.98, target: 1.4 }), "malformed"],
    ["a reply that isn't JSON", 200, "<html>", "malformed"],
    ["a refused key", 401, "{}", "http"],
    ["an outage", 503, "{}", "http"],
  ])("gives no decision on %s", async (_name, status, body, reason) => {
    const { url } = await typesafe(status, body);
    await expect(
      typesafeDecider(SETTINGS, { url })({ state: STATE, questions: QUESTIONS }),
    ).resolves.toEqual({ ok: false, reason });
  });

  it("gives no decision when TypeSafe is too slow or can't be reached", async () => {
    const { url } = await typesafe(200, answers({ asked: 1, target: 1 }), 300);
    const asked = { state: STATE, questions: QUESTIONS };
    await expect(typesafeDecider(SETTINGS, { url, timeoutMs: 20 })(asked)).resolves.toEqual({
      ok: false,
      reason: "timeout",
    });
    await expect(typesafeDecider(SETTINGS, { url: "http://127.0.0.1:1" })(asked)).resolves.toEqual({
      ok: false,
      reason: "network",
    });
  });
});
