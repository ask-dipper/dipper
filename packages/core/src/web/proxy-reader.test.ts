// The web reader against a stand-in proxy and a stand-in site, both on this machine. The site's
// names resolve nowhere, so a page arrives only when the request went through the proxy.
import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { CommandError } from "../errors.ts";
import { proxyWebReader } from "./proxy-reader.ts";

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

const PAGES: Readonly<Record<string, Handler>> = {
  "/docs": (_request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end("<title>Docs</title><p>Use a key.</p>");
  },
  "/latin": (_request, response) => {
    response.setHeader("content-type", "text/plain; charset=iso-8859-1");
    response.end(Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  },
  "/moved": (_request, response) => {
    response.writeHead(302, { location: "/docs" }).end();
  },
  "/away": (_request, response) => {
    response.writeHead(301, { location: "https://other.example/x?q=1" }).end();
  },
  "/loop": (_request, response) => {
    response.writeHead(302, { location: "/loop" }).end();
  },
  "/missing": (_request, response) => {
    response.writeHead(404).end("no");
  },
  "/pdf": (_request, response) => {
    response.setHeader("content-type", "application/pdf");
    response.end("%PDF-1.7");
  },
  "/big": (_request, response) => {
    response.setHeader("content-type", "text/plain");
    response.end("a".repeat(5000));
  },
  "/slow": () => {
    // Never answers.
  },
  "/headers": (incoming, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(incoming.headers));
  },
};

const seen: string[] = [];
let site: Server;
let proxy: Server;
let proxyUrl: string;

const portOf = (server: Server): number => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The server has no port.");
  }
  return (address satisfies AddressInfo).port;
};

const listening = async (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

beforeAll(async () => {
  site = createServer((incoming, response) => {
    const page = PAGES[incoming.url ?? ""];
    if (page === undefined) {
      response.writeHead(500).end();
      return;
    }
    page(incoming, response);
  });
  // A forward proxy: it gets the full address, refuses one host as Smokescreen would, and sends
  // every other request to the stand-in site, whatever host it names.
  proxy = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "");
    seen.push(url.href);
    const refusal = { "internal.example": 407, "gone.example": 502 }[url.hostname];
    if (refusal !== undefined) {
      response.writeHead(refusal, { "x-smokescreen-error": "denied" }).end("denied");
      return;
    }
    const forward = request(
      { host: "127.0.0.1", port: portOf(site), path: url.pathname, headers: incoming.headers },
      (reply) => {
        response.writeHead(reply.statusCode ?? 500, reply.headers);
        reply.pipe(response);
      },
    );
    // A read that stopped early closes the proxy's connection to the site too.
    forward.on("error", () => response.destroy());
    forward.end();
  });
  await Promise.all([listening(site), listening(proxy)]);
  proxyUrl = `http://127.0.0.1:${String(portOf(proxy))}`;
});

afterAll(() => {
  site.closeAllConnections();
  proxy.closeAllConnections();
  site.close();
  proxy.close();
});

const failure = async (read: Promise<unknown>): Promise<string> => {
  const error: unknown = await read.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof CommandError) || error.code !== "upstream") {
    throw new Error(`Expected an upstream CommandError, got ${String(error)}`);
  }
  return error.message;
};

describe("proxyWebReader", () => {
  it("reads a page as text, through the proxy", async () => {
    const reader = proxyWebReader(proxyUrl);
    expect(await reader.read("http://docs.example/docs")).toEqual({
      url: "http://docs.example/docs",
      text: "Docs\n\nUse a key.",
    });
    expect(seen).toContain("http://docs.example/docs");
  });

  it("reads the page's own character set", async () => {
    const page = await proxyWebReader(proxyUrl).read("http://docs.example/latin");
    expect(page.text).toBe("café");
  });

  it("sends no cookies or sign-in, only what a reader needs", async () => {
    const page = await proxyWebReader(proxyUrl).read("http://sam:secret@docs.example/headers");
    expect(page.text).toContain('"user-agent":"Dipper"');
    expect(page.text).not.toMatch(/cookie|authorization|referer/u);
  });

  it("follows a redirect on the same site, and reports where it ended", async () => {
    const page = await proxyWebReader(proxyUrl).read("http://docs.example/moved");
    expect(page).toEqual({ url: "http://docs.example/docs", text: "Docs\n\nUse a key." });
  });

  it("stops at a redirect to another site, which the person hasn't allowed", async () => {
    const message = await failure(proxyWebReader(proxyUrl).read("http://docs.example/away"));
    expect(message).toBe(
      "http://docs.example/away redirects to another site, https://other.example/x?q=1. Read that address instead.",
    );
    expect(seen).not.toContain("https://other.example/x?q=1");
  });

  it("gives up on a redirect loop", async () => {
    const message = await failure(proxyWebReader(proxyUrl).read("http://docs.example/loop"));
    expect(message).toBe("http://docs.example/loop redirected more than 5 times.");
  });

  it("says when the proxy refuses an address", async () => {
    const message = await failure(proxyWebReader(proxyUrl).read("http://internal.example/docs"));
    expect(message).toBe(
      "Dipper doesn't read http://internal.example/docs: it is a private or internal address.",
    );
  });

  it("says plainly when a page can't be read", async () => {
    const reader = proxyWebReader(proxyUrl);
    expect(await failure(reader.read("http://gone.example/docs"))).toBe(
      "Dipper couldn't reach http://gone.example/docs.",
    );
    expect(await failure(reader.read("http://docs.example/missing"))).toBe(
      "http://docs.example/missing answered with status 404.",
    );
    expect(await failure(reader.read("http://docs.example/pdf"))).toBe(
      "http://docs.example/pdf isn't a page of text (application/pdf).",
    );
    expect(await failure(reader.read("not a url"))).toBe(
      "not a url isn't an http or https address.",
    );
  });

  it("cuts a long page, and says so", async () => {
    const reader = proxyWebReader(proxyUrl, { maxCharacters: 100 });
    const page = await reader.read("http://docs.example/big");
    expect(page.text).toBe(`${"a".repeat(100)}\n\n[Dipper cut the page here, at 100 characters.]`);
  });

  it("stops downloading a page past the size limit", async () => {
    const reader = proxyWebReader(proxyUrl, { maxBytes: 1000 });
    const page = await reader.read("http://docs.example/big");
    expect(page.text).toBe(
      `${"a".repeat(1000)}\n\n[Dipper cut the page here, at 1000 characters.]`,
    );
  });

  it("gives up on a page that takes too long", async () => {
    const reader = proxyWebReader(proxyUrl, { timeoutMs: 100 });
    expect(await failure(reader.read("http://docs.example/slow"))).toBe(
      "http://docs.example/slow took too long to answer.",
    );
  });

  it("stops when the person's request does", async () => {
    const stop = new AbortController();
    const read = proxyWebReader(proxyUrl).read("http://docs.example/slow", stop.signal);
    stop.abort();
    expect(await rejectionOf(read)).toBeInstanceOf(Error);
  });

  it("refuses to read when the proxy isn't running, rather than going direct", async () => {
    const closed = createServer();
    await listening(closed);
    const port = portOf(closed);
    closed.close();
    const reader = proxyWebReader(`http://127.0.0.1:${String(port)}`);
    expect(await failure(reader.read("http://127.0.0.1/docs"))).toBe(
      "Dipper's outbound proxy isn't running, so it can't read web pages.",
    );
  });
});
