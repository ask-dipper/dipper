// The commands that draw an app's draft (concept/edit-lifecycle.md#app-drafts): the same
// reads as the published app's, each asking for the draft.
import type { DraftView } from "@dipper/core/browser";
import type { AppApi, DraftRead } from "../api.ts";
import { canBridge } from "../custom-code/bridge.ts";

/**
 * Which open Cube drafts the page's data was read with. The page draws afresh when it changes, so
 * rows never outlive the edit, publish, or discard of a cube's draft.
 */
export const cubeDraftsKey = (view: Pick<DraftView, "cubeDrafts"> | undefined): string =>
  view?.cubeDrafts === undefined ? "" : JSON.stringify(view.cubeDrafts);

const draftCode = (bundle: AppApi["bundleComponent"]): Pick<AppApi, "bundleComponent"> =>
  bundle === undefined
    ? {}
    : { bundleComponent: async (app, component) => bundle(app, component, { draft: true }) };

/** Catalogs other than the dashboard's own filter and split choices are always published. */
function catalogs({ listCubes, listApps, getApp, listMetrics, listEvents }: AppApi) {
  return {
    ...(listCubes === undefined ? {} : { listCubes }),
    ...(listApps === undefined ? {} : { listApps }),
    ...(getApp === undefined ? {} : { getApp }),
    ...(listMetrics === undefined ? {} : { listMetrics }),
    ...(listEvents === undefined ? {} : { listEvents }),
  };
}

/**
 * A draft has no exports. Only share the live page's row cache when the heading shows no cube
 * drafts, and pin those reads to the live model until the page learns of the next cube change.
 * Otherwise the wrapper itself is a new cache source for each set of draft versions.
 */
export function draftReads(
  reads: AppApi,
  {
    cubeDrafts,
    publishedCubes = cubeDrafts === "",
  }: Pick<DraftRead, "publishedCubes"> & { readonly cubeDrafts?: string } = {},
): AppApi {
  const read: DraftRead = { draft: true, ...(publishedCubes ? { publishedCubes } : {}) };
  const { filters, summary, listSplitDimensions, bundleComponent } = reads;
  return {
    ...(publishedCubes ? { datasetSource: reads } : {}),
    ...(canBridge(reads) ? { bridge: reads } : {}),
    ...catalogs(reads),
    ...(filters === undefined ? {} : { filters: async (app) => filters(app, read) }),
    ...(summary === undefined
      ? {}
      : { summary: async (request, signal) => summary({ ...request, ...read }, signal) }),
    runDataset: async (app, dataset, inputs, options) =>
      reads.runDataset(app, dataset, inputs, { ...options, ...read }),
    options: async (app, input, asked) => reads.options(app, input, { ...asked, ...read }),
    ...draftCode(bundleComponent),
    ...(listSplitDimensions === undefined
      ? {}
      : { listSplitDimensions: async (app, dataset) => listSplitDimensions(app, dataset, read) }),
  };
}
