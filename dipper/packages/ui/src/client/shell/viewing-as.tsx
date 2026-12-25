// A strip above the top bar, only when the web server runs on a developer's machine: a picker of
// the people in access.yaml, each with their role, to view as anyone. The server keeps the choice
// in a cookie. Adding ?bar=off to the address hides the strip, to see the page as that person sees
// it, and ?bar=on shows it again. The browser remembers which.
import type { ReactNode } from "react";
import type { Session } from "../api.ts";
import { Choice } from "../inputs/fields.tsx";
import { ROLE_NAMES } from "../data/person.ts";
import { readKept, writeKept } from "../browser/stored.ts";

/** Whether the developer hid the strip: what the address says, or else what the browser kept. */
function hidden(): boolean {
  const asked = new URL(window.location.href).searchParams.get("bar");
  if (asked !== "off" && asked !== "on") {
    return readKept("dipper.bar") === "off";
  }
  if (readKept("dipper.bar") !== asked) {
    writeKept("dipper.bar", asked);
  }
  return asked === "off";
}

/**
 * Whether the strip is drawn: on a developer's machine, unless they hid it. It stays while nobody
 * is picked, since it is the only way to pick someone.
 */
export function stripShown(session: Session): boolean {
  return session.people.length > 0 && (session.current === null || !hidden());
}

/** A person as the picker lists them: "maya@acme.com · Editor, admin". */
function option({ email, role, admin, support }: Session["people"][number]) {
  const flags = [ROLE_NAMES[role], admin ? "admin" : "", support === true ? "support" : ""];
  return { value: email, label: `${email} · ${flags.filter(Boolean).join(", ")}` };
}

/** Reloads the page as another person, keeping its path and input values. */
function viewAs(email: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set("as", email);
  window.location.assign(url);
}

export function ViewingAs({ session }: { readonly session: Session }): ReactNode {
  if (!stripShown(session)) {
    return null;
  }
  const nobody = session.current === null ? [{ value: "", label: "Pick a person" }] : [];
  return (
    <aside
      aria-label="Local development"
      className="flex h-10 items-center justify-end gap-2 border-b bg-sunken px-4 text-caption text-fg-2"
    >
      <span>Local development</span>
      <label className="flex items-center gap-2">
        Viewing as
        <Choice
          label="Viewing as"
          value={session.current ?? ""}
          options={[...nobody, ...session.people.map(option)]}
          onChange={viewAs}
        />
      </label>
    </aside>
  );
}
