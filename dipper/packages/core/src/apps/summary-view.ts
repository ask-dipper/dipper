// A summary may be shared only by viewers who see the same app, Cube members and personal
// data. Recheck that boundary even for a cache hit, and after a slow model call.
import {
  compareDataset,
  datasetsRead,
  dynamicSummary,
  inputsRead,
  membersRead,
  sparklineSource,
  type App,
  type DataComponent,
  type DynamicSummary,
} from "@dipper/contracts";
import { findPerson, policyNamesOf } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { canonical } from "../json.ts";
import type { Context } from "../command.ts";
import { loadMembers } from "../cube/client.ts";
import { maskedMembers } from "../cube/personal.ts";
import { cubeForRequest, visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { appToRead } from "./drafts/draft.ts";
import { summarySources } from "./dynamic-sources.ts";
import { inputValues, type InputValue } from "./inputs.ts";
import { placedComponents } from "./tree.ts";
import { hashOf } from "../drafts/text-edit.ts";

export interface SummaryTarget {
  readonly app: string;
  readonly component: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly draft?: boolean;
}

export interface SummaryView {
  readonly app: App;
  readonly summary: DynamicSummary;
  readonly sources: DataComponent[];
  readonly members: string[];
  readonly inputs: Record<string, InputValue>;
  readonly draft: boolean;
  readonly slot: string;
  readonly key: string;
}

function dependencies(app: App, sources: DataComponent[]) {
  const datasets = app.datasets ?? {};
  const names = new Set(
    sources.flatMap((card) =>
      [card.dataset, compareDataset(card), sparklineSource(card)?.dataset].filter(
        (name) => name !== undefined,
      ),
    ),
  );
  const reads = [...names];
  const all = new Set(reads.flatMap((name) => [name, ...datasetsRead(datasets, name)]));
  return {
    definitions: Object.fromEntries([...all].map((name) => [name, datasets[name]])),
    members: [...new Set(reads.flatMap((name) => membersRead(datasets, name)))],
    filters: new Set(reads.flatMap((name) => inputsRead(datasets, name))),
  };
}

async function audience(ctx: Context, members: string[]) {
  const policies = policyNamesOf(ctx.person).toSorted();
  const meta = await visibleMeta(ctx);
  const allowed = await loadMembers(ctx.cube, policies);
  if (members.some((name) => !allowed.has(name))) {
    throw new CommandError("forbidden", "You don't have access to all the data in this summary.");
  }
  const hidden = maskedMembers(meta, ctx.person.scopes);
  return { policies, masked: members.filter((member) => hidden.has(member)) };
}

// Moving a card without changing the selection must not spend another model call.
function content({ at: _at, ...card }: DynamicSummary | DataComponent) {
  return card;
}

export async function summaryView(ctx: Context, target: SummaryTarget): Promise<SummaryView> {
  const draft = target.draft ?? false;
  const app = await appToRead(ctx, target.app, draft);
  const summary = placedComponents(app).find(
    ({ component }) => component.id === target.component,
  )?.component;
  if (!summary || !dynamicSummary.is(summary)) {
    throw new CommandError(
      "not_found",
      `App ${app.id} has no dynamic summary ${target.component}.`,
    );
  }
  const sources = summarySources(app, summary);
  const { definitions, members, filters } = dependencies(app, sources);
  const values = inputValues(app, { ...target.inputs, ...summary.fixed }, ctx.weekStart);
  const inputs = Object.fromEntries(Object.entries(values).filter(([name]) => filters.has(name)));
  const access = await audience(ctx, members);
  const slot = hashOf(canonical([app.id, summary.id, draft, access.policies]));
  const key = hashOf(
    canonical([
      access.masked,
      app.title,
      content(summary),
      sources.map(content),
      definitions,
      ctx.timezone,
      ctx.weekStart,
      inputs,
      // A preview over open cube drafts never shares an answer with one that reads the live model.
      ...(ctx.cube.draft === undefined ? [] : [ctx.cube.draft]),
    ]),
  );
  return { app, summary, sources, inputs, members, draft, slot, key };
}

export async function checkSummaryView(
  ctx: Context,
  target: SummaryTarget,
  view: SummaryView,
): Promise<void> {
  const person = findPerson(await readAccessFile(ctx.repoDir), ctx.person.email);
  const current = await summaryView({ ...ctx, person, cube: cubeForRequest(ctx.cube) }, target);
  if (current.key !== view.key || current.slot !== view.slot) {
    throw new CommandError("conflict", "The app or your access changed. Reopen the app.");
  }
}
