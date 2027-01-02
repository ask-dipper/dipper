// Lets a test of a custom app's draft save, without keeping anything. Dipper's own browser asks the
// web server to read and save records and preferences, and this answers those requests first, from a
// copy of the draft's preview records that lasts as long as the run. The browser's sign-in still
// only reads, so a write this misses is refused (concept/custom-apps.md#testing-a-custom-app).
import type { Route } from "playwright";
import { copiedCustomState } from "../apps/custom/state-store.ts";
import type { RenderTarget } from "../apps/render.ts";
import { failure, type Envelope } from "../calls/command.ts";
import type { Command, Context } from "../command.ts";
import { fieldsOf } from "../json.ts";
import {
  appCustomPrefGet,
  appCustomPrefSet,
  appTableDelete,
  appTableFind,
  appTableInsert,
  appTableUpdate,
} from "./app-custom-state.ts";

const COMMANDS = new Map<string, Command>(
  [
    appCustomPrefGet,
    appCustomPrefSet,
    appTableDelete,
    appTableFind,
    appTableInsert,
    appTableUpdate,
  ].map((command) => [command.name, command]),
);
const PATH = "/api/commands/";

const commandAt = ({ pathname }: URL): Command | undefined =>
  pathname.startsWith(PATH) ? COMMANDS.get(pathname.slice(PATH.length)) : undefined;

/** Runs one of these commands on the copy, for this app's draft alone. */
export async function onScratch(
  command: Command,
  input: unknown,
  context: Context,
  app: string,
): Promise<Envelope> {
  const fields = fieldsOf(input);
  if (fields.get("app") !== app || fields.get("draft") !== true) {
    return failure("forbidden", "A test reads and saves only its own draft's records.");
  }
  try {
    return await command.execute(input, context);
  } catch {
    // Nothing waits on a route, so a throw here would end the process instead of failing the step.
    return failure("upstream", "Dipper couldn't reach the draft's preview data.");
  }
}

/** The draft's page for a test, whose saves go to a copy. Without storage here, it only reads. */
export function scratchTarget(target: RenderTarget, context: Context, app: string): RenderTarget {
  if (context.customState === undefined) {
    return target;
  }
  const url = new URL(target.url);
  url.searchParams.set("customScratch", "1");
  const copy = { ...context, customState: copiedCustomState(context.customState) };
  const answer = async (route: Route): Promise<void> => {
    const request = route.request();
    const command = commandAt(new URL(request.url()));
    if (command === undefined || request.method() !== "POST") {
      return route.fallback();
    }
    return route.fulfill({
      json: await onScratch(command, request.postDataJSON(), copy, app),
    });
  };
  return {
    ...target,
    url: url.href,
    prepare: async (page) => {
      await page.route(
        (asked) => asked.origin === url.origin && commandAt(asked) !== undefined,
        answer,
      );
    },
  };
}
