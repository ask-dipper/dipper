import { ConnectorView, KeyForm, RemovedSource } from "@dipper/core/browser";
import { run } from "../../api.ts";

export interface SourceKey {
  source: string;
  connection?: string;
}
function input({ source, connection }: SourceKey): SourceKey {
  return connection === undefined ? { source } : { source, connection };
}

export const connectorApi = {
  get: async (id: string, signal?: AbortSignal): Promise<ConnectorView> =>
    run("connector.get", { id }, ConnectorView, signal),
  form: async (item: SourceKey, signal: AbortSignal): Promise<KeyForm> =>
    run("source.key.form", input(item), KeyForm, signal),
  remove: async (item: SourceKey): Promise<string> =>
    (await run("source.remove", input(item), RemovedSource)).next,
};
