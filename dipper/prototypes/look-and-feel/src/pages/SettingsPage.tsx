import { useState } from "react";
import { approvals } from "@/data/workspace";
import { AccountPanel } from "@/settings/Account";
import { AppearancePanel } from "@/settings/Appearance";
import { ApprovalsPanel } from "@/settings/Approvals";
import { PanelHeader } from "@/settings/parts";
import { PeoplePanel } from "@/settings/People";
import { accountSections, type SectionId, workspaceSections } from "@/settings/sections";
import { SettingsNav } from "@/settings/SettingsNav";
import { TopBar } from "@/shell/TopBar";
import { Card } from "@/ui/primitives";

/** A page the spec names but this prototype hasn't designed: its title and the spec's summary. */
function NotDesigned({ id }: { id: SectionId }) {
  const [, label, , intro] = [...accountSections, ...workspaceSections].find(([s]) => s === id) ?? [id, id, null, ""];
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader title={label} intro={intro} />
      <Card className="flex h-48 items-center justify-center border border-dashed border-line text-[13.5px] text-fg-3 shadow-none">
        Not designed yet. See concept/settings.md.
      </Card>
    </div>
  );
}

function Panel({ id, admin }: { id: SectionId; admin: boolean }) {
  if (id === "profile") return <AccountPanel admin={admin} />;
  if (id === "people") return <PeoplePanel />;
  if (id === "appearance") return <AppearancePanel />;
  if (id === "approvals") return <ApprovalsPanel />;
  return <NotDesigned id={id} />;
}

export type SettingsPageProps = {
  section?: SectionId;
  /** Admins also see the Workspace half. */
  admin?: boolean;
};

/** Settings: one area, two halves, opened from the avatar menu. */
export function SettingsPage({ section = "profile", admin = true }: SettingsPageProps) {
  const [current, setCurrent] = useState<SectionId>(section);
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <TopBar />
      <main className="mx-auto grid w-full max-w-[1200px] grid-cols-[220px_minmax(0,1fr)] items-start gap-10 px-[var(--page-padding)] pt-8 pb-16">
        <div className="flex flex-col gap-5">
          <h1 className="px-2.5 text-[28px] font-bold tracking-tight text-fg">Settings</h1>
          <SettingsNav current={current} onPick={setCurrent} admin={admin} approvals={approvals.length} />
        </div>
        <div className="pt-1">
          <Panel id={current} admin={admin} />
        </div>
      </main>
    </div>
  );
}
