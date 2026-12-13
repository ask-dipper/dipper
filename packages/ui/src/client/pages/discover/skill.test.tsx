// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { onlyMe, type SkillDetail } from "@dipper/core/browser";
import { afterEach, expect, it, vi } from "vitest";
import { SkillPanel } from "./skill.tsx";
import { skillApi } from "./skill-api.ts";
const method: SkillDetail = {
  title: "Monday sales",
  description: "Read revenue",
  instructions: "Use last week",
  name: "weekly",
  kind: "personal",
  author: "sam@example.com",
  id: "skill:weekly",
  version: 4,
  enabled: true,
  pending: false,
  audience: "Only you",
  hasAccess: true,
  canRun: true,
  canCopy: true,
  canEdit: true,
  canSwitch: true,
  canReview: false,
  sharing: onlyMe(),
  inputs: [],
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("shows a live change beside the previous method before applying it to the reviewed version", async () => {
  vi.spyOn(skillApi, "get").mockResolvedValue(method);
  const save = vi.spyOn(skillApi, "edit").mockResolvedValue(method);
  render(
    <SkillPanel id={method.id} close={vi.fn()}>
      Save for later
    </SkillPanel>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Edit skill" }));
  fireEvent.change(screen.getByLabelText("Method"), {
    target: { value: "Use the last two weeks" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText("Use last week")).toBeDefined();
  expect(screen.getByText("Use the last two weeks")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(save).toHaveBeenCalledWith({
    id: method.id,
    version: 4,
    title: method.title,
    description: method.description,
    instructions: "Use the last two weeks",
    confirm: true,
  });
});
it("a reviewer has no run, copy, edit or context shortcut into an otherwise private skill", async () => {
  const { sharing, ...proposal } = method;
  vi.spyOn(skillApi, "get").mockResolvedValue({
    ...proposal,
    hasAccess: false,
    canCopy: false,
    canReview: true,
    pending: true,
    canRun: false,
    canEdit: false,
    canSwitch: false,
  });
  render(
    <SkillPanel id={method.id} close={vi.fn()}>
      Save for later
    </SkillPanel>,
  );
  expect(await screen.findByRole("button", { name: "Review for workspace" })).toBeDefined();
  expect(screen.queryByRole("button", { name: /Edit skill|Run skill|Copy privately/ })).toBeNull();
  expect(screen.queryByText("Context and references")).toBeNull();
});
