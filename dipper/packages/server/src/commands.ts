// The JSON API: one endpoint that runs a command as the viewing person and returns its envelope,
// and one that sends a dataset's CSV as it is written.
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { brotliCompress, constants, gzip as gzipBuffer } from "node:zlib";
import {
  CommandError,
  ComponentBundleResult,
  CustomBundleResult,
  commandDefinition,
  contextFor,
  downloadDataset,
  downloadWarehouse,
  failure,
  runCommand,
  sandboxHeaders,
  type Config,
  type Context,
  type RenderScope,
  type Surface,
} from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { Router, type NextFunction, type Request, type Response } from "express";
import { drawsAnswer, refuseNobody, type RequestPerson } from "./person.ts";
import { readElsewhere } from "./read-elsewhere.ts";
import type { ReadPool } from "./read-pool.ts";
import { closing, sendData, sendReply } from "./replies.ts";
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

interface CommandServices extends Kept {
  /** The worker threads that answer reads. Without them, the main thread runs every command. */
  readonly readers?: ReadPool | undefined;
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

/** The surface of a request to this server. */
function askedFrom(person: RequestPerson, request: Request, signsIn: boolean): Surface {
  return surfaceOf(person, { cli: request.headers["x-dipper-client"] === "cli", signsIn });
}

/** The context a command runs in for the person, with everything this server can do for one. */
export async function contextOf(
  config: Config,
  person: RequestPerson,
  request: Request,
  { signsIn, services, sessionIdOf }: Kept,
): Promise<Context> {
  return contextFor(config, person.email, askedFrom(person, request, signsIn), {
    ...(await services()),
    currentSession: async () => sessionIdOf?.(request.headers),
  });
}

type PersonHandler = (
  asked: { readonly person: RequestPerson; readonly context: Context },
  request: Request,
  response: Response,
) => Promise<void>;

/** Answers the person without a context of this thread's, and says whether it did. */
type Elsewhere = (person: RequestPerson, request: Request, response: Response) => Promise<boolean>;

/** Runs commands as the person `whoIs` finds, and sends dataset downloads as they are written. */
export function commandRoutes(
  config: Config,
  whoIs: (request: Request) => Promise<RequestPerson | undefined>,
  { readers, ...kept }: CommandServices,
): Router {
  const router = Router();
  const contextOrRefusal = async (
    person: RequestPerson,
    request: Request,
    response: Response,
  ): Promise<Context | undefined> => {
    try {
      return await contextOf(config, person, request, kept);
    } catch (error) {
      if (error instanceof CommandError && error.code === "forbidden") {
        response.json(failure("forbidden", error.message));
        return undefined;
      }
      throw error;
    }
  };
  /**
   * Runs the handler with the caller's command context, or writes the refusal. `elsewhere` may
   * answer the person first, which saves making the context here.
   */
  const asPerson =
    (handler: PersonHandler, elsewhere?: Elsewhere) =>
    async (request: Request, response: Response): Promise<void> => {
      const person = await whoIs(request);
      if (person === undefined) {
        refuseNobody(response, kept.signsIn);
        return;
      }
      if ((await elsewhere?.(person, request, response)) === true) {
        return;
      }
      const context = await contextOrRefusal(person, request, response);
      if (context !== undefined && !response.destroyed) {
        await handler({ person, context }, request, response);
      }
    };
  const onReader: Elsewhere = async (person, request, response) => {
    const surface = askedFrom(person, request, kept.signsIn);
    const asked = { email: person.email, surface, ...askedIn(request) };
    return readElsewhere(readers, asked, request, response);
  };
  router.post("/api/commands/:name", refuseExport, asPerson(sendCommand, onReader));
  router.post("/api/downloads/dataset", asPerson(sendCsv(downloadDataset)));
  router.post("/api/downloads/warehouse", asPerson(sendCsv(downloadWarehouse)));
  router.get("/api/custom-apps/:id/frame", asPerson(sendCustomAppFrame));
  router.get("/api/app-components/:app/:component/frame", asPerson(sendComponentFrame));
  router.get("/api/app-components/:name/frame", asPerson(sendSharedFrame));
  return router;
}

/** A CSV in one JSON string can pass the longest string Node allows (issue #9). */
function refuseExport(request: Request, response: Response, next: NextFunction): void {
  const route = DOWNLOADS.get(request.params["name"] ?? "");
  if (route !== undefined) {
    const message = `The web API sends this CSV from POST ${route}, which takes the same input.`;
    response.json(failure("invalid_input", message));
    return;
  }
  next();
}

/** The command a request names, and its input. */
function askedIn(request: Request): { readonly name: string; readonly input: unknown } {
  return { name: String(request.params["name"]), input: request.body ?? {} };
}

const sendCommand: PersonHandler = async ({ person, context }, request, response) => {
  const { name, input } = askedIn(request);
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

const RENDER_SHARED_COMMANDS = new Set([
  "theme.get",
  "calendar.get",
  "app.component.shared.bundle",
]);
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
  return { ...context, signal: closing(response) };
}

/** The commands whose CSV has a route of its own. */
const DOWNLOADS: ReadonlyMap<string | string[], string> = new Map([
  ["export.dataset", "/api/downloads/dataset"],
  ["warehouse.export", "/api/downloads/warehouse"],
]);

/**
 * export.dataset or warehouse.export, sent as CSV while it pages through Cube. A failure before the first line comes
 * back as JSON, like any command's. One after it cuts the connection, so the browser sees a
 * download that failed instead of a CSV with rows missing.
 */
const sendCsv =
  (download: typeof downloadDataset): PersonHandler =>
  async ({ person, context }, request, response) => {
    if (person.via === "render") {
      response.status(403).json(failure("forbidden", RENDER_DOWNLOAD_REFUSAL));
      return;
    }
    const input: unknown = request.body ?? {};
    const opened = await download(input, stopOnClose(context, response), "response");
    if (!opened.ok) {
      response.json(opened);
      return;
    }
    const { filename, pieces, finish } = opened.download;
    try {
      response.setHeader("content-type", "text/csv; charset=utf-8");
      response.setHeader("content-disposition", `attachment; filename="${filename}"`);
      await sendData(request, response, pieces);
    } finally {
      // sendData destroys a broken pipeline rather than throwing. Source EOF alone is not delivery.
      await finish(response.writableFinished);
    }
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

const componentPage: FrameRead["pageOf"] = (result) =>
  Value.Check(ComponentBundleResult, result) ? result.page : undefined;

const sendComponentFrame: PersonHandler = async (asked, request, response) => {
  const { app, component } = request.params;
  await sendFrame(asked, request, response, {
    name: "app.component.bundle",
    input: { app, component, page: true },
    pageOf: componentPage,
  });
};

/** The frame of a shared component on a chat answer, which is in no app. */
const sendSharedFrame: PersonHandler = async (asked, request, response) => {
  await sendFrame(asked, request, response, {
    name: "app.component.shared.bundle",
    input: { name: request.params["name"], page: true },
    pageOf: componentPage,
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
  // The browser keeps the page, about half a megabyte, but asks each time, so whoever loses the app
  // loses the page too. The hash stands for the page in any encoding.
  response.setHeader("cache-control", "private, no-cache");
  response.setHeader("etag", `W/"${createHash("sha256").update(page.html).digest("base64url")}"`);
  if (request.fresh) {
    response.vary("Accept-Encoding").status(304).end();
    return;
  }
  response.send(await compressed(request, response, page.html));
}
