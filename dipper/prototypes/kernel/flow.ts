// The Monday task itself. Everything it needs to say is here.
import Type, { type Static } from "typebox";
import type { Task } from "./kernel/types.ts";
import type { Routine } from "./layers/routine.ts";
import type { Workflow } from "./layers/workflow.ts";

/** Too few people make groups that mean nothing. */
const FEWEST = 20;
const enough = { $from: "customers.count", atLeast: FEWEST };

export const newCustomerGroups: Workflow = {
  title: "New customer groups",
  steps: [
    { id: "customers", task: "shopify.first_purchases", input: { at: { $from: "input.at" } } },
    { id: "groups", task: "python.run", when: enough, input: { name: "group_customers", rows: { $from: "customers.rows" } } },
    {
      id: "names", task: "dipper.label", when: enough,
      input: { about: "Customers who bought for the first time in one week", groups: { $from: "groups.groups" } },
    },
    { id: "grouped", task: "rows.join", when: enough, input: { rows: { $from: "customers.rows" }, add: { $from: "groups.rows" }, on: "customer_id" } },
    { id: "named", task: "rows.join", when: enough, input: { rows: { $from: "grouped.rows" }, add: { $from: "names.labels" }, on: "cluster" } },
    {
      id: "klaviyo", task: "klaviyo.segments", when: enough,
      input: { week: { $from: "customers.from" }, labels: { $from: "names.labels" }, customers: { $from: "named.rows" } },
    },
    {
      id: "saved", task: "table.save", when: enough,
      input: { table: "new_customer_groups", key: "customer_id", also: { week: { $from: "customers.from" } }, rows: { $from: "named.rows" } },
    },
    {
      id: "report", task: "new_customers.report",
      input: {
        from: { $from: "customers.from" }, to: { $from: "customers.to" }, currency: { $from: "customers.currency" },
        count: { $from: "customers.count" }, revenue: { $from: "customers.revenue" }, left_out: { $from: "customers.left_out" },
        fewest: FEWEST, groups: { $from: "groups.groups" }, warnings: { $from: "groups.warnings" },
        labels: { $from: "names.labels" }, sent: { $from: "klaviyo" }, saved: { $from: "saved" },
      },
    },
    { id: "told", task: "message.send", input: { title: { $from: "report.title" }, body: { $from: "report.body" } } },
  ],
  output: { $from: "report" },
};

export const everyMonday = (timezone: string): Routine => ({
  title: "New customer groups",
  weekly: { weekday: 1, hour: 9, minute: 0, timezone },
  workflow: "new-customer-groups",
  input: {},
});

const Rows = Type.Array(Type.Record(Type.String(), Type.Unknown()));
const Labels = Type.Array(Type.Object({ cluster: Type.String(), label: Type.String(), why: Type.String() }));
const orNull = <T extends Parameters<typeof Type.Union>[0][number]>(type: T) => Type.Union([type, Type.Null()]);
const Report = Type.Object({
  from: Type.String(), to: Type.String(), currency: Type.String(), count: Type.Number(), revenue: Type.Number(),
  left_out: Type.Record(Type.String(), Type.Number()), fewest: Type.Number(),
  groups: orNull(Rows), warnings: orNull(Type.Array(Type.String())), labels: orNull(Labels),
  sent: orNull(Type.Object({ no_email: Type.Number(), segments: Type.Array(Type.Unknown()) })),
  saved: orNull(Type.Object({ table: Type.String(), saved: Type.Number() })),
});

/** The only code this task needed that nothing else would use. */
export const own: readonly Task[] = [
  {
    name: "new_customers.report", about: "Writes up the week's new customers",
    input: Report, output: Type.Object({ title: Type.String(), body: Type.String() }), changes: false,
    async run(week: Static<typeof Report>) {
      const money = (value: number): string => value.toLocaleString("en-US", { style: "currency", currency: week.currency });
      const lines = [
        `${week.count.toLocaleString("en-US")} people bought for the first time from ${week.from.slice(0, 10)} up to ${week.to.slice(0, 10)}. They spent ${money(week.revenue)}.`,
      ];
      if (week.groups === null) {
        lines.push(`That is under ${String(week.fewest)}, too few to group, so nothing was sent or saved.`);
      }
      const whole = (share: unknown): string => `${String(Math.round(Number(share) * 100))}%`;
      for (const group of week.groups ?? []) {
        const name = week.labels?.find(({ cluster }) => cluster === group["cluster"]);
        lines.push(
          `- ${name?.label ?? "Unnamed"}: ${String(group["size"])} people (${whole(group["share"])}), ${money(Number(group["revenue"]))} each, ${whole(group["discount_share"])} off, mostly ${String(group["product_type"])}. ${name?.why ?? ""}`,
        );
      }
      lines.push(...(week.warnings ?? []));
      if (week.sent !== null) {
        lines.push(`Klaviyo (mock): ${String(week.sent.segments.length)} segments. ${String(week.sent.no_email)} people have no email.`);
      }
      if (week.saved !== null) lines.push(`Saved ${String(week.saved.saved)} rows in ${week.saved.table}.`);
      const left = Object.entries(week.left_out).filter(([, number]) => number > 0);
      if (left.length > 0) lines.push(`Left out: ${left.map(([why, number]) => `${String(number)} ${why.replaceAll("_", " ")}`).join(", ")}.`);
      return { result: { title: `${week.count.toLocaleString("en-US")} new customers`, body: lines.join("\n") } };
    },
  },
];
