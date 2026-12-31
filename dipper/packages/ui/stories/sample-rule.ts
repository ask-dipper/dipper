// What the lineage.refresh commands answer for fct_attribution in SAMPLE_REFRESH:
// built after touchpoints once a day, by a rule its limit on age can't keep, and as it is now.
import type {
  LineageBuilds,
  RefreshApplied,
  RefreshChoices,
  RefreshPreview,
  RefreshRule,
  RefreshStanding,
  RefreshStandings,
} from "@dipper/core/browser";
import { SAMPLE_BUILDS } from "./sample-builds.ts";
import type { RulesApi } from "../src/client/pages/data/lineage/refresh-trial.tsx";

/** What a stack too old to hold a rule answers. */
export const PREVIEW_ONLY = {
  available: false,
  reason:
    "The Dipper Connectors running here can't hold a model to a rule, so this is only a preview. Update it, then save.",
};

const READY = { available: true };

export const SAMPLE_CHOICES: RefreshChoices = {
  node: "model:fct_attribution",
  name: "fct_attribution",
  rule: {},
  words: "Automatic, after any load it reads",
  timezone: "America/New_York",
  kind: "table",
  loads: [
    {
      load: "orders_load",
      title: "Shopify orders",
      when: "Every 15 minutes",
      timeZone: "America/New_York",
      on: true,
      nextRunAt: "2026-11-18T14:33:00.000Z",
    },
    {
      load: "touchpoints_load",
      title: "Ad touchpoints",
      when: "Daily at 4:00 AM",
      timeZone: "America/New_York",
      on: true,
      nextRunAt: "2026-11-19T09:00:00.000Z",
    },
    {
      load: "supplier_costs_load",
      title: "Supplier costs",
      when: "By hand",
      on: false,
      problem:
        "supplier_costs_load has no schedule, so nothing refreshes it on its own. Give it one first.",
    },
  ],
  activation: READY,
};

const orders = (after: string) => [
  { load: "orders_load", title: "Shopify orders", before: "every 15 minutes", after },
];

const NOT_SEEN = {
  level: "gap" as const,
  code: "others_unseen",
  text: "This lists only what you can open. Other people's apps, alerts and routines, and tools that read the warehouse outside Dipper, may use this data too. Dipper can't tell you about those.",
};

export const AFTER_TOUCHPOINTS: RefreshPreview = {
  version: "a",
  node: "model:fct_attribution",
  name: "fct_attribution",
  timezone: "America/New_York",
  before: "Automatic, after any load it reads",
  after: "After Ad touchpoints succeeds",
  changes: true,
  ok: true,
  setting: {
    path: "dbt.model_refresh.fct_attribution",
    yaml: "dbt:\n  model_refresh:\n    fct_attribution:\n      after:\n        - touchpoints_load\n",
  },
  next: ["2026-11-19T09:00:00.000Z", "2026-11-20T09:00:00.000Z", "2026-11-21T09:00:00.000Z"],
  timing: [
    "fct_attribution is built once after each scheduled refresh of Ad touchpoints (Daily at 4:00 AM, America/New_York) succeeds.",
    "A refresh counts for the time it was scheduled, even when a retry finishes after midnight. Audits, history loads and loads a person starts don't count.",
    "Each build of fct_attribution reads the newest data Shopify orders has by then. A change that arrives later, such as a refund, shows after the next build.",
    "While Ad touchpoints is late or failing, fct_attribution keeps the data of its last build, and its freshness stays at that time. Everything that doesn't read it goes on as usual.",
  ],
  findings: [
    {
      level: "warning",
      code: "runs_more_often",
      node: "consumer:routine:credit-check",
      text: "Hourly credit check runs hourly and would often read the same numbers again. That doesn't show it needs newer data: ask its owner.",
    },
    NOT_SEEN,
  ],
  effects: [
    {
      node: "model:fct_attribution",
      title: "fct_attribution",
      layer: "model",
      change: "less_often",
      reason: "Gets new data from Shopify orders less often.",
      path: ["fct_attribution"],
      loads: orders("daily"),
    },
    {
      node: "cube:attribution",
      title: "Attribution",
      layer: "cube",
      change: "less_often",
      reason: "Gets new data from Shopify orders less often through fct_attribution.",
      path: ["fct_attribution", "Attribution"],
      loads: orders("daily"),
    },
    {
      node: "consumer:app:growth",
      title: "Growth",
      layer: "consumer",
      consumerKind: "app",
      change: "mixed",
      reason:
        "Reads Shopify orders both through fct_attribution and by a faster path, so one view can show two ages of the same data. Totals may not agree until fct_attribution is built again.",
      path: ["fct_attribution", "Attribution", "Growth"],
      loads: orders("every 15 minutes by one path, daily by another"),
    },
    {
      node: "consumer:routine:credit-check",
      title: "Hourly credit check",
      layer: "consumer",
      consumerKind: "routine",
      change: "less_often",
      reason: "Gets new data from Shopify orders less often through fct_attribution.",
      path: ["fct_attribution", "Attribution", "Hourly credit check"],
      loads: orders("daily"),
    },
  ],
  unchanged: [
    {
      node: "model:fct_sales",
      title: "fct_sales",
      layer: "model",
      reason: "Reads the same loads by another path, not through fct_attribution.",
    },
    {
      node: "consumer:app:sales-today",
      title: "Sales today",
      layer: "consumer",
      reason: "Reads the same loads by another path, not through fct_attribution.",
    },
  ],
  activation: READY,
};

