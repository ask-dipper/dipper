import { describe, expect, it } from "bun:test";
import { pageText } from "./page-text.ts";

const AT = new URL("https://docs.example.com/guide/");

function read(body: string): string | undefined {
  return pageText(body, "text/html; charset=utf-8", AT);
}

/** Generous for a slow machine. Each page here once took from ten seconds to many minutes. */
const SLOW_MS = 8000;

function timed(work: () => void): number {
  const from = performance.now();
  work();
  return performance.now() - from;
}

const attributes = Array.from({ length: 200_000 }, (_, at) => `a${String(at)}`).join(" ");
const formatting = Array.from({ length: 400 }, (_, at) => `<b id=${String(at)}>`).join("");

describe("pageText", () => {
  it("reads an ordinary page", () => {
    const page = `<title>Orders</title><script>no()</script>
      <h1>List  orders</h1><p>Send a <a href="../get">GET</a> request.</p>
      <pre>\n\n  GET /orders\n    page=2\n\n</pre><table><tr><td>id<td>name</table>`;
    expect(read(page)).toBe(
      "Orders\n\nList orders\n\nSend a GET (https://docs.example.com/get) request.\n\n" +
        "  GET /orders\n    page=2\n\nid name",
    );
  });

  it("reads a long flat page to its end, with characters split between pieces whole", () => {
    const paragraph = "<p>One &amp; two \u{1F600}<ul><li>three</ul>\r\n";
    const text = read(paragraph.repeat(20_000)) ?? "";
    expect(text.split("\n\n")).toEqual(
      Array.from({ length: 20_000 }, () => ["One & two \u{1F600}", "three"]).flat(),
    );
  });

  it.each([
    ["nested tags", "<div>".repeat(400_000)],
    ["one tag with endless attributes", `<a ${attributes}>`],
    ["formatting repeated in every paragraph", `<p>${formatting}${"<p>x".repeat(400_000)}`],
  ])("refuses a page built to hold up the server with %s", (_, page) => {
    const took = timed(() => {
      expect(() => read(page)).toThrow("too tangled");
    });
    expect(took).toBeLessThan(SLOW_MS);
  });

  it("reads a code sample with a long run of spaces in it", () => {
    const sample = `x${" ".repeat(400_000)}y`;
    const took = timed(() => {
      expect(read(`<pre>\n${sample} \n</pre>`)).toBe(sample);
    });
    expect(took).toBeLessThan(SLOW_MS);
  });
});
