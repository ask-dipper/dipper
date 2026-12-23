// Jev, TypeSafe's yes or no model: what it does here, and the TypeSafe key it answers with.
import { TYPESAFE } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Section } from "../parts.tsx";
import { KeyRow } from "./key-row.tsx";
import { hostOf, TYPESAFE_URL } from "./names.ts";
import type { AiProps } from "./page-state.ts";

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
            baseUrl: TYPESAFE_URL,
          }}
          status={props.settings.typesafe}
          about={hostOf(TYPESAFE_URL)}
          losing="Without one, every question goes to the regular model, and Dipper asks before each change."
        />
      </ul>
    </Section>
  );
}
