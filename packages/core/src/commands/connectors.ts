import { defineCommand } from "../command.ts";
import { getConnector } from "../discover/connectors.ts";
import { ConnectorView } from "../discover/connector-schema.ts";
import { ItemKey } from "../discover/share-schema.ts";
export const connectorsCommands = [
  defineCommand({
    role: "viewer",
    mcp: false,
    effects: "read",
    name: "connector.get",
    description:
      "Shows one Discover connector’s sources, key presence, schedules, owners and dependencies. A source may be loading even if nothing reads it.",
    guidance:
      "Use catalogue.list to find the connector. Only a developer can use source.key.form, source.add or source.remove. Keep credentials out of chat. Turning off a source keeps its data and key. Confirm first.",
    input: ItemKey,
    output: ConnectorView,
    run: async ({ id }, ctx) => ({ result: await getConnector(ctx, id) }),
  }),
];
