// A development Pi window sends only workspace operations over the signed-in
// browser session. This transport has no provider settings or generation route.
import { createHash, randomUUID } from "node:crypto";
import { supportCommandFor } from "@dipper/agent";
import {
  asksFirst,
  carriesResult,
  commandDefinition,
  failure,
  ifRefused,
  mayRun,
  QueryResult,
  runCommand,
  type Context,
  type RunAsk,
  type ScriptCall,
} from "@dipper/core";
import { DatasetResult } from "@dipper/core/browser";
import { Router, type Request } from "express";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { supportAnswers, type AnswerSite } from "./support-answers.ts";

const Chart = Type.Object(
  {
    table: QueryResult,
    asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    dates: Type.Optional(DatasetResult.properties.current.properties.dates),
    note: Type.Optional(DatasetResult.properties.note),
  },
  { additionalProperties: false },
);

const Operation = Type.Object(
  {
    expected: Type.String({ minLength: 1, maxLength: 320 }),
    input: Type.Object({}),
    conversation: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    chart: Type.Optional(Chart),
    ticket: Type.Optional(Type.String({ maxLength: 64 })),
  },
  { additionalProperties: false },
);
type Operation = Static<typeof Operation>;

const denied = failure("forbidden", "Sign in as the developer who opened this window.");
const invalid = failure("invalid_input", "Check this developer chat request.");

function digest(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

// A ticket can only complete the exact call reviewed by this window, once.
// Keep hashes, never the input, cookies, or a session credential.
function reviews() {
  const pending = new Map<string, { key: string; until: number }>();
  return (key: string, ticket?: string) => {
    const now = Date.now();
    for (const [id, entry] of pending) {
      if (entry.until <= now) {
        pending.delete(id);
      }
    }
    if (ticket !== undefined) {
      const kept = pending.get(ticket);
      pending.delete(ticket);
      return kept?.key === key ? undefined : invalid;
    }
    if (pending.size >= 512) {
      return failure("conflict", "Finish an open confirmation first.");
    }
    const review = randomUUID();
    pending.set(review, { key, until: now + 60_000 });
    return { review };
  };
}

interface Site extends AnswerSite {
  /** The person's chat context, with this server's services. */
  readonly contextOf: (email: string) => Promise<Context>;
}

function forConversation(as: Context, body: Operation): Context | undefined {
  const { role, support, admin, email } = as.person;
  if (role !== "developer" || !(support || admin)) {
    return undefined;
  }
  const origin =
    body.conversation === undefined
      ? undefined
      : { conversation: `pi-${digest([email, body.conversation])}` };
  return {
    ...as,
    ...(origin === undefined ? {} : { origin }),
    ...(body.chart === undefined ? {} : { chartResult: async () => Promise.resolve(body.chart) }),
  };
}

async function contextForWindow(
  site: Site,
  request: Request,
  body: Operation,
): Promise<Context | undefined> {
  const account = await site.whoIs(request);
  if (account?.via !== "session" || account.email.toLowerCase() !== body.expected.toLowerCase()) {
    return undefined;
  }
  const as = await site.contextOf(account.email).catch(ifRefused(undefined, "forbidden"));
  return as && forConversation(as, body);
}

async function operate(
  as: Context,
  name: string,
  body: Operation,
  review: ReturnType<typeof reviews>,
  session: string,
) {
  const { input, ticket } = body;
  const command = supportCommandFor(name, input);
  if (!command || !mayRun(as.person, command)) {
    return failure("forbidden", "This command isn't available in this chat.");
  }
  if (asksFirst(command, input) || command.draft === true || name === "web.read") {
    if (!as.origin || !Value.Check(command.input, input)) {
      return invalid;
    }
    const next = review(
      digest([session, as.person.email, as.origin.conversation, name, input]),
      ticket,
    );
    if (next !== undefined) {
      return next;
    }
  }
  return name === "code.run" ? runScript(as, input) : runCommand(name, input, as);
}

/** Pi builds its permission card locally. Keep approval data outside the masked result. */
async function runScript(as: Context, input: unknown) {
  let codeAsks: readonly RunAsk[] | undefined;
  const scriptCalls: ScriptCall[] = [];
  const envelope = await runCommand("code.run", input, {
    ...as,
    onCodeAsks: (asks) => {
      codeAsks = asks;
    },
    onScriptCall: async (call) => {
      const command = commandDefinition(call.command);
      const reads = command !== undefined && carriesResult(command);
      // A result the chat won't read needn't cross to it.
      if (reads || command?.effects === "write") {
        scriptCalls.push(reads ? call : { ...call, result: null });
      }
      return Promise.resolve();
    },
  });
  const asked = envelope.ok && codeAsks !== undefined ? { codeAsks } : {};
  return { ...envelope, ...asked, ...(scriptCalls.length === 0 ? {} : { scriptCalls }) };
}

export function supportRoutes(site: Site): Router {
  const review = reviews();
  const router = Router();
  const auxiliary = supportAnswers(site);
  router.post("/api/support/:name", async (request, response) => {
    const body: unknown = request.body;
    response.setHeader("cache-control", "no-store");
    if (!Value.Check(Operation, body)) {
      response.json(invalid);
      return;
    }
    const as = await contextForWindow(site, request, body);
    if (as === undefined || response.destroyed) {
      response.json(denied);
      return;
    }
    const { name } = request.params;
    const result = name.startsWith("__")
      ? await auxiliary(as, name, body.input)
      : await operate(as, name, body, review, request.headers.cookie ?? "");
    response.json(result);
  });
  return router;
}
