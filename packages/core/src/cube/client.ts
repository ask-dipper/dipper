// The only module that calls Cube's API; oxlint.config.ts allows fetch here alone.
import { createHmac } from "node:crypto";
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import { Value } from "typebox/value";
import {
  Better,
  Cell,
  ColumnType,
  ROW_LIMIT,
  type Column,
  type CubeQuery,
  type Filter,
  type LoadQuery,
  type QueryResult,
} from "./schema.ts";
import { displayFor, maskedMembers, memberOf, refuseProbes } from "./personal.ts";
import { queryReader } from "./column-page.ts";
import type { DecodedPage, DirectPage, FirstPageReader } from "./native-reader.ts";
import { withFixedOrder } from "./fixed-order.ts";
import { CommandError } from "../errors.ts";
import { refuseMissingGranularities } from "./granularities.ts";
import type { JoinReach } from "./view-reach.ts";
import { translatedJoinError } from "./join-error.ts";
import { isTimeout, noReply, within, type Upstream } from "../upstream.ts";
import { deepFreeze } from "../repo/live-files.ts";
import { sharedReads } from "./shared-reads.ts";
import { inCubeTurn } from "./turns.ts";

/** The warehouses Cube reads for Dipper's clients (concept/data-stack.md#warehouse). */
export type Warehouse = "duckdb" | "snowflake";

export interface CubeConnection {
  /** Cube's REST API, such as http://localhost:4000/cubejs-api/v1. */
  readonly apiUrl: string;
  /** One per result, shared by its pages. Bypassing the result cache does not bypass rollups. */
  readonly freshRows?: { usedRollup: boolean };
  /** Cube's API secret, which signs each request's security context. */
  readonly secret: string;
  /**
   * The draft to query in place of the live model: a folder by this name among the drafts Cube
   * mounts, whose files Cube lays over the model for this connection alone
   * (model/cube-draft.ts). Unset, as almost always, Cube answers from the live model.
   */
  readonly draft?: string;
  /** The warehouse Cube reads, whose SQL a member Dipper writes is in. Unset, it is DuckDB. */
  readonly warehouse?: Warehouse;
  /**
   * The member lists this connection has read, by draft and groups, so one request reads each
   * once. Only a connection made for one request keeps them (contextFor); a lasting one, such as
   * the Home mirror's, has none, so it never answers from a model Cube has since changed.
   */
  readonly metas?: Map<string, Promise<MemberList>>;
  /**
   * Whom the queries run for, by email, so each person's take turns with everyone else's
   * (cube/turns.ts). It decides only when a query runs. Unset, they run for no one.
   */
  readonly owner?: string;
}

// What Dipper reads from Cube's /load response. Other fields are ignored.
const Annotation = Type.Record(
  Type.String(),
  Type.Object({
    title: Type.String(),
    shortTitle: Type.Optional(Type.String()),
    type: ColumnType,
    /** A named format such as currency. Cube also allows custom formats, which Dipper ignores. */
    format: Type.Optional(Type.Unknown()),
    granularity: Type.Optional(Type.Unknown()),
  }),
);
const LoadResponse = Type.Object({
  annotation: Type.Object({
    measures: Annotation,
    dimensions: Annotation,
    timeDimensions: Annotation,
  }),
  data: Type.Array(Type.Record(Type.String(), Cell)),
  /** Every row the query has, whatever its limit and offset, when the query asks with total. */
  total: Type.Optional(Type.Number()),
});
/**
 * Checks a /load reply, compiled once: a reply is checked a cell at a time, and SQL reads up to a
 * million rows (concept/datasets.md#row-limits).
 */
const loadResponse = Compile(LoadResponse);
const ErrorResponse = Type.Object({ error: Type.String() });

