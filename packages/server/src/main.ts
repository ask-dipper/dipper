// Starts Dipper's web server: `pnpm web` from the repo root, against the fixture client.
// With --dev, Vite serves the browser code and reloads it on change, and the server moves to the
// next free port when another one, such as a second worktree's, holds its own. Sign-in starts when its
// settings are set (.env.example), and usage events and pins then live in its database. This
// process runs their nightly rollup. Errors, logs, and warnings go to the container's output
// (telemetry/log.ts). The chat opens when an AI model is named, with --model or in
// dipper.config.yaml, and admins open and close it in Settings (chat-host.ts).
// `pnpm web:chat` names one and signs in to it with the developer's own Pi login.
import { parseArgs } from "node:util";
import { readConfig, THINKING_LEVELS, ThinkingLevel, type Config } from "@dipper/core";
import { Value } from "typebox/value";
import { alertPass, startAlerts } from "./alerts.ts";
import { startHistoryTrimBuilds } from "./history-trim-builds.ts";
import { mirrorPass, openHomeMirror, startHomeMirror } from "./home-mirror.ts";
import { routinePass, startRoutines } from "./routines.ts";
import { openChatHost } from "./chat-host.ts";
import { onFreePort } from "./free-port.ts";
import { startSummaries } from "./summaries.ts";
import { startServer } from "./server.ts";
import { closeServer, runUntilShutdown } from "./shutdown.ts";
import { log } from "./telemetry/log.ts";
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

/** A local server using the person picker needs none of the sign-in providers. */
async function openSignIn(config: Config) {
  if (config.auth === undefined) {
    return undefined;
  }
  const { signInFor } = await import("./sign-in.ts");
  return signInFor(config, config.auth);
}

const settings = readConfig(undefined, { development: values.dev });
const config =
  values.dev && !values["fixed-port"] && settings.webUrl !== undefined
    ? { ...settings, webUrl: await onFreePort(settings.webUrl) }
    : settings;
await runUntilShutdown(async (resources, shutdown) => {
  const homeMirror = await openHomeMirror(config);
  if (homeMirror !== undefined) {
    resources.defer(homeMirror.close);
  }
  const stores = { ...(await openStores(config)), homeMirror };
  resources.defer(stores.close);
  const signIn = await openSignIn(config);
  if (signIn !== undefined) {
    resources.defer(signIn.close);
  }
  const thinking = thinkingArg(values.thinking);
  const chat = await openChatHost(config, {
    stores,
    tokens: signIn?.tokens,
    ...(values.model === undefined ? {} : { model: values.model }),
    ...(thinking === undefined ? {} : { thinking }),
  });
  resources.defer(chat.close);
  const server = await startServer(config, { chat, dev: values.dev, stores, signIn, shutdown });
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
  stops.push(startNightly(stores.rollUp), startAlerts(alertPass(config, stores), config));
  const stopTrimBuilds = startHistoryTrimBuilds(config, stores);
  if (stopTrimBuilds !== undefined) {
    stops.push(stopTrimBuilds);
  }
  const routineRunner = () => chat.now()?.agent.routineRunner;
  stops.push(
    startRoutines(routinePass(config, stores, routineRunner), config),
    startSummaries(config, stores, () => chat.now()?.agent.summaryWriter),
  );
  if (homeMirror !== undefined) {
    stops.push(startHomeMirror(mirrorPass(config, stores, homeMirror)));
  }
  if (config.webUrl !== undefined) {
    log("info", "web_server_started", { url: config.webUrl });
  }
});
