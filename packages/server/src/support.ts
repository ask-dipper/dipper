// A development Pi window sends only workspace operations over the signed-in
// browser session. This transport has no provider settings or generation route.
import { createHash, randomUUID } from "node:crypto";
import { supportCommandFor, type Agent } from "@dipper/agent";
import {
  asksFirst,
  CommandError,
  failure,
  mayRun,
  QueryResult,
  runCommand,
  type Context,
  type RoutineRunner,
  type RunAsk,
} from "@dipper/core";
import { DatasetResult, NoteId } from "@dipper/core/browser";
import { Router, type Request } from "express";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { AnswerSite } from "./chat.ts";
import { supportAnswers } from "./support-answers.ts";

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
    withoutNote: Type.Optional(NoteId),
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
  readonly conversations?: Agent["list"] | undefined;
  readonly contextOf: (email: string) => Promise<Context>;
  readonly routineRunner?: RoutineRunner | undefined;
}

function forConversation(as: Context, site: Site, body: Operation): Context | undefined {
  const { role, support, admin, email } = as.person;
  if (role !== "developer" || !(support || admin)) {
    return undefined;
  }
  const conversation =
    body.conversation === undefined ? undefined : `pi-${digest([email, body.conversation])}`;
  return {
    ...as,
    ...(conversation === undefined ? {} : { origin: { conversation } }),
    ...(body.withoutNote === undefined ? {} : { withoutNote: body.withoutNote }),
    ...(site.routineRunner === undefined ? {} : { routineRunner: site.routineRunner }),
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
  try {
    const as = await site.contextOf(account.email);
    const ctx = forConversation(as, site, body);
    const { conversations } = site;
    if (!ctx || !conversations || request.params["name"] !== "working.resume") {
      return ctx;
    }
    // The workspace validates the lead's original home. No hosted messages or
    // conversation titles are passed to the developer window.
    return {
      ...ctx,
      conversations: async () =>
        (await conversations(account.email)).map(({ id, createdAt }) => ({ id, createdAt })),
    };
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return undefined;
    }
    throw error;
  }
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
      digest([session, as.person.email, as.origin.conversation, as.withoutNote, name, input]),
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
  const envelope = await runCommand("code.run", input, {
    ...as,
    onCodeAsks: (asks) => {
      codeAsks = asks;
    },
  });
  return envelope.ok && codeAsks !== undefined ? { ...envelope, codeAsks } : envelope;
}

export function supportRoutes(site: Site): Router {
  const review = reviews();
  const router = Router();
  const auxiliary = supportAnswers(router, site);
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
