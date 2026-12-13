// Storybook only. The role switch changes Maya’s permissions, not whose library she sees.
import Type, { type Static } from "typebox";
import { catalog, entry, loading, missing, type Entry, type Role } from "./marketplace-catalog.ts";
import type { Notebook } from "./context-sample.ts";
import type { DemoDraft } from "./marketplace-draft.tsx";

export const PlanRecord = Type.Object({
  skipped: Type.Array(Type.String()),
  reused: Type.Record(Type.String(), Type.String()),
  requests: Type.Array(Type.String()),
});
export type Plan = Static<typeof PlanRecord>;
export interface Demo {
  notebook: Notebook;
  plans?: Record<string, Plan>;
  models?: string[];
  enabled?: string[];
  drafts?: Record<string, DemoDraft>;
  done: string[];
  off: string[];
  shared: string[];
  skills?: Record<string, Skill>;
  saved?: string[];
  choices: Record<string, string>;
}

export const SkillRecord = Type.Object({
  title: Type.String(),
  method: Type.String(),
  access: Type.Array(Type.String()),
  requested: Type.Optional(Type.Boolean()),
  copiedFrom: Type.Optional(Type.String()),
});
export type Skill = Static<typeof SkillRecord>;

export function entries(demo: Demo): Entry[] {
  const list = [...catalog];
  for (const [id, skill] of Object.entries(demo.skills ?? {})) {
    const existing = list.findIndex((item) => item.id === id);
    const item: Entry = {
      id,
      kind: "Skills",
      by: list[existing]?.by ?? "You",
      title: skill.title,
      description: skill.method,
      example: skill.method,
    };
    if (existing === -1) {
      list.push(item);
    } else {
      list[existing] = item;
    }
  }
  return list;
}
export function access(item: Entry, demo: Demo): string[] {
  if (item.by === "Acme" || item.by === "Dipper") {
    return ["Acme"];
  }
  return demo.skills?.[item.id]?.access ?? (item.id === "restock" ? demo.shared : []);
}
export function audience(item: Entry, demo: Demo): string {
  if (item.by === "Priya") {
    return "Shared by Priya";
  }
  const people = access(item, demo);
  if (people.includes("Acme")) {
    return "Everyone at Acme";
  }
  return people.length ? `Shared with ${people.join(", ")}` : "Only you";
}
export function manages(item: Entry, demo: Demo, role: Role): boolean {
  return access(item, demo).includes("Acme") ? role !== "Editor" : item.by === "You";
}
// Existing demos had checkmarks but no explicit start action.
export function progress(
  item: Entry,
  demo: Demo,
): {
  plan: Plan;
  included: [string, string][];
  started: boolean;
  complete: boolean;
  waiting: boolean;
  summary: string;
  label: string;
} {
  const steps = item.steps ?? [];
  const plan: Plan = demo.plans?.[item.id] ?? { skipped: [], reused: {}, requests: [] };
  const included = steps.filter(([id]) => !plan.skipped.includes(id));
  const verified = included.filter(([id]) => demo.done.includes(id)).length;
  const started = demo.plans?.[item.id] !== undefined || verified > 0;
  const complete = started && included.length === verified;
  const waiting = plan.requests.length > 0;
  const summary = `${String(verified)} of ${String(included.length)} verified`;
  const needsData = included.some(([id]) => missing(entry(id), demo).length > 0);
  const label = complete
    ? "Complete"
    : waiting
      ? "Waiting on developer"
      : started
        ? summary
        : needsData
          ? "Needs data"
          : `${String(steps.length)} steps`;
  return { plan, included, started, complete, waiting, summary, label };
}
export function sections(item: Entry, demo: Demo): string[] {
  const labels = [];
  if (
    (item.by === "You" && !access(item, demo).includes("Acme")) ||
    demo.drafts?.[item.id] ||
    demo.choices[item.id] !== undefined
  ) {
    labels.push("Mine");
  }
  if (item.by === "Priya") {
    labels.push("Shared with me");
  }
  if (
    item.by === "Acme" ||
    demo.models?.includes(item.id) === true ||
    (item.kind === "Skills" && access(item, demo).includes("Acme")) ||
    item.sources?.some(([name]) => loading(name, demo)) === true
  ) {
    labels.push("Acme");
  }
  if (demo.saved?.includes(item.id) === true) {
    labels.push("Saved for later");
  }
  if (item.steps) {
    const { started, complete, waiting } = progress(item, demo);
    if (started) {
      labels.push("Mine", complete ? "Completed" : "In progress");
    }
    if (waiting) {
      labels.push("For review");
    }
  }
  if (
    demo.drafts?.[item.id] ||
    (item.kind === "Data models" &&
      demo.choices[item.id] !== undefined &&
      demo.models?.includes(item.id) !== true)
  ) {
    labels.push("In progress");
  }
  if (demo.skills?.[item.id]?.requested === true) {
    labels.push("For review");
  }
  return labels;
}
