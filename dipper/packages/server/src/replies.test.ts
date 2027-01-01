import { once } from "node:events";
import type { Envelope } from "@dipper/core";
import { expect, it } from "bun:test";
import express from "express";
import { call, portOf } from "../test/http-harness.ts";
import { sendReply } from "./replies.ts";

const text = "東京".repeat(2_700);
const remaining = 16_384 - Buffer.byteLength(JSON.stringify({ ok: true, result: text }));
const atLimit = text + "x".repeat(remaining);

async function encodingOf(name: string, answer: Envelope, accepts = "gzip") {
  const app = express();
  app.get("/", async (req, res) => sendReply(req, res, name, answer));
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const headers = { "accept-encoding": accepts };
    const reply = await call(portOf(server), "/", { headers });
    expect(reply.status).toBe(200);
    return reply.headers["content-encoding"];
  } finally {
    server.close();
  }
}

it("compresses a command reply starting at 16 KiB of UTF-8", async () => {
  const below = { ok: true, result: atLimit.slice(0, -1) } as const;
  const large = { ok: true, result: atLimit } as const;
  expect(await encodingOf("query.run", below)).toBeUndefined();
  expect(await encodingOf("query.run", large)).toBe("gzip");
  expect(await encodingOf("query.run", large, "identity")).toBeUndefined();
});

it("leaves errors and commands outside the compression list uncompressed", async () => {
  const failed = { ok: false, error: { code: "invalid_input", message: atLimit } } as const;
  expect(await encodingOf("query.run", failed)).toBeUndefined();
  expect(await encodingOf("theme.get", { ok: true, result: atLimit })).toBeUndefined();
});
