// @vitest-environment happy-dom
// The Data page's layers read the models once, and keep them while the person moves between layers.
import { fireEvent, render, screen } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { Api } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ACME_CUBES } from "../../../../stories/sample-data.ts";
import { SAMPLE_LINEAGE } from "../../../../stories/sample-lineage.ts";
import { sampleModels } from "../../../../stories/sample-models.ts";
import { sampleRaw } from "../../../../stories/sample-raw.ts";
import { sampleSession } from "../../../../stories/sample.ts";
import { matchRoute } from "../../shell/router.tsx";
import { appRoutes } from "../../shell/routes.tsx";
import { DataPage } from "./data.tsx";
import { ModelsPage } from "./data-models.tsx";
import { RawPage } from "./data-raw.tsx";
import { LayersKnown } from "./layers.tsx";

function acme() {
  const models = sampleModels();
  const listModels = vi.fn(models.listModels);
  const listCleanedTables = vi.fn(models.listCleanedTables);
  const getLineage = vi.fn(async () => Promise.resolve(SAMPLE_LINEAGE));
  const api: Api = fakeApi({
    listCubes: async () => Promise.resolve(ACME_CUBES),
    ...models,
    ...sampleRaw(),
    listModels,
    listCleanedTables,
    getLineage,
  });
  return { api, listModels, listCleanedTables, getLineage };
}

test("Models reads the models and the cleaned tables once", async () => {
  const { api, listModels, listCleanedTables } = acme();
  render(<ModelsPage api={api} model="fct_sales" />);
  await screen.findByRole("button", { name: "columns · 6" });
  expect(listModels).toHaveBeenCalledOnce();
  expect(listCleanedTables).toHaveBeenCalledOnce();
});

test("moving between the layers reads the models once", async () => {
  const { api, listModels } = acme();
  const layer = (page: ReactNode) => <LayersKnown api={api}>{page}</LayersKnown>;
  const { rerender } = render(layer(<DataPage api={api} layers />));
  await screen.findByRole("navigation", { name: "Layers of data" });
  rerender(layer(<ModelsPage api={api} model="fct_sales" />));
  await screen.findByRole("button", { name: "columns · 6" });
  rerender(layer(<ModelsPage api={api} layer="staging" />));
  await screen.findByRole("link", { current: "page", name: /Staging/ });
  rerender(layer(<RawPage api={api} />));
  await screen.findByRole("link", { current: "page", name: /Raw tables/ });
  expect(listModels).toHaveBeenCalledOnce();
});

test("a developer's Data addresses each draw inside the one layers row that reads the models", () => {
  const routes = appRoutes({ ...sampleSession(), role: "developer" });
  const paths = ["/data", "/data/orders", "/data/models", "/data/staging/x", "/data/raw/x/y"];
  const outside = paths.filter((path) => {
    const match = matchRoute(routes, path);
    const page = match?.route.page(match.params);
    return !isValidElement(page) || page.type !== LayersKnown;
  });
  expect(outside).toEqual([]);
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

test("lazily loads lineage once when opened and reuses it across layers", async () => {
  const { api, getLineage } = acme();
  const layer = (page: ReactNode) => <LayersKnown api={api}>{page}</LayersKnown>;
  const { rerender } = render(layer(<DataPage api={api} cube="orders" layers />));
  fireEvent.click(await screen.findByRole("button", { name: "lineage" }));
  expect(await screen.findByRole("region", { name: "Apps & Alerts" })).toBeDefined();
  expect(getLineage).toHaveBeenCalledOnce();

  rerender(layer(<ModelsPage api={api} model="fct_sales" />));
  expect(await screen.findByRole("region", { name: "Staging" })).toBeDefined();
  expect(getLineage).toHaveBeenCalledOnce();
});
