// Access policy, peer-cube visibility (peersShow), intra-cube visibility, and PII governance for
// Cube YAML authoring: enforces PII blocks on both measures and segments, requires meta.pii on
// added/SQL-changed PII dimensions, warns on non-dbt unflagging, and computes audience diffs.
import { DIPPER_GROUP, listGroups } from "../access/access.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { membersOf, type Located, type ModelCube, type ModelMember } from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { peersFlag, peersShow, type Peer } from "../metrics/visibility.ts";
import { mustBeReadable } from "./access.ts";
import { peersOf, type CubeMart, type Reading } from "./reads.ts";
import type { CubeYamlAudienceChange, CubeYamlAudienceMember } from "./yaml-preview-result.ts";
import type { MemberReads } from "./yaml-sql.ts";

export interface ValidatedAccess {
  readonly audience: CubeYamlAudienceChange;
  readonly unflaggedPii: readonly string[];
  readonly warnings: readonly string[];
}

const sameFilters = (a: ModelMember, b: ModelMember): boolean =>
  JSON.stringify((a.filters ?? []).map((f) => f.sql.trim())) ===
  JSON.stringify((b.filters ?? []).map((f) => f.sql.trim()));

function checkOnePolicyEntry(
  entry: NonNullable<ModelCube["access_policy"]>[number],
  memberNames: ReadonlySet<string>,
  knownGroups: ReadonlySet<string>,
): void {
  if (entry.group === DIPPER_GROUP) {
    throw new CommandError(
      "forbidden",
      `${DIPPER_GROUP} is Dipper's own group, which no cube access policy may name.`,
    );
  }
  if (entry.group === undefined || !knownGroups.has(entry.group)) {
    throw invalidInput(`access.yaml has no group ${entry.group ?? "(missing)"}.`);
  }
  const { includes, excludes = [] } = entry.member_level ?? {};
  const listed = [...(Array.isArray(includes) ? includes : []), ...excludes];
  const missing = listed.filter((name) => !memberNames.has(name));
  if (missing.length > 0) {
    throw invalidInput(
      `access_policy for ${entry.group} names missing member(s): ${missing.join(", ")}.`,
    );
  }
}

function checkPolicyEntries(after: ModelCube, knownGroups: ReadonlySet<string>): void {
  const memberNames = new Set(membersOf(after).map(({ name }) => name));
  for (const entry of after.access_policy ?? []) {
    checkOnePolicyEntry(entry, memberNames, knownGroups);
  }
}

function memberKindOf(cube: ModelCube, name: string): "measure" | "dimension" | "segment" {
  if ((cube.measures ?? []).some((m) => m.name === name)) {
    return "measure";
  }
  return (cube.segments ?? []).some((s) => s.name === name) ? "segment" : "dimension";
}

function transitiveReads(
  after: ModelCube,
  readsByMember: ReadonlyMap<string, MemberReads>,
  startKey: string,
): { readonly columns: readonly string[]; readonly refs: readonly string[] } {
  const cols = new Set<string>();
  const refs = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const direct = readsByMember.get(key);
    if (direct === undefined) {
      return;
    }
    direct.columns.forEach((c) => cols.add(c));
    for (const ref of direct.refs) {
      refs.add(ref);
      const [first = "", second] = ref.split(".");
      if (second === undefined || first === after.name) {
        const name = second ?? first;
        visit(`${memberKindOf(after, name)}:${name}`);
      }
    }
  };
  visit(startKey);
  return { columns: [...cols], refs: [...refs] };
}

function collectPiiSources(
  after: ModelCube,
  mart: CubeMart | undefined,
  peers: readonly Peer[],
  readsByMember: ReadonlyMap<string, MemberReads>,
): {
  readonly basePiiCols: ReadonlySet<string>;
  readonly piiColsByDim: ReadonlyMap<string, ReadonlySet<string>>;
  readonly allPiiCols: ReadonlySet<string>;
} {
  const dbtCols = (mart?.columns ?? []).filter((c) => c.pii === true).map((c) => c.name);
  const candidateCols = new Set([
    ...(mart?.columns ?? []).map((c) => c.name),
    ...[...readsByMember.values()].flatMap((reads) => reads.columns),
  ]);
  const peerCols = [...candidateCols].filter((col) => peersFlag(peers, col));
  const basePiiCols = new Set([...dbtCols, ...peerCols]);
  const piiColsByDim = new Map<string, ReadonlySet<string>>();
  const allPiiCols = new Set(basePiiCols);
  for (const dim of after.dimensions ?? []) {
    if (isPersonal(dim.meta)) {
      const reads = transitiveReads(after, readsByMember, `dimension:${dim.name}`);
      piiColsByDim.set(dim.name, new Set(reads.columns));
      reads.columns.forEach((c) => allPiiCols.add(c));
    }
  }
  return { basePiiCols, piiColsByDim, allPiiCols };
}

