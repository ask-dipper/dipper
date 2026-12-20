import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "bun:test";
import { NODE } from "../../../../scripts/test/node.ts";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { watchModelStreams } from "./model-streams.ts";

const url = "https://api.openai.com/v1/responses";

it("reports only fixed codes for failed requests, without their headers, content or error messages", async () => {
  const reports: Record<string, string | number>[] = [];
  const error = Object.assign(new Error("private response"), { code: "private value" });
  const streams = watchModelStreams(
    (fields) => reports.push(fields),
    async () => Promise.reject(error),
  );
  try {
    const failed = streams.fetch(url, {
      method: "POST",
      body: "private prompt",
      headers: { authorization: "private" },
    });
    expect(await rejectionOf(failed)).toBe(error);
  } finally {
    streams.close();
  }
  expect(
    reports.map(({ elapsed_ms, ...fields }) => {
      expect(elapsed_ms).toBeNumber();
      return fields;
    }),
  ).toEqual([{ code: "unknown" }]);
});

it("ignores unrelated traffic and intentional cancellation", async () => {
  const reports: unknown[] = [];
  const stopped = new DOMException("Stopped", "AbortError");
  const unrelated = new Error("Unrelated failure");
  const streams = watchModelStreams(
    (fields) => reports.push(fields),
    async (input) => Promise.reject(input === url ? stopped : unrelated),
  );
  try {
    expect(await rejectionOf(streams.fetch(url, { method: "POST" }))).toBe(stopped);
    expect(await rejectionOf(streams.fetch("https://unrelated.example", { method: "POST" }))).toBe(
      unrelated,
    );
  } finally {
    streams.close();
  }
  expect(reports).toEqual([]);
});

it("Node reports socket loss and gzip failures once, without consuming or changing the response", () => {
  // Bun uses a different HTTP client. Exercise the same fetch and decoder as the web server.
  const check = fileURLToPath(new URL("../../test/model-streams.ts", import.meta.url));
  expect(execFileSync(NODE, [check], { encoding: "utf8", timeout: 5000 })).toBe("");
});
