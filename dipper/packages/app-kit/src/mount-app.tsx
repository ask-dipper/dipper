// Draws a custom app, which fills the page and reads its own data (concept/custom-apps.md). Apart
// from mount.tsx, so an app doesn't carry what only a component needs.
import type { ComponentType } from "react";
import { frameHolds } from "./frame.ts";
import { Guard, start } from "./start.tsx";

// Here, so it runs before the code that the compiler's entry imports next.
frameHolds("app");

export function mount(body: unknown): void {
  start(body, (App: ComponentType) => (
    <Guard>
      <App />
    </Guard>
  ));
}
