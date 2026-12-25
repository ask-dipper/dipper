// Every address the web server answers, and the commands each one runs (concept/commands.md). A
// route only carries a command to and from a browser or a client: it parses the request, runs the
// command, and sends the reply. So whatever a page can do, the CLI can do. `pnpm check:cli` fails
// on a route that isn't here, one here the server no longer has, and one naming a command there
// isn't.

type Method = "GET" | "HEAD" | "POST" | "PATCH" | "DELETE" | "ALL" | "USE";

/** "any" is a route that runs the command its request names. */
interface Carries {
  readonly runs: "any" | readonly string[];
}

/** An address with nothing to run from a terminal, and why. */
interface Serves {
  readonly why: string;
}

export type Route = Carries | Serves;

const CONVERSATION = "/api/chat/conversations/:id";

const PAGES = "Sends the web app's own files.";
const DOCS = "Sends the docs site's pages, which docs.search and docs.get read.";
const SIGN_IN =
  "Signing in and out proves who someone is before any command runs. dipper login does it from a terminal.";

export const ROUTES: Readonly<Partial<Record<`${Method} /${string}`, Route>>> = {
  "POST /api/commands/:name": { runs: "any" },
  "ALL /mcp{/*rest}": { runs: "any" },
  "POST /api/downloads/dataset": { runs: ["export.dataset"] },
  "GET /api/custom-apps/:id/frame": { runs: ["app.custom.bundle"] },
  "GET /api/app-components/:app/:component/frame": { runs: ["app.component.bundle"] },
  "GET /api/app-components/:name/frame": { runs: ["app.component.shared.bundle"] },
  "GET /api/session": { runs: ["whoami"] },

  "GET /api/chat": { runs: ["conversation.options"] },
  "GET /api/chat/conversations": { runs: ["conversation.list"] },
  "POST /api/chat/conversations": { runs: ["conversation.create"] },
  [`GET ${CONVERSATION}`]: { runs: ["conversation.get"] },
  [`PATCH ${CONVERSATION}`]: { runs: ["conversation.set"] },
  [`DELETE ${CONVERSATION}`]: { runs: ["conversation.remove"] },
  [`HEAD ${CONVERSATION}/events`]: { runs: ["conversation.wait"] },
  [`GET ${CONVERSATION}/events`]: { runs: ["conversation.wait"] },
  [`POST ${CONVERSATION}/messages`]: { runs: ["conversation.send"] },
  [`POST ${CONVERSATION}/messages/:requestId/withdraw`]: { runs: ["conversation.withdraw"] },
  [`POST ${CONVERSATION}/answers`]: { runs: ["conversation.answer"] },
  [`GET ${CONVERSATION}/answers/:callId`]: { runs: ["conversation.answer.get"] },
  [`GET ${CONVERSATION}/answers/:callId/png`]: { runs: ["conversation.answer.export"] },
  [`GET ${CONVERSATION}/images/:ref`]: { runs: ["conversation.image.get"] },
  [`POST ${CONVERSATION}/read`]: { runs: ["conversation.read"] },
  [`POST ${CONVERSATION}/abort`]: { runs: ["conversation.stop"] },
  [`GET ${CONVERSATION}/feedback`]: { runs: ["conversation.ratings"] },
  [`POST ${CONVERSATION}/feedback/:answer`]: { runs: ["conversation.rate"] },

  // The support window's own agent sends the commands it runs here. The names that start with __
  // only pass that agent its instructions and files, for a conversation kept on the other machine.
  "POST /api/support/:name": { runs: "any" },
  "POST /api/support/__files": { why: "Reads the body of the support window's larger requests." },
  "POST /api/support/__png": { why: "Reads the body of the support window's larger requests." },
  "POST /api/support/ai.ask": { runs: ["ai.ask"] },
  "POST /api/support/answer.chart": { runs: ["answer.chart"] },

  "ALL /api/auth/{*rest}": { why: SIGN_IN },
  "POST /api/auth/sign-out": { why: SIGN_IN },
  "GET /.well-known/{*rest}": { why: "Tells an AI client where to sign in, before it has." },
  "GET /connect/mcp-client.json": {
    why: "Describes Dipper to an MCP server's provider, which reads it by this address.",
  },
  "GET /api/mcp/icons/:id": {
    why: "Sends the picture beside an MCP server's name. mcp.list says the rest.",
  },
  "GET /cli/dipper.mjs": { why: "Serves this Dipper's CLI before a person can run it." },
  "GET /cli/install.sh": { why: "Installs the CLI on the person's computer." },
  "GET /healthz": { why: "Tells an uptime check that the server is up." },
  "GET /mcp/healthz": { why: "Tells an uptime check that the server is up." },
  "GET /version": { why: "Tells anyone the release the server runs, as dipper --version does." },
  "USE /api": { why: "Sets a header on every reply below it, and answers nothing." },
  "USE /mcp": { why: "Sets a header on every reply below it, and answers nothing." },
  "USE /docs": { why: DOCS },
  "GET /{*path}": { why: PAGES },
  "GET /^\\/assets\\/[\\w.-]+\\.(?:js|css)$/u": { why: PAGES },
};