/** Cube answers a slow query with this and expects the same request again. */
const CONTINUE_WAIT = "Continue wait";
const TIMEOUT_MS = 120_000;
const TOKEN_LIFETIME_S = 60;
export interface LoadRequest {
  readonly query: LoadQuery;
  /** The caller's groups. Cube's access policies read them through contextToGroups. */
  readonly groups: readonly string[];
  /** The client's time zone, so days start at the client's midnight. */
  readonly timezone: string;
  /** Fires when the caller stops waiting. Dipper then stops asking Cube. */
  readonly signal?: AbortSignal | undefined;
  /** The published model reach used to explain a join-path failure, loaded only if needed. */
  readonly readJoinReach?: () => Promise<JoinReach>;
  /**
   * Every group in the client's access.yaml, and Dipper's own, which together see the whole
   * model. Read only when the caller's groups refuse a member, to tell a hidden member from one
   * that isn't in the model.
   */
  readonly modelGroups: () => Promise<readonly string[]>;
}

/** What /meta says about any member. */
const Described = {
  /** The cube's title and the member's, such as "Sales Net revenue". */
  title: Type.Optional(Type.String()),
  /** The member's own title, such as "Net revenue". */
  shortTitle: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  /** Such as number, string, or time. */
  type: Type.Optional(Type.String()),
  /**
   * The member's meta in the model, such as its aliases. Admins edit it from the chat, so whoever
   * reads it parses it, and a typo there can't stop every query.
   */
  meta: Type.Optional(Type.Unknown()),
};

// What Dipper reads from Cube's /meta response: the members the caller's groups can see.
const MetaResponse = Type.Object({
  cubes: Type.Array(
    Type.Object({
      name: Type.String(),
      /** The cube's own title, such as Orders, and what its rows are. */
      title: Type.Optional(Type.String()),
      description: Type.Optional(Type.String()),
      /**
       * The sources a cube reads, which set each result's asOf (concept/data-stack.md#freshness),
       * and the cube that holds their coverage when it isn't the coverage cube.
       */
      meta: Type.Optional(
        Type.Object({
          sources: Type.Optional(Type.Array(Type.String())),
          coverage: Type.Optional(Type.String()),
          /** Only publication evidence can date reports. Unmarked cubes describe sources. */
          report_coverage: Type.Optional(Type.Unknown()),
          /** The time dimension its metrics are counted by, such as happened_at (concept/metrics.md). */
          date: Type.Optional(Type.String()),
          /** A Lucide icon's name. People write it by hand, so cube/wording.ts reads it. */
          icon: Type.Optional(Type.Unknown()),
          /** Set on static reference cubes such as calendar and US geography. */
          reference: Type.Optional(Type.Unknown()),
        }),
      ),
      measures: Type.Array(
        Type.Object({ name: Type.String(), aggType: Type.Optional(Type.String()), ...Described }),
      ),
      dimensions: Type.Array(
        Type.Object({
          name: Type.String(),
          granularities: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
          ...Described,
        }),
      ),
      segments: Type.Optional(Type.Array(Type.Object({ name: Type.String(), ...Described }))),
    }),
  ),
});
export type Meta = Static<typeof MetaResponse>;

/** The members a set of groups can see, each with its custom granularities, such as week_sunday. */
export type Members = ReadonlyMap<string, readonly string[]>;

/**
 * Columns and rows as Cube sent them, before Dipper knows whether rows were left out, with the
 * query's total when it asked for one.
 */
export type Loaded = Omit<QueryResult, "truncated"> & { readonly total?: number };

interface LoadOptions {
  readonly total?: boolean;
  /** Gives rows that tie in the query's order a fixed place. A query with no order keeps Cube's. */
  readonly breakTies?: boolean;
}

/**
 * Runs a query in Cube with the caller's groups, and returns at most ROW_LIMIT rows. Throws a
 * CommandError for expected failures.
 */
