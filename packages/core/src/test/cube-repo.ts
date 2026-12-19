// What the cube commands' tests share: the metric tests' client repo and fake Cube, with a small
// dbt project beside the model, and the drafts the tests start from.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
