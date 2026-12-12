import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, test } from "bun:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));

test("builds the MCP iframe as standalone HTML without the web app", async () => {
  const bundles = await build({ root, mode: "mcp", logLevel: "error", build: { write: false } });
  const output = "output" in bundles ? bundles.output : [];
  const view = output.find((file) => file.fileName === "view.html");
  expect(output.map((file) => file.fileName)).toEqual(["view.html"]);
  expect(view?.type).toBe("asset");
  const html = view?.type === "asset" ? view.source : undefined;
  expect(typeof html).toBe("string");
  const markup = String(html).replaceAll(
    /<(script|style)\b([^>]*)>[\s\S]*?<\/\1>/gu,
    "<$1$2></$1>",
  );
  expect(markup).toContain('<div id="view"></div>');
  expect(markup).toMatch(/<script type="module"[^>]*><\/script>/u);
  expect(markup).toMatch(/<style[^>]*><\/style>/u);
  expect(markup).not.toMatch(/ src=|<link/u);
  expect(String(html).includes("/api/chat/conversations")).toBe(false);
}, 30_000);
