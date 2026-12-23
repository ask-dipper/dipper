// One set of AI models over two: the providers this workspace set, which change while Dipper runs,
// and pi-ai's own for the rest. The providers are replaced together, so a request that started
// keeps the one it started with.
import {
  lazyStream,
  type AnyModel,
  type Api,
  type AuthResult,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { createModels, type Provider } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";

export interface LiveModels {
  readonly models: Models;
  /** Replaces the workspace's providers. */
  readonly use: (providers: readonly Provider[]) => void;
  /** Whether the workspace's settings, and not pi-ai alone, say how to reach the provider. */
  readonly has: (provider: string) => boolean;
}

/** Where a request goes: the workspace's providers, or pi-ai's own. */
interface Routes {
  readonly own: () => Models;
  readonly has: (provider: string) => boolean;
  readonly at: (provider: string) => Models;
}

const gone = (model: Model<Api>) =>
  lazyStream(model, async () =>
    Promise.reject(new Error("This AI model is no longer set up in Dipper.")),
  );

/** The calls that ask a model. */
function requests({ own, has, at }: Routes) {
  /**
   * The model at the address its provider has now. The caller may still hold one from before an
   * admin changed it, and the key is read for the new address, so it must never go to the old one.
   */
  const now = <T extends Api>(model: Model<T>): Model<T> | undefined => {
    const found = at(model.provider).getModel(model.provider, model.id);
    return found === undefined ? undefined : { ...model, baseUrl: found.baseUrl };
  };
  const stream: Models["stream"] = (model, context, options) => {
    const current = now(model);
    return current === undefined
      ? gone(model)
      : at(model.provider).stream(current, context, options);
  };
  const streamSimple: Models["streamSimple"] = (model, context, options) => {
    const current = has(model.provider) ? own().getModel(model.provider, model.id) : now(model);
    return current === undefined
      ? gone(model)
      : at(model.provider).streamSimple(current, context, options);
  };
  return {
    // The rest reach a provider's other services. None may meet a workspace's provider in pi-ai's
    // own set, where the server's key would go to its address.
    generateImages: async (model, ...request) =>
      at(model.provider).generateImages(model, ...request),
    classify: async (model, ...request) => at(model.provider).classify(model, ...request),
    streamDeferred: (model, ...request) => {
      const current = now(model);
      return current === undefined
        ? gone(model)
        : at(model.provider).streamDeferred(current, ...request);
    },
    fetchDeferred: async (model, ...request) =>
      at(model.provider).fetchDeferred(now(model) ?? model, ...request),
    cancelDeferred: async (model, ...request) =>
      at(model.provider).cancelDeferred(now(model) ?? model, ...request),
    stream,
    complete: async (...request) => stream(...request).result(),
    streamSimple,
    completeSimple: async (...request) => streamSimple(...request).result(),
  } satisfies Partial<Models>;
}

/** The calls that say which providers and models there are. */
function listing({ own, has, at }: Routes, base: Models) {
  const all = <T extends { readonly provider: string }>(
    of: (models: Models) => readonly T[],
  ): T[] => [...of(own()), ...of(base).filter(({ provider }) => !has(provider))];

  async function getAuth(
    target: string | AnyModel,
    overrides?: Parameters<Models["getAuth"]>[1],
  ): Promise<AuthResult | undefined> {
    return typeof target === "string"
      ? at(target).getAuth(target, overrides)
      : at(target.provider).getAuth(target, overrides);
  }
  return {
    getProviders: () => [
      ...own().getProviders(),
      ...base.getProviders().filter(({ id }) => !has(id)),
    ],
    getProvider: (id) => at(id).getProvider(id),
    getModels: (id) => (id === undefined ? all((each) => each.getModels()) : at(id).getModels(id)),
    getAllModels: (id) =>
      id === undefined ? all((each) => each.getAllModels()) : at(id).getAllModels(id),
    getModel: (id, model) => at(id).getModel(id, model),
    getModelsOfType: (type, id) =>
      id === undefined
        ? all((each) => each.getModelsOfType(type))
        : at(id).getModelsOfType(type, id),
    getModelOfType: (type, id, model) => at(id).getModelOfType(type, id, model),
    checkAuth: async (id, options) => at(id).checkAuth(id, options),
    getAuth,
  } satisfies Partial<Models>;
}

export function liveModels(base: Models): LiveModels {
  let own = createModels();
  const has = (id: string): boolean => own.getProvider(id) !== undefined;
  const routes: Routes = { own: () => own, has, at: (id) => (has(id) ? own : base) };
  return {
    models: { ...withClientIdentity(base, {}), ...listing(routes, base), ...requests(routes) },
    has,
    use: (providers) => {
      const next = createModels();
      for (const provider of providers) {
        next.setProvider(provider);
      }
      own = next;
    },
  };
}
