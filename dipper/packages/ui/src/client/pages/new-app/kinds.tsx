// The kinds of app on the New app page, with the icon and color each has there.
import type { TemplateSummary } from "@dipper/core/browser";
import {
  AppWindowIcon,
  GitForkIcon,
  LayoutGridIcon,
  NotebookPenIcon,
  PresentationIcon,
  SheetIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";

export type Kind = TemplateSummary["kind"];

interface Look {
  readonly label: string;
  readonly icon: LucideIcon;
  /** The class that colors the icon. */
  readonly ink: string;
}

export const KINDS: Readonly<Record<Kind, Look>> = {
  dashboard: { label: "Dashboard", icon: LayoutGridIcon, ink: "text-look-sky" },
  spreadsheet: { label: "Spreadsheet", icon: SheetIcon, ink: "text-look-sage" },
  notebook: { label: "Notebook", icon: NotebookPenIcon, ink: "text-look-honey" },
  tree: { label: "Driver tree", icon: GitForkIcon, ink: "text-look-plum" },
  custom: { label: "Custom app", icon: AppWindowIcon, ink: "text-look-teal" },
  slides: { label: "Slides", icon: PresentationIcon, ink: "text-look-lavender" },
};

export function KindLine({ kind }: { readonly kind: Kind }): ReactNode {
  const { icon: Icon, label, ink } = KINDS[kind];
  return (
    <span className="inline-flex items-center gap-1.5 text-caption text-fg-2">
      <Icon aria-hidden="true" className={cn("size-3.5", ink)} />
      {label}
    </span>
  );
}
