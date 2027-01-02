// The local MCP: the same tools over stdio, for an agent on this machine such as Claude Code or
// Cursor (concept/external-mcp.md#local-mcp). `dipper mcp` starts it. There is no sign-in: like the
// CLI's --as, whoever runs the process says who it acts as, and access.yaml decides what they may
// run. Nothing but JSON-RPC goes to the output, so failures go to logError.
import type { Readable, Writable } from "node:stream";
import type { Config, ContextOptions, McpProfile, Stores } from "@dipper/core";
import {
  isJSONRPCNotification,
  isJSONRPCRequest,
  type JSONRPCMessage,
} from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { serverForStdio } from "./server.ts";
import type { McpPerson } from "./tools.ts";

/** Who a local connection acts as, and what it is offered. */
interface LocalConnection {
  readonly email: string;
  /** "read" for a connection that changes nothing. */
  readonly scope: "read" | "write";
  readonly profile: McpProfile;
}

/** What a local connection uses besides its config and who it acts as. */
interface LocalOptions {
  /** Where JSON-RPC is read from and written to: the process's stdin and stdout. */
  readonly input: Readable;
  readonly output: Writable;
  /** Where each command call is recorded as a usage event. */
  readonly stores?: Stores | undefined;
  /** The scheduled passes and the database update, for the commands that run the stack itself. */
  readonly operations?: Pick<ContextOptions, "schedule" | "migrateStores"> | undefined;
  /** Hears about draft files the draft list skipped. */
  readonly report: (error: unknown) => void;
  /** Hears about the server's own failures and messages it couldn't read. */
  readonly logError: (error: Error) => void;
}

/** A running local connection. */
interface LocalMcp {
  /** Settles once the host has closed its end and its requests have finished, or after close. */
  readonly closed: Promise<void>;
  readonly close: () => Promise<void>;
}

/** The SDK's transport drops the requests under way when the input ends. This answers them first. */
class PatientTransport extends StdioServerTransport {
  private readonly underWay = new Set<unknown>();
  private readonly settled = Promise.withResolvers<undefined>();
  private readonly ended = Promise.withResolvers<undefined>();
  private closing = false;
  readonly closed: Promise<void> = this.ended.promise;

  constructor(input: Readable, output: Writable) {
    super(input, output);
    // A host that went away can't read its answers.
    output.once("error", () => {
      this.stopWaiting();
    });
  }

  override async start(): Promise<void> {
    const deliver = this.onmessage;
    this.onmessage = (message) => {
      // A subscription stays open until the connection closes, so nothing waits for it.
      if (isJSONRPCRequest(message) && message.method !== "subscriptions/listen") {
        this.underWay.add(message.id);
      } else if (isJSONRPCNotification(message) && message.method === "notifications/cancelled") {
        this.underWay.delete(message.params?.["requestId"]);
      }
      deliver?.(message);
    };
    return super.start();
  }

  override async send(message: JSONRPCMessage): Promise<void> {
    try {
      await super.send(message);
    } finally {
      if (!("method" in message)) {
        this.underWay.delete(message.id);
        this.settle();
      }
    }
  }

  /** The SDK calls this when the input ends. */
  override async close(): Promise<void> {
    this.closing = true;
    this.settle();
    await this.settled.promise;
    await super.close();
    this.ended.resolve(undefined);
  }

  /** Lets close go ahead without the requests under way. */
  stopWaiting(): void {
    this.settled.resolve(undefined);
  }

  private settle(): void {
    if (this.closing && this.underWay.size === 0) {
      this.stopWaiting();
    }
  }
}

/**
 * Serves the MCP tools over stdio as one person until the host closes the input, then lets the
 * requests under way finish, as the remote bridge does (../../cli/src/remote/mcp.ts). The person's
 * context is built again for each call, so a change to access.yaml applies to the next one, as on
 * /mcp. The skill prompts listed are those the person could run when the host connected, but
 * fetching one checks their access again.
 */
export function localMcp(
  config: Config,
  { email, scope, profile }: LocalConnection,
  { input, output, stores, operations, report, logError }: LocalOptions,
): LocalMcp {
  const person: McpPerson = { email, scope, via: "local", profile };
  const transport = new PatientTransport(input, output);
  const options = async () => Promise.resolve({ ...operations, stores, report });
  const handle = serveStdio(serverForStdio({ config, person, options, logError }), {
    transport,
    onerror: logError,
  });
  return {
    closed: transport.closed,
    close: async () => {
      transport.stopWaiting();
      await handle.close();
    },
  };
}
