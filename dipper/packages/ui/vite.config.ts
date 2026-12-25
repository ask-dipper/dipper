import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type Rolldown } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { pageStartScript } from "./src/client/browser/page-start.ts";

/** A chunk's files and those of everything it imports: styles and code the browser needs for it. */
function filesOf(bundle: Rolldown.OutputBundle, name: string, found = new Set<string>()) {
  const chunk = bundle[name];
  if (chunk?.type !== "chunk" || found.has(name)) {
    return found;
  }
  found.add(name);
  for (const style of chunk.viteMetadata?.importedCss ?? []) {
    found.add(style);
  }
  for (const imported of chunk.imports) {
    filesOf(bundle, imported, found);
  }
  return found;
}

/** The files a page's module needs besides the web app's own. A module that's gone fails the build. */
function pageFiles(bundle: Rolldown.OutputBundle, module: string, own: ReadonlySet<string>) {
  const page = Object.values(bundle).find(
    (file) =>
      file.type === "chunk" &&
      file.facadeModuleId?.endsWith(`/src/client/pages/${module}`) === true,
  );
  if (page === undefined) {
    throw new Error(`page-start.ts names ${module}, which is no page's module.`);
  }
  return [...filesOf(bundle, page.fileName)].filter((file) => !own.has(file));
}

/** Puts page-start.ts's script in index.html. While developing, Vite serves the code itself. */
function pageStart(): Plugin {
  return {
    name: "dipper:page-start",
    transformIndexHtml(html, { bundle, chunk, path }) {
      // Storybook builds with this config too, and its page has stories instead of pages.
      if (path.endsWith("/iframe.html")) {
        return html;
      }
      const own = bundle && chunk ? filesOf(bundle, chunk.fileName) : new Set<string>();
      const script = pageStartScript((modules) =>
        bundle === undefined
          ? []
          : modules.flatMap((module) => pageFiles(bundle, module, own)).map((file) => `/${file}`),
      );
      // A script after the styles would wait for them.
      return html.replace("</title>", (title) => `${title}\n    <script>${script}</script>`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const plugins = [react(), tailwindcss()];
  if (mode !== "mcp") {
    return {
      plugins: [...plugins, pageStart()],
      build: {
        // Release startup checks every emitted chunk, including routes loaded on demand.
        manifest: true,
        rolldownOptions: {
          output: {
            codeSplitting: {
              // Group the static imports of the browser entry. Otherwise every combination
              // of pages sharing a widget adds another request before the first page draws.
              // Keep the libraries apart so changing a page can reuse them on the next visit.
              groups: [
                {
                  name: "react",
                  tags: ["$initial"],
                  test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                },
                // Share icons across lazy pages too. NamedIcon can still fetch one by name.
                {
                  name: "icons",
                  test: /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
                  minShareCount: 2,
                },
                { name: "deps", tags: ["$initial"], test: /[\\/]node_modules[\\/]/ },
                { name: "startup", tags: ["$initial"], minShareCount: 2 },
              ],
            },
          },
        },
      },
    };
  }
  // MCP hosts load one self-contained document in a sandbox that cannot fetch assets.
  return {
    plugins: [...plugins, viteSingleFile()],
    publicDir: false,
    build: { emptyOutDir: false, rolldownOptions: { input: "view.html" } },
  };
});
