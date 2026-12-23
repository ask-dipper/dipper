// The pictures beside MCP servers' names in Settings (concept/mcp-servers.md#icons), sent from
// Dipper's own address so a person's browser never contacts the server.
import { mcpIconOf, type Config, type McpServers } from "@dipper/core";
import { Router, type Request } from "express";
import { isInteractive, refuseNobody, type RequestPerson } from "./person.ts";

export function mcpIconRoutes(
  { repoDir }: Pick<Config, "repoDir">,
  {
    mcp,
    whoIs,
    signsIn,
  }: {
    readonly mcp: McpServers;
    readonly whoIs: (request: Request) => Promise<RequestPerson | undefined>;
    readonly signsIn: boolean;
  },
): Router {
  const router = Router();
  router.get("/api/mcp/icons/:id", async (request, response) => {
    if (!isInteractive(await whoIs(request))) {
      refuseNobody(response, signsIn);
      return;
    }
    const icon = await mcpIconOf(mcp, repoDir, request.params.id);
    // The picture isn't private, and Settings would otherwise fetch each one on every visit.
    response.setHeader("cache-control", "private, max-age=3600");
    if (icon === undefined) {
      response.status(404).end();
      return;
    }
    response
      .set({
        "content-type": icon.mimeType,
        // An SVG can hold a script. As a picture it never runs, and opened by itself this stops it.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      })
      .send(Buffer.from(icon.bytes));
  });
  return router;
}
