// Browser-safe schemas and constants for the phone Pulse surface (concept/phone.md#pulse).
import Type, { type Static } from "typebox";
import type { DateRangeValue } from "@dipper/contracts";
import { HomeMetric, HomeMetrics } from "../model/metric-result.ts";

export const PulseMode = Type.Union([Type.Literal("sync_home"), Type.Literal("custom")]);
export type PulseMode = Static<typeof PulseMode>;

export const PulsePeriod = Type.Union([Type.Literal("7d"), Type.Literal("30d")]);
export type PulsePeriod = Static<typeof PulsePeriod>;

export const DEFAULT_PULSE_MODE: PulseMode = "sync_home";
export const DEFAULT_PULSE_PERIOD: PulsePeriod = "7d";

/** Completed-day date ranges for Pulse, matching Home mirror semantics. */
export const PULSE_RANGES: Readonly<Record<PulsePeriod, DateRangeValue>> = {
  "7d": {
    operator: "in_last",
    count: 7,
    unit: "day",
    completed: true,
    compare: "previous_period",
  },
  "30d": {
    operator: "in_last",
    count: 30,
    unit: "day",
    completed: true,
    compare: "previous_period",
  },
};

export const PulseResult = Type.Object({
  mode: PulseMode,
  period: PulsePeriod,
  metrics: Type.Array(HomeMetric),
  dates: HomeMetrics.properties.period,
  canChoose: Type.Boolean(),
});
export type PulseResult = Static<typeof PulseResult>;