export async function loadQuery(
  cube: CubeConnection,
  asked: LoadRequest,
  { total, breakTies = false }: LoadOptions = {},
): Promise<QueryResult> {
  const facts = await checkMembers(cube, asked);
  const request = breakTies ? withoutTies(asked, facts) : asked;
  const counted = total === true ? { total } : {};
  const { limit } = request.query;
  const reader = queryReader(request.query);
  if (limit !== undefined && limit <= ROW_LIMIT) {
    return { ...(await load(cube, request, facts, counted, reader)), truncated: false };
  }
  // One row more than the limit says whether Cube left rows out.
  const loaded = await load(cube, request, facts, { limit: ROW_LIMIT + 1, ...counted }, reader);
  const truncated = loaded.rows.length > ROW_LIMIT;
  if (truncated) {
    loaded.rows.length = ROW_LIMIT;
  }
  return { ...loaded, truncated };
}

/**
 * Sorts by the grouping the query's order leaves out, but never by personal data the caller can't
 * see, whose order a sort would reveal.
 */
function withoutTies(request: LoadRequest, { personal }: Facts): LoadRequest {
  const { query } = request;
  return (query.order ?? []).length === 0
    ? request
    : { ...request, query: withFixedOrder(query, personal) };
}

/**
 * Refuses a query that names a member the caller can't see, or that filters or sorts by personal
 * data the caller can't see. Returns what the model says about the members.
 */
export async function checkMembers(cube: CubeConnection, request: LoadRequest): Promise<Facts> {
  const list = await readMeta(cube, request.groups, request.signal);
  const { meta, visible } = list;
  const refused = [...new Set(membersOf(request.query))].filter((member) => !visible.has(member));
  if (refused.length > 0) {
    throw await refusalOf(cube, { refused, request, visibleMeta: meta });
  }
  refuseMissingGranularities(request.query, visible);
  const { facts } = list;
  refuseProbes(probedMembers(request.query), facts.personal);
  return facts;
}

function cachePolicy(cube: CubeConnection) {
  return cube.freshRows === undefined ? {} : { cache: "no-cache" };
}

/** One page served from a rollup makes the whole result's coverage unknown. */
function noteRollup({ freshRows }: CubeConnection, used: boolean): void {
  if (freshRows !== undefined && used) {
    freshRows.usedRollup = true;
  }
}

/** Cube omits this field on a miss, or may send an empty object. */
function usedPreAggregation(reply: unknown): boolean {
  if (typeof reply !== "object" || reply === null || !("usedPreAggregations" in reply)) {
    return false;
  }
  const used = reply.usedPreAggregations;
  return typeof used === "object" && used !== null && Object.keys(used).length > 0;
}

/**
 * Runs one /load, with a limit and offset that override the query's, if any. With total, Cube
 * also counts every row the query has.
 */
export async function load<T = never>(
  cube: CubeConnection,
  request: LoadRequest,
  facts: Facts,
  page: { readonly limit?: number; readonly offset?: number; readonly total?: true } = {},
  direct?: DirectPage<T> | FirstPageReader<T>,
): Promise<Loaded | T> {
  const { groups, signal } = request;
  const asked: CallRequest = {
    path: "/load",
    groups,
    body: {
      query: { ...request.query, ...page, timezone: request.timezone },
      ...cachePolicy(cube),
    },
    signal,
    inlineLocation: filteredLocation(request.query),
  };
  try {
    const response = await inCubeTurn(cube, signal, async () => answerTo(cube, asked));
    if (direct !== undefined && response.ok) {
      const result = await readDirect(response.bytes, direct, request.query, facts);
      if (result !== undefined) {
        noteRollup(cube, result.usedRollup);
        return result.page;
      }
    }
    const reply = response.json();
    noteRollup(cube, usedPreAggregation(reply));
    return toResult(reply, request.query, facts);
  } catch (error) {
    throw await translatedJoinError(error, request, facts.meta);
  }
}

/**
 * Asks Cube until it has the answer. Cube still runs or queues a query it says to ask again, so
 * the query keeps its turn: in line for another, its finished answer would wait there too.
 */
