import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig(({ mode }) => {
  const plugins = [react(), tailwindcss()];
  if (mode !== "mcp") {
    return {
      plugins,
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
