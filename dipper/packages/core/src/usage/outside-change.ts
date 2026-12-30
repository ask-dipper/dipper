// A change in another tool, as the log gives it back. Browser code imports this, so it reaches nothing.
import Type, { type Static } from "typebox";

/**
 * One change made through a connection or an MCP server's tool. `unknown` is one the tool never answered, so it
 * may or may not have happened. It is what every change is until its answer is kept.
 */
export const OutsideChange = Type.Object({
  id: Type.String(),
  at: Type.String(),
  person: Type.String({ description: "Whom it was made as." }),
  function: Type.Union([Type.String(), Type.Null()], {
    description: "Null for an MCP server's tool the chat or the CLI called by itself.",
  }),
  connection: Type.String({ description: "The connection's ID, or the MCP server's." }),
  service: Type.Enum(["connection", "mcp"]),
  request: Type.Union([Type.String(), Type.Null()], {
    description:
      "What was sent, shortened, with contact details left out. With someone's own sign-in, which tool it was, and not what was sent. Null after a year, when only the fact is kept.",
  }),
  state: Type.Enum(["done", "failed", "unknown"]),
  status: Type.Union([Type.Number(), Type.Null()]),
  answer: Type.Union([Type.String(), Type.Null()], {
    description:
      "The start of what the tool said, with contact details left out. Null with someone's own sign-in.",
  }),
});
export type OutsideChange = Static<typeof OutsideChange>;
