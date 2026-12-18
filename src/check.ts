import type { Bridge } from "./builders/scriptWriters/library/emit.js";
import type { BridgeId } from "./builders/scriptWriters/YGOPRO/bridgeDecisions.js";
import type { Ruled } from "./lib/cardSchema.js";
import type { Library } from "./lib/library.js";
import { readRegistration, type RegisteredEffect, type Registration } from "./lib/registration.js";
import type { Rulings } from "./lib/rulings.js";
import type { Ruling } from "./lib/rulingSchema.js";

/**
 * Set* calls left out of the comparison, each with its reason: they don't
 * change what the card does (Cheesestrat, 2026-11-07).
 */
export const IGNORED: Record<string, string> = {
  SetDescription: "the text shown for the effect, a string id",
  SetHintTiming: "a hint: when the client offers the effect",
};

/**
 * Our script against MyCard's, by what each registers when ocgcore loads it:
 * MATCHES when every setup call and every effect is the same (in any order),
 * with function names left out, since they are the author's (s.target and
 * s.sptg are the same), IGNORED's calls left out, the card's own count-limit
 * codes compared up to renaming, and the procedure arguments procedure.lua
 * makes the same compared as one; ENGINE_ERROR when ocgcore reported an error
 * loading ours. MyCard's scripts are written by volunteers, not Konami, so a
 * difference says where to look, not which is wrong.
 *
 * EXPLAINED when every difference is explained by a ruling (explain): the card
 * read without that ruling doesn't have it, so MyCard's script disagrees with
 * the ruling there; or by a bridge decision (explainByBridge): the writer
 * tagged it as an encoding it chose for ocgcore (YGOPRO/bridgeDecisions.ts).
 * NO_REFERENCE_SCRIPT when neither custom/scripts/ nor MyCard has a script for
 * the card (for example a custom or unreleased card) and our script loaded
 * cleanly in ocgcore.
 * DIFFERS when at least one isn't: a person looks at those
 * (notes/rml-pipeline.md, "The check against MyCard's scripts").
 */
export type CheckStatus = "MATCHES" | "EXPLAINED" | "DIFFERS" | "NO_REFERENCE_SCRIPT" | "ENGINE_ERROR";

export interface Check {
  status: CheckStatus;
  /** For reading: a line for each setup call or effect only one script has, and one for each pair of effects that differ. */
  differences: string[];
  /** The same differences one by one (a setup call, an effect, one Set* call, one flag of Type, Category, Property or Range), each with what explains it. */
  atoms: Difference[];
  /** What each registers, a line for each setup call and effect. */
  official: string[];
  ours: string[];
  /** What ours registers without the values: its setup calls' names, and each effect's By, Type and Code, in order. */
  shape: string;
  /** What the writer's bridge side-table said, when checkScript was given one (explainByBridge). */
  bridge?: BridgeCheck;
}

/** How a check read the writer's bridge side-table. */
export interface BridgeCheck {
  /**
   * Whether its effects line up with what ours registers: as many effects registered directly on the card (none of an
   * aux procedure's, held or global) as the writer numbered, each with the SetType the writer wrote. When they don't,
   * no tag is cited, and the report counts the card.
   */
  aligned: boolean;
  /** The decisions the script's functions follow, which the check doesn't compare (an operation's face-up check). */
  functions: BridgeId[];
}

/** One difference between the two scripts. */
export interface Difference {
  /** Which pair of effects it is in, when it is in one: "MyCard's #5 / our #5". */
  pair?: string;
  /** What it is, as it reads: "Property +DAMAGE_STEP" (+ only ours has it, - only MyCard's), "setup only in MyCard's: aux.AddCodeList(…)". */
  text: string;
  /** What it is, the same on every card that has it: "Property +DAMAGE_STEP", "setup only in MyCard's: aux.AddCodeList". */
  atom: string;
  /**
   * The same difference in another check of the card, whatever our effects are numbered (MyCard's side doesn't change),
   * and the place it is at: one of MyCard's effects ("#5"), a setup call, an effect only ours has.
   */
  key: string;
  place: string;
  /** The rulings that explain it (explain): without any one of them, the card doesn't have it. */
  rulings: string[];
  /** The bridge decisions that explain it (explainByBridge): the writer tagged it as an encoding it chose for ocgcore. */
  bridges: BridgeId[];
  /** Our effect it is in, by its registered index, when it is in a pair of effects. */
  ours?: number;
}

