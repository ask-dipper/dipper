// The page that describes Dipper to MCP servers' providers (concept/mcp-servers.md#signing-in).
// Some, such as Shopify, take a new app only by the address of such a page. It holds nothing
// private, and only a workspace at a public https address has one.
import { clientDocument, MCP_CLIENT_PATH, type Config } from "@dipper/core";
import { Router } from "express";

export function mcpClientRoutes({ publicUrl }: Pick<Config, "publicUrl">): Router {
  const router = Router();
  if (publicUrl?.startsWith("https://") === true) {
    router.get(MCP_CLIENT_PATH, (_request, response) => {
      response.setHeader("cache-control", "public, max-age=300");
      response.json(clientDocument(publicUrl));
    });
  }
  return router;
}
