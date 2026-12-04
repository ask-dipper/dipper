// An answer's PNG: the server opens the page that shows the answer alone, as the conversation's
// owner, and sends back what the headless browser drew.
import type { Agent } from "@dipper/agent";
import { scriptedAgent } from "@dipper/agent/testing";
import type { Capture } from "@dipper/core";
import { afterEach, expect, it } from "vitest";
import { callJson } from "../../test/server/http-harness.ts";
import {
  closeServers,
  NO_CUBE_URL,
  repoDir,
  startTestServer,
  testConfig,
} from "../../test/server/server-harness.ts";

const config = testConfig();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

const ANSWER = {
  line: "Net revenue, all time.",
  app: {
    id: "answer",
    title: "Net revenue, all time.",
    datasets: { answer: { measures: ["sales.net_revenue"] } },
    layout: {
      fill: { type: "kpi" as const, field: "sales.net_revenue", id: "answer", dataset: "answer" },
    },
  },
  result: {
    columns: [{ name: "sales.net_revenue", title: "Net revenue", type: "number" as const }],
    current: { dates: null, rows: [{ "sales.net_revenue": 41_200 }], truncated: false },
    comparison: null,
    note: null,
  },
  asOf: null,
};

afterEach(closeServers);

/** A server whose agent's conversations each hold one shown answer, made by call `a1`. */
async function start(captures: Capture[]): Promise<{ origin: string; id: string }> {
  const made = await scriptedAgent({ repoDir, apiUrl: NO_CUBE_URL, replies: [] });
  const agent: Agent = {
    ...made,
    get: async (email, id) => {
      const detail = await made.get(email, id);
      return detail === undefined
        ? undefined
        : {
            ...detail,
            history: [{ type: "tool_result", callId: "a1", ok: true, answer: ANSWER }],
          };
    },
  };
  const { origin } = await startTestServer({
    agent,
    capture: async (capture) => {
      captures.push(capture);
      return Promise.resolve(Buffer.from("png"));
    },
  });
  const { id } = await made.create(SAM);
  return { origin, id };
}

async function png(origin: string, path: string, as: string) {
  const port = Number(new URL(origin).port);
  return callJson(port, `/api/chat/conversations/${path}/png`, { as });
}

it("draws an answer's PNG from its own page, as the conversation's owner", async () => {
  const captures: Capture[] = [];
  const { origin, id } = await start(captures);
  await expect(png(origin, `${id}/answers/a1`, SAM)).resolves.toEqual({
    status: 200,
    body: {
      ok: true,
      result: {
        filename: "answer.png",
        type: "image/png",
        base64: Buffer.from("png").toString("base64"),
      },
    },
  });
  expect(captures).toEqual([
    {
      url: `${config.webUrl}/chat/${id}/answers/a1?as=${encodeURIComponent(SAM)}`,
      format: "png",
      component: "answer",
    },
  ]);
});

it("finds no answer for someone else, or for a call that showed none", async () => {
  const captures: Capture[] = [];
  const { origin, id } = await start(captures);
  await expect(png(origin, `${id}/answers/a1`, MAYA)).resolves.toMatchObject({ status: 404 });
  await expect(png(origin, `${id}/answers/a2`, SAM)).resolves.toMatchObject({ status: 404 });
  expect(captures).toEqual([]);
});
