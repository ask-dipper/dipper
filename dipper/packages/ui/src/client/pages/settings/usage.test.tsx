import type { UsageLimitsInput } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { AI_SETTINGS, sampleAi, USAGE } from "../../../../stories/sample-ai.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { ApiError } from "../../api.ts";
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

it("says what a cleared limit goes back to, and warns when that is already spent", async () => {
  render(<UsageSection api={sampleApi(sampleAi())} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Limit for sam@acme\.com: \$40/u }));
  const field = screen.getByLabelText("Limit for sam@acme.com, dollars a month");
  expect(field.getAttribute("placeholder")).toBe("20");
  expect(screen.getByText("Leave blank to use everyone’s limit.")).toBeTruthy();
  fireEvent.change(field, { target: { value: "" } });
  expect(
    screen.getByText("Everyone’s limit of $20.00 is already spent, so they stop now."),
  ).toBeTruthy();
  fireEvent.submit(field);
  expect(await screen.findByText("sam@acme.com is back on everyone’s limit, $20.00.")).toBeTruthy();
});

it("calls a cleared limit no limit where everyone has none", async () => {
  const usage = { ...USAGE, perPersonUsd: null };
  render(<UsageSection api={sampleApi(sampleAi(AI_SETTINGS, usage))} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Limit for sam@acme\.com: \$40/u }));
  const field = screen.getByLabelText("Limit for sam@acme.com, dollars a month");
  expect(field.getAttribute("placeholder")).toBe("No limit");
  fireEvent.change(field, { target: { value: "" } });
  fireEvent.submit(field);
  expect(await screen.findByText("sam@acme.com has no limit now.")).toBeTruthy();
});

it("stays open on Escape while a limit saves, so a failed save is still said", async () => {
  const saving = Promise.withResolvers<never>();
  render(
    <UsageSection api={{ ...sampleApi(sampleAi()), setUsageLimits: async () => saving.promise }} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^Limit for maya@acme\.com: \$20/u }));
  const field = screen.getByLabelText("Limit for maya@acme.com, dollars a month");
  fireEvent.change(field, { target: { value: "75" } });
  fireEvent.submit(field);
  await screen.findByRole("button", { name: "Saving…" });
  fireEvent.keyDown(field, { key: "Escape" });
  saving.reject(new ApiError("The limit didn’t save."));
  expect(await screen.findByText(/The limit didn’t save/u)).toBeTruthy();
  expect(screen.getByDisplayValue("75")).toBe(field);
});
