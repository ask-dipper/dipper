// What the Raw tables layer opens on, and what it says where nothing brings data in.
import { expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { RawTable } from "@dipper/core/browser";
import { failing } from "../../../../test/client/fake-api.ts";
import { sampleRaw } from "../../../../stories/sample-raw.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { LevelProvider } from "../../wording/level.tsx";
import { RawPage } from "./data-raw.tsx";

const table = (name: string): RawTable => ({ name, columns: { ID: "TEXT" }, sample: [] });
const LOAD = "shopify_orders_dlt_load";
const withTables = (...names: string[]) =>
  sampleApi({
    ...sampleRaw(),
    lookAtRaw: async (_load, named) =>
      Promise.resolve(names.filter((name) => named === undefined || name === named).map(table)),
  });
const picker = async (name: string) => screen.findByRole("button", { name: new RegExp(name, "u") });

it("opens on the source's own table, and lists the loader's own last", async () => {
  render(<RawPage api={withTables("_DLT_LOADS", "_dlt_version", "ORDERS")} load={LOAD} />);
  fireEvent.click(await picker("ORDERS"));
  const listed = await screen.findAllByText(/^(?:_dlt_\w+|ORDERS)$/iu);
  const names = listed.map(({ textContent }) => textContent);
  expect(names.slice(-3)).toEqual(["ORDERS", "_DLT_LOADS", "_dlt_version"]);
});

it("still opens a bookkeeping table from its address", async () => {
  render(<RawPage api={withTables("_dlt_loads", "orders")} load={LOAD} table="_dlt_loads" />);
  expect(await picker("_dlt_loads")).toBeTruthy();
});

const NO_DAGSTER = "Loads aren't set up here. Set DIPPER_DAGSTER_URL.";

it.each(["plain", "technical"] as const)(
  "says in plain words that nothing brings data in, with no Retry, to a %s reader",
  async (level) => {
    const api = sampleApi({ ...sampleRaw(), listLoads: failing(NO_DAGSTER, "not_set_up") });
    render(
      <LevelProvider value={level}>
        <RawPage api={api} />
      </LevelProvider>,
    );
    expect(await screen.findByText(/Whoever hosts Dipper can fix this/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /retry|again/iu })).toBeNull();
    expect(screen.queryByText(NO_DAGSTER) !== null).toBe(level === "technical");
  },
);

it("offers a Retry when the loads couldn't be read this time", async () => {
  const api = sampleApi({ ...sampleRaw(), listLoads: failing("Dagster didn't answer.") });
  render(<RawPage api={api} />);
  expect(await screen.findByRole("button", { name: /retry|again/iu })).toBeTruthy();
});
