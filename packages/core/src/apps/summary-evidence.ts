// Send the columns the chosen cards actually show, not the app file or every field in their
// datasets. Within a view each dataset runs once, using the same path as dataset.run.
import {
  boundOf,
  compareSource,
  comparedValue,
  kpi,
  numberFormatOf,
  sparklineSource,
  withLabels,
  type DataComponent,
  type DatasetResult,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { maskContacts, seesContacts } from "../privacy/mask.ts";
import { afterCoverage } from "../query/coverage.ts";
import { within } from "../upstream.ts";
import { appCaptureTarget } from "./capture-target.ts";
import { capturePage, MAX_SCREENSHOT_BYTES } from "./render.ts";
import { datasetRunner, runSparkline } from "./run.ts";
import type { SummaryView } from "./summary-view.ts";

const MAX_DATA = 48_000;
const MAX_IMAGES = 3;

function period(data: DatasetResult["current"], fields: string[], limit: number) {
  return {
    dates: data.dates,
    truncated: data.truncated || data.rows.length > limit,
    rows: data.rows.slice(0, limit).map((row) => fields.map((name) => row[name])),
  };
}

interface Reads {
  run: ReturnType<typeof datasetRunner>;
  split: (dataset: string) => Promise<DatasetResult>;
  limit: number;
}

/** A KPI's number can stay put even as its trend changes. Include the values the line plots. */
async function trend(card: DataComponent, { run, split, limit }: Reads) {
  const source = sparklineSource(card);
  if (!source || !kpi.is(card)) {
    return undefined;
  }
  const result = await (source.split ? split : run)(source.dataset);
  const date = result.columns.find((column) => column.type === "time");
  const fields = date ? [date.name, card.field] : [card.field];
  return {
    fields,
    current: period(result.current, fields, limit),
    comparison: result.comparison && period(result.comparison, fields, limit),
  };
}

async function cardData(card: DataComponent, reads: Reads) {
  const { run, limit } = reads;
  const result = await run(card.dataset);
  const shown = boundOf(card).shown(result.columns);
  const columns = withLabels(result.columns, "labels" in card ? card.labels : undefined).filter(
    ({ name }) => shown.includes(name),
  );
  const fields = columns.map(({ name }) => name);
  const compare = compareSource(card);
  const prior = compare && "dataset" in compare ? await run(compare.dataset) : undefined;
  const baseline = compare ? comparedValue(compare, prior?.current.rows ?? []) : undefined;
  const count = kpi.is(card) ? 1 : limit;
  return {
    id: card.id,
    type: card.type,
    title: card.title,
    columns: columns.map(({ name, title, format }) => ({
      name,
      title,
      format: numberFormatOf(card, name) ?? format,
    })),
    current: period(result.current, fields, count),
    baseline,
    trend: await trend(card, reads),
    comparison:
      compare || !result.comparison ? undefined : period(result.comparison, fields, count),
    note: result.note,
  };
}

export async function summaryData(
  ctx: Context,
  view: SummaryView,
  asOf: string | null,
): Promise<{ data: string; covered: boolean }> {
  const { app, inputs, sources } = view;
  const read = afterCoverage(ctx, asOf);
  const reads: Reads = {
    run: datasetRunner(read.context, { app, inputs }),
    split: async (dataset) => runSparkline(read.context, { app, inputs, dataset }),
    limit: Math.max(1, Math.floor(200 / sources.length)),
  };
  const cards = [];
  for (const source of sources) {
    cards.push(await cardData(source, reads));
  }
  const facts = { app: app.title, inputs, cards };
  const data = JSON.stringify(seesContacts(ctx.person.scopes) ? facts : maskContacts(facts));
  if (data.length > MAX_DATA) {
    throw new CommandError(
      "invalid_input",
      "This summary has too much data. Select fewer components or narrow the filters.",
    );
  }
  return { data, covered: read.asOf !== null };
}

/** Screenshots are supplementary. Never include another summary, a full page, or an unrelated
 * component. Chromium opens the viewer's own app, with the same draft and effective filters. */
export async function summaryImages(ctx: Context, view: SummaryView): Promise<string[]> {
  // A browser image can contain an unflagged address. The JSON masking backstop
  // can't scrub pixels, so only include images for viewers with contact access.
  if (
    view.summary.screenshots !== true ||
    ctx.webUrl === undefined ||
    !seesContacts(ctx.person.scopes)
  ) {
    return [];
  }
  const target = appCaptureTarget(
    view.app,
    view.inputs,
    ctx,
    "Screenshots need Dipper's web server.",
  );
  const url = new URL(target.url);
  url.searchParams.set("summaryCapture", "1");
  if (view.draft) {
    url.searchParams.set("summaryDraft", "1");
  }
  const charts = view.sources.filter((card) => !kpi.is(card) && card.type !== "table");
  const selected = charts.length > 0 ? charts : view.sources;
  return captureCards(ctx, { ...target, url: url.href }, selected.slice(0, MAX_IMAGES));
}

async function captureCards(
  ctx: Context,
  target: ReturnType<typeof appCaptureTarget>,
  cards: DataComponent[],
) {
  const images: string[] = [];
  const capture = ctx.capture ?? capturePage;
  const signal = within(30_000, ctx.signal);
  for (const { id } of cards) {
    if (signal.aborted) {
      break;
    }
    try {
      const bytes = await capture({ ...target, component: id, format: "jpeg", signal });
      if (bytes.length <= MAX_SCREENSHOT_BYTES) {
        images.push(bytes.toString("base64"));
      }
    } catch {
      // A browser failure should not discard the data or the successful images.
      continue;
    }
  }
  return images;
}
