// A page for a component's tests: an app whose datasets have loaded, on Acme's calendar, over an
// Api whose commands fail unless the test passes its own.
import type { App, Component, DatasetResult } from "@dipper/core/browser";
import { render, type RenderResult } from "@testing-library/react";
import type { Api } from "../../../src/client/api.ts";
import { CALENDAR, fakeApi } from "../fake-api.ts";
import { PageProvider, type Page } from "../../../src/client/page.ts";
import { ComponentView } from "../../../src/client/components/kinds/component.tsx";

type Results = Readonly<Record<string, DatasetResult>>;

/** The page of an app whose datasets loaded these results. */
export function pageOf(app: App, results: Results = {}, commands: Partial<Api> = {}): Page {
  const datasets = new Map(
    Object.entries(results).map(([name, value]) => [name, { state: "loaded" as const, value }]),
  );
  return { app, api: fakeApi(commands), inputs: {}, slotMap: {}, datasets, ...CALENDAR };
}

/** Draws one component on the page of an app whose datasets loaded these results. */
export function renderComponent(app: App, component: Component, results: Results): RenderResult {
  return render(
    <PageProvider value={pageOf(app, results)}>
      <ComponentView component={component} />
    </PageProvider>,
  );
}