/** Whether a difference is explained, by a ruling or a bridge decision. */
export const explained = (difference: Difference) => difference.rulings.length > 0 || difference.bridges.length > 0;

/** A difference's line: where and what. */
export const lineOf = (difference: Difference) => (difference.pair ? `${difference.pair}: ${difference.text}` : difference.text);

/** The lines of differences: one for each pair of effects, with what differs in it joined by "; ". */
function linesOf(atoms: Difference[]): string[] {
  const lines: string[] = [];
  const pairs = new Map<string, number>();
  for (const atom of atoms) {
    const at = atom.pair === undefined ? undefined : pairs.get(atom.pair);
    if (at !== undefined) lines[at] += `; ${atom.text}`;
    else {
      if (atom.pair !== undefined) pairs.set(atom.pair, lines.length);
      lines.push(lineOf(atom));
    }
  }
  return lines;
}

const difference = (text: string, atom: string, key: string, place: string, pair?: string, ours?: number): Difference => ({
  pair,
  text,
  atom,
  key,
  place,
  rulings: [],
  bridges: [],
  ...(ours === undefined ? {} : { ours }),
});

/** One effect's Set* calls, the last of each (a later call replaces an earlier one), named for reading. */
type Calls = Map<string, string>;

/** An effect as registered: its calls as they read, and as they are compared (see equivalent and countCode). */
interface Effect {
  index: number;
  calls: Calls;
  compared: Calls;
}

const NO_SCRIPT: Registration = { setup: [], merged: new Map(), effects: new Map(), errors: [] };

/**
 * Compares our script (null: the card needs none) with MyCard's (none when it has no file). With the writer's bridge
 * side-table, the differences it tags are explained by their bridge decisions (explainByBridge).
 */
export function checkScript(library: Library, code: number, script: string | null, bridge?: Bridge): Check {
  const hasReference = Boolean(library.script(`c${code}.lua`));
  const official = hasReference ? readRegistration(library, code) : NO_SCRIPT;
  const ours = script === null ? NO_SCRIPT : library.withScript(code, script, () => readRegistration(library, code));
  const card = cardOf(library, code);
  const setup = (registration: Registration) =>
    registration.setup.map((call) => {
      const line = setupLine(call);
      return { line, compared: equivalent(line, card) };
    });
  const effects = (registration: Registration) =>
    [...registration.effects].map(([index, effect]): Effect => {
      const calls = callsOf(library, effect);
      return { index, calls, compared: comparedCalls(calls, card) };
    });
  const [theirSetup, ourSetup] = [setup(official), setup(ours)];
  const [theirs, mine] = [effects(official), effects(ours)];
  const errorAtoms = ours.errors.map((error) =>
    difference(`our script: the engine reported: ${error}`, "engine error", `error ${error}`, "error"),
  );
  const noReference = !hasReference && (script !== null || Boolean(library.isCustom?.(code)));
  const [onlyTheirSetup, onlyOurSetup] = noReference
    ? [[], []]
    : unmatched(theirSetup, ourSetup, (x, y) => x.compared === y.compared);
  const atoms = noReference
    ? errorAtoms
    : [
        ...errorAtoms,
        ...[...onlyTheirSetup.map((call) => ({ ...call, side: "MyCard's" })), ...onlyOurSetup.map((call) => ({ ...call, side: "ours" }))].map(
          ({ line, compared, side }) => {
            const atom = `setup only in ${side}: ${callName(line)}`;
            return difference(`setup only in ${side}: ${line}`, atom, `${atom} ${compared}`, atom);
          },
        ),
        ...effectDifferences(theirs, mine, card),
      ];
  const check: Check = {
    status: ours.errors.length
      ? "ENGINE_ERROR"
      : noReference
        ? "NO_REFERENCE_SCRIPT"
        : atoms.length
          ? "DIFFERS"
          : "MATCHES",
    differences: linesOf(atoms),
    atoms,
    official: [...theirSetup.map(({ line }) => `SETUP ${line}`), ...theirs.map(({ index, calls }) => effectLine(index, calls))],
    ours: [...ourSetup.map(({ line }) => `SETUP ${line}`), ...mine.map(({ index, calls }) => effectLine(index, calls))],
    shape: JSON.stringify([ourSetup.map(({ line }) => callName(line)), mine.map(kindOf)]),
  };
  if (bridge && script !== null) {
    const direct = [...ours.effects]
      .filter(([, effect]) => !effect.procedure && !effect.held && !effect.global)
      .sort(([a], [b]) => a - b)
      .map(([index]) => ({ index, type: mine.find((effect) => effect.index === index)?.calls.get("Type") }));
    explainByBridge(check, bridge, direct);
  }
  return check;
}

