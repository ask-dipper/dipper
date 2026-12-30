// Choosing what to load once a key is saved: what is turned on and in what order, and what one that
// fails says without stopping the rest.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import { sampleAi } from "../../../stories/sample-ai.ts";
import { sampleApi } from "../../../stories/sample.ts";
import { ApiError, type Api } from "../api.ts";
import { TurnOnData } from "./turn-on-data.tsx";

afterEach(cleanup);

const refused = (why: string): ApiError => new ApiError(why, { code: "upstream" });

const button = async (name: string): Promise<HTMLElement> => screen.findByRole("button", { name });
const tick = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("checkbox", { name }));
};

function open(file: string, more: Partial<Api> = {}): string[] {
  const calls: string[] = [];
  const sample = sampleApi({ ...sampleAi(), ...more });
  const api: Api = {
    ...sample,
    turnOnSource: async (source, from) => {
      calls.push(`on ${source}${from === undefined ? "" : " from a day"}`);
      return sample.turnOnSource(source, from);
    },
    loadSource: async (load) => {
      calls.push(`load ${load}`);
      return sample.loadSource(load);
    },
    loadSourceDays: async (load) => {
      calls.push(`days ${load}`);
      return sample.loadSourceDays(load);
    },
    switchSchedule: async (load, schedule, on) => {
      calls.push(`schedule ${schedule} ${String(on)}`);
      return sample.switchSchedule(load, schedule, on);
    },
  };
  render(
    <TurnOnData
      {...{ api, file }}
      name="Shopify"
      onTurnedOn={async () => {
        calls.push("read again");
        return Promise.resolve();
      }}
      onClose={() => undefined}
      toast={(text) => {
        calls.push(text);
      }}
    />,
  );
  return calls;
}

it("turns on what is picked, one at a time, and starts each first load", async () => {
  const calls = open("shopify.json");
  const start = await button("Turn on and load");
  expect(start).toHaveProperty("disabled", true);
  await tick("Shopify Customers");
  await tick("Shopify Orders");
  fireEvent.click(start);
  await waitFor(() => {
    expect(calls).toEqual([
      "on shopify_customers from a day",
      "days shopify_customers_load",
      "on shopify_orders from a day",
      "days shopify_orders_load",
      "read again",
    ]);
  });
  expect(await screen.findAllByText("Loading…")).toHaveLength(2);
});

it("leaves the schedule off unless asked to keep the data up to date", async () => {
  const calls = open("stripe.json", {
    switchSchedule: async () => Promise.reject(refused("The schedule didn’t switch.")),
  });
  await tick(/^Keep it up to date/u);
  fireEvent.click(await button("Turn on and load"));
  await waitFor(() => {
    expect(calls.at(-1)).toMatch(/daily schedule didn’t switch on/u);
  });
  // The load goes on, so its row doesn’t say that it failed.
  expect(screen.getByText("Loading…")).toBeTruthy();
  expect(calls).toEqual([
    "on stripe",
    "load stripe_load",
    "schedule stripe_refresh true",
    "read again",
    "Stripe is loading, but its daily schedule didn’t switch on.",
  ]);
});

it("goes on after one that fails, and lets it be tried again", async () => {
  const { turnOnSource } = sampleApi(sampleAi());
  open("shopify.json", {
    turnOnSource: async (source, from) =>
      source === "shopify_customers"
        ? Promise.reject(refused("Dagster couldn’t load it."))
        : turnOnSource(source, from),
  });
  await tick("Shopify Customers");
  await tick("Shopify Orders");
  fireEvent.click(await button("Turn on and load"));
  expect(await screen.findByText("Dagster couldn’t load it.")).toBeTruthy();
  expect(await screen.findByText("Loading…")).toBeTruthy();
  await waitFor(async () => {
    expect(await button("Turn on and load")).toHaveProperty("disabled", false);
  });
});

it("never offers to turn on a source that needs more than a first day", async () => {
  open("klaviyo.json");
  expect(await screen.findByText("Needs a few more details")).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: "Klaviyo Audience" })).toBeNull();
});
