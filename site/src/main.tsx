// The browser's entry: takes over the page the build already drew, so the questions, the bird and
// the switches respond.
import "@fontsource-variable/plus-jakarta-sans";
import "./styles.css";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { Website } from "./page.tsx";

const root = document.getElementById("root");
if (root !== null) {
  hydrateRoot(
    root,
    <StrictMode>
      <Website />
    </StrictMode>,
  );
}
