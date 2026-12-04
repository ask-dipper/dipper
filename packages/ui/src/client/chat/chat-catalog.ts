import { createContext, useContext } from "react";
import type { Look, SkillSummary } from "@dipper/core/browser";

/** An app or a hub the person can open, with the icon and color it wears. */
export interface Named {
  readonly id: string;
  readonly title: string;
  readonly look?: Look | undefined;
}

/** The apps and hubs the person can open, for the @ menu. */
export interface Places {
  readonly apps: readonly Named[];
  readonly hubs: readonly Named[];
}

export const NO_PLACES: Places = { apps: [], hubs: [] };

interface ChatCatalog {
  readonly places: Places;
  readonly skills: readonly SkillSummary[];
  readonly seesImages: boolean;
}

export const EMPTY_CATALOG: ChatCatalog = { places: NO_PLACES, skills: [], seesImages: false };
const Catalog = createContext(EMPTY_CATALOG);
export const ChatCatalogProvider = Catalog.Provider;
export const useChatCatalog = (): ChatCatalog => useContext(Catalog);
