// The picture an MCP server shows beside its name (concept/mcp-servers.md#icons): the one it gives
// through MCP, or else its website's own. Dipper fetches it with no sign-in and hands it on itself,
// so a person's browser never contacts the server. Which picture it is stays the server's word, so
// it is only decoration, and never stands in a permission question.
import type { FetchLike } from "@modelcontextprotocol/client";
import { parseFragment } from "parse5";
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
const MAX_PAGE = 128 * 1024;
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
/** A comment here can't run past its own end, or a file of many would take forever to refuse. */
const SVG =
  /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--(?:(?!-->)[^])*-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/iu;

/** What kind of picture the bytes are, by the bytes alone: a site can call a page an icon. */
function pictureType(bytes: Uint8Array): string | undefined {
  const start = Buffer.from(bytes.subarray(0, 2048));
  const hex = start.toString("hex");
  const raster = STARTS.find(([, pattern]) => pattern.test(hex))?.[0];
  return raster ?? (SVG.test(start.toString("utf8")) ? "image/svg+xml" : undefined);
}

/** One tag, up to a length no real one reaches. */
const LINK = /<link\s[^>]{1,2000}>/giu;

/**
 * The addresses of the icons a page names, in its order. Only its link tags are parsed, each alone:
 * the page is anyone's, and one nested deeply enough would hold up the whole server.
 */
function iconLinks(html: string, at: string): string[] {
  return (html.match(LINK) ?? []).flatMap((tag) => {
    const [link] = parseFragment(tag).childNodes;
    const attrs = link !== undefined && "attrs" in link ? link.attrs : [];
    const read = (name: string) => attrs.find((attr) => attr.name === name)?.value ?? "";
    const isIcon = /(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/iu.test(read("rel"));
    const url = isIcon && read("href") !== "" ? URL.parse(read("href"), at) : null;
    return url === null ? [] : [url.href];
  });
}

/** The website behind a server. Without a named one, its own host, then the one above it. */
function sitesOf({ url }: McpServer, named: string | undefined): string[] {
  // What the server names may be no website at all, such as a data: address.
  if (named !== undefined && URL.parse(named)?.protocol === "https:") {
    return [named];
  }
  const { host } = new URL(url);
  const above = host.split(".").slice(1).join(".");
  // One label, such as com or localhost, is nobody's website.
  return (above.includes(".") ? [host, above] : [host]).map((each) => `https://${each}`);
}

interface Read {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly whole: boolean;
  /** Where it came from, after any redirects. */
  readonly at: string;
}

/** What an https address answers. A place that fails is passed over: the page shows a tile. */
async function readAt(url: string, max: number, fetch: FetchLike): Promise<Read | undefined> {
  try {
    const response = await fetch(url, { headers: { accept: "image/*,text/html;q=0.5" } });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    return { ...(await readUpTo(response, max)), at: response.url === "" ? url : response.url };
  } catch {
    return undefined;
  }
}

/** The bytes a data: address holds, or undefined for one that is malformed. */
function dataIn(url: string): Uint8Array<ArrayBuffer> | undefined {
  const comma = url.indexOf(",");
  const held = url.slice(comma + 1);
  if (/;base64$/iu.test(url.slice(0, comma))) {
    return new Uint8Array(Buffer.from(held, "base64"));
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(held));
  } catch {
    return undefined;
  }
}

async function iconAt(url: string, fetch: FetchLike): Promise<McpIcon | undefined> {
  if (url.startsWith("data:")) {
    const bytes = dataIn(url);
    return bytes === undefined || bytes.length > MAX_ICON ? undefined : pictureOf(bytes);
  }
  const read = await readAt(url, MAX_ICON, fetch);
  return read?.whole === true ? pictureOf(read.bytes) : undefined;
}

function pictureOf(bytes: Uint8Array<ArrayBuffer>): McpIcon | undefined {
  const mimeType = pictureType(bytes);
  return mimeType === undefined ? undefined : { mimeType, bytes };
}

async function firstOf(urls: readonly string[], fetch: FetchLike): Promise<McpIcon | undefined> {
  const usable = urls.filter((url) => /^(?:https|data):/u.test(url));
  for (const url of usable.slice(0, MAX_TRIES)) {
    const icon = await iconAt(url, fetch);
    if (icon !== undefined) {
      return icon;
    }
  }
  return undefined;
}

/** A website's icon: the file at the usual address, or else one its front page names. */
async function siteIcon(site: string, fetch: FetchLike): Promise<McpIcon | undefined> {
  const usual = await firstOf([new URL("/favicon.ico", site).href], fetch);
  if (usual !== undefined) {
    return usual;
  }
  const page = await readAt(site, MAX_PAGE, fetch);
  return page === undefined
    ? undefined
    : firstOf(iconLinks(Buffer.from(page.bytes).toString("utf8"), page.at), fetch);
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
