// Asks an AI provider which models it has, which is also how Dipper checks a key. What comes back
// is outside data: every field is read on its own and may be missing. The provider's words never
// reach a person, since a reply can repeat the key.
import Type from "typebox";
import { Value } from "typebox/value";
import { isTimeout, within } from "../upstream.ts";
import { AddressRefused, guardedFetch } from "./guarded-fetch.ts";
import type { AiNetwork } from "../config.ts";
import type { ResolvedProvider } from "./providers.ts";
import { AiModelName, type AiModel, type AiModelList, type AiPrice } from "./schemas.ts";

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 5_000_000;
const MAX_PAGES = 20;
const ANTHROPIC_VERSION = "2023-06-01";

type Listed = Readonly<Record<string, unknown>>;

/** Why a provider gave no list. Only `refused` says anything of the key. */
interface NoList {
  readonly refused: boolean;
  readonly problem: string;
}

type Read = { readonly entries: readonly Listed[] } | NoList;

/** Who asks and how, the same for a list and a key check. */
export interface AskProvider {
  readonly provider: ResolvedProvider;
  /** Undefined for a provider that takes no key. */
  readonly key: string | undefined;
  readonly network: AiNetwork;
  readonly signal?: AbortSignal | undefined;
  /** Tests pass shorter limits and a stand-in for the network. */
  readonly timeoutMs?: number;
  readonly fetcher?: typeof globalThis.fetch;
}

const Fields = Type.Record(Type.String(), Type.Unknown());
// Together sends the list alone, and everyone else sends it as `data`.
const Page = Type.Union([
  Type.Object({
    data: Type.Array(Type.Unknown()),
    has_more: Type.Optional(Type.Unknown()),
    last_id: Type.Optional(Type.Unknown()),
  }),
  Type.Array(Type.Unknown()),
]);

const fieldsOf = (value: unknown): Listed => (Value.Check(Fields, value) ? value : {});

