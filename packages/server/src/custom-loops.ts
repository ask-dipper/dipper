// Stops a loop in an author's own code that never ends. Every custom card on a page shares one
// browser process, so without this one stuck card freezes the others.
import { parseSync, Visitor, type ESTree, type Plugin } from "vite";
import { LOOP_GUARD } from "./custom-packages.ts";

type Loop =
  | ESTree.ForStatement
  | ESTree.ForInStatement
  | ESTree.ForOfStatement
  | ESTree.WhileStatement
  | ESTree.DoWhileStatement;

interface Found {
  /** Where the loop starts, with its labels. */
  readonly start: number;
  readonly end: number;
  readonly body: ESTree.Statement;
  readonly depth: number;
  /** It awaits or yields, so the browser gets a turn and the frame isn't stuck. */
  waits: boolean;
}

interface Edit {
  readonly at: number;
  /** Among edits at one place: what closes before what opens, and an outer loop's opening first. */
  readonly rank: number;
  readonly text: string;
}

/** Loops around the current place, innermost last. A function starts afresh. */
class LoopFinder {
  readonly found: Found[] = [];
  #open: Found[] = [];
  readonly #outside: Found[][] = [];
  #depth = 0;
  #label: number | undefined;

  readonly #enter = (node: Loop): void => {
    const start = this.#label ?? node.start;
    this.#label = undefined;
    this.#depth += 1;
    const loop = { start, end: node.end, body: node.body, depth: this.#depth, waits: false };
    this.found.push(loop);
    this.#open.push(loop);
  };
  readonly #leave = (): void => {
    this.#depth -= 1;
    this.#open.pop();
  };
  readonly #wait = (): void => {
    for (const loop of this.#open) {
      loop.waits = true;
    }
  };
  readonly #enterFunction = (): void => {
    this.#outside.push(this.#open);
    this.#open = [];
  };
  readonly #leaveFunction = (): void => {
    this.#open = this.#outside.pop() ?? [];
  };

  visit(program: ESTree.Program): void {
    new Visitor({
      LabeledStatement: ({ start, body }) => {
        const labels =
          body.type === "LabeledStatement" || /^(?:For|While|DoWhile)/u.test(body.type);
        this.#label = labels ? (this.#label ?? start) : undefined;
      },
      ForStatement: this.#enter,
      "ForStatement:exit": this.#leave,
      ForInStatement: this.#enter,
      "ForInStatement:exit": this.#leave,
      ForOfStatement: (node) => {
        this.#enter(node);
        if (node.await) {
          this.#wait();
        }
      },
      "ForOfStatement:exit": this.#leave,
      WhileStatement: this.#enter,
      "WhileStatement:exit": this.#leave,
      DoWhileStatement: this.#enter,
      "DoWhileStatement:exit": this.#leave,
      AwaitExpression: this.#wait,
      YieldExpression: this.#wait,
      FunctionDeclaration: this.#enterFunction,
      "FunctionDeclaration:exit": this.#leaveFunction,
      FunctionExpression: this.#enterFunction,
      "FunctionExpression:exit": this.#leaveFunction,
      ArrowFunctionExpression: this.#enterFunction,
      "ArrowFunctionExpression:exit": this.#leaveFunction,
    }).visit(program);
  }
}

/**
 * Counts a loop's turns in a local variable, which costs next to nothing, and looks at the clock
 * only when the count runs out. The guard says how many turns to let pass before the next look.
 */
function editsFor({ start, end, body, depth }: Found, index: number, where: string): Edit[] {
  const left = `__dipperLeft${String(index)}`;
  const guard = `__dipperGuard${String(index)}`;
  const check = `if(--${left}<0)${left}=(${guard}??=__dipperLoop(${JSON.stringify(where)}))();`;
  const block = body.type === "BlockStatement";
  return [
    { at: start, rank: depth, text: `{let ${left}=16,${guard};` },
    { at: block ? body.start + 1 : body.start, rank: depth, text: block ? check : `{${check}` },
    ...(block ? [] : [{ at: body.end, rank: -depth, text: "}" }]),
    { at: end, rank: -depth, text: "}" },
  ];
}

/** The code with each loop guarded, on the same lines, or undefined when it needs no change. */
export function guardLoops(code: string, file: string): string | undefined {
  const { program, errors } = parseSync(file, code);
  // The compiler says what is wrong with code that doesn't parse.
  if (errors.length > 0) {
    return undefined;
  }
  const finder = new LoopFinder();
  finder.visit(program);
  const edits = finder.found
    .filter(({ waits }) => !waits)
    .flatMap((loop, index) => {
      const line = code.slice(0, loop.start).split("\n").length;
      return editsFor(loop, index, `${file}:${String(line)}`);
    })
    .toSorted((a, b) => a.at - b.at || a.rank - b.rank);
  if (edits.length === 0) {
    return undefined;
  }
  let guarded = "";
  let done = 0;
  for (const { at, text } of edits) {
    guarded += code.slice(done, at) + text;
    done = at;
  }
  // At the end, so no line moves. Imports run first wherever they are.
  return `${guarded}${code.slice(done)}\n;import { loopGuard as __dipperLoop } from "${LOOP_GUARD}";`;
}

/** Guards the loops in the files `pathOf` knows as the author's own, not a package's. */
export function loopGuards(pathOf: (id: string) => string | undefined): Plugin {
  return {
    name: "dipper-loop-guard",
    enforce: "pre",
    transform(code, id) {
      const path = pathOf(id);
      return path !== undefined && /\.[jt]sx?$/u.test(path) ? guardLoops(code, path) : undefined;
    },
  };
}