async function answerTo(cube: CubeConnection, asked: CallRequest): Promise<Reply> {
  // Cube has 2 minutes from when it is first asked. A query that waited its turn isn't slow.
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const reply = await exchange(cube, asked, deadline);
    if (!reply.saysToAskAgain()) {
      return reply;
    }
  }
}

/** Check each page against the same model and column order before releasing any data. */
async function readDirect<T>(
  bytes: Buffer,
  reader: DirectPage<T> | FirstPageReader<T>,
  query: CubeQuery,
  facts: Facts,
): Promise<DecodedPage<T> | undefined> {
  const direct = "columns" in reader ? reader : await prepareFirst(bytes, reader, query, facts);
  // A direct reader has no masking step. A restricted column needs the normal reader.
  if (
    direct === undefined ||
    direct.columns.some(({ name }) => facts.personal.has(memberOf(name)))
  ) {
    return undefined;
  }
  const decoded = await direct.read(bytes);
  if (decoded === undefined) {
    return undefined;
  }
  const checked = toResult({ annotation: decoded.annotation, data: [] }, query, facts);
  return Value.Equal(checked.columns, direct.columns) ? decoded : undefined;
}

async function prepareFirst<T>(
  bytes: Buffer,
  reader: FirstPageReader<T>,
  query: CubeQuery,
  facts: Facts,
): Promise<DirectPage<T> | undefined> {
  if (
    facts.personal.size > 0 &&
    membersOf(query).some((name) => facts.personal.has(memberOf(name)))
  ) {
    return undefined;
  }
  const header = await reader.header(bytes);
  if (header === undefined) {
    return undefined;
  }
  const { columns } = toResult({ ...header, data: [] }, query, facts);
  const read = reader.prepare(columns, header.total);
  return read === undefined ? undefined : { columns, read };
}

/**
 * Cube refuses a hidden measure or dimension, but it sorts by a hidden member, which reveals its
 * ranking, and answers a filter on one with no rows. So every member the query names must be in
 * the caller's own member list. A refused member is restricted only if the whole model has it;
 * one it lacks, such as a typo or a renamed measure, is an error in the query, so a broken app
 * isn't passed off as an access rule. Only a refused query pays for the second member list.
 */
async function refusalOf(
  cube: CubeConnection,
  {
    refused,
    request,
    visibleMeta,
  }: {
    refused: string[];
    request: LoadRequest;
    visibleMeta: Meta;
  },
): Promise<CommandError> {
  const groups = await request.modelGroups();
  const { visible: model } = await readMeta(cube, groups, request.signal);
  const missing = refused.filter((member) => !model.has(member));
  return missing.length > 0 ? notInModel(missing, request.query, visibleMeta) : refusal(refused);
}

/** Lists the members the groups can see, as Cube's access policies decide. */
export async function loadMembers(
  cube: CubeConnection,
  groups: readonly string[],
): Promise<Members> {
  return (await readMeta(cube, groups)).visible;
}

/** Cube's description of the members the groups can see. Stops when the signal fires. */
export async function loadMeta(
  cube: CubeConnection,
  groups: readonly string[],
  signal?: AbortSignal,
): Promise<Meta> {
  return (await readMeta(cube, groups, signal)).meta;
}

/** Checks a /meta reply, compiled once: every query reads the member list first. */
const metaResponse = Compile(MetaResponse);

interface MemberList {
  readonly meta: Meta;
  readonly visible: Members;
  readonly facts: Facts;
}

/**
 * A comparison or download checks several queries against the same member list. Build its
 * lookups once, only if used, and keep them with that draft and those groups for this request.
 * The query's members, filters, sorts and granularities are still checked on every read.
 */
function memberList(meta: Meta, groups: readonly string[]): MemberList {
  let visible: Members | undefined;
  let facts: Facts | undefined;
  return {
    meta,
    get visible() {
      visible ??= visibleMembers(meta);
      return visible;
    },
    get facts() {
      facts ??= { measures: measureFactsOf(meta), personal: maskedMembers(meta, groups), meta };
      return facts;
    },
  };
}

