import {
  CollectionKey,
  Checklist,
  Listing,
  type CreateCollection,
  type ChangeStep,
  type VerifyStep,
} from "@dipper/core/browser";
import { run } from "../../api.ts";
import { download } from "../../download.ts";

const get = async (id: string, signal?: AbortSignal): Promise<Checklist> =>
  run("collection.get", { id }, Checklist, signal);
export const collectionApi = {
  get,
  remove: async ({ id, version }: Checklist): Promise<void> => {
    await run("collection.remove", { id, version }, CollectionKey);
  },
  start: async (id: string): Promise<Checklist> => run("collection.start", { id }, Checklist),
  create: async (input: CreateCollection): Promise<Listing> =>
    run("collection.create", input, Listing),
  change: async (input: ChangeStep): Promise<Checklist> =>
    run("collection.change", input, Checklist),
  verify: async (input: VerifyStep): Promise<Checklist> =>
    run("collection.verify", input, Checklist),
  download: async (id: string): Promise<void> => {
    const latest = await get(id);
    download("definition-of-done.md", "text/markdown;charset=utf-8", new Blob([latest.markdown]));
  },
};
