// Jev, TypeSafe's yes or no decision model: what it does here, and its key.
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
        Jev answers quick yes or no questions for Dipper: whether a question is simple enough for
        the fast model, and whether a change is one the person already asked for, so Dipper needn’t
        ask again.
      </p>
      <ul>
        <KeyRow
          {...props}
          to={{
            provider: TYPESAFE,
            name: "Jev",
            baseUrl: TYPESAFE_URL,
          }}
          status={props.settings.typesafe}
          title="TypeSafe"
          about={hostOf(TYPESAFE_URL)}
          losing="Without one, every question goes to the regular model, and Dipper asks before each change."
        />
      </ul>
    </Section>
  );
}