/** The member list, from those the connection keeps when it keeps them. A failed read isn't kept. */
async function readMeta(
  cube: CubeConnection,
  groups: readonly string[],
  signal?: AbortSignal,
): Promise<MemberList> {
  const { metas } = cube;
  if (metas === undefined) {
    return sharedMeta(cube, groups, signal);
  }
  const key = JSON.stringify([cube.draft ?? null, groups]);
  const kept = metas.get(key);
  if (kept !== undefined) {
    return kept;
  }
  const reading = sharedMeta(cube, groups, signal).catch((error: unknown) => {
    metas.delete(key);
    throw error;
  });
  metas.set(key, reading);
  return reading;
}

const metaReads = sharedReads<MemberList>();

/**
 * The member list, from a read another request has in progress if there is one for these exact
 * groups. A shorter key, such as a role, would show one person the members of another.
 */
async function sharedMeta(
  cube: CubeConnection,
  groups: readonly string[],
  signal: AbortSignal | undefined,
): Promise<MemberList> {
  const audience = [...groups];
  return metaReads(cube, audience, signal, async () => fetchMeta(cube, audience));
}

async function fetchMeta(cube: CubeConnection, groups: readonly string[]): Promise<MemberList> {
  const meta = await call(cube, { path: "/meta", groups });
  if (!metaResponse.Check(meta)) {
    throw new CommandError("upstream", "Cube sent a member list Dipper can't read.");
  }
  deepFreeze(meta);
  return memberList(meta, groups);
}

function visibleMembers(meta: Meta): Members {
  const visible = new Map<string, readonly string[]>();
  for (const cube of meta.cubes) {
    for (const { name } of cube.measures) {
      visible.set(name, []);
    }
    for (const { name, granularities } of cube.dimensions) {
      visible.set(name, granularities?.map((g) => g.name) ?? []);
    }
    for (const { name } of cube.segments ?? []) {
      visible.set(name, []);
    }
  }
  return visible;
}

/** What the model says about each measure that its columns carry: its aggregation, direction, and sign. */
type Fact = Pick<Column, "aggType" | "better" | "negative">;
type MeasureFacts = ReadonlyMap<string, Fact>;

/** What the model says about the members a query may read. */
export interface Facts {
  readonly measures: MeasureFacts;
  /** The members whose values the caller may not see (cube/personal.ts). */
  readonly personal: ReadonlySet<string>;
  readonly meta: Meta;
}

/** A measure's meta that says which way is better. cube/wording.ts reads the rest of it. */
const direction = Compile(Type.Object({ better: Better }));

/** A measure's meta that says the model stores it as a negative amount, such as discounts. */
const negative = Compile(Type.Object({ negative: Type.Literal(true) }));

function measureFactsOf(meta: Meta): MeasureFacts {
  const facts = new Map<string, Fact>();
  for (const cube of meta.cubes) {
    for (const { name, aggType, meta: own } of cube.measures) {
      facts.set(name, {
        ...(aggType === undefined ? {} : { aggType }),
        ...(direction.Check(own) ? { better: own.better } : {}),
        ...(negative.Check(own) ? { negative: true } : {}),
      });
    }
  }
  return facts;
}

/** Every member the query names. CubeQuery admits no other field that names one. */
export function membersOf(query: CubeQuery): string[] {
  return [
    ...(query.measures ?? []),
    ...(query.dimensions ?? []),
    ...(query.segments ?? []),
    ...(query.timeDimensions ?? []).map((time) => time.dimension),
    ...probedMembers(query),
  ];
}

/**
 * The members a query filters or sorts by, which can reveal values the result doesn't show. A
 * time dimension's date range filters by it too.
 */
