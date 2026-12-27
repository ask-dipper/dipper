// Workspace-level discovery settings in dipper.config.yaml, admin-controlled via settings.set.
import Type, { type Static } from "typebox";

export const SuggestionKind = Type.Union([Type.Literal("skill"), Type.Literal("routine")]);
export type SuggestionKind = Static<typeof SuggestionKind>;

export const DiscoverySettingsFile = Type.Object(
  {
    enabled: Type.Optional(
      Type.Boolean({
        description:
          "Whether private pattern discovery is available for people who opt in. Turning it off hides suggestions without changing individual consent.",
      }),
    ),
    min_count: Type.Optional(
      Type.Integer({
        minimum: 2,
        maximum: 50,
        description:
          "How many distinct repetitions of the same work are needed inside the window before Dipper suggests a skill or routine.",
      }),
    ),
    window_days: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 90,
        description:
          "How many days of post-consent activity Dipper looks back across when detecting repeated work (up to the 90-day usage retention limit).",
      }),
    ),
    require_cadence: Type.Optional(
      Type.Boolean({
        description:
          "When false (default), repetition alone suggests a skill and regular timing suggests a routine. When true, only patterns with a regular time cadence are suggested.",
      }),
    ),
    cadence_min_match: Type.Optional(
      Type.Number({
        minimum: 0.5,
        maximum: 1,
        description:
          "Minimum share of occurrences (0.5 to 1) that must match a discovered time cadence to classify a pattern as a routine.",
      }),
    ),
    cadence_hour_spread: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 12,
        description:
          "Maximum local hour spread for occurrences to count as happening at the same time of day.",
      }),
    ),
    kinds: Type.Optional(
      Type.Array(SuggestionKind, {
        minItems: 1,
        uniqueItems: true,
        description:
          "Which suggestion kinds the workspace offers: skill (reusable on-demand workflow) and/or routine (scheduled cadence).",
      }),
    ),
    ai_clustering: Type.Optional(
      Type.Boolean({
        description:
          "Whether to use the fast AI model to group semantically similar workflows beyond exact activity fingerprints.",
      }),
    ),
  },
  { additionalProperties: false },
);

export interface DiscoveryConfig {
  readonly enabled: boolean;
  readonly minCount: number;
  readonly windowDays: number;
  readonly requireCadence: boolean;
  readonly cadenceMinMatch: number;
  readonly cadenceHourSpread: number;
  readonly kinds: readonly SuggestionKind[];
  readonly aiClustering: boolean;
}

export const DEFAULT_DISCOVERY: DiscoveryConfig = {
  enabled: true,
  minCount: 5,
  windowDays: 30,
  requireCadence: false,
  cadenceMinMatch: 0.8,
  cadenceHourSpread: 3,
  kinds: ["skill", "routine"],
  aiClustering: false,
};

export function discoveryOf(
  file: Static<typeof DiscoverySettingsFile> | undefined,
): DiscoveryConfig {
  const {
    enabled = DEFAULT_DISCOVERY.enabled,
    min_count: minCount = DEFAULT_DISCOVERY.minCount,
    window_days: windowDays = DEFAULT_DISCOVERY.windowDays,
    require_cadence: requireCadence = DEFAULT_DISCOVERY.requireCadence,
    cadence_min_match: cadenceMinMatch = DEFAULT_DISCOVERY.cadenceMinMatch,
    cadence_hour_spread: cadenceHourSpread = DEFAULT_DISCOVERY.cadenceHourSpread,
    kinds = [...DEFAULT_DISCOVERY.kinds],
    ai_clustering: aiClustering = DEFAULT_DISCOVERY.aiClustering,
  } = file ?? {};
  return {
    enabled,
    minCount,
    windowDays,
    requireCadence,
    cadenceMinMatch,
    cadenceHourSpread,
    kinds,
    aiClustering,
  };
}
