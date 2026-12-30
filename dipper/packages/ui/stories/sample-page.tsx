// The page context a component reads outside an app page (page.ts), for stories of one component.
import type { App, DatasetResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import type { Load } from "../src/client/data/load.ts";
import { PageProvider, type Page } from "../src/client/page.ts";
import { sampleApi, WEEKLY_SALES } from "./sample.ts";

interface SamplePageProps {
  /** The app the page shows. Left out, Acme's weekly sales. */
  readonly app?: App;
  /** The state of each dataset the story's components read, by name. */
  readonly datasets?: Readonly<Record<string, Load<DatasetResult>>>;
  /** The commands the page runs. Left out, the sample's. */
  readonly api?: Page["api"];
  readonly children: ReactNode;
}

/** Draws `children` as if on Acme's weekly sales app, with these datasets. */
export function SamplePage({
  app = WEEKLY_SALES,
  datasets = {},
  api = sampleApi(),
  children,
}: SamplePageProps): ReactNode {
  const page: Page = {
    app,
    inputs: {},
    api,
    slotMap: {},
    datasets: new Map(Object.entries(datasets)),
    weekStart: "monday",
    timezone: "America/New_York",
  };
  return <PageProvider value={page}>{children}</PageProvider>;
}