function probedMembers(query: CubeQuery): string[] {
  return [
    ...(query.filters ?? []).flatMap(filterMembers),
    ...(query.order ?? []).map(([member]) => memberOf(member)),
    ...(query.timeDimensions ?? [])
      .filter((time) => time.dateRange !== undefined)
      .map((time) => time.dimension),
  ];
}

function filterMembers(filter: Filter): string[] {
  if ("or" in filter) {
    return filter.or.flatMap(filterMembers);
  }
  return "and" in filter ? filter.and.flatMap(filterMembers) : [filter.member];
}

/** The model has the members, but the caller's groups can't query them. */
function refusal(members: readonly string[]): CommandError {
  const it = members.length === 1 ? "It is" : "They are";
  return new CommandError(
    "restricted",
    `You can't query ${members.join(", ")}. ${it} hidden from your groups.`,
  );
}

function cubeDateHint(cube: Meta["cubes"][number], cubeName: string): string | undefined {
  const timeDims = cube.dimensions.filter((d) => d.type === "time").map((d) => d.name);
  if (timeDims.length === 0) {
    return undefined;
  }
  const primary = cube.meta?.date === undefined ? undefined : `${cubeName}.${cube.meta.date}`;
  if (primary === undefined || !timeDims.includes(primary)) {
    return `${cubeName}'s time dimensions: ${timeDims.join(", ")}.`;
  }
  const others = timeDims.filter((d) => d !== primary);
  const more = others.length > 0 ? ` Other time dimensions: ${others.join(", ")}.` : "";
  return `${cubeName}'s date is ${primary}.${more}`;
}

function dateHintsFor(members: readonly string[], query: CubeQuery, meta: Meta): string[] {
  const timeMembers = new Set((query.timeDimensions ?? []).map((time) => time.dimension));
  const cubeNames = [
    ...new Set(
      members
        .filter((member) => timeMembers.has(member))
        .map((member) => member.split(".")[0])
        .filter((name): name is string => name !== undefined),
    ),
  ];
  const hints: string[] = [];
  for (const cubeName of cubeNames) {
    const cube = meta.cubes.find((each) => each.name === cubeName);
    const hint = cube === undefined ? undefined : cubeDateHint(cube, cubeName);
    if (hint !== undefined) {
      hints.push(hint);
    }
  }
  return hints;
}

function notInModel(members: readonly string[], query: CubeQuery, meta: Meta): CommandError {
  const isNot = members.length === 1 ? "isn't" : "aren't";
  const hints = dateHintsFor(members, query, meta);
  const suffix = hints.length > 0 ? ` ${hints.join(" ")}` : "";
  return new CommandError(
    "invalid_input",
    `${members.join(", ")} ${isNot} in the Cube model.${suffix}`,
  );
}

/**
 * Cube's reply, read in full but not yet parsed, so a turn can end before the parsing starts. A
 * direct reader can decline a page without a second request or a second body read.
 */
class Reply {
  readonly bytes: Buffer;
  readonly ok: boolean;
  readonly #status: number;

  constructor(bytes: ArrayBuffer, { ok, status }: Response) {
    this.bytes = Buffer.from(bytes);
    this.ok = ok;
    this.#status = status;
  }

  /** Whether Cube has no answer yet. Only a reply with those words in it is parsed to tell. */
  saysToAskAgain(): boolean {
    if (!this.ok || !this.bytes.includes(CONTINUE_WAIT)) {
      return false;
    }
    const body = this.json();
    return Value.Check(ErrorResponse, body) && body.error === CONTINUE_WAIT;
  }

  /** What Cube said. Throws if it isn't JSON, or if Cube refused or failed. */
  json(): unknown {
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(this.bytes));
    } catch (error) {
      throw invalidJson(this.#status, error);
    }
    if (!this.ok) {
      throw failureFor(this.#status, body);
    }
    return body;
  }
}

function invalidJson(status: number, cause: unknown): CommandError {
  return new CommandError("upstream", `Cube sent a reply that isn't JSON (${String(status)}).`, {
    cause,
  });
}

