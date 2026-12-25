// A stand-in AI provider on this machine, and an admin's context to run the ai.* commands in, for
// their tests. The provider lists its models for one key and refuses every other.
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiCatalog, AiTrial } from "../ai/ai-catalog.ts";
import { aiHostOf } from "../ai/host.ts";
import { aiKeysOf } from "../ai/keys.ts";
import type { AiModel } from "../ai/schemas.ts";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";
import type { Config } from "../config.ts";
import { runCommand } from "../registry.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { memoryLedger } from "../usage/memory.ts";

export const GOOD_KEY = "sk-good-key-abcd";

interface FakeProvider {
  readonly base: string;
  /** The path and key of each request, in order. */
  readonly asked: string[];
  readonly close: () => void;
}

/** A provider whose list has a model Dipper knows, one it doesn't, and one that can't chat. */
export async function startFakeProvider(): Promise<FakeProvider> {
  const asked: string[] = [];
  const server: Server = createServer((request, response) => {
    const { authorization = "" } = request.headers;
    asked.push(`${request.url ?? ""} ${authorization}`);
    const accepted = authorization === `Bearer ${GOOD_KEY}` || request.url === "/open/models";
    response.statusCode = accepted ? 200 : 401;
    const ids = ["acme-large", "gpt-6.2-sol", "text-embedding-9"];
    response.end(
      accepted
        ? JSON.stringify({ data: ids.map((id) => ({ id })) })
        : `{"error":"Wrong key: ${authorization}"}`,
    );
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    base: `http://127.0.0.1:${String(port)}`,
    asked,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const known = (model: string, name: string): AiModel => ({
  model,
  name,
  contextWindow: 400_000,
  maxOutput: 64_000,
  images: true,
  reasoning: true,
  price: { input: 2, output: 10 },
  known: true,
});

const KNOWN = [
  known("openai/gpt-6.2-sol", "GPT-6.2 Sol"),
  known("openai/gpt-6-luna", "GPT-6 Luna"),
  known("anthropic/claude-large", "Claude Large"),
  known("google/gemini-9", "Gemini 9"),
];

const USAGE = {
  costUsd: 0.25,
  inputTokens: 10,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** What Dipper knows of models, with an answer for ai.model.test. */
export function fakeCatalog(
  trial: AiTrial = { ok: true, usage: USAGE, hostKey: false },
  pinnedModel?: string,
): AiCatalog {
  return {
    known: (provider) => KNOWN.filter(({ model }) => model.startsWith(`${provider}/`)),
    find: (model) => KNOWN.find((each) => each.model === model),
    test: async () => Promise.resolve(trial),
    ...(pinnedModel === undefined ? {} : { pinnedModel }),
  };
}

type KeyConfig = Pick<Config, "aiServerKeys" | "decisions" | "aiHostLimit" | "aiLocal">;

interface AiAdmin {
  readonly context: Context;
  readonly dataDir: string;
  /** Runs a command as the admin, with any of the context changed. */
  readonly run: (name: string, input?: unknown, more?: Partial<Context>) => Promise<Envelope>;
  /** The text of dipper.config.yaml now. */
  readonly file: () => Promise<string>;
}

/** Maya, an admin signed in on the web, in a new workspace whose dipper.config.yaml is this. */
export async function aiAdmin(
  config: string,
  server: KeyConfig = {},
  history = false,
): Promise<AiAdmin> {
  const repoDir = await clientRepoWith("dipper.config.yaml", config, history);
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-ai-"));
  const auth = { secret: "a sign-in secret of 32 characters", databaseUrl: "unused" };
  const context: Context = {
    ...contextIn(repoDir, "maya@acme.com", { apiUrl: "http://localhost:1", secret: "test" }),
    surface: { name: "web", via: "session" },
    aiKeys: aiKeysOf(
      { auth, dataDir, ...server },
      { keychain: memoryKeychain(), serverKey: (provider) => `server-key-of-${provider}` },
    ),
    aiHost: aiHostOf(server),
    aiNetwork: { privateHosts: [], local: true },
    aiCatalog: fakeCatalog(),
    ledger: memoryLedger(),
  };
  return {
    context,
    dataDir,
    run: async (name, input = {}, more = {}) => runCommand(name, input, { ...context, ...more }),
    file: async () => readFile(join(repoDir, "dipper.config.yaml"), "utf8"),
  };
}
