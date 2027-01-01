// The parts of ai.settings.get and connection.list that the CLI reads to say where a key goes before a
// person types it. Kept loose, as in catalog.ts, so a newer server's extra fields don't matter.
import Type from "typebox";
import { AiProvider } from "../ai/schemas.ts";
import { McpServerView } from "../mcp/schema.ts";

export const AiKeyOwners = Type.Object({
  providers: Type.Array(Type.Pick(AiProvider, ["id", "name", "baseUrl", "keyless", "keysUrl"])),
});

export const McpSecretOwners = Type.Object({
  servers: Type.Array(Type.Pick(McpServerView, ["id", "title", "url", "signIn", "setup"])),
});
