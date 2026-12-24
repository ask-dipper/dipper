// Tests that a tab's own schedule is added and taken out without touching the rest of client.yaml.
import { expect, test } from "bun:test";
import { withCadence, withoutScheduleBlock, withOwnSchedule } from "./client-yaml.ts";

const REFRESH = "sources.google_sheets.plans.tables.lines.schedule.refresh";

const clientYaml = (tab: string) => `client: acme
sources:
    google_sheets:
        plans:
            schedule: {refresh: daily,   at: "05:00"}   # odd spacing
            note: a sentence that runs on well past the eighty columns the YAML library would wrap it at
            tables:
                lines: ${tab}
                other: {tab_id: 2}
`;

test.each([
  ["an empty tab", "{}"],
  ["an inline tab", "{tab_id: 1}  # the first"],
  ["a block", "\n                    tab_id: 1  # the first"],
])("Undoing the schedule of %s puts back every character.", (_, tab) => {
  const before = clientYaml(tab);
  const changed = withCadence(withOwnSchedule(before, REFRESH), REFRESH, "hourly");
  expect(changed).toContain("hourly");
  expect(withoutScheduleBlock(changed, REFRESH)).toBe(before);
});
