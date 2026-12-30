// Why no key can be entered, said once for the whole page (concept/settings.md#workspace).
import type { ReactNode } from "react";

export function CannotSave(): ReactNode {
  return (
    <p className="text-label text-pretty text-fg-2">
      Keys can’t be entered here: this Dipper has no sign-in, or you aren’t signed in. Whoever hosts
      Dipper can set them on the server.
    </p>
  );
}