// ---- explained by a bridge decision ----

/** A SetType as the writer writes it (EFFECT_TYPE_SINGLE+EFFECT_TYPE_TRIGGER_O) as the check reads it (SINGLE|TRIGGER_O), when it is only names. */
function writtenType(text: string): string | undefined {
  const names = text.split("+");
  if (!names.every((name) => /^EFFECT_TYPE_[A-Z_]+$/.test(name))) return undefined;
  return names.map((name) => name.slice("EFFECT_TYPE_".length)).sort().join("|");
}

/**
 * Which differences the writer's bridge decisions explain (notes/rml-pipeline.md `Q-P1`): one in a pair of effects when
 * the writer tagged that atom on our effect, found by the order it is registered directly on the card in (direct: our
 * registered effects that aren't an aux procedure's, held or global, in order, with their Type), and a setup call the
 * writer tagged. Nothing is worked out here: the writer named the decision where it made it. The tags are cited only
 * when the effects line up (as many as the writer numbered, each with the SetType the writer wrote). A DIFFERS check
 * whose differences are then all explained, by rulings or bridge decisions, is EXPLAINED.
 */
export function explainByBridge(check: Check, bridge: Bridge, direct: { index: number; type?: string }[]): void {
  const ordinal = new Map(direct.map(({ index }, i) => [index, i + 1]));
  const aligned =
    direct.length === bridge.direct &&
    direct.every(({ type }, i) => {
      const written = bridge.types.get(i + 1);
      const expected = written === undefined ? undefined : writtenType(written);
      return expected === undefined || expected === (type ?? "").split("|").sort().join("|");
    });
  check.bridge = { aligned, functions: [...bridge.functions] };
  if (!aligned) return;
  for (const atom of check.atoms) {
    const at = atom.ours === undefined ? undefined : ordinal.get(atom.ours);
    const decision = at === undefined ? bridge.setup.get(atom.atom) : bridge.effects.get(at)?.get(atom.atom);
    if (decision && !atom.bridges.includes(decision)) atom.bridges.push(decision);
  }
  if (check.status === "DIFFERS" && check.atoms.every(explained)) check.status = "EXPLAINED";
}

// ---- explained differences ----

/**
 * How far a ruling's word goes (notes/rml-pipeline.md, "Sources"): OFFICIAL with a source other than a person's word
 * (Konami's database, the rulebook, a head judge, TCG text); PLAYER with only Cheesestrat's word, which explains with a
 * warning; NONE with no one's word but someone else's (Claude's), which isn't a ruling and explains nothing.
 */
export type Standing = "OFFICIAL" | "PLAYER" | "NONE";

export function standing(ruling: Ruling): Standing {
  if (ruling.sources.some((source) => source.from !== "PLAYER")) return "OFFICIAL";
  if (ruling.sources.some((source) => source.from === "PLAYER" && /^Cheesestrat\b/.test(source.by))) return "PLAYER";
  return "NONE";
}

