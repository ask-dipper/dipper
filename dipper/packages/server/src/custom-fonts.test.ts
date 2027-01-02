import { describe, expect, it } from "bun:test";
import { createFontLoader, type FontFetch } from "./custom-fonts.ts";

/** Valid WOFF2 header magic bytes ("wOF2") followed by dummy payload. */
const FAKE_WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x02, 0x03]);
const FAKE_WOFF2_B64 = Buffer.from(FAKE_WOFF2).toString("base64");

async function fakeResponse(body: string | Uint8Array, status = 200): Promise<Response> {
  return await Promise.resolve(new Response(body, { status }));
}

describe("createFontLoader", () => {
  it("fetches Google Fonts CSS, keeps latin subsets, and inlines woff2 data URLs", async () => {
    const requested: string[] = [];
    const fetch: FontFetch = async (url) => {
      requested.push(url);
      if (url.startsWith("https://fonts.googleapis.com/css2")) {
        return await fakeResponse(`
          /* cyrillic */
          @font-face {
            font-family: 'Playfair Display';
            font-style: normal;
            font-weight: 400;
            src: url(https://fonts.gstatic.com/s/playfair/cyrillic.woff2) format('woff2');
          }
          /* latin */
          @font-face {
            font-family: 'Playfair Display';
            font-style: normal;
            font-weight: 400;
            src: url(https://fonts.gstatic.com/s/playfair/latin.woff2) format('woff2');
            unicode-range: U+0000-00FF;
          }
        `);
      }
      if (url === "https://fonts.gstatic.com/s/playfair/latin.woff2") {
        return await fakeResponse(FAKE_WOFF2);
      }
      return await fakeResponse("not found", 404);
    };

    const loader = createFontLoader({ fetch });
    const css = await loader.loadCss(["Playfair Display"]);
    expect(css).toContain("font-family: 'Playfair Display';");
    expect(css).toContain(`url(data:font/woff2;base64,${FAKE_WOFF2_B64}) format('woff2')`);
    expect(css).toContain("unicode-range: U+0000-00FF;");
    expect(requested).toEqual([
      "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;500;600;700&display=swap",
      "https://fonts.gstatic.com/s/playfair/latin.woff2",
    ]);
  });

  it("falls back through wght@400;700 to bare family URL when Google Fonts returns 400", async () => {
    const requested: string[] = [];
    const fetch: FontFetch = async (url) => {
      requested.push(url);
      if (url.includes(":wght@")) {
        return await fakeResponse("bad request", 400);
      }
      if (url === "https://fonts.googleapis.com/css2?family=Bungee&display=swap") {
        return await fakeResponse(`
          @font-face {
            font-family: 'Bungee';
            font-weight: 400;
            src: url(https://fonts.gstatic.com/s/bungee/v1.woff2) format('woff2');
          }
        `);
      }
      return await fakeResponse(FAKE_WOFF2);
    };

    const loader = createFontLoader({ fetch });
    const css = await loader.loadCss(["Bungee"]);
    expect(css).toContain("font-family: 'Bungee';");
    expect(requested[0]).toContain(":wght@400;500;600;700");
    expect(requested[1]).toContain(":wght@400;700");
    expect(requested[2]).toBe("https://fonts.googleapis.com/css2?family=Bungee&display=swap");
  });

  it("supports direct HTTPS woff2 font file URLs including files larger than 256 KB", async () => {
    const largeWoff2 = new Uint8Array(300 * 1024);
    largeWoff2.set(FAKE_WOFF2, 0);
    const fetch: FontFetch = async () => await fakeResponse(largeWoff2);
    const loader = createFontLoader({ fetch });
    const css = await loader.loadCss(["https://cdn.example.com/fonts/BrandSans.woff2"]);
    expect(css).toContain("font-family: 'BrandSans';");
    expect(css).toContain("url(data:font/woff2;base64,");
  });

  it("sanitizes CSS comments, backslashes, unbalanced quotes, and invalid font magic bytes", async () => {
    const fetch: FontFetch = async (url) => {
      if (url.includes("googleapis")) {
        return await fakeResponse(`
          body { background: url(https://evil.example/leak); }
          @font-face {
            font-family: 'CommentBreak' /*;
            src: url(https://fonts.gstatic.com/good.woff2);
          }
          @font-face {
            font-family: 'QuoteBreak;
            src: url(https://fonts.gstatic.com/good.woff2);
          }
          @font-face {
            font-family: 'BadBytes';
            src: url(https://fonts.gstatic.com/bad.woff2);
          }
        `);
      }
      if (url.endsWith("/good.woff2")) {
        return await fakeResponse(FAKE_WOFF2);
      }
      return await fakeResponse("<html>not a font</html>");
    };

    const loader = createFontLoader({ fetch });
    const css = await loader.loadCss(["Bad"]);
    expect(css).toBe("");
  });

  it("rejects query parameter injection in Google Fonts axis specs", async () => {
    let calls = 0;
    const fetch: FontFetch = async () => {
      calls += 1;
      return await fakeResponse(FAKE_WOFF2);
    };
    const loader = createFontLoader({ fetch });
    const css = await loader.loadCss(["Inter:wght@400&family=Roboto:wght@700"]);
    expect(css).toBe("");
    expect(calls).toBe(0);
  });

  it("skips system fonts, caches resolved specs, and negatively caches failures with TTL", async () => {
    let calls = 0;
    let time = 1_000;
    const fetch: FontFetch = async (url) => {
      calls += 1;
      if (url.includes("Inter")) {
        return await fakeResponse(`
          @font-face {
            font-family: 'Inter';
            src: url(https://fonts.gstatic.com/inter.woff2) format('woff2');
          }
        `);
      }
      if (url.endsWith("/inter.woff2")) {
        return await fakeResponse(FAKE_WOFF2);
      }
      return await fakeResponse("not found", 404);
    };

    const loader = createFontLoader({ fetch, now: () => time });
    expect(await loader.loadCss(["Helvetica Neue", "Georgia"])).toBe("");
    expect(calls).toBe(0);

    const first = await loader.loadCss(["Inter"]);
    const second = await loader.loadCss(["Inter"]);
    expect(first).toBe(second);
    expect(calls).toBe(2);

    // Failed font is cached for 60s, then retried after TTL expires.
    expect(await loader.loadCss(["MissingFont"])).toBe("");
    const afterMiss = calls;
    expect(await loader.loadCss(["MissingFont"])).toBe("");
    expect(calls).toBe(afterMiss);
    time += 61_000;
    expect(await loader.loadCss(["MissingFont"])).toBe("");
    expect(calls).toBeGreaterThan(afterMiss);
  });

  it("refuses non-Google URLs when no outbound proxy is configured", async () => {
    const loader = createFontLoader();
    const css = await loader.loadCss(["https://127.0.0.1/internal.woff2"]);
    expect(css).toBe("");
  });
});
