import { describe, expect, it } from "bun:test";
import { pageText } from "./page-text.ts";

const AT = new URL("https://docs.example/api/");

describe("pageText", () => {
  it("keeps a page's words and drops its scripts, styles, and markup", () => {
    const html = `<!doctype html><html><head><title>Orders API</title><style>p{color:red}</style>
      <script>alert("x")</script></head><body><h1>Orders</h1><p>List   every
      order &amp; refund.</p><ul><li>id</li><li>total</li></ul><noscript>Turn on JS</noscript></body></html>`;
    expect(pageText(html, "text/html; charset=utf-8", AT)).toBe(
      "Orders API\n\nOrders\n\nList every order & refund.\n\nid\n\ntotal",
    );
  });

  it("keeps the spacing of code samples", () => {
    const html = "<p>Send:</p><pre>GET /orders\n  ?limit=5</pre>";
    expect(pageText(html, "text/html", AT)).toBe("Send:\n\nGET /orders\n  ?limit=5");
  });

  it("shows where a link leads, as a full web address", () => {
    const html = `<p>See <a href="../auth">signing in</a>, <a href="#top">top</a>, or
      <a href="mailto:a@b.example">write</a>.</p>`;
    expect(pageText(html, "text/html", AT)).toBe(
      "See signing in (https://docs.example/auth), top, or write.",
    );
  });

  it("passes text, JSON, and YAML through as they are", () => {
    expect(pageText('{"openapi": "3.1.0"}', "application/json", AT)).toBe('{"openapi": "3.1.0"}');
    expect(pageText("openapi: 3.1.0\n", "application/yaml", AT)).toBe("openapi: 3.1.0");
    expect(pageText("# Title\n", "text/markdown; charset=utf-8", AT)).toBe("# Title");
    expect(pageText("<p>hi</p>", "", AT)).toBe("hi");
  });
});
