// Changes to mcp.yaml, each committed as the person who made it (concept/mcp-servers.md#the-file).
import { isMap, parseDocument, type Document } from "yaml";
import { changeRepoFile } from "../model/change-repo.ts";
import type { NamedUsers } from "../access/named-users.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { MCP_FILE, parseMcpFile, serverNamed, serversIn, type McpServer } from "./file.ts";
import { changedUses, NEW_LIMITS } from "./policy.ts";
import type { McpSignIn, McpUsesChange } from "./schema.ts";

/** Edits the file and commits it as the person. The result is checked before it is written. */
async function changeFile(
  context: Context,
  message: (server: McpServer | undefined) => string,
  id: string,
  edit: (doc: Document, servers: readonly McpServer[]) => void,
): Promise<void> {
  await changeRepoFile(context, MCP_FILE, (before) => {
    const servers = serversIn(parseMcpFile(before ?? ""));
    const doc = parseDocument(before ?? "");
    edit(doc, servers);
    if (isMap(doc.contents)) {
      // A file whose last server went holds only {}, and the next one starts it afresh.
      doc.contents.flow = doc.contents.items.length === 0;
    }
    const text = printYaml(doc);
    const checked = parseMcpFile(text);
    if ("problems" in checked) {
      throw new CommandError("invalid_input", checked.problems.join(" "));
    }
    const server = [...checked.value, ...servers].find((each) => each.id === id);
    return { text, message: message(server), result: undefined };
  });
}

/** What adding or editing a server sets. Null clears an optional setting. */
export interface McpServerFields {
  readonly title?: string | undefined;
  readonly url?: string | undefined;
  readonly signIn?: McpSignIn | undefined;
  readonly scopes?: readonly string[] | null | undefined;
  readonly clientId?: string | null | undefined;
  readonly keyHeader?: string | null | undefined;
}

function setFields(doc: Document, id: string, fields: McpServerFields): void {
  const values = {
    title: fields.title?.trim(),
    url: fields.url?.trim(),
    sign_in: fields.signIn,
    scopes: fields.scopes?.length === 0 ? null : fields.scopes,
    client_id: fields.clientId,
    key_header: fields.keyHeader,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === null) {
      doc.deleteIn([id, key]);
    } else if (value !== undefined) {
      doc.setIn([id, key], value);
    }
  }
}

export async function addMcpServer(
  context: Context,
  id: string,
  fields: McpServerFields,
): Promise<void> {
  await changeFile(
    context,
    () => `Add MCP server "${fields.title ?? id}"`,
    id,
    (doc, servers) => {
      if (servers.some((each) => each.id === id)) {
        throw new CommandError("conflict", `There is already an MCP server ${id}.`);
      }
      setFields(doc, id, fields);
      doc.setIn([id, "reads"], NEW_LIMITS.reads);
      doc.setIn([id, "changes"], NEW_LIMITS.changes);
    },
  );
}

/** Settings that only one way of signing in uses go when the server stops signing in that way. */
function withoutUnused(fields: McpServerFields): McpServerFields {
  if (fields.signIn === undefined) {
    return fields;
  }
  return {
    ...fields,
    ...(fields.signIn === "person" ? {} : { scopes: null, clientId: null }),
    ...(fields.signIn === "key" ? {} : { keyHeader: null }),
  };
}

export async function editMcpServer(
  context: Context,
  id: string,
  fields: McpServerFields,
): Promise<void> {
  await changeFile(
    context,
    (server) => `Change MCP server "${server?.title ?? id}"`,
    id,
    (doc, servers) => {
      serverNamed(servers, id);
      setFields(doc, id, withoutUnused(fields));
    },
  );
}

export async function removeMcpServer(context: Context, id: string): Promise<void> {
  await changeFile(
    context,
    (server) => `Remove MCP server "${server?.title ?? id}"`,
    id,
    (doc, servers) => {
      serverNamed(servers, id);
      doc.deleteIn([id]);
    },
  );
}

/** Changes the workspace's limits on a server's tools. */
export async function limitMcpServer(
  context: Context,
  id: string,
  change: McpUsesChange,
): Promise<void> {
  await changeFile(
    context,
    (server) => `Change what tools of "${server?.title ?? id}" may do`,
    id,
    (doc, servers) => {
      const { reads, changes, tools } = changedUses(serverNamed(servers, id).limits, change);
      doc.setIn([id, "reads"], reads);
      doc.setIn([id, "changes"], changes);
      // One tool at a time, so the comments beside the others stay.
      for (const [tool, use] of Object.entries(change.tools ?? {})) {
        if (use === null) {
          // Deleting from a server with no such setting throws.
          if (doc.hasIn([id, "tools", tool])) {
            doc.deleteIn([id, "tools", tool]);
          }
        } else {
          doc.setIn([id, "tools", tool], use);
        }
      }
      if (Object.keys(tools).length === 0) {
        doc.deleteIn([id, "tools"]);
      }
    },
  );
}

/** Changes who may use a server. Null opens it to everyone. */
export async function shareMcpServer(
  context: Context,
  id: string,
  users: NamedUsers | null,
): Promise<void> {
  await changeFile(
    context,
    (server) => `Change who may use MCP server "${server?.title ?? id}"`,
    id,
    (doc, servers) => {
      const before = serverNamed(servers, id).users;
      if (users !== null) {
        doc.setIn([id, "users"], users);
      } else if (before !== undefined) {
        doc.deleteIn([id, "users"]);
      }
    },
  );
}
