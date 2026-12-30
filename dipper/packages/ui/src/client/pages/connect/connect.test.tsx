// The steps to a tool's key: which ones the chosen data takes, what each has the person paste, and
// what the test of the key leads to.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import { sampleAi } from "../../../../stories/sample-ai.ts";
import { SHOPIFY_FORM } from "../../../../stories/sample-setup.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import type { Api, Session } from "../../api.ts";
import { ConnectToolPage } from "./connect.tsx";

afterEach(cleanup);

const DEVELOPER: Session = { ...MAYA, role: "developer" };
const RUN = { id: "check-1", status: "succeeded" } as const;
const PASSED = { label: "Signed in to your store", state: "passed", fix: "", step: "" } as const;
const MISSING = {
  label: "Missing permissions: read_all_orders",
  state: "failed",
  fix: "Release a new version.",
  step: "version",
} as const;

function open(more: Partial<Api> = {}, session = DEVELOPER): void {
  const api = sampleApi({
    ...sampleAi(),
    getSourceKeyForm: async () => Promise.resolve(SHOPIFY_FORM),
    checkSourceKey: async (source) => Promise.resolve({ source, run: RUN, checks: [PASSED] }),
    ...more,
  });
  render(<ConnectToolPage source="shopify_customers" session={session} api={api} />);
}

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
};
const pick = async (name: RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("checkbox", { name }));
};
const type = async (label: string, value: string): Promise<void> => {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
};
const stepNames = (): (string | null)[] =>
  [...screen.getByRole("navigation", { name: "Setup steps" }).querySelectorAll("button")].map(
    (each) => each.textContent,
  );
const enterKey = async (): Promise<void> => {
  await press(/Connect and test$/u);
  await type("Store domain", "https://admin.shopify.com/store/acme-dogs/orders");
  await type("Client ID", "made-up-id");
  await type("Client secret", "made-up-secret");
};

it("shows only the steps the chosen data takes", async () => {
  open();
  await pick(/^Products/u);
  expect(stepNames()).toEqual([
    "1Choose your data",
    "2Create the app",
    "3Install it on your store",
    "4Connect and test",
  ]);
  await pick(/^Orders/u);
  expect(stepNames()).toContain("3Allow older orders");
  expect(stepNames()).toContain("4Allow customer data");
});

it("leaves read_all_orders for the app's second version", async () => {
  open();
  await pick(/^Orders/u);
  await press("Continue");
  expect(await screen.findByText(/^read_orders, read_locations/u)).toBeTruthy();
  expect(screen.queryByText(/read_all_orders/u)).toBeNull();
  await press("I’ve done this");
  expect(await screen.findByText(/^read_orders, read_all_orders/u)).toBeTruthy();
});

it("saves the store's address however it is pasted, then offers the first load", async () => {
  const saved: unknown[] = [];
  const asked: unknown[] = [];
  open({
    setSourceKey: async (source, values, confirmed) => {
      saved.push({ values, confirmed });
      return Promise.resolve({ source, key: { set: true }, reloaded: false });
    },
    checkSourceKey: async (source, choices, run) => {
      asked.push([source, choices, run]);
      // The first answer comes before the run has ended.
      return Promise.resolve(
        run === undefined
          ? { source, run: { id: "check-1", status: "running" } }
          : { source, run: RUN, checks: [PASSED] },
      );
    },
  });
  await pick(/^Orders/u);
  await enterKey();
  expect(screen.getByText("Saves as acme-dogs.myshopify.com")).toBeTruthy();
  await press("Test connection");
  expect(await screen.findByText("Shopify is connected")).toBeTruthy();
  expect(saved).toEqual([
    {
      values: {
        shop_domain: "acme-dogs.myshopify.com",
        client_id: "made-up-id",
        client_secret: "made-up-secret",
      },
      confirmed: { file: "shopify.json", hosts: ["acme-dogs.myshopify.com"] },
    },
  ]);
  expect(asked).toEqual([
    ["shopify_customers", ["orders"], undefined],
    ["shopify_customers", ["orders"], "check-1"],
  ]);
  const orders = await screen.findByRole("checkbox", { name: "Shopify Orders" });
  expect(orders.getAttribute("aria-checked")).toBe("true");
});

