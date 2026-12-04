import { createServer, type Server } from "node:net";
import { afterEach, expect, it } from "vitest";
import { onFreePort, webPort } from "./free-port.ts";
import { portOf } from "../../test/server/http-harness.ts";

let taken: Server | undefined;

afterEach(() => {
  taken?.close();
  taken = undefined;
});

/** Listens on a port the system picks, and returns it. */
async function takePort(): Promise<number> {
  const server = createServer();
  taken = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return portOf(server);
}

it("uses the URL's default port when none is written", () => {
  expect(webPort(new URL("https://127.0.0.1"))).toBe(443);
  expect(webPort(new URL("http://127.0.0.1"))).toBe(80);
  expect(webPort(new URL("https://127.0.0.1:0"))).toBe(0);
});

it("keeps the address when its port is free", async () => {
  const port = await takePort();
  taken?.close();
  expect(await onFreePort(`http://127.0.0.1:${String(port)}`)).toBe(
    `http://127.0.0.1:${String(port)}`,
  );
});

it("moves to a later port when another server holds the address's port", async () => {
  const port = await takePort();
  const moved = new URL(await onFreePort(`http://127.0.0.1:${String(port)}`));
  expect(moved.hostname).toBe("127.0.0.1");
  expect(Number(moved.port)).toBeGreaterThan(port);
  // The new port is free to listen on.
  const next = createServer();
  await new Promise<void>((resolve, reject) => {
    next.once("error", reject);
    next.listen(Number(moved.port), "127.0.0.1", resolve);
  });
  next.close();
});
