import { describe, expect, it } from "bun:test";
import { activityLines, workingText } from "./steps.ts";

const step = (tool: string, ok: boolean | undefined = true) => ({ callId: tool, tool, ok });

describe("activityLines", () => {
  it("joins steps that did the same thing, in the order they first ran", () => {
    const lines = activityLines([
      step("query.run"),
      step("command.list"),
      step("query.run"),
      step("command.describe"),
      step("query.run"),
    ]);
    expect(lines).toEqual([
      "Queried the data · 3 times",
      "Checked which commands it can use · twice",
    ]);
  });

  it("counts the steps that didn't work, without the word failed", () => {
    expect(activityLines([step("skill.get", false)])).toEqual([
      "Read a skill's steps · didn't work",
    ]);
    expect(activityLines([step("query.run"), step("query.run", false)])).toEqual([
      "Queried the data · twice, 1 didn't work",
    ]);
  });

  it("says a draft changed for any command that changes one", () => {
    expect(activityLines([step("app.edit"), step("app.component.add")])).toEqual([
      "Changed an app's draft · twice",
    ]);
  });

  it("says a cube's file was read, and a draft of it saved", () => {
    expect(activityLines([step("cube.get"), step("cube.edit")])).toEqual([
      "Read a cube's file",
      "Saved a draft of a cube's file",
    ]);
  });

  it("says a dbt model's files were read, and a draft of them saved", () => {
    expect(activityLines([step("dbt.get"), step("dbt.edit")])).toEqual([
      "Read a dbt model's files",
      "Saved a draft of a dbt model's files",
    ]);
    expect(workingText("dbt.get")).toBe("Reading a dbt model's files…");
    expect(workingText("dbt.edit")).toBe("Saving a draft of a dbt model's files…");
  });

  it("says that it asked once about several changes, which are made only after a yes", () => {
    expect(activityLines([step("publish_cube_drafts")])).toEqual(["Asked to make several changes"]);
    expect(workingText("publish_cube_drafts")).toBe("Asking to make several changes…");
    expect(activityLines([step("ask_together")])).toEqual(["Asked to make several changes"]);
    expect(workingText("ask_together")).toBe("Asking to make several changes…");
  });

  it("says each step of a history trim in plain words", () => {
    expect(
      activityLines([
        step("load.history.trim.preview"),
        step("load.history.trim.apply"),
        step("load.history.trim.status"),
        step("load.history.trim.rebuild"),
      ]),
    ).toEqual([
      "Previewed a history trim",
      "Started trimming older history",
      "Checked a history trim",
      "Started the reporting build",
    ]);
    expect(workingText("load.history.trim.apply")).toBe("Starting to trim older history…");
  });

  it("names a command it has no words for, so nothing is hidden", () => {
    expect(activityLines([step("retired.tool")])).toEqual(["Ran retired.tool"]);
  });

  it("says each routine step in plain words", () => {
    expect(
      activityLines([
        step("routine.create"),
        step("routine.pause"),
        step("routine.run"),
        step("routine.grant.revoke"),
      ]),
    ).toEqual([
      "Made a routine",
      "Paused a routine",
      "Ran a routine",
      "Revoked a routine permission",
    ]);
    expect(workingText("routine.create")).toBe("Making a routine…");
    expect(workingText("routine.run")).toBe("Running a routine…");
    expect(workingText("routine.grant.revoke")).toBe("Revoking a routine permission…");
  });
});

describe("workingText", () => {
  it("says what the agent is doing now", () => {
    expect(workingText("query.run")).toBe("Querying the data…");
    expect(workingText("retired.tool")).toBe("Running retired.tool…");
  });
});
