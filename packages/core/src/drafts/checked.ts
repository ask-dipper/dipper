import Type, {
  type TBoolean,
  type TInteger,
  type TObject,
  type TOptional,
  type TProperties,
  type Static,
} from "typebox";
import { LoadRun } from "../loads/runner.ts";
import { Version } from "./inputs.ts";

/** What starting a check returns: the run, the commit it reads, and the draft's version. */
export const Started = Type.Object({
  run: LoadRun,
  commit: Type.String({ description: "The commit the check reads." }),
  version: Version,
});
export type Started = Static<typeof Started>;

/** What draft.check.get returns, around the kind's own check. */
export function CheckedNow<P extends TProperties>(
  check: TObject<P>,
): TObject<{ version: TInteger; check: TOptional<TObject<P & { current: TBoolean }>> }> {
  return Type.Object({
    version: Type.Integer({ description: "The draft's version now." }),
    check: Type.Optional(
      Type.Object({
        ...check.properties,
        current: Type.Boolean({ description: "True when the check read the draft's version now." }),
      }),
    ),
  });
}
