// What Dipper says when a reply from Dagster breaks off after it began.
import { expect, it, onTestFinished } from "bun:test";
import { createServer, type ServerResponse } from "node:http";
import Type from "typebox";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { NoReply } from "../upstream.ts";
import { dagsterAsk } from "./client.ts";

/** A Dagster that begins each reply, and then does this. */
async function beginning(then: (response: ServerResponse) => void): Promise<string> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json", "content-length": "1000" });
    response.write('{"data":', () => {
      then(response);
    });
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The server has no port.");
  }
  return `http://127.0.0.1:${String(address.port)}`;
}

const ask = async (url: string, signal?: AbortSignal, timeoutMs = 5000) =>
  rejectionOf(dagsterAsk(url)({ query: "query Any { any }", signal, timeoutMs }, Type.Unknown()));

it("calls a reply that broke off no reply, as when Dagster restarts", async () => {
  const url = await beginning((response) => {
    response.destroy();
  });
  const error = await ask(url);
  expect(error).toBeInstanceOf(NoReply);
  expect(error.message).toContain(url);
});

it("says a reply that never finished ran out of time", async () => {
  const error = await ask(await beginning(() => undefined), undefined, 200);
  expect(error).toBeInstanceOf(NoReply);
  expect(error.message).toContain("0.2 seconds");
});

it("says who stopped when the caller left during a reply", async () => {
  const leaving = new AbortController();
  const url = await beginning(() => {
    setTimeout(() => {
      leaving.abort();
    }, 50);
  });
  const error = await ask(url, leaving.signal);
  expect(error).not.toBeInstanceOf(NoReply);
  expect(error.message).toBe("The caller stopped waiting, so Dipper stopped asking Dagster.");
});

it("says a whole reply that isn't JSON isn't", async () => {
  const url = await beginning((response) => {
    response.end("x".repeat(992));
  });
  expect((await ask(url)).message).toContain("JSON");
});
