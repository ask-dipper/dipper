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
  type Surface,
} from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { Router, type NextFunction, type Request, type Response } from "express";
import { drawsAnswer, refuseNobody, type RequestPerson } from "./person.ts";
import type { Services } from "./services.ts";
import type { SignIn } from "./sign-in.ts";

/** What the server keeps between requests and hands to commands. */
export interface Kept {
  /** Whether people sign in here, so a refusal can say to. */
  readonly signsIn: boolean;
  readonly services: Services;
  /** Reads which sign-in a request came from. Unset where nobody signs in. */
  readonly sessionIdOf?: SignIn["sessionIdOf"] | undefined;
}

/**
 * Where the call came from. A credential decides what it may do, and the CLI's own header only
 * names the CLI in the usage log. On a stack where nobody signs in there is no credential: whoever
 * reaches this machine picks who they are, in the browser and on the CLI alike.
 */
export function surfaceOf(
  person: RequestPerson,
  { cli, signsIn }: { readonly cli: boolean; readonly signsIn: boolean },
): Surface {
  switch (person.via) {
    case "signin":
      return { name: "cli", via: "signin", scope: person.scope };
    case "operator":
      return { name: "cli", via: "operator", scope: "write" };
    case "token":
      return cli ? { name: "cli", via: "token", scope: "read" } : { name: "web", via: "token" };
    case "picker":
      return cli && !signsIn
        ? { name: "cli", via: "operator", scope: "write" }
        : { name: "web", via: "picker" };
    case "session":
    case "render":
      return { name: "web", via: person.via };
  }
}

/** The context a command runs in for the person, with everything this server can do for one. */
export async function contextOf(
  config: Config,
  person: RequestPerson,
  request: Request,
  { signsIn, services, sessionIdOf }: Kept,
): Promise<Context> {
  const cli = request.headers["x-dipper-client"] === "cli";
  const surface = surfaceOf(person, { cli, signsIn });
  return contextFor(config, person.email, surface, {
    ...(await services()),
    currentSession: async () => sessionIdOf?.(request.headers),
  });
}

type PersonHandler = (
  asked: { readonly person: RequestPerson; readonly context: Context },
  request: Request,
  response: Response,
) => Promise<void>;

/** Runs commands as the person `whoIs` finds, and sends dataset downloads as they are written. */
export function commandRoutes(
  config: Config,
  whoIs: (request: Request) => Promise<RequestPerson | undefined>,
  kept: Kept,
): Router {
  const router = Router();
  /** Runs the handler with the caller's command context, or writes the refusal. */
  const asPerson =
    (handler: PersonHandler) =>
    async (request: Request, response: Response): Promise<void> => {
      const person = await whoIs(request);
      if (person === undefined) {
        refuseNobody(response, kept.signsIn);
        return;
      }
      let context: Context;
      try {
        context = await contextOf(config, person, request, kept);
      } catch (error) {
        if (error instanceof CommandError && error.code === "forbidden") {
          response.json(failure("forbidden", error.message));
          return;
        }
        throw error;
      }
      if (!response.destroyed) {
        await handler({ person, context }, request, response);
      }
    };
  router.post("/api/commands/:name", refuseExport, asPerson(sendCommand));
  router.post("/api/downloads/dataset", asPerson(sendDataset));
  router.get("/api/custom-apps/:id/frame", asPerson(sendCustomAppFrame));
  router.get("/api/app-components/:app/:component/frame", asPerson(sendComponentFrame));
  return router;
}

/** A CSV in one JSON string can pass the longest string Node allows (issue #9). */
function refuseExport(request: Request, response: Response, next: NextFunction): void {
  if (request.params["name"] === "export.dataset") {
    response.json(failure("invalid_input", DOWNLOAD_ONLY));
    return;
  }
  next();
}

const sendCommand: PersonHandler = async ({ person, context }, request, response) => {
  const name = String(request.params["name"]);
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
};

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

export function refuseRenderCommand(
  person: RequestPerson,
  name: string,
  input: unknown,
  response: Response,
): boolean {
  if (person.via !== "render" || renderAllowsCommand(person.scope, name, input)) {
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

const OneAnswer = Type.Object({ conversation: Type.String(), call: Type.String() });

const readsAnswer = (scope: RenderScope, input: unknown): boolean =>
  Value.Check(OneAnswer, input) && drawsAnswer(scope, input);

/** Whether a render token's signed scope permits running this read command with this input. */
function renderAllowsCommand(scope: RenderScope, name: string, input: unknown): boolean {
  const shared = RENDER_SHARED_COMMANDS.has(name);
  if (scope.kind !== "app") {
    return shared || (name === "conversation.answer.get" && readsAnswer(scope, input));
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
const sendDataset: PersonHandler = async ({ person, context }, request, response) => {
  if (person.via === "render") {
    response.status(403).json(failure("forbidden", RENDER_DOWNLOAD_REFUSAL));
    return;
  }
  const input: unknown = request.body ?? {};
  const opened = await downloadDataset(input, stopOnClose(context, response));
  if (!opened.ok) {
    response.json(opened);
    return;
  }
  const { filename, pieces } = opened.download;
  response.setHeader("content-type", "text/csv; charset=utf-8");
  response.setHeader("content-disposition", `attachment; filename="${filename}"`);
  await sendData(request, response, pieces);
};

function frameErrorStatus(code: string): number {
  if (code === "forbidden") {
    return 403;
  }
  return code === "not_found" ? 404 : 400;
}

/** Serves a custom app's page from its own address, so it has a policy of its own. */
const sendCustomAppFrame: PersonHandler = async (asked, request, response) => {
  const test = request.query["test"];
  await sendFrame(asked, request, response, {
    name: "app.custom.bundle",
    input: { app: request.params["id"], ...(test === undefined ? {} : { test }) },
    pageOf: (result) => (Value.Check(CustomBundleResult, result) ? result : undefined),
  });
};

const sendComponentFrame: PersonHandler = async (asked, request, response) => {
  const { app, component } = request.params;
  await sendFrame(asked, request, response, {
    name: "app.component.bundle",
    input: { app, component, page: true },
    pageOf: (result) => (Value.Check(ComponentBundleResult, result) ? result.page : undefined),
  });
};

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

/** The command that reads a page custom code runs in, and where its result holds the page. */
interface FrameRead {
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly pageOf: (
    result: unknown,
  ) => { readonly scriptHash: string; readonly html: string } | undefined;
}

/** The page custom code runs in, or why there is none, as text. */
async function sendFrame(
  { person, context }: Parameters<PersonHandler>[0],
  request: Request,
  response: Response,
  { name, input, pageOf }: FrameRead,
): Promise<void> {
  if (refuseRenderCommand(person, name, input, response)) {
    return;
  }
  const asked = { ...input, ...draftOf(request) };
  const answer = await runCommand(name, asked, stopOnClose(context, response));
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