/**
 * Which of a DIFFERS check's differences the rulings explain, and its status from that: EXPLAINED when they all are.
 * A ruling explains a difference when the card read without it (and only it), its script written and checked again
 * (recheck; undefined when it then doesn't read or isn't written), doesn't have that difference, nor any other at the
 * same place: there, without the ruling, the two scripts agree. (A difference that only turns into another, an effect
 * that pairs with another of ours, a setup call with other arguments, isn't explained.) When the card without the ruling
 * registers other effects or setup calls (its shape changes), places don't line up: the ruling then explains only if
 * the card without it has no difference the card with it hasn't. So a ruling explains only where it gave the card a
 * value: its own target decides, and nothing is written twice. The rulings tried are those that gave
 * the card a value (its ruled tags: ADDITION and CARD rulings), except those whose standing is NONE: a value the text's
 * own words gave (the grammar's, MEANING rulings included) is never explained.
 */
export function explain(check: Check, rulings: Ruling[], recheck: (ruling: string) => Check | undefined): void {
  if (check.status !== "DIFFERS") return;
  for (const ruling of rulings) {
    if (standing(ruling) === "NONE") continue;
    const without = recheck(ruling.id);
    if (!without || without.status === "ENGINE_ERROR") continue;
    const keys = new Set(check.atoms.map((atom) => atom.key));
    const still = new Set(without.atoms.map((atom) => atom.key));
    const added = without.atoms.filter((atom) => !keys.has(atom.key));
    const changed = new Set(added.map((atom) => atom.place));
    const agrees = (atom: Difference) =>
      !still.has(atom.key) && (without.shape === check.shape ? !changed.has(atom.place) : !added.length);
    for (const atom of check.atoms) if (agrees(atom)) atom.rulings.push(ruling.id);
  }
  if (check.atoms.every(explained)) check.status = "EXPLAINED";
}

/**
 * explain for a card read into RML (pipeline.ts's CardBuild): the rulings tried are those its ruled tags name, and the
 * card without one is built again by rebuild, with every ruling but that one taken into account.
 */
export function explainCard(library: Library, check: Check, ruled: Ruled[] | undefined, rebuild: (rulings: Rulings) => Check | undefined): void {
  const ids = [...new Set((ruled ?? []).flatMap((tag) => tag.rulings))];
  explain(
    check,
    ids.map((id) => library.rulings.get(id)),
    (id) => rebuild(library.rulings.where((ruling) => ruling.id !== id)),
  );
}

// ---- reading what each registers ----

/** Function names in a value, which are the script author's, as one name: s.sptg is s.function. */
const anonymous = (value: string) => value.replace(/\bs\.[A-Za-z_][A-Za-z0-9_]*/g, "s.function");

const setupLine = ([name, args]: [string, string]) => `${name}(${anonymous(args)})`;

