// Run from model-streams.test.ts under Node, with the provider's requests redirected to loopback.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { watchModelStreams } from "../src/telemetry/model-streams.ts";

const server = createServer((request, response) => {
  if (request.url === "/cut") {
    response.write("data: partial\n\n");
    return;
  }
  if (request.url === "/bad") {
    // The HTTP request has already completed by the time the decoder fails.
    response.writeHead(200, { "content-encoding": "gzip" });
    response.end("not compressed");
    return;
  }
  response.end("data: finished\n\n");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address !== null && typeof address !== "string");
const reports: Record<string, string | number>[] = [];
const local = `http://127.0.0.1:${String(address.port)}`;
const loopback = globalThis.fetch;
const streams = watchModelStreams(
  (fields) => reports.push(fields),
  async (_input, init) => {
    assert(typeof init?.body === "string");
    return loopback(`${local}/${init.body}`, init);
  },
);
const send = async (body: string, signal = new AbortController().signal) =>
  streams.fetch("https://api.openai.com/v1/responses", { method: "POST", body, signal });
try {
  assert.equal(await (await send("ok")).text(), "data: finished\n\n");
  const cut = await send("cut");
  server.closeAllConnections();
  await assert.rejects(cut.text(), /terminated/);
  const stopped = new AbortController();
  const pending = await send("cut", stopped.signal);
  stopped.abort();
  await assert.rejects(pending.text(), { name: "AbortError" });
  const decoder = new AbortController();
  const bad = await send("bad", decoder.signal);
  // The SDK aborts in its iterator's finally block even when a body error came first.
  await assert.rejects(
    bad.text().finally(() => {
      decoder.abort();
    }),
    /terminated/,
  );
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  assert.deepEqual(
    reports.map(({ elapsed_ms, ...fields }) => {
      assert.equal(typeof elapsed_ms, "number");
      return fields;
    }),
    [
      { family: "IPv4", status: 200, code: "UND_ERR_SOCKET" },
      { family: "IPv4", status: 200, code: "Z_DATA_ERROR" },
    ],
  );
} finally {
  streams.close();
  server.close();
}
