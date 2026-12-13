import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import { records } from "../library/db.ts";
import { canRead, audienceFor, libraryOf } from "./audience.ts";
import { listing, type Listing } from "./schema.ts";
import { knownFields, type KnownFields } from "./members.ts";
import { SavedQuestion, type QuestionView } from "./question-schema.ts";

export const savedQuestions = records("questions", SavedQuestion);
interface Preset {
  id: string;
  text: string;
  description: string;
  requires: string[];
  needs: string[];
  sample: string;
}
const presets: Preset[] = [
  {
    id: "question:orders",
    text: "How many orders did we receive last week compared with the week before?",
    description: "Compare order volume across two full weeks.",
    requires: ["orders.count", "orders.ordered_at"],
    needs: ["Orders"],
    sample: "1,020 orders last week, up from 960 the week before.",
  },
  {
    id: "question:channel",
    text: "How did net revenue change by channel last week?",
    description: "See which channels accounted for the change from the previous week.",
    requires: ["sales.net_revenue", "sales.sales_channel", "sales.happened_at"],
    needs: ["Revenue by channel"],
    sample: "Web sales increased by $2,400 and store sales fell by $600.",
  },
  {
    id: "question:risk",
    text: "What will sell out before our next delivery?",
    description: "Compare on-hand stock with fourteen days of expected demand.",
    requires: ["inventory.on_hand", "sales.units", "sales.product", "sales.happened_at"],
    needs: ["Inventory", "Sales by product"],
    sample: "At the current pace, the small blue mug will sell out in six days.",
  },
  {
    id: "question:basket",
    text: "Which products are often bought together?",
    description: "Look for bundle ideas in the last ninety days of orders.",
    requires: ["order_items.order_id", "order_items.product", "order_items.ordered_at"],
    needs: ["Products on each order"],
    sample: "One in five orders for tea included a strainer.",
  },
  {
    id: "question:repeat",
    text: "Which first purchases lead to a second order?",
    description: "Compare customers who had at least ninety days to return.",
    requires: ["customers.first_product", "customers.repeat_90d", "customers.first_order_at"],
    needs: ["Customer repeat purchases"],
    sample: "Thirty percent of first-time coffee buyers returned within ninety days.",
  },
  {
    id: "question:campaign",
    text: "Which emails brought customers back?",
    description: "Compare repeat purchases after campaign clicks.",
    requires: ["email_events.campaign", "email_events.clicked_at", "email_events.repeat_orders"],
    needs: ["Email events joined to orders"],
    sample:
      "Twenty repeat purchases followed newsletter clicks. This does not establish causation.",
  },
];

export function linkedQuestions(fields: ReadonlySet<string>): { id: string; title: string }[] {
  return presets
    .filter((p) => p.requires.every((name) => fields.has(name)))
    .map((p) => ({ id: p.id, title: p.text }));
}
function readable(names: string[], data: KnownFields) {
  return names.filter((name) => data.has(name));
}
function presetView(row: Preset, fields: KnownFields): QuestionView {
  const requires = readable(row.requires, fields);
  const ready = requires.length === row.requires.length;
  return {
    id: row.id,
    version: 1,
    text: row.text,
    sample: row.sample,
    ready,
    canEdit: false,
    author: "Dipper",
    audience: "Everyone in this workspace",
    requires,
    requirements: row.needs,
    missing: ready ? [] : row.needs,
  };
}
export function questionView(ctx: Context, row: SavedQuestion, fields: KnownFields): QuestionView {
  const { id, version, text, owner } = row;
  const canEdit = personOf(ctx) === owner;
  const requires = readable(row.requires, fields);
  const ready = requires.length === row.requires.length;
  return {
    id,
    version,
    text,
    author: owner,
    ready,
    canEdit,
    requires,
    requirements: requires.map((n) => fields.get(n)?.title ?? n),
    audience: audienceFor(ctx, row),
    missing: ready ? [] : ["Data for the shared question"],
    ...(canEdit ? { sharing: row.audience, intendedAudience: row.intendedAudience } : {}),
  };
}
export const missingQuestion = (): CommandError =>
  new CommandError("not_found", "This question is unavailable.");
export async function getQuestion(ctx: Context, id: string): Promise<QuestionView> {
  const fields = await knownFields(ctx);
  const example = presets.find((row) => row.id === id);
  if (example) {
    return presetView(example, fields);
  }
  const row = savedQuestions.find(ctx, id);
  if (!row || !canRead(ctx, row)) {
    throw missingQuestion();
  }
  return questionView(ctx, row, fields);
}
export function questionTitle(text: string): string {
  return text.length > 115 ? `${text.slice(0, 112)}…` : text;
}
function entry(view: QuestionView, description: string, library: Listing["library"]): Listing {
  const { id, text, ready, audience, author, requirements } = view;
  return listing({
    id,
    description,
    category: "Questions",
    author,
    audience,
    requirements,
    ready,
    library,
    title: questionTitle(text),
    action: ready ? "Ask in chat" : "Check requirements",
    status: ready ? "Ready" : "Needs data",
  });
}
export function readableQuestions(ctx: Context): SavedQuestion[] {
  return savedQuestions.list(ctx).filter((row) => canRead(ctx, row));
}
export function gallery(ctx: Context, fields: KnownFields): Listing[] {
  return [
    ...presets.map((row) => entry(presetView(row, fields), row.description, [])),
    ...readableQuestions(ctx).map((row) =>
      entry(
        questionView(ctx, row, fields),
        "Ask again with your current data and access.",
        libraryOf(ctx, row),
      ),
    ),
  ];
}
