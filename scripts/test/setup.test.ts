import { once } from "node:events";
import { createServer } from "node:http";
import { Socket } from "node:net";
import { expect, test } from "bun:test";
import { rejectionOf } from "./rejection.ts";

test("runs in a time zone with daylight saving time", () => {
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/New_York");
  expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(300);
  expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe(240);
});

test("blocks remote fetch and socket connections before dialing", async () => {
  const message = "Tests run offline, but this test tried to connect to example.com.";
  const error: unknown = await fetch("https://example.com").catch((reason: unknown) => reason);
  expect(error).toMatchObject({ message: "fetch failed", cause: { message } });
  expect(() => new Socket().connect(443, "example.com")).toThrow(message);
});

test("fetch cannot follow a redirect behind the offline guard", async () => {
  const server = createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(302, { location: "/next" });
    }
    res.end();
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a local TCP server.");
    }
    const url = `http://127.0.0.1:${String(address.port)}/`;
    expect(await rejectionOf(fetch(url))).toBeInstanceOf(Error);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(302);
  } finally {
    server.close();
  }
});
