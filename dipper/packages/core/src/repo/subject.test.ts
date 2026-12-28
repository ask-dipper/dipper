import { expect, it } from "bun:test";
import {
  newSubjectId,
  subjectIdOf,
  subjectIndex,
  type SubjectEntry,
  type SubjectLookup,
} from "./subject.ts";

const findSubject = (entries: SubjectEntry[], lookup: SubjectLookup) =>
  subjectIndex(entries)(lookup);

const id = newSubjectId();
const app: SubjectEntry = { kind: "app", name: "margin", id, visible: true };

it("follows an identity through a rename, but never follows a reused display name", () => {
  const ref = { kind: app.kind, id };
  const renamed = { ...app, name: "profit" };
  expect(findSubject([renamed], ref)?.name).toBe("profit");
  expect(findSubject([{ ...app, id: newSubjectId() }], ref)).toBeUndefined();
  expect(
    findSubject([{ ...app, id: undefined }], { kind: app.kind, name: app.name }),
  ).toBeUndefined();
  expect(subjectIdOf(app.name)).toBeUndefined();
  expect(subjectIdOf(id)).toBe(id);
});

it("refuses hidden or ambiguous identities, even when only one candidate is readable", () => {
  const ref = { kind: app.kind, id };
  const copy = { ...app, visible: false, name: "other" };
  expect(findSubject([copy], ref)).toBeUndefined();
  expect(findSubject([app, copy], ref)).toBeUndefined();
  expect(findSubject([app, copy], { kind: app.kind, name: app.name })).toBeUndefined();
  expect(findSubject([app, { ...copy, kind: "analysis" }], ref)).toBeUndefined();
  expect(findSubject([app, { ...app, id: newSubjectId() }], ref)).toBeUndefined();
});

it("checks names and IDs together, including hidden, damaged and cross-kind claims", () => {
  const copy = { ...app, kind: "analysis" as const, id: newSubjectId(), visible: false };
  const other = { ...app, name: "net", id: newSubjectId() };
  const conflict = subjectIndex([app, copy, other]);
  expect(conflict({ kind: "app", id })).toBeUndefined();
  expect(conflict({ kind: "app", id: copy.id })).toBeUndefined();
  expect(conflict({ kind: "app", name: other.name })?.id).toBe(other.id);
  const missing = subjectIndex([app, { ...copy, id: undefined, damaged: true }]);
  expect(missing({ kind: "app", id })).toBeUndefined();
  const triple = subjectIndex([app, { ...copy, id }, { ...other, id, name: "third" }]);
  expect(triple({ kind: "app", name: "third" })).toBeUndefined();
});

it("namespaces subject types and compares emails like the access owner", () => {
  const group: SubjectEntry = { ...app, kind: "group", name: "everyone" };
  const person: SubjectEntry = { ...app, kind: "person", name: "Li@acme.com" };
  const find = subjectIndex([group, person]);
  expect(find({ kind: "person", name: "li@acme.com" })?.id).toBe(id);
  expect(find({ kind: "group", id })?.name).toBe("everyone");
  expect(find({ kind: "app", id })).toBeUndefined();
});
