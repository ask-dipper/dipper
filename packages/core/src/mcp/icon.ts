// The picture an MCP server shows beside its name (concept/mcp-servers.md#icons): the one it gives
// through MCP, or else its website's own. Dipper fetches it with no sign-in and hands it on itself,
// so a person's browser never contacts the server. Which picture it is stays the server's word, so
// it is only decoration, and never stands in a permission question.
import type { FetchLike } from "@modelcontextprotocol/client";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { McpServer } from "./file.ts";
import { KNOWN_MCP_SERVERS } from "./known.ts";

export interface McpIcon {
  readonly mimeType: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** What a server says of itself as it connects, as far as its picture goes. */
export interface McpSelf {
  readonly icons?: readonly { readonly src: string }[] | undefined;
  readonly websiteUrl?: string | undefined;
}

/** Enough for any icon file with several sizes in it. */
const MAX_ICON = 256 * 1024;
/** How much of a page is read. Its head, which names the icons, comes first. */
const MAX_PAGE = 512 * 1024;
/** How many addresses are tried, so a page can't send Dipper on a long hunt. */
const MAX_TRIES = 4;

/** The first bytes of a body, and whether that was all of it. */
async function readUpTo(response: Response, max: number) {
  const body: ReadableStream<Uint8Array> = response.body ?? new Blob([]).stream();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let next = await reader.read();
  while (!next.done) {
    chunks.push(next.value);
    size += next.value.length;
    if (size > max) {
      await reader.cancel();
      break;
    }
    next = await reader.read();
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks).subarray(0, max)), whole: size <= max };
}

/** How each kind of file starts, in hex. A webp also holds its length, so only its end counts. */
const STARTS: readonly (readonly [string, RegExp])[] = [
  ["image/png", /^89504e470d0a1a0a/u],
  ["image/jpeg", /^ffd8ff/u],
  ["image/gif", /^47494638(?:37|39)61/u],
  ["image/webp", /^52494646.{8}57454250/u],
  ["image/x-icon", /^00000100/u],
];
const SVG =
  /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/iu;

/** What kind of picture the bytes are, by the bytes alone: a site can call a page an icon. */
function pictureType(bytes: Uint8Array): string | undefined {
  const start = Buffer.from(bytes.subarray(0, 2048));
  const hex = start.toString("hex");
  const raster = STARTS.find(([, pattern]) => pattern.test(hex))?.[0];
  return raster ?? (SVG.test(start.toString("utf8")) ? "image/svg+xml" : undefined);
}

type Node = DefaultTreeAdapterMap["node"];

/** The addresses of the icons a page names, in its order. */
function iconLinks(html: string, at: string): string[] {
  const linksOf = (node: Node): string[] => {
    if (node.nodeName === "link" && "attrs" in node) {
      const read = (name: string) => node.attrs.find((attr) => attr.name === name)?.value ?? "";
      const isIcon = /(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/iu.test(read("rel"));
      const url = isIcon && read("href") !== "" ? URL.parse(read("href"), at) : null;
      return url === null ? [] : [url.href];
    }
    return "childNodes" in node ? node.childNodes.flatMap(linksOf) : [];
  };
  return linksOf(parse(html));
}

/** The website behind a server. Without a named one, its own host, then the one above it. */
function sitesOf({ url }: McpServer, named: string | undefined): string[] {
  if (named !== undefined && URL.canParse(named)) {
    return [named];
  }
  const { host } = new URL(url);
  const above = host.split(".").slice(1).join(".");
  // One label, such as com or localhost, is nobody's website.
  return (above.includes(".") ? [host, above] : [host]).map((each) => `https://${each}`);
}

/** What an https address answers. A place that fails is passed over: the page shows a tile. */
async function get(url: string, fetch: FetchLike): Promise<Response | undefined> {
  if (URL.parse(url)?.protocol !== "https:") {
    return undefined;
  }
  try {
    const response = await fetch(url, { headers: { accept: "image/*,text/html;q=0.5" } });
    if (response.ok) {
      return response;
    }
    await response.body?.cancel();
    return undefined;
  } catch {
    return undefined;
  }
}

async function iconAt(url: string, fetch: FetchLike): Promise<McpIcon | undefined> {
  const response = await get(url, fetch);
  const read = response === undefined ? undefined : await readUpTo(response, MAX_ICON);
  const mimeType = read?.whole === true ? pictureType(read.bytes) : undefined;
  return read === undefined || mimeType === undefined ? undefined : { mimeType, bytes: read.bytes };
}

async function firstOf(urls: readonly string[], fetch: FetchLike): Promise<McpIcon | undefined> {
  for (const url of urls.slice(0, MAX_TRIES)) {
    const icon = await iconAt(url, fetch);
    if (icon !== undefined) {
      return icon;
    }
  }
  return undefined;
}

/** A website's icon: the file at the usual address, or else one its front page names. */
async function siteIcon(site: string, fetch: FetchLike): Promise<McpIcon | undefined> {
  const usual = await iconAt(new URL("/favicon.ico", site).href, fetch);
  if (usual !== undefined) {
    return usual;
  }
  const page = await get(site, fetch);
  if (page === undefined) {
    return undefined;
  }
  const { bytes } = await readUpTo(page, MAX_PAGE);
  return firstOf(iconLinks(Buffer.from(bytes).toString("utf8"), site), fetch);
}

/** Finds the server's picture: its own, or else the one of the website behind it. */
export async function findIcon(
  server: McpServer,
  { icons = [], websiteUrl }: McpSelf,
  fetch: FetchLike,
): Promise<McpIcon | undefined> {
  const known = KNOWN_MCP_SERVERS.find(({ url }) => url === server.url);
  const own = known?.icon === undefined ? [] : [known.icon];
  const given = await firstOf([...icons.map(({ src }) => src), ...own], fetch);
  if (given !== undefined) {
    return given;
  }
  for (const site of sitesOf(server, known?.site ?? websiteUrl)) {
    const icon = await siteIcon(site, fetch);
    if (icon !== undefined) {
      return icon;
    }
  }
  return undefined;
}
