// The drafts of the components everyone here shares (concept/custom-components.md#sharing-one): one
// per name.
import { authoredDrafts, type Authored } from "../../drafts/authored.ts";
import { draftStorage, fits } from "../../drafts/stores.ts";
import { SharedComponentBody, type SharedComponent } from "./schema.ts";

declare module "../../drafts/stores.ts" {
  interface DraftBodies {
    component: SharedComponentBody;
  }
}

const isBody = fits(SharedComponentBody);

export const componentDrafts: Authored<SharedComponent> = authoredDrafts(
  { ...draftStorage("component", "component-drafts", isBody), command: "app.component.share" },
  isBody,
);
