// Serves the browser app: Vite in middleware mode while developing, or the built files.
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import { reportError } from "./telemetry/log.ts";

/** The browser app's package, a sibling of this one in every checkout. */
const UI_DIR = fileURLToPath(new URL("../../ui/", import.meta.url));
const DIST_DIR = fileURLToPath(new URL("../../ui/dist", import.meta.url));

/**
 * With a developer's server, Vite serves the app and sends its reloads through that server, so
 * two of them on one machine don't compete for Vite's own reload port.
 */
export async function mountClient(app: Express, devServer?: Server): Promise<void> {
  if (devServer !== undefined) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      root: UI_DIR,
      appType: "spa",
      server: { middlewareMode: true, hmr: { server: devServer } },
    });
    app.use(vite.middlewares);
    devServer.once("close", () => {
      void vite.close().catch((error: unknown) => {
        reportError("vite_close_failed", error);
      });
    });
    return;
  }
  app.use(express.static(DIST_DIR));
  // Every page is the same single-page app, which reads the path itself.
  app.get("/{*path}", (_request, response) => {
    response.sendFile("index.html", { root: DIST_DIR });
  });
}
