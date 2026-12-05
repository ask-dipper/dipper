// Governance validator tests for Cube YAML authoring: access_policy validation, peer visibility
// (peersShow & mustBeReadable), PII rules on measures/segments/dimensions + unflagging warnings,
// in-use guards (same-cube rewrite, public: false, meta.date), unique titles, and view integrity.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planCubeYaml } from "../cubes/yaml-plan.ts";
import { CommandError } from "../errors.ts";
import { git } from "../repo/git.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, resetCube } from "../test/metric-repo.ts";

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const fake = fakeCube(resetCube);

async function planError(
  promise: Promise<unknown>,
  code: string,
  pattern: string | RegExp,
): Promise<void> {
  const err: unknown = await promise.catch((caught: unknown) => caught);
  expect(err).toBeInstanceOf(CommandError);
  expect(err).toMatchObject({ code });
  const msg = err instanceof Error ? err.message : "";
  expect(msg).toMatch(pattern);
}

async function commitFile(repoDir: string, rel: string, content: string): Promise<void> {
  const full = join(repoDir, rel);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, content);
  await git(repoDir, ["add", rel]);
  await git(repoDir, [...SETUP, "commit", "--quiet", `--message=Write ${rel}`]);
}

describe("access_policy, peer visibility, and PII governance", () => {
  it("requires explicit policy on new cubes, blocks dipper, runs mustBeReadable, and checks peersShow on widened policy", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);

    const noPolicyNew = `cubes:\n  - name: refunds\n    sql_table: lake.marts.fct_refunds\n    measures:\n      - { name: cnt, type: count }\n    dimensions:\n      - { name: refund_id, sql: refund_id, type: number, primary_key: true }\n`;
    await planError(
      planCubeYaml(omar, { cube: "refunds", title: "r", yaml: noPolicyNew }),
      "invalid_input",
      "needs an access_policy",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "refunds",
        title: "r",
        yaml: `${noPolicyNew}    access_policy:\n      - { group: dipper, member_level: { includes: "*" } }\n`,
      }),
      "forbidden",
      "Dipper's own group",
    );

    const peerOrders = `cubes:
  - name: peer_orders
    sql_table: lake.marts.fct_orders
    measures:
      - { name: peer_cost, sql: cost, type: sum }
    access_policy:
      - { group: finance, member_level: { includes: "*" } }
`;
    await commitFile(repoDir, "model/cubes/peer_orders.yml", peerOrders);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(/access_policy:[\s\S]*$/, ""),
      }),
      "forbidden",
      /peer.*hides cost|cannot see orders\.cogs/i,
    );

    await commitFile(
      repoDir,
      "model/cubes/peer_orders.yml",
      `cubes:\n  - name: peer_orders\n    sql_table: lake.marts.fct_orders\n    extends: orders\n    access_policy:\n      - { group: finance, member_level: { includes: "*" } }\n`,
    );
    const extErr: unknown = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: ORDERS.replace("title: Orders", "title: O2"),
    }).catch((caught: unknown) => caught);
    expect(extErr).toMatchObject({ code: "invalid_file" });
  });

  it("blocks PII on both measures AND segments, enforces meta.pii on dimensions (including sibling pii dims), and warns on non-dbt unflagging", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const refundsPiiMeasure = `cubes:
  - name: refunds
    sql_table: lake.marts.fct_refunds
    measures:
      - { name: distinct_emails, sql: customer_email, type: count_distinct }
    dimensions:
      - { name: refund_id, sql: refund_id, type: number, primary_key: true }
    access_policy:
      - { group: finance, member_level: { includes: "*" } }
`;
    await planError(
      planCubeYaml(omar, { cube: "refunds", title: "r", yaml: refundsPiiMeasure }),
      "forbidden",
      "metrics and segments cannot read",
    );

    const refundsPiiSeg = refundsPiiMeasure
      .replace("sql: customer_email, type: count_distinct", "type: count")
      .replace(
        "    access_policy:",
        "    segments:\n      - name: has_email\n        sql: customer_email IS NOT NULL\n    access_policy:",
      );
    await planError(
      planCubeYaml(omar, { cube: "refunds", title: "r", yaml: refundsPiiSeg }),
      "forbidden",
      "metrics and segments cannot read",
    );

    const dimNoFlag = refundsPiiMeasure
      .replace("distinct_emails, sql: customer_email, type: count_distinct", "cnt, type: count")
      .replace(
        "primary_key: true }",
        "primary_key: true }\n      - name: email_dim\n        sql: customer_email\n        type: string",
      );
    await planError(
      planCubeYaml(omar, { cube: "refunds", title: "r", yaml: dimNoFlag }),
      "forbidden",
      "meta: { pii: true }",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(
          "    access_policy:",
          "      - name: email_copy\n        sql: customer_email\n        type: string\n    access_policy:",
        ),
      }),
      "forbidden",
      "meta: { pii: true }",
    );

    const unflagged = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: ORDERS.replace("        meta: { pii: true }\n", ""),
    });
    expect(unflagged.summary.unflaggedPii).toEqual(["orders.email"]);
    expect(unflagged.warnings.some((w) => w.includes("stops flagging orders.email"))).toBe(true);

    // Excluded measures/segments still block PII; self-qualified & joined braced PII; SQL-changed and sourceChanged dims enforce meta.pii.
    const excludedPiiMeasure = ORDERS.replace(
      "    dimensions:",
      "      - name: secret_pii_cnt\n        sql: customer_email\n        type: count_distinct\n    dimensions:",
    )
      .replace("excludes: [cogs]", "excludes: [cogs, secret_pii_cnt]")
      .replace(
        'group: finance\n        member_level: { includes: "*" }',
        "group: finance\n        member_level: { includes: [count, cogs, email] }",
      );
    await planError(
      planCubeYaml(omar, { cube: "orders", title: "o", yaml: excludedPiiMeasure }),
      "forbidden",
      "metrics and segments cannot read",
    );

    const excludedPiiSeg = ORDERS.replace(
      "    access_policy:",
      '    segments:\n      - name: has_self_email\n        sql: "{orders.email} IS NOT NULL"\n    access_policy:',
    )
      .replace("excludes: [cogs]", "excludes: [cogs, has_self_email]")
      .replace(
        'group: finance\n        member_level: { includes: "*" }',
        "group: finance\n        member_level: { includes: [count, cogs, email] }",
      );
    await planError(
      planCubeYaml(omar, { cube: "orders", title: "o", yaml: excludedPiiSeg }),
      "forbidden",
      "metrics and segments cannot read",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(
          "    access_policy:",
          '      - name: self_email_copy\n        sql: "UPPER({orders.email})"\n        type: string\n    access_policy:',
        ),
      }),
      "forbidden",
      "meta: { pii: true }",
    );

    const joinedPii = `cubes:\n  - name: products\n    sql_table: lake.marts.dim_products\n    dimensions:\n      - { name: variant_id, sql: variant_id, type: string, primary_key: true }\n      - { name: pii_tag, sql: product_type, type: string, meta: { pii: true } }\n`;
    await commitFile(repoDir, "model/cubes/products.yml", joinedPii);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(
          "    dimensions:",
          '      - name: prod_pii_cnt\n        sql: "{products.pii_tag}"\n        type: count_distinct\n    dimensions:',
        ),
      }),
      "forbidden",
      "metrics and segments cannot read",
    );

    const withPlainDim = ORDERS.replace(
      "    access_policy:",
      "      - name: contact_dim\n        sql: order_value\n        type: string\n    access_policy:",
    );
    await commitFile(repoDir, "model/cubes/orders.yml", withPlainDim);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: withPlainDim.replace("sql: order_value", 'sql: "LOWER({email})"'),
      }),
      "forbidden",
      "meta: { pii: true }",
    );

    const safeOnOrders = ORDERS.replace(
      '    joins:\n      - name: products\n        sql: "{CUBE}.variant_id = {products.variant_id}"\n        relationship: many_to_one\n',
      "",
    )
      .replace("sql: cost", "sql: order_id")
      .replace(
        "      - name: email\n        sql: customer_email\n        type: string\n        meta: { pii: true }",
        "      - name: order_id_dim\n        sql: order_id\n        type: number\n      - name: customer_email\n        sql: customer_email\n        type: string",
      );
    await commitFile(repoDir, "model/cubes/orders.yml", safeOnOrders);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: safeOnOrders.replace("lake.marts.fct_orders", "lake.marts.fct_refunds"),
      }),
      "forbidden",
      "meta: { pii: true }",
    );

    // checkRefVisibility blocks newly exposed members referencing a hidden same-cube or joined-cube member.
    await commitFile(repoDir, "model/cubes/orders.yml", ORDERS);
    await commitFile(
      repoDir,
      "model/cubes/products.yml",
      `cubes:\n  - name: products\n    sql_table: lake.marts.dim_products\n    dimensions:\n      - { name: variant_id, sql: variant_id, type: string, primary_key: true }\n      - { name: secret_sku, sql: sku, type: string }\n    access_policy:\n      - { group: finance, member_level: { includes: "*" } }\n`,
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(
          "    dimensions:",
          '      - name: uses_cogs\n        sql: "{cogs}"\n        type: number\n    dimensions:',
        ),
      }),
      "forbidden",
      "cannot see orders.uses_cogs because it reads orders.cogs",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(
          "    access_policy:",
          '      - name: uses_hidden_prod\n        sql: "{products.secret_sku}"\n        type: string\n    access_policy:',
        ),
      }),
      "forbidden",
      "which is hidden from them",
    );
  });
});

