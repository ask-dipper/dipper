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
  emailOff,
  onChange,
}: {
  readonly value: Channel;
  /** Why email can't be picked, on a Dipper with none set up. */
  readonly emailOff?: string | undefined;
  readonly onChange: (value: Channel) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1.5 text-label font-medium">
      <div className="flex flex-wrap items-center gap-3">
        Send to
        <Segmented<Channel>
          value={value}
          choices={choices.map((choice) =>
            choice.value === "inbox" ? choice : { ...choice, off: emailOff },
          )}
          look="range"
          label="Send to"
          onChange={onChange}
        />
      </div>
      {emailOff === undefined ? null : (
        <p className="text-caption font-normal text-fg-3">{emailOff}</p>
      )}
    </div>
  );
}