const TOO_OLD: RefreshPreview = {
  ...AFTER_TOUCHPOINTS,
  version: "b",
  ok: false,
  findings: [
    {
      level: "blocker",
      code: "too_old",
      text: "fct_attribution's data may be at most 12 hours old, and this rule builds it daily. Refresh it more often or change the limit.",
    },
    ...AFTER_TOUCHPOINTS.findings,
  ],
};

const AUTOMATIC: RefreshPreview = {
  ...AFTER_TOUCHPOINTS,
  version: "c",
  after: AFTER_TOUCHPOINTS.before,
  changes: false,
  setting: { path: AFTER_TOUCHPOINTS.setting.path },
  next: [],
  timing: [
    "fct_attribution is built after any refresh of Shopify orders and Ad touchpoints succeeds, with whatever the others have by then.",
  ],
  findings: [NOT_SEEN],
  effects: [],
};

/** The rule once saved, while the day's touchpoints are late. */
export const WAITING: RefreshStanding = {
  node: "model:fct_attribution",
  name: "fct_attribution",
  rule: { after: ["touchpoints_load"], maxAgeHours: 30 },
  words: "After Ad touchpoints succeeds",
  state: "waiting",
  text: "It waits for the scheduled refresh of Ad touchpoints to succeed. Until then it keeps the data of its last build.",
  waitingFor: ["touchpoints_load"],
  readAt: "2026-11-17T09:20:00.000Z",
  oldestData: "2026-11-17T09:00:00.000Z",
  coverage: "known",
  problems: [
    {
      code: "trigger_failed",
      text: "Ad touchpoints's last run failed, so it waits until one succeeds.",
    },
  ],
};

export const SAMPLE_STANDINGS: RefreshStandings = {
  rules: [
    WAITING,
    {
      node: "model:fct_touchpoints",
      name: "fct_touchpoints",
      rule: { at: "06:00", rereadDays: 3 },
      words: "Every day at 6:00 AM",
      state: "built",
      text: "Its last build included everything that was due.",
      waitingFor: [],
      readAt: "2026-11-18T11:00:00.000Z",
      oldestData: "2026-11-18T09:00:00.000Z",
      coverage: "known",
      problems: [],
    },
  ],
};

/** The day's builds once the rule is saved: orders kept loading, and attribution waited. */
export const WAITING_BUILDS: LineageBuilds = {
  ...SAMPLE_BUILDS,
  models: SAMPLE_BUILDS.models.map((model) =>
    model.node === WAITING.node
      ? {
          ...model,
          unchanged: 0,
          waits: 5,
          rule: {
            state: "waiting",
            waitingFor: ["touchpoints_load"],
            readAt: WAITING.readAt ?? "",
          },
        }
      : model,
  ),
};

/** Answers as the command does for the rules the stories and tests try. */
export function sampleRules(): RulesApi {
  let choices = SAMPLE_CHOICES;
  return {
    getRefreshRule: async (): Promise<RefreshChoices> => Promise.resolve(choices),
    applyRefreshRule: async (_: string, rule: RefreshRule): Promise<RefreshApplied> => {
      const isAutomatic = rule.after === undefined && rule.at === undefined;
      const { node, name, after, next } = isAutomatic ? AUTOMATIC : AFTER_TOUCHPOINTS;
      const before = choices.words;
      choices = isAutomatic
        ? SAMPLE_CHOICES
        : { ...SAMPLE_CHOICES, rule, words: after, standing: WAITING };
      return Promise.resolve({ node, name, changed: true, before, after, next });
    },
    previewRefreshRule: async (
      _: string,
      { after, at, maxAgeHours }: RefreshRule,
    ): Promise<RefreshPreview> => {
      if (after === undefined && at === undefined) {
        const changes = choices !== SAMPLE_CHOICES;
        return Promise.resolve({ ...AUTOMATIC, before: choices.words, changes });
      }
      return Promise.resolve(maxAgeHours === undefined ? AFTER_TOUCHPOINTS : TOO_OLD);
    },
  };
}
