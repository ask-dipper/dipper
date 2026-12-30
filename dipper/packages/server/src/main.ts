// Starts Dipper's web server: `pnpm web` from `dipper/`, against the fixture client.
// With --dev, Vite serves the browser code and reloads it on change, and the server moves to the
// next free port when another one, such as a second worktree's, holds its own. Sign-in starts when its
// settings are set (.env.example), and usage events and pins then live in its database. This
// process makes Dipper's scheduled passes (timers.ts). Errors, logs, and warnings go to the container's output
// (telemetry/log.ts). The chat's agent always starts, and answers once an AI model is named: with
// --model, in Settings, or in dipper.config.yaml, with no restart.
// `pnpm web:chat` names one and signs in to it with the developer's own Pi login.
import { setDefaultResultOrder } from "node:dns";
import { parseArgs } from "node:util";
import { openAgent, type Agent } from "@dipper/agent";
import {
  clockOf,
  configureCubeGate,
  cubeShare,
  openMcpServers,
  readConfig,
  readWorkerCount,
  THINKING_LEVELS,
  writeServerAddress,
  ThinkingLevel,
  type Config,
  type McpServers,
  type Stores,
} from "@dipper/core";
import { Value } from "typebox/value";
import { openHomeMirror } from "./home-mirror.ts";
import { chatAgentOptions, warnNoHostLimit } from "./chat-agent.ts";
import { onFreePort } from "./free-port.ts";
import { portsOf } from "./agent-ports.ts";
import { createReadPool, type ReadPool } from "./read-pool.ts";
import { readerConfig } from "./read-protocol.ts";
import { readWorker } from "./read-threads.ts";
import { servicesFor, type Services } from "./services.ts";
import { startServer } from "./server.ts";
import { closeServer, runUntilShutdown } from "./shutdown.ts";
import { log } from "./telemetry/log.ts";
import { watchModelStreams } from "./telemetry/model-streams.ts";
import { openPasses, startTimers } from "./timers.ts";
import { openStores } from "./usage.ts";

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
  services: Services,
  resources: AsyncDisposableStack,
) {
  const thinking = thinkingArg(values.thinking);
  return openAgent(settings, {
    ...(values.model === undefined ? {} : { model: values.model }),
    ...(thinking === undefined ? {} : { thinking }),
    ...chatAgentOptions(settings, kept, services),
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
async function openSignIn(config: Config, mcp: McpServers, { audit }: Stores) {
  if (config.auth === undefined) {
    return undefined;
  }
  const { signInFor } = await import("./sign-in.ts");
  return signInFor(config, config.auth, {
    forgetPerson: async (person) => mcp.forgetPerson(person),
    audit,
  });
}

/**
 * The threads that answer people's reads (read-pool.ts), or none where the machine or the settings
 * leave no room for one. They share Cube's turns with this thread while any of them runs.
 */
function openReaders(stores: Stores, resources: AsyncDisposableStack): ReadPool | undefined {
  const size = readWorkerCount(config);
  if (config.databaseUrl === undefined || size === 0) {
    return undefined;
  }
  const readers = createReadPool({
    size,
    thread: readWorker({
      config: readerConfig(config),
      databaseUrl: config.databaseUrl,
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

// Some hosts reach the internet over an IPv6 route that resets connections, which cuts AI replies off
// partway. Try a name's IPv4 addresses first. Node still falls back to IPv6 when IPv4 can't connect.
setDefaultResultOrder("ipv4first");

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
  const mcp = openMcpServers(config, stores.keychain);
  const signIn = await openSignIn(config, mcp, stores);
  if (signIn !== undefined) {
    resources.defer(signIn.close);
  }
  const running: { agent?: Agent } = {};
  const ports = async () => portsOf(running.agent)();
  const schedule = openPasses(config, stores, ports, { chat: () => running.agent?.work, mcp });
  const services = servicesFor(config, { stores, mcp, signIn, agent: ports, schedule });
  const agent = await openChat(config, stores, services, resources);
  running.agent = agent;
  resources.defer(async () => agent.close());
  const readers = openReaders(stores, resources);
  const server = await startServer(config, {
    agent,
    dev: values.dev,
    stores,
    mcp,
    services,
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
  stops.push(...startTimers(schedule, config.client, clockOf(config)));
  if (config.webUrl !== undefined) {
    // Where the CLI on this machine sends its commands, whichever port this server took.
    resources.defer(await writeServerAddress(config, config.webUrl));
    log("info", "web_server_started", { url: config.webUrl });
  }
});
