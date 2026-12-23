// The JSON API: one endpoint that runs a command as the viewing person and returns its envelope,
// and one that sends a dataset's CSV as it is written.
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { brotliCompress, constants, createGzip, gzip as gzipBuffer } from "node:zlib";
import {
  CommandError,
  ComponentBundleResult,
  CustomBundleResult,
  commandDefinition,
  contextFor,
  downloadDataset,
  failure,
  runCommand,
  sandboxHeaders,
  type Config,
  type Context,
  type Envelope,
  type RenderScope,
  type McpServers,
  type RoutineRunner,
  type Stores,
  type Surface,
} from "@dipper/core";
import { codeTools } from "./code-tools.ts";
import { Value } from "typebox/value";
import { Router, type Request, type Response } from "express";
import { refuseNobody, type RequestPerson } from "./person.ts";
import type { SignIn } from "./sign-in.ts";
import { errorName, log } from "./telemetry/log.ts";

/**
 * The context a command runs in for the person. The command layer decides who reaches the tokens,
 * and records each call in the usage log.
 */
async function contextOf(
  config: Config,
  person: RequestPerson,
  { signIn, stores, mcp, routineRunner, summaryWriter, conversations }: Kept,
) {
  const surface: Surface = { name: "web", via: person.via };
  const context = await contextFor(config, person.email, surface, {
    report: reportDraft,
    stores,
    tokens: signIn?.tokens,
    invites: signIn?.invites,
    mcp,
    routineRunner,
    code: codeTools,
  });
  if (person.via !== "session" && person.via !== "picker") {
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

/** What the server keeps between requests and hands to commands. */
interface Kept {
  readonly conversations?:
    ((email: string) => Promise<readonly { id: string; createdAt: string }[]>) | undefined;
  readonly summaryWriter?: Context["summaryWriter"];
  readonly signIn: SignIn | undefined;
  /** Usage events, pins, alerts, and routines. */
  readonly stores: Stores;
  /** The MCP servers, which hold the sign-ins in progress. */
  readonly mcp: McpServers;
  /** What triggers an immediate routine run from web commands, when chat is enabled. */
  readonly routineRunner?: RoutineRunner | undefined;
}

/** Resolves the signed-in caller's command context, or writes the refusal and returns undefined. */
async function resolvePersonContext(
  request: Request,
  response: Response,
  config: Config,
  whoIs: (request: Request) => Promise<RequestPerson | undefined>,
  kept: Kept,
): Promise<{ readonly person: RequestPerson; readonly context: Context } | undefined> {
  const person = await whoIs(request);
  if (person === undefined) {
    refuseNobody(response, kept.signIn !== undefined);
    return undefined;
  }
  try {
    const context = await contextOf(config, person, kept);
    return { person, context };
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      response.json(failure("forbidden", error.message));
      return undefined;
    }
    throw error;
  }
}

/** Runs commands as the person `whoIs` finds, and sends dataset downloads as they are written. */
export function commandRoutes(
  config: Config,
  whoIs: (request: Request) => Promise<RequestPerson | undefined>,
  kept: Kept,
): Router {
  const router = Router();
  const personContext = async (request: Request, response: Response) =>
    resolvePersonContext(request, response, config, whoIs, kept);
  router.post("/api/commands/:name", async (request, response) => {
    const { name } = request.params;
    // A CSV in one JSON string can pass the longest string Node allows (issue #9).
    if (name === "export.dataset") {
      response.json(failure("invalid_input", DOWNLOAD_ONLY));
      return;
    }
    const resolved = await personContext(request, response);
    if (resolved === undefined || response.destroyed) {
      return;
    }
    const { person, context } = resolved;
    const input: unknown = request.body ?? {};
    if (refuseRenderCommand(person, name, input, response)) {
      return;
    }
    // A normal write may have a committed change to finish. Summaries can stop until
    // generation starts, then finish booking and saving the paid result.
    const canStop = name === "app.summary" || commandDefinition(name)?.effects === "read";
    const running = canStop ? stopOnClose(context, response) : context;
    const answer = await runCommand(name, input, running);
    if (!response.closed) {
      await sendReply(request, response, name, answer);
    }
  });
  router.post("/api/downloads/dataset", async (request, response) => {
    const resolved = await personContext(request, response);
    if (resolved === undefined || response.destroyed) {
      return;
    }
    if (resolved.person.via === "render") {
      response.status(403).json(failure("forbidden", RENDER_DOWNLOAD_REFUSAL));
      return;
    }
    await sendDataset(request, response, stopOnClose(resolved.context, response));
  });
  router.get("/api/custom-apps/:id/frame", async (request, response) => {
    const read = { name: "app.custom.bundle", app: request.params.id };
    await sendFrameTo(request, response, personContext, read, sendCustomAppFrame);
  });
  router.get("/api/app-components/:app/:component/frame", async (request, response) => {
    const read = { name: "app.component.bundle", app: request.params.app };
    await sendFrameTo(request, response, personContext, read, sendComponentFrame);
  });
  return router;
}

/** Sends the page custom code runs in to someone who may open its app. */
async function sendFrameTo(
  request: Request,
  response: Response,
  personContext: (request: Request, response: Response) => ReturnType<typeof resolvePersonContext>,
  { name, app }: { readonly name: string; readonly app: string },
  send: (request: Request, response: Response, context: Context) => Promise<void>,
): Promise<void> {
  const resolved = await personContext(request, response);
  if (
    resolved === undefined ||
    response.destroyed ||
    refuseRenderCommand(resolved.person, name, { app }, response)
  ) {
    return;
  }
  await send(request, response, stopOnClose(resolved.context, response));
}

/** Allow only data rows, metric definitions, and custom app bundles. Other commands can return credentials. */
const COMPRESSIBLE = new Set([
  "dataset.run",
  "query.run",
  "metric.list",
  "app.custom.bundle",
  "app.custom.dataset",
  "app.custom.query",
]);

async function sendReply(
  request: Request,
  response: Response,
  name: string,
  answer: Envelope,
): Promise<void> {
  if (!answer.ok || !COMPRESSIBLE.has(name)) {
    response.json(answer);
    return;
  }
  response.type("application/json");
  await sendData(request, response, JSON.stringify(answer));
}

/** Stream at the browser's pace. CSV has no known length, so never collect it to check the size. */
async function sendData(
  request: Request,
  response: Response,
  data: string | AsyncIterable<string>,
): Promise<void> {
  response.vary("Accept-Encoding");
  response.setHeader("cache-control", "no-store");
  const gzip = request.acceptsEncodings("gzip", "identity") === "gzip";
  if (typeof data === "string" && (data.length < 16_384 || !gzip)) {
    response.send(data);
    return;
  }
  // Let Node encode each piece before writing it. A string can cross the socket's
  // high water mark in UTF-8 bytes alone, leaving the response waiting for drain.
  const source = Readable.from(data, { objectMode: false, highWaterMark: 1 });
  try {
    if (gzip) {
      response.setHeader("content-encoding", "gzip");
      // Flush each CSV chunk so even a highly repetitive page reaches the browser before the next.
      const flush = typeof data === "string" ? constants.Z_NO_FLUSH : constants.Z_SYNC_FLUSH;
      await pipeline(source, createGzip({ level: constants.Z_BEST_SPEED, flush }), response);
    } else {
      await pipeline(source, response);
    }
  } catch (error) {
    response.destroy(error instanceof Error ? error : new Error(String(error)));
  }
}

function refuseRenderCommand(
  person: RequestPerson,
  name: string,
  input: unknown,
  response: Response,
): boolean {
  if (person.via !== "render") {
    return false;
  }
  if (renderAllowsCommand(person.scope, name, input)) {
    return false;
  }
  response.status(403).json(failure("forbidden", RENDER_SCOPE_REFUSAL));
  return true;
}

const RENDER_SHARED_COMMANDS = new Set(["theme.get", "calendar.get"]);
const RENDER_APP_COMMANDS = new Set([
  "app.get",
  "app.draft.get",
  "app.check",
  "app.summary.get",
  "app.custom.bundle",
  "app.custom.dataset",
  "app.custom.query",
  "app.component.bundle",
  "app.custom.pref.get",
  "app.table.find",
  "dataset.run",
  "dataset.dimensions",
  "input.options",
]);

const RENDER_SCOPE_REFUSAL =
  "A headless render token can only read the single page it was minted to draw.";
const RENDER_DOWNLOAD_REFUSAL = "Headless render tokens can't download datasets.";

/** Whether a render token's signed scope permits running this read command with this input. */
function renderAllowsCommand(scope: RenderScope, name: string, input: unknown): boolean {
  const shared = RENDER_SHARED_COMMANDS.has(name);
  if (scope.kind !== "app") {
    return shared;
  }
  if (shared || name === "event.list") {
    return true;
  }
  return (
    RENDER_APP_COMMANDS.has(name) &&
    typeof input === "object" &&
    input !== null &&
    "app" in input &&
    input.app === scope.app
  );
}

/** A disconnected browser no longer needs its read. */
function stopOnClose(context: Context, response: Response): Context {
  const stop = new AbortController();
  response.once("close", () => {
    stop.abort();
  });
  return { ...context, signal: stop.signal };
}

const DOWNLOAD_ONLY =
  "The web API sends a dataset's CSV from POST /api/downloads/dataset, which takes the same input.";

/**
 * export.dataset, sent as CSV while it pages through Cube. A failure before the first line comes
 * back as JSON, like any command's. One after it cuts the connection, so the browser sees a
 * download that failed instead of a CSV with rows missing.
 */
async function sendDataset(request: Request, response: Response, context: Context): Promise<void> {
  const input: unknown = request.body ?? {};
  const opened = await downloadDataset(input, context);
  if (!opened.ok) {
    response.json(opened);
    return;
  }
  const { filename, pieces } = opened.download;
  response.setHeader("content-type", "text/csv; charset=utf-8");
  response.setHeader("content-disposition", `attachment; filename="${filename}"`);
  await sendData(request, response, pieces);
}

function frameErrorStatus(code: string): number {
  if (code === "forbidden") {
    return 403;
  }
  return code === "not_found" ? 404 : 400;
}

/** Serves a custom app's page from its own address, so it has a policy of its own. */
async function sendCustomAppFrame(
  request: Request,
  response: Response,
  context: Context,
): Promise<void> {
  const input = { app: request.params["id"], ...draftOf(request) };
  await sendFrame(
    request,
    response,
    await runCommand("app.custom.bundle", input, context),
    (result) => (Value.Check(CustomBundleResult, result) ? result : undefined),
  );
}

async function sendComponentFrame(
  request: Request,
  response: Response,
  context: Context,
): Promise<void> {
  const { app, component } = request.params;
  const input = { app, component, page: true, ...draftOf(request) };
  await sendFrame(
    request,
    response,
    await runCommand("app.component.bundle", input, context),
    (result) => (Value.Check(ComponentBundleResult, result) ? result.page : undefined),
  );
}

function draftOf(request: Request): { draft?: true } {
  const draft = request.query["draft"];
  return draft === "1" || draft === "true" ? { draft: true } : {};
}

const inBrotli = promisify(brotliCompress);
const inGzip = promisify(gzipBuffer);

/** A frame holds a font and every library its code uses, which shrink to about a third. */
async function compressed(request: Request, response: Response, html: string): Promise<Buffer> {
  response.vary("Accept-Encoding");
  const coding = request.acceptsEncodings("br", "gzip", "identity");
  if (coding !== "br" && coding !== "gzip") {
    return Buffer.from(html);
  }
  response.setHeader("content-encoding", coding);
  // Brotli's default takes seconds on a page this size.
  return coding === "br"
    ? inBrotli(html, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } })
    : inGzip(html);
}

/** The page custom code runs in, or why there is none, as text. */
async function sendFrame(
  request: Request,
  response: Response,
  answer: Envelope,
  pageOf: (result: unknown) => { readonly scriptHash: string; readonly html: string } | undefined,
): Promise<void> {
  if (response.closed) {
    return;
  }
  if (!answer.ok) {
    response
      .status(frameErrorStatus(answer.error.code))
      .type("text/plain")
      .send(answer.error.message);
    return;
  }
  const page = pageOf(answer.result);
  if (page === undefined) {
    response.status(400).type("text/plain").send("Invalid bundle.");
    return;
  }
  response.setHeader("x-frame-options", "SAMEORIGIN");
  response.set(sandboxHeaders(page.scriptHash));
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.send(await compressed(request, response, page.html));
}
