import type { CustomActionPreview } from "@dipper/core/browser";
import { describe, expect, it, vi } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { ActionApprovalDialog } from "./action-approval-dialog.tsx";

const PREVIEW: CustomActionPreview = {
  app: "customer-workbench",
  appTitle: "Customer Retention Workbench",
  command: "app.create",
  summary: "Creates a new dashboard app in a private draft.",
  description: "Creates an app in a draft.",
  role: "editor",
  input: { app: "q4-winback", title: "Q4 Winback Brief" },
  details: "app.create\n  app: q4-winback\n  title: Q4 Winback Brief",
  canApprove: true,
};

describe("ActionApprovalDialog", () => {
  it("shows the exact call from the start, and allows it on Allow", () => {
    const onDecision = vi.fn();
    render(<ActionApprovalDialog preview={PREVIEW} onDecision={onDecision} />);

    expect(screen.getByText("Allow this change?")).toBeDefined();
    expect(screen.getByText(/app\.create/)).toBeDefined();
    expect(screen.getByText(/Q4 Winback Brief/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(onDecision).toHaveBeenCalledWith(true);
  });

  it("can't be allowed by someone without the role it needs", () => {
    const onDecision = vi.fn();
    render(
      <ActionApprovalDialog
        preview={{
          ...PREVIEW,
          canApprove: false,
          reason: "This action requires the editor role; you are signed in as a viewer.",
        }}
        onDecision={onDecision}
      />,
    );

    expect(screen.getByRole("alert").textContent).toContain("requires the editor role");
    const approveBtn = screen.getByRole("button", { name: "Allow" });
    expect(approveBtn.hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    expect(onDecision).toHaveBeenCalledWith(false);
  });
});
