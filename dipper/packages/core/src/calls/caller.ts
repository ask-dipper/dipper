// Who is making a call, and from where: the part of a command's context every command has. Each area
// adds what its own work reaches (command.ts puts them together).
import type { Person } from "../access/access.ts";

/**
 * Where a call comes from (concept/measurement.md#usage-events). On the web, also how Dipper knows
 * who is calling: someone signed in has a session, a script sends a personal token, and a
 * developer on this machine may use the picker. The rules for each surface are in surface.ts.
 */
export type Surface =
  | {
      readonly name: "cli";
      /**
       * How the CLI reached the command: in its own process beside the client repo, through the
       * web server with an operator credential (operator-token.ts), or from another machine with
       * `dipper login` ("signin") or a personal token.
       */
      readonly via: "process" | "operator" | "signin" | "token";
      /** `dipper login --read-only` and every personal token only read. */
      readonly scope: "read" | "write";
    }
  | {
      readonly name: "mcp";
      /**
       * What the caller may do: an app whose sign-in grants `write`, or the picker on this machine,
       * changes things; a personal token and any other sign-in only read. Unset means read.
       */
      readonly scope?: "read" | "write";
      /**
       * Which set of commands the connection is offered (concept/external-mcp.md#profiles):
       * `analyst` for brand staff in Claude or ChatGPT, or `developer`, which adds the data stack,
       * modeling, automation, and access commands. Unset means analyst.
       */
      readonly profile?: McpProfile;
    }
  | { readonly name: "web"; readonly via: "picker" | "session" | "token" | "render" }
  /** Dipper's in-app agent, running a command for the person in a conversation. */
  | { readonly name: "chat" }
  /** Dipper itself, doing work that starts on a schedule, as the person it is for. */
  | { readonly name: "schedule" }
  /** A script in a code run, calling a command as the person who asked (concept/sandbox.md). */
  | {
      readonly name: "sandbox";
      /** The surface that started the run. Its own limits hold for every call the script makes. */
      readonly within?: Exclude<Surface, { readonly name: "sandbox" }>;
      /** True for a script that only reads, such as code.read's. */
      readonly readOnly?: true;
      /**
       * The connections a saved function's run may read through, by the IDs its source names
       * (concept/connections.md). Unset for any other script, which reaches no outside API.
       */
      readonly connections?: readonly string[];
      /** The MCP servers it may read through, the same way (concept/mcp-servers.md#in-a-function). */
      readonly servers?: readonly string[];
    };

/** The sets of commands an MCP connection can be offered (concept/external-mcp.md#profiles). */
export type McpProfile = "analyst" | "developer";

/** What every command knows of the call it answers. */
export interface CallContext {
  readonly person: Person;
  readonly surface: Surface;
  /** The current instant. Tests pass a fixed one. */
  readonly now: () => Date;
  /**
   * Fires when the caller stops waiting, such as a browser that gives up on a download. Commands
   * then stop asking Cube. Unset where the caller always waits, as in the CLI.
   */
  readonly signal?: AbortSignal;
  /**
   * Set once the person accepted that this call goes past the usual limits (past-limit.ts). All that
   * it runs goes past them too.
   */
  readonly pastLimit?: true | undefined;
}
