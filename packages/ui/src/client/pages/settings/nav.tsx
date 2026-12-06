// Settings' left list (concept/interface.md, "Metrics page and settings"): Your account for
// everyone and Workspace for admins. Pages that aren't built yet stay out of the list.
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Link } from "../../navigation/router.tsx";

export interface SectionLink {
  /** The part of the address after /settings/. */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly half: "account" | "workspace";
}

interface GroupProps {
  readonly title: string;
  readonly sections: readonly SectionLink[];
  readonly current: string | undefined;
}

function Group({ title, sections, current }: GroupProps): ReactNode {
  if (sections.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-0.5">
      <p className="mb-1 px-2.5 text-[12px] font-semibold text-fg-3">{title}</p>
      {sections.map(({ id, label, icon: Icon }) => (
        <Link
          key={id}
          href={`/settings/${id}`}
          aria-current={id === current ? "page" : undefined}
          className={cn(
            "flex h-9 items-center gap-2.5 rounded-control px-2.5 text-[13.5px] transition-colors",
            id === current
              ? "bg-selected font-semibold text-foreground"
              : "text-fg-2 hover:bg-hover hover:text-foreground",
          )}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          {label}
        </Link>
      ))}
    </div>
  );
}

interface SettingsNavProps {
  readonly sections: readonly SectionLink[];
  readonly current: string | undefined;
}

export function SettingsNav({ sections, current }: SettingsNavProps): ReactNode {
  const half = (which: SectionLink["half"]) => sections.filter((section) => section.half === which);
  return (
    <nav aria-label="Settings" className="flex flex-col gap-6">
      <Group title="Your account" sections={half("account")} current={current} />
      <Group title="Workspace" sections={half("workspace")} current={current} />
    </nav>
  );
}
