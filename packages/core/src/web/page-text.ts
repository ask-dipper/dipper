// A fetched page as the text web.read returns (concept/agent-runtime.md#untrusted-content): an HTML page's words
// without its markup, scripts, or styles, and a text file, such as an OpenAPI description, as is.
import { parse, type DefaultTreeAdapterMap } from "parse5";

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
    this.#keep(text.replaceAll(/^\n+|\s+$/gu, ""));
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

/**
 * The text of a page fetched from `at`, or undefined for a file that isn't text, such as a PDF or
 * an image. A reply with no content type is read as HTML.
 */
export function pageText(body: string, contentType: string, at: URL): string | undefined {
  const type = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (HTML_TYPES.has(type)) {
    const paragraphs = new Paragraphs();
    walk(parse(body), at, paragraphs);
    return paragraphs.text();
  }
  return TEXT_TYPE.test(type) ? body.trim() : undefined;
}
