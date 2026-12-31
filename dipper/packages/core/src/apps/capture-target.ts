import type { App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { RenderTarget } from "./render.ts";
import { FILE_ROWS } from "./render-limits.ts";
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
  slide?: string,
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
  if (app.slides !== undefined) {
    search.set("slidesExport", "1");
    if (slide !== undefined) {
      search.set("slide", slide);
    }
  }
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

/** However many tables share a file, each shows at least this many rows. */
const LEAST_ROWS = 20;

/** The page drawn for a PDF or PNG, whose cards grow to show what they would otherwise scroll. */
export function fileTarget(
  target: RenderTarget,
  app: App,
  component: string | undefined,
): RenderTarget {
  // A notebook draws a table for each step nothing else shows.
  const tables =
    app.analysis === true
      ? Object.keys(app.datasets ?? {}).length
      : placedComponents(app).filter((placed) => placed.component.type === "table").length;
  const share = component === undefined ? Math.floor(FILE_ROWS / Math.max(1, tables)) : FILE_ROWS;
  const url = new URL(target.url);
  url.searchParams.set("fileRows", String(Math.max(LEAST_ROWS, share)));
  return { ...target, url: url.href };
}