/** Where the list is. A base URL that already ends in the version isn't given it twice. */
export function modelsUrl({ baseUrl, list }: Pick<ResolvedProvider, "baseUrl" | "list">): string {
  return baseUrl + (baseUrl.endsWith("/v1") ? list.path.replace(/^\/v1\//u, "/") : list.path);
}

function headersOf({ provider, key }: AskProvider): Record<string, string> {
  if (provider.list.shape === "anthropic") {
    const version = { "anthropic-version": ANTHROPIC_VERSION };
    return key === undefined ? version : { ...version, "x-api-key": key };
  }
  return key === undefined ? {} : { authorization: `Bearer ${key}` };
}

class TooLong extends Error {}

/** The reply's text, up to `room` bytes. */
async function textOf(response: Response, room: number): Promise<{ text: string; size: number }> {
  const body: AsyncIterable<unknown> | null = response.body;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    if (chunk instanceof Uint8Array) {
      size += chunk.byteLength;
      if (size > room) {
        // Leaving the loop closes the connection.
        throw new TooLong();
      }
      chunks.push(chunk);
    }
  }
  return { text: Buffer.concat(chunks).toString("utf8"), size };
}

function refusal(name: string, status: number): NoList {
  switch (status) {
    case 401:
      return { refused: true, problem: `${name} refused this key.` };
    case 403:
      return {
        refused: true,
        problem: `${name} refused this key. It may not be allowed to list models.`,
      };
    case 404:
      return { refused: false, problem: `${name} has no list of its models at this address.` };
    default:
      return { refused: false, problem: `${name} answered with an error (${String(status)}).` };
  }
}

function failure(name: string, error: unknown, stop: AbortSignal): NoList {
  if (error instanceof AddressRefused) {
    return { refused: false, problem: error.message };
  }
  if (error instanceof TooLong) {
    return { refused: false, problem: `${name}'s list of models is too long to read.` };
  }
  if (error instanceof SyntaxError) {
    return { refused: false, problem: `${name}'s list of models isn't one Dipper can read.` };
  }
  return {
    refused: false,
    problem:
      isTimeout(error) || isTimeout(stop.reason)
        ? `${name} took too long to answer.`
        : `Dipper couldn't reach ${name}.`,
  };
}

interface PageRead {
  readonly entries: readonly Listed[];
  /** Where the next page starts, when there is one. */
  readonly after: string | undefined;
}

function pageOf(text: string): PageRead {
  const read: unknown = JSON.parse(text);
  if (!Value.Check(Page, read)) {
    throw new SyntaxError("The reply isn't a list of models.");
  }
  if (Array.isArray(read)) {
    return { entries: read.map(fieldsOf), after: undefined };
  }
  const { data, has_more: more, last_id: last } = read;
  const after = more === true && typeof last === "string" ? last : undefined;
  return { entries: data.map(fieldsOf), after };
}

/** Reads each page of the list. Throws what the network does. */
async function readPages(ask: AskProvider, stop: AbortSignal): Promise<Read> {
  const { provider, fetcher = guardedFetch(ask.network) } = ask;
  const url = new URL(modelsUrl(provider));
  if (provider.list.shape === "anthropic") {
    url.searchParams.set("limit", "1000");
  }
  const headers = headersOf(ask);
  const entries: Listed[] = [];
  let room = MAX_BYTES;
  for (let count = 0; count < MAX_PAGES; count += 1) {
    const response = await fetcher(url.href, { headers, redirect: "error", signal: stop });
    if (!response.ok) {
      await response.body?.cancel();
      return refusal(provider.name, response.status);
    }
    const { text, size } = await textOf(response, room);
    room -= size;
    const page = pageOf(text);
    entries.push(...page.entries);
    if (page.after === undefined || page.after === url.searchParams.get("after_id")) {
      break;
    }
    url.searchParams.set("after_id", page.after);
  }
  return { entries };
}

/** The provider's list, or why it gave none. Throws only when the caller stopped waiting. */
async function readList(ask: AskProvider): Promise<Read> {
  const stop = within(ask.timeoutMs ?? TIMEOUT_MS, ask.signal);
  try {
    return await readPages(ask, stop);
  } catch (error) {
    ask.signal?.throwIfAborted();
    return failure(ask.provider.name, error, stop);
  }
}

/** The first of the values that is a number above zero, as a whole number. */
function countOf(...values: readonly unknown[]): number | null {
  const found = values.find((value) => typeof value === "number" && value >= 1);
  return typeof found === "number" ? Math.floor(found) : null;
}

function truthOf(...values: readonly unknown[]): boolean | null {
  const found = values.find((value) => typeof value === "boolean");
  return typeof found === "boolean" ? found : null;
}

/** Whether a list the provider gave holds the word, or null when it gave none. */
const listHas = (list: unknown, word: string): boolean | null =>
  Array.isArray(list) ? list.includes(word) : null;

/** An amount in dollars per million tokens. OpenRouter writes -1 for a price that varies. */
function dollars(value: unknown, times: number): number | undefined {
  const amount = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return undefined;
  }
  // A price per token times a million leaves a float's tail, such as 0.30000000000000004.
  const perMillion = Number((amount * times).toFixed(6));
  return perMillion <= 10_000 ? perMillion : undefined;
}

/** OpenRouter's prices are per token, and Together's per million, under other names. */
function priceOf(pricing: Listed): AiPrice | null {
  const perToken = pricing["prompt"] !== undefined;
  const times = perToken ? 1_000_000 : 1;
  const read = (token: string, million: string) =>
    dollars(pricing[perToken ? token : million], times);
  const input = read("prompt", "input");
  const output = read("completion", "output");
  if (input === undefined || output === undefined) {
    return null;
  }
  const cacheRead = read("input_cache_read", "cached_input");
  const cacheWrite = read("input_cache_write", "cache_write");
  return {
    input,
    output,
    ...(cacheRead === undefined ? {} : { cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWrite }),
  };
}

function firstText(...values: readonly unknown[]): string | undefined {
  const found = values.find((value) => typeof value === "string" && value.trim() !== "");
  return typeof found === "string" ? found.trim().slice(0, 120) : undefined;
}

