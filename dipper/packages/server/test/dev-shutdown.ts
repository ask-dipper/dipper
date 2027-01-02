// A developer's server with a page open, which holds Vite's reload socket, run in Node as `pnpm web`
// runs it. Exits once the server has closed, and fails if it never does.
import { strictEqual } from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import { mountClient } from "../src/client.ts";
import { closeServer } from "../src/shutdown.ts";
import { call, portOf } from "./http-harness.ts";

const app = express();
const server = createServer(app);
const shutdown = new AbortController();
await mountClient(app, { server, shutdown: shutdown.signal });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = portOf(server);
const client = await call(port, "/@vite/client");
const token = /wsToken = "([^"]+)"/u.exec(client.body)?.[1] ?? "";
const page = new WebSocket(`ws://127.0.0.1:${String(port)}/?token=${token}`, "vite-hmr");
const opened = Promise.withResolvers<boolean>();
page.addEventListener("open", () => {
  opened.resolve(true);
});
page.addEventListener("error", () => {
  opened.resolve(false);
});
strictEqual(await opened.promise, true);
shutdown.abort();
await closeServer(server);
