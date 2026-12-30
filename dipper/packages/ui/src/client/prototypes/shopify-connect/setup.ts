// PROTOTYPE. What the Shopify setup asks and works out, shared by the three layouts. Nothing here
// calls Dipper or Shopify: the connection test waits a moment and answers with the chosen outcome.
import { useState } from "react";
import type { KeyEntryField } from "../../components/key-entry.tsx";
import { useKeyValues, type KeyValue } from "../../components/key-values.ts";

export const DASHBOARD = "https://dev.shopify.com/dashboard";

interface DataKind {
  readonly id: string;
  readonly label: string;
  readonly about: string;
  readonly scopes: readonly string[];
  /** Shopify also asks for protected customer data access. */
  readonly personal: boolean;
}

// Copied from Dipper Connectors' page on Shopify credentials. The real setup would read its contract.
export const KINDS: readonly DataKind[] = [
  {
    id: "orders",
    label: "Orders",
    about: "Sales, refunds and shipping",
    scopes: [
      "read_orders",
      "read_all_orders",
      "read_locations",
      "read_merchant_managed_fulfillment_orders",
      "read_third_party_fulfillment_orders",
    ],
    personal: true,
  },
  {
    id: "products",
    label: "Products",
    about: "Your catalog, variants and prices",
    scopes: ["read_products", "read_publications"],
    personal: false,
  },
  {
    id: "customers",
    label: "Customers",
    about: "Who buys from you, and their contact details",
    scopes: ["read_customers"],
    personal: true,
  },
  {
    id: "inventory",
    label: "Inventory",
    about: "What’s in stock at each location",
    scopes: [
      "read_inventory",
      "read_inventory_shipments",
      "read_inventory_transfers",
      "read_locations",
      "read_products",
    ],
    personal: false,
  },
  {
    id: "discounts",
    label: "Discounts",
    about: "Codes and automatic discounts",
    scopes: ["read_discounts", "read_markets"],
    personal: false,
  },
  {
    id: "reports",
    label: "Store reports",
    about: "Sessions, landing pages, costs and gift cards",
    scopes: ["read_reports"],
    personal: true,
  },
];

