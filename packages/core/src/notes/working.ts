import { randomUUID } from "node:crypto";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { noteContext, type NoteContext } from "./objects.ts";
import { writeContext } from "./operation.ts";
import { dataHome } from "./model.ts";
import { sevenDays, working, expireWorking, eraseWorking } from "./working-store.ts";
import type {
  WorkingKey,
  WorkingRow,
  WorkingNote,
  SaveWorking,
  ChangeWorking,
  ResumeWorking,
} from "./working-schema.ts";

function missing(): CommandError {
  return new CommandError("not_found", "This working note or its evidence is no longer available.");
}
function checkDate(date: string | undefined) {
  if (date === undefined) {
    return;
  }
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw invalidInput("Choose a valid date.");
  }
}
function owned(ctx: Context, row: WorkingRow | undefined, key: WorkingKey): WorkingRow {
  if (
    !row ||
    row.owner !== personOf(ctx) ||
    row.version !== key.version ||
    row.expiresAt <= ctx.now().toISOString()
  ) {
    throw missing();
  }
  return row;
}
function visible(ctx: NoteContext, row: WorkingRow): WorkingNote | undefined {
  const { owner, evidence, ...lead } = row;
  if (
    owner !== personOf(ctx) ||
    lead.expiresAt <= ctx.now().toISOString() ||
    !ctx.objects.has(`conversation:${lead.conversation}`)
  ) {
    return undefined;
  }
  const live = evidence.flatMap((id) => ctx.objects.get(id)?.object ?? []);
  return live.length === evidence.length ? { ...lead, evidence: live } : undefined;
}
function mine(ctx: Context) {
  expireWorking(ctx);
  return working.list(ctx).filter((row) => row.owner === personOf(ctx));
}
export async function workingList(ctx: Context): Promise<WorkingNote[]> {
  const rows = mine(ctx);
  if (rows.length === 0) {
    return [];
  }
  const scope = await noteContext(
    ctx,
    rows.some((row) => row.evidence.some(dataHome)),
  );
  return mine(ctx)
    .flatMap((row) => visible(scope, row) ?? [])
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function resumeWorking(ctx: Context, input: ResumeWorking): Promise<WorkingNote> {
  const rows = (await workingList(ctx)).filter((row) =>
    "id" in input
      ? row.id === input.id && row.version === input.version
      : row.topic === input.topic,
  );
  if (rows.length > 1) {
    throw invalidInput("Choose the investigation in Context under Personal.");
  }
  const lead = rows[0];
  if (!lead) {
    throw missing();
  }
  return lead;
}
function selection({ id, version }: WorkingKey): WorkingKey {
  return { id, version };
}
export async function saveWorking(ctx: Context, input: SaveWorking): Promise<WorkingKey> {
  const conversation = ctx.origin?.conversation;
  if (conversation === undefined) {
    throw missing();
  }
  checkDate(input.date);
  return writeContext(
    ctx,
    (scope) =>
      changeLibrary(ctx, (db) => {
        const now = ctx.now();
        const row = {
          ...input,
          id: `working:${randomUUID()}`,
          version: 1,
          owner: personOf(ctx),
          conversation,
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + sevenDays).toISOString(),
        };
        if (!visible(scope, row)) {
          throw missing();
        }
        working.put(db, row.id, row);
        return selection(row);
      }),
    input.evidence.some(dataHome),
  );
}
export async function editWorking(ctx: Context, input: ChangeWorking): Promise<WorkingKey> {
  checkDate(input.date);
  expireWorking(ctx);
  const prior = owned(ctx, working.find(ctx, input.id), input);
  return writeContext(
    ctx,
    (scope) =>
      changeLibrary(ctx, (db) => {
        const current = owned(ctx, working.get(db, input.id), input);
        if (!visible(scope, current)) {
          throw missing();
        }
        const { date, ...rest } = current;
        const row = { ...rest, ...input, version: current.version + 1 };
        working.put(db, row.id, row);
        return selection(row);
      }),
    prior.evidence.some(dataHome),
  );
}
export function removeWorking(ctx: Context, input: WorkingKey): WorkingKey {
  expireWorking(ctx);
  return changeLibrary(ctx, (db) => {
    const current = owned(ctx, working.get(db, input.id), input);
    eraseWorking(db, current);
    return selection(current);
  });
}
