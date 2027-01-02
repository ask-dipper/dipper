// A change to the company's slide themes and layouts, which every admin's page may be changing.
import type { WorkspaceSlideLibrary } from "@dipper/core/browser";

/** Makes the change to the newest library, which may hold more than this page has read. */
export type BrandChange = (now: WorkspaceSlideLibrary) => WorkspaceSlideLibrary;

/** Saves the change, and settles with the library as it is then, or nothing if it was refused. */
export type ChangeBrand = (change: BrandChange) => Promise<WorkspaceSlideLibrary | undefined>;
