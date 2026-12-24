import { Ellipsis, Search, UserPlus } from "lucide-react";
import { useState } from "react";
import { domains, people, type Person } from "@/data/workspace";
import { Avatar, Button, Card, Pill } from "@/ui/primitives";
import { PanelHeader, Row, Section, Tag } from "./parts";

type Filter = "all" | "admins" | "developers" | "editors" | "viewers" | "domain";
const filters: [Filter, string, (p: Person) => boolean][] = [
  ["all", "All", () => true],
  ["admins", "Admins", (p) => Boolean(p.admin)],
  ["developers", "Developers", (p) => p.role === "developer"],
  ["editors", "Editors", (p) => p.role === "editor"],
  ["viewers", "Viewers", (p) => p.role === "viewer"],
  ["domain", "Joined by domain", (p) => Boolean(p.byDomain)],
];

const roleLabel = { viewer: "Viewer", editor: "Editor", developer: "Developer" } as const;

function PersonRow({ p }: { p: Person }) {
  return (
    <li className="grid grid-cols-[minmax(0,1.4fr)_150px_minmax(0,1.3fr)_90px_36px] items-center gap-4 px-5 py-3">
      <span className="flex min-w-0 items-center gap-3">
        <Avatar initials={p.initials} size={32} />
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-2 text-[13.5px] font-medium text-fg">
            {p.name}
            {p.byDomain && <Tag tone="warn">Joined by domain</Tag>}
            {p.invited && <Tag>Invited</Tag>}
          </span>
          <span className="truncate text-[12.5px] text-fg-3">{p.email}</span>
        </span>
      </span>
      <span className="flex items-center gap-1.5 text-[13px] text-fg-2">
        {roleLabel[p.role]}
        {p.admin && <Tag tone="accent">Admin</Tag>}
      </span>
      <span className="flex flex-wrap gap-1">
        {p.groups.length ? p.groups.map((g) => <Tag key={g}>{g}</Tag>) : <span className="text-[12.5px] text-fg-3">No groups yet</span>}
      </span>
      <span className="text-[12.5px] text-fg-3">{p.lastSeen}</span>
      <Button variant="ghost" size="iconSm" aria-label={`Edit ${p.name}`}>
        <Ellipsis />
      </Button>
    </li>
  );
}

/** Everyone who can sign in, from access.yaml. Each change commits like a publish. */
export function PeoplePanel({ filter: initial = "all" }: { filter?: Filter }) {
  const [filter, setFilter] = useState<Filter>(initial);
  const test = filters.find(([k]) => k === filter)?.[2] ?? (() => true);
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="People"
        intro="Who can sign in, their role, and the groups that decide what data, apps, and hubs they see."
        action={
          <Button variant="primary">
            <UserPlus /> Invite people
          </Button>
        }
      />
      <Section title="Joining by domain" aside={<Button size="sm">Edit</Button>}>
        <Row label="Allowed domains" hint="People at these domains can join without an invite.">
          {domains.map((d) => (
            <Tag key={d}>{d}</Tag>
          ))}
          <span className="text-fg-3">join as viewers with no groups, and see only Workspace apps.</span>
        </Row>
      </Section>
      <div className="flex items-center gap-3">
        <label className="flex h-9 w-[280px] items-center gap-2 rounded-control border border-line bg-card px-3 text-fg-3">
          <Search className="size-4" />
          <input placeholder="Search people" className="flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-3" />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {filters.map(([key, label, t]) => (
            <Pill key={key} selected={filter === key} onClick={() => setFilter(key)}>
              {label} <span className="font-normal text-fg-3 tabular-nums">{people.filter(t).length}</span>
            </Pill>
          ))}
        </div>
      </div>
      <Card className="overflow-hidden">
        <div className="grid grid-cols-[minmax(0,1.4fr)_150px_minmax(0,1.3fr)_90px_36px] gap-4 border-b border-line px-5 py-2.5 text-[12px] font-medium text-fg-3">
          <span>Person</span>
          <span>Role</span>
          <span>Groups</span>
          <span>Last seen</span>
          <span />
        </div>
        <ul className="divide-y divide-line">
          {people.filter(test).map((p) => (
            <PersonRow key={p.email} p={p} />
          ))}
        </ul>
      </Card>
    </div>
  );
}
