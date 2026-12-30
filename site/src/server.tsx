// The build's entry: draws the page to HTML once, so it shows before any script runs and search
// engines read it as it is.
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { Website } from "./page.tsx";

export function render(): string {
  return renderToString(
    <StrictMode>
      <Website />
    </StrictMode>,
  );
}