/** A setup line's call without its arguments: "aux.AddCodeList". */
const callName = (line: string) => line.replace(/\(.*$/s, "");

function callsOf(library: Library, effect: RegisteredEffect): Calls {
  const { constants } = library;
  const calls: Calls = new Map();
  if (effect.procedure) calls.set("By", effect.procedure);
  if (effect.held) calls.set("Held", "true");
  if (effect.global) calls.set("Global", `seat ${effect.global.seat}${effect.global.once ? ", once" : ""}`);
  const type = Number([...effect.sets].reverse().find(([setter]) => setter === "SetType")?.[1][0] ?? 0);
  // An effect that happens on an event has an EVENT_ code; one that applies has an EFFECT_ code
  const onEvent = constants.flags("EFFECT_TYPE_", type).some((t) => /^(ACTIVATE|TRIGGER_[OF]|QUICK_[OF]|CONTINUOUS)$/.test(t));
  const flags = (prefix: string) => (arg: string) => (/^\d+$/.test(arg) ? constants.flags(prefix, Number(arg)).join("|") || "0" : arg);
  const name = (prefix: string) => (arg: string) => (/^\d+$/.test(arg) ? constants.name(prefix, Number(arg)) : arg);
  const NAMED: Record<string, (arg: string, i: number) => string> = {
    SetType: flags("EFFECT_TYPE_"),
    SetCategory: flags("CATEGORY_"),
    SetProperty: (arg, i) => flags(i === 0 ? "EFFECT_FLAG_" : "EFFECT_FLAG2_")(arg),
    SetRange: flags("LOCATION_"),
    SetTargetRange: flags("LOCATION_"),
    SetReset: flags("RESET_"),
    SetCode: name(onEvent ? "EVENT_" : "EFFECT_"),
  };
  for (const [setter, args] of effect.sets) {
    if (setter in IGNORED) continue;
    const named = NAMED[setter];
    calls.set(setter.slice("Set".length), args.map((arg, i) => anonymous(named ? named(arg, i) : arg)).join(", "));
  }
  return calls;
}

const effectLine = (index: number, calls: Calls) => `#${index} ${[...calls].map(([k, v]) => `${k}=${v}`).join(" ")}`;
const key = (calls: Calls) => JSON.stringify([...calls].sort());

// ---- what is compared as the same ----

/** What the comparison needs to know of the card itself. */
interface CardFacts {
  code: number;
  /** Its Link Rating, for a Link Monster. */
  link?: number;
}

const TYPE_LINK = 0x4000000;

function cardOf(library: Library, code: number): CardFacts {
  const row = library.db.exec("SELECT type, level FROM datas WHERE id = ?", [code])[0]?.values[0];
  const [type, level] = (row ?? [0, 0]).map(Number);
  return { code, link: type & TYPE_LINK ? level : undefined };
}

/**
 * A call as it is compared: written another way that procedure.lua makes the same.
 * - aux.Tuner(nil) and aux.NonTuner(nil) are aux.Tuner() and aux.NonTuner(): procedure.lua:42-53 packs what follows f
 *   (none either way) and checks not f (nil either way). Not aux.NonTuner(f,nil): f is then called with one more argument.
 * - aux.AddLinkProcedure(f,min) and (f,min,nil) are (f,min,LR) with LR the card's Link Rating: procedure.lua:2129, "if
 *   max==nil then max=c:GetLink() end". And gf, a named parameter, is nil whether a nil is given or none.
 * - aux.AddCodeList / aux.AddMaterialCodeList / aux.AddSetNameMonsterList record sets in utility.lua:498-565, so
 *   argument order and duplicate entries make no difference.
 */
export function equivalent(text: string, card: CardFacts): string {
  const out = text.replace(/\baux\.(Non)?Tuner\(nil\)/g, "aux.$1Tuner()");
  const list = /^aux\.(AddCodeList|AddMaterialCodeList|AddSetNameMonsterList)\((.*)\)$/s.exec(out);
  if (list) {
    const args = [...new Set(topLevelArguments(list[2]))].sort((a, b) =>
      /^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : a.localeCompare(b),
    );
    return `aux.${list[1]}(${args.join(",")})`;
  }
  const link = /^aux\.AddLinkProcedure\((.*)\)$/s.exec(out);
  if (!link || card.link === undefined) return out;
  const args = topLevelArguments(link[1]);
  if (args[2] === undefined || args[2] === "nil") args[2] = String(card.link);
  while (args.length > 3 && args[args.length - 1] === "nil") args.pop();
  return `aux.AddLinkProcedure(${args.join(",")})`;
}

/** The arguments of a call, split at the commas that aren't inside another call's parentheses. */
function topLevelArguments(text: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      args.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (text.length) args.push(text.slice(start));
  return args;
}

/** ocgcore's count-limit code bits (constant.lua:879-881): a limit with one is counted apart from the code without it. */
const COUNT_BITS: [number, string][] = [
  [0x10000000, "OATH"],
  [0x20000000, "DUEL"],
  [0x40000000, "CHAIN"],
];

/**
 * A count limit's code ("1, 13597786") when it is one of the card's own: its code, or its code plus o, 2o and so on
 * (GetID in utility.lua: o is 1, or 100 for a code of 100000000 or more), with any of COUNT_BITS. Which own code a
 * script uses is the author's choice, like a function's name: compared is the limit with the code left out ("1,
 * code+OATH"), and pairedEffects checks the codes up to renaming. Another card's code (a limit shared with it) isn't.
 */
function countCode(value: string | undefined, card: CardFacts): { code: number; compared: string } | undefined {
  const parts = /^(\d+), (\d+)$/.exec(value ?? "");
  if (!parts) return undefined;
  const code = Number(parts[2]);
  const bits = COUNT_BITS.filter(([bit]) => code & bit);
  const base = bits.reduce((rest, [bit]) => rest - bit, code);
  const step = (base - card.code) / (card.code < 100000000 ? 1 : 100);
  if (!Number.isInteger(step) || step < 0 || step >= 32) return undefined;
  return { code, compared: `${parts[1]}, code${bits.map(([, name]) => `+${name}`).join("")}` };
}

function comparedCalls(calls: Calls, card: CardFacts): Calls {
  const compared: Calls = new Map();
  for (const [setter, value] of calls)
    compared.set(setter, setter === "CountLimit" ? (countCode(value, card)?.compared ?? value) : equivalent(value, card));
  return compared;
}

// ---- pairing and comparing effects ----

/** What is in one list and not the other, counting repeats: [only in a, only in b]. */
function unmatched<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): [T[], T[]] {
  const rest = [...b];
  const onlyA = a.filter((x) => {
    const i = rest.findIndex((y) => same(x, y));
    if (i === -1) return true;
    rest.splice(i, 1);
    return false;
  });
  return [onlyA, rest];
}

