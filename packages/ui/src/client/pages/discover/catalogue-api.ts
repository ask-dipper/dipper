import {
  Catalogue,
  Listing,
  pathOf,
  TemplateView,
  CreatedApp,
  type TemplateDays,
  type CreateTemplate,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const catalogueApi = {
  template: async (id: string, signal: AbortSignal): Promise<TemplateView> =>
    run("template.get", { id }, TemplateView, signal),
  useTemplate: async (id: string, days: TemplateDays): Promise<string> =>
    (await run("template.use", { id, days }, CreatedApp)).path,
  createTemplate: async (input: CreateTemplate): Promise<Listing> =>
    run("template.create", input, Listing),
  shareTemplate: async ({ id, version, shared }: TemplateView): Promise<Listing> =>
    run("template.share", { id, version, shared: !shared }, Listing),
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
