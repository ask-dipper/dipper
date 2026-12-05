// What a cube's draft shows once opened on the Data page (concept/interface.md#drafts-in-the-app),
// beside a segment's card from the chat: a dimension shows what it reads and who sees it, and who
// sees the cube shows who sees each metric and dimension now and after, and what stops showing.
import type {
  AudiencePreviewResult,
  CubeEditPreviewResult,
  KeptDimensionDraft,
} from "@dipper/core/browser";
import type { ReactNode } from "react";

/** Groups as people read them: everyone as Everyone, and none as Nobody. */
function groupsText(groups: readonly string[]): string {
  if (groups.length === 0) {
    return "Nobody";
  }
  return groups.map((group) => (group === "everyone" ? "Everyone" : group)).join(", ");
}

/** Labelled lines of what the author wrote, in the sunken box a draft's card uses. */
function Definition({ lines }: { lines: readonly (readonly [string, string])[] }): ReactNode {
  return (
    <dl className="flex flex-col gap-2 rounded bg-sunken px-3 py-2.5">
      {lines.map(([label, text]) => (
        <div key={label} className="flex flex-col gap-0.5">
          <dt className="text-[11.5px] font-medium text-fg-3">{label}</dt>
          <dd className="text-[13px] leading-snug break-words text-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A dimension's draft: its title and meaning, the column or SQL it reads, and who sees it. */
export function DimensionDraftView({ kept }: { kept: KeptDimensionDraft }): ReactNode {
  const { definition } = kept;
  const reads: readonly [string, string] =
    definition.column === undefined
      ? ["SQL it reads", definition.sql ?? ""]
      : ["Reads column", definition.column];
  return (
    <div className="flex flex-col gap-4 text-sm">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-semibold text-foreground">{definition.title}</h3>
        {definition.description === undefined ? null : (
          <p className="text-[13px] text-pretty text-fg-2">{definition.description}</p>
        )}
      </header>
      <Definition
        lines={[
          ["Name", kept.name],
          reads,
          [
            "Who sees it",
            definition.groups === undefined
              ? "Every group that may read its column"
              : groupsText(definition.groups),
          ],
        ]}
      />
      {definition.pii === false ? (
        <p className="text-[13px] text-pretty text-fg-2">
          Publishing takes the personal data mark off this dimension, so everyone who sees it sees
          its values.
        </p>
      ) : null}
    </div>
  );
}

/** Who sees each metric, dimension, and segment of the cube now, and after the draft is published. */
function Members({ members }: Pick<AudiencePreviewResult, "members">): ReactNode {
  return (
    <table className="w-full text-left text-[13px]">
      <thead className="text-[12px] text-fg-3">
        <tr>
          <th className="py-1.5 pr-3 font-medium">Field</th>
          <th className="py-1.5 pr-3 font-medium">Now</th>
          <th className="py-1.5 font-medium">After</th>
        </tr>
      </thead>
      <tbody>
        {members.map(({ name, title, before, after }) => (
          <tr key={name} className="border-t border-line-faint align-top">
            <td className="py-1.5 pr-3 font-medium text-foreground">{title}</td>
            <td className="py-1.5 pr-3 text-fg-2">{groupsText(before)}</td>
            <td className="py-1.5 text-fg-2">{groupsText(after)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The draft of who sees a cube: the change in words, each field now and after, and what stops showing. */
export function AccessDraftView({ preview }: { preview: AudiencePreviewResult }): ReactNode {
  const { warnings, members, uses, loses } = preview;
  return (
    <div className="flex flex-col gap-4 text-sm">
      {warnings.map((warning) => (
        <p key={warning} className="text-[13px] text-pretty text-fg-2">
          {warning}
        </p>
      ))}
      <Members members={members} />
      {uses.length === 0 ? null : (
        <p className="text-[13px] text-pretty text-fg-2">
          Stops showing for {groupsText(loses)}: {uses.join(", ")}.
        </p>
      )}
    </div>
  );
}

/** An edit of a cube's file: what it changes, each group that sees less, and what uses it. */
export function EditDraftView({ preview }: { preview: CubeEditPreviewResult }): ReactNode {
  const { warnings, changes, narrows, uses } = preview;
  return (
    <div className="flex flex-col gap-4 text-[13px] text-pretty text-fg-2">
      {warnings.map((warning) => (
        <p key={warning}>{warning}</p>
      ))}
      <ul className="flex flex-col gap-1 text-foreground">
        {[...changes, ...narrows].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {uses.length === 0 ? null : <p>{uses.join(" ")}</p>}
    </div>
  );
}