function readsBracedPii(
  after: ModelCube,
  otherModel: readonly Located[],
  refs: readonly string[],
): string | undefined {
  for (const ref of refs) {
    const [first = "", second] = ref.split(".");
    const cube =
      second === undefined || first === after.name
        ? after
        : otherModel.find((c) => c.cube.name === first)?.cube;
    const name = second ?? first;
    const target = cube === undefined ? undefined : membersOf(cube).find((m) => m.name === name);
    if (target !== undefined && isPersonal(target.meta)) {
      return ref;
    }
  }
  return undefined;
}

function checkRefVisibility(input: {
  readonly after: ModelCube;
  readonly otherModel: readonly Located[];
  readonly memberName: string;
  readonly refs: readonly string[];
  readonly newlyExposedGroups: readonly string[];
}): void {
  const { after, otherModel, memberName, refs, newlyExposedGroups } = input;
  const cubes = new Map([
    [after.name, after],
    ...otherModel.map(({ cube }) => [cube.name, cube] as const),
  ]);
  for (const ref of refs) {
    const [first = "", second] = ref.split(".");
    const targetCube = cubes.get(second === undefined ? after.name : first);
    const targetName = second ?? first;
    if (targetCube === undefined) {
      continue;
    }
    mustBeReadable(second === undefined || first === after.name ? [] : [targetCube]);
    const blocked = newlyExposedGroups.filter((group) => !sees(targetCube, group, targetName));
    if (blocked.length > 0) {
      throw new CommandError(
        "forbidden",
        `${blocked.join(", ")} cannot see ${after.name}.${memberName} because it reads ${targetCube.name}.${targetName}, which is hidden from them.`,
      );
    }
  }
}

function checkPeerVisibility(input: {
  readonly cubeName: string;
  readonly memberName: string;
  readonly columns: readonly string[];
  readonly peers: readonly Peer[];
  readonly newlyExposedGroups: readonly string[];
}): void {
  const { cubeName, memberName, columns, peers, newlyExposedGroups } = input;
  for (const group of newlyExposedGroups) {
    const hiddenCol = columns.find((col) => !peersShow(peers, group, col));
    if (hiddenCol !== undefined) {
      throw new CommandError(
        "forbidden",
        `${group} cannot see ${cubeName}.${memberName}: another cube on the mart hides ${hiddenCol} from it.`,
      );
    }
  }
}

function readsOtherCubePii(
  dimName: string,
  columns: readonly string[],
  piiColsByDim: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  for (const [otherDim, piiCols] of piiColsByDim) {
    if (otherDim !== dimName && columns.some((c) => piiCols.has(c))) {
      return true;
    }
  }
  return false;
}

function isProtectedDimensionPii(
  dimName: string,
  reads: { readonly columns: readonly string[]; readonly refs: readonly string[] },
  ctx: {
    readonly after: ModelCube;
    readonly otherModel: readonly Located[];
    readonly basePiiCols: ReadonlySet<string>;
    readonly piiColsByDim: ReadonlyMap<string, ReadonlySet<string>>;
  },
): boolean {
  return (
    reads.columns.some((c) => ctx.basePiiCols.has(c)) ||
    readsOtherCubePii(dimName, reads.columns, ctx.piiColsByDim) ||
    readsBracedPii(ctx.after, ctx.otherModel, reads.refs) !== undefined
  );
}

function unflaggedDimensionResult(
  cubeName: string,
  dim: ModelMember,
  prev: ModelMember | undefined,
): { readonly unflagged?: string; readonly warning?: string } {
  if (prev === undefined || !isPersonal(prev.meta) || isPersonal(dim.meta)) {
    return {};
  }
  const full = `${cubeName}.${dim.name}`;
  return {
    unflagged: full,
    warning: `Publishing stops flagging ${full} as personal data, so everyone who sees it will see its values.`,
  };
}

function checkOneDimensionPii(
  dim: ModelMember,
  prev: ModelMember | undefined,
  ctx: {
    readonly after: ModelCube;
    readonly otherModel: readonly Located[];
    readonly readsByMember: ReadonlyMap<string, MemberReads>;
    readonly sourceChanged: boolean;
    readonly basePiiCols: ReadonlySet<string>;
    readonly piiColsByDim: ReadonlyMap<string, ReadonlySet<string>>;
  },
): { readonly unflagged?: string; readonly warning?: string } {
  const reads = transitiveReads(ctx.after, ctx.readsByMember, `dimension:${dim.name}`);
  const needsPiiFlag =
    prev === undefined ||
    ctx.sourceChanged ||
    (prev.sql ?? "").trim() !== (dim.sql ?? "").trim() ||
    isPersonal(prev.meta);
  if (needsPiiFlag && !isPersonal(dim.meta) && isProtectedDimensionPii(dim.name, reads, ctx)) {
    throw new CommandError(
      "forbidden",
      `${ctx.after.name}.${dim.name} reads personal data, so it must set meta: { pii: true }.`,
    );
  }
  return unflaggedDimensionResult(ctx.after.name, dim, prev);
}

