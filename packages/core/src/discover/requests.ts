import { createHash, randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import { listed } from "../listed.ts";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { records, changeLibrary } from "../library/db.ts";
import { listing, type Listing, type LibraryFilter } from "./schema.ts";
import {
  DependencyRequest,
  type RequestView,
  type RequestPreview,
  SendRequest,
} from "./request-schema.ts";

const stored = records("requests", DependencyRequest);
const missing = () => new CommandError("not_found", "This request is unavailable.");
interface Access {
  me: string;
  developers: string[];
  reviewer: boolean;
}
async function access(ctx: Context): Promise<Access> {
  const { people } = parseAccess(await readAccessFile(ctx.repoDir));
  const me = personOf(ctx);
  if (!people.some((p) => p.email.toLowerCase() === me)) {
    throw missing();
  }
  const developers = people
    .filter((p) => p.role === "developer" && !p.support)
    .map((p) => p.email.toLowerCase())
    .toSorted();
  const reviewer =
    developers.includes(me) && ctx.person.role === "developer" && !ctx.person.support;
  return { me, developers, reviewer };
}
function present(
  { me, developers, reviewer }: Access,
  row: DependencyRequest,
): RequestView | undefined {
  const mine = row.requester === me;
  const allowed = reviewer && row.developers.includes(me);
  if (!mine && !allowed) {
    return undefined;
  }
  const pending = row.status === "Waiting on developer";
  const current = row.developers.filter((email) => developers.includes(email));
  return {
    ...row,
    developers: current,
    canReview: pending && allowed,
    canCancel: pending && mine,
    reroute: pending && mine && current.length === 0,
  };
}

export function sameNeed(a: string, b: string): boolean {
  return a.toLowerCase().replace(/\s+/gu, " ") === b.toLowerCase().replace(/\s+/gu, " ");
}
const noDeveloper = "No workspace developer can receive this. Ask an admin to add a developer.";
function plan(acl: Access, dependency: string, rows: DependencyRequest[]): RequestPreview {
  const { me, developers } = acl;
  const row = rows.find((r) => r.requester === me && sameNeed(r.dependency, dependency));
  const request = row === undefined ? undefined : present(acl, row);
  // Binding consent to the exact list prevents sending to a new recipient on a retry.
  const audience = createHash("sha256")
    .update(
      JSON.stringify([me, dependency, developers, row?.status === "Cancelled" ? row.version : 0]),
    )
    .digest("hex");
  return {
    dependency,
    developers,
    audience,
    ...(request === undefined ? {} : { request }),
    instruction:
      developers.length === 0
        ? noDeveloper
        : "Only your name and the missing dependency appear in Library for these developers. No email is sent.",
  };
}
export async function previewRequest(ctx: Context, dependency: string): Promise<RequestPreview> {
  return plan(await access(ctx), dependency, stored.list(ctx));
}

/** Only the human approval card sees these addresses. Recheck the audience again at send time. */
export async function requestSummary(ctx: Context, input: unknown): Promise<string | undefined> {
  if (!Value.Check(SendRequest, input)) {
    return undefined;
  }
  const { developers, audience, request } = await previewRequest(ctx, input.dependency);
  if (audience !== input.audience || developers.length === 0) {
    return undefined;
  }
  if (request && request.status !== "Cancelled" && !request.reroute) {
    return "This request is already in Library. No new request will be sent.";
  }
  return `${listed(developers)} will see your name and the missing dependency in Library. No email is sent.`;
}

function shown(acl: Access, row: DependencyRequest | undefined): RequestView {
  const value = row === undefined ? undefined : present(acl, row);
  if (!value) {
    throw missing();
  }
  return value;
}
export async function getRequest(ctx: Context, id: string): Promise<RequestView> {
  return shown(await access(ctx), stored.find(ctx, id));
}

export async function sendRequest(ctx: Context, input: SendRequest): Promise<RequestView> {
  const acl = await access(ctx);
  return changeLibrary(ctx, (db) => {
    const { request, developers, dependency, audience } = plan(
      acl,
      input.dependency,
      stored.all(db),
    );
    if (developers.length === 0) {
      throw new CommandError("not_set_up", noDeveloper);
    }
    if (audience !== input.audience) {
      throw new CommandError("conflict", "Review who receives this request again.");
    }
    if (request && request.status !== "Cancelled" && !request.reroute) {
      return request;
    }
    const row: DependencyRequest = {
      id: request?.id ?? `request:${randomUUID()}`,
      at: ctx.now().toISOString(),
      developers,
      requester: acl.me,
      dependency,
      version: (request?.version ?? 0) + 1,
      status: "Waiting on developer",
    };
    stored.put(db, row.id, row);
    return shown(acl, row);
  });
}

export async function resolveRequest(
  ctx: Context,
  input: { id: string; version: number; evidence?: string },
): Promise<RequestView> {
  const acl = await access(ctx);
  return changeLibrary(ctx, (db) => {
    const row = stored.get(db, input.id);
    if (!row) {
      throw missing();
    }
    const view = shown(acl, row);
    if (row.version !== input.version) {
      throw new CommandError("conflict", "Review the current request again.");
    }
    const { evidence } = input;
    if (!(evidence === undefined ? view.canCancel : view.canReview)) {
      throw missing();
    }
    const next: DependencyRequest = {
      ...row,
      version: row.version + 1,
      resolvedAt: ctx.now().toISOString(),
      resolvedBy: acl.me,
      ...(evidence === undefined
        ? { status: "Cancelled" }
        : { status: "Fulfilled", evidence: evidence.trim() }),
    };
    stored.put(db, row.id, next);
    return shown(acl, next);
  });
}
export async function myRequests(ctx: Context): Promise<RequestView[]> {
  const rows = stored.list(ctx);
  if (rows.length === 0) {
    return [];
  }
  const acl = await access(ctx);
  return rows.flatMap((row) => present(acl, row) ?? []);
}
export function requestListings(ctx: Context, rows: RequestView[]): Listing[] {
  return rows.map((row) => {
    const library: LibraryFilter[] = row.requester === personOf(ctx) ? ["Mine"] : [];
    if (row.canReview) {
      library.push("For review");
    }
    if (row.canCancel) {
      library.push("In progress");
    }
    return listing({
      id: row.id,
      category: "Requests",
      title: `${row.dependency} request`,
      description: "Developer help with a dependency",
      author: row.requester,
      audience: "Requester and invited workspace developers",
      status: row.status,
      ready: row.status === "Fulfilled",
      action: row.canReview ? "Review request" : "Open request",
      library,
    });
  });
}
