import type { HomeFolder, HomeShortcut, Look } from "@dipper/core/browser";
import {
  ArrowUpRightIcon,
  ChartLineIcon,
  FolderIcon,
  GlobeIcon,
  MessageCircleIcon,
  SparklesIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { iconOf, inkOf, TINT } from "../../components/look.tsx";
import { listOf } from "../../data/load.ts";
import { titleOf, useDesk, type Desk } from "./desk.ts";
import type { Target } from "./surfaces.ts";

function appearance(
  { apps, hubs }: Desk,
  { kind, target }: Target,
): { look: Look; Icon: LucideIcon } {
  switch (kind) {
    case "chat":
      return { look: { color: "slate" }, Icon: MessageCircleIcon };
    case "metric":
      return { look: { color: "teal" }, Icon: ChartLineIcon };
    case "skill":
      return { look: { color: "honey" }, Icon: SparklesIcon };
    case "link":
      return { look: { color: "sky" }, Icon: GlobeIcon };
    case "hub": {
      const look = listOf(hubs).find((each) => each.id === target) ?? {};
      return { look, Icon: iconOf(look, true) };
    }
    case "app": {
      const look = listOf(apps).find((each) => each.id === target) ?? {};
      return { look, Icon: iconOf(look) };
    }
  }
}

export function AppIcon({
  item,
  className = "size-16",
}: {
  readonly item: Target;
  readonly className?: string;
}): ReactNode {
  const { look, Icon } = appearance(useDesk(), item);
  const color = look.color ?? "slate";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-[24%] bg-card [&>svg]:relative [&>svg]:size-[46%]",
        inkOf({ color }),
        className,
      )}
    >
      <span className={cn("absolute inset-[6%] rounded-[20%]", TINT[color])} />
      <Icon strokeWidth={2} />
      {item.kind === "link" ? (
        <span className="absolute right-[10%] bottom-[10%] flex size-[24%] items-center justify-center">
          <ArrowUpRightIcon className="size-full" />
        </span>
      ) : null}
    </span>
  );
}

function Folder({ item }: { readonly item: HomeFolder }): ReactNode {
  const { open } = useDesk();
  const opened = open?.kind === "folder" && open.id === item.id;
  if (item.inside.length === 0) {
    return (
      <span className="flex size-16 items-center justify-center rounded-[24%] bg-card text-fg-3">
        <FolderIcon aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "grid size-16 shrink-0 grid-cols-2 content-start gap-1 rounded-[24%] bg-card p-2",
        opened && "[&>*]:opacity-30",
      )}
    >
      {item.inside.slice(0, 4).map((child) => (
        <AppIcon key={child.id} item={child} className="aspect-square w-full transition-opacity" />
      ))}
    </span>
  );
}

function waiting({ attention }: Desk, item: HomeFolder | HomeShortcut): number {
  if (attention.state !== "loaded") {
    return 0;
  }
  const items = item.kind === "folder" ? item.inside : [item];
  const apps = new Set(items.filter((each) => each.kind === "app").map((each) => each.target));
  return attention.value.items.reduce((sum, row) => (apps.has(row.app) ? sum + row.count : sum), 0);
}

export function Face({ item }: { readonly item: HomeFolder | HomeShortcut }): ReactNode {
  const desk = useDesk();
  const count = waiting(desk, item);
  const kind = item.kind === "chat" ? "conversation" : item.kind;
  return (
    <span className="desk-face flex size-full flex-col items-center justify-center gap-1.5 px-1">
      <span data-face={item.id} className="relative">
        {item.kind === "folder" ? <Folder item={item} /> : <AppIcon item={item} />}
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="desk-badge absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums"
          >
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </span>
      <span className="desk-label line-clamp-2 h-8 w-full text-center text-[12.5px] leading-4 font-medium wrap-break-word text-foreground">
        {item.kind === "folder" ? item.name : titleOf(desk, item)}
        <span className="sr-only">{`${kind}${count > 0 ? `, ${String(count)} waiting` : ""}`}</span>
      </span>
    </span>
  );
}
