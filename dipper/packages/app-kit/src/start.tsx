// Starts any custom code in its frame: listens to the page, and tells it of errors.
import { Component, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { connect, reportError } from "./frame.ts";
import { loaded } from "./loading.ts";
import { plainError } from "./plain-errors.ts";

/** A crash in the code shows over its frame, which the page draws. */
export class Guard extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    reportError(plainError(error));
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

const WRAPPERS: readonly unknown[] = ["react.memo", "react.forward_ref", "react.lazy"].map((name) =>
  Symbol.for(name),
);

/** A function or class, or what memo, forwardRef, or lazy makes of one. */
function isComponent<Props>(value: unknown): value is ComponentType<Props> {
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      "$$typeof" in value &&
      WRAPPERS.includes(value.$$typeof))
  );
}

/** Draws the component the code exports, as `draw` places it. */
export function start<Props>(body: unknown, draw: (body: ComponentType<Props>) => ReactNode): void {
  const root = document.getElementById("root");
  if (root === null) {
    return;
  }
  loaded();
  connect();
  if (isComponent<Props>(body)) {
    createRoot(root).render(draw(body));
  } else {
    reportError(
      "The code's default export isn't a React component. Export a function that draws it.",
    );
  }
}