/**
 * MyCard's effects paired with ours: those that are the same, in any order; then the rest by best match, the pairs
 * with the same Type and Code first, then those with the fewest calls that differ, then the most the same, then those
 * nearest in order. Two effects with neither the same Type nor the same Code aren't paired: each is an effect only one
 * script has.
 */
function pairedEffects(theirs: Effect[], mine: Effect[]): { pairs: [Effect, Effect][]; onlyTheirs: Effect[]; onlyMine: Effect[] } {
  const pairs: [Effect, Effect][] = [];
  const restMine = [...mine];
  const restTheirs = theirs.filter((x) => {
    const i = restMine.findIndex((y) => key(y.compared) === key(x.compared));
    if (i === -1) return true;
    pairs.push([x, restMine.splice(i, 1)[0]]);
    return false;
  });
  const same = (x: Effect, y: Effect, setter: string) => x.compared.get(setter) === y.compared.get(setter);
  const candidates = restTheirs
    .flatMap((x, i) =>
      restMine.map((y, j) => {
        const setters = [...new Set([...x.compared.keys(), ...y.compared.keys()])];
        const equal = setters.filter((setter) => same(x, y, setter)).length;
        return {
          x,
          y,
          typeAndCode: same(x, y, "Type") && same(x, y, "Code"),
          either: same(x, y, "Type") || same(x, y, "Code"),
          differ: setters.length - equal,
          equal,
          distance: Math.abs(i - j),
        };
      }),
    )
    .filter((candidate) => candidate.either)
    .sort(
      (a, b) =>
        Number(b.typeAndCode) - Number(a.typeAndCode) || a.differ - b.differ || b.equal - a.equal || a.distance - b.distance,
    );
  const paired = new Set<Effect>();
  for (const { x, y } of candidates) {
    if (paired.has(x) || paired.has(y)) continue;
    pairs.push([x, y]);
    paired.add(x).add(y);
  }
  pairs.sort(([a], [b]) => a.index - b.index);
  return { pairs, onlyTheirs: restTheirs.filter((x) => !paired.has(x)), onlyMine: restMine.filter((y) => !paired.has(y)) };
}

