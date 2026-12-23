// One set of AI models over two: the providers this workspace set, which change while Dipper runs,
// and pi-ai's own for the rest. The providers are replaced together, so a request that started
// keeps the one it started with.
import {
  lazyStream,
  type AnyModel,
  type Api,
  type Context,
  type AuthResult,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { createModels, type Provider } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";
import { countingCutOff } from "../usage/cut-off.ts";
import type { HostUse } from "../usage/host-use.ts";

export interface LiveModels {
  readonly models: Models;
  /** Replaces the workspace's providers. */
  readonly use: (providers: readonly Provider[]) => void;
  /** Whether the workspace's settings, and not pi-ai alone, say how to reach the provider. */
  readonly has: (provider: string) => boolean;
}

type Events = ReturnType<Models["stream"]>;
type Ask = () => Events;

/** What a request asks, and the conversation's provider session it is part of. */
interface Asked {
  readonly context: Context;
  readonly session: string | undefined;
}

/** Where a request goes: the workspace's providers, or pi-ai's own. */
interface Routes {
  /** Runs a request, noting it when it uses a host's key. */
  readonly noted: (model: Model<Api>, request: Asked, ask: Ask) => Events;
  readonly own: () => Models;
  readonly has: (provider: string) => boolean;
  readonly at: (provider: string) => Models;
}

const gone = (model: Model<Api>) =>
  lazyStream(model, async () =>
    Promise.reject(new Error("This AI model is no longer set up in Dipper.")),
  );

/** The calls that ask a model. */
function requests({ own, has, at, noted }: Routes) {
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
      : noted(current, { context, session: options?.sessionId }, () =>
          at(model.provider).stream(current, context, options),
        );
  };
  const streamSimple: Models["streamSimple"] = (model, context, options) => {
    const current = has(model.provider) ? own().getModel(model.provider, model.id) : now(model);
    return current === undefined
      ? gone(model)
      : noted(current, { context, session: options?.sessionId }, () =>
          at(model.provider).streamSimple(current, context, options),
        );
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
function listing({ own, has, at }: Omit<Routes, "noted">, base: Models) {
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

interface HostParts {
  readonly use: HostUse;
  /** Whether pi-ai's own providers are reached with the server's keys, and not a developer's login. */
  readonly onServer: boolean;
}

/** Notes the requests on a host's key: the workspace's providers say so, pi-ai's own always are. */
function noter({ use, onServer }: HostParts, has: Routes["has"]): Routes["noted"] {
  return (model, { context, session }, ask) =>
    use.request(`${model.provider}/${model.id}`, session, (asked, ended) =>
      // Inside the stream, so a refusal ends it as any other failure does.
      lazyStream(model, async () => {
        if (!has(model.provider) && onServer) {
          await use.using();
        }
        return countingCutOff(ask(), { model, context, asked, ended });
      }),
    );
}

export function liveModels(base: Models, host: HostParts): LiveModels {
  let own = createModels();
  const has = (id: string): boolean => own.getProvider(id) !== undefined;
  const routes: Routes = {
    own: () => own,
    has,
    at: (id) => (has(id) ? own : base),
    noted: noter(host, has),
  };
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
