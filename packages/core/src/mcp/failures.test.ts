// What an error passes on of a server's own words.
import { ProtocolError } from "@modelcontextprotocol/client";
import { expect, it } from "bun:test";
import type { McpServer } from "./file.ts";
import { failureOf } from "./failures.ts";
import { NEW_LIMITS } from "./policy.ts";

const DESK: McpServer = {
  id: "helpdesk",
  title: "Helpdesk",
  url: "https://mcp.helpdesk.example/mcp",
  signIn: "none",
  scopes: [],
  limits: NEW_LIMITS,
};

it("masks a long reason before shortening it, so no half of a contact is left", () => {
  const reason = `${"a ".repeat(240)}jane.customer@shopper.example wrote`;
  const { message } = failureOf(DESK, new ProtocolError(-32_000, reason));
  expect(message).toContain("[email]");
  expect(message).not.toContain("jane");
});

it("passes a short reason on as it is, for the result's own masking", () => {
  const { message } = failureOf(DESK, new ProtocolError(-32_000, "No ticket for sam@acme.com"));
  expect(message).toBe("Helpdesk answered: No ticket for sam@acme.com");
});
