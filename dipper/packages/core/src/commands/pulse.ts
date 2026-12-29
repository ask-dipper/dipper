// Phone Pulse commands (concept/phone.md#pulse): read and customize a person's phone metrics
// (synced with desktop Home by default, or custom), and read one metric over 7 or 30 completed
// days from the Home mirror.
import Type from "typebox";
import { personOf } from "../access/person.ts";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { STARTER } from "../home/desk-store.ts";
import {
  DEFAULT_PULSE_MODE,
  DEFAULT_PULSE_PERIOD,
  PULSE_RANGES,
  PulseMode,
  PulsePeriod,
  PulseResult,
} from "../home/pulse-schema.ts";
import type { PulseChoice } from "../home/pulse-store.ts";
import { homePeriod } from "../home/range.ts";
import { datedMetrics, dayOf } from "../home/tile.ts";
import { kept } from "../kept.ts";
import {
  HOME_METRICS,
  HomeMetricReading,
  type DatedMetric,
  type HomeMetric,
} from "../model/metric-result.ts";
import { NOTHING } from "../strict.ts";
import { readMirroredNumber, refuseUnplaced } from "./home.ts";

export const pulseGet = defineCommand({
  name: "pulse.get",
  description:
    "Reads the person's phone Pulse settings and metrics: whether Pulse syncs with desktop Home or uses a custom list, the default window (7d or 30d completed days), and the queryable metrics in order. Runs no warehouse query.",
  input: NOTHING,
  output: PulseResult,
  effects: "read",
  mcp: false,
  thread: true,
  role: "viewer",
  run: async (_input, context) => ({ result: await pulseOf(context) }),
});

export const pulseSet = defineCommand({
  name: "pulse.set",
  description: `Changes the person's own phone Pulse. Set mode to "sync_home" to mirror desktop Home metrics, or "custom" with up to ${String(HOME_METRICS)} queryable metrics on cubes that name their date (never targets). period chooses "7d" or "30d" completed days. Leaving a field out keeps its current value. Changes nobody else's Pulse.`,
  input: Type.Object(
    {
      mode: Type.Optional(PulseMode),
      period: Type.Optional(PulsePeriod),
      metrics: Type.Optional(
        Type.Array(Type.String({ description: "Such as sales.net_revenue." }), {
          minItems: 1,
          maxItems: HOME_METRICS,
          uniqueItems: true,
        }),
      ),
    },
    { additionalProperties: false, minProperties: 1 },
  ),
  output: PulseResult,
  effects: "write",
  mcp: false,
  role: "viewer",
  example: {
    mode: "custom",
    metrics: ["sales.net_revenue", "orders.count"],
    period: "7d",
  },
  run: async ({ mode, period, metrics }, context) => {
    if (mode === undefined && period === undefined && metrics === undefined) {
      throw new CommandError("invalid_input", "Choose a mode, metrics, or period to change.");
    }
    if (mode === "sync_home" && metrics !== undefined) {
      throw new CommandError(
        "invalid_input",
        "Leave metrics out when syncing Pulse with desktop Home, or set mode to custom.",
      );
    }
    const store = kept(context.pulse, "Each person's choices for Pulse are");
    if (metrics !== undefined) {
      await refuseUnplaced(context, metrics, "Pulse");
    }
    const person = personOf(context);
    const current = await store.get(person);
    const next = await buildNextChoice(context, current, { mode, period, metrics });
    await store.set(person, next, context.now().toISOString());
    return { result: await pulseOf(context) };
  },
});

export const pulseMetricRun = defineCommand({
  name: "pulse.metric.run",
  description:
    "Reads one metric for phone Pulse over the last 7 or 30 completed days compared with the prior period, using the Home mirror when available.",
  input: Type.Object(
    {
      metric: Type.String({ description: "The metric's name, such as sales.net_revenue." }),
      period: Type.Optional(PulsePeriod),
    },
    { additionalProperties: false },
  ),
  output: HomeMetricReading,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async ({ metric, period }, context) => {
    const saved = await context.pulse?.get(personOf(context));
    const chosen = period ?? saved?.period ?? DEFAULT_PULSE_PERIOD;
    return readMirroredNumber(context, metric, PULSE_RANGES[chosen]);
  },
});

function nextPulseMode(
  current: PulseChoice | undefined,
  mode: PulseMode | undefined,
  metrics: readonly string[] | undefined,
): PulseMode {
  if (mode === "sync_home") {
    return "sync_home";
  }
  if (metrics !== undefined) {
    return "custom";
  }
  return mode ?? current?.mode ?? DEFAULT_PULSE_MODE;
}

async function resolveCustomMetrics(
  context: Context,
  current: PulseChoice | undefined,
  metrics: readonly string[] | undefined,
): Promise<string[]> {
  if (metrics !== undefined) {
    return [...metrics];
  }
  const resolved = current?.metrics ?? (await homeMetricNames(context));
  if (resolved.length === 0) {
    throw new CommandError(
      "invalid_input",
      "Choose at least one metric to switch Pulse to custom mode.",
    );
  }
  return resolved;
}

async function buildNextChoice(
  context: Context,
  current: PulseChoice | undefined,
  input: {
    readonly mode?: PulseMode | undefined;
    readonly period?: PulsePeriod | undefined;
    readonly metrics?: readonly string[] | undefined;
  },
): Promise<PulseChoice> {
  const period = input.period ?? current?.period ?? DEFAULT_PULSE_PERIOD;
  const mode = nextPulseMode(current, input.mode, input.metrics);
  if (mode === "sync_home") {
    return {
      mode,
      period,
      ...(current?.metrics === undefined ? {} : { metrics: current.metrics }),
    };
  }
  return { mode, period, metrics: await resolveCustomMetrics(context, current, input.metrics) };
}

async function homeMetricNames(context: Context): Promise<string[]> {
  const [mine, team] = await Promise.all([
    context.homeDesks?.metrics.get(personOf(context)),
    context.homeDesks?.metrics.get(STARTER),
  ]);
  const defaults = team?.metrics ?? context.homeMetrics ?? [];
  return [...(mine?.metrics ?? defaults)];
}

async function pulseOf(context: Context): Promise<PulseResult> {
  const [meta, saved, homeNames] = await Promise.all([
    visibleMeta(context),
    context.pulse?.get(personOf(context)),
    homeMetricNames(context),
  ]);
  const mode = saved?.mode ?? DEFAULT_PULSE_MODE;
  const period = saved?.period ?? DEFAULT_PULSE_PERIOD;
  const names = mode === "custom" && saved?.metrics !== undefined ? saved.metrics : homeNames;
  const dated = new Map(datedMetrics(meta, names).map((metric) => [metric.name, metric]));
  const metrics = names
    .flatMap((name) => {
      const metric = dated.get(name);
      return metric === undefined ? [] : [tileOf(metric)];
    })
    .slice(0, HOME_METRICS);
  return {
    mode,
    period,
    metrics,
    dates: homePeriod(PULSE_RANGES[period], dayOf(context)),
    canChoose: context.pulse !== undefined,
  };
}

function tileOf({ name, icon, title, description, better }: DatedMetric): HomeMetric {
  return {
    name,
    icon,
    title,
    ...(description === undefined ? {} : { description }),
    ...(better === undefined ? {} : { better }),
  };
}
