// Why an MCP server couldn't be used, in words the person can act on. What the server or its provider
// said is passed on only where it explains a refusal, and never more than a few lines of it.
import {
  InsufficientScopeError,
  OAuthError,
  ProtocolError,
  SdkHttpError,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { maskContacts } from "../privacy/mask.ts";
import { parsedJson } from "../json.ts";
import type { McpServer } from "./file.ts";

/** How much of a server's own words an error passes on. */
const REASON_LENGTH = 500;

/** A long reason is masked before it's cut, since half a contact no longer looks like one. */
const shortened = (reason: string): string =>
  reason.length <= REASON_LENGTH ? reason : maskContacts(reason).slice(0, REASON_LENGTH);

/** Where a person signs in to servers. */
export const MCP_SIGN_INS = "Settings → MCP sign-ins";

export const refusedSignIn = (server: McpServer, cause?: unknown): CommandError =>
  new CommandError("forbidden", `Sign in to ${server.title} in ${MCP_SIGN_INS} first.`, { cause });

const refusedKey = (server: McpServer, cause?: unknown): CommandError =>
  new CommandError(
    "forbidden",
    `${server.title} didn't take the shared key. Ask an admin to save a new one in Settings → MCP servers.`,
    { cause },
  );

const refusedOutright = (server: McpServer, cause: unknown): CommandError =>
  new CommandError("forbidden", `${server.title} refused: this account may not do that there.`, {
    cause,
  });

/** The server wants a sign-in, or didn't take the one it got. */
const isUnauthorized = (error: unknown): boolean =>
  error instanceof UnauthorizedError || (error instanceof SdkHttpError && error.status === 401);

const isForbidden = (error: unknown): boolean =>
  error instanceof InsufficientScopeError ||
  (error instanceof SdkHttpError && error.status === 403);

function refusalOf(server: McpServer, cause: unknown): CommandError {
  if (server.signIn === "none") {
    const message = `${server.title} wants a sign-in. Ask an admin to change how people sign in to it.`;
    return new CommandError("forbidden", message, { cause });
  }
  return server.signIn === "key" ? refusedKey(server, cause) : refusedSignIn(server, cause);
}

const Text = Type.Object({ type: Type.Literal("text"), text: Type.String() });
/** What a server says beside a failed status: a tool's answer, or an error of the protocol. */
const Explained = Type.Union([
  Type.Object({ result: Type.Object({ content: Type.Array(Type.Unknown()) }) }),
  Type.Object({ error: Type.Object({ message: Type.String() }) }),
]);

/** The server's own explanation of a failed status, if its reply holds one. */
function explained({ data }: SdkHttpError): string | undefined {
  const { text: sent } = data;
  const body = typeof sent === "string" ? parsedJson(sent) : undefined;
  if (!Value.Check(Explained, body)) {
    return undefined;
  }
  const text =
    "error" in body
      ? body.error.message
      : body.result.content
          .flatMap((block) => (Value.Check(Text, block) ? [block.text] : []))
          .join("\n");
  return text.trim() === "" ? undefined : shortened(text);
}

/** The error behind fetch's own, which Dipper's fetch wrote for people. */
function behind(error: unknown): unknown {
  return error instanceof Error && error.cause instanceof CommandError ? error.cause : error;
}

/** Why the server couldn't be asked, in words the person can act on. */
export function failureOf(server: McpServer, thrown: unknown): CommandError {
  const error = behind(thrown);
  if (error instanceof CommandError) {
    return error;
  }
  if (isUnauthorized(error)) {
    return refusalOf(server, error);
  }
  const reason = error instanceof SdkHttpError ? explained(error) : undefined;
  if (reason !== undefined) {
    const message = `${server.title} answered: ${reason}`;
    return new CommandError(isForbidden(error) ? "forbidden" : "upstream", message, {
      cause: error,
    });
  }
  return unexplained(server, error);
}

function unexplained(server: McpServer, error: unknown): CommandError {
  if (isForbidden(error)) {
    return refusedOutright(server, error);
  }
  if (error instanceof OAuthError) {
    // Its message can hold what was sent, so only its code is passed on (sign-in-fetch.ts).
    const message = `The sign-in to ${server.title} failed there (${error.code}).`;
    return new CommandError("upstream", message, { cause: error });
  }
  if (error instanceof ProtocolError) {
    const reason = shortened(error.message);
    return new CommandError("upstream", `${server.title} answered: ${reason}`, { cause: error });
  }
  return new CommandError("upstream", `Dipper couldn't get an answer from ${server.title}.`, {
    cause: error,
  });
}