function checkDimensionPii(input: {
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly otherModel: readonly Located[];
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
  readonly basePiiCols: ReadonlySet<string>;
  readonly piiColsByDim: ReadonlyMap<string, ReadonlySet<string>>;
  readonly sourceChanged: boolean;
}): { readonly unflaggedPii: string[]; readonly warnings: string[] } {
  const prevDims = new Map((input.before?.dimensions ?? []).map((d) => [d.name, d]));
  const unflaggedPii: string[] = [];
  const warnings: string[] = [];
  for (const dim of input.after.dimensions ?? []) {
    const checked = checkOneDimensionPii(dim, prevDims.get(dim.name), input);
    if (checked.unflagged !== undefined) {
      unflaggedPii.push(checked.unflagged);
    }
    if (checked.warning !== undefined) {
      warnings.push(checked.warning);
    }
  }
  return { unflaggedPii, warnings };
}

function cubeGroupsOf(cube: ModelCube | undefined): string[] {
  if (cube === undefined) {
    return [];
  }
  if (cube.access_policy === undefined) {
    return [EVERYONE];
  }
  return [...new Set(cube.access_policy.flatMap((e) => (e.group === undefined ? [] : [e.group])))];
}

function buildAudience(
  before: ModelCube | undefined,
  after: ModelCube,
): {
  readonly audience: CubeYamlAudienceChange;
  readonly warnings: string[];
} {
  const beforeGroups = cubeGroupsOf(before);
  const afterGroups = cubeGroupsOf(after);
  const allGroups = [...new Set([...beforeGroups, ...afterGroups])];
  const prevByName = new Map(
    (before === undefined ? [] : membersOf(before)).map((m) => [m.name, m]),
  );
  const members: CubeYamlAudienceMember[] = membersOf(after).map((member) => {
    const prev = prevByName.get(member.name);
    return {
      name: `${after.name}.${member.name}`,
      title: member.title ?? member.name,
      before:
        prev === undefined || before === undefined
          ? []
          : allGroups.filter((g) => sees(before, g, prev.name)),
      after: allGroups.filter((g) => sees(after, g, member.name)),
    };
  });
  const gains = afterGroups.filter(
    (g) => !members.some((m) => m.before.includes(g)) && members.some((m) => m.after.includes(g)),
  );
  const loses = beforeGroups.filter(
    (g) => members.some((m) => m.before.includes(g)) && !members.some((m) => m.after.includes(g)),
  );
  const memberChanged = members.some((m) => {
    const isExisting = prevByName.has(m.name.split(".")[1] ?? "");
    return isExisting
      ? JSON.stringify(m.before) !== JSON.stringify(m.after)
      : m.after.length < afterGroups.length;
  });
  const policyChanged =
    JSON.stringify(before?.access_policy) !== JSON.stringify(after.access_policy);
  const changed =
    before === undefined || gains.length > 0 || loses.length > 0 || memberChanged || policyChanged;
  const warnings = [
    ...(before !== undefined && gains.length > 0
      ? [`Publishing shows ${after.name} to ${gains.join(", ")}.`]
      : []),
    ...(loses.length > 0 ? [`Publishing hides ${after.name} from ${loses.join(", ")}.`] : []),
  ];
  return { audience: { changed, groups: afterGroups, gains, loses, members }, warnings };
}

function memberChangedSinceBefore(
  before: ModelCube | undefined,
  prev: ModelMember | undefined,
  member: ModelMember,
  sourceChanged: boolean,
): boolean {
  if (before === undefined || sourceChanged || prev === undefined) {
    return true;
  }
  return (prev.sql ?? "").trim() !== (member.sql ?? "").trim() || !sameFilters(prev, member);
}

function newlyExposedFor(input: {
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly member: ModelMember;
  readonly prev: ModelMember | undefined;
  readonly sourceChanged: boolean;
  readonly checkGroups: readonly string[];
}): string[] {
  const { before, after, member, prev, sourceChanged, checkGroups } = input;
  const visibleAfter = checkGroups.filter((group) => sees(after, group, member.name));
  if (before === undefined || memberChangedSinceBefore(before, prev, member, sourceChanged)) {
    return visibleAfter;
  }
  return visibleAfter.filter((group) => !sees(before, group, member.name));
}

