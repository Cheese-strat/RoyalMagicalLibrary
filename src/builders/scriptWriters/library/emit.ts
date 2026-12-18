import type { BridgeId } from "../YGOPRO/bridgeDecisions.js";
import type { ScriptDialect } from "./dialect.js";

/**
 * The Lua a duel script is made of: its dialect header, the lines of s.initial_effect, optional top-level metadata
 * (e.g. EDOPro's `s.listed_names`), and the functions it names. Every construct the writer can't write exactly throws
 * Unwritten, so a card is written completely or not at all.
 */

/** Something the writer can't write exactly: the card gets no script, and the reason is reported. */
export class Unwritten extends Error {}

/**
 * The bridge decisions a written script's encodings follow (YGOPRO/bridgeDecisions.ts, notes/rml-pipeline.md `Q-P1`):
 * returned beside the script by writeCard and read by src/check.ts, never written into RML or the `.lua`.
 * - `direct`: how many effects s.initial_effect registers on the card itself (`c:RegisterEffect(eN)` at its top level).
 * - `effects`: for each effect s.initial_effect registers on the card itself (`c:RegisterEffect(eN)` at its top level),
 *   by the order they are registered in from 1, the check's atoms of it that a decision makes ("Property +SINGLE_RANGE",
 *   "Category +GRAVE_SPSUMMON") and the decision. These are the effects registration.ts reports with no `procedure`
 *   (an aux procedure's own are), no `held` and no `global`: the nth of those is the nth here.
 * - `types`: each of those effects' SetType, as the script writes it (EFFECT_TYPE_SINGLE+EFFECT_TYPE_TRIGGER_O), so the
 *   check can confirm the nth is the same effect before it cites a tag.
 * - `setup`: setup atoms ("setup only in ours: aux.X") a decision makes.
 * - `functions`: decisions in the script's functions (an operation's face-up check), which the check doesn't compare.
 */
export interface Bridge {
  direct: number;
  effects: Map<number, Map<string, BridgeId>>;
  types: Map<number, string>;
  setup: Map<string, BridgeId>;
  functions: Set<BridgeId>;
}

/** Where a bridge tag is: on the effect s.initial_effect will create from these Set* calls, or on a setup atom. */
export type BridgeOn = { sets: string[]; atoms: string[] } | { setup: string };

/** Stops writing the card with this reason. */
export function unwritten(reason: string): never {
  throw new Unwritten(reason);
}

/**
 * One card's script as it is built, and every name in it that must not be given twice: its functions (s.<prefix>,
 * s.<prefix>2...; one with the same parameters and body as one already written is that one, so two materials that must
 * both be EARTH share their filter), the effects s.initial_effect declares, its strings and its flag codes.
 */
export class Script {
  /** The lines of s.initial_effect(c), without their indentation. */
  readonly setup: string[] = [];
  /** Top-level metadata lines emitted right after s.initial_effect (used for EDOPro s.listed_* / s.material*). */
  readonly meta: string[] = [];
  private readonly functions = new Map<string, { params: string; body: string[] }>();
  /** How many of the card's strings (aux.Stringid(id,k)) are given out. */
  private strings = 0;
  /** How many effects s.initial_effect declares (e1, e2...). */
  private handles = 0;
  /** How many of each numbered name or key are given out (global_check, custom_code, the k of s[k]). */
  private readonly counts = new Map<string, number>();
  /** What the script writes once however many effects ask for it, by its key. */
  private readonly written = new Map<string, unknown>();
  /** The flag offsets (k in id+o*k) in use: those the card's own limits use and those given out. */
  private readonly flagOffsets = new Set<number>();
  /** The last offset autoFlag gave out. */
  private autoFlagOffset = 0;
  /** Where globalFlags looks for free offsets next. */
  private globalFlagOffset = 0;
  /** Index in `setup` where `writeListed` lines belong (set right after `writeRules` runs). */
  listedAt = 0;
  /**
   * Flag code (e.g. `id`) when `writeSummonLimit` uses the Fusion+PROCEDURE flag idiom instead of `SetSPSummonOnce`,
   * read by `SPSUMMON_CONDITION` and `PROCEDURE` Summons on the same card.
   */
  summonLimitFlag?: string;
  /** Card codes already registered in YGOPro's `card_code_list` by setup helpers (e.g. EnableChangeCode, AddFusionProc*). */
  readonly implicitCodes = new Set<number>();
  /** Material card codes already registered in YGOPro's `mt.material` by AddFusionProc*. */
  readonly implicitMaterialCodes = new Set<number>();
  /** Bridge tags on Set* call lists not yet registered (effect() moves them to its handle), by the list itself. */
  private readonly pendingBridge = new WeakMap<string[], Map<string, BridgeId>>();
  /** Bridge tags on the effects s.initial_effect creates, by handle (e1, e2...). */
  private readonly handleBridge = new Map<string, Map<string, BridgeId>>();
  private readonly setupBridge = new Map<string, BridgeId>();
  private readonly functionBridge = new Set<BridgeId>();

  constructor(
    readonly code: number,
    readonly name: string,
    readonly dialect: ScriptDialect,
  ) {}

  /** Inserts `writeListed` setup lines at `listedAt` so they stay in setup order after `writeSummons`/`writeEffects` populate `implicit*`. */
  insertListedSetup(lines: string[]): void {
    if (!lines.length) return;
    this.setup.splice(this.listedAt, 0, ...lines);
    this.listedAt += lines.length;
  }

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

