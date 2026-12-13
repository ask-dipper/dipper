import { ModelView } from "@dipper/core/browser";
import { run } from "../../api.ts";
export const modelApi = {
  get: async (id: string, signal?: AbortSignal): Promise<ModelView> =>
    run("catalogue.model", { id }, ModelView, signal),
};
