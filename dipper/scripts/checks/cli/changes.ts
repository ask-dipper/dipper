// What changes a workspace runs in core, through a command. This finds where the web server, the
// agent, and the MCP server reach a change some other way: by calling a store or a Context port
// that writes, a core function that does so further down, or a command's own execute, which skips
// the checks runCommand makes.
import ts from "typescript";
import type { Problems } from "./exceptions.ts";
import { exportNameOf, graphOf, namesIn, type Graph } from "./graph.ts";
import { READS } from "./reads.ts";
import { inPackages, referredTo, type Tree } from "./tree.ts";

/** node:fs functions that change a file. */
const FILE_WRITES = new Set([
  ...["writeFile", "appendFile", "copyFile", "rename", "rm", "unlink", "link", "symlink"],
  ...["cp", "truncate", "createWriteStream", "writeFileSync", "appendFileSync", "copyFileSync"],
  ...["renameSync", "rmSync", "unlinkSync", "linkSync", "symlinkSync", "cpSync", "truncateSync"],
]);

/** What other packages may call although something it uses changes a workspace further down. */
const DOORS: ReadonlyMap<string, string> = new Map([
  ["runCommand", "runs a command, with its checks and usage record"],
  ["downloadDataset", "runs export.dataset, with its checks and usage record"],
  ["downloadWarehouse", "runs warehouse.export, with its checks and usage record"],
  ["contextFor", "makes a command's context, and only opens the stores in it"],
  ["openConnections", "opens the connections, whose own members count"],
  ["openMcpServers", "opens the MCP servers, whose own members count"],
  ["aiKeysOf", "opens the AI keys, whose own members count"],
  // The words of an approval read a draft from the same table of kinds its commands write with.
  ["DRAFT_KINDS", "names the kinds of draft"],
  ["draftPublishApproval", "says what publishing a draft would do"],
  ["unreadVersion", "says whether the person has seen the draft's latest version"],
  ["removeSummary", "says what removing something would do"],
]);

const INTERFACES = [
  ["packages/core/src/store-types.ts", "OpenStores"],
  ["packages/core/src/command.ts", "Context"],
  ["packages/core/src/calls/command.ts", "Command"],
] as const;

function interfaceType(tree: Tree, file: string, name: string): ts.Type {
  const found = tree.files
    .get(file)
    ?.statements.find((each) => ts.isInterfaceDeclaration(each) && each.name.text === name);
  if (found === undefined) {
    throw new Error(`${file} has no interface ${name}. The CLI check reads the stores from it.`);
  }
  return tree.checker.getTypeAtLocation(found);
}

/** Every member of a store or port that can be called, by its owner's name and its own. */
function callableMembers(tree: Tree): ReadonlyMap<ts.Declaration, string> {
  const { checker } = tree;
  const members = new Map<ts.Declaration, string>();
  const keep = (member: ts.Symbol, declaration: ts.Declaration, owner: string): void => {
    const { parent } = declaration;
    const declaredBy = ts.isInterfaceDeclaration(parent) ? parent.name.text : owner;
    members.set(declaration, `${declaredBy}.${member.name}`);
  };
  const visit = (type: ts.Type, owner: string, depth: number): void => {
    for (const member of checker.getPropertiesOfType(type)) {
      const [declaration] = member.declarations ?? [];
      if (declaration === undefined || !tree.files.has(tree.pathOf(declaration))) {
        continue;
      }
      const held = checker.getNonNullableType(checker.getTypeOfSymbol(member));
      if (held.getCallSignatures().length === 0) {
        if (depth < 2) {
          visit(held, held.getSymbol()?.name ?? member.name, depth + 1);
        }
      } else {
        keep(member, declaration, owner);
      }
    }
  };
  for (const [file, name] of INTERFACES) {
    visit(interfaceType(tree, file, name), name, name === "Command" ? 2 : 0);
  }
  return members;
}

/** Members listed as only reading that no store or port has any more. */
export function readProblems(tree: Tree): Problems {
  const names = new Set(callableMembers(tree).values());
  return new Map(
    [...READS]
      .filter((name) => !names.has(name))
      .map((name) => [
        name,
        `scripts/checks/cli/reads.ts lists ${name}, which no store or port has. Remove it.`,
      ]),
  );
}

const fromFiles = ({ moduleSpecifier }: Pick<ts.ImportDeclaration, "moduleSpecifier">): boolean =>
  ts.isStringLiteral(moduleSpecifier) && /^(?:node:)?fs(?:\/promises)?$/.test(moduleSpecifier.text);

/** Whether an expression is node:fs itself, or its promises: fs, or fs.promises. */
function isFiles({ checker }: Tree, node: ts.Expression): boolean {
  const held =
    ts.isPropertyAccessExpression(node) && node.name.text === "promises" ? node.expression : node;
  const [declaration] = checker.getSymbolAtLocation(held)?.declarations ?? [];
  const from =
    declaration === undefined ? undefined : ts.findAncestor(declaration, ts.isImportDeclaration);
  return from !== undefined && fromFiles(from);
}

