// Which provider a model needs, and whether it can be asked. The page decides both as the server
// does, so nothing here reaches Node.
import type { AiProvider } from "./schemas.ts";

/** The provider half of provider/model. */
export const providerIdOf = (model: string): string => model.slice(0, model.indexOf("/"));

/** Whether a provider can be asked: it has a key that still opens, or takes none. */
export const isReady = ({ keyless, key }: Pick<AiProvider, "keyless" | "key">): boolean =>
  keyless || key.source === "saved" || key.source === "server";
