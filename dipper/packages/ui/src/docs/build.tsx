// Build the public site separately from the signed-in app. No client configuration,
// server, workspace data or command catalog is needed to read the output.
import { copyFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { guidePages } from "@dipper/core";
import tailwindcss from "@tailwindcss/vite";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { navigation, publicArticles, Site } from "./site.tsx";

const articles = publicArticles(await guidePages());
const outDir = "docs/dist";
const assets = await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  base: "./",
  plugins: [tailwindcss()],
  define: {
    __ARTICLES__: JSON.stringify(articles),
    __START__: JSON.stringify(navigation[0]),
  },
  build: {
    outDir,
    rolldownOptions: {
      input: fileURLToPath(new URL("./main.ts", import.meta.url)),
      // Use the shared search and keyboard helpers without the signed-in app's
      // command schemas or the routes built for its G-key shortcuts.
      treeshake: {
        moduleSideEffects: [
          { test: /\/core\/src\/browser\.ts$/u, sideEffects: false },
          { test: /\/client\/navigation\/go-keys\.ts$/u, sideEffects: false },
        ],
      },
    },
  },
});
if (!("output" in assets)) {
  throw new Error("Expected one docs bundle.");
}
const script = assets.output.find((file) => file.type === "chunk" && file.isEntry);
const stylesheet = assets.output.find((file) => file.fileName.endsWith(".css"));
if (!script || !stylesheet) {
  throw new Error("Missing docs script or stylesheet.");
}
await copyFile("public/favicon.ico", `${outDir}/favicon.ico`);
for (const { name, title, url } of articles) {
  const html = renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${title} · Dipper Docs`}</title>
        <link rel="icon" href="favicon.ico" />
        <link rel="stylesheet" href={stylesheet.fileName} />
        <script type="module" src={script.fileName} />
      </head>
      <body>
        <Site articles={articles} name={name} />
      </body>
    </html>,
  );
  await writeFile(`${outDir}/${url}`, `<!doctype html>${html}`);
}
