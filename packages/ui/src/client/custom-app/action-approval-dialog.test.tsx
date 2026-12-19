import { describe, expect, it, vi } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { ActionApprovalDialog } from "./action-approval-dialog.tsx";

describe("ActionApprovalDialog", () => {
  it("shows exact command and inputs and approves when editor clicks Approve & run", () => {
    const onDecision = vi.fn();
    render(
      <ActionApprovalDialog
        preview={{
          app: "customer-workbench",
          appTitle: "Customer Retention Workbench",
          command: "app.create",
          summary: "Creates a new dashboard app in a private draft.",
          description: "Creates an app in a draft.",
          role: "editor",
          input: { app: "q4-winback", title: "Q4 Winback Brief" },
          canApprove: true,
        }}
        onDecision={onDecision}
      />,
    );

    expect(screen.getByText("Confirm Dipper action")).toBeDefined();
    expect(screen.getByText("app.create")).toBeDefined();
    expect(screen.getByText(/Q4 Winback Brief/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Approve & run/i }));
    expect(onDecision).toHaveBeenCalledWith(true);
  });

  it("blocks approval and disables Approve & run when viewer lacks the required role", () => {
    const onDecision = vi.fn();
    render(
      <ActionApprovalDialog
        preview={{
          app: "customer-workbench",
          appTitle: "Customer Retention Workbench",
          command: "app.create",
          summary: "Creates a new dashboard app in a private draft.",
          description: "Creates an app in a draft.",
          role: "editor",
          input: { app: "q4-winback", title: "Q4 Winback Brief" },
          canApprove: false,
          reason: "This action requires the editor role; you are signed in as a viewer.",
        }}
        onDecision={onDecision}
      />,
    );

    expect(screen.getByRole("alert").textContent).toContain("requires the editor role");
    const approveBtn = screen.getByRole("button", { name: /Approve & run/i });
    expect(approveBtn.hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    expect(onDecision).toHaveBeenCalledWith(false);
  });
});
