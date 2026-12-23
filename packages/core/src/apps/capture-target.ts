import type { App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { RenderTarget } from "./render.ts";
import { placedComponents } from "./tree.ts";
import { inputsToSearch } from "./url.ts";

/** Throws not_found when the app has no component with the id. */
export function checkPlaced(app: App, component: string): void {
  if (!placedComponents(app).some((placed) => placed.component.id === component)) {
    throw new CommandError("not_found", `App ${app.id} has no component ${component}.`);
  }
}

/**
 * The app's page as the caller sees it, with a short-lived render token where sign-in is on, or
 * `?as=` on a local server using only the picker.
 */
export function appCaptureTarget(
  app: App,
  inputs: Readonly<Record<string, unknown>>,
  context: Context,
  missing: string,
): RenderTarget {
  if (app.workbook !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Spreadsheet screenshots and exports aren’t available. Use app.get to read the workbook.",
    );
  }
  if (app.custom !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Custom app exports aren’t available yet. Use view.screenshot for a picture.",
    );
  }
  const search = inputsToSearch(app, inputs);
  // Even the local picker must only draw saved results, never generate or open the editor's draft.
  search.set("summaryCached", "1");
  return pageTarget(app, search, context, missing);
}

export function pageTarget(
  app: App,
  search: URLSearchParams,
  context: Context,
  missing: string,
): RenderTarget {
  if (context.webUrl === undefined) {
    throw new CommandError("upstream", missing);
  }
  const caller = { owner: context.person.email, signal: context.signal };
  const { renderToken } = context;
  if (renderToken !== undefined) {
    return {
      ...caller,
      url: `${context.webUrl}/apps/${app.id}?${search.toString()}`,
      renderToken: () => renderToken({ kind: "app", app: app.id }),
    };
  }
  search.set("as", context.person.email);
  return { ...caller, url: `${context.webUrl}/apps/${app.id}?${search.toString()}` };
}
