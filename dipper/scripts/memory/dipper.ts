// Starts Dipper's web server as a host does, and uses it as one of Acme's people.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { openSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, request, type APIRequestContext, type Browser } from "playwright";
import Type from "typebox";
import { Value } from "typebox/value";
import { ROOT } from "../checks/files.ts";

const ORIGIN = "http://127.0.0.1:5173";
const LIMIT_MS = 240_000;

const Reply = Type.Object({
  ok: Type.Boolean(),
  result: Type.Optional(Type.Unknown()),
  error: Type.Optional(Type.Object({ code: Type.String(), message: Type.String() })),
});
const Conversation = Type.Object({ id: Type.String() });

/** A tool for the scripted model to call (model.ts), with the tool's input. */
export type ToolCall = Readonly<Record<string, unknown>> & { readonly tool: string };

const CLIENT = join(ROOT, "stack/client.sh");
const LAUNCH = [CLIENT, "stack/web-server.sh", "node", "packages/server/src/main.ts"];

/** What scenarios use. Every call throws when Dipper refuses it, so nothing goes unmeasured. */
export class Dipper {
  private readonly server: ChildProcess;
  private readonly http: APIRequestContext;
  private readonly browser: Browser;

  private constructor(server: ChildProcess, http: APIRequestContext, browser: Browser) {
    this.server = server;
    this.http = http;
    this.browser = browser;
  }

  /** A server that has just started, and a Cube that has too. */
  static async start(log: string): Promise<Dipper> {
    execFileSync(CLIENT, ["docker", "compose", "restart", "cube"], { stdio: "ignore" });
    const out = openSync(log, "a");
    const settings = [
      `DIPPER_WEB_URL=${ORIGIN}`,
      // Sign-in is on, as on a host. Nobody is sent an email: the picker chooses people.
      `DIPPER_AUTH_SECRET=${randomBytes(24).toString("hex")}`,
      "DIPPER_POSTMARK_TOKEN=unused",
      "DIPPER_EMAIL_FROM=dipper@acme.com",
      "DIPPER_SANDBOX_RUNTIME=runsc",
      "DIPPER_AI_PRIVATE_HOSTS=127.0.0.1",
    ];
    const server = spawn("env", [...settings, ...LAUNCH, "--fixed-port"], {
      stdio: ["ignore", out, out],
    });
    const http = await request.newContext({ baseURL: ORIGIN, timeout: LIMIT_MS });
    const dipper = new Dipper(server, http, await chromium.launch());
    await dipper.ready();
    return dipper;
  }

  /** Waits for a query to answer, which takes the server and Cube. */
  private async ready(): Promise<void> {
    for (let tries = 0; ; tries += 1) {
      try {
        await this.command("maya@acme.com", "query.run", { measures: ["orders.count"] });
        return;
      } catch (error) {
        if (tries === 120 || this.server.exitCode !== null) {
          throw error;
        }
        await delay(1000);
      }
    }
  }

  async stop(): Promise<void> {
    await this.browser.close();
    await this.http.dispose();
    if (this.server.exitCode !== null) {
      throw new Error(`The web server ended by itself, with ${String(this.server.exitCode)}.`);
    }
    const ended = once(this.server, "exit");
    this.server.kill("SIGTERM");
    await ended;
  }

  /** Runs any command as a person, as the CLI does. */
  async command(person: string, name: string, input: object): Promise<unknown> {
    return this.post(person, `/api/commands/${name}`, input);
  }

  async post(person: string, path: string, data: object): Promise<unknown> {
    const response = await this.http.post(path, {
      data,
      headers: { ...as(person), origin: ORIGIN, "x-dipper-client": "cli" },
    });
    if (response.headers()["content-type"]?.includes("json") !== true) {
      if (!response.ok()) {
        throw new Error(`${path}: ${String(response.status())}`);
      }
      return undefined;
    }
    const reply = Value.Parse(Reply, await response.json());
    if (!reply.ok) {
      throw new Error(`${path}: ${reply.error?.code ?? ""} ${reply.error?.message ?? ""}`);
    }
    return reply.result;
  }

  /** Opens a page in this measurement's own browser, which no total counts. */
  async open(person: string, path: string): Promise<void> {
    const context = await this.browser.newContext({ extraHTTPHeaders: as(person) });
    try {
      const page = await context.newPage();
      await page.goto(`${ORIGIN}${path}`, { waitUntil: "networkidle", timeout: LIMIT_MS });
    } finally {
      await context.close();
    }
  }

  /** Sends one message in a new chat and waits for the reply's end. */
  async chat(person: string, call: ToolCall): Promise<void> {
    const { id } = Value.Parse(
      Conversation,
      await this.post(person, "/api/chat/conversations", {}),
    );
    const path = `/api/chat/conversations/${id}`;
    const message = { text: `[[${JSON.stringify(call)}]]`, requestId: crypto.randomUUID() };
    await this.post(person, `${path}/messages`, message);
    for (let tries = 0; tries < 240; tries += 1) {
      const kept = await (await this.http.get(path, { headers: as(person) })).text();
      if (kept.includes('"type":"agent"')) {
        if (kept.includes('"ok":false')) {
          throw new Error(`The chat's ${call.tool} failed.`);
        }
        return;
      }
      await delay(500);
    }
    throw new Error("The chat never answered.");
  }
}

const as = (person: string): Record<string, string> => ({
  cookie: `dipper_as=${encodeURIComponent(person)}`,
});
