// Catches a crash while drawing what's inside, so one broken tile shows its own error and the
// rest of the page keeps working (concept/interface.md#shared-states).
import { Component, type ReactNode } from "react";

interface BoundaryProps {
  /** What to show in place of the crashed children. `retry` draws them again from scratch. */
  readonly fallback: (retry: () => void) => ReactNode;
  readonly children: ReactNode;
}

/** React only catches render errors in a class component. */
export class Boundary extends Component<BoundaryProps, { readonly crashed: boolean }> {
  override state = { crashed: false };

  static getDerivedStateFromError(): { readonly crashed: boolean } {
    return { crashed: true };
  }

  readonly retry = (): void => {
    this.setState({ crashed: false });
  };

  override render(): ReactNode {
    return this.state.crashed ? this.props.fallback(this.retry) : this.props.children;
  }
}
