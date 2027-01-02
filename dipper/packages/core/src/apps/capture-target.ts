import { SLIDE_HEIGHT, type App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { MAX_SCREENSHOT_HEIGHT, type RenderTarget } from "./render.ts";
import { FILE_ROWS } from "./render-limits.ts";
import { placedComponents } from "./tree.ts";
import { inputsToSearch } from "./url.ts";

/** Throws not_found when the app has no component with the id. */
export function checkPlaced(app: App, component: string): void {
  if (!placedComponents(app).some((placed) => placed.component.id === component)) {
    throw new CommandError("not_found", `App ${app.id} has no component ${component}.`);
  }
}

/** Throws when the app isn't a deck, and not_found when the deck has no slide with the id. */
export function checkSlide(app: App, slide: string): void {
  if (app.slides === undefined) {
    throw new CommandError("invalid_input", `App ${app.id} is not a slide deck.`);
  }
  if (!app.slides.slides.some((item) => item.id === slide)) {
    throw new CommandError("not_found", `Slide deck ${app.id} has no slide ${slide}.`);
  }
}

/** Refuses a picture of a whole deck taller than an AI model reads, before a browser draws it. */
export function checkDeckFits(app: App): void {
  const shown = (app.slides?.slides ?? []).filter((slide) => slide.hidden !== true);
  const most = Math.floor(MAX_SCREENSHOT_HEIGHT / SLIDE_HEIGHT);
  if (shown.length > most) {
    throw new CommandError(
      "invalid_input",
      `The deck shows ${String(shown.length)} slides, and one picture holds ${String(most)}. Picture one at a time with slide: ${shown.map(({ id }) => id).join(", ")}.`,
    );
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