// For a filtered map, matching only the surviving facts can be much cheaper
// than building a distinct lookup over the whole source. Use the original
// model in that case. This hint never determines what members are accessible.
function filteredLocation(query: CubeQuery) {
  const filtered =
    (query.filters?.length ?? 0) > 0 ||
    (query.segments?.length ?? 0) > 0 ||
    query.timeDimensions?.some((time) => time.dateRange !== undefined) === true;
  return (
    filtered &&
    membersOf(query).some((member) =>
      /^(?:geo|geo_counties|geo_states)\.|\.(?:state|county|metro)_match$/u.test(member),
    )
  );
}

/** Stack tests inspect the actual SQL Cube plans. Never return warehouse SQL to a caller. */
export async function plannedSql(cube: CubeConnection, query: CubeQuery): Promise<string> {
  const path = `/sql?query=${encodeURIComponent(JSON.stringify(query))}` as const;
  const body = await call(cube, {
    path,
    groups: ["everyone"],
    inlineLocation: filteredLocation(query),
  });
  const response = Type.Object({
    sql: Type.Object({ sql: Type.Tuple([Type.String(), Type.Array(Type.Unknown())]) }),
  });
  if (!Value.Check(response, body)) {
    throw new Error("Expected a compiled Cube query.");
  }
  return body.sql.sql[0];
}

interface CallRequest {
  readonly inlineLocation?: boolean;
  readonly path: "/meta" | "/load" | `/sql?query=${string}`;
  readonly groups: readonly string[];
  /** Sent as JSON in a POST. Without a body, the request is a GET. */
  readonly body?: object;
  readonly signal?: AbortSignal | undefined;
}

async function call(cube: CubeConnection, request: CallRequest): Promise<unknown> {
  return (await exchange(cube, request, Date.now() + TIMEOUT_MS)).json();
}

async function exchange(
  cube: CubeConnection,
  request: CallRequest,
  deadline: number,
): Promise<Reply> {
  let response: Response;
  try {
    response = await send(cube, request, deadline).catch(async (error: unknown) => {
      // A server closes a connection that sat idle, such as between a download's pages while the
      // browser catches up, and fetch can pick it just as it closes. Reads are safe to ask again.
      if (isTimeout(error) || request.signal?.aborted === true) {
        throw error;
      }
      return send(cube, request, deadline);
    });
  } catch (error) {
    throw noReply(cubeUpstream(cube), error, request.signal);
  }
  const bytes = await response.arrayBuffer().catch((error: unknown): never => {
    throw invalidJson(response.status, error);
  });
  return new Reply(bytes, response);
}

async function send(
  cube: CubeConnection,
  request: CallRequest,
  deadline: number,
): Promise<Response> {
  return fetch(`${cube.apiUrl}${request.path}`, {
    method: request.body === undefined ? "GET" : "POST",
    headers: {
      authorization: token(cube, request),
      "content-type": "application/json",
    },
    body: request.body === undefined ? null : JSON.stringify(request.body),
    signal: within(Math.max(deadline - Date.now(), 1), request.signal),
  });
}

/** How Cube's failures to answer read. */
function cubeUpstream(cube: CubeConnection): Upstream {
  return {
    name: "Cube",
    timedOut: "Cube didn't answer within 2 minutes.",
    unreachable: `Can't reach Cube at ${cube.apiUrl}.`,
  };
}

function failureFor(status: number, body: unknown): CommandError {
  const message = Value.Check(ErrorResponse, body) ? body.error.replace(/^Error: /, "") : "";
  if (status === 400) {
    return new CommandError("invalid_input", message);
  }
  if (status === 401 || status === 403) {
    return new CommandError(
      "upstream",
      "Cube refused Dipper's token. Check that DIPPER_CUBE_SECRET matches the stack's Cube secret and that this machine's clock is right.",
    );
  }
  const failed = new CommandError("upstream", `Cube failed (${String(status)}): ${message}`);
  FAILED_QUERIES.add(failed);
  return failed;
}

