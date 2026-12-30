import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // Every file stays a file. The security headers allow fonts and images only from the site
    // itself, so an asset inlined as a data: URL would be blocked.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
});
