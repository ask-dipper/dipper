// What the Raw tables layer opens on, and what it says where nothing brings data in.
import { expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { RawTable } from "@dipper/core/browser";
import { sampleRaw } from "../../../../stories/sample-raw.ts";
import { sampleApi } from "../../../../stories/sample.ts";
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