export const OUTCOMES = [
  "connected",
  "wrong secret",
  "not installed",
  "missing permission",
  "no customer data",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

export type StepId = "data" | "app" | "customer" | "install" | "connect";

interface Check {
  readonly label: string;
  readonly state: "passed" | "failed" | "waiting";
  /** What to do about a failed check, and the step that does it. */
  readonly fix?: { readonly text: string; readonly step: StepId } | undefined;
}

const APP_FIELDS: readonly KeyEntryField[] = [
  {
    name: "client_id",
    label: "Client ID",
    description: "In your app’s Settings, under Credentials.",
    secret: false,
    kind: "text",
    required: true,
  },
  {
    name: "client_secret",
    label: "Client secret",
    description: "In the same place as the client ID.",
    secret: true,
    kind: "text",
    required: true,
  },
];

const TOKEN_FIELDS: readonly KeyEntryField[] = [
  {
    name: "access_token",
    label: "Admin API access token",
    description: "Starts with shpat_. It’s from an app made in your Shopify admin before 2026.",
    secret: true,
    kind: "text",
    required: true,
  },
];

export const STORE_FIELD: KeyEntryField = {
  name: "shop_domain",
  label: "Store address",
  description: "Paste any address from your Shopify admin, or just the store’s name.",
  secret: false,
  kind: "text",
  required: true,
};

/** The myshopify.com address in whatever the person pasted, or undefined. */
function storeAddress(text: string): string | undefined {
  const clean = text.trim().toLowerCase();
  const name =
    /admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/u.exec(clean)?.[1] ??
    /^(?:https?:\/\/)?([a-z0-9][a-z0-9-]*)\.myshopify\.com/u.exec(clean)?.[1] ??
    /^([a-z0-9][a-z0-9-]*)$/u.exec(clean)?.[1];
  return name === undefined ? undefined : `${name}.myshopify.com`;
}

function checksFor(outcome: Outcome, personal: boolean): readonly Check[] {
  const signIn = "Signed in to your store";
  const scopes = "Has every permission you need";
  const customer = "Can read customer data";
  const rest = (from: 1 | 2): Check[] =>
    [scopes, ...(personal ? [customer] : [])]
      .slice(from - 1)
      .map((label) => ({ label, state: "waiting" }));
  const failed = (label: string, step: StepId, text: string): Check => ({
    label,
    state: "failed",
    fix: { step, text },
  });
  switch (outcome) {
    case "wrong secret":
      return [
        failed(
          "Couldn’t sign in",
          "connect",
          "Shopify didn’t accept the client ID and secret. Copy both again from the same app.",
        ),
        ...rest(1),
      ];
    case "not installed":
      return [
        failed(
          "The app isn’t on this store",
          "install",
          "Install the app on this store. If you already did, check the app and the store are in the same Shopify organization.",
        ),
        ...rest(1),
      ];
    case "missing permission":
      return [
        { label: signIn, state: "passed" },
        failed(
          "One permission is missing: read_locations",
          "app",
          "Add it in a new version of the app and release it. Then approve the change in your Shopify admin.",
        ),
        ...rest(2),
      ];
    case "no customer data":
      return personal
        ? [
            { label: signIn, state: "passed" },
            { label: scopes, state: "passed" },
            failed(
              "Can’t read customer data yet",
              "customer",
              "Request customer data access in the app’s settings, then test again.",
            ),
          ]
        : checksFor("connected", personal);
    case "connected":
      return [signIn, scopes, ...(personal ? [customer] : [])].map((label) => ({
        label,
        state: "passed",
      }));
  }
}

const TEST_MS = 1100;
const ALL_STEPS: readonly StepId[] = ["data", "app", "customer", "install", "connect"];

export interface Setup {
  readonly picked: ReadonlySet<string>;
  readonly kinds: readonly DataKind[];
  readonly personal: boolean;
  readonly scopes: readonly string[];
  readonly steps: readonly StepId[];
  readonly fields: readonly KeyEntryField[];
  readonly entries: Readonly<Record<string, KeyValue>>;
  readonly store: string | undefined;
  readonly ready: boolean;
  readonly oldApp: boolean;
  readonly done: ReadonlySet<StepId>;
  readonly test: "idle" | "testing" | "done";
  readonly checks: readonly Check[];
  readonly connected: boolean;
  readonly pick: (id: string) => void;
  readonly change: (name: string, value: string | File) => void;
  readonly useOldApp: (value: boolean) => void;
  readonly finish: (step: StepId, value?: boolean) => void;
  readonly runTest: () => void;
}

/** Everything a layout needs. `outcome` is what the pretend connection test will find. */
export function useSetup(outcome: Outcome, start: StepId = "data"): Setup {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(["orders", "products"]));
  const [done, setDone] = useState<ReadonlySet<StepId>>(
    new Set(ALL_STEPS.slice(0, ALL_STEPS.indexOf(start))),
  );
  const [oldApp, setOldApp] = useState(false);
  const [test, setTest] = useState<"idle" | "testing" | "done">("idle");
  const [checks, setChecks] = useState<readonly Check[]>([]);
  const { entries, values, change } = useKeyValues();

  const kinds = KINDS.filter((kind) => picked.has(kind.id));
  const personal = kinds.some((kind) => kind.personal);
  const scopes = [...new Set(kinds.flatMap((kind) => kind.scopes))];
  const steps: readonly StepId[] = oldApp
    ? ["data", "connect"]
    : ["data", "app", ...(personal ? (["customer"] as const) : []), "install", "connect"];
  const fields = oldApp ? TOKEN_FIELDS : APP_FIELDS;
  const store = storeAddress(values["shop_domain"] ?? "");
  const ready =
    store !== undefined && fields.every((field) => (values[field.name] ?? "").trim() !== "");
  const connected =
    test === "done" && checks.length > 0 && checks.every((check) => check.state === "passed");
  const again = (): void => {
    setTest("idle");
    setChecks([]);
  };

  return {
    picked,
    kinds,
    personal,
    scopes,
    steps,
    fields,
    entries,
    store,
    ready,
    oldApp,
    done,
    test,
    checks,
    connected,
    pick: (id: string): void => {
      const next = new Set(picked);
      if (!next.delete(id)) {
        next.add(id);
      }
      setPicked(next);
      again();
    },
    change: (name: string, value: string | File): void => {
      change(name, value);
      again();
    },
    useOldApp: (value: boolean): void => {
      setOldApp(value);
      again();
    },
    finish: (step: StepId, value = true): void => {
      const next = new Set(done);
      if (value) {
        next.add(step);
      } else {
        next.delete(step);
      }
      setDone(next);
    },
    runTest: (): void => {
      setTest("testing");
      setTimeout(() => {
        const found = checksFor(outcome, personal);
        setChecks(found);
        if (found.every((check) => check.state === "passed")) {
          setDone(new Set(ALL_STEPS));
        }
        setTest("done");
      }, TEST_MS);
    },
  };
}

