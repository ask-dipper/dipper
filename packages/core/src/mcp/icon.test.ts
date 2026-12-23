// Where an MCP server's picture comes from, and what isn't taken for one.
import { beforeEach, expect, it } from "bun:test";
import type { McpServer } from "./file.ts";
import { findIcon, type McpSelf } from "./icon.ts";
import { NEW_LIMITS } from "./policy.ts";

const PNG = Buffer.from("89504e470d0a1a0a00", "hex");
const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>';

let web: Record<string, string | Buffer<ArrayBuffer>> = {};
let asked: string[] = [];

beforeEach(() => {
  web = {};
  asked = [];
});

async function iconOf(self: McpSelf = {}, url = "https://mcp.shipdesk.example/mcp") {
  const server: McpServer = {
    id: "shipdesk",
    title: "Shipdesk",
    url,
    signIn: "none",
    scopes: [],
    limits: NEW_LIMITS,
  };
  const icon = await findIcon(server, self, async (at, init) => {
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    asked.push(String(at));
    const body = web[String(at)];
    return Promise.resolve(new Response(body ?? null, { status: body === undefined ? 404 : 200 }));
  });
  return icon?.mimeType;
}

it("takes the first picture the server gives that is one", async () => {
  web["https://cdn.example/page"] = "<html>Not a picture</html>";
  web["https://cdn.example/logo.svg"] = SVG;
  const icons = [
    "http://cdn.example/a.png",
    "https://cdn.example/page",
    "https://cdn.example/logo.svg",
  ];
  expect(await iconOf({ icons: icons.map((src) => ({ src })) })).toBe("image/svg+xml");
  // Only https is asked.
  expect(asked).toEqual(icons.slice(1));
});

it("falls back to the website the server names, by the icon its front page links to", async () => {
  web["https://www.shipdesk.example"] =
    '<head><link rel="stylesheet" href="/a.css"><link rel="shortcut icon" href="/i/fav.png"></head>';
  web["https://www.shipdesk.example/i/fav.png"] = PNG;
  expect(await iconOf({ websiteUrl: "https://www.shipdesk.example" })).toBe("image/png");
});

it("tries the server's own host, then the one above it, for a server it doesn't know", async () => {
  web["https://shipdesk.example/favicon.ico"] = Buffer.from("0000010001", "hex");
  expect(await iconOf()).toBe("image/x-icon");
  expect(asked[0]).toBe("https://mcp.shipdesk.example/favicon.ico");
});

it("uses the product's own site for a server Dipper knows", async () => {
  web["https://mail.google.com/favicon.ico"] = PNG;
  expect(await iconOf(undefined, "https://gmailmcp.googleapis.com/mcp/v1self")).toBe("image/png");
});

it("finds none where every place fails or is too long, and gives up after a few", async () => {
  const src = "https://cdn.example/huge.png";
  web[src] = Buffer.concat([PNG, Buffer.alloc(300_000)]);
  expect(await iconOf({ icons: Array.from({ length: 50 }, () => ({ src })) })).toBeUndefined();
  expect(asked.filter((at) => at === src)).toHaveLength(4);
});
