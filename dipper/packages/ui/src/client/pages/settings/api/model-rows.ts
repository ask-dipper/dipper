// What a model picker lists: each provider that can be asked with its models, narrowed by what the
// person typed, then the providers that still need a key.
import type { AiModel, AiModelList, AiProvider } from "@dipper/core/browser";
import type { Load } from "../../../data/load.ts";
import { isReady } from "./names.ts";

/** How many of a provider's models show before "Show all", and at most while searching. */
const FEW = 8;
const MOST = 100;

export interface ModelGroup {
  readonly provider: AiProvider;
  readonly loading: boolean;
  /** Why the provider gave no list. */
  readonly problem: string | undefined;
  readonly models: readonly AiModel[];
  /** How many more there are. */
  readonly hidden: number;
}

export type ModelLists = ReadonlyMap<string, Load<AiModelList>>;

const wordsOf = (typed: string): string[] => typed.trim().toLowerCase().split(/\s+/u);

function matches(text: string, words: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
}

function problemOf(load: Load<AiModelList>): string | undefined {
  if (load.state === "failed") {
    return load.message;
  }
  return load.state === "loaded" ? load.value.problem : undefined;
}

/** The providers that can be asked, each with the models that match. */
export function modelGroups(
  providers: readonly AiProvider[],
  lists: ModelLists,
  typed: string,
  all: ReadonlySet<string>,
): ModelGroup[] {
  const words = wordsOf(typed);
  const searching = typed.trim() !== "";
  return providers.filter(isReady).map((provider) => {
    const load = lists.get(provider.id) ?? { state: "loading" };
    const offered = load.state === "loaded" ? load.value.models : [];
    const found = offered.filter(({ name, model }) =>
      matches(`${provider.name} ${name} ${model}`, words),
    );
    const limit = searching || all.has(provider.id) ? MOST : FEW;
    // A list one or two over the limit shows whole, since "Show all" would take a line itself.
    const models = found.length <= limit + 2 ? found : found.slice(0, limit);
    return {
      provider,
      loading: load.state === "loading",
      problem: problemOf(load),
      models,
      hidden: found.length - models.length,
    };
  });
}

/** The providers a key can be added for, which match what was typed. */
export const withoutKey = (providers: readonly AiProvider[], typed: string): AiProvider[] =>
  providers.filter((provider) => !isReady(provider) && matches(provider.name, wordsOf(typed)));

/** A model the person named, which its provider's list doesn't have. */
export function namedModel(provider: AiProvider, typed: string): AiModel | undefined {
  const name = typed.trim();
  if (name === "" || /\s/u.test(name)) {
    return undefined;
  }
  const own = `${provider.id}/`;
  return {
    model: name.startsWith(own) ? name : `${own}${name}`,
    name: name.startsWith(own) ? name.slice(own.length) : name,
    contextWindow: null,
    maxOutput: null,
    images: null,
    reasoning: null,
    price: null,
    known: false,
  };
}
