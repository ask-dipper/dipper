import type { UsageLimitsInput } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleAi } from "../../../../stories/sample-ai.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { UsageSection } from "./usage.tsx";

it("sets one person's limit in their row, and gives the focus back", async () => {
  const saved: UsageLimitsInput[] = [];
  const sample = sampleApi(sampleAi());
  const api = {
    ...sample,
    setUsageLimits: async (change: UsageLimitsInput) => {
      saved.push(change);
      return sample.setUsageLimits(change);
    },
  };
  render(<UsageSection api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Limit for maya@acme\.com: \$20/u }));
  const field = screen.getByLabelText("Limit for maya@acme.com, dollars a month");
  fireEvent.change(field, { target: { value: "20" } });
  expect(screen.getByText("That is already spent, so they stop now.")).toBeTruthy();
  fireEvent.change(field, { target: { value: "75" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const button = await screen.findByRole("button", { name: /^Limit for maya@acme\.com: \$75/u });
  await waitFor(() => {
    expect(document.activeElement).toBe(button);
  });
  expect(saved).toEqual([{ people: [{ email: "maya@acme.com", usd: 75 }] }]);
});