/** The node:fs function a name stands for, imported by itself or taken from the whole module. */
function fileFunction(tree: Tree, name: ts.Identifier): string | undefined {
  const { parent } = name;
  if (ts.isPropertyAccessExpression(parent) && parent.name === name) {
    return isFiles(tree, parent.expression) ? name.text : undefined;
  }
  const [declaration] = tree.checker.getSymbolAtLocation(name)?.declarations ?? [];
  return declaration !== undefined &&
    ts.isImportSpecifier(declaration) &&
    fromFiles(declaration.parent.parent.parent)
    ? (declaration.propertyName ?? declaration.name).text
    : undefined;
}

/** The file change a name stands for. */
function fileWrite(tree: Tree, name: ts.Identifier): string | undefined {
  const called = fileFunction(tree, name);
  return called !== undefined && FILE_WRITES.has(called) ? `node:fs ${called}` : undefined;
}

/** A member taken out of a store by destructuring, such as setState in `{ setState } = routines`. */
function destructured({ checker }: Tree, name: ts.Identifier): ts.Declaration | undefined {
  const { parent } = name;
  if (!ts.isBindingElement(parent) || !ts.isObjectBindingPattern(parent.parent)) {
    return undefined;
  }
  const taken = parent.propertyName ?? parent.name;
  return ts.isIdentifier(taken)
    ? checker.getTypeAtLocation(parent.parent).getProperty(taken.text)?.declarations?.[0]
    : undefined;
}

/** The changes a node makes itself, without following what it calls. */
function changesIn(
  tree: Tree,
  members: ReadonlyMap<ts.Declaration, string>,
  node: ts.Node,
): string[] {
  return namesIn(node).flatMap((name) => {
    const declaration = destructured(tree, name) ?? referredTo(tree, name);
    const change =
      (declaration === undefined ? undefined : members.get(declaration)) ?? fileWrite(tree, name);
    return change === undefined ? [] : [change];
  });
}

/**
 * Commands, and lists of them, are objects others read and describe. What one does runs only
 * through its execute.
 */
function holdsCommands({ checker }: Tree, node: ts.Declaration): boolean {
  const type = checker.getTypeAtLocation(node);
  const each = checker.isArrayLikeType(type)
    ? checker.getIndexTypeOfType(type, ts.IndexKind.Number)
    : type;
  return each?.getSymbol()?.name === "Command";
}

/** Follows a core function down to the first change it makes. */
function changeUnder(
  tree: Tree,
  graph: Graph,
  members: ReadonlyMap<ts.Declaration, string>,
): (from: ts.Declaration) => string | undefined {
  const own = new Map<ts.Declaration, readonly string[]>();
  const changesOf = (node: ts.Declaration): readonly string[] => {
    const found = own.get(node) ?? changesIn(tree, members, node);
    own.set(node, found);
    return found;
  };
  return (from) => {
    // Each function, by the one that uses it. A Map visits what is added while it is read.
    const users = new Map<ts.Declaration, ts.Declaration | undefined>([[from, undefined]]);
    for (const [each] of users) {
      if (DOORS.has(exportNameOf(each)) || holdsCommands(tree, each)) {
        continue;
      }
      const [change] = changesOf(each);
      if (change !== undefined) {
        return [...pathTo(each, users), change].join(" > ");
      }
      for (const used of graph.uses(each)) {
        if (!users.has(used)) {
          users.set(used, each);
        }
      }
    }
    return undefined;
  };
}

/** The functions from the first one down to this one, by name. */
function pathTo(
  last: ts.Declaration,
  users: ReadonlyMap<ts.Declaration, ts.Declaration | undefined>,
): string[] {
  const user = users.get(last);
  return [...(user === undefined ? [] : pathTo(user, users)), exportNameOf(last)];
}

/** Every change the web server, the agent, and the MCP server make outside a command. */
export function changeProblems(tree: Tree): Problems {
  const members = new Map([...callableMembers(tree)].filter(([, name]) => !READS.has(name)));
  const graph = graphOf(tree);
  const under = changeUnder(tree, graph, members);
  const problems = new Map<string, string>();
  const add = (file: string, what: string, how = what): void => {
    problems.set(
      `${file} ${what}`,
      `${file} makes a change outside a command: ${how}. Run a command with runCommand instead.`,
    );
  };
  for (const [file, source] of tree.files) {
    if (!inPackages(file, ["server", "agent", "mcp-server"])) {
      continue;
    }
    for (const change of changesIn(tree, members, source)) {
      add(file, change);
    }
    for (const used of graph.uses(source)) {
      const change = inPackages(tree.pathOf(used), ["core"]) ? under(used) : undefined;
      if (change !== undefined) {
        add(file, exportNameOf(used), change);
      }
    }
  }
  return problems;
}
