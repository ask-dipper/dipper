// Where an MCP server's picture comes from, and what isn't taken for one.
import { beforeEach, expect, it } from "bun:test";
import type { McpServer } from "./file.ts";
import { findIcon, type McpSelf } from "./icon.ts";
import { NEW_LIMITS } from "./policy.ts";

const PNG = Buffer.from("89504e470d0a1a0a00", "hex");
const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>';

let web: Record<string, string | Buffer<ArrayBuffer>> = {};
let asked: string[] = [];
/** Where a page is found after its redirects. */
let moved: Record<string, string> = {};
let broken = "";

beforeEach(() => {
  web = {};
  asked = [];
  moved = {};
  broken = "";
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
    if (String(at) === broken) {
      const cut = async () => Promise.reject(new Error("The connection dropped."));
      return Promise.resolve(new Response(new ReadableStream({ pull: cut })));
    }
    const body = web[String(at)];
    const response = new Response(body ?? null, { status: body === undefined ? 404 : 200 });
    const value = moved[String(at)] ?? String(at);
    return Promise.resolve(Object.defineProperty(response, "url", { value }));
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

it("takes a picture written into the address itself, and skips addresses it can't use", async () => {
  const inline = `data:image/png;base64,${PNG.toString("base64")}`;
  const unusable = Array.from({ length: 5 }, () => ({ src: "http://cdn.example/a.png" }));
  expect(await iconOf({ icons: [...unusable, { src: inline }] })).toBe("image/png");
  expect(await iconOf({ icons: [{ src: "data:image/svg+xml,%E0%A4%A" }] })).toBeUndefined();
});

it("follows a page's links from where the page was found", async () => {
  const at = "https://www.shipdesk.example/en/";
  const server = { icons: [], websiteUrl: "https://shipdesk.example" };
  web[`${at}i.png`] = PNG;
  web[server.websiteUrl] = '<link rel="icon" href="i.png">';
  moved[server.websiteUrl] = at;
  expect(await iconOf(server)).toBe("image/png");
});

it("passes over a place whose answer breaks off", async () => {
  broken = "https://cdn.example/a.png";
  web["https://cdn.example/b.png"] = PNG;
  const icons = [{ src: broken }, { src: "https://cdn.example/b.png" }];
  expect(await iconOf({ icons })).toBe("image/png");
});

it("isn't held up by a file or a page made to be slow to read", async () => {
  // In Node, as the server runs: Bun's engine reads the same pattern far faster.
  const script = `
    const { findIcon } = await import(${JSON.stringify(import.meta.resolve("./icon.ts"))});
    const bodies = {
      "/favicon.ico": "<!---->".repeat(290) + "<html>",
      "/": "<div>".repeat(25_000) + "<link ".repeat(20_000),
    };
    const fetch = async (url) => new Response(bodies[new URL(url).pathname]);
    const icon = await findIcon({ url: "https://slow.example/mcp" }, {}, fetch);
    process.stdout.write(String(icon));`;
  const node = Bun.spawn(["node", "--input-type=module", "-e", script], { timeout: 4000 });
  expect(await new Response(node.stdout).text()).toBe("undefined");
  expect(await node.exited).toBe(0);
});

it("finds none where every place fails or is too long, and gives up after a few", async () => {
  const src = "https://cdn.example/huge.png";
  web[src] = Buffer.concat([PNG, Buffer.alloc(300_000)]);
  expect(await iconOf({ icons: Array.from({ length: 50 }, () => ({ src })) })).toBeUndefined();
  expect(asked.filter((at) => at === src)).toHaveLength(4);
});
