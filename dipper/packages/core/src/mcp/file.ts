// mcp.yaml in the client repo: the MCP servers the chat can use and the workspace's limits on their
// tools (concept/mcp-servers.md). It holds no key, secret, or sign-in.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import { checkYaml, withProblems, type Checked } from "../parse.ts";
import { checkRepoFile } from "../repo/files.ts";
import { NEW_LIMITS } from "./policy.ts";
import { McpSignIn, McpUse, type McpUses, ONE_LINE } from "./schema.ts";

export const MCP_FILE = "mcp.yaml";

const ServerEntry = Type.Object(
  {
    title: Type.String({ pattern: ONE_LINE, maxLength: 60 }),
    url: Type.String({ minLength: 1, maxLength: 500 }),
    sign_in: McpSignIn,
    scopes: Type.Optional(Type.Array(Type.String({ pattern: "^\\S+$" }), { maxItems: 100 })),
    client_id: Type.Optional(Type.String({ pattern: "^\\S+$", maxLength: 500 })),
    key_header: Type.Optional(Type.String({ pattern: "^[A-Za-z][A-Za-z0-9-]{0,60}$" })),
    reads: Type.Optional(McpUse),
    changes: Type.Optional(McpUse),
    tools: Type.Optional(Type.Record(Type.String({ minLength: 1 }), McpUse)),
  },
  { additionalProperties: false },
);
type ServerEntry = Static<typeof ServerEntry>;

const ServersFile = Type.Record(Type.String({ pattern: "^[a-z][a-z0-9-]{0,39}$" }), ServerEntry, {
  additionalProperties: false,
});

/** One server, as mcp.yaml describes it. */
export interface McpServer {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly signIn: McpSignIn;
  readonly scopes: readonly string[];
  /** The OAuth client an admin registered with the provider, where it takes no new apps itself. */
  readonly clientId?: string | undefined;
  /** The header a shared key goes in. Unset, it goes in Authorization as a bearer token. */
  readonly keyHeader?: string | undefined;
  readonly limits: McpUses;
}

/** Where a call to the server goes and as whom. A person's yes holds only while it stays the same. */
export const whereOf = ({ url, signIn }: McpServer): string => JSON.stringify([url, signIn]);

/** What is wrong with the address, if anything. A key or a sign-in only ever goes over https. */
function addressProblem(address: string): string | undefined {
  // A parser drops line breaks, so the address people see could differ from the one called.
  if (!/^[\x21-\x7e]+$/u.test(address)) {
    return "The address can hold only plain letters, digits, and signs, with no spaces.";
  }
  const url = URL.parse(address);
  if (url?.protocol !== "https:") {
    return `${address} isn't an https address.`;
  }
  return url.username !== "" || url.password !== "" || url.hash !== ""
    ? "The address can't hold a name, a password, or a #."
    : undefined;
}

// Headers the transport sets itself, or that would change where or how a request goes.
const TAKEN_HEADER =
  /^(?:host|cookie|connection|content-.*|accept|origin|transfer-encoding|proxy-.*|mcp-.*)$/iu;

function entryProblems(id: string, entry: ServerEntry): string[] {
  const { url, sign_in, client_id, scopes, key_header } = entry;
  return [
    addressProblem(url),
    sign_in !== "person" && (client_id !== undefined || scopes !== undefined)
      ? "client_id and scopes are only for sign_in: person."
      : undefined,
    sign_in !== "key" && key_header !== undefined
      ? "key_header is only for sign_in: key."
      : undefined,
    key_header !== undefined && TAKEN_HEADER.test(key_header)
      ? `A key can't go in the ${key_header} header.`
      : undefined,
  ].flatMap((problem) => (problem === undefined ? [] : [`${id}: ${problem}`]));
}

function serverOf(id: string, entry: ServerEntry): McpServer {
  return {
    id,
    title: entry.title,
    url: entry.url,
    signIn: entry.sign_in,
    scopes: entry.scopes ?? [],
    clientId: entry.client_id,
    keyHeader: entry.key_header,
    limits: {
      reads: entry.reads ?? NEW_LIMITS.reads,
      changes: entry.changes ?? NEW_LIMITS.changes,
      tools: entry.tools ?? {},
    },
  };
}

export function parseMcpFile(text: string): Checked<McpServer[]> {
  const checked = withProblems(checkYaml(ServersFile, text, {}), (file) =>
    Object.entries(file).flatMap(([id, entry]) => entryProblems(id, entry)),
  );
  return "problems" in checked
    ? checked
    : { value: Object.entries(checked.value).map(([id, entry]) => serverOf(id, entry)) };
}

export function serversIn(checked: Checked<McpServer[]> | undefined): McpServer[] {
  if (checked !== undefined && "problems" in checked) {
    throw new CommandError("invalid_file", `Fix ${MCP_FILE} first. ${checked.problems.join(" ")}`);
  }
  return checked?.value ?? [];
}

/** The workspace's MCP servers, in the file's order. Throws invalid_file when it is broken. */
export async function readMcpServers(repoDir: string): Promise<McpServer[]> {
  return serversIn(await checkRepoFile(repoDir, MCP_FILE, parseMcpFile));
}

export function serverNamed(servers: readonly McpServer[], id: string): McpServer {
  const server = servers.find((each) => each.id === id);
  if (server === undefined) {
    throw new CommandError("not_found", `There is no MCP server ${id}.`);
  }
  return server;
}
