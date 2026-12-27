// A short-lived link across a durable handoff. Neither task input, work log nor transcript
// acquires a usage ID. Only opaque keys and trusted origin fields reach this store.
import { createHash } from "node:crypto";
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { runId } from "../kernel/runs.ts";
import type { WorkStore } from "../kernel/store.ts";
import {
  Origin,
  activityOrigin,
  type ActivityOrigin,
  type PendingOrigin,
} from "../usage/activity.ts";
import { dayOf, firstNamedDay, startOf } from "../usage/rollup.ts";

/** Namespaced UUIDv8. Work keys may embed chat IDs, so never forward the key itself. */
export function workUuid(...parts: string[]): string {
  const bytes = createHash("sha256").update(JSON.stringify(parts)).digest();
  bytes[6] = (bytes.readUInt8(6) & 15) | 128;
  bytes[8] = (bytes.readUInt8(8) & 63) | 128;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** The opaque work ID for a scheduler's existing idempotency key. */
export const workKey = (key: string): string => workUuid("work", runId(key));

interface Place {
  readonly activity?: ActivityOrigin | undefined;
  readonly origins?: OriginStore | undefined;
  readonly work?: WorkStore | undefined;
  readonly now: () => Date;
}

/** Resolve a trusted submission or work reference only inside a command. The
 * executor and current work belong to this leg, even when the earlier link survives. */
export async function resolveOrigin(context: Place, hint: PendingOrigin): Promise<ActivityOrigin> {
  const found =
    hint.linkKey === undefined
      ? undefined
      : await context.origins?.get(hint.linkKey, context.now());
  return activityOrigin({
    ...hint,
    ...found,
    executor: hint.executor,
    ...(hint.workId !== undefined && { workId: hint.workId }),
  });
}

/** Attach only at the original request, never on approval or a later retry. */
export async function linkWork(context: Place, id: string): Promise<void> {
  if (context.activity !== undefined) {
    await context.origins?.save(workUuid("work", id), context.activity, context.now());
  }
}

function askedBy(link: ActivityOrigin | undefined, starter: string | null): string | null {
  return link?.trigger === "schedule" || link?.trigger === "system"
    ? null
    : (link?.initiator ?? starter);
}

/** A routine's one-command child belongs to its parent's occurrence. Delegated work
 * keeps the requester, not the person who approved it or the worker doing it. */
export async function forWork(context: Place, id: string): Promise<ActivityOrigin> {
  const run = await context.work?.read(id);
  const root = run?.parent ?? id;
  const workId = workUuid("work", id);
  const scheduled = run?.via === "clock";
  const linked = scheduled
    ? undefined
    : await context.origins?.get(workUuid("work", root), context.now());
  return {
    rootId: workUuid("root", root),
    trigger: scheduled ? "schedule" : "unknown",
    ...linked,
    initiator: askedBy(linked, run?.parent === null ? run.askedBy : null),
    executor: "worker",
    workId,
  };
}

/** Automatic retries reuse the authorization. Only another explicit yes to this run
 * can authorize another effect. A retry or a new lease alone is not such a yes. */
export async function effectId(
  work: WorkStore | undefined,
  id: string,
  step = "",
): Promise<string> {
  const lines = (await work?.lines(id)) ?? [];
  const approvals = lines.filter(
    (line) => line.what === "agreed" && line.via === "person" && line.by === line.person,
  );
  return workUuid("effect", id, step, String(approvals.length));
}

export interface OriginStore {
  readonly save: (key: string, origin: ActivityOrigin, now: Date) => Promise<void>;
  readonly get: (key: string, now: Date) => Promise<ActivityOrigin | undefined>;
}

/** Only the process that owns the usage rollup may expire stored links. */
export interface OriginTable extends OriginStore {
  readonly rollUp: (today: string) => Promise<void>;
}

export function memoryOrigins(): OriginTable {
  const links = new Map<string, { day: string; origin: ActivityOrigin }>();
  return {
    save: async (key, origin, now) => {
      if (!links.has(key)) {
        links.set(key, { day: dayOf(now), origin });
      }
      return Promise.resolve();
    },
    get: async (key, now) => {
      const link = links.get(key);
      return Promise.resolve(
        link && link.day >= firstNamedDay(dayOf(now)) ? link.origin : undefined,
      );
    },
    rollUp: async (today) => {
      const first = firstNamedDay(today);
      for (const [key, link] of links) {
        if (link.day < first) {
          links.delete(key);
        }
      }
      return Promise.resolve();
    },
  };
}

export const ORIGIN_TABLES = [
  `CREATE TABLE IF NOT EXISTS usage_origin (
    id uuid PRIMARY KEY, at timestamptz NOT NULL, origin jsonb NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS usage_origin_at ON usage_origin (at)",
];

const Row = Type.Object({ origin: Origin });
const limit = { timeoutMs: 1000 };

/** Missing attribution must not prevent work. Never report the failing query's values. */
export function sqlOrigins(sql: Pick<Sql, "query">, report: (error: unknown) => void): OriginTable {
  return {
    save: async (key, { rootId, trigger, executor, initiator, parentId, workId }, now) => {
      const data = JSON.stringify({ rootId, trigger, executor, initiator, parentId, workId });
      try {
        await sql.query(
          "INSERT INTO usage_origin (id, at, origin) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
          [key, now.toISOString(), data],
          limit,
        );
      } catch {
        report(new Error("Could not keep a usage origin."));
      }
    },
    get: async (key, now) => {
      try {
        const first = startOf(firstNamedDay(dayOf(now)));
        const { rows } = await sql.query(
          "SELECT origin FROM usage_origin WHERE id=$1 AND at >= $2",
          [key, first],
          limit,
        );
        return rowsOf(Row, rows)[0]?.origin;
      } catch {
        report(new Error("Could not read a usage origin."));
        return undefined;
      }
    },
    rollUp: async (today) => {
      await sql.query("DELETE FROM usage_origin WHERE at < $1", [startOf(firstNamedDay(today))]);
    },
  };
}
