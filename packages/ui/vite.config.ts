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
              // Pages load on their own (src/client/routes.tsx). The Lucide icons two or more
              // of them share go in one file, not a file each, so the first page asks for a few
              // files rather than dozens. NamedIcon still fetches an icon by name on its own.
              groups: [
                {
                  name: "icons",
                  test: /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
                  minShareCount: 2,
                },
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
