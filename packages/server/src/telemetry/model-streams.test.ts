import { channel } from "node:diagnostics_channel";
import { expect, it } from "bun:test";
import { watchModelStreams } from "./model-streams.ts";

const sent = channel("undici:client:sendHeaders");
const received = channel("undici:request:headers");
const failed = channel("undici:request:error");
const request = {
  method: "POST",
  origin: "https://api.openai.com",
  path: "/v1/responses",
  body: "private prompt",
};

it("matches an interrupted response to its socket without recording addresses, headers or content", () => {
  const reports: Record<string, string | number>[] = [];
  const stop = watchModelStreams((report) => reports.push(report));
  const other = { ...request };
  try {
    sent.publish({ request, socket: { remoteFamily: "IPv6", remoteAddress: "::1" } });
    received.publish({ request, response: { statusCode: 200, headers: ["private"] } });
    sent.publish({ request: other, socket: { remoteFamily: "IPv4" } });
    const error = Object.assign(new Error("private response"), { code: "UND_ERR_SOCKET" });
    failed.publish({ request, error });
    failed.publish({ request: other, error: { code: "private value" } });
  } finally {
    stop();
  }
  expect(
    reports.map(({ elapsed_ms, ...fields }) => {
      expect(elapsed_ms).toBeNumber();
      return fields;
    }),
  ).toEqual([
    { family: "IPv6", status: 200, code: "UND_ERR_SOCKET" },
    { family: "IPv4", code: "unknown" },
  ]);
});

it("ignores unrelated traffic, deliberate stops and requests after shutdown", () => {
  const reports: unknown[] = [];
  const stop = watchModelStreams((report) => reports.push(report));
  const socket = { remoteFamily: "IPv4" };
  const error = { code: "ECONNRESET" };
  const unrelated = { ...request, origin: "https://unrelated.example" };
  try {
    sent.publish({ request: unrelated, socket });
    failed.publish({ request: unrelated, error });
    sent.publish({ request, socket });
    failed.publish({ request, error: { code: "UND_ERR_ABORTED" } });
  } finally {
    stop();
  }
  sent.publish({ request, socket });
  failed.publish({ request, error });
  expect(reports).toEqual([]);
});
