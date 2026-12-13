// Project only the items and reuse targets the owner can still open. The stored
// checklist contains IDs, never a cached app title or an app's data.
import { pathOf } from "../web/view.ts";
import type {
  Checklist,
  Choice,
  CollectionTemplate,
  ResultStep,
  Started,
  Target,
} from "./collection-schema.ts";
import { sameNeed } from "./requests.ts";
import type { Listing } from "./schema.ts";
import type { Supplies } from "./supplies.ts";
type Progress = Omit<Checklist, "markdown" | "copies">;

function permission(item: Listing): string {
  if (item.category === "App templates") {
    return "Editors can make a draft. Anyone can reuse a published app they can open.";
  }
  if (item.category === "Connectors" || item.category === "Data models") {
    return "A developer handles setup.";
  }
  return item.audience;
}
function reuse(supply: Supplies, choice?: Choice): ResultStep["reused"] {
  const app = supply.apps.find((a) => a.id === choice?.app);
  return app
    ? { id: app.id, title: app.title, path: pathOf({ page: "app", app: app.id }) }
    : undefined;
}
function requestFor(
  supply: Supplies,
  owner: string | undefined,
  dependency: string | undefined,
): ResultStep["request"] {
  if (dependency === undefined) {
    return undefined;
  }
  const row = supply.requests.find(
    (r) => r.requester === owner && sameNeed(r.dependency, dependency),
  );
  if (!row) {
    return undefined;
  }
  return {
    id: row.id,
    status: row.status,
    ...(row.evidence === undefined ? {} : { evidence: row.evidence }),
  };
}
// Presets prompt for missing data. Keep requests already sent and any
// explicit requirements chosen by the author of a personal collection.
function requirement(
  target: Target,
  preset: boolean,
  item: Listing | undefined,
  request: ResultStep["request"],
): Target {
  if (preset && item?.ready === true && !request) {
    const { item: id, result, optional } = target;
    return { item: id, result, optional };
  }
  return target;
}
function statusFor(
  target: Target,
  request: ResultStep["request"],
  choice: Choice | undefined,
  item: Listing | undefined,
  reused: ResultStep["reused"],
): ResultStep["status"] {
  if (choice?.action === "Skip") {
    return "Skipped";
  }
  if (!item || (choice?.action === "Reuse" && !reused)) {
    return "Unavailable";
  }
  return setupStatus(target, request, choice);
}
function setupStatus(
  target: Target,
  request: ResultStep["request"],
  choice: Choice | undefined,
): ResultStep["status"] {
  if (target.dependency !== undefined && request?.status !== "Fulfilled") {
    return request?.status === "Waiting on developer" ? "Waiting on developer" : "Needs data";
  }
  if (!choice) {
    return "Not set up";
  }
  return choice.check ? "Verified" : "Set up";
}
function details(item?: Listing) {
  if (item) {
    return {
      title: item.title,
      category: item.category,
      permission: permission(item),
      requirements: item.requirements,
      available: true,
    };
  }
  return {
    title: "Unavailable item",
    category: "Collections" as const,
    permission: "Access required",
    requirements: [],
    available: false,
  };
}
function proof(status: ResultStep["status"], choice?: Choice) {
  // Every checklist is personal. Keep the verifier's email on disk for provenance,
  // but use the same private label in chat, the app and the downloaded checklist.
  if (status !== "Verified" || !choice?.check) {
    return {};
  }
  return { check: { ...choice.check, by: "You" } };
}
function displayStep(
  supply: Supplies,
  target: Target,
  preset: boolean,
  list?: Started,
): ResultStep {
  const item = supply.items.find((row) => row.id === target.item);
  const choice = list?.choices.find((row) => row.item === target.item);
  const reused = item ? reuse(supply, choice) : undefined;
  const request = requestFor(supply, list?.owner, target.dependency);
  const result = requirement(target, preset, item, request);
  const status = statusFor(result, request, choice, item, reused);
  return {
    ...result,
    ...details(item),
    status,
    ...(reused ? { reused } : {}),
    ...(request ? { request } : {}),
    ...proof(status, choice),
  };
}
export function progress(supply: Supplies, template: CollectionTemplate, list?: Started): Progress {
  const steps = template.steps.map((step) =>
    displayStep(supply, step, template.author === "Dipper", list),
  );
  const total = steps.filter((s) => s.status !== "Skipped").length;
  const verified = steps.filter((s) => s.status === "Verified").length;
  return {
    id: list?.id ?? template.id,
    version: list?.version ?? 1,
    template: template.id,
    title: template.title,
    description: template.description,
    started: Boolean(list),
    steps,
    total,
    verified,
    complete: total > 0 && verified === total,
  };
}
export function progressLabel({ verified, total, complete }: Progress): string {
  return complete ? "Complete" : `${String(verified)} of ${String(total)} verified`;
}

function resultLabel(s: ResultStep): string {
  const box = s.status === "Verified" ? "x" : " ";
  return `- [${box}] ${s.title} — ${s.result} (${s.status}${s.optional ? ", optional" : ""})`;
}
function resultLines(s: ResultStep): string[] {
  const lines = [resultLabel(s), `  - ${s.permission}`];
  if (s.requirements.length > 0) {
    lines.push(`  - Needs ${s.requirements.join(", ")}`);
  }
  if (s.reused) {
    lines.push(`  - Reusing [${s.reused.title}](${s.reused.path})`);
  }
  if (s.dependency !== undefined) {
    lines.push(
      `  - ${s.dependency} · ${s.request?.status ?? "No request yet"} ${s.request?.evidence ?? ""}`,
    );
  }
  if (s.check) {
    lines.push(`  - ${s.check.by} · ${s.check.at} · ${s.check.evidence}`);
  }
  return lines;
}
export function checklist(
  supply: Supplies,
  template: CollectionTemplate,
  all: Started[],
  list?: Started,
): Checklist {
  const view = progress(supply, template, list);
  const copies = all
    .filter((row) => row.template.id === template.id && row.id !== list?.id)
    .map((row) => ({
      id: row.id,
      at: row.at,
      progress: progressLabel(progress(supply, row.template, row)),
    }))
    .reverse();
  const label = view.started ? progressLabel(view) : "Definition of done";
  const markdown = [
    `# ${view.title}`,
    "",
    view.description,
    "",
    label,
    "",
    ...view.steps.flatMap(resultLines),
    "",
  ].join("\n");
  return { ...view, copies, markdown };
}
