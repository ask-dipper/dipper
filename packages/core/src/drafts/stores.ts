// Each kind declares the body it keeps under its noun in DraftBodies.
import type { IsBody } from "./file.ts";
import type { Store } from "./store.ts";

export type DraftStores<K extends keyof DraftBodies = keyof DraftBodies> = {
  [P in K]?: Store<DraftBodies[P]>;
};
export type OpenStore = <B>(folder: string, isBody: IsBody<B>) => Store<B>;

interface DraftStorage<K extends keyof DraftBodies> {
  readonly noun: K;
  readonly store: (context: {
    readonly draftStores?: DraftStores<K>;
  }) => Store<DraftBodies[K]> | undefined;
  readonly openStore: (stores: DraftStores<K>, open: OpenStore) => void;
}

/** Keep the noun, its store type, and the directory holding existing drafts together. */
export function draftStorage<K extends keyof DraftBodies>(
  noun: K,
  folder: string,
  isBody: IsBody<DraftBodies[K]>,
): DraftStorage<K> {
  return {
    noun,
    store: (context) => context.draftStores?.[noun],
    openStore: (stores, open) => {
      stores[noun] = open(folder, isBody);
    },
  };
}
