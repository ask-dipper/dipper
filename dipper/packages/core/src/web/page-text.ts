// A fetched page as the text web.read returns (concept/agent-runtime.md#untrusted-content): an HTML page's words
// without its markup, scripts, or styles, and a text file, such as an OpenAPI description, as is.
import { defaultTreeAdapter, Parser, type DefaultTreeAdapterMap } from "parse5";
import { CommandError } from "../errors.ts";

type Node = DefaultTreeAdapterMap["node"];

/** Elements whose contents a reader never sees. */
const HIDDEN = new Set(["script", "style", "noscript", "template", "svg", "iframe", "canvas"]);

/** Elements that start and end a paragraph of their own. */
const BLOCKS = new Set(
  "title p div section article header footer main nav aside h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table tr blockquote figure figcaption form details summary address hr br".split(
    " ",
  ),
);

/** Text file types besides text/*: JSON, XML, and YAML, alone or as a suffix such as +json. */
const TEXT_TYPE = /^(?:text\/.+|application\/(?:.+\+)?(?:json|xml|yaml|x-yaml|javascript))$/u;
const HTML_TYPES = new Set(["", "text/html", "application/xhtml+xml"]);

/** Far deeper than any real page. The parser slows with depth, and walk recurses. */
const MAX_DEPTH = 500;
/** How long a page may hold up the server while it is parsed. A real one of 2 MB takes about 0.1 s. */
const MAX_PARSE_MS = 2000;
/** How much is parsed between looks at the clock, in characters. */
const PIECE = 16_384;

/** Collects a page's paragraphs: text runs together until an element ends the paragraph. */
class Paragraphs {
  readonly #done: string[] = [];
  #open = "";

  add(text: string): void {
    this.#open += text;
  }

  /** Ends the open paragraph, with its runs of spaces and line breaks as single spaces. */
  end(): void {
    this.#keep(this.#open.replaceAll(/\s+/gu, " ").trim());
  }

  /** Ends the open paragraph and adds one as written, for code samples. */
  verbatim(text: string): void {
    this.end();
    this.#keep(text.trimEnd().replace(/^\n+/u, ""));
  }

  text(): string {
    this.end();
    return this.#done.join("\n\n");
  }

  #keep(paragraph: string): void {
    this.#open = "";
    if (paragraph !== "") {
      this.#done.push(paragraph);
    }
  }
}

function childrenOf(node: Node): readonly Node[] {
  return "childNodes" in node ? node.childNodes : [];
}

/** Every character of text under a node, as written. */
function rawText(node: Node): string {
  if (node.nodeName === "#text" && "value" in node) {
    return node.value;
  }
  return childrenOf(node).map(rawText).join("");
}

/** Where a link leads, when that is another web page. */
function linkOf(node: Node, at: URL): string | undefined {
  if (node.nodeName !== "a" || !("attrs" in node)) {
    return undefined;
  }
  const href = node.attrs.find((attr) => attr.name === "href")?.value ?? "";
  const url = href.startsWith("#") ? undefined : URL.parse(href, at.href);
  return url?.protocol === "https:" || url?.protocol === "http:" ? url.href : undefined;
}

function walk(node: Node, at: URL, paragraphs: Paragraphs): void {
  const name = node.nodeName;
  if (HIDDEN.has(name)) {
    return;
  }
  if (name === "#text" && "value" in node) {
    paragraphs.add(node.value);
    return;
  }
  if (name === "pre") {
    paragraphs.verbatim(rawText(node));
    return;
  }
  const block = BLOCKS.has(name);
  if (block) {
    paragraphs.end();
  }
  for (const child of childrenOf(node)) {
    walk(child, at, paragraphs);
  }
  const link = linkOf(node, at);
  // A table cell ends in a space, so two cells' words don't run together.
  paragraphs.add(link === undefined ? cellGap(name) : ` (${link})`);
  if (block) {
    paragraphs.end();
  }
}

function cellGap(name: string): string {
  return name === "td" || name === "th" ? " " : "";
}

function tooTangled(at: URL): CommandError {
  return new CommandError("upstream", `Dipper can't read ${at.href}: its HTML is too tangled.`);
}

/**
 * The page as a tree. The page is anyone's, and parsing runs on the thread that serves everyone, so
 * one built to be slow is refused: by its depth, and by the time it takes.
 */
function treeOf(body: string, at: URL): Node {
  let depth = 0;
  const treeAdapter = {
    ...defaultTreeAdapter,
    onItemPush: () => {
      depth += 1;
      if (depth > MAX_DEPTH) {
        throw tooTangled(at);
      }
    },
    onItemPop: () => {
      depth -= 1;
    },
  };
  const parser = new Parser<DefaultTreeAdapterMap>({ treeAdapter });
  const until = performance.now() + MAX_PARSE_MS;
  for (let from = 0; from < body.length; from += PIECE) {
    if (performance.now() > until) {
      throw tooTangled(at);
    }
    parser.tokenizer.write(body.slice(from, from + PIECE), false);
  }
  parser.tokenizer.write("", true);
  return parser.document;
}

/**
 * The text of a page fetched from `at`, or undefined for a file that isn't text, such as a PDF or
 * an image. A reply with no content type is read as HTML.
 */
export function pageText(body: string, contentType: string, at: URL): string | undefined {
  const type = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (HTML_TYPES.has(type)) {
    const paragraphs = new Paragraphs();
    walk(treeOf(body, at), at, paragraphs);
    return paragraphs.text();
  }
  return TEXT_TYPE.test(type) ? body.trim() : undefined;
}
