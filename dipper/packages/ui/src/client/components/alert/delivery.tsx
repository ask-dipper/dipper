import type { ReactNode } from "react";
import type { RoutineView } from "@dipper/core/browser";
import { Segmented } from "../segmented.tsx";

export type Channel = NonNullable<RoutineView["check"]>["channel"];

const choices = [
  { value: "inbox", label: "Inbox" },
  { value: "email", label: "Email" },
  { value: "both", label: "Both" },
] as const;

export function delivery(channel: Channel): string {
  switch (channel) {
    case "both":
      return "your inbox and email";
    case "email":
      return "your email";
    case "inbox":
      return "your inbox";
  }
}

export function Delivery({
  value,
  onChange,
}: {
  readonly value: Channel;
  readonly onChange: (value: Channel) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-3 text-label font-medium">
      Send to
      <Segmented<Channel>
        value={value}
        choices={choices}
        look="range"
        label="Send to"
        onChange={onChange}
      />
    </div>
  );
}
