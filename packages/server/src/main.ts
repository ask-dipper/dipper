// Starts Dipper's web server: `pnpm web` from the repo root, against the fixture client.
// With --dev, Vite serves the browser code and reloads it on change, and the server moves to the
// next free port when another one, such as a second worktree's, holds its own. Sign-in starts when its
// settings are set (.env.example), and usage events and pins then live in its database. This
// process runs their nightly rollup. Errors, logs, and warnings go to the container's output
// (telemetry/log.ts). The chat's agent always starts, and answers once an AI model is named: with
// --model, in Settings, or in dipper.config.yaml, with no restart.
// `pnpm web:chat` names one and signs in to it with the developer's own Pi login.
import { parseArgs } from "node:util";
import { openAgent } from "@dipper/agent";
import {
  configureCubeGate,
  cubeShare,
  openMcpServers,
  readConfig,
  readWorkerCount,
  THINKING_LEVELS,
  ThinkingLevel,
  type Config,
  type McpServers,
  type Stores,
  type TokenStore,
} from "@dipper/core";
import { Value } from "typebox/value";
import { startAlerts } from "./alerts.ts";
import { startHistoryTrimBuilds } from "./history-trim-builds.ts";
import { openHomeMirror, startHomeMirror } from "./home-mirror.ts";
import { startRoutines } from "./routines.ts";
import { chatAgentOptions, warnNoHostLimit } from "./chat-agent.ts";
import { onFreePort } from "./free-port.ts";
import { createReadPool, type ReadPool } from "./read-pool.ts";
import { readerConfig } from "./read-protocol.ts";
import { readWorker } from "./read-threads.ts";
import { startSummaries } from "./summaries.ts";
import { startServer } from "./server.ts";
import { closeServer, runUntilShutdown } from "./shutdown.ts";
import { log } from "./telemetry/log.ts";
import { watchModelStreams } from "./telemetry/model-streams.ts";
import { openStores, startNightly } from "./usage.ts";

const { values } = parseArgs({
  options: {
    dev: { type: "boolean", default: false },
    "fixed-port": { type: "boolean", default: false },
    model: { type: "string" },
    thinking: { type: "string" },
  },
});

function thinkingArg(value: string | undefined): ThinkingLevel | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Value.Check(ThinkingLevel, value)) {
    throw new Error(`--thinking must be one of ${THINKING_LEVELS.join(", ")}, not "${value}".`);
  }
  return value;
}

/**
 * The in-app agent on the AI model --model names, such as openai-codex/gpt-6.2-sol on a
 * developer's machine, or else the client's primary one. Until there is either, chat is off. Its runs
 * are written to the usage ledger, and its commands reach the drafts and stores as the web's do.
 */
async function openChat(
  settings: Config,
  kept: Stores,
  { tokens, mcp }: { readonly tokens: TokenStore | undefined; readonly mcp: McpServers },
  resources: AsyncDisposableStack,
) {
  const thinking = thinkingArg(values.thinking);
  return openAgent(settings, {
    ...(values.model === undefined ? {} : { model: values.model }),
    ...(thinking === undefined ? {} : { thinking }),
    ...chatAgentOptions(settings, kept, { tokens, mcp }),
    observeOpenAI: (transport) => {
      const streams = watchModelStreams((fields) => {
        log("warn", "model_stream_interrupted", fields);
      }, transport);
      resources.defer(streams.close);
      return streams.fetch;
    },
  });
}

/** A local server using the person picker needs none of the sign-in providers. */
async function openSignIn(config: Config, mcp: McpServers) {
  if (config.auth === undefined) {
    return undefined;
  }
  const { signInFor } = await import("./sign-in.ts");
  return signInFor(config, config.auth, async (person) => mcp.forgetPerson(person));
}

/**
 * The threads that answer people's reads (read-pool.ts), or none where the machine or the settings
 * leave no room for one. They share Cube's turns with this thread while any of them runs.
 */
function openReaders(stores: Stores, resources: AsyncDisposableStack): ReadPool | undefined {
  const size = readWorkerCount(config);
  if (config.auth === undefined || size === 0) {
    return undefined;
  }
  const readers = createReadPool({
    size,
    thread: readWorker({
      config: readerConfig(config),
      databaseUrl: config.auth.databaseUrl,
      workers: size,
      homeMirror: stores.homeMirror !== undefined,
    }),
    usage: stores.usage,
    serving: (yes) => {
      const { warehouse } = config.cube;
      configureCubeGate(cubeShare({ warehouse, workers: yes ? size : 0, thread: "main" }));
    },
  });
  resources.defer(readers.close);
  return readers;
}

const settings = readConfig(undefined, { development: values.dev });
const config =
  values.dev && !values["fixed-port"] && settings.webUrl !== undefined
    ? { ...settings, webUrl: await onFreePort(settings.webUrl) }
    : settings;
warnNoHostLimit(config);
await runUntilShutdown(async (resources, shutdown) => {
  const homeMirror = await openHomeMirror(config);
  if (homeMirror !== undefined) {
    resources.defer(homeMirror.close);
  }
  const stores = { ...(await openStores(config)), homeMirror };
  resources.defer(stores.close);
  const mcp = openMcpServers(config, stores.mcpVault);
  const signIn = await openSignIn(config, mcp);
  if (signIn !== undefined) {
    resources.defer(signIn.close);
  }
  const agent = await openChat(config, stores, { tokens: signIn?.tokens, mcp }, resources);
  resources.defer(async () => agent.close());
  const readers = openReaders(stores, resources);
  const server = await startServer(config, {
    agent,
    dev: values.dev,
    stores,
    mcp,
    signIn,
    readers,
    shutdown,
  });
  const stops = [async () => closeServer(server)];
  resources.defer(async () => {
    const settled = await Promise.allSettled(stops.map(async (stop) => stop()));
    const failures: unknown[] = [];
    for (const result of settled) {
      if (result.status === "rejected") {
        failures.push(result.reason);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Could not stop the web server or its schedules.");
    }
  });
  readers?.start();
  stops.push(startNightly(stores.rollUp), startAlerts(config, stores));
  const stopTrimBuilds = startHistoryTrimBuilds(config, stores);
  if (stopTrimBuilds !== undefined) {
    stops.push(stopTrimBuilds);
  }
  stops.push(startRoutines(config, stores, agent), startSummaries(config, stores, agent));
  if (homeMirror !== undefined) {
    stops.push(startHomeMirror(config, stores, homeMirror));
  }
  if (config.webUrl !== undefined) {
    log("info", "web_server_started", { url: config.webUrl });
  }
});
