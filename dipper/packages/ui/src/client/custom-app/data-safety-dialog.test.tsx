import { LEVELS, type Level } from "@dipper/wording";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { ReactNode } from "react";
import { CRM_APP, CRM_PACKAGE } from "../../../stories/sample-custom-app.ts";
import { LevelProvider } from "../wording/level.tsx";
import { DataSafetyDialog } from "./data-safety-dialog.tsx";

afterEach(cleanup);

function dialog(level: Level, open = true, tables = CRM_PACKAGE.tables): ReactNode {
  const { custom } = CRM_APP;
  if (custom === undefined) {
    throw new TypeError("The sample app must be a custom app.");
  }
  return (
    <LevelProvider value={level}>
      <DataSafetyDialog
        {...{ open, custom }}
        onClose={() => undefined}
        title={CRM_APP.title}
        tables={tables}
      />
    </LevelProvider>
  );
}

const words = (): string => screen.getByRole("dialog").textContent;

describe("DataSafetyDialog", () => {
  it("says it in everyday words to someone who isn't technical", () => {
    render(dialog("plain"));
    expect(words()).toContain("This app can only show and do what you’re allowed to.");
    expect(words()).toContain("Editors can edit");
    expect(words()).toContain("Create an app");
    expect(words()).not.toMatch(/src\/App\.tsx|runtime|sandbox|scopes|app\.create/i);
  });

  it("keeps the full working words for a data engineer", () => {
    render(dialog("engineer"));
    expect(words()).toContain("Runtime v1 · entry src/App.tsx. Every read and action is enforced");
    expect(words()).toContain("write: editors");
    expect(words()).toContain("app.create");
  });

  it.each(LEVELS.map(({ id }) => id))("says what the app can't do without asking, at %s", (id) => {
    render(dialog(id));
    expect(words()).toMatch(/can’t reach the internet|external network blocked/);
    expect(words()).toMatch(/asks you before it changes|always require confirmation/);
  });

  it("switches to the other words while it is open, and back to the person's own after", () => {
    const { rerender } = render(dialog("plain"));
    fireEvent.click(screen.getByRole("button", { name: "Show technical details" }));
    expect(words()).toContain("src/App.tsx");
    fireEvent.click(screen.getByRole("button", { name: "Show plain words" }));
    expect(words()).not.toContain("src/App.tsx");
    fireEvent.click(screen.getByRole("button", { name: "Show technical details" }));
    rerender(dialog("plain", false));
    rerender(dialog("plain"));
    expect(words()).not.toContain("src/App.tsx");
  });

  it("never says the app saves nothing while its tables are still loading", () => {
    render(dialog("plain", true, []));
    expect(words()).toContain("notes");
    expect(words()).not.toContain("It doesn’t save anything people share.");
  });

  it("offers a data engineer the plain words", () => {
    render(dialog("engineer"));
    fireEvent.click(screen.getByRole("button", { name: "Show plain words" }));
    expect(words()).toContain("This app can only show and do what you’re allowed to.");
  });
});
