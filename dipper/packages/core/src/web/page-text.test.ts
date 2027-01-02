// A fetched page as text, and what a page can't do to the server that reads it.
import { expect, it } from "bun:test";
import { pageText } from "./page-text.ts";

const AT = new URL("https://shop.example/help/");
const textOf = (html: string): string | undefined => pageText(html, "text/html; charset=utf-8", AT);

it("gives a page's words without its markup, and where its links lead", () => {
  const code = "\n  pip install\n    shop  \n";
  const html = `<title>Help</title><script>track()</script><p>Read <a href="../api">the\nAPI</a>.</p>
    <table><tr><td>Plan</td><td>Price</td></tr></table><pre>${code}</pre>`;
  // Long enough to be parsed in several pieces.
  const filler = "<p>Caf\u00e9 &amp; more</p>".repeat(1000);
  const words = textOf(html + filler)?.split("\n\n") ?? [];
  expect(words.slice(0, 4)).toEqual([
    "Help",
    "Read the API (https://shop.example/api).",
    "Plan Price",
    "  pip install\n    shop",
  ]);
  expect(words.slice(4)).toEqual(Array.from({ length: 1000 }, () => "Caf\u00e9 & more"));
});

it("gives up on a page built to hold the server up", () => {
  expect(() => textOf("<ul><li>".repeat(250_000))).toThrow(
    "Dipper couldn't read https://shop.example/help/",
  );
}, 20_000);

it("reads a code sample with a long run of spaces in it at once", () => {
  const spaces = " ".repeat(1_000_000);
  expect(textOf(`<pre>a${spaces}b</pre>`)).toBe(`a${spaces}b`);
});
