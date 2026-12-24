// The commands that draw an app's draft (concept/edit-lifecycle.md#app-drafts): the same
// reads as the published app's, each asking for the draft.
import type { AppApi } from "../api.ts";

const draftCode = (bundle: AppApi["bundleComponent"]): Pick<AppApi, "bundleComponent"> =>
  bundle === undefined
    ? {}
    : { bundleComponent: async (app, component) => bundle(app, component, { draft: true }) };

/**
 * The commands that draw an app, reading its draft instead of the published app. It has no
 * exports, which render the published app.
 */
export function draftReads(reads: AppApi): AppApi {
  const {
    filters,
    listCubes,
    summary,
    listApps,
    getApp,
    listMetrics,
    listGaps,
    listEvents,
    listSplitDimensions,
    bundleComponent,
  } = reads;
  return {
    datasetSource: reads,
    ...(filters ? { filters: async (app: string) => filters(app, true) } : {}),
    ...(listCubes === undefined ? {} : { listCubes }),
    ...(summary === undefined
      ? {}
      : { summary: async (request, signal) => summary({ ...request, draft: true }, signal) }),
    runDataset: async (app, dataset, inputs, options) =>
      reads.runDataset(app, dataset, inputs, { ...options, draft: true }),
    options: async (app, input) => reads.options(app, input, true),
    ...(listApps === undefined ? {} : { listApps }),
    ...(getApp === undefined ? {} : { getApp }),
    ...(listMetrics === undefined ? {} : { listMetrics }),
    ...(listGaps === undefined
      ? {}
      : { listGaps: async (app, components) => listGaps(app, components, true) }),
    ...(listEvents === undefined ? {} : { listEvents }),
    ...draftCode(bundleComponent),
    ...(listSplitDimensions === undefined
      ? {}
      : { listSplitDimensions: async (app, dataset) => listSplitDimensions(app, dataset, true) }),
  };
}
