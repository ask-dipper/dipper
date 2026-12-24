// Jev, TypeSafe's yes or no model: what it does here, and the TypeSafe key it answers with.
import { TYPESAFE, TYPESAFE_ORIGIN, type AiKeyStatus } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Section } from "../parts.tsx";
import { KeyRow } from "./key-row.tsx";
import { hostOf, TYPESAFE_KEYS_URL } from "./names.ts";
import type { AiProps } from "./page-state.ts";

/** What changes once the TypeSafe key is gone. */
const losingText = ({ hostKeyBehind }: AiKeyStatus): string =>
  hostKeyBehind === true
    ? "Dipper goes back to your host’s key."
    : "Every question goes to the regular model, and Dipper asks before each change.";

export function JevSection(props: AiProps): ReactNode {
  return (
    <Section title="Jev">
      <p className="px-5 pt-3.5 text-[13.5px] text-pretty text-fg-2">
        Optional. Jev, TypeSafe’s yes or no model, tells Dipper which questions are simple enough
        for the fast model, and which changes a person already asked for, so it needn’t ask again.
      </p>
      <ul>
        <KeyRow
          {...props}
          to={{
            provider: TYPESAFE,
            name: "TypeSafe",
            baseUrl: TYPESAFE_ORIGIN,
            keysUrl: TYPESAFE_KEYS_URL,
          }}
          status={props.settings.typesafe}
          about={hostOf(TYPESAFE_ORIGIN)}
          losing={losingText(props.settings.typesafe)}
        />
      </ul>
    </Section>
  );
}
