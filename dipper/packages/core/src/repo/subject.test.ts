import { expect, it } from "bun:test";
import { findSubject, newSubjectId, subjectIdOf, type SubjectEntry } from "./subject.ts";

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

it("namespaces subject types and compares emails like the access owner", () => {
  const group: SubjectEntry = { ...app, kind: "group", name: "everyone" };
  const person: SubjectEntry = { ...app, kind: "person", name: "Li@acme.com" };
  const records = [group, person];
  expect(findSubject(records, { kind: "person", name: "li@acme.com" })?.id).toBe(id);
  expect(findSubject(records, { kind: "group", id })?.name).toBe("everyone");
  expect(findSubject(records, { kind: "app", id })).toBeUndefined();
});
