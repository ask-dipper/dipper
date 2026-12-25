// Each test runs a server on this machine under a made-up name, since the guard reads the address a
// name leads to and never the name.
import { afterEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { createServer, type RequestListener, type Server } from "node:http";
import { AddressRefused, guardedFetch, type Resolve } from "./guarded-fetch.ts";
import type { AiNetwork } from "../config.ts";

const HOST = "ai.acme.localhost";
const PUBLIC: AiNetwork = { privateHosts: [], local: false };
const ALLOWED: AiNetwork = { privateHosts: [HOST], local: false };
const KEY = "sk-very-secret-key";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return typeof address === "object" && address !== null ? String(address.port) : "";
}

const leadsTo =
  (...addresses: readonly string[]): Resolve =>
  async () =>
    Promise.resolve(
      addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
    );
const HERE = leadsTo("127.0.0.1");

/** Answers with what it was sent, as JSON. */
const echo: RequestListener = (request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }),
    );
  });
};

describe("which addresses it connects to", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.8",
    "::1",
    "::ffff:127.0.0.1",
    "64:ff9b::7f00:1",
    "169.254.169.254",
    "8.8.8.8 127.0.0.1",
  ])("refuses a name that leads to %s", async (addresses) => {
    const error = await rejectionOf(
      guardedFetch(PUBLIC, { resolve: leadsTo(...addresses.split(" ")) })(`https://${HOST}/v1`),
    );
    expect(error).toBeInstanceOf(AddressRefused);
    expect(error).toMatchObject({ code: "invalid_input" });
  });

  it("refuses a name whose address changed after it was first asked", async () => {
    let asked = 0;
    const port = await serve(echo);
    const rebinds: Resolve = async (host) => {
      asked += 1;
      return asked === 1 ? HERE(host) : leadsTo("169.254.169.254")(host);
    };
    const send = guardedFetch(ALLOWED, { resolve: rebinds });
    const first = await send(`http://${HOST}:${port}/`);
    await first.text();
    expect(await rejectionOf(send(`http://${HOST}:${port}/`))).toBeInstanceOf(AddressRefused);
    expect(asked).toBe(2);
  });

  it("asks for a name's address once per request and connects to that one", async () => {
    let asked = 0;
    const port = await serve(echo);
    const once: Resolve = async (host) => {
      asked += 1;
      return HERE(host);
    };
    const response = await guardedFetch(ALLOWED, { resolve: once })(`http://${HOST}:${port}/`);
    expect(await response.json()).toMatchObject({ headers: { host: `${HOST}:${port}` } });
    expect(asked).toBe(1);
  });

  it.each([
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://[::ffff:10.0.0.8]/",
    "https://169.254.169.254/",
    "https://2130706433/",
    "http://ai.acme.com/",
    "ftp://ai.acme.com/",
  ])("refuses %s without looking anything up", async (url) => {
    const never: Resolve = async () => Promise.reject(new Error("It looked the host up."));
    expect(await rejectionOf(guardedFetch(PUBLIC, { resolve: never })(url))).toBeInstanceOf(
      AddressRefused,
    );
  });

  it("never reaches a metadata address, even for a host that is allowed", async () => {
    const send = guardedFetch(ALLOWED, { resolve: leadsTo("169.254.169.254") });
    expect(await rejectionOf(send(`http://${HOST}/`))).toBeInstanceOf(AddressRefused);
    const local = guardedFetch({ privateHosts: ["169.254.169.254"], local: true });
    expect(await rejectionOf(local("http://169.254.169.254/"))).toBeInstanceOf(AddressRefused);
  });

  it("sends nothing over http to a public address", async () => {
    const send = guardedFetch(ALLOWED, { resolve: leadsTo("8.8.8.8") });
    expect((await rejectionOf(send(`http://${HOST}/`))).message).toContain("only over https");
  });

  it("reaches this machine by address in local development, whatever proxy is set", async () => {
    const port = await serve(echo);
    const response = await guardedFetch({ privateHosts: [], local: true })(
      `http://127.0.0.1:${port}/v1/models`,
    );
    expect(await response.json()).toMatchObject({ method: "GET", url: "/v1/models" });
  });

  it("reports a name with no address as fetch does", async () => {
    const error = await rejectionOf(
      guardedFetch(PUBLIC, { resolve: leadsTo() })(`https://${HOST}/`),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(AddressRefused);
  });
});

