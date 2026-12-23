// The context a command from the web runs in. The main thread and the read workers
// (read-worker.ts) build it here, so a read sees the same whichever of them answers it.
import {
  contextFor,
  type Config,
  type Context,
  type McpServers,
  type Stores,
  type Surface,
} from "@dipper/core";
import type { AgentPorts } from "./agent-ports.ts";
import { isInteractive, type RequestPerson } from "./person.ts";
import type { SignIn } from "./sign-in.ts";
import { errorName, log } from "./telemetry/log.ts";

/** What the server keeps between requests and hands to commands. */
export interface Kept {
  /** What the chat's agent offers, as it is at each request. */
  readonly agent: AgentPorts;
  readonly signIn: Pick<SignIn, "tokens" | "invites"> | undefined;
  /** Usage events, pins, alerts, and routines. */
  readonly stores: Stores;
  /** The MCP servers, which hold the sign-ins in progress. */
  readonly mcp: McpServers;
  /** What compiles and checks custom code (code-tools.ts). */
  readonly code: Pick<Context, "bundleCustomApp" | "checkCode">;
}

/**
 * The context a command runs in for the person. The command layer decides who reaches the tokens,
 * and records each call in the usage log.
 */
export async function contextOf(
  config: Config,
  person: RequestPerson,
  { signIn, stores, mcp, agent, code }: Kept,
  report: (error: unknown) => void = reportDraft,
): Promise<Context> {
  const { routineRunner, summaryWriter, conversations, aiCatalog } = await agent();
  const surface: Surface = { name: "web", via: person.via };
  const context = await contextFor(config, person.email, surface, {
    report,
    stores,
    tokens: signIn?.tokens,
    invites: signIn?.invites,
    mcp,
    routineRunner,
    aiCatalog,
    code,
  });
  if (!isInteractive(person)) {
    return context;
  }
  return {
    ...context,
    summaryWriter,
    ...(conversations === undefined
      ? {}
      : {
          conversations: async () =>
            (await conversations(person.email)).map(({ id, createdAt }) => ({ id, createdAt })),
        }),
  };
}

/** A draft file the draft list skipped. The log says only what kind of error, never the data. */
export function reportDraft(error: unknown): void {
  log("warn", "draft_unreadable", { error: errorName(error) });
}