function checkMetricOrSegmentPii(input: {
  readonly after: ModelCube;
  readonly otherModel: readonly Located[];
  readonly memberName: string;
  readonly kind: "measure" | "dimension" | "segment";
  readonly reads: { readonly columns: readonly string[]; readonly refs: readonly string[] };
  readonly allPiiCols: ReadonlySet<string>;
}): void {
  if (input.kind === "dimension") {
    return;
  }
  const piiCol = input.reads.columns.find((col) => input.allPiiCols.has(col));
  const piiName = piiCol ?? readsBracedPii(input.after, input.otherModel, input.reads.refs);
  if (piiName !== undefined) {
    throw new CommandError(
      "forbidden",
      `${input.after.name}.${input.memberName} (${input.kind}) reads personal data (${piiName}), which metrics and segments cannot read.`,
    );
  }
}

function checkExposedMember(
  member: ModelMember,
  kind: "measure" | "dimension" | "segment",
  ctx: {
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly otherModel: readonly Located[];
    readonly peers: readonly Peer[];
    readonly readsByMember: ReadonlyMap<string, MemberReads>;
    readonly allPiiCols: ReadonlySet<string>;
    readonly checkGroups: readonly string[];
    readonly prevByName: ReadonlyMap<string, ModelMember>;
    readonly sourceChanged: boolean;
  },
): void {
  const {
    before,
    after,
    otherModel,
    peers,
    readsByMember,
    allPiiCols,
    checkGroups,
    prevByName,
    sourceChanged,
  } = ctx;
  const prev = prevByName.get(member.name);
  const changed = memberChangedSinceBefore(before, prev, member, sourceChanged);
  const exposed = newlyExposedFor({
    before,
    after,
    member,
    prev,
    sourceChanged,
    checkGroups,
  });
  if (exposed.length === 0 && (kind === "dimension" || !changed)) {
    return;
  }
  const reads = transitiveReads(after, readsByMember, `${kind}:${member.name}`);
  if (exposed.length > 0) {
    checkPeerVisibility({
      cubeName: after.name,
      memberName: member.name,
      columns: reads.columns,
      peers,
      newlyExposedGroups: exposed,
    });
    checkRefVisibility({
      after,
      otherModel,
      memberName: member.name,
      refs: reads.refs,
      newlyExposedGroups: exposed,
    });
  }
  checkMetricOrSegmentPii({ after, otherModel, memberName: member.name, kind, reads, allPiiCols });
}

function checkAllExposedMembers(ctx: {
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly otherModel: readonly Located[];
  readonly peers: readonly Peer[];
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
  readonly allPiiCols: ReadonlySet<string>;
  readonly checkGroups: readonly string[];
  readonly prevByName: ReadonlyMap<string, ModelMember>;
  readonly sourceChanged: boolean;
}): void {
  for (const [list, kind] of [
    ["measures", "measure"],
    ["dimensions", "dimension"],
    ["segments", "segment"],
  ] as const) {
    for (const member of ctx.after[list] ?? []) {
      checkExposedMember(member, kind, ctx);
    }
  }
}

/** Validates access policies, peer visibility, PII rules, and audience changes. */
export function validateCubeYamlAccess(input: {
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly otherModel: readonly Located[];
  readonly reading: Reading | undefined;
  readonly mart: CubeMart | undefined;
  readonly readsByMember: ReadonlyMap<string, MemberReads>;
  readonly accessYaml: string;
  readonly sourceChanged: boolean;
}): ValidatedAccess {
  const { before, after, otherModel, reading, mart, readsByMember, accessYaml, sourceChanged } =
    input;
  if (before === undefined && (after.access_policy ?? []).length === 0) {
    throw invalidInput(
      `New cube ${after.name} needs an access_policy naming the groups that see it.`,
    );
  }
  const declaredGroups = listGroups(accessYaml);
  checkPolicyEntries(after, new Set([EVERYONE, ...declaredGroups]));
  const peers = reading === undefined ? [] : peersOf(otherModel, reading);
  if (peers.length > 0) {
    mustBeReadable(peers.map(({ cube }) => cube));
  }
  const checkGroups = [...new Set([EVERYONE, ...declaredGroups])];
  const { basePiiCols, piiColsByDim, allPiiCols } = collectPiiSources(
    after,
    mart,
    peers,
    readsByMember,
  );
  const prevByName = new Map(
    (before === undefined ? [] : membersOf(before)).map((m) => [m.name, m]),
  );
  checkAllExposedMembers({
    before,
    after,
    otherModel,
    peers,
    readsByMember,
    allPiiCols,
    checkGroups,
    prevByName,
    sourceChanged,
  });
  const dimPii = checkDimensionPii({
    before,
    after,
    otherModel,
    readsByMember,
    basePiiCols,
    piiColsByDim,
    sourceChanged,
  });
  const { audience, warnings: audienceWarnings } = buildAudience(before, after);
  return {
    audience,
    unflaggedPii: dimPii.unflaggedPii,
    warnings: [...dimPii.warnings, ...audienceWarnings],
  };
}