/**
 * The pairs whose count-limit codes aren't the same up to renaming: a renaming of the card's own codes that is one to
 * one, so it keeps which effects share a code (the bits are compared already, in countCode's compared). The first pair
 * that maps a code decides it.
 */
function renamedApart(pairs: [Effect, Effect][], card: CardFacts): Set<[Effect, Effect]> {
  const forward = new Map<number, number>();
  const back = new Map<number, number>();
  const apart = new Set<[Effect, Effect]>();
  for (const pair of pairs) {
    const [a, b] = pair.map((effect) => countCode(effect.calls.get("CountLimit"), card));
    if (!a || !b || a.compared !== b.compared) continue;
    if ((forward.get(a.code) ?? b.code) !== b.code || (back.get(b.code) ?? a.code) !== a.code) {
      apart.add(pair);
    } else {
      forward.set(a.code, b.code);
      back.set(b.code, a.code);
    }
  }
  return apart;
}

/** The setters whose values are flags joined by "|" (Property's second argument after ", "): compared flag by flag. */
const FLAG_SETTERS = new Set(["Type", "Category", "Property", "Range"]);
const flagsOf = (value: string | undefined) => (value ?? "").split(/\||, /).filter((flag) => flag && flag !== "0");

function effectDifferences(theirs: Effect[], mine: Effect[], card: CardFacts): Difference[] {
  const { pairs, onlyTheirs, onlyMine } = pairedEffects(theirs, mine);
  const apart = renamedApart(pairs, card);
  const out: Difference[] = [];
  for (const pair of pairs) {
    const [x, y] = pair;
    const where = `MyCard's #${x.index} / our #${y.index}`;
    for (const setter of new Set([...x.compared.keys(), ...y.compared.keys()])) {
      const [p, q] = [x.compared.get(setter), y.compared.get(setter)];
      if (p === q) continue;
      if (FLAG_SETTERS.has(setter)) {
        const [ps, qs] = [flagsOf(p), flagsOf(q)];
        const flag = (sign: string, f: string) =>
          difference(`${setter} ${sign}${f}`, `${setter} ${sign}${f}`, `#${x.index} ${setter} ${sign}${f}`, `#${x.index}`, where, y.index);
        out.push(...qs.filter((f) => !ps.includes(f)).map((f) => flag("+", f)));
        out.push(...ps.filter((f) => !qs.includes(f)).map((f) => flag("-", f)));
      } else {
        out.push(
          difference(
            `${setter} ${x.calls.get(setter) ?? "(none)"} / ${y.calls.get(setter) ?? "(none)"}`,
            `${setter} ${p ?? "(none)"} / ${q ?? "(none)"}`,
            `#${x.index} ${setter}`,
            `#${x.index}`,
            where,
            y.index,
          ),
        );
      }
    }
    if (apart.has(pair))
      out.push(
        difference(
          `CountLimit ${x.calls.get("CountLimit")} / ${y.calls.get("CountLimit")}: shares its code with other effects differently`,
          "CountLimit: a code shared differently",
          `#${x.index} CountLimit`,
          `#${x.index}`,
          where,
          y.index,
        ),
      );
  }
  for (const x of onlyTheirs)
    out.push(difference(`effect only in MyCard's: ${effectLine(x.index, x.calls)}`, `effect only in MyCard's: ${kindOf(x)}`, `-effect #${x.index}`, `#${x.index}`));
  for (const y of onlyMine) {
    const atom = `effect only in ours: ${kindOf(y)}`;
    out.push(difference(`effect only in ours: ${effectLine(y.index, y.calls)}`, atom, `+effect ${key(y.compared)}`, atom));
  }
  return out;
}

/** An effect in a few words, the same on every card: "Type=SINGLE|TRIGGER_O Code=TO_GRAVE". */
const kindOf = (effect: Effect) =>
  ["By", "Type", "Code"]
    .filter((setter) => effect.calls.has(setter))
    .map((setter) => `${setter}=${effect.calls.get(setter)}`)
    .join(" ");
