import type { Meta, StoryObj } from "@storybook/react-vite";
import { DateFilter } from "./DateFilter";
import type { Draft } from "./model";

/** Each story opens the filter on one kind of rule. Today is Fri, Nov 6, 2026. */
const meta: Meta<typeof DateFilter> = {
  title: "Dashboard/Date filter",
  component: DateFilter,
  args: { defaultOpen: true },
  decorators: [(Story) => <div className="min-h-[640px] bg-page p-8">{<Story />}</div>],
};
export default meta;
type Story = StoryObj<typeof DateFilter>;

const rule = (initial: Draft): Story => ({ args: { initial } });

/** The default: whole weeks that have ended, so a half-finished week never drags the numbers down. */
export const LastCompletedWeeks = rule({ operator: "in_last", count: 8, unit: "week", completed: true });
export const MonthToDate = rule({ operator: "in_current", unit: "month" });
export const ChosenMonths = rule({ operator: "is", unit: "month", periods: ["2026-09-01", "2026-10-01"] });
export const ChosenWeeks = rule({ operator: "is", unit: "week", periods: ["2026-10-19", "2026-10-26"] });
export const Between = rule({ operator: "between", start: "2026-09-14", end: "2026-10-09" });
export const OnOrAfter = rule({ operator: "on_or_after", date: "2026-10-01" });
/** Apply stays off until the rule is complete, and the line under the controls says what is missing. */
export const Incomplete = rule({ operator: "is", unit: "quarter", periods: [] });
export const Closed: Story = { args: { defaultOpen: false } };
