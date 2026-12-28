// Someone who may look after the workspace's routines, and an MCP server they sign in to as themselves.
import type { McpServerView, Whoami } from "@dipper/core/browser";

export const KEEPER: Whoami = {
  email: "sam@acme.com",
  role: "developer",
  admin: false,
  support: false,
  groups: ["everyone", "finance"],
  scopes: ["pii"],
  fluency: "plain",
  admins: ["lee@acme.com"],
  connection: { surface: "web", write: true },
};

const USES = { reads: "allow", changes: "ask", tools: {} } as const;

export const signInServer = (id: string, title: string): McpServerView => ({
  id,
  title,
  url: `https://mcp.example.com/${id}`,
  signIn: "person",
  limits: USES,
  mine: USES,
  status: { state: "ready" },
});