it("leads from a failed test to the step that fixes it, and tests again without saving again", async () => {
  let saves = 0;
  open({
    setSourceKey: async (source) => {
      saves += 1;
      return Promise.resolve({ source, key: { set: true }, reloaded: false });
    },
    checkSourceKey: async (source) =>
      Promise.resolve({ source, run: RUN, checks: [PASSED, MISSING] }),
  });
  await pick(/^Orders/u);
  await enterKey();
  await press("Test connection");
  // The step that needs another look has its number back.
  await screen.findByText(MISSING.label);
  expect(stepNames()).toContain("3Allow older orders");
  await press("Go to “Allow older orders”");
  expect(await screen.findByRole("heading", { name: "Allow older orders" })).toBeTruthy();
  await press(/Connect and test$/u);
  await press("Test again");
  await waitFor(() => {
    expect(screen.getByText(MISSING.label)).toBeTruthy();
  });
  expect(saves).toBe(1);
});

it("tests a key that is saved already without asking for it", async () => {
  open({ getSourceKeyForm: async () => Promise.resolve({ ...SHOPIFY_FORM, key: { set: true } }) });
  await pick(/^Products/u);
  await press(/Connect and test$/u);
  await press("Test connection");
  expect(await screen.findByText("Shopify is connected")).toBeTruthy();
});

it("takes an older app's token without the steps for making an app", async () => {
  open();
  await pick(/^Orders/u);
  await press(/Connect and test$/u);
  await press(/^Use an access token/u);
  expect(stepNames()).toEqual(["Choose your data", "2Connect and test"]);
  expect(screen.queryByLabelText("Client secret")).toBeNull();
  expect(await screen.findByLabelText("Admin API access token")).toBeTruthy();
});

it("tells an admin who isn't a developer who does the rest", async () => {
  open({}, MAYA);
  await pick(/^Orders/u);
  await enterKey();
  await press("Test connection");
  expect(await screen.findByText(/a developer turns the data on/u)).toBeTruthy();
});

it("drops what a test found once the data it was for has changed", async () => {
  const waiting = Promise.withResolvers<Awaited<ReturnType<Api["checkSourceKey"]>>>();
  let saves = 0;
  open({
    setSourceKey: async (source) => {
      saves += 1;
      return Promise.resolve({ source, key: { set: true }, reloaded: false });
    },
    checkSourceKey: async () => waiting.promise,
  });
  await pick(/^Orders/u);
  await enterKey();
  await press("Test connection");
  await screen.findByText(/^Testing the connection/u);
  await press(/Choose your data$/u);
  await pick(/^Customers/u);
  await act(async () => {
    waiting.resolve({ source: "shopify_customers", run: RUN, checks: [PASSED] });
    await waiting.promise;
  });
  await press(/Connect and test$/u);
  expect(screen.queryByText("Shopify is connected")).toBeNull();
  expect(await screen.findByRole("button", { name: "Test connection" })).toBeTruthy();
  expect(saves).toBe(1);
});

it("saves a key changed while the one before it was being saved", async () => {
  const saving = Promise.withResolvers<undefined>();
  const saved: unknown[] = [];
  open({
    setSourceKey: async (source, values) => {
      saved.push(values["client_id"]);
      await saving.promise;
      return { source, key: { set: true }, reloaded: false };
    },
  });
  await pick(/^Orders/u);
  await enterKey();
  await press("Test connection");
  await screen.findByRole("button", { name: "Saving…" });
  await press(/Choose your data$/u);
  await pick(/^Customers/u);
  await press(/Connect and test$/u);
  await type("Client ID", "another-id");
  await act(async () => {
    saving.resolve(undefined);
    await saving.promise;
  });
  await press("Test connection");
  expect(await screen.findByText("Shopify is connected")).toBeTruthy();
  expect(saved).toEqual(["made-up-id", "another-id"]);
});

it("opens to a developer who isn't an admin and to an admin who isn't a developer", async () => {
  for (const session of [sampleSession({ role: "developer" }), MAYA]) {
    open({}, session);
    expect(await screen.findByRole("heading", { name: "Connect Shopify" })).toBeTruthy();
    cleanup();
  }
});

it("isn't there for an editor or a viewer, and asks for nothing", async () => {
  let asked = 0;
  for (const role of ["editor", "viewer"] as const) {
    open(
      {
        getSourceKeyForm: async () => {
          asked += 1;
          return Promise.resolve(SHOPIFY_FORM);
        },
      },
      sampleSession({ role }),
    );
    await act(async () => Promise.resolve());
    expect(screen.getByRole("heading", { name: "This page isn’t available" })).toBeTruthy();
    cleanup();
  }
  expect(asked).toBe(0);
});
