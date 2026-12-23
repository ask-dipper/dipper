// Every key of dipper.config.yaml, and each of client.yaml's own that Dipper reads, is one
// settings.list lists. The keys come from the schemas the code parses those files with, so a key
// added to one needs no line here.
import { contextFor, fixtureRepo, readConfig, runCommand } from "@dipper/core";
import ts from "typescript";
import type { Problems } from "./exceptions.ts";
import { inPackages, referredTo, walk, type Tree } from "./tree.ts";

const FILES = new Set(["dipper.config.yaml", "client.yaml"]);

/** What a constant holds, or the expression itself. */
function valueOf(tree: Tree, node: ts.Expression): ts.Expression {
  const declaration = ts.isIdentifier(node) ? referredTo(tree, node) : undefined;
  return declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined
    ? valueOf(tree, declaration.initializer)
    : node;
}

/** The function a call names and its first argument, such as Type.Object and its properties. */
function calling(node: ts.Expression): [string, ts.Expression] | undefined {
  const first = ts.isCallExpression(node) ? node.arguments[0] : undefined;
  return ts.isCallExpression(node) && first !== undefined
    ? [node.expression.getText(), first]
    : undefined;
}

/** The dotted path of every value a schema's object holds, however deep. */
function leavesOf(tree: Tree, schema: ts.Expression, path: readonly string[] = []): string[] {
  const [made, first] = calling(valueOf(tree, schema)) ?? [];
  if (made === "Type.Optional" && first !== undefined) {
    return leavesOf(tree, first, path);
  }
  const held = first === undefined ? undefined : valueOf(tree, first);
  if (made !== "Type.Object" || held === undefined || !ts.isObjectLiteralExpression(held)) {
    return [path.join(".")];
  }
  return held.properties.flatMap((property) => {
    const name = property.name?.getText().replaceAll(/["']/g, "") ?? "";
    return ts.isPropertyAssignment(property)
      ? leavesOf(tree, property.initializer, [...path, name])
      : [[...path, name].join(".")];
  });
}

/** The settings core reads, from each `parseYaml(Schema, text, "dipper.config.yaml")`. */
export function settingsRead(tree: Tree): string[] {
  const keys = new Set<string>();
  for (const [file, source] of tree.files) {
    if (!inPackages(file, ["core"])) {
      continue;
    }
    walk(source, (node) => {
      if (!ts.isCallExpression(node) || node.expression.getText() !== "parseYaml") {
        return;
      }
      const [schema, , named] = node.arguments;
      const name = named === undefined ? undefined : valueOf(tree, named);
      if (schema !== undefined && name !== undefined && ts.isStringLiteralLike(name)) {
        (FILES.has(name.text) ? leavesOf(tree, schema) : []).forEach((key) => keys.add(key));
      }
    });
  }
  if (keys.size === 0) {
    throw new Error("The CLI check found no schema for dipper.config.yaml in packages/core.");
  }
  return [...keys].sort();
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The keys in settings.list's result: `{ settings: [{ key: "week_start", ... }, ...] }`. */
export function keysListed(result: unknown): string[] {
  const settings: unknown = isObject(result) && "settings" in result ? result.settings : [];
  return (Array.isArray(settings) ? settings : []).flatMap((each: unknown) =>
    isObject(each) && "key" in each && typeof each.key === "string" ? [each.key] : [],
  );
}

const CLI = { name: "cli", via: "process", scope: "write" } as const;

/** What settings.list answers for Acme's developer. Nothing, while there is no such command. */
export async function settingsServed(): Promise<ReadonlySet<string>> {
  const config = readConfig({
    DIPPER_REPO: await fixtureRepo(),
    DIPPER_CUBE_URL: "http://127.0.0.1:1",
    DIPPER_CUBE_SECRET: "unused",
  });
  const context = await contextFor(config, "maya@acme.com", CLI);
  const answer = await runCommand("settings.list", {}, context);
  if (!answer.ok && answer.error.code !== "unknown_command") {
    throw new Error(`settings.list failed: ${answer.error.message}`);
  }
  return new Set(answer.ok ? keysListed(answer.result) : []);
}

export function settingProblems(read: readonly string[], served: ReadonlySet<string>): Problems {
  return new Map(
    read
      .filter((key) => !served.has(key))
      .map((key) => [key, `No command changes the setting ${key}: settings.list doesn't list it.`]),
  );
}
