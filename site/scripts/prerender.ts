// Writes the page's HTML into dist/index.html, in place of the empty root that Vite left there,
// and asks the browser to fetch the Latin font early, since the first screen needs it.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const SLOT = "<!--page-->";

const root = new URL("../", import.meta.url);
const indexPath = fileURLToPath(new URL("dist/index.html", root));
const server: unknown = await import(new URL("build/server/server.js", root).href);

function renderOf(module: unknown): () => string {
  if (typeof module === "object" && module !== null && "render" in module) {
    const { render } = module;
    if (typeof render === "function") {
      return () => String(render());
    }
  }
  throw new Error("build/server/server.js has no render function.");
}

async function fontPreload(): Promise<string> {
  const assets = await readdir(fileURLToPath(new URL("dist/assets/", root)));
  const font = assets.find((name) => /^plus-jakarta-sans-latin-wght-normal-.*\.woff2$/.test(name));
  if (font === undefined) {
    throw new Error("dist/assets has no Latin Plus Jakarta Sans font.");
  }
  return `<link rel="preload" href="/assets/${font}" as="font" type="font/woff2" crossorigin>\n  </head>`;
}

const template = await readFile(indexPath, "utf8");
if (!template.includes(SLOT)) {
  throw new Error(`dist/index.html has no ${SLOT} slot.`);
}
const page = template.replace(SLOT, renderOf(server)()).replace("</head>", await fontPreload());
await writeFile(indexPath, page);
process.stdout.write("Drew the page into dist/index.html.\n");
