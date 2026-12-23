import type { ReactNode } from "react";

/** What the page knows about one component, as its kind's file gives it. */
export interface Drawing {
  /** The component in its frame, with its own loading, empty, and failed states. */
  readonly view: ReactNode;
  /** A short tile, such as a KPI, whose states fit on two lines. */
  readonly compact?: boolean;
  /** The height it is given in a chat answer, as a class. Left out, it is as tall as what it holds. */
  readonly answerHeight?: string;
}