/** What the provider says of one of its models. Undefined for a name Dipper couldn't use. */
function modelOf(provider: string, entry: Listed): AiModel | undefined {
  const id = entry["id"];
  const model = `${provider}/${typeof id === "string" ? id : ""}`;
  if (typeof id !== "string" || !Value.Check(AiModelName, model)) {
    return undefined;
  }
  const top = fieldsOf(entry["top_provider"]);
  const can = fieldsOf(entry["capabilities"]);
  return {
    model,
    name: firstText(entry["display_name"], entry["name"]) ?? id,
    contextWindow: countOf(
      top["context_length"],
      entry["context_length"],
      entry["context_window"],
      entry["max_input_tokens"],
      entry["max_model_len"],
    ),
    maxOutput: countOf(
      top["max_completion_tokens"],
      entry["max_completion_tokens"],
      entry["max_output_tokens"],
      entry["max_tokens"],
    ),
    images: truthOf(
      listHas(fieldsOf(entry["architecture"])["input_modalities"], "image"),
      entry["supports_image_input"],
      fieldsOf(can["image_input"])["supported"],
    ),
    reasoning: truthOf(
      listHas(entry["supported_parameters"], "reasoning"),
      fieldsOf(can["thinking"])["supported"],
    ),
    price: priceOf(fieldsOf(entry["pricing"])),
    known: false,
  };
}

const NOT_CHAT =
  /(?:^|[^a-z])(?:embed(?:ding)?s?|whisper|tts|dall-e|moderations?|images?|realtime|audio|transcribe|transcriptions?)(?:[^a-z]|$)/iu;
const NOT_CHAT_TYPES = new Set([
  "audio",
  "embedding",
  "image",
  "moderation",
  "rerank",
  "transcribe",
  "video",
]);

/** Whether a model Dipper doesn't know could hold a conversation, by its name and its type. */
function mayChat(entry: Listed): boolean {
  const { id, type } = entry;
  return (
    typeof id === "string" &&
    !NOT_CHAT.test(id) &&
    !(typeof type === "string" && NOT_CHAT_TYPES.has(type)) &&
    entry["supports_chat"] !== false
  );
}

/** A release's date on the end of a name, such as -20261001 or -2026-10-01. */
const DATED = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/u;

/**
 * The models to choose from: the ones Dipper knows that the provider offers, in Dipper's order,
 * then the rest that look like chat models. A provider may list only a dated release of a name
 * Dipper knows, which is the same model.
 */
function merged(
  provider: string,
  entries: readonly Listed[],
  known: readonly AiModel[],
): AiModel[] {
  const offered = new Set(
    entries.flatMap(({ id }) =>
      typeof id === "string" ? [`${provider}/${id}`, `${provider}/${id.replace(DATED, "")}`] : [],
    ),
  );
  const first = known.filter(({ model }) => offered.has(model));
  const seen = new Set(first.map(({ model }) => model));
  const rest: AiModel[] = [];
  for (const entry of entries) {
    const model = mayChat(entry) ? modelOf(provider, entry) : undefined;
    if (
      model !== undefined &&
      !seen.has(model.model) &&
      !seen.has(model.model.replace(DATED, ""))
    ) {
      seen.add(model.model);
      rest.push(model);
    }
  }
  return [...first, ...rest];
}

/**
 * The provider's models, read from it now. `known` is what Dipper knows of its models, the newest
 * and most capable first: context.aiCatalog's, and the ones saved in the config. It is the whole
 * answer, with the reason, when the provider gives no list.
 */
export async function listModels(
  ask: AskProvider,
  known: readonly AiModel[],
): Promise<AiModelList> {
  const { id } = ask.provider;
  const read = await readList(ask);
  return "entries" in read
    ? { provider: id, from: "provider", models: merged(id, read.entries, known) }
    : { provider: id, from: "dipper", problem: read.problem, models: [...known] };
}

/** accepted: the provider took the key. refused: it didn't. unknown: it couldn't be asked. */
export type KeyCheck =
  | { readonly result: "accepted" }
  | { readonly result: "refused" | "unknown"; readonly problem: string };

/** Asks the provider for its models to see whether it takes the key. */
export async function checkKey(ask: AskProvider): Promise<KeyCheck> {
  const read = await readList(ask);
  return "entries" in read
    ? { result: "accepted" }
    : { result: read.refused ? "refused" : "unknown", problem: read.problem };
}
