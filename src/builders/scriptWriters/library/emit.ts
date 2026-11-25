import type { ScriptDialect } from "./dialect.js";

/**
 * The Lua a duel script is made of: its dialect header, the lines of s.initial_effect, optional top-level metadata
 * (e.g. EDOPro's `s.listed_names`), and the functions it names. Every construct the writer can't write exactly throws
 * Unwritten, so a card is written completely or not at all.
 */

/** Something the writer can't write exactly: the card gets no script, and the reason is reported. */
export class Unwritten extends Error {}

/** Stops writing the card with this reason. */
export function unwritten(reason: string): never {
  throw new Unwritten(reason);
}

/**
 * One card's script as it is built. Functions are named s.<prefix>, s.<prefix>2...; one with the same parameters and
 * body as one already written is that one (two materials that must both be EARTH share their filter).
 */
export class Script {
  /** The lines of s.initial_effect(c), without their indentation. */
  readonly setup: string[] = [];
  /** Top-level metadata lines emitted right after s.initial_effect (used for EDOPro s.listed_* / s.material*). */
  readonly meta: string[] = [];
  private readonly functions = new Map<string, { params: string; body: string[] }>();
  /** How many of the card's strings (aux.Stringid(id,k)) are given out. */
  private strings = 0;

  constructor(
    readonly code: number,
    readonly name: string,
    readonly dialect: ScriptDialect,
  ) {}

  /** Whether neither s.initial_effect nor top-level metadata has any lines (card needs no script). */
  isEmpty(): boolean {
    return !this.setup.length && !this.meta.length;
  }

  /** A function of the script: its name (s.matfilter), the same as an identical one's. */
  fn(prefix: string, params: string, body: string[]): string {
    for (const [name, f] of this.functions)
      if (f.params === params && f.body.join("\n") === body.join("\n")) return `s.${name}`;
    let name = prefix;
    for (let n = 2; this.functions.has(name); n++) name = `${prefix}${n}`;
    this.functions.set(name, { params, body });
    return `s.${name}`;
  }

  /** An effect s.initial_effect creates and registers on the card, from its Set* calls (SetType(EFFECT_TYPE_SINGLE)). */
  effect(sets: string[]) {
    const name = `e${++this.effects}`;
    this.setup.push(`local ${name}=Effect.CreateEffect(c)`, ...sets.map((set) => `${name}:${set}`), `c:RegisterEffect(${name})`);
  }
  private effects = 0;

  /** The next of the card's strings, as a script names it (aux.Stringid(id,0)); a card has 16. */
  stringId(): string {
    if (this.strings > 15) unwritten("the script needs more than the 16 strings a card has");
    return `aux.Stringid(id,${this.strings++})`;
  }

  /** The script's text: its name as a comment, the dialect's GetID() header, s.initial_effect, meta, then its functions. */
  render(): string {
    const block = (head: string, body: string[]) => [head, ...indent(body), "end"];
    return [
      `--${this.name}`,
      this.dialect.header,
      ...block("function s.initial_effect(c)", this.setup),
      ...this.meta,
      ...[...this.functions].flatMap(([name, f]) => block(`function s.${name}(${f.params})`, f.body)),
      "",
    ].join("\n");
  }
}

/** Lines one tab further in, as card scripts are indented; a line that is a block of its own keeps its own lines. */
export function indent(lines: string[]): string[] {
  return lines.flatMap((line) => line.split("\n")).map((line) => `\t${line}`);
}

/** Flags joined into one mask (TYPE_EFFECT+TYPE_TUNER), or 0 for none. */
export const mask = (flags: string[]) => flags.join("+") || "0";

/** An expression safe to put after not, or beside and/or: one in brackets unless it is a single call or name. */
export function atomic(expression: string): string {
  return /^[\w.:]+(\([^()]*(\([^()]*\)[^()]*)*\))?$/.test(expression) ? expression : `(${expression})`;
}

/** Expressions that must all hold, in Lua; true for none. */
export function and(expressions: string[]): string {
  if (!expressions.length) return "true";
  if (expressions.length === 1) return expressions[0];
  return expressions.map((e) => (/ or /.test(e) ? atomic(e) : e)).join(" and ");
}

/** Expressions any one of which holds, in Lua; false for none. */
export function or(expressions: string[]): string {
  if (!expressions.length) return "false";
  return expressions.length === 1 ? expressions[0] : expressions.join(" or ");
}

/** A number as a script writes an archetype or counter code: 0x1047. */
export const hex = (n: number) => `0x${n.toString(16)}`;
