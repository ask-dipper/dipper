import { Laptop, Mail, Smartphone } from "lucide-react";
import { person } from "@/data/sample";
import { Avatar, Button } from "@/ui/primitives";
import { PanelHeader, Row, Section, Segmented, Tag } from "./parts";

function GoogleMark() {
  return (
    <span aria-hidden className="flex size-5 items-center justify-center rounded-full border border-line text-[11px] font-bold text-fg">
      G
    </span>
  );
}

/** Your account: who you are, how you sign in, and Light or Dark. Role and groups are read-only. */
export function AccountPanel({ admin }: { admin: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader title="Profile" intro="Your name and how you sign in. Your role and groups are set by an admin." />
      <Section title="You">
        <Row label="Photo and name">
          <Avatar initials={person.initials} size={40} />
          <span className="flex-1 text-fg">{person.name}</span>
          <Button size="sm">Edit</Button>
        </Row>
        <Row label="Email" hint="From your sign-in. It can't be changed here.">
          {person.email}
        </Row>
        <Row label="Role and groups" hint={admin ? "You're an admin. Change these on People." : "Maya Chen, an admin, can change these."}>
          <Tag tone="accent">Editor</Tag>
          {admin && <Tag tone="accent">Admin</Tag>}
          <Tag>everyone</Tag>
          <Tag>marketing</Tag>
        </Row>
      </Section>
      <Section title="Sign-in" aside={<Button size="sm">Sign out everywhere</Button>}>
        <Row label="Methods" hint="Dipper has no passwords.">
          <GoogleMark /> Google · {person.email}
          <span className="mx-1 text-fg-3">and</span>
          <Mail className="size-4 text-fg-3" /> Email link
        </Row>
        <Row label="Signed in on">
          <span className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2">
              <Laptop className="size-4 text-fg-3" /> Chrome on Mac · this device
            </span>
            <span className="flex items-center gap-2">
              <Smartphone className="size-4 text-fg-3" /> Safari on iPhone · 2 days ago
            </span>
          </span>
        </Row>
      </Section>
      <Section title="Appearance">
        <Row label="Mode" hint="Colors and chart palettes are the workspace's, set by admins.">
          <Segmented options={["Light", "Dark", "System"]} value="System" />
        </Row>
      </Section>
    </div>
  );
}