describe("what it sends", () => {
  const encoder = new TextEncoder();
  const stream = () =>
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(encoder.encode('{"a":'));
        controller.enqueue(encoder.encode("1}"));
        controller.close();
      },
    });

  it.each([
    ["text", () => '{"a":1}'],
    ["bytes", () => encoder.encode('{"a":1}')],
    ["a stream", stream],
  ])("a body of %s", async (_, body) => {
    const port = await serve(echo);
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(
      `http://${HOST}:${port}/v1/chat?x=1`,
      {
        method: "POST",
        headers: new Headers({
          authorization: `Bearer ${KEY}`,
          "content-type": "application/json",
        }),
        body: body(),
      },
    );
    expect(response.status).toBe(200);
    expect(response.url).toBe(`http://${HOST}:${port}/v1/chat?x=1`);
    expect(await response.json()).toMatchObject({
      method: "POST",
      url: "/v1/chat?x=1",
      body: '{"a":1}',
      headers: {
        authorization: `Bearer ${KEY}`,
        "content-type": "application/json",
        "content-length": "7",
        "accept-encoding": "identity",
        "user-agent": "dipper",
      },
    });
  });

  it("a Request, with init's fields over its own", async () => {
    const port = await serve(echo);
    const request = new Request(`http://${HOST}:${port}/v1`, {
      method: "POST",
      headers: { "x-api-key": "old" },
      body: "kept",
    });
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(request, {
      headers: { "x-api-key": KEY, host: "elsewhere.com" },
    });
    expect(await response.json()).toMatchObject({
      method: "POST",
      body: "kept",
      headers: { "x-api-key": KEY, host: `${HOST}:${port}` },
    });
  });

  it("never quotes a header it can't send", async () => {
    const error = await rejectionOf(
      guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}/`, {
        headers: { authorization: `Bearer ${KEY}\n1` },
      }),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect(Bun.inspect(error)).not.toContain(KEY);
  });
});

describe("what it gives back", () => {
  it.each([301, 302, 303, 307, 308])("no redirect: %d fails", async (status) => {
    const asked: string[] = [];
    const port = await serve((request, response) => {
      asked.push(request.url ?? "");
      response.writeHead(status, { location: "/elsewhere" }).end();
    });
    const error = await rejectionOf(
      guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/v1`, {
        redirect: "follow",
      }),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect(Bun.inspect(error)).toContain("redirects to another address");
    expect(asked).toEqual(["/v1"]);
  });

  it("the status, headers and body of an error", async () => {
    const port = await serve((_, response) => {
      response
        .writeHead(429, { "retry-after": "3", "set-cookie": ["a=1", "b=2"] })
        .end("slow down");
    });
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`);
    expect(response.ok).toBe(false);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("3");
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(await response.text()).toBe("slow down");
  });

  it("a reply with no body", async () => {
    const port = await serve((_, response) => {
      response.writeHead(204).end();
    });
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`);
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it("no compressed reply, which nobody would unpack", async () => {
    const port = await serve((_, response) => {
      response.writeHead(200, { "content-encoding": "gzip" }).end("x");
    });
    const error = await rejectionOf(
      guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`),
    );
    expect(error).toBeInstanceOf(TypeError);
  });

  it("each part of a stream as it arrives", async () => {
    const more = Promise.withResolvers<undefined>();
    const port = await serve((_, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write("data: 1\n\n");
      void more.promise.then(() => response.end("data: 2\n\n"));
    });
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`);
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    // The server holds the second part back until the first one is read.
    expect(await reader?.read()).toEqual({ done: false, value: "data: 1\n\n" });
    more.resolve(undefined);
    expect(await reader?.read()).toEqual({ done: false, value: "data: 2\n\n" });
    expect((await reader?.read())?.done).toBe(true);
  });

  /** Sends the text again and again until the other end hangs up. */
  const endless =
    (status: number, text: string, hungUp: () => void): RequestListener =>
    (_, response) => {
      response.on("close", hungUp);
      response.writeHead(status, { "content-type": "text/event-stream" });
      const more = () => {
        while (!response.destroyed && response.write(text)) {
          // Each write is all it does.
        }
      };
      response.on("drain", more);
      more();
    };

  it("the start of an error that never ends, and it hangs up", async () => {
    const closed = Promise.withResolvers<boolean>();
    const port = await serve(
      endless(500, "x".repeat(1000), () => {
        closed.resolve(true);
      }),
    );
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`);
    expect(response.status).toBe(500);
    expect(await response.text()).toHaveLength(64 * 1024);
    expect(await closed.promise).toBe(true);
  });

  it.each([
    ["a line", "x".repeat(65_536), 16],
    ["a reply", `${"x".repeat(65_535)}\n`, 256],
  ])("an error for %s that never ends, and it hangs up", async (_, text, megabytes) => {
    const closed = Promise.withResolvers<boolean>();
    const port = await serve(
      endless(200, text, () => {
        closed.resolve(true);
      }),
    );
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`);
    const reader = response.body?.getReader();
    let read = 0;
    const all = async () => {
      // Far past the limit, so a missing one fails here rather than never.
      while (read < 300_000_000) {
        const next = await reader?.read();
        const chunk: unknown = next?.value;
        read += chunk instanceof Uint8Array ? chunk.byteLength : 0;
      }
    };
    expect((await rejectionOf(all())).message).toContain("sent more than Dipper reads");
    expect(Math.round(read / 1024 / 1024)).toBe(megabytes);
    expect(await closed.promise).toBe(true);
  });

  it("an error when the connection drops partway", async () => {
    const port = await serve((_, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write("part", () => response.destroy());
    });
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`);
    expect(await rejectionOf(response.text())).toBeInstanceOf(Error);
  });
});

describe("stopping", () => {
  it("before it starts, while it waits, and while it looks the name up", async () => {
    const port = await serve(() => undefined);
    const url = `http://${HOST}:${port}/`;
    const send = guardedFetch(ALLOWED, { resolve: HERE });
    expect(await rejectionOf(send(url, { signal: AbortSignal.abort() }))).toMatchObject({
      name: "AbortError",
    });
    expect(await rejectionOf(send(url, { signal: AbortSignal.timeout(20) }))).toMatchObject({
      name: "TimeoutError",
    });
    const stuck = guardedFetch(ALLOWED, { resolve: async () => new Promise(() => undefined) });
    expect(await rejectionOf(stuck(url, { signal: AbortSignal.timeout(20) }))).toMatchObject({
      name: "TimeoutError",
    });
  });

  it("while a body that never ends is read", async () => {
    const endless = new ReadableStream<Uint8Array>();
    const error = await rejectionOf(
      guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}/`, {
        method: "POST",
        body: endless,
        signal: AbortSignal.timeout(20),
      }),
    );
    expect(error).toMatchObject({ name: "TimeoutError" });
  });

  it.each(["abort", "cancel"])("partway through a reply, by %s, and it hangs up", async (how) => {
    const closed = Promise.withResolvers<boolean>();
    const port = await serve((_, response) => {
      response.on("close", () => {
        closed.resolve(true);
      });
      response.writeHead(200);
      response.write("part");
    });
    const stop = new AbortController();
    const response = await guardedFetch(ALLOWED, { resolve: HERE })(`http://${HOST}:${port}/`, {
      signal: stop.signal,
    });
    const reader = response.body?.getReader();
    await reader?.read();
    const next = reader?.read().then(
      ({ done }) => done,
      (error: unknown) => (error instanceof Error ? error.name : ""),
    );
    if (how === "abort") {
      stop.abort();
    } else {
      await reader?.cancel();
    }
    expect(await next).toBe(how === "abort" ? "AbortError" : true);
    expect(await closed.promise).toBe(true);
  });
});