  /**
   * The name of the next effect s.initial_effect declares: e1, e2... Every effect there is named here, whatever writes
   * it, so no two share a name.
   */
  handle(): string {
    return `e${++this.handles}`;
  }

  /** An effect s.initial_effect creates and registers on the card, from its Set* calls (SetType(EFFECT_TYPE_SINGLE)). */
  effect(sets: string[]): string {
    const name = this.handle();
    this.setup.push(`local ${name}=Effect.CreateEffect(c)`, ...sets.map((set) => `${name}:${set}`), `c:RegisterEffect(${name})`);
    const tags = this.pendingBridge.get(sets);
    if (tags) this.handleBridge.set(name, tags);
    return name;
  }

  /**
   * Tags what the script emits with a bridge decision (YGOPRO/bridgeDecisions.ts): the check's atoms of the effect that
   * will be created from `sets` (tags on a list that is never given to effect() are dropped, as a temporary effect's
   * are), a setup atom, or, with nothing, the decision as one the script's functions follow.
   */
  bridge(decision: BridgeId, on?: BridgeOn): void {
    if (!on) this.functionBridge.add(decision);
    else if ("setup" in on) this.setupBridge.set(on.setup, decision);
    else {
      const tags = this.pendingBridge.get(on.sets) ?? new Map<string, BridgeId>();
      this.pendingBridge.set(on.sets, tags);
      for (const atom of on.atoms) tags.set(atom, decision);
    }
  }

  /**
   * The bridge side-table of the script as it stands: its tagged effects by the order s.initial_effect registers them on
   * the card in (the top-level `c:RegisterEffect(eN)` lines, whatever wrote them), with each one's SetType (a clone's is
   * its original's unless it sets its own).
   */
  bridgeTable(): Bridge {
    const lines = this.setup.flatMap((line) => line.split("\n"));
    const types = new Map<string, string>();
    const bridge: Bridge = {
      direct: 0,
      effects: new Map(),
      types: new Map(),
      setup: new Map(this.setupBridge),
      functions: new Set(this.functionBridge),
    };
    let ordinal = 0;
    for (const line of lines) {
      const clone = /^local (e\d+)=(e\d+):Clone\(\)$/.exec(line);
      if (clone && types.has(clone[2])) types.set(clone[1], types.get(clone[2])!);
      const type = /^(e\d+):SetType\((.*)\)$/.exec(line);
      if (type) types.set(type[1], type[2]);
      const registered = /^c:RegisterEffect\((e\d+)(,true)?\)$/.exec(line);
      if (!registered) continue;
      ordinal += 1;
      const setType = types.get(registered[1]);
      if (setType !== undefined) bridge.types.set(ordinal, setType);
      const tags = this.handleBridge.get(registered[1]);
      if (tags?.size) bridge.effects.set(ordinal, new Map(tags));
    }
    bridge.direct = ordinal;
    return bridge;
  }

  /** How many of a kind the script gave out before this one: 0 the first time. */
  count(kind: string): number {
    const n = this.counts.get(kind) ?? 0;
    this.counts.set(kind, n + 1);
    return n;
  }

  /** The next of a name the script has several of, numbered as scripts number them: global_check, global_check2... */
  numbered(name: string): string {
    const n = this.count(name);
    return n ? `${name}${n + 1}` : name;
  }

  /**
   * What the script writes once however many effects ask for it (a duel-wide check two conditions read): written the
   * first time its key is asked for, the same thing after.
   */
  once<T>(key: string, write: () => T): T {
    if (!this.written.has(key)) this.written.set(key, write());
    return this.written.get(key) as T;
  }

  /** The next of the card's strings, as a script names it (aux.Stringid(id,0)); a card has 16. */
  stringId(): string {
    if (this.strings > 15) unwritten("the script needs more than the 16 strings a card has");
    return `aux.Stringid(id,${this.strings++})`;
  }

  /**
   * A description as the script writes it: one of the card's own strings as aux.Stringid(id,k), another card's by its
   * number, and the card's next string when RML gives none.
   */
  description(description?: number): string {
    if (description === undefined) return this.stringId();
    return Math.floor(description / 16) === this.code ? `aux.Stringid(id,${description % 16})` : String(description);
  }

  /** Keeps the flag offsets the card's own limits use (a mode's once per turn), so none given out below is one of them. */
  reserveFlags(...offsets: number[]): void {
    for (const offset of offsets) if (offset >= 0) this.flagOffsets.add(offset);
  }

  /**
   * The flag an effect keeps its own count in (a chain limit's, a deferred draw's): its limit's counter when it has one,
   * the next free offset from 1 when not.
   */
  autoFlag(counter?: number): string {
    if (counter !== undefined) {
      this.flagOffsets.add(counter);
      return this.dialect.flagCode(counter);
    }
    do this.autoFlagOffset += 1;
    while (this.flagOffsets.has(this.autoFlagOffset));
    this.flagOffsets.add(this.autoFlagOffset);
    return this.dialect.flagCode(this.autoFlagOffset);
  }

  /** The first of `needed` free flag offsets in a row, for a duel-wide global check, counted from 0. */
  globalFlags(needed = 1): number {
    let base = this.globalFlagOffset;
    while (Array.from({ length: needed }, (_, i) => base + i).some((offset) => this.flagOffsets.has(offset))) base += 1;
    for (let i = 0; i < needed; i++) this.flagOffsets.add(base + i);
    this.globalFlagOffset = base + needed;
    return base;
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
