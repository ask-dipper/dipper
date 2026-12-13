import { createContext, useContext } from "react";
import { lookOf, type AppSummary, type Look, type SkillSummary } from "@dipper/core/browser";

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
  readonly notes?: readonly Named[];
  readonly objects?: readonly Named[];
}

export const NO_PLACES: Places = { apps: [], hubs: [] };

type Shown = Pick<AppSummary, "id" | "title" | "icon" | "color">;

/** The @ menu shows the same names, icons and colors as the cards on Home. */
export function placesOf(apps: readonly Shown[], hubs: readonly Shown[]): Places {
  const named = ({ id, title, icon, color }: Shown): Named => ({
    id,
    title,
    look: lookOf({ icon, color }),
  });
  return { apps: apps.map(named), hubs: hubs.map(named) };
}

export type ReadMentions = (signal: AbortSignal) => Promise<Pick<Places, "notes" | "objects">>;

interface ChatCatalog {
  readonly mentions?: ReadMentions | undefined;
  readonly places: Places;
  readonly skills: readonly SkillSummary[];
  readonly seesImages: boolean;
}

export const EMPTY_CATALOG: ChatCatalog = { places: NO_PLACES, skills: [], seesImages: false };
const Catalog = createContext(EMPTY_CATALOG);
export const ChatCatalogProvider = Catalog.Provider;
export const useChatCatalog = (): ChatCatalog => useContext(Catalog);