describe("in-use guards, unique titles, and managed view integrity", () => {
  it("guards in-use removals (allowing simultaneous same-cube rewrites), cube hiding, meta.date, unique titles, and managed views", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const countBlock = / {6}- name: count[\s\S]*?(?= {6}- name: cogs)/;

    await planError(
      planCubeYaml(omar, { cube: "orders", title: "o", yaml: ORDERS.replace(countBlock, "") }),
      "conflict",
      "used by",
    );

    const withHelper = ORDERS.replace(
      "      - name: cogs\n        title: Cost of goods\n        sql: cost\n        type: sum",
      "      - name: helper_cost\n        sql: cost\n        type: sum\n      - name: cogs\n        title: Cost of goods\n        sql: '{helper_cost}'\n        type: number",
    );
    await commitFile(repoDir, "model/cubes/orders.yml", withHelper);
    const simultaneous = withHelper
      .replace("      - name: helper_cost\n        sql: cost\n        type: sum\n", "")
      .replace("sql: '{helper_cost}'\n        type: number", "sql: cost\n        type: sum");
    const simPlan = await planCubeYaml(omar, { cube: "orders", title: "o", yaml: simultaneous });
    expect(simPlan.summary.measures.removed).toEqual(["helper_cost"]);

    // Hiding helper_cost with public: false succeeds when only cogs references it in the same cube.
    const hiddenHelper = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: withHelper.replace(
        "      - name: helper_cost\n        sql: cost\n        type: sum",
        "      - name: helper_cost\n        sql: cost\n        type: sum\n        public: false",
      ),
    });
    expect(hiddenHelper.summary.measures.changed).toEqual(["helper_cost"]);

    // Removing helper_cost while cogs still references it fails with conflict (before invalid_input).
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: withHelper.replace(
          "      - name: helper_cost\n        sql: cost\n        type: sum\n",
          "",
        ),
      }),
      "conflict",
      "used by orders.cogs",
    );

    await commitFile(repoDir, "model/cubes/orders.yml", ORDERS);

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace(countBlock, "").replace(
          "    dimensions:\n",
          "    dimensions:\n      - { name: count, sql: order_id, type: number }\n",
        ),
      }),
      "conflict",
      "used by",
    );

    await planError(
      planCubeYaml(omar, { cube: "orders", title: "o", yaml: `${ORDERS}    public: false\n` }),
      "conflict",
      "cannot be hidden (public: false)",
    );

    const dated = ORDERS.replace(
      "    access_policy:",
      "      - { name: order_id, sql: order_id, type: number, primary_key: true }\n      - { name: ordered_at, sql: ordered_at, type: time }\n    meta: { date: ordered_at }\n    access_policy:",
    );
    await commitFile(repoDir, "model/cubes/orders.yml", dated);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: dated.replace("type: time", "type: string"),
      }),
      "conflict",
      "cannot be removed or changed from type: time",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: `${ORDERS}    meta: { date: missing_date }\n`,
      }),
      "invalid_input",
      "not a time dimension",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: dated.replace("title: Cost of goods", "title: Orders"),
      }),
      "conflict",
      "share the title",
    );

    const selfAndJoinedRefs = dated.replace(
      "    dimensions:",
      '      - name: joined_ratio\n        sql: "{orders.cogs} + {products.count}"\n        type: number\n    dimensions:',
    );
    await commitFile(repoDir, "model/cubes/orders.yml", selfAndJoinedRefs);
    const calcChanged = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: selfAndJoinedRefs.replace("sql: cost", "sql: cost + 1"),
    });
    expect(calcChanged.calculationChanged).toContain("orders.joined_ratio");
    await commitFile(repoDir, "model/cubes/orders.yml", dated);

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: dated.replace("title: Cost of goods", "title: Products"),
      }),
      "conflict",
      "already titled",
    );
    const swapPlan = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: dated
        .replace("title: Orders", "title: Cost of goods")
        .replace("title: Cost of goods\n        sql: cost", "title: Orders\n        sql: cost"),
    });
    expect(swapPlan.summary.measures.changed).toEqual(["count", "cogs"]);

    const managedView = `views:
  - name: orders_view
    title: Orders view
    description: Orders view
    meta: { made_in_dipper: true }
    cubes:
      - join_path: orders
        includes: [count]
    access_policy:
      - { group: everyone, member_level: { includes: [count] } }
`;
    await commitFile(repoDir, "model/views/orders_view.yml", managedView);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: dated.replace('includes: "*", excludes: [cogs]', "includes: [cogs]"),
      }),
      "conflict",
      /view|orders_view/i,
    );
  });
});
