// A custom app's error sent to the chat (concept/custom-apps.md) stays apart from the person's words.
import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { HistoryItem } from "@dipper/agent/browser";
import { errorMessage } from "../custom-app/error-message.ts";
import { PersonBubble } from "./messages.tsx";
import { EMPTY_VIEW } from "./state.ts";
import { rowsOf } from "./rows.ts";

it("names the app whose error was sent, and keeps the error out of the person's words", () => {
  const { text, appError } = errorMessage({ title: "CRM", failed: "runtime", message: "Boom" });
  if (appError === undefined) {
    throw new Error("Expected the error beside the text.");
  }
  const history: HistoryItem[] = [{ type: "person", text, appError }];
  expect(rowsOf({ ...EMPTY_VIEW, history })).toContainEqual({ kind: "person", text, appError });
  const { container } = render(<PersonBubble appError={appError}>{text}</PersonBubble>);
  expect(screen.getByText("Error from CRM")).toBeDefined();
  expect(container.textContent).not.toContain("Boom");
});

it("cuts a very long error so that it still sends", () => {
  const { appError } = errorMessage({ title: "CRM", failed: "build", message: "x".repeat(50_000) });
  expect(appError?.message).toHaveLength(8000);
});
