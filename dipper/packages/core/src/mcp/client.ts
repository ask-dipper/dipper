// Talks to one MCP server for one call: connects, asks, and lets go. The rest of Dipper sees only
// checked tools and plain text (concept/mcp-servers.md#calling-a-tool).
import {
  type AuthProvider,
  type CallToolResult,
  Client,
  type FetchLike,
  StreamableHTTPClientTransport,
  type Tool,
} from "@modelcontextprotocol/client";
import { Value } from "typebox/value";
import { version } from "../version.ts";
import type { McpServer } from "./file.ts";
import type { McpSelf } from "./icon.ts";
import { parsedJson } from "../json.ts";
import { type McpToolKind, McpToolName } from "./schema.ts";

/** A tool as its server describes it. The words are the server's, so they are untrusted. */
export interface McpTool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly kind: McpToolKind;
  readonly inputSchema: unknown;
}

/** How to reach a server: its address, and what proves who is asking. */
export interface McpConnection {
  readonly server: McpServer;
  readonly fetch: FetchLike;
  readonly auth?: AuthProvider | undefined;
  /** Headers that hold a shared key, for a server that wants one elsewhere than Authorization. */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** Hears what the server says of itself once it connects. */
  readonly heard?: (self: McpSelf) => void;
}

export interface CallLimits {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}

const rejectedAt = async (signal: AbortSignal): Promise<never> =>
  new Promise((_resolve, reject) => {
    const stop = () => {
      reject(new Error("The server's answer took too long, or nobody waits for it any more."));
    };
    if (signal.aborted) {
      stop();
    }
    signal.addEventListener("abort", stop, { once: true });
  });

async function connected<T>(
  { server, fetch, auth, headers, heard }: McpConnection,
  { timeoutMs, signal }: CallLimits,
  work: (client: Client, options: { timeout: number; signal?: AbortSignal }) => Promise<T>,
): Promise<T> {
  const client = new Client({ name: "dipper", version });
  // The library limits only the requests it waits for, not what it sends between them. This holds
  // for connecting and asking together.
  const until = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  const limited: FetchLike = async (url, init) =>
    fetch(url, {
      ...init,
      signal: AbortSignal.any([until, ...(init?.signal ? [init.signal] : [])]),
    });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    fetch: limited,
    ...(auth === undefined ? {} : { authProvider: auth }),
    ...(headers === undefined ? {} : { requestInit: { headers: { ...headers } } }),
    onInsufficientScope: "throw",
  });
  const options = { timeout: timeoutMs, ...(signal === undefined ? {} : { signal }) };
  const run = async (): Promise<T> => {
    await client.connect(transport, options);
    heard?.(client.getServerVersion() ?? {});
    return work(client, options);
  };
  try {
    // An answer sent as a stream can stall without its request ever failing, so this stops too.
    return await Promise.race([run(), rejectedAt(until)]);
  } finally {
    await client.close();
  }
}

function toolOf(tool: Tool): McpTool {
  const title = tool.title ?? tool.annotations?.title;
  return {
    name: tool.name,
    ...(title === undefined ? {} : { title }),
    description: tool.description ?? "",
    kind: tool.annotations?.readOnlyHint === true ? "reads" : "changes",
    inputSchema: tool.inputSchema,
  };
}

/** What the server says of itself. Some say it to anyone, and others only to someone signed in. */
export async function selfOf(
  connection: McpConnection,
  limits: CallLimits,
): Promise<McpSelf | undefined> {
  return connected(connection, limits, async (client) =>
    Promise.resolve(client.getServerVersion()),
  );
}

export async function listTools(connection: McpConnection, limits: CallLimits): Promise<McpTool[]> {
  return connected(connection, limits, async (client, options) => {
    const { tools } = await client.listTools(undefined, options);
    // The question before a call shows the tool's name, so one that could read as a sentence is left out.
    return tools.filter(({ name }) => Value.Check(McpToolName, name)).map(toolOf);
  });
}

/** What a tool answered, as text. */
export interface McpAnswer {
  readonly text: string;
  /** The data it gave beside its text, for a function to read. */
  readonly data?: unknown;
  /** The tool says it failed, and the text says why. */
  readonly failed: boolean;
}

type Block = CallToolResult["content"][number];

function blockText(block: Block): string {
  switch (block.type) {
    case "text":
      return block.text;
    case "resource":
      return "text" in block.resource
        ? block.resource.text
        : `[A file Dipper can't show: ${block.resource.uri}]`;
    case "resource_link":
      return `[${block.title ?? block.name}: ${block.uri}]`;
    case "image":
    case "audio":
      return `[An ${block.type === "image" ? "image" : "audio clip"} Dipper can't show]`;
  }
}

/** The data beside the text, unless the text already is that data, as the protocol suggests. */
function dataBeside({ content, structuredContent }: CallToolResult): string[] {
  const said = content.some(
    (block) => block.type === "text" && Value.Equal(parsedJson(block.text), structuredContent),
  );
  return structuredContent === undefined || said ? [] : [JSON.stringify(structuredContent)];
}

function answerOf(result: CallToolResult): McpAnswer {
  const text = [...result.content.map(blockText), ...dataBeside(result)].join("\n\n");
  return { text, data: result.structuredContent, failed: result.isError === true };
}

export async function callTool(
  connection: McpConnection,
  call: { readonly tool: string; readonly arguments: Readonly<Record<string, unknown>> },
  limits: CallLimits,
): Promise<McpAnswer> {
  return connected(connection, limits, async (client, options) =>
    answerOf(await client.callTool({ name: call.tool, arguments: { ...call.arguments } }, options)),
  );
}
