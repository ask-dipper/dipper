// What the cube commands' tests share: the metric tests' client repo and fake Cube, with a small
// dbt project beside the model, and the drafts the tests start from.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FakeCube } from "../cube/fake.ts";
import { copyOfRepo } from "../commands/client-repo.ts";
import { git } from "../repo/git.ts";
import { repoWithModel } from "./metric-repo.ts";

/**
 * The marts: orders, which a cube is on and hides cost from everyone; refunds; events; and sales
 * days, whose date dbt types as a day with no time.
 */
const MARTS = `models:
  - name: fct_orders
    columns:
      - { name: order_id, data_tests: [unique, not_null] }
      - { name: cost }
      - { name: order_value }
      - { name: ordered_at }
      - { name: customer_email }
  - name: dim_products
  - name: fct_visits
  - name: fct_refunds
    description: One row per refund.
    columns:
      - { name: refund_id, data_type: bigint, data_tests: [unique, not_null] }
      - { name: order_id }
      - { name: refunded_at, description: When the refund was processed. }
      - { name: amount, description: The money given back. }
      - { name: reason }
      - { name: customer_email, config: { meta: { pii: true } } }
  - name: fct_events
    columns:
      - { name: event_id }
      - { name: happened_at }
  - name: rpt_sales_days
    description: One row per calendar day and market.
    columns:
      - { name: calendar_date, data_type: date }
      - { name: market }
      - { name: revenue }
`;

/** A client repo with the metric tests' model and the dbt project, committed. */
export async function repoWithMarts(): Promise<string> {
  return copyOfRepo("marts", buildRepoWithMarts);
}

async function buildRepoWithMarts(): Promise<string> {
  const repoDir = await repoWithModel();
  await mkdir(join(repoDir, "transform", "models"), { recursive: true });
  await writeFile(join(repoDir, "transform", "models", "marts.yml"), MARTS);
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Add marts"]);
  return repoDir;
}

/** A cube on the refunds mart, for finance. */
export const REFUNDS = {
  mart: "fct_refunds",
  title: "Refunds",
  description: "One row per refund.",
  date: "refunded_at",
  sources: ["shopify.refunds"],
  dimensions: [
    { column: "refunded_at", title: "Refunded at", type: "time" },
    { column: "reason", title: "Reason", description: "Why it was refunded.", type: "string" },
  ],
  metrics: [
    {
      title: "Refund count",
      description: "Refunds processed.",
      type: "count",
      format: "number",
      better: "lower",
    },
    {
      title: "Refunded amount",
      description: "The money given back.",
      type: "sum",
      sql: "amount",
      format: "currency",
      better: "lower",
      aliases: ["refunds"],
    },
  ],
  groups: ["finance"],
};

/** A cube on the sales days mart, by its date column, for everyone. */
export const SALES_DAYS = {
  mart: "rpt_sales_days",
  title: "Sales days",
  description: "One row per calendar day and market.",
  primary_key: ["calendar_date", "market"],
  date: "calendar_date",
  dimensions: [
    { column: "calendar_date", title: "Calendar date", type: "time" },
    { column: "market", title: "Market", type: "string" },
  ],
  metrics: [
    {
      title: "Day revenue",
      description: "Revenue on the day.",
      type: "sum",
      sql: "revenue",
      format: "currency",
      better: "higher",
    },
  ],
  groups: ["everyone"],
};

/** A cube on the events mart, whose key dbt doesn't test. */
export const EVENTS = {
  mart: "fct_events",
  title: "Events",
  description: "One row per event.",
  primary_key: "event_id",
  dimensions: [],
  metrics: [
    {
      title: "Event count",
      description: "Events.",
      type: "count",
      format: "number",
      better: "higher",
    },
  ],
  groups: ["everyone"],
};

/** Cube, once it can run these measures for the group: one reply with a number for each. */
export function cubeAnswers(fake: FakeCube, group: string, numbers: Record<string, number>): void {
  const names = Object.keys(numbers);
  const known = fake.members.get(group) ?? [];
  fake.members.set(group, [
    ...known,
    ...names
      .filter((name) => !known.some((member) => member.name === name))
      .map((name) => ({ name, kind: "measure" as const })),
  ]);
  fake.replies.push({
    annotation: {
      measures: Object.fromEntries(names.map((name) => [name, { title: name, type: "number" }])),
      dimensions: {},
      timeDimensions: {},
    },
    data: [numbers],
  });
}
