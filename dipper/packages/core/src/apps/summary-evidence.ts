// Send the columns the chosen cards actually show, not the app file or every field in their
// datasets. Within a view each dataset runs once, using the same path as dataset.run.
import { createHash, type Hash } from "node:crypto";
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

function period(
  data: DatasetResult["current"],
  fields: string[],
  { limit, overflow }: { limit: number; overflow?: Hash },
) {
  // A plot may draw more rows than we can send. Track the rest without copying the dataset
  // into the model prompt or persisting the points themselves.
  if (overflow && data.rows.length > limit) {
    for (const row of data.rows.slice(limit)) {
      overflow.update(JSON.stringify(fields.map((name) => row[name])));
    }
  }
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
  overflow: Hash;
  signal: AbortSignal | undefined;
}

/** A KPI's number can stay put even as its trend changes. Include the values the line plots. */
async function trend(card: DataComponent, reads: Reads) {
  const source = sparklineSource(card);
  if (!source || !kpi.is(card)) {
    return undefined;
  }
  const load = source.split ? reads.split : reads.run;
  const result = await load(source.dataset).catch((error: unknown) => {
    if (
      error instanceof CommandError &&
      error.code === "upstream" &&
      reads.signal?.aborted !== true
    ) {
      return null;
    }
    throw error;
  });
  if (!result) {
    return null;
  }
  const date = result.columns.find((column) => column.type === "time");
  const fields = date ? [date.name, card.field] : [card.field];
  return {
    fields,
    current: period(result.current, fields, reads),
    comparison: result.comparison && period(result.comparison, fields, reads),
  };
}

/** What a KPI's own comparison holds, which overrides any date comparison on its dataset. */
async function comparedWith(card: DataComponent, run: Reads["run"]) {
  const compare = compareSource(card);
  if (compare === undefined) {
    return undefined;
  }
  const prior = "dataset" in compare ? await run(compare.dataset) : undefined;
  return {
    baseline: comparedValue(compare, prior?.current.rows ?? []),
    ungoverned: prior?.ungoverned,
  };
}

async function cardData(card: DataComponent, reads: Reads) {
  const { run } = reads;
  const result = await run(card.dataset);
  const shown = boundOf(card).shown(result.columns);
  const columns = withLabels(result.columns, "labels" in card ? card.labels : undefined).filter(
    ({ name }) => shown.includes(name),
  );
  const fields = columns.map(({ name }) => name);
  const compare = await comparedWith(card, run);
  const sample = kpi.is(card) ? { limit: 1 } : reads;
  return {
    id: card.id,
    type: card.type,
    title: card.title,
    columns: columns.map(({ name, title, format }) => ({
      name,
      title,
      format: numberFormatOf(card, name) ?? format,
    })),
    current: period(result.current, fields, sample),
    baseline: compare?.baseline,
    trend: await trend(card, reads),
    comparison:
      compare || !result.comparison ? undefined : period(result.comparison, fields, sample),
    note: result.note,
    ungoverned: result.ungoverned ?? compare?.ungoverned,
  };
}

export async function summaryData(
  ctx: Context,
  view: SummaryView,
  asOf: string | null,
): Promise<{ data: string; fingerprint: string; covered: boolean }> {
  const { app, inputs, sources, draft } = view;
  const read = afterCoverage(ctx, asOf);
  const reads: Reads = {
    run: datasetRunner(read.context, { app, inputs, draft }),
    split: async (dataset) => runSparkline(read.context, { app, inputs, dataset }),
    limit: Math.max(1, Math.floor(200 / sources.length)),
    overflow: createHash("sha256"),
    signal: ctx.signal,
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
  // When a supplementary trend was unavailable, check for its recovery even if the
  // publication time hasn't advanced. The headline number is still usable.
  const covered = read.asOf !== null && cards.every((card) => card.trend !== null);
  return { data, covered, fingerprint: reads.overflow.update(data).digest("hex") };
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
    // If the data used only published cubes, the image must too, even if a draft just opened.
    if (ctx.cube.draft === undefined) {
      url.searchParams.set("publishedCubes", "1");
    }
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
