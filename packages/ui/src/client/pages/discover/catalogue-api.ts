import { Catalogue, Listing, pathOf } from "@dipper/core/browser";
import { run } from "../../api.ts";

export const catalogueApi = {
  list: async (signal: AbortSignal): Promise<Listing[]> =>
    run("catalogue.list", {}, Catalogue, signal),
  get: async (id: string, signal?: AbortSignal): Promise<Listing> =>
    run("catalogue.get", { id }, Listing, signal),
  save: async (id: string, saved: boolean): Promise<Listing> =>
    run("catalogue.save", { id, saved }, Listing),
};

export function discoverPath(id?: string, library = false): string {
  const params = new URLSearchParams();
  if (library) {
    params.set("view", "library");
  }
  if (id !== undefined) {
    params.set("item", id);
  }
  const base = pathOf({ page: "discover" });
  return params.size === 0 ? base : `${base}?${params.toString()}`;
}
