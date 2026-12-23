import { AI_PROVIDER_IDS } from "@dipper/core";
import type { Models } from "@earendil-works/pi-ai";

const NEED_A_KEY: ReadonlySet<string> = new Set(AI_PROVIDER_IDS);

/**
 * Whether requests to the model's provider would go out without a key. Only the providers an admin
 * connects with a key alone are sure to need one: an operator's other providers, such as Amazon
 * Bedrock on a machine's own role, can sign in without anything to find here.
 */
export async function lacksKey(models: Pick<Models, "checkAuth">, model: string): Promise<boolean> {
  const provider = model.slice(0, model.indexOf("/"));
  return NEED_A_KEY.has(provider) && (await models.checkAuth(provider)) === undefined;
}