/** The errors of queries Cube answered and couldn't run, such as one of a table that isn't there. */
const FAILED_QUERIES = new WeakSet<object>();

/**
 * True when Cube answered and said it couldn't run the query: its SQL failed in the warehouse.
 * False when Cube gave no answer, refused the token, or the caller stopped waiting.
 */
export function cubeCouldNotRun(error: unknown): boolean {
  return typeof error === "object" && error !== null && FAILED_QUERIES.has(error);
}

function toResult(body: unknown, query: CubeQuery, facts: Facts): Loaded {
  if (!loadResponse.Check(body)) {
    throw new CommandError("upstream", "Cube sent a reply Dipper can't read.");
  }
  const { measures, dimensions, timeDimensions } = body.annotation;
  // Cube also returns each time dimension without its granularity, as a copy. Skip the copy.
  const timeColumns = Object.entries(timeDimensions).filter(([, a]) => a.granularity !== undefined);
  const columns = [
    ...inQueryOrder(dimensions, query.dimensions),
    ...timeColumns,
    ...inQueryOrder(measures, query.measures),
  ].map(([name, annotation]) => toColumn(name, annotation, facts.measures.get(name)));
  // Prepare the shape and masking once per response. Copying the shape gives each name an
  // own property without allocating a key-value pair for every cell.
  const empty = Object.fromEntries<Static<typeof Cell>>(columns.map(({ name }) => [name, null]));
  const fields = columns.map(({ name, type }) => ({
    name,
    type,
    display: displayFor(name, facts.personal),
  }));
  const rows = body.data.map((row) => {
    const result = { ...empty };
    for (const { name, type, display } of fields) {
      const value = Object.hasOwn(row, name) ? row[name] : null;
      result[name] = display(typed(value ?? null, type));
    }
    return result;
  });
  return body.total === undefined ? { columns, rows } : { columns, rows, total: body.total };
}

function toColumn(
  name: string,
  annotation: Static<typeof Annotation>[string],
  facts: Fact = {},
): Column {
  const { title, shortTitle, type, format } = annotation;
  return {
    name,
    title,
    ...(shortTitle === undefined ? {} : { shortTitle }),
    type,
    ...(typeof format === "string" ? { format } : {}),
    ...facts,
  };
}

/** Cube's annotation order varies between runs, so columns follow the query's order instead. */
function inQueryOrder<T>(
  annotation: Readonly<Record<string, T>>,
  names: readonly string[] = [],
): [string, T][] {
  const entries = Object.entries(annotation);
  if (entries.length < 2 || names.length === 0) {
    return entries;
  }
  const remaining = new Map(entries);
  const ordered: [string, T][] = [];
  for (const name of names) {
    const value = remaining.get(name);
    if (value !== undefined) {
      ordered.push([name, value]);
      remaining.delete(name);
    }
  }
  return [...ordered, ...remaining];
}

/**
 * Cube sends numbers as strings, and a missing one as null. Dipper's results hold JavaScript
 * numbers, so a value with more than about 15 significant digits loses its last ones here.
 * A blank or infinite string is refused: Number() would read a blank as 0.
 */
function typed(value: Static<typeof Cell>, type: Static<typeof ColumnType>): Static<typeof Cell> {
  if (type !== "number" || typeof value !== "string") {
    return value;
  }
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number)) {
    throw new CommandError("upstream", `Cube sent "${value}" for a number column.`);
  }
  return number;
}

/** A short-lived HS256 JWT. Cube verifies it with its API secret and reads the groups. */
function token({ secret, draft }: CubeConnection, { groups, inlineLocation }: CallRequest): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "HS256", typ: "JWT" })}.${part({ groups, ...(draft === undefined ? {} : { draft }), ...(inlineLocation === true ? { inlineLocation: true } : {}), iat: now, exp: now + TOKEN_LIFETIME_S })}`;
  return `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}`;
}
