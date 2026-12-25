// Talks to Shopify: the address, the key, its limits and its errors. Nothing else here knows any of them.
import { Later, Refused } from "../../kernel/types.ts";

/** Sends one GraphQL request and gives back the whole answer. The key lives behind this. */
export type Shopify = (query: string, variables: Record<string, unknown>) => Promise<GraphQl>;
export interface GraphQl {
  readonly data?: Record<string, unknown> | null;
  readonly errors?: readonly { readonly message: string; readonly extensions?: { readonly code?: string } }[];
  readonly extensions?: {
    readonly cost?: {
      readonly requestedQueryCost?: number;
      readonly throttleStatus?: { readonly currentlyAvailable: number; readonly restoreRate: number };
    };
    readonly search?: readonly { readonly warnings?: readonly unknown[] }[];
  };
}

const VERSION = "2026-10";
const TIMEOUT_MS = 60_000;

export function shopify({ domain, key }: { readonly domain: string; readonly key: string }): Shopify {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) {
    throw new Refused("The shop address must look like my-store.myshopify.com.");
  }
  return async (query, variables) => {
    const response = await fetch(`https://${domain}/admin/api/${VERSION}/graphql.json`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-shopify-access-token": key },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error", // A redirect would take the key somewhere else.
    }).catch((error: unknown) => {
      throw new Later(`Shopify can't be reached: ${error instanceof Error ? error.message : "no answer"}.`, 10_000);
    });
    if (response.status === 429 || response.status >= 500) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new Later(`Shopify is busy (${String(response.status)}).`, (seconds > 0 ? seconds : 5) * 1000);
    }
    if (response.status === 401 || response.status === 403) {
      throw new Refused("Shopify refused the key. Check that it is right and may read orders and customers.");
    }
    if (response.status === 404) {
      throw new Refused("Shopify has no store at that address.");
    }
    if (!response.ok) {
      throw new Refused(`Shopify answered ${String(response.status)}.`);
    }
    return (await response.json()) as GraphQl;
  };
}

const PATIENCE = 8;

/** One request, waiting as long as Shopify asks when its allowance is used up. */
export async function ask<T>(send: Shopify, query: string, variables: Record<string, unknown>, pauseMs: Pause): Promise<T> {
  for (let tries = 0; tries < PATIENCE; tries += 1) {
    const { data, errors, extensions } = await send(query, variables);
    const codes = new Set((errors ?? []).map((error) => error.extensions?.code));
    if (codes.has("THROTTLED")) {
      const { requestedQueryCost = 100, throttleStatus } = extensions?.cost ?? {};
      const short = requestedQueryCost - (throttleStatus?.currentlyAvailable ?? 0);
      await pauseMs(Math.max(1000, (short / (throttleStatus?.restoreRate ?? 50)) * 1000));
      continue;
    }
    if (codes.has("INTERNAL_SERVER_ERROR")) {
      throw new Later("Shopify had a problem of its own.", 10_000);
    }
    if (codes.has("ACCESS_DENIED")) {
      throw new Refused(
        "The Shopify key can't read some of this. It needs read_orders and read_customers, and the app needs access to customer data, including email and address.",
      );
    }
    if (errors !== undefined && errors.length > 0) {
      throw new Refused(`Shopify refused the question: ${errors[0]?.message ?? "no reason given"}`);
    }
    // A filter Shopify ignored would quietly give another week's orders.
    if (extensions?.search?.some(({ warnings }) => (warnings?.length ?? 0) > 0)) {
      throw new Refused("Shopify ignored part of the date filter, so the orders can't be trusted.");
    }
    if (data == null) {
      throw new Later("Shopify gave no answer.", 5_000);
    }
    return data as T;
  }
  throw new Later("Shopify kept asking us to slow down.", 60_000);
}
export type Pause = (ms: number) => Promise<unknown>;
