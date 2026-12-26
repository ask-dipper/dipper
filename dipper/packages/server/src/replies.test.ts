import { once } from "node:events";
import type { Envelope } from "@dipper/core";
import { expect, it } from "bun:test";
import express from "express";
import { call, portOf } from "../test/http-harness.ts";
import { sendBytes, sendReply } from "./replies.ts";

const text = "東京".repeat(2_700);
const remaining = 16_384 - Buffer.byteLength(JSON.stringify({ ok: true, result: text }));
const atLimit = text + "x".repeat(remaining);

async function replies(name: string, answer: Envelope, accepts = "gzip") {
  const app = express();
  const body = JSON.stringify(answer);
  app.get("/main", async (req, res) => sendReply(req, res, name, answer));
  app.get("/worker", async (req, res) =>
    sendBytes(req, res, { name, ok: answer.ok, body: Buffer.from(body) }),
  );
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const headers = { "accept-encoding": accepts };
    const send = async (path: string) => {
      const reply = await call(portOf(server), path, { headers });
      expect(reply.status).toBe(200);
      return reply.headers["content-encoding"];
    };
    return [await send("/main"), await send("/worker")];
  } finally {
    server.close();
  }
}

it("compresses both forms of a command reply starting at 16 KiB of UTF-8", async () => {
  const below = { ok: true, result: atLimit.slice(0, -1) } as const;
  const large = { ok: true, result: atLimit } as const;
  expect(await replies("query.run", below)).toEqual([undefined, undefined]);
  expect(await replies("query.run", large)).toEqual(["gzip", "gzip"]);
  expect(await replies("query.run", large, "identity")).toEqual([undefined, undefined]);
});

it("leaves errors and commands outside the compression list uncompressed", async () => {
  const failed = { ok: false, error: { code: "invalid_input", message: atLimit } } as const;
  expect(await replies("query.run", failed)).toEqual([undefined, undefined]);
  expect(await replies("theme.get", { ok: true, result: atLimit })).toEqual([undefined, undefined]);
});
