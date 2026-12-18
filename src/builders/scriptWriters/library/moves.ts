import type {
  CardFilter,
  CardRef,
  CardSchema,
  EffectSchema,
  Move,
  MoveName,
  Need,
  Part,
  PickCount,
  Side,
} from "../../../lib/cardSchema.js";
import { createGlobalCheckResolver, flagAvailable, type FlagLimit, flagUse, type Reset, writeReset, writeTempBanish } from "./advanced.js";
import { Bindings } from "./bindings.js";
import {
  cardRefExpr,
  conditions,
  type ConditionContext,
  counterRemoval,
  declaredRef,
  detachedFrom,
  effectRefExpr,
  flagCodeExpr,
  isGroupRef,
  player,
  valueExpr,
} from "./conditions.js";
import { cannotChooseGuard, writeGivenTrigger, writeTemporaryEffectLines } from "./effects.js";
import { and, atomic, hex, indent, mask, Script, Unwritten, unwritten } from "./emit.js";
import { compilePickRequires, expression, filterWithArgs, type SummonZones } from "./filters.js";
import {
  type SummonMoveResult,
  materialsIncludeThisCard,
  writeBothFieldsSummon,
  writeExtraDeckSummon,
  writeFusionSummon,
  writeNormalSummon,
  writeRitualSummon,
  writeTokenSummon,
  trapMonsterDeclarable,
  writeTrapMonsterSummon,
} from "./summonMoves.js";
import { constant, locations, reasonMask } from "./tables.js";
import type { TokenStatsLookup } from "./tokenStats.js";

/**
 * Activated effect compilation: `SetCost`, `SetTarget` (including `chkc`, `chk==0`, `Duel.SelectTarget`, and
 * `Duel.SetOperationInfo`), `SetOperation` (`Part`/`Link` sequencing, chain relation guards, `NecroValleyFilter`,
 * hidden-zone `ConfirmCards`, every move: Summons through summonMoves.ts, resets, temporary banishes and memory through
 * advanced.ts). Anything unhandled stops the card with `Unwritten`.
 */

export interface MoveContext {
  script: Script;
  card: CardSchema;
  effect: EffectSchema;
  /** Unified binding table for cost, target, event, operation-part, declared, and moved references. */
  bindings: Bindings;
  counted: Need[];
  /** True when cost pays by moving a monster out of tp's MZone before resolution Summons. */
  costFreesMzone: boolean;
  /**
   * Whether the moves resolve as a chain link: false for an AUTO (continuous) effect, which applies outside any chain,
   * so `IsRelateToEffect(e)` would never hold there.
   */
  inChain: boolean;
  /** Optional `cards.cdb` token & trap-monster stat lookup. */
  tokenStats?: TokenStatsLookup;
  /** Memoized duel-wide global check resolver for `happened` and `activations`. */
  globalCheck: ConditionContext["globalCheck"];
  /** Cached summon move compilations (`RITUAL_SUMMON`, `FUSION_SUMMON`, `{ token }`, etc.). */
  summonResults: Map<Move, SummonMoveResult>;
  /** Moves folded into another move (e.g. `{ token }` paired with `GIVE_EFFECT` `SET_ATTACK`/`SET_DEFENSE`). */
  foldedMoves: Set<Move>;
  /** The categories its activated effect's chain link declares (categories.ts): none outside one. */
  categories?: string[];
  /** The activated effect's limits kept as flags (effects.ts activatedLimits), checked and counted in its cost. */
  limitFlags?: FlagLimit[];
}

interface TargetSpec {
  move: Move;
  refName: string;
  single: boolean;
  min: string;
  max: string;
  filter: CardFilter;
  fromOwn: string;
  fromOppo: string;
  needsMzoneCheck: boolean;
  needsNecrovalley: boolean;
  /** A Special Summon's zones, when they are particular ones. */
  zones?: SummonZones;
  fromLegal?: boolean;
  pickRequires?: Move["pickRequires"];
}

const HINTMSG_BY_MOVE: Partial<Record<MoveName, string>> = {
  DESTROY: "HINTMSG_DESTROY",
  TO_HAND: "HINTMSG_ATOHAND",
  TO_GRAVE: "HINTMSG_TOGRAVE",
  BANISH: "HINTMSG_REMOVE",
  TO_DECK: "HINTMSG_TODECK",
  TO_EXTRA_FACEUP: "HINTMSG_TODECK",
  DISCARD: "HINTMSG_DISCARD",
  TRIBUTE: "HINTMSG_RELEASE",
  SPECIAL_SUMMON: "HINTMSG_SPSUMMON",
  CHANGE_POSITION: "HINTMSG_POSCHANGE",
  SET: "HINTMSG_SET",
  PLACE: "HINTMSG_TOFIELD",
  TAKE_CONTROL: "HINTMSG_CONTROL",
  NEGATE_EFFECT: "HINTMSG_DISABLE",
  ATTACH: "HINTMSG_XMATERIAL",
  EQUIP: "HINTMSG_EQUIP",
  ADD_COUNTER: "HINTMSG_COUNTER",
  REMOVE_COUNTER: "HINTMSG_COUNTER",
  GIVE_EFFECT: "HINTMSG_FACEUP",
  REVEAL: "HINTMSG_CONFIRM",
};

export const CATEGORY_BY_MOVE: Partial<Record<MoveName, string>> = {
  DESTROY: "CATEGORY_DESTROY",
  TO_HAND: "CATEGORY_TOHAND",
  TO_GRAVE: "CATEGORY_TOGRAVE",
  BANISH: "CATEGORY_REMOVE",
  TO_DECK: "CATEGORY_TODECK",
  TO_EXTRA_FACEUP: "CATEGORY_TOEXTRA",
  DISCARD: "CATEGORY_HANDES",
  TRIBUTE: "CATEGORY_RELEASE",
  SPECIAL_SUMMON: "CATEGORY_SPECIAL_SUMMON",
  CHANGE_POSITION: "CATEGORY_POSITION",
  TAKE_CONTROL: "CATEGORY_CONTROL",
  NEGATE_EFFECT: "CATEGORY_DISABLE",
  NEGATE_ACTIVATION: "CATEGORY_NEGATE",
  NEGATE_SUMMON: "CATEGORY_DISABLE_SUMMON",
  EQUIP: "CATEGORY_EQUIP",
  DRAW: "CATEGORY_DRAW",
  DAMAGE: "CATEGORY_DAMAGE",
  GAIN_LP: "CATEGORY_RECOVER",
  ADD_COUNTER: "CATEGORY_COUNTER",
  REMOVE_COUNTER: "CATEGORY_COUNTER",
};

const IMPLIED_ABLE: Partial<Record<MoveName, { effect?: string; cost?: string }>> = {
  TO_HAND: { effect: "HAND", cost: "HAND_AS_COST" },
  TO_GRAVE: { effect: "GRAVE", cost: "GRAVE_AS_COST" },
  BANISH: { effect: "REMOVE", cost: "REMOVE_AS_COST" },
  TO_DECK: { effect: "DECK", cost: "DECK_AS_COST" },
  TO_EXTRA_FACEUP: { effect: "EXTRA" },
  DISCARD: { effect: "DISCARD_AS_EFFECT", cost: "DISCARD" },
  TRIBUTE: { effect: "TRIBUTE_BY_EFFECT", cost: "TRIBUTE" },
  SET: { effect: "SET" },
  CHANGE_POSITION: { effect: "CHANGE_POSITION" },
};

/** Collects ordered `{ atLeast, of: { matching } }` Needs from `effect.requires`. */
export function collectCountedNeeds(effect: EffectSchema): Need[] {
  const out: Need[] = [];
  for (const cond of effect.requires ?? []) {
    if ("atLeast" in cond && "matching" in cond.of) out.push(cond.of.matching);
  }
  return out;
}

/** Whether a card is on the Monster Zone for an effect (including SINGLE Summon-success triggers with no `from`). */
const isSelfOnMzone = (effect: EffectSchema): boolean =>
  Boolean(effect.from?.includes("MZONE")) ||
  (effect.kind === "TRIGGER" &&
    effect.eventOf === "SELF" &&
    ["SUMMON_SUCCESS", "SPSUMMON_SUCCESS", "FLIP_SUMMON_SUCCESS"].includes(effect.event ?? ""));

/** Whether a cost move takes a card out of its player's Monster Zone, which is free before the effect resolves. */
function freesMonsterZone(m: Move, effect: EffectSchema): boolean {
  if (m.optional) return false;
  return (
    ["TRIBUTE", "TO_GRAVE", "BANISH", "TO_HAND", "TO_DECK"].includes(m.move) &&
    ((isThisCardMove(m) && isSelfOnMzone(effect)) || Boolean(m.from?.own?.includes("MZONE")))
  );
}

const isThisCardMove = (m: Move) =>
  m.pick === "THIS_CARD" || Boolean(m.cards && "who" in m.cards && m.cards.who === "THIS_CARD");

/** Builds an initial `MoveContext` for an activated effect. */
export function createMoveContext(
  script: Script,
  card: CardSchema,
  effect: EffectSchema,
  opts?: { tokenStats?: TokenStatsLookup; globalCheck?: ConditionContext["globalCheck"] },
): MoveContext {
  const hasOwnSummon = Boolean(
    effect.does?.some((p) =>
      p.moves?.some(
        (mv) =>
          ["SPECIAL_SUMMON", "FUSION_SUMMON", "RITUAL_SUMMON", "SYNCHRO_SUMMON", "XYZ_SUMMON", "LINK_SUMMON", "NORMAL_SUMMON"].includes(mv.move) &&
          mv.player !== "OPPONENT",
      ),
    ),
  );
  const costFreesMzone = hasOwnSummon && Boolean(effect.cost?.some((m) => freesMonsterZone(m, effect)));
  const bindings = initBindings(effect);
  linkedDeclaredBindings(card, effect, bindings);
  return {
    script,
    card,
    effect,
    bindings,
    counted: collectCountedNeeds(effect),
    costFreesMzone,
    inChain: effect.kind !== "AUTO" && effect.kind !== "CONDITION" && effect.kind !== "UNCLASSIFIED",
    tokenStats: opts?.tokenStats,
    globalCheck: opts?.globalCheck ?? createGlobalCheckResolver(script, "tp"),
    summonResults: new Map(),
    foldedMoves: new Set(),
  };
}

export function makeCondCtx(ctx: MoveContext, tp = "tp", bindings?: Bindings): ConditionContext {
  return {
    script: ctx.script,
    tp,
    e: "e",
    eg: "eg",
    ep: "ep",
    ev: "ev",
    re: "re",
    r: "r",
    rp: "rp",
    bindings: bindings ?? ctx.bindings,
    counted: ctx.counted,
    globalCheck: ctx.globalCheck,
  };
}

function splitNotSelf(filter: CardFilter): { notSelf: boolean; cleaned: CardFilter } {
  const notSelf = filter.states?.includes("NOT_SELF") ?? false;
  if (!notSelf) return { notSelf: false, cleaned: filter };
  const remaining = filter.states!.filter((s) => s !== "NOT_SELF");
  const cleaned: CardFilter = { ...filter };
  if (remaining.length) cleaned.states = remaining;
  else delete cleaned.states;
  return { notSelf: true, cleaned };
}

function usesGrave(from?: { own?: string[]; opponent?: string[] }): boolean {
  return [...(from?.own ?? []), ...(from?.opponent ?? [])].includes("GRAVE");
}

function isNecrovalleySensitiveMove(moveName: MoveName): boolean {
  return (
    moveName === "TO_HAND" ||
    moveName === "TO_DECK" ||
    moveName === "TO_EXTRA_FACEUP" ||
    moveName === "BANISH" ||
    moveName === "SPECIAL_SUMMON" ||
    moveName === "PLACE"
  );
}

function singleCount(count?: PickCount): boolean {
  if (!count || count === "ALL") return false;
  return count.min === 1 && count.max === 1;
}

function boundsExpr(count: PickCount | undefined, ctx: ConditionContext): { min: string; max: string } {
  if (!count) return { min: "1", max: "1" };
  if (count === "ALL") unwritten("moves: boundsExpr called on ALL pick");
  return {
    min: typeof count.min === "number" ? String(count.min) : valueExpr(count.min, ctx),
    max: typeof count.max === "number" ? String(count.max) : valueExpr(count.max, ctx),
  };
}

/**
 * The cards a Special Summon can be treated as done by (Move.asIfBy) that YGOPro marks the Summon of, with the mark
 * (constant.lua's SUMMON_VALUE_), and the kind of Summon the mark is when it is one. What checks for a Summon by that
 * card accepts the mark: aux.MaskChangeLimit, aux.gbspcon, aux.evospcon (ruling: a-summon-treated-as-with-a-card-is-with-it).
 * Each is the mark MyCard's script of the card that treats its Summon so gives it (Mask Change II, Form Change, Monster
 * Rebirth, Assault Mode Zero, Dark Calling, Dark Contact, Time Stream, Test Bear, Test Panther, Evo-Force).
 */
const AS_IF_BY_VALUES: { by: NonNullable<Move["asIfBy"]>; summonType?: string; value: string }[] = [
  { by: { card: { names: [21143940] } }, value: "SUMMON_VALUE_MASK_CHANGE" }, // "Mask Change"
  { by: { card: { names: [83764718] } }, value: "SUMMON_VALUE_MONSTER_REBORN" }, // "Monster Reborn"
  { by: { card: { names: [80280737] } }, value: "SUMMON_VALUE_ASSAULT_MODE" }, // "Assault Mode Activate"
  { by: { card: { names: [94820406] } }, summonType: "FUSION", value: "SUMMON_VALUE_DARK_FUSION" }, // "Dark Fusion"
  { by: { card: { names: [59419719] } }, summonType: "FUSION", value: "SUMMON_VALUE_FOSSIL_FUSION" }, // "Fossil Fusion"
  { by: { card: { archetypes: [0x1019], types: ["MONSTER"] } }, value: "SUMMON_VALUE_GLADIATOR" }, // a "Gladiator Beast" monster
  { by: { card: { archetypes: [0x304e], types: ["MONSTER"] } }, value: "SUMMON_VALUE_EVOLTILE" }, // an "Evoltile" monster
];

/**
 * The summon type a Special Summon passes to Duel.SpecialSummon and IsCanBeSpecialSummoned: the mark of the card it is
 * treated as done by, the kind of Summon it is, or 0. EDOPro marks such Summons differently (its Mask Change cards
 * ignore the Summoning conditions instead), so its writer doesn't write one.
 */
function summonValue(move: Move, engine: string): string {
  if (move.asIfBy && engine === "edopro") unwritten("edopro: a Special Summon treated as done by another card");
  if (move.asIfBy) return asIfByValue(move.asIfBy, move.summonType?.[0]);
  return move.summonType?.[0] ? constant("SUMMON_TYPE_", move.summonType[0]) : "0";
}

function asIfByValue(by: NonNullable<Move["asIfBy"]>, summonType: string | undefined): string {
  const found = AS_IF_BY_VALUES.find((v) => JSON.stringify(v.by) === JSON.stringify(by) && v.summonType === summonType);
  return found?.value ?? unwritten(`moves: a Special Summon treated as done by ${JSON.stringify(by)}, which YGOPro doesn't mark`);
}

function specialSummonAbleCode(move: Move): string {
  let s = "SPECIAL_SUMMON";
  const st = move.summonType?.[0];
  // The mark of the card it is treated as done by is its summon type (filters.ts reads _AS_VALUE_)
  if (move.asIfBy) s += `_AS_VALUE_${asIfByValue(move.asIfBy, st).slice("SUMMON_VALUE_".length)}`;
  else if (st && st !== "SPECIAL") {
    if (["FUSION", "RITUAL", "SYNCHRO", "XYZ", "LINK"].includes(st)) s += `_AS_${st}`;
    else unwritten(`moves: SPECIAL_SUMMON with summonType ${st}`);
  }
  if (move.ignoring?.includes("SUMMON_CONDITIONS")) s += "_IGNORING_CONDITIONS";
  if (move.ignoring?.includes("REVIVE_LIMIT")) s += "_IGNORING_REVIVE_LIMIT";
  if (move.position?.length === 1) {
    s += `_IN_${move.position[0]}`;
  } else if (move.position && move.position.length > 1) {
    unwritten("moves: SPECIAL_SUMMON with multiple positions");
  }
  if (move.player === "OPPONENT") s += "_TO_OPPONENT";
  return s;
}

/** Combines a move's explicit `card` filter with its implied engine legality check (e.g. `IsAbleToHand`, `IsCanBeSpecialSummoned`). */
function effectiveMoveFilter(move: Move, isCost: boolean, targetable = false, freeMzone = false): CardFilter {
  const base: CardFilter = move.card ? { ...move.card } : {};
  const able = [...(base.able ?? [])];
  if (targetable && !able.includes("TARGET")) able.push("TARGET");

  if (move.move === "SPECIAL_SUMMON") {
    if (!able.some((a) => a.startsWith("SPECIAL_SUMMON"))) able.push(specialSummonAbleCode(move));
  } else if (move.move === "NEGATE_EFFECT" && (!move.cards || !("who" in move.cards && move.cards.who.includes("CHAIN_LINK")))) {
    if (!able.includes("NEGATE")) able.push("NEGATE");
  } else if (move.move === "PLACE") {
    const none = [...(base.none ?? [])];
    if (!none.some((f) => f.states?.includes("FORBIDDEN"))) none.push({ states: ["FORBIDDEN"] });
    base.none = none;
  } else {
    const implied = isCost ? IMPLIED_ABLE[move.move]?.cost : IMPLIED_ABLE[move.move]?.effect;
    if (implied && !able.includes(implied)) able.push(implied);
  }

  if (able.length) base.able = able;
  if (freeMzone) {
    const states = [...(base.states ?? [])];
    if (!states.includes("LEAVES_FREE_MZONE")) states.push("LEAVES_FREE_MZONE");
    base.states = states;
  }
  return base;
}

/** A move's filter as a function of the script's own; `summonZones`: particular zones; `summonZoneCheck`: per-card Extra Deck zone check. */
function compiledFilter(
  filter: CardFilter,
  ctx: MoveContext,
  prefix: string,
  extraExcludeSelf: boolean,
  summonZones?: SummonZones,
  summonZoneCheck?: string,
  argBindings?: Record<string, string>,
  extraExpr?: string,
): { fn: string; exclude: string; args: string[]; cleaned: CardFilter } {
  const { notSelf, cleaned } = splitNotSelf(filter);
  const excSelf = notSelf || extraExcludeSelf;
  const { fn, args } = filterWithArgs(
    ctx.script,
    cleaned,
    {
      self: "e:GetHandler()",
      tp: "tp",
      dialect: ctx.script.dialect,
      script: ctx.script,
      effect: "e",
      eg: "eg",
      ep: "ep",
      ev: "ev",
      re: "re",
      r: "r",
      rp: "rp",
      argBindings,
      bindings: ctx.bindings,
      counted: ctx.counted,
      globalCheck: ctx.globalCheck,
      summonZones,
      summonZoneCheck,
    },
    prefix,
    extraExpr,
  );
  return { fn, exclude: excSelf ? "e:GetHandler()" : "nil", args, cleaned };
}

/**
 * Per-card zone check for a `SPECIAL_SUMMON` whose `from` includes the Extra Deck (with no particular `move.zones`).
 * Extra Deck cards check `Duel.GetLocationCountFromEx(targetP,tp,fc,c)>0` per card (since Fusion/Synchro/Xyz can use
 * any MMZ while Link and face-up Pendulum monsters need an EMZ or Linked zone); non-Extra cards in a mixed pool
 * (`DECK+EXTRA`, `EXTRA+GRAVE`) check `GetLocationCount` / `GetMZoneCount`.
 */
function extraDeckZoneExpr(move: Move, targetP: string, fc: string): string | undefined {
  if (move.move !== "SPECIAL_SUMMON" || move.zones?.length || move.player === "BOTH" || !move.from) return undefined;
  const places = [...(move.from.own ?? []), ...(move.from.opponent ?? [])];
  if (!places.includes("EXTRA")) return undefined;
  const onlyExtra = places.every((p) => p === "EXTRA");
  const ex = `Duel.GetLocationCountFromEx(${targetP},tp,${fc},c)>0`;
  if (onlyExtra) return ex;
  const nonEx =
    fc === "nil"
      ? `Duel.GetLocationCount(${targetP},LOCATION_MZONE)>0`
      : targetP === "tp"
        ? `Duel.GetMZoneCount(tp,${fc})>0`
        : `Duel.GetMZoneCount(${targetP},${fc},tp)>0`;
  return `(c:IsLocation(LOCATION_EXTRA) and ${ex} or not c:IsLocation(LOCATION_EXTRA) and ${nonEx})`;
}

type FreedMzone = "NONE" | "SELF" | "OTHER";

/** Whether a cost or an earlier non-optional part before `beforePartIdx` moves a card out of `tp`'s Monster Zone. */
function earlierFreedMzone(ctx: MoveContext, beforePartIdx: number): FreedMzone {
  let self = false;
  const checkMove = (m: Move, includeDestroy: boolean): boolean => {
    const movesOff = includeDestroy
      ? ["TRIBUTE", "DESTROY", "TO_GRAVE", "BANISH", "TO_HAND", "TO_DECK", "TO_EXTRA_FACEUP"].includes(m.move)
      : ["TRIBUTE", "TO_GRAVE", "BANISH", "TO_HAND", "TO_DECK"].includes(m.move);
    if (!movesOff) return false;
    if (isThisCardMove(m) && isSelfOnMzone(ctx.effect)) {
      self = true;
      return false;
    }
    if (m.from?.own?.includes("MZONE") || (includeDestroy && m.from?.own?.includes("ONFIELD"))) {
      return true;
    }
    return false;
  };
  for (const m of ctx.effect.cost ?? []) {
    if (checkMove(m, false)) return "OTHER";
  }
  const does = ctx.effect.does ?? [];
  for (let i = 0; i < beforePartIdx && i < does.length; i++) {
    const part = does[i];
    if (part.optional || part.requires?.length) continue;
    for (const m of part.moves ?? []) {
      if (checkMove(m, true)) return "OTHER";
    }
  }
  return self ? "SELF" : "NONE";
}

function wrapNecrovalley(fn: string, script: Script): string {
  const helper = script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
  return fn === "nil" ? `${helper}()` : `${helper}(${fn})`;
}

/**
 * What each `Move.zones` name of a Special Summon is, as YGOPro's zone argument: a mask of the Summoning player's zones,
 * worked out when it is checked, since Link Arrows and the cards in them change.
 */
const ZONE_MASKS: Record<string, string> = {
  // The zones any Link Monster points to
  LINKED: "Duel.GetLinkedZone(tp)",
  // The zones this card points to
  LINKED_BY_THIS: "e:GetHandler():GetLinkedZone(tp)",
  // The Extra Monster Zones
  EMZONE: "0x60",
};

function specialSummonCustomCheck(move: Move, ctx: MoveContext, zones?: SummonZones): string | undefined {
  if (move.move !== "SPECIAL_SUMMON") return undefined;
  if (!(move.by === "OPPONENT" || (move.player === "OPPONENT" && zones))) return undefined;
  const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
  const sumtype = summonValue(move, ctx.script.dialect.engine);
  const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
  const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
  const sumP = move.by ? player(move.by, "tp") : "tp";
  const targetP = move.player ? player(move.player, "tp") : sumP;
  const base = `c:IsCanBeSpecialSummoned(e,${sumtype},${sumP},${nocheck},${nolimit},${pos},${targetP}${zones && !zones.costFrees ? `,${zones.mask}` : ""})`;
  return zones?.costFrees?.free ? `${base} and ${zones.costFrees.free}` : base;
}

function compileMoveFilter(
  move: Move,
  isCost: boolean,
  targetable: boolean,
  freeMzone: boolean,
  ctx: MoveContext,
  prefix: string,
  extraExcludeSelf: boolean,
  zones?: SummonZones,
  summonZoneCheck?: string,
  argBindings?: Record<string, string>,
  extraExpr?: string,
) {
  const customSp = specialSummonCustomCheck(move, ctx, zones);
  if (customSp) {
    const base: CardFilter = move.card ? { ...move.card } : {};
    const able = [...(base.able ?? [])];
    if (targetable && !able.includes("TARGET")) able.push("TARGET");
    if (able.length) base.able = able;
    if (freeMzone) {
      const states = [...(base.states ?? [])];
      if (!states.includes("LEAVES_FREE_MZONE")) states.push("LEAVES_FREE_MZONE");
      base.states = states;
    }
    const combinedExtra = extraExpr ? and([customSp, extraExpr]) : customSp;
    return compiledFilter(base, ctx, prefix, extraExcludeSelf, undefined, summonZoneCheck, argBindings, combinedExtra);
  }
  return compiledFilter(
    effectiveMoveFilter(move, isCost, targetable, freeMzone),
    ctx,
    prefix,
    extraExcludeSelf,
    zones,
    summonZoneCheck,
    argBindings,
    extraExpr,
  );
}

/**
 * The zones a Special Summon puts its cards in (`move.zones`), or undefined for any. IsCanBeSpecialSummoned with the
 * zones checks one is free, unless a cost frees one first: then a cost that takes this card off the field has its zone
 * counted as free (GetMZoneCount, or GetLocationCountFromEx for an Extra Deck monster, as its kind says where it can
 * go: Sky Striker Ace - Raye Tributes itself), and one that takes another card off checks that card frees one of them
 * (Altergeist Primebanshee), as LEAVES_FREE_MZONE does.
 */
function summonZones(move: Move, ctx: MoveContext): SummonZones | undefined {
  if (move.move !== "SPECIAL_SUMMON" || !move.zones?.length) return undefined;
  if (move.player === "BOTH") unwritten("moves: SPECIAL_SUMMON to particular zones of both players");
  const zoneP = move.player === "OPPONENT" ? "1-tp" : "tp";
  const zoneMasks: Record<string, string> = {
    LINKED: `Duel.GetLinkedZone(${zoneP})`,
    LINKED_BY_THIS: `e:GetHandler():GetLinkedZone(${zoneP})`,
    EMZONE: "0x60",
  };
  const mask = (move.zones.length === 1 && zoneMasks[move.zones[0]]) || unwritten(`moves: SPECIAL_SUMMON to zones ${move.zones.join(",")}`);
  const from = [...(move.from?.own ?? []), ...(move.from?.opponent ?? [])];
  const fromExtra = from.length > 0 && from.every((place) => place === "EXTRA");
  if (!fromExtra && from.includes("EXTRA")) unwritten("moves: SPECIAL_SUMMON to particular zones from the Extra Deck and elsewhere");
  const freeing = (ctx.effect.cost ?? []).filter((m) => freesMonsterZone(m, ctx.effect));
  if (!freeing.length) return { mask };
  if (freeing.some((m) => !isThisCardMove(m))) {
    if (fromExtra) unwritten("moves: SPECIAL_SUMMON from the Extra Deck to particular zones, after a cost that frees one");
    return { mask, costFrees: {} };
  }
  const free = fromExtra
    ? `Duel.GetLocationCountFromEx(${zoneP},tp,e:GetHandler(),c,${mask})>0`
    : `Duel.GetMZoneCount(${zoneP},e:GetHandler(),tp,LOCATION_REASON_TOFIELD,${mask})>0`;
  return { mask, costFrees: { free } };
}

/** The zones the effect's Special Summons put cards in, for a cost that must free one of them; undefined for any. */
function effectSummonZones(ctx: MoveContext): SummonZones | undefined {
  const masks = new Set<string | undefined>();
  let zones: SummonZones | undefined;
  for (const part of ctx.effect.does ?? []) {
    for (const move of part.moves ?? []) {
      if (move.move !== "SPECIAL_SUMMON") continue;
      zones = summonZones(move, ctx);
      masks.add(zones?.mask);
    }
  }
  if (masks.size > 1) unwritten("cost: frees a Monster Zone for Special Summons to different zones");
  return zones;
}

function validateUnsupportedMoveFields(move: Move, isCost: boolean) {
  const allowedBase = new Set([
    "move",
    "cards",
    "pick",
    "by",
    "doneBy",
    "count",
    "from",
    "card",
    "to",
    "amount",
    "player",
    "position",
    "summonType",
    "zones",
    "ignoring",
    "deckPlace",
    "counter",
    "effect",
    "until",
    "times",
    "occurrence",
    "requires",
    "levels",
    "levelTotal",
    "monster",
    "pickRequires",
    "canRespond",
    "memory",
    "numbers",
    "keptEffect",
    "ended",
    "flags",
    "description",
    "seat",
    "reasons",
  ]);
  // What a Fusion/Ritual/Link Summon does with its materials, and its other materials: summonMoves.ts writes them
  if (move.move === "FUSION_SUMMON" || move.move === "RITUAL_SUMMON" || move.move === "LINK_SUMMON") {
    for (const k of ["materialMove", "extraMaterials"]) allowedBase.add(k);
  }
  // The card a Special Summon is treated as done by: summonValue writes its mark
  if (move.move === "SPECIAL_SUMMON") allowedBase.add("asIfBy");
  // What is declared: writeDeclare writes it
  if (move.move === "DECLARE") for (const k of ["declare", "uniqueThisTurn"]) allowedBase.add(k);
  // A lock for "the turn you activate this": the PLAYER_EFFECT case writes it with EFFECT_FLAG_OATH
  if (move.move === "PLAYER_EFFECT") allowedBase.add("oath");
  // Nested operation parts for CHANGE_EFFECT and REPEAT
  if (move.move === "CHANGE_EFFECT" || move.move === "REPEAT") allowedBase.add("parts");
  // Controller of a card ref taking DAMAGE
  if (move.move === "DAMAGE") allowedBase.add("ofController");
  // Optional Tribute cost (e.g. Rikka Glamour, Rikka Moonlit Waters, Rikka Tranquility)
  if (isCost && move.move === "TRIBUTE") allowedBase.add("optional");
  for (const k of Object.keys(move)) {
    if (!allowedBase.has(k) && (move as unknown as Record<string, unknown>)[k] !== undefined) {
      unwritten(`moves: ${move.move} with ${k}`);
    }
  }
  // A random pick's player only says who picks (RandomSelect's), as a discard's says whose hand, a reveal's says who
  // chooses, and non-cost TO_GRAVE / ATTACH / SPECIAL_SUMMON with CHOSEN let the opponent pick via picker in resolveSubject.
  const allowsOpponentPick =
    move.move === "DISCARD" ||
    move.move === "REVEAL" ||
    move.pick === "RANDOM" ||
    (!isCost && move.pick === "CHOSEN" && (move.move === "TO_GRAVE" || move.move === "ATTACH" || move.move === "SPECIAL_SUMMON"));
  if (move.by && move.by !== "OWN" && !allowsOpponentPick) unwritten(`moves: ${move.move} picked by ${move.by}`);
  if (isCost && move.by && move.by !== "OWN") unwritten(`cost: paid by ${move.by}`);
}

function isRefUsedLater(effect: EffectSchema, refName: string): boolean {
  const needle = JSON.stringify(refName);
  return (
    JSON.stringify(effect.does ?? []).includes(needle) ||
    JSON.stringify(effect.legal ?? []).includes(needle) ||
    JSON.stringify(effect.costChecks ?? []).includes(needle)
  );
}

function isMovedUsedLater(effect: EffectSchema, moveName: MoveName): boolean {
  const needle = `"moved":${JSON.stringify(moveName)}`;
  return (
    JSON.stringify(effect.does ?? []).includes(needle) ||
    JSON.stringify(effect.legal ?? []).includes(needle) ||
    JSON.stringify(effect.onActivation ?? []).includes(needle) ||
    JSON.stringify(effect.modes ?? []).includes(needle) ||
    JSON.stringify(effect.costChecks ?? []).includes(needle)
  );
}

function isMovedOnlyCounted(effect: EffectSchema, moveName: MoveName): boolean {
  const needle = `"moved":${JSON.stringify(moveName)}`;
  const countNeedle = JSON.stringify({ countOf: { moved: moveName } });
  const chunks = [effect.does ?? [], effect.legal ?? [], effect.onActivation ?? [], effect.modes ?? [], effect.costChecks ?? []];
  let seen = false;
  for (const chunk of chunks) {
    const str = JSON.stringify(chunk);
    if (!str.includes(needle)) continue;
    seen = true;
    if (str.replaceAll(countNeedle, "0").includes(needle)) return false;
  }
  return seen;
}

function isRefOnlyCounted(effect: EffectSchema, refName: string): boolean {
  let seen = false;
  const countNeedle = JSON.stringify({ countOf: { cards: { ref: refName } } });
  const needle = JSON.stringify(refName);
  for (const part of effect.does ?? []) {
    for (const item of [...(part.requires ?? []), ...(part.moves ?? [])]) {
      const mStr = JSON.stringify(item);
      if (!mStr.includes(needle)) continue;
      seen = true;
      if (mStr.replaceAll(countNeedle, "0").includes(needle)) return false;
    }
  }
  return seen;
}

function isRefOnlyCountedInTargets(effect: EffectSchema, refName: string): boolean {
  for (const part of effect.does ?? []) {
    for (const m of part.moves ?? []) {
      const mStr = JSON.stringify(m);
      if (!mStr.includes(JSON.stringify(refName))) continue;
      if (m.pick !== "TARGETED") return false;
      const stripped = mStr.replaceAll(
        JSON.stringify({ countOf: { cards: { ref: refName } } }),
        "0",
      );
      if (stripped.includes(JSON.stringify(refName))) return false;
    }
  }
  if (JSON.stringify(effect.legal ?? []).includes(JSON.stringify(refName))) return false;
  if (JSON.stringify(effect.costChecks ?? []).includes(JSON.stringify(refName))) return false;
  return true;
}

/** Converts a `chkLines` block (`local ...; return cond`) into a single boolean Lua expression. */
export function toCheckExpr(chkLines: string[], script: Script): string {
  if (chkLines.length === 1 && chkLines[0].startsWith("return ")) {
    return chkLines[0].slice("return ".length);
  }
  const fn = script.fn("mchk", "e,tp,eg,ep,ev,re,r,rp", chkLines);
  return `${fn}(e,tp,eg,ep,ev,re,r,rp)`;
}

/** Pre-folds any companion `{ token }` + `GIVE_EFFECT` (`SET_ATTACK` / `SET_DEFENSE`) pairs across `effect.does`. */
export function prepareSummonMoves(ctx: MoveContext): void {
  const allMoves = (ctx.effect.does ?? []).flatMap((p) => p.moves ?? []);
  const previewBindings = ctx.bindings.clone();
  for (const part of ctx.effect.does ?? []) {
    const moves = part.moves ?? [];
    for (const move of moves) {
      if (move.cards && "ref" in move.cards && !previewBindings.has(move.cards.ref)) {
        if (move.pick === "ALL") previewBindings.bindGroup(move.cards.ref, "sg", "part");
        else if (move.pick === "CHOSEN") previewBindings.bindGroup(move.cards.ref, move.pickRequires?.length ? "sg" : "g", "part", { maxOne: singleCount(move.count) });
      }
      if (move.move !== "SPECIAL_SUMMON" || !move.cards || !("token" in move.cards)) continue;
      const condCtx = makeCondCtx(ctx, "tp", previewBindings);
      const tokenCode = move.cards.token;
      const lookup = ctx.tokenStats ?? unwritten("moves: Token Summon requires WriterContext.tokenStats");
      let dynamicAtk: string | undefined;
      let dynamicDef: string | undefined;
      for (const other of moves) {
        if (
          other.move === "GIVE_EFFECT" &&
          other.cards &&
          "token" in other.cards &&
          other.cards.token === tokenCode &&
          other.effect?.applies?.length &&
          !other.requires?.length &&
          other.effect.applies.every(
            (a) => (a.effect === "SET_ATTACK" || a.effect === "SET_DEFENSE") && a.to === "THIS_CARD" && a.value !== undefined,
          )
        ) {
          for (const app of other.effect.applies) {
            const rawVal =
              typeof app.value === "number"
                ? String(app.value)
                : typeof app.value === "object" && "fixed" in app.value
                  ? valueExpr(app.value.fixed, condCtx)
                  : typeof app.value === "object" && "value" in app.value
                    ? valueExpr(app.value.value, condCtx)
                    : unwritten(`moves: Token ${app.effect} with unsupported value`);
            if (app.effect === "SET_ATTACK") dynamicAtk = rawVal;
            else dynamicDef = rawVal;
          }
          ctx.foldedMoves.add(other);
        }
      }
      ctx.summonResults.set(move, writeTokenSummon(ctx.script, move, lookup, { dynamicAtk, dynamicDef }));
    }
  }
  // Precompute all remaining summon move compilations so opInfo/target/op share the same helpers.
  for (const move of allMoves) getSummonMoveResult(move, ctx);
}

/**
 * Compiles a `FUSION_SUMMON` move, wrapping `aux.FCheckAdditional` around `chkLines` and `opLines` when
 * `move.requires` constrains the Fusion Material subgroup (`SUMMON_MATERIALS` of the Fusion Monster).
 */
function compileFusionSummonWithRequires(move: Move, ctx: MoveContext): SummonMoveResult {
  const reqs = move.requires ?? [];
  const isSelfContains = (c: unknown): boolean =>
    typeof c === "object" &&
    c !== null &&
    "contains" in c &&
    typeof (c as { contains: { group?: { who?: string }; card?: { who?: string } } }).contains === "object" &&
    (c as { contains: { group?: { who?: string }; card?: { who?: string } } }).contains.group?.who === "SUMMON_MATERIALS" &&
    (c as { contains: { group?: { who?: string }; card?: { who?: string } } }).contains.card?.who === "THIS_CARD";
  const selfReqs = reqs.filter(isSelfContains);
  const extraReqs = reqs.filter((c) => !isSelfContains(c));
  const base = writeFusionSummon(ctx.script, { ...move, requires: selfReqs.length ? selfReqs : undefined });
  if (!extraReqs.length) return base;

  const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;
  const fBindings = ctx.bindings.clone();
  fBindings.bindGroup("SUMMON_MATERIALS", "sg", "local");
  if (refName) fBindings.bindCard(refName, "fc", "local");
  // aux.FCheckAdditional is checked on partial subgroups during backtracking (procedure.lua):
  // an exact count check `countOf(SUMMON_MATERIALS) == N` must be monotone downward (`<= N`).
  const monotoneReqs = extraReqs.map((c) => {
    if (
      "compare" in c &&
      c.compare.is === "EQUAL" &&
      typeof c.compare.to === "number" &&
      typeof c.compare.value === "object" &&
      c.compare.value !== null &&
      "countOf" in c.compare.value &&
      "cards" in c.compare.value.countOf &&
      "who" in c.compare.value.countOf.cards &&
      c.compare.value.countOf.cards.who === "SUMMON_MATERIALS"
    ) {
      return { compare: { ...c.compare, is: "AT_MOST" as const } };
    }
    return c;
  });
  const fCondCtx: ConditionContext = {
    ...makeCondCtx(ctx, "tp", fBindings),
    e: "e",
  };
  let bodyExpr = conditions(monotoneReqs, fCondCtx);
  let fcheckExpr: string;
  if (/\be:GetHandler\(\)/.test(bodyExpr)) {
    bodyExpr = bodyExpr.replaceAll("e:GetHandler()", "ec");
    const fn = ctx.script.fn("fcheck", "ec", ["return function(tp,sg,fc)", `\treturn ${bodyExpr}`, "end"]);
    fcheckExpr = `${fn}(e:GetHandler())`;
  } else if (/(?<![.:\w])e(?!\w)/.test(bodyExpr)) {
    const fn = ctx.script.fn("fcheck", "e", ["return function(tp,sg,fc)", `\treturn ${bodyExpr}`, "end"]);
    fcheckExpr = `${fn}(e)`;
  } else {
    fcheckExpr = ctx.script.fn("fcheck", "tp,sg,fc", [`return ${bodyExpr}`]);
  }

  const wrapChk = (chkLines: string[]): string[] => {
    const out = [`aux.FCheckAdditional=${fcheckExpr}`];
    for (let i = 0; i < chkLines.length; i++) {
      const line = chkLines[i];
      const ret = /^(\t*)return (.+)$/.exec(line);
      if (ret) {
        out.push(`${ret[1]}local fres=${ret[2]}`, `${ret[1]}aux.FCheckAdditional=nil`, `${ret[1]}return fres`);
      } else {
        out.push(line);
      }
    }
    return out;
  };
  const wrapOp = (opLines: string[]): string[] => [
    `aux.FCheckAdditional=${fcheckExpr}`,
    ...opLines.map((l) => l.replace(/\breturn\b/g, "aux.FCheckAdditional=nil return")),
    "aux.FCheckAdditional=nil",
  ];
  return {
    ...base,
    chkLines: wrapChk(base.chkLines),
    opLines: wrapOp(base.opLines),
  };
}

/** Returns compiled `SummonMoveResult` when `move` is a Summon `summonMoves.ts` writes, or `undefined`. */
export function getSummonMoveResult(move: Move, ctx: MoveContext): SummonMoveResult | undefined {
  if (ctx.summonResults.has(move)) return ctx.summonResults.get(move);
  let res: SummonMoveResult | undefined;
  switch (move.move) {
    case "RITUAL_SUMMON":
      res = writeRitualSummon(ctx.script, move);
      break;
    case "FUSION_SUMMON":
      res = compileFusionSummonWithRequires(move, ctx);
      break;
    case "SYNCHRO_SUMMON":
    case "XYZ_SUMMON":
    case "LINK_SUMMON":
      res = writeExtraDeckSummon(ctx.script, move);
      break;
    case "NORMAL_SUMMON":
      res = writeNormalSummon(ctx.script, move);
      break;
    case "SPECIAL_SUMMON": {
      if (move.cards && "token" in move.cards) {
        prepareSummonMoves(ctx);
        return ctx.summonResults.get(move);
      }
      if (move.player === "BOTH") {
        res = writeBothFieldsSummon(ctx.script, move, makeCondCtx(ctx));
        break;
      }
      const mAny = move as Move & { monster?: unknown };
      if (
        (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) &&
        (mAny.monster !== undefined || move.summonType?.includes("SELF"))
      ) {
        const lookup = ctx.tokenStats ?? unwritten("moves: Trap Monster requires WriterContext.tokenStats");
        res = writeTrapMonsterSummon(ctx.script, ctx.card, move, lookup, {
          race: ctx.bindings.get(declaredRef("RACE"))?.expr,
          attribute: ctx.bindings.get(declaredRef("ATTRIBUTE"))?.expr,
        });
      }
      break;
    }
  }
  if (res) ctx.summonResults.set(move, res);
  return res;
}

/** Formats `until` + `times` into a reset string or `lines` callback via advanced.ts's `writeReset`. */
function compileResetValue(
  until: string[] | undefined,
  times: number | undefined,
  onCard: boolean,
  script?: Script,
): Reset {
  if (until?.includes("NEXT_OWN_BATTLE_PHASE")) {
    if (until.length !== 1 || (times !== undefined && times > 1)) {
      unwritten(`reset: until ${until.join(",")}`);
    }
    if (!script) unwritten("reset: unsupported until token NEXT_OWN_BATTLE_PHASE");
    const skipCon = script.fn("skipcon", "e", ["return Duel.GetTurnCount()~=e:GetLabel()"]);
    return {
      lines: (effectVar: string) => [
        "local ph=Duel.GetCurrentPhase()",
        "if Duel.GetTurnPlayer()==tp and ph>PHASE_MAIN1 and ph<PHASE_MAIN2 then",
        `\t${effectVar}:SetLabel(Duel.GetTurnCount())`,
        `\t${effectVar}:SetCondition(${skipCon})`,
        `\t${effectVar}:SetReset(RESET_PHASE+PHASE_BATTLE+RESET_SELF_TURN,2)`,
        "else",
        `\t${effectVar}:SetReset(RESET_PHASE+PHASE_BATTLE+RESET_SELF_TURN,1)`,
        "end",
      ],
    };
  }
  if (until?.includes("OWN_PENDULUM_SUMMON")) {
    if (!until.every((t) => t === "OWN_PENDULUM_SUMMON" || t === "END_PHASE") || (times !== undefined && times > 1)) {
      unwritten(`reset: until ${until.join(",")}`);
    }
    if (!script) unwritten("reset: unsupported until token OWN_PENDULUM_SUMMON");
    const flagExpr = script.autoFlag();
    script.once("own_pendulum_summon_reset", () => {
      const checkOp = script.fn("pschk", "e,tp,eg,ep,ev,re,r,rp", [
        "if eg:IsExists(Card.IsSummonType,1,nil,SUMMON_TYPE_PENDULUM) then",
        `\tDuel.RegisterFlagEffect(ep,${flagExpr},RESET_PHASE+PHASE_END,0,1)`,
        "end",
      ]);
      const gv = script.numbered("global_check");
      const ge = script.handle();
      script.setup.push(
        `if not s.${gv} then`,
        `\ts.${gv}=true`,
        `\tlocal ${ge}=Effect.GlobalEffect()`,
        `\t${ge}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
        `\t${ge}:SetCode(EVENT_SPSUMMON_SUCCESS)`,
        `\t${ge}:SetOperation(${checkOp})`,
        `\tDuel.RegisterEffect(${ge},0)`,
        "end",
      );
    });
    const pendCon = script.fn("pscon", "e", [`return Duel.GetFlagEffect(e:GetHandlerPlayer(),${flagExpr})==0`]);
    return {
      lines: (effectVar: string) => [
        `Duel.ResetFlagEffect(tp,${flagExpr})`,
        `${effectVar}:SetCondition(${pendCon})`,
        `${effectVar}:SetReset(RESET_PHASE+PHASE_END)`,
      ],
    };
  }
  return writeReset(until, times, { onCard, tp: "tp" });
}

function resetValueOrUndefined(
  until: string[] | undefined,
  times: number | undefined,
  onCard: boolean,
  script?: Script,
): Reset | undefined {
  if (!until?.length) return undefined;
  return compileResetValue(until, times, onCard, script);
}

/** Compiles `effect.onActivation` moves (e.g. `Mulcharmy` activation-time player limits, a DECLARE). */
export function writeOnActivationLines(ctx: MoveContext): string[] {
  const moves = ctx.effect.onActivation ?? [];
  if (!moves.length) return [];
  const out: string[] = [];
  for (const m of moves) {
    out.push(...(m.move === "DECLARE" ? writeDeclare(m, ctx) : writeCoreMove(m, ctx).lines));
  }
  return out;
}

/** What YGOPro announces for each kind of declaration: the hint, and the call with every value allowed. */
const ANNOUNCE: Partial<Record<string, { hint: string; call: string }>> = {
  RACE: { hint: "HINTMSG_RACE", call: "Duel.AnnounceRace(tp,1,RACE_ALL)" },
  ATTRIBUTE: { hint: "HINTMSG_ATTRIBUTE", call: "Duel.AnnounceAttribute(tp,1,ATTRIBUTE_ALL)" },
};

/** The kinds a DECLARE of the effect's activation declares, in order: what its label holds. */
function declaredKinds(effect: EffectSchema): string[] {
  return (effect.onActivation ?? [])
    .filter((m) => m.move === "DECLARE")
    .flatMap((m) => (m.declare ?? []).map((d) => (typeof d === "string" ? d : "ONE_OF")));
}

/** Whether an effect reads a declared value ({ declared: kind }). */
const readsDeclared = (value: unknown) => /"declared":"|"IN_DECLARED_ZONE"/.test(JSON.stringify(value ?? null));

/**
 * The card's activation that declares what another of its effects reads ({ declared } values outside the effect that
 * declared them), and that effect: MyCard's DNA Surgery keeps the Type declared in the label of the effect that reads
 * it (e1:SetLabelObject(e2); e1's target does e:GetLabelObject():SetLabel(rc); e2's value is e:GetLabel()). Nothing
 * when no effect reads what another declared.
 */
export function declarationLink(card: CardSchema): { declarer: EffectSchema; reader: EffectSchema; kinds: string[] } | undefined {
  const effects = card.effects ?? [];
  const readers = effects.filter((e) => !declaredKinds(e).length && readsDeclared(e));
  if (!readers.length) return undefined;
  const declarers = effects.filter((e) => declaredKinds(e).length);
  if (declarers.length !== 1 || readers.length !== 1) unwritten("moves: a declared value read across effects, with more than one effect declaring or reading");
  const [declarer] = declarers;
  if (declarer.kind !== "ACTIVATE") unwritten(`moves: a declared value read by another effect, declared by a ${declarer.kind} effect`);
  // The declaring effect's own label then holds nothing: it keeps what it declares in the other's
  const { onActivation: _, ...rest } = declarer;
  if (readsDeclared(rest)) unwritten("moves: a declared value read both by the effect that declared it and by another");
  return { declarer, reader: readers[0], kinds: declaredKinds(declarer) };
}

/**
 * The declared values an effect of the card reads from its own label, where the card's activation keeps them
 * (declarationLink): `e:GetLabel()`, or one of several by select.
 */
export function linkedDeclaredBindings(card: CardSchema, effect: EffectSchema, bindings: Bindings): void {
  const link = declarationLink(card);
  if (!link || link.reader !== effect) return;
  link.kinds.forEach((kind, i) => {
    const expr = link.kinds.length === 1 ? "e:GetLabel()" : `(select(${i + 1},e:GetLabel()))`;
    bindings.bindNumber(declaredRef(kind), expr, "local", i + 1);
  });
}

/**
 * Initializes `Bindings` for an effect: declared activation values (`DECLARE`) and the set of refs
 * planned to be bound later in `operation` (so `SetOperationInfo` in `target` recognizes them).
 */
function initBindings(effect: EffectSchema): Bindings {
  const bindings = new Bindings();
  const kinds = declaredKinds(effect);
  kinds.forEach((kind, i) => {
    const expr = kinds.length === 1 ? "e:GetLabel()" : `(select(${i + 1},e:GetLabel()))`;
    bindings.bindNumber(declaredRef(kind), expr, "declared", i + 1);
  });
  for (const part of effect.does ?? []) {
    for (const m of part.moves ?? []) {
      if (m.cards && "ref" in m.cards && m.pick && ["CHOSEN", "ALL", "RANDOM", "DECK_TOP", "TARGETED"].includes(m.pick)) {
        bindings.planRef(m.cards.ref);
      }
    }
  }
  return bindings;
}

/**
 * What a DECLARE's requires say can't be declared, when they are the general ruling's
 * (a-type-or-attribute-declared-to-change-one-monster-isnt-its-own): what one monster, this card or the target, already
 * is. `not is { cards, filter: { races?: [DECLARED], attributes?: [DECLARED] } }`, its filter naming exactly the kinds
 * declared. Nothing, for a DECLARE without requires; any other requires stop the card.
 */
export function declaredExcept(move: Move): { subject: "THIS_CARD" | "TARGET"; kinds: ("RACE" | "ATTRIBUTE")[] } | undefined {
  // A card name's requires are what writeDeclaredCode writes
  if (!move.requires?.length || (move.declare ?? []).includes("CODE")) return undefined;
  const stop = (): never => unwritten("moves: DECLARE with requires other than the declaring monster's own Type/Attribute");
  if (move.requires.length !== 1) stop();
  const req = move.requires[0] as { not?: { is?: { cards?: { who?: string; ref?: string }; filter?: Record<string, unknown> } } };
  const is = req.not?.is;
  if (!is?.cards || !is.filter || Object.keys(req).length !== 1 || Object.keys(req.not!).length !== 1) return stop();
  const subject = is.cards.who === "THIS_CARD" ? "THIS_CARD" : is.cards.ref === "TARGET" ? "TARGET" : stop();
  if (Object.keys(is.cards).length !== 1) stop();
  const declared = (move.declare ?? []).map((d) => (typeof d === "string" ? d : "ONE_OF"));
  const field = { RACE: "races", ATTRIBUTE: "attributes" } as const;
  const kinds = declared.filter((k): k is "RACE" | "ATTRIBUTE" => k === "RACE" || k === "ATTRIBUTE");
  if (kinds.length !== declared.length || Object.keys(is.filter).length !== kinds.length) stop();
  for (const k of kinds) if (JSON.stringify(is.filter[field[k]]) !== '["DECLARED"]') stop();
  return { subject, kinds };
}

/** The monster a DECLARE's requires are about, as the function that declares reads it: the target once it is chosen. */
const exceptSubject = (subject: "THIS_CARD" | "TARGET") => (subject === "THIS_CARD" ? "e:GetHandler()" : "Duel.GetFirstTarget()");

/**
 * Whether something can be declared for a card, under the general ruling: a Type or Attribute it isn't (MyCard's
 * Spiritual Art Familiars' `(RACE_ALL&~c:GetRace())~=0 or (ATTRIBUTE_ALL&~c:GetAttribute())~=0`, Mixousia's target
 * filter's `c:GetAttribute()~=ATTRIBUTE_ALL`).
 */
export function declarableCheck(kinds: ("RACE" | "ATTRIBUTE")[], card: string): string {
  const one = (k: "RACE" | "ATTRIBUTE") =>
    k === "RACE" ? `RACE_ALL&~${card}:GetRace()~=0` : `ATTRIBUTE_ALL&~${card}:GetAttribute()~=0`;
  return kinds.length === 1 ? one(kinds[0]) : `(${kinds.map(one).join(" or ")})`;
}

/** An unused Main Monster Zone or Extra Monster Zone either player could use is left (MyCard's Boompoline!! ft). */
const UNUSED_MZONE_LEFT =
  "(Duel.GetLocationCount(tp,LOCATION_MZONE,PLAYER_NONE,0)+Duel.GetLocationCount(1-tp,LOCATION_MZONE,PLAYER_NONE,0)>0" +
  " or Duel.CheckLocation(tp,LOCATION_MZONE,5) and Duel.CheckLocation(1-tp,LOCATION_MZONE,6)" +
  " or Duel.CheckLocation(tp,LOCATION_MZONE,6) and Duel.CheckLocation(1-tp,LOCATION_MZONE,5))";

/**
 * What the activation's DECLARE needs to be able to declare anything, as the function it is written in checks: a Type
 * or Attribute this card isn't (declaredExcept; the target's is its target filter's), an unused Monster Zone.
 */
export function declareChecks(effect: EffectSchema): string[] {
  const checks: string[] = [];
  const except = effectDeclaredExcept(effect);
  if (except?.subject === "THIS_CARD") checks.push(declarableCheck(except.kinds, "e:GetHandler()"));
  const kinds = declaredKinds(effect);
  if (kinds.includes("UNUSED_MZONE")) checks.push(UNUSED_MZONE_LEFT);
  if (kinds.includes("USED_OPPONENT_MZONE")) {
    checks.push("Duel.IsExistingMatchingCard(aux.FilterBoolFunction(Card.IsSequence,0,1,2,3,4),tp,0,LOCATION_MZONE,1,nil)");
  }
  return checks;
}

/**
 * A card name declared, as an AnnounceCard filter (MyCard's Artmage Academic Arcane Arts Acropolis): its card filter as
 * opcodes (an archetype, a Monster card), then not the name of a face-up monster its player controls (RML's requires),
 * and, with uniqueThisTurn NAME, not a name it declared before this turn: each name declared is kept as a player effect
 * of the card's id for the turn (MyCard's e0:SetCode(id), SetLabel(ac), RESET_PHASE+PHASE_END), read back with
 * Duel.IsPlayerAffectedByEffect. When no card filter, requires, or uniqueThisTurn is given, any card name is declared
 * via `Duel.AnnounceCard(tp)` (Akashic Magician).
 */
function writeDeclaredCode(move: Move): string[] {
  if (!move.card && !move.requires?.length && !move.uniqueThisTurn) {
    return ["Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_CODE)", "local code=Duel.AnnounceCard(tp)", "Duel.SetTargetParam(code)"];
  }
  const filter = (move.card ?? {}) as CardFilter;
  const ops: string[] = [];
  const add = (...op: string[]) => ops.push(...op, ...(ops.length ? ["OPCODE_AND"] : []));
  for (const [key, value] of Object.entries(filter)) {
    if (key === "archetypes" && Array.isArray(value) && value.length === 1) add(hex(value[0] as number), "OPCODE_ISSETCARD");
    else if ((key === "originalTypes" || key === "types") && Array.isArray(value) && value.length)
      add((value as string[]).map((t) => constant("TYPE_", t)).join("+"), "OPCODE_ISTYPE");
    else unwritten(`moves: DECLARE of a card name with ${key}`);
  }
  const lines = [`local af={${ops.join(",")}}`];
  const noneControlled = [
    { not: { atLeast: 1, of: { matching: { count: 1, from: { own: ["MZONE"] }, card: { names: [{ declared: "CODE" }], states: ["FACEUP"] }, targetable: false } } } },
  ];
  if (move.requires?.length) {
    if (JSON.stringify(move.requires) !== JSON.stringify(noneControlled)) unwritten("moves: DECLARE of a card name with requires");
    lines.push(
      "for tc in aux.Next(Duel.GetMatchingGroup(Card.IsFaceup,tp,LOCATION_MZONE,0,nil)) do",
      "	for _,ac in ipairs({tc:GetCode()}) do",
      "		if #af>0 then table.insert(af,ac) table.insert(af,OPCODE_ISCODE) table.insert(af,OPCODE_NOT) table.insert(af,OPCODE_AND)",
      "		else table.insert(af,ac) table.insert(af,OPCODE_ISCODE) table.insert(af,OPCODE_NOT) end",
      "	end",
      "end",
    );
  }
  if (move.uniqueThisTurn && move.uniqueThisTurn !== "NAME") unwritten(`moves: DECLARE unique this turn by ${move.uniqueThisTurn}`);
  if (move.uniqueThisTurn)
    lines.push(
      "for _,te in ipairs({Duel.IsPlayerAffectedByEffect(tp,id)}) do",
      "	if #af>0 then table.insert(af,te:GetLabel()) table.insert(af,OPCODE_ISCODE) table.insert(af,OPCODE_NOT) table.insert(af,OPCODE_AND)",
      "	else table.insert(af,te:GetLabel()) table.insert(af,OPCODE_ISCODE) table.insert(af,OPCODE_NOT) end",
      "end",
    );
  lines.push("Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_CODE)", "local code=Duel.AnnounceCard(tp,table.unpack(af))", "Duel.SetTargetParam(code)");
  if (move.uniqueThisTurn)
    lines.push(
      "local e0=Effect.CreateEffect(e:GetHandler())",
      "e0:SetType(EFFECT_TYPE_FIELD)",
      "e0:SetCode(id)",
      "e0:SetProperty(EFFECT_FLAG_PLAYER_TARGET)",
      "e0:SetTargetRange(1,0)",
      "e0:SetLabel(code)",
      "e0:SetReset(RESET_PHASE+PHASE_END)",
      "Duel.RegisterEffect(e0,tp)",
    );
  return lines;
}

/** The effect's Special Summon of this card as a Trap Monster whose Type or Attribute is the one declared. */
function declaredTrapMonster(effect: EffectSchema): Move | undefined {
  for (const part of effect.does ?? [])
    for (const m of part.moves ?? []) {
      const spec = (m as Move & { monster?: { races?: string[]; attributes?: string[] } }).monster;
      if (m.move === "SPECIAL_SUMMON" && (spec?.races?.includes("DECLARED") || spec?.attributes?.includes("DECLARED"))) return m;
    }
  return undefined;
}

/** The effect's DECLARE with the general ruling's requires, if it has one. */
export function effectDeclaredExcept(effect: EffectSchema) {
  const m = (effect.onActivation ?? []).find((x) => x.move === "DECLARE" && x.requires?.length);
  return m ? declaredExcept(m) : undefined;
}

/**
 * Whether what is done on activation is written in the target even with a cost: a DECLARE that can't be what the
 * target is reads the target, which is chosen in the target (MyCard's Theorealize: SelectTarget, then AnnounceRace).
 */
export function onActivationAfterTarget(effect: EffectSchema): boolean {
  return effectDeclaredExcept(effect)?.subject === "TARGET";
}

/**
 * A DECLARE on activation: each value announced in turn, then kept in the effect's label for its operation
 * (declaredRefs), as MyCard's Crowley, the Magistus of Grimoires (AnnounceAttribute, then e:SetLabel) and Spiritual Art
 * Familiars (a Type, then an Attribute: e:SetLabel(race,att)) do. With the general ruling's requires (declaredExcept),
 * what the monster already is isn't offered: an Attribute alone, ATTRIBUTE_ALL&~c:GetAttribute() (Crowley); a Type and
 * an Attribute, the Type from RACE_ALL unless every Attribute is the monster's, then the Attribute other than its own
 * when the Type declared is one it is (Familiars, Theorealize: one of the two differs).
 */
function writeDeclare(move: Move, ctx: MoveContext): string[] {
  validateUnsupportedMoveFields(move, false);
  const except = declaredExcept(move);
  if (move.uniqueThisTurn && JSON.stringify(move.declare) !== '["CODE"]') unwritten("moves: DECLARE with uniqueThisTurn of something other than a card name");
  if (move.card && JSON.stringify(move.declare) !== '["CODE"]') unwritten("moves: DECLARE of a card name matching a filter");
  const kinds = declaredKinds(ctx.effect);
  if ((ctx.effect.onActivation ?? []).filter((m) => m.move === "DECLARE").length > 1 || new Set(kinds).size < kinds.length) {
    unwritten("moves: DECLARE twice on one activation");
  }
  // The label is the declaration's: an effect that keeps something else there can't keep both
  const hasCostLabel = ctx.bindings.costBindings().some(([, b]) => b.labelSlot !== undefined);
  if (ctx.effect.modes?.length || hasCostLabel || JSON.stringify(ctx.effect).includes('"memory"')) {
    unwritten("moves: DECLARE in an effect that keeps something else in its label");
  }
  const lines: string[] = [];
  const vars: string[] = [];
  const trapMonster = declaredTrapMonster(ctx.effect);
  if (trapMonster) {
    // Only a Type, then an Attribute, it can be Special Summoned as (MyCard's Quantum Cat: AnnounceRace(tp,1,rac))
    if (except || JSON.stringify(kinds) !== '["RACE","ATTRIBUTE"]') unwritten("moves: DECLARE for a Trap Monster, other than its Type then its Attribute");
    const lookup = ctx.tokenStats ?? unwritten("moves: Trap Monster requires WriterContext.tokenStats");
    const { races, attributes } = trapMonsterDeclarable(ctx.script, ctx.card, trapMonster, lookup);
    lines.push(
      "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_RACE)",
      `local race=Duel.AnnounceRace(tp,1,${races}(tp))`,
      "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_ATTRIBUTE)",
      `local att=Duel.AnnounceAttribute(tp,1,${attributes}(tp,race))`,
    );
    vars.push("race", "att");
  } else if (except) {
    lines.push(`local dc=${exceptSubject(except.subject)}`);
    if (except.kinds.length === 1) {
      const [k] = except.kinds;
      const v = k === "RACE" ? "race" : "att";
      const call = k === "RACE" ? "Duel.AnnounceRace(tp,1,RACE_ALL&~dc:GetRace())" : "Duel.AnnounceAttribute(tp,1,ATTRIBUTE_ALL&~dc:GetAttribute())";
      lines.push(`Duel.Hint(HINT_SELECTMSG,tp,${ANNOUNCE[k]!.hint})`, `local ${v}=${call}`);
      vars.push(v);
      ctx.script.bridge("race-attribute-all-declare");
    } else {
      if (except.kinds[0] !== "RACE") unwritten("moves: DECLARE of an Attribute, then a Type");
      lines.push(
        "local race=RACE_ALL",
        "if ATTRIBUTE_ALL&~dc:GetAttribute()==0 then race=RACE_ALL&~dc:GetRace() end",
        "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_RACE)",
        "race=Duel.AnnounceRace(tp,1,race)",
        "local att=ATTRIBUTE_ALL",
        "if dc:IsRace(race) then att=ATTRIBUTE_ALL&~dc:GetAttribute() end",
        "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_ATTRIBUTE)",
        "att=Duel.AnnounceAttribute(tp,1,att)",
      );
      vars.push("race", "att");
      ctx.script.bridge("race-attribute-all-declare");
    }
  }
  for (const kind of except || trapMonster ? [] : kinds) {
    if (kind === "CODE") {
      lines.push(...writeDeclaredCode(move));
      vars.push("code");
      continue;
    }
    // An unused Monster Zone, either player's (MyCard's Boompoline!!: SelectDisableField, then its HINT_ZONE)
    if (kind === "UNUSED_MZONE") {
      lines.push("local zone=Duel.SelectDisableField(tp,1,LOCATION_MZONE,LOCATION_MZONE,0)", "Duel.Hint(HINT_ZONE,tp,zone)");
      vars.push("zone");
      continue;
    }
    if (kind === "LEVEL") {
      const chosen =
        move.amount && typeof move.amount === "object" && "chosen" in move.amount
          ? (move.amount as { chosen: { min: number; max: number } }).chosen
          : undefined;
      if (!chosen || typeof chosen.min !== "number" || typeof chosen.max !== "number") {
        unwritten("moves: DECLARE LEVEL without numeric min/max range");
      }
      lines.push("Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_LVRANK)", `local lv=Duel.AnnounceLevel(tp,${chosen.min},${chosen.max})`);
      vars.push("lv");
      continue;
    }
    if (kind === "USED_OPPONENT_MZONE") {
      const amt = move.amount !== undefined ? valueExpr(move.amount, makeCondCtx(ctx)) : "1";
      lines.push(
        "local fdzone=0",
        "for i=0,4 do",
        "\tif Duel.GetFieldCard(1-tp,LOCATION_MZONE,i) then fdzone=fdzone|(1<<i) end",
        "end",
        `local zone=Duel.SelectField(tp,${amt},0,LOCATION_MZONE,(~fdzone|0x60)<<16)`,
        "Duel.Hint(HINT_ZONE,tp,zone)",
      );
      vars.push("zone");
      continue;
    }
    const announce =
      ANNOUNCE[kind] ??
      unwritten(
        kind === "UNUSED_MZONE"
          ? "moves: DECLARE UNUSED_MZONE (the zone is kept for the card's other effects, which an effect's label can't do)"
          : `moves: DECLARE ${kind}`,
      );
    const v = kind === "RACE" ? "race" : "att";
    lines.push(`Duel.Hint(HINT_SELECTMSG,tp,${announce.hint})`, `local ${v}=${announce.call}`);
    vars.push(v);
    // Every Type or Attribute ocgcore has is offered (bridge decision race-attribute-all-declare)
    ctx.script.bridge("race-attribute-all-declare");
  }
  // Kept where the card's effect that reads it reads it (declarationLink), or in this effect's own label
  const linked = declarationLink(ctx.card)?.declarer === ctx.effect;
  lines.push(`${linked ? "e:GetLabelObject()" : "e"}:SetLabel(${vars.join(",")})`);
  return lines;
}

/** Synthesizes the `chk==0` legality expression and execution lines for a `cost` move. */
export function compileCostMove(move: Move, ctx: MoveContext): { check: string; exec: string[]; preDecls?: string[] } {
  const res = compileCostMoveCore(move, ctx);
  if (!move.requires?.length) return res;
  const reqCheck = conditions(move.requires, makeCondCtx(ctx));
  if (reqCheck === "true") return res;
  return { ...res, check: res.check === "true" ? reqCheck : and([reqCheck, res.check]) };
}

function compileCostMoveCore(move: Move, ctx: MoveContext): { check: string; exec: string[]; preDecls?: string[] } {
  validateUnsupportedMoveFields(move, true);
  // A cost banished until a later phase returns via writeTempBanish; any other `until` on a cost stops the card
  const costTempBanishPhase =
    move.until?.length &&
    move.move === "BANISH" &&
    move.until.length === 1 &&
    !(move.times && move.times > 1) &&
    (["END_PHASE", "STANDBY_PHASE", "DRAW_PHASE", "BATTLE_PHASE"].includes(move.until[0]) || move.until[0].startsWith("PHASE_"))
      ? move.until[0]
      : undefined;
  if (move.until?.length) {
    if (!costTempBanishPhase) unwritten(`cost: ${move.move} until ${move.until.join(",")}`);
    if (ctx.script.dialect.engine === "edopro") unwritten("edopro: temporary BANISH until");
  }
  const condCtx = makeCondCtx(ctx);
  const mvNeedsFreeZone = ctx.costFreesMzone && Boolean(move.from?.own?.includes("MZONE"));
  const rsn = () => reasonMask(move);

  switch (move.move) {
    case "DETACH": {
      const { min, max } = boundsExpr(move.count, condCtx);
      const owner = detachedFrom(move, condCtx);
      const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;
      const refUsed = Boolean(refName && isRefUsedLater(ctx.effect, refName));
      const movedUsed = isMovedUsedLater(ctx.effect, "DETACH");
      const rememberRef = refUsed || movedUsed;
      if (rememberRef) {
        const onlyCounted =
          (!refUsed || isRefOnlyCounted(ctx.effect, refName!)) &&
          (!movedUsed || isMovedOnlyCounted(ctx.effect, "DETACH"));
        if (!ctx.effect.modes?.length && onlyCounted) {
          if (refName) ctx.bindings.bindNumber(refName, "e:GetLabel()", "cost", 1);
          if (movedUsed) ctx.bindings.bindMoved("DETACH", { countExpr: "e:GetLabel()", origin: "cost" });
          if (refUsed && isRefOnlyCountedInTargets(ctx.effect, refName!)) {
            const tgs = findTargets(ctx);
            if (tgs.length === 1) {
              const tgSpec = tgs[0];
              const tgInfo = compiledFilter(tgSpec.filter, ctx, "tgfilter", false, tgSpec.zones);
              const tgTrail = tgInfo.args.length ? `,${tgInfo.args.join(",")}` : "";
              const maxBound = max === "99" ? "rt" : `math.min(${max},rt)`;
              return {
                check: `${owner}:CheckRemoveOverlayCard(tp,${min},${rsn()}) and Duel.IsExistingTarget(${tgInfo.fn},tp,${tgSpec.fromOwn},${tgSpec.fromOppo},${min},${tgInfo.exclude}${tgTrail})`,
                exec: [
                  `local rt=Duel.GetTargetCount(${tgInfo.fn},tp,${tgSpec.fromOwn},${tgSpec.fromOppo},${tgInfo.exclude}${tgTrail})`,
                  `local ct=${owner}:RemoveOverlayCard(tp,${min},${maxBound},${rsn()})`,
                  "e:SetLabel(ct)",
                ],
              };
            }
          }
          const firstMoves = ctx.effect.does?.[0]?.moves ?? [];
          const chosenMove =
            firstMoves.length === 1 && firstMoves[0].pick === "CHOSEN" && firstMoves[0].from ? firstMoves[0] : undefined;
          if (chosenMove && !ctx.effect.targets) {
            const mvInfo = compiledFilter(effectiveMoveFilter(chosenMove, false, false), ctx, "tgfilter", false);
            const mvTrail = mvInfo.args.length ? `,${mvInfo.args.join(",")}` : "";
            const mvOwn = locations(chosenMove.from!.own);
            const mvOppo = locations(chosenMove.from!.opponent);
            const maxBound = max === "99" ? "rt" : `math.min(${max},rt)`;
            return {
              check: `${owner}:CheckRemoveOverlayCard(tp,${min},${rsn()}) and Duel.IsExistingMatchingCard(${mvInfo.fn},tp,${mvOwn},${mvOppo},${min},${mvInfo.exclude}${mvTrail})`,
              exec: [
                `local rt=Duel.GetMatchingGroupCount(${mvInfo.fn},tp,${mvOwn},${mvOppo},${mvInfo.exclude}${mvTrail})`,
                `local ct=${owner}:RemoveOverlayCard(tp,${min},${maxBound},${rsn()})`,
                "e:SetLabel(ct)",
              ],
            };
          }
          return {
            check: `${owner}:CheckRemoveOverlayCard(tp,${min},${rsn()})`,
            exec: [
              `local ct=${owner}:RemoveOverlayCard(tp,${min},${max},${rsn()})`,
              "e:SetLabel(ct)",
            ],
          };
        }
        const ownerKey = refName ?? "MOVED_DETACH";
        if (min === "1" && max === "1") {
          ctx.bindings.claimLabelObject(ownerKey, false);
          if (refName) ctx.bindings.bindCard(refName, "e:GetLabelObject()", "cost");
          if (movedUsed) ctx.bindings.bindMoved("DETACH", { cardsExpr: "e:GetLabelObject()", single: true, origin: "cost" });
          return {
            check: `${owner}:CheckRemoveOverlayCard(tp,${min},${rsn()})`,
            exec: [
              `${owner}:RemoveOverlayCard(tp,${min},${max},${rsn()})`,
              "e:SetLabelObject(Duel.GetOperatedGroup():GetFirst())",
            ],
          };
        }
        ctx.bindings.claimLabelObject(ownerKey, true);
        if (refName) ctx.bindings.bindGroup(refName, "e:GetLabelObject()", "cost", { keptAlive: true });
        if (movedUsed) ctx.bindings.bindMoved("DETACH", { cardsExpr: "e:GetLabelObject()", origin: "cost" });
        return {
          check: `${owner}:CheckRemoveOverlayCard(tp,${min},${rsn()})`,
          exec: [
            `${owner}:RemoveOverlayCard(tp,${min},${max},${rsn()})`,
            "local og=Duel.GetOperatedGroup()",
            "if e:GetLabelObject() then e:GetLabelObject():DeleteGroup() end",
            "og:KeepAlive()",
            "e:SetLabelObject(og)",
          ],
        };
      }
      return {
        check: `${owner}:CheckRemoveOverlayCard(tp,${min},${rsn()})`,
        exec: [`${owner}:RemoveOverlayCard(tp,${min},${max},${rsn()})`],
      };
    }
    case "PAY_LP": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("cost: PAY_LP without amount");
      const checkAmt = typeof move.amount === "number" ? amt : `math.max(1,${amt})`;
      if (isMovedUsedLater(ctx.effect, "PAY_LP")) {
        ctx.bindings.bindMoved("PAY_LP", { countExpr: "e:GetLabel()", origin: "cost" });
        return {
          check: `Duel.CheckLPCost(${p},${checkAmt})`,
          exec: [`local lp=${amt}`, "e:SetLabel(lp)", `Duel.PayLPCost(${p},lp)`],
        };
      }
      return {
        check: `Duel.CheckLPCost(${p},${checkAmt})`,
        exec: [`Duel.PayLPCost(${p},${amt})`],
      };
    }
    case "REMOVE_COUNTER": {
      const { check, remove } = counterRemoval(move, condCtx);
      return { check, exec: [remove] };
    }
    case "DISCARD":
    case "TO_GRAVE":
    case "BANISH":
    case "TO_HAND":
    case "TO_DECK":
    case "TRIBUTE":
    case "REVEAL": {
      if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
        const self = "e:GetHandler()";
        if (move.move === "DISCARD") {
          return {
            check: `${self}:IsDiscardable()`,
            exec: [`Duel.SendtoGrave(${self},${rsn()})`],
          };
        }
        if (move.move === "TO_GRAVE") {
          return {
            check: `${self}:IsAbleToGraveAsCost()`,
            exec: [`Duel.SendtoGrave(${self},${rsn()})`],
          };
        }
        if (move.move === "BANISH") {
          const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
          const check = pos === "POS_FACEDOWN" ? `${self}:IsAbleToRemoveAsCost(tp,POS_FACEDOWN)` : `${self}:IsAbleToRemoveAsCost()`;
          if (costTempBanishPhase) {
            ctx.script.reserveFlags(0);
            return {
              check,
              exec: [
                `local rg=Group.FromCards(${self})`,
                ...writeTempBanish(ctx.script, {
                  groupVar: "rg",
                  phase: costTempBanishPhase,
                  tp: "tp",
                  flagOffset: 0,
                  reasons: rsn(),
                }),
              ],
            };
          }
          return { check, exec: [`Duel.Remove(${self},${pos},${rsn()})`] };
        }
        if (move.move === "TO_HAND") {
          return { check: `${self}:IsAbleToHandAsCost()`, exec: [`Duel.SendtoHand(${self},nil,${rsn()})`] };
        }
        if (move.move === "TO_DECK") {
          return {
            check: `${self}:IsAbleToDeckAsCost()`,
            exec: [`Duel.SendtoDeck(${self},nil,SEQ_DECKSHUFFLE,${rsn()})`],
          };
        }
        if (move.move === "TRIBUTE") {
          return wrapCostReplace(ctx, "tribute_self", `${self}:IsReleasable()`, [`Duel.Release(${self},${rsn()})`]);
        }
        return { check: `not ${self}:IsPublic()`, exec: [`Duel.ConfirmCards(1-tp,${self})`] };
      }

      if (move.move === "BANISH" && move.pick === "DECK_TOP") {
        const ct = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
        const p = move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        return {
          check: `Duel.GetDecktopGroup(${p},${ct}):FilterCount(Card.IsAbleToRemoveAsCost,nil,${pos})==${ct}`,
          exec: [
            `local g=Duel.GetDecktopGroup(${p},${ct})`,
            "Duel.DisableShuffleCheck()",
            `Duel.Remove(g,${pos},${rsn()})`,
          ],
        };
      }

      if (move.move === "REVEAL" && move.pick === "ALL" && move.from) {
        const filter = { ...(move.card ?? {}), none: [...(move.card?.none ?? []), { states: ["REVEALED"] }] };
        const { fn, exclude, args } = compiledFilter(filter, ctx, "costfilter", false);
        const own = locations(move.from.own);
        const oppo = locations(move.from.opponent);
        const trail = args.length ? `,${args.join(",")}` : "";
        const viewer = move.player ? player(move.player, "tp") : "1-tp";
        const ownHand = (move.from.own ?? []).includes("HAND");
        return {
          check: `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},1,${exclude}${trail})`,
          exec: [
            `local g=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`,
            `Duel.ConfirmCards(${viewer},g)`,
            ...(ownHand ? ["Duel.ShuffleHand(tp)"] : []),
          ],
        };
      }

      if (move.pick === "CHOSEN" && move.from) {
        const deckTopMix = compileBanishDeckTopMixCost(move, ctx, condCtx);
        if (deckTopMix) return deckTopMix;
        const filter =
          move.move === "REVEAL"
            ? { ...(move.card ?? {}), none: [...(move.card?.none ?? []), { states: ["REVEALED"] }] }
            : effectiveMoveFilter(move, true, false, mvNeedsFreeZone);
        // The zone it frees must be one the effect Summons to
        const zones = mvNeedsFreeZone ? effectSummonZones(ctx) : undefined;
        if (zones && move.pickRequires?.length) unwritten("cost: a subgroup that frees one of particular zones");
        const { fn, exclude, args } = compiledFilter(filter, ctx, "costfilter", false, zones);
        const own = locations(move.from.own);
        const oppo = locations(move.from.opponent);
        const { min, max } = boundsExpr(move.count, condCtx);
        const trail = args.length ? `,${args.join(",")}` : "";
        const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;

        if (move.pickRequires?.length) {
          if (ctx.script.dialect.engine === "edopro") unwritten("edopro: cost pickRequires");
          const numMin = Number(min);
          const numMax = Number(max);
          const sg = compilePickRequires(
            ctx.script,
            move.pickRequires,
            refName ?? "CHOSEN1",
            { min: Number.isNaN(numMin) ? undefined : numMin, max: Number.isNaN(numMax) ? undefined : numMax },
            { self: "e:GetHandler()", tp: "tp", dialect: ctx.script.dialect, script: ctx.script, effect: "e", eg: "eg", ep: "ep", ev: "ev", re: "re", r: "r", rp: "rp", bindings: ctx.bindings, counted: ctx.counted, globalCheck: ctx.globalCheck },
            condCtx,
            { freeMzone: mvNeedsFreeZone },
          );
          const sgTrail = sg.args.length ? `,${sg.args.join(",")}` : "";
          const preDecls = [`local g=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`];
          const hint = HINTMSG_BY_MOVE[move.move] ?? "HINTMSG_TOGRAVE";
          const gVar = "cg";
          const exec: string[] = [
            `local g=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`,
            `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
            `local ${gVar}=g:SelectSubGroup(tp,${sg.fn},false,${min},${max}${sgTrail})`,
          ];
          const refUsed = Boolean(refName && isRefUsedLater(ctx.effect, refName));
          const movedUsed = isMovedUsedLater(ctx.effect, move.move);
          if (refUsed || movedUsed) {
            const onlyCounted =
              (!refUsed || isRefOnlyCounted(ctx.effect, refName!)) &&
              (!movedUsed || isMovedOnlyCounted(ctx.effect, move.move));
            if (!ctx.effect.modes?.length && onlyCounted) {
              if (refName) ctx.bindings.bindNumber(refName, "e:GetLabel()", "cost", 1);
              if (movedUsed) ctx.bindings.bindMoved(move.move, { countExpr: "e:GetLabel()", origin: "cost" });
              exec.push(`e:SetLabel(#${gVar})`);
            } else if (min === "1" && max === "1") {
              const ownerKey = refName ?? `MOVED_${move.move}`;
              ctx.bindings.claimLabelObject(ownerKey, false);
              if (refName) ctx.bindings.bindCard(refName, "e:GetLabelObject()", "cost");
              if (movedUsed) ctx.bindings.bindMoved(move.move, { cardsExpr: "e:GetLabelObject()", single: true, origin: "cost" });
              exec.push(`e:SetLabelObject(${gVar}:GetFirst())`);
            } else {
              const ownerKey = refName ?? `MOVED_${move.move}`;
              ctx.bindings.claimLabelObject(ownerKey, true);
              if (refName) ctx.bindings.bindGroup(refName, "e:GetLabelObject()", "cost", { keptAlive: true });
              if (movedUsed) ctx.bindings.bindMoved(move.move, { cardsExpr: "e:GetLabelObject()", countExpr: "e:GetLabel()", origin: "cost" });
              exec.push(
                "local prev=e:GetLabelObject()",
                'if prev and aux.GetValueType(prev)=="Group" then prev:DeleteGroup() end',
                `${gVar}:KeepAlive()`,
                `e:SetLabelObject(${gVar})`,
                ...(ctx.effect.modes?.length ? [] : [`e:SetLabel(#${gVar})`]),
              );
            }
          }
          exec.push(...costGroupMove(move, gVar, ctx));
          return {
            preDecls,
            check: `g:CheckSubGroup(${sg.fn},${min},${max}${sgTrail})`,
            exec,
          };
        }

        const useReleaseGroup =
          move.move === "TRIBUTE" && own === "LOCATION_MZONE" && oppo === "0" && !move.pickRequires?.length && !zones;
        let activeFn = fn;
        let activeArgs = args;
        if (useReleaseGroup && fn !== "nil") {
          const base = mvNeedsFreeZone
            ? compiledFilter(effectiveMoveFilter(move, true, false, false), ctx, "costfilter", false)
            : { fn, args };
          const params = base.args.includes("tp") ? [...base.args] : ["tp", ...base.args];
          const baseCall =
            base.fn === "nil" ? "true" : `${base.fn}(c${base.args.length ? `,${base.args.join(",")}` : ""})`;
          const body = mvNeedsFreeZone
            ? [
                "local te=c:IsHasEffect(EFFECT_EXTRA_RELEASE_NONSUM,tp)",
                `if not (te and te:GetLabel()==1) and not (${baseCall}) then return false end`,
                "return Duel.GetMZoneCount(tp,c)>0",
              ]
            : [
                "local te=c:IsHasEffect(EFFECT_EXTRA_RELEASE_NONSUM,tp)",
                "if te and te:GetLabel()==1 then return true end",
                `return ${baseCall}`,
              ];
          activeFn = ctx.script.fn("relfilter", `c,${params.join(",")}`, body);
          activeArgs = params;
        }
        const activeTrail = activeArgs.length ? `,${activeArgs.join(",")}` : "";
        const check = useReleaseGroup
          ? `Duel.CheckReleaseGroup(tp,${activeFn},${min},${exclude}${activeTrail})`
          : `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},${min},${exclude}${trail})`;
        const selectCall = (f: string, maxB: string, tr: string) =>
          useReleaseGroup
            ? `Duel.SelectReleaseGroup(tp,${f},${min},${maxB},${exclude}${tr})`
            : `Duel.SelectMatchingCard(tp,${f},tp,${own},${oppo},${min},${maxB},${exclude}${tr})`;
        const hint = HINTMSG_BY_MOVE[move.move] ?? "HINTMSG_TOGRAVE";

        if (move.optional) {
          const movedUsed = isMovedUsedLater(ctx.effect, move.move);
          const ask = `Duel.SelectYesNo(tp,${ctx.script.stringId()})`;
          const moveLines = costGroupMove(move, "g", ctx);
          if (movedUsed && moveLines.length === 1) {
            ctx.bindings.claimLabelObject(`MOVED_${move.move}`, true);
            ctx.bindings.bindMoved(move.move, { cardsExpr: "e:GetLabelObject()", countExpr: "#e:GetLabelObject()", origin: "cost" });
            return {
              check: "true",
              exec: [
                "local prev=e:GetLabelObject()",
                'if prev and aux.GetValueType(prev)=="Group" then prev:DeleteGroup() end',
                "local cg=Group.CreateGroup()",
                `if ${check} and ${ask} then`,
                `\tDuel.Hint(HINT_SELECTMSG,tp,${hint})`,
                `\tlocal g=${selectCall(activeFn, max, activeTrail)}`,
                `\tif ${moveLines[0]}>0 then`,
                "\t\tcg:Merge(Duel.GetOperatedGroup())",
                "\tend",
                "end",
                "cg:KeepAlive()",
                "e:SetLabelObject(cg)",
              ],
            };
          }
          return {
            check: "true",
            exec: [
              `if ${check} and ${ask} then`,
              `\tDuel.Hint(HINT_SELECTMSG,tp,${hint})`,
              `\tlocal g=${selectCall(activeFn, max, activeTrail)}`,
              ...moveLines.map((l) => `\t${l}`),
              "end",
            ],
          };
        }

        if (move.move === "DISCARD" && own === "LOCATION_HAND" && oppo === "0") {
          const discRefUsed = Boolean(refName && isRefUsedLater(ctx.effect, refName));
          const discMovedUsed = isMovedUsedLater(ctx.effect, "DISCARD");
          if (discRefUsed || discMovedUsed) {
            if (discRefUsed && isRefOnlyCountedInTargets(ctx.effect, refName!) && !ctx.effect.modes?.length) {
              const tgs = findTargets(ctx);
              if (tgs.length === 1) {
                const tgSpec = tgs[0];
                const tgInfo = compiledFilter(tgSpec.filter, ctx, "tgfilter", false, tgSpec.zones);
                const tgTrail = tgInfo.args.length ? `,${tgInfo.args.join(",")}` : "";
                ctx.bindings.bindNumber(refName!, "e:GetLabel()", "cost", 1);
                if (discMovedUsed) ctx.bindings.bindMoved("DISCARD", { countExpr: "e:GetLabel()", origin: "cost" });
                return {
                  check: `${check} and Duel.IsExistingTarget(${tgInfo.fn},tp,${tgSpec.fromOwn},${tgSpec.fromOppo},1,${tgInfo.exclude}${tgTrail})`,
                  exec: [
                    `local rt=Duel.GetTargetCount(${tgInfo.fn},tp,${tgSpec.fromOwn},${tgSpec.fromOppo},${tgInfo.exclude}${tgTrail})`,
                    `local ct=Duel.DiscardHand(tp,${fn},${min},rt,${rsn()},${exclude}${trail})`,
                    "e:SetLabel(ct)",
                  ],
                };
              }
            }
            if (!discRefUsed && discMovedUsed && isMovedOnlyCounted(ctx.effect, "DISCARD") && !ctx.effect.modes?.length) {
              ctx.bindings.bindMoved("DISCARD", { countExpr: "e:GetLabel()", origin: "cost" });
              return {
                check,
                exec: [
                  `local ct=Duel.DiscardHand(tp,${fn},${min},${max},${rsn()},${exclude}${trail})`,
                  "e:SetLabel(ct)",
                ],
              };
            }
          } else {
            return wrapCostReplace(ctx, "discard", check, [
              `Duel.DiscardHand(tp,${fn},${min},${max},${rsn()},${exclude}${trail})`,
            ]);
          }
        }
        const refUsed = Boolean(refName && isRefUsedLater(ctx.effect, refName));
        const movedUsed = isMovedUsedLater(ctx.effect, move.move);
        if (refUsed || movedUsed) {
          const isSingleCost = min === "1" && max === "1";
          const ownerKey = refName ?? `MOVED_${move.move}`;
          ctx.bindings.claimLabelObject(ownerKey, !isSingleCost);
          if (isSingleCost) {
            if (refName) ctx.bindings.bindCard(refName, "e:GetLabelObject()", "cost");
            if (movedUsed) ctx.bindings.bindMoved(move.move, { cardsExpr: "e:GetLabelObject()", single: true, origin: "cost" });
          } else {
            if (refName) ctx.bindings.bindGroup(refName, "e:GetLabelObject()", "cost", { keptAlive: true });
            if (movedUsed) {
              ctx.bindings.bindMoved(move.move, {
                cardsExpr: "e:GetLabelObject()",
                countExpr: ctx.effect.modes?.length ? "#e:GetLabelObject()" : "e:GetLabel()",
                origin: "cost",
              });
            }
          }

          // When target or does[0] depends on a single-card cost ref, fold that existence check into costfilter
          let costFn = activeFn;
          let costArgs = activeArgs;
          if (isSingleCost && refUsed) {
            const extraCostCheck = buildCostDependentCheck(ctx, refName!);
            if (extraCostCheck) {
              const innerCall = costFn === "nil" ? "true" : `${costFn}(c${costArgs.length ? `,${costArgs.join(",")}` : ""})`;
              const combined = and([innerCall, extraCostCheck]);
              const neededParams = ["e", "tp", "eg", "ep", "ev", "re", "r", "rp"].filter((v) =>
                new RegExp(`(?<![.:\\w])${v}(?!\\w)`).test(combined),
              );
              costFn = ctx.script.fn("costfilter", `c${neededParams.length ? `,${neededParams.join(",")}` : ""}`, [
                `return ${combined}`,
              ]);
              costArgs = neededParams;
            }
          }
          const costTrail = costArgs.length ? `,${costArgs.join(",")}` : "";
          let costCheck = useReleaseGroup
            ? `Duel.CheckReleaseGroup(tp,${costFn},${min},${exclude}${costTrail})`
            : `Duel.IsExistingMatchingCard(${costFn},tp,${own},${oppo},${min},${exclude}${costTrail})`;
          let maxBound = max;
          const preSelect: string[] = [];
          if (!isSingleCost && movedUsed && !ctx.effect.targets && !ctx.effect.modes?.length) {
            const firstMoves = ctx.effect.does?.[0]?.moves ?? [];
            const chosenMove = firstMoves.find(
              (m) => m.pick === "CHOSEN" && m.from && JSON.stringify(m.count ?? {}).includes(`"moved":${JSON.stringify(move.move)}`),
            );
            if (chosenMove && chosenMove.from) {
              const mvInfo = compiledFilter(effectiveMoveFilter(chosenMove, false, false), ctx, "tgfilter", false);
              const mvTrail = mvInfo.args.length ? `,${mvInfo.args.join(",")}` : "";
              const mvOwn = locations(chosenMove.from.own);
              const mvOppo = locations(chosenMove.from.opponent);
              costCheck = `${costCheck} and Duel.IsExistingMatchingCard(${mvInfo.fn},tp,${mvOwn},${mvOppo},${min},${mvInfo.exclude}${mvTrail})`;
              preSelect.push(`local rt=Duel.GetMatchingGroupCount(${mvInfo.fn},tp,${mvOwn},${mvOppo},${mvInfo.exclude}${mvTrail})`);
              maxBound = max === "99" ? "rt" : `math.min(${max},rt)`;
            }
          }
          const bindLines = isSingleCost
            ? ["e:SetLabelObject(g:GetFirst())"]
            : [
                "local prev=e:GetLabelObject()",
                'if prev and aux.GetValueType(prev)=="Group" then prev:DeleteGroup() end',
                "g:KeepAlive()",
                "e:SetLabelObject(g)",
                ...(movedUsed && !ctx.effect.modes?.length ? ["e:SetLabel(#g)"] : []),
              ];
          const exec: string[] = [
            ...preSelect,
            `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
            `local g=${selectCall(costFn, maxBound, costTrail)}`,
            ...bindLines,
            ...costGroupMove(move, "g", ctx),
          ];
          return { check: costCheck, exec };
        }
        const exec: string[] = [
          `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
          `local g=${selectCall(activeFn, max, activeTrail)}`,
          ...costGroupMove(move, "g", ctx),
        ];
        if (useReleaseGroup) {
          return wrapCostReplace(ctx, "tribute", check, exec);
        }
        return { check, exec };
      }

      // Sent from the top of the Deck, as MyCard's Charge of the Light Brigade pays it
      if (move.move === "TO_GRAVE" && move.pick === "DECK_TOP") {
        const ct = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        const p = move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        return { check: `Duel.IsPlayerCanDiscardDeckAsCost(${p},${ct})`, exec: [`Duel.DiscardDeck(${p},${ct},${rsn()})`] };
      }

      // Picked at random among those that can pay it, as MyCard's Fire Sorcerer banishes 2 cards from its hand
      if (move.pick === "RANDOM" && move.from && move.move !== "REVEAL") {
        const { fn, exclude, args } = compiledFilter(effectiveMoveFilter(move, true, false, mvNeedsFreeZone), ctx, "costfilter", false);
        const { min, max } = boundsExpr(move.count, condCtx);
        if (min !== max) unwritten("cost: a random pick of a number of cards that isn't fixed");
        const own = locations(move.from.own);
        const oppo = locations(move.from.opponent);
        const trail = args.length ? `,${args.join(",")}` : "";
        return {
          check: `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},${min},${exclude}${trail})`,
          exec: [
            `local g=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail}):RandomSelect(tp,${min})`,
            ...costGroupMove(move, "g", ctx),
          ],
        };
      }
      return unwritten(`cost: ${move.move} with pick ${move.pick}`);
    }
    case "CHANGE_POSITION": {
      if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
        const pos = move.position?.[0] ? constant("POS_", move.position[0]) : unwritten("cost: CHANGE_POSITION without position");
        return {
          check: "true",
          exec: [`Duel.ChangePosition(e:GetHandler(),${pos})`],
        };
      }
      return unwritten(`cost: CHANGE_POSITION with pick ${move.pick}`);
    }
    default:
      return unwritten(`cost: move ${move.move}`);
  }
}

/** Whether `filter` has no predicates beyond `places` within `allowedPlaces` (ignoring `able` / empty `states`). */
function isTrivialPlaceFilter(filter: CardFilter, allowedPlaces: NonNullable<CardFilter["places"]>): boolean {
  const keys = Object.keys(filter).filter((k) => {
    const v = filter[k as keyof CardFilter];
    return k !== "able" && k !== "places" && !(k === "states" && Array.isArray(v) && v.length === 0);
  });
  return keys.length === 0 && (filter.places ?? []).every((p) => allowedPlaces.includes(p));
}

/**
 * Compiles a mixed-location `BANISH` cost choosing fixed `ct` cards from own Deck top (`DECK_TOP` state) plus
 * other own locations (such as `GRAVE`, as in MyCard's Trirealm Rift Delectation).
 */
function compileBanishDeckTopMixCost(
  move: Move,
  ctx: MoveContext,
  condCtx: ConditionContext,
): { check: string; exec: string[]; preDecls?: string[] } | undefined {
  if (
    move.move !== "BANISH" ||
    move.optional ||
    move.until?.length ||
    move.pickRequires?.length ||
    move.from?.opponent?.length ||
    !move.from?.own?.includes("DECK") ||
    !move.card?.anyOf?.length
  ) {
    return undefined;
  }
  const deckBranches = move.card.anyOf.filter((b) => b.places?.includes("DECK") && b.states?.includes("DECK_TOP"));
  const otherBranches = move.card.anyOf.filter((b) => !deckBranches.includes(b));
  if (deckBranches.length !== 1 || !otherBranches.length) return undefined;

  const { anyOf: _anyOf, ...baseRest } = move.card;
  if (Object.keys(baseRest).length > 0) return undefined;
  const deckBranch = deckBranches[0];
  const deckRest: CardFilter = { ...deckBranch, states: (deckBranch.states ?? []).filter((s) => s !== "DECK_TOP") };
  if (!isTrivialPlaceFilter(deckRest, ["DECK"])) return undefined;

  const otherPlaces = (move.from.own ?? []).filter((p) => p !== "DECK");
  if (!otherPlaces.length) return undefined;
  const otherFilter: CardFilter = otherBranches.length === 1 ? otherBranches[0] : { anyOf: otherBranches };
  const { min, max } = boundsExpr(move.count, condCtx);
  if (min !== max) return undefined;

  const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
  const otherLocs = locations(otherPlaces);
  let otherFn = "Card.IsAbleToRemoveAsCost";
  let otherEx = "nil";
  let otherTrail = `,${pos}`;
  if (!isTrivialPlaceFilter(otherFilter, otherPlaces)) {
    const ableExpr = pos === "POS_FACEDOWN" ? "c:IsAbleToRemoveAsCost(tp,POS_FACEDOWN)" : "c:IsAbleToRemoveAsCost()";
    const info = compiledFilter(otherFilter, ctx, "costfilter", false, undefined, undefined, undefined, ableExpr);
    otherFn = info.fn;
    otherEx = info.exclude;
    otherTrail = info.args.length ? `,${info.args.join(",")}` : "";
  }

  const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;
  const refUsed = Boolean(refName && isRefUsedLater(ctx.effect, refName));
  const movedUsed = isMovedUsedLater(ctx.effect, move.move);
  const bindLines: string[] = [];
  if (refUsed || movedUsed) {
    const ownerKey = refName ?? `MOVED_${move.move}`;
    ctx.bindings.claimLabelObject(ownerKey, true);
    if (refName) ctx.bindings.bindGroup(refName, "e:GetLabelObject()", "cost", { keptAlive: true });
    if (movedUsed) {
      ctx.bindings.bindMoved(move.move, {
        cardsExpr: "e:GetLabelObject()",
        countExpr: ctx.effect.modes?.length ? "#e:GetLabelObject()" : "e:GetLabel()",
        origin: "cost",
      });
    }
    bindLines.push(
      "local prev=e:GetLabelObject()",
      'if prev and aux.GetValueType(prev)=="Group" then prev:DeleteGroup() end',
      "dg:KeepAlive()",
      "e:SetLabelObject(dg)",
      ...(movedUsed && !ctx.effect.modes?.length ? ["e:SetLabel(#dg)"] : []),
    );
  }

  const hint = HINTMSG_BY_MOVE.BANISH ?? "HINTMSG_REMOVE";
  const deckCheck = `Duel.GetMatchingGroupCount(Card.IsAbleToRemoveAsCost,tp,LOCATION_DECK,0,nil,${pos})`;
  return {
    preDecls: [`local dct=${deckCheck}`],
    check: `dct>=${min} or Duel.IsExistingMatchingCard(${otherFn},tp,${otherLocs},0,${min}-dct,${otherEx}${otherTrail})`,
    exec: [
      `if dct>${min} then dct=${min} end`,
      "local gg=Group.CreateGroup()",
      `if (dct>=${min} and Duel.IsExistingMatchingCard(${otherFn},tp,${otherLocs},0,1,${otherEx}${otherTrail}) and Duel.SelectYesNo(tp,${ctx.script.stringId()})) or dct<${min} then`,
      "\tlocal st=dct",
      `\tif st==${min} then st=${min}-1 end`,
      `\tDuel.Hint(HINT_SELECTMSG,tp,${hint})`,
      `\tgg=Duel.SelectMatchingCard(tp,${otherFn},tp,${otherLocs},0,${min}-st,${min},${otherEx}${otherTrail})`,
      "\tDuel.HintSelection(gg)",
      "end",
      `if #gg>0 then dct=${min}-#gg end`,
      "local dg=dct>0 and Duel.GetDecktopGroup(tp,dct) or Group.CreateGroup()",
      "if #gg>0 then dg:Merge(gg) end",
      "Duel.DisableShuffleCheck()",
      ...bindLines,
      ...costGroupMove(move, "dg", ctx),
    ],
  };
}

/** A cost move made with the cards picked for it (`g`): its call with the move's reasons. */
function costGroupMove(move: Move, g: string, ctx: MoveContext): string[] {
  const rsn = reasonMask(move);
  switch (move.move) {
    case "DISCARD":
    case "TO_GRAVE":
      return [`Duel.SendtoGrave(${g},${rsn})`];
    case "BANISH":
      if (move.until?.length) {
        ctx.script.reserveFlags(0);
        return writeTempBanish(ctx.script, {
          groupVar: g,
          phase: move.until[0],
          tp: "tp",
          flagOffset: 0,
          reasons: rsn,
        });
      }
      return [`Duel.Remove(${g},${move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP"},${rsn})`];
    case "TO_HAND": {
      // Cards added from the Deck are shown
      const fromDeck = (move.from?.own ?? []).includes("DECK") || (move.from?.opponent ?? []).includes("DECK");
      return [`Duel.SendtoHand(${g},nil,${rsn})`, ...(fromDeck ? [`Duel.ConfirmCards(1-tp,${g})`] : [])];
    }
    case "TO_DECK":
      return [`Duel.SendtoDeck(${g},nil,${deckPlaceSeq(ctx.script, move.deckPlace)},${rsn})`];
    case "TRIBUTE":
      return [`Duel.Release(${g},${rsn})`];
    default:
      return [`Duel.ConfirmCards(1-tp,${g})`];
  }
}

/**
 * Writes `s.cost(e,tp,eg,ep,ev,re,r,rp,chk)` or returns `aux.bfgcost`, or `undefined` when an effect has no cost. The
 * limits kept as flags (ctx.limitFlags) are checked and counted here, as the effect is activated: a flag with
 * EFFECT_FLAG_OATH registered then is reset if that activation is negated.
 */
/**
 * Wraps a replaceable cost (`DISCARD`, `TRIBUTE`, `TRIBUTE_SELF`) with an inline `EFFECT_COST_REPLACE` (`84012625`)
 * check so uncoupled cost-replacement effects (Witchcrafter Walpurgis / Bystreet / Scroll, Prank-Kids Meow-Meow-Mu,
 * Naturia Camellia, custom cards) can substitute for the base cost without card-ID coupling.
 */
function wrapCostReplace(
  ctx: MoveContext,
  costKind: "discard" | "tribute" | "tribute_self",
  baseCheck: string,
  baseExec: string[],
): { check: string; exec: string[] } {
  const costrep = ctx.script.fn("costrep", "e,tp,kind,chk", [
    "local effs={}",
    "for _,te in ipairs({Duel.IsPlayerAffectedByEffect(tp,84012625)}) do",
    "\tlocal val=te:GetValue()",
    "\tif val and val(te,e,tp,kind,chk) then table.insert(effs,te) end",
    "end",
    "return effs",
  ]);
  const kindLit = JSON.stringify(costKind);
  return {
    check: `((${baseCheck}) or #${costrep}(e,tp,${kindLit},0)>0)`,
    exec: [
      `local cr=${costrep}(e,tp,${kindLit},1)`,
      `if #cr>0 and (not (${baseCheck}) or Duel.SelectEffectYesNo(tp,cr[1]:GetHandler())) then`,
      "\tlocal cre=cr[1]",
      "\tif #cr>1 then",
      "\t\tlocal opts={}",
      "\t\tfor _,te in ipairs(cr) do table.insert(opts,te:GetDescription()) end",
      "\t\tcre=cr[Duel.SelectOption(tp,table.unpack(opts))+1]",
      "\tend",
      "\tDuel.Hint(HINT_CARD,0,cre:GetHandler():GetOriginalCode())",
      "\tcre:GetOperation()(cre,tp,eg,ep,ev,re,r,rp)",
      "\tcre:UseCountLimit(tp)",
      "else",
      ...baseExec.map((l) => `\t${l}`),
      "end",
    ],
  };
}

export function writeCost(ctx: MoveContext): string | undefined {
  const costMoves = ctx.effect.cost ?? [];
  const costChecks = ctx.effect.costChecks ?? [];
  const onAct = ctx.effect.onActivation ?? [];
  const limitFlags = ctx.limitFlags ?? [];
  const paid = costMoves.length > 0 || costChecks.length > 0;
  if (!paid && !limitFlags.length) return undefined;

  if (
    !limitFlags.length &&
    costMoves.length === 1 &&
    !costChecks.length &&
    (!onAct.length || onActivationAfterTarget(ctx.effect)) &&
    costMoves[0].move === "BANISH" &&
    !costMoves[0].requires?.length &&
    (costMoves[0].pick === "THIS_CARD" ||
      (costMoves[0].cards && "who" in costMoves[0].cards && costMoves[0].cards.who === "THIS_CARD")) &&
    (!costMoves[0].position?.length || costMoves[0].position[0] === "FACEUP") &&
    reasonMask(costMoves[0]) === "REASON_COST"
  ) {
    const helper = ctx.script.dialect.auxHelper("aux.bfgcost");
    if (helper) return helper;
  }

  const checks: string[] = limitFlags.map((limit) => flagAvailable(limit, "tp"));
  if (costChecks.length) checks.push(conditions(costChecks, makeCondCtx(ctx)));
  const preDecls: string[] = [];
  const execLines: string[] = limitFlags.map((limit) => flagUse(limit, "tp"));
  for (const m of costMoves) {
    const compiled = compileCostMove(m, ctx);
    if (compiled.preDecls) preDecls.push(...compiled.preDecls);
    checks.push(compiled.check);
    execLines.push(...compiled.exec);
  }
  // With nothing paid, what is done on activation is the target's (buildTargetPlan): written in both, it would be done twice
  if (paid && onAct.length && !onActivationAfterTarget(ctx.effect)) {
    // What can be declared for this card is checked as the cost is (MyCard's Spiritual Art Familiars)
    checks.push(...declareChecks(ctx.effect));
    execLines.push(...writeOnActivationLines(ctx));
  }
  const body = [...preDecls, `if chk==0 then return ${and(checks)} end`, ...execLines];
  return ctx.script.fn("cost", "e,tp,eg,ep,ev,re,r,rp,chk", body);
}

/** Collects `pick === "TARGETED"` target definitions from `effect.does`. */
function findCostCountRef(ctx: MoveContext, count: PickCount | undefined): string | undefined {
  if (!count || count === "ALL") return undefined;
  const sideMoved = (v: unknown): string | undefined =>
    typeof v === "object" &&
    v !== null &&
    "countOf" in v &&
    typeof (v as { countOf: unknown }).countOf === "object" &&
    (v as { countOf: { moved?: string } }).countOf?.moved
      ? (v as { countOf: { moved: string } }).countOf.moved
      : undefined;
  const mv = sideMoved(count.min) ?? sideMoved(count.max);
  if (mv && ctx.bindings.getMoved(mv)?.origin === "cost") return `MOVED_${mv}`;
  const sideRef = (v: unknown): string | undefined =>
    typeof v === "object" &&
    v !== null &&
    "countOf" in v &&
    typeof (v as { countOf: unknown }).countOf === "object" &&
    (v as { countOf: { cards?: unknown } }).countOf?.cards &&
    typeof (v as { countOf: { cards: unknown } }).countOf.cards === "object" &&
    "ref" in (v as { countOf: { cards: { ref?: string } } }).countOf.cards
      ? (v as { countOf: { cards: { ref: string } } }).countOf.cards.ref
      : undefined;
  const r = sideRef(count.min) ?? sideRef(count.max);
  if (!r) return undefined;
  const b = ctx.bindings.get(r);
  if (b?.origin === "cost" && b.kind === "number") return r;
  const hasDiscard = (ctx.effect.cost ?? []).some(
    (cm) => cm.move === "DISCARD" && cm.cards && "ref" in cm.cards && cm.cards.ref === r,
  );
  return hasDiscard && isRefOnlyCountedInTargets(ctx.effect, r) ? r : undefined;
}

/** Whether `node` references any cost-bound card/group (`e:GetLabelObject()`). */
function referencesCostObject(node: unknown, ctx: MoveContext): boolean {
  const json = JSON.stringify(node);
  const costObjs = ctx.bindings.costBindings().filter(([, b]) => b.kind === "card" || b.kind === "group");
  if (costObjs.some(([name]) => json.includes(JSON.stringify(name)))) return true;
  for (const m of json.matchAll(/"moved":"([A-Z_]+)"/g)) {
    const mb = ctx.bindings.getMoved(m[1]);
    if (mb?.origin === "cost" && mb.cardsExpr) return true;
  }
  return false;
}

/**
 * Builds the target/first-part existence check evaluated inside `costfilter(c, ...)` when a single-card
 * cost ref (`refName`) is referenced by `target` or the first non-optional move of `does`.
 */
function buildCostDependentCheck(ctx: MoveContext, refName: string): string | undefined {
  const needle = JSON.stringify(refName);
  const candBindings = ctx.bindings.clone({ [refName]: { expr: "ec", kind: "card", origin: "cost" } });
  const candCtx: MoveContext = { ...ctx, bindings: candBindings };
  const tgs = findTargets(candCtx);
  if (tgs.length === 1 && JSON.stringify(tgs[0].filter).includes(needle)) {
    const spec = tgs[0];
    const tgInfo = compiledFilter(spec.filter, candCtx, "tgfilter", false, spec.zones, undefined, { ec: "c" });
    const trail = tgInfo.args.length ? `,${tgInfo.args.join(",")}` : "";
    const pool = emptyFromPoolGroup(spec.move, makeCondCtx(candCtx));
    if (pool) {
      return `${pool}:IsExists(${tgInfo.fn},${spec.min},${tgInfo.exclude}${trail})`;
    }
    return `Duel.IsExistingTarget(${tgInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${spec.min},${tgInfo.exclude}${trail})`;
  }
  const firstPart = (ctx.effect.does ?? [])[0];
  if (!tgs.length && firstPart && !firstPart.optional && !firstPart.requires?.length) {
    const checks: string[] = [];
    for (const m of firstPart.moves ?? []) {
      if (m.pick !== "CHOSEN" || !m.from || m.pickRequires?.length) continue;
      if (!JSON.stringify(m.card ?? {}).includes(needle)) continue;
      const zones = summonZones(m, candCtx);
      const targetP = m.player === "OPPONENT" ? "1-tp" : "tp";
      const exZone = extraDeckZoneExpr(m, targetP, "nil");
      const info = compiledFilter(effectiveMoveFilter(m, false, false), candCtx, m.move === "SPECIAL_SUMMON" ? "spfilter" : "filter", false, zones, exZone, { ec: "c" });
      const trail = info.args.length ? `,${info.args.join(",")}` : "";
      const own = locations(m.from.own);
      const oppo = locations(m.from.opponent);
      const { min } = m.count === "ALL" ? { min: "1" } : boundsExpr(m.count, makeCondCtx(candCtx));
      checks.push(`Duel.IsExistingMatchingCard(${info.fn},tp,${own},${oppo},${min},${info.exclude}${trail})`);
    }
    if (checks.length) return and(checks);
  }
  return undefined;
}

/**
 * When a `TARGETED` or `CHOSEN` move has `from: {}` (no board locations) and `card.among` names a
 * single group ref (e.g. `EVENT_CARDS` on Bystial Baldrake / Exosister Betrayal), returns that group's Lua expr.
 */
function emptyFromPoolGroup(move: Move, condCtx: ConditionContext): string | undefined {
  if ((move.from?.own?.length ?? 0) > 0 || (move.from?.opponent?.length ?? 0) > 0) return undefined;
  const among = move.card?.among;
  if (!among || among.length !== 1) return undefined;
  return cardRefExpr(among[0], condCtx, true);
}

function findTargets(ctx: MoveContext): TargetSpec[] {
  const found: TargetSpec[] = [];
  const seenRefs = new Set<string>();
  const condCtx = makeCondCtx(ctx);
  for (const part of ctx.effect.does ?? []) {
    for (const move of part.moves ?? []) {
      if (move.pick !== "TARGETED") continue;
      if (!move.from) unwritten(`target: TARGETED ${move.move} without from`);
      const refName = move.cards && "ref" in move.cards ? move.cards.ref : "TARGET";
      if (seenRefs.has(refName)) continue;
      seenRefs.add(refName);
      const costRef = findCostCountRef(ctx, move.count);
      const single = costRef ? false : singleCount(move.count);
      const { min, max } = costRef ? { min: "e:GetLabel()", max: "e:GetLabel()" } : boundsExpr(move.count, condCtx);
      const zones = summonZones(move, ctx);
      // A Summon to particular zones checks a free one in its filter
      const needsMzoneCheck =
        move.move === "SPECIAL_SUMMON" && !zones && !ctx.costFreesMzone && move.player !== "OPPONENT" && move.player !== "BOTH";
      const needsNecrovalley = isNecrovalleySensitiveMove(move.move) && usesGrave(move.from);
      const filter = effectiveMoveFilter(move, false, true);
      found.push({
        move,
        refName,
        single,
        min,
        max,
        filter,
        fromOwn: locations(move.from.own),
        fromOppo: locations(move.from.opponent),
        needsMzoneCheck,
        needsNecrovalley,
        zones,
        pickRequires: move.pickRequires,
      });
    }
  }
  if (found.length > 2) unwritten("target: multiple distinct TARGETED picks");
  if (found.length <= 1 && ctx.effect.targets) {
    // Some effects (e.g., Brinegir, Will of the Salamangreat, Heatleo, Keaf, Rage, Charge) declare a targetable
    // selection in `effect.legal` while `does` reads `{ ref: "TARGET" | "TARGET1" | "TARGET2" }`
    const legalTargets = (ctx.effect.legal ?? []).filter(
      (c): c is { atLeast: number; of: { matching: Need } } => "atLeast" in c && "matching" in c.of && c.of.matching.targetable,
    );
    if (legalTargets.length === 1) {
      const doesJson = JSON.stringify(ctx.effect.does ?? []);
      const referencedTargets = [...new Set([...doesJson.matchAll(/"ref":"(TARGET\d*)"/g)].map((m) => m[1]))];
      const missingRef = referencedTargets.find((r) => !seenRefs.has(r));
      if (found.length === 0 || missingRef) {
        const need = legalTargets[0].of.matching;
        if (need.count !== legalTargets[0].atLeast) unwritten("target: legal targetable count mismatch");
        const refName = missingRef ?? "TARGET";
        const synthMove: Move = {
          move: "REVEAL",
          pick: "TARGETED",
          cards: { ref: refName },
          count: { min: need.count, max: need.count },
          from: need.from,
          card: need.card,
          ...(need.pickRequires ? { pickRequires: need.pickRequires } : {}),
        };
        const targetFilter: CardFilter = { ...(need.card ?? {}), able: [...(need.card?.able ?? []), "TARGET"] };
        found.push({
          move: synthMove,
          refName,
          single: need.count === 1,
          min: String(need.count),
          max: String(need.count),
          filter: targetFilter,
          fromOwn: locations(need.from.own),
          fromOppo: locations(need.from.opponent),
          needsMzoneCheck: false,
          needsNecrovalley: false,
          pickRequires: need.pickRequires,
          fromLegal: true,
        });
        if (found.length === 2) {
          found.sort((a, b) => a.refName.localeCompare(b.refName));
        }
      }
    }
  }
  return found;
}

/**
 * Where a move puts cards in the Deck. The top or the bottom is its player's choice as it resolves: Duel.SelectOption
 * between them, as MyCard's Baobaboon and Dark Rose Fairy write it.
 */
function deckPlaceSeq(script: Script, deckPlace?: string[]): string {
  if (!deckPlace?.length) return "SEQ_DECKSHUFFLE";
  if (deckPlace.length === 2 && deckPlace.includes("DECKTOP") && deckPlace.includes("DECKBOT")) {
    return `(Duel.SelectOption(tp,${script.stringId()},${script.stringId()})==0 and SEQ_DECKTOP or SEQ_DECKBOTTOM)`;
  }
  if (deckPlace.length > 1) unwritten(`moves: multiple deckPlace choices ${deckPlace.join(",")}`);
  switch (deckPlace[0]) {
    case "DECKTOP":
      return "SEQ_DECKTOP";
    case "DECKBOT":
      return "SEQ_DECKBOTTOM";
    case "DECKSHUFFLE":
      return "SEQ_DECKSHUFFLE";
    default:
      return unwritten(`moves: deckPlace ${deckPlace[0]}`);
  }
}

function placeDestLocation(move: Move): { locConst: string; isPzone: boolean; isFzone: boolean } {
  if (move.zones?.length) {
    if (move.zones.length !== 1) unwritten(`moves: PLACE to multiple zones ${move.zones.join(",")}`);
    const z = move.zones[0];
    if (z === "PZONE") return { locConst: "LOCATION_PZONE", isPzone: true, isFzone: false };
    if (z === "FZONE") return { locConst: "LOCATION_FZONE", isPzone: false, isFzone: true };
    if (z === "SZONE") return { locConst: "LOCATION_SZONE", isPzone: false, isFzone: false };
    unwritten(`moves: PLACE to zone ${z}`);
  }
  if (move.card?.types?.includes("FIELD")) return { locConst: "LOCATION_FZONE", isPzone: false, isFzone: true };
  return { locConst: "LOCATION_SZONE", isPzone: false, isFzone: false };
}

function placeZoneCheckExpr(ctx: MoveContext, move: Move, playerExpr: string): { check: string; preDecls?: string[] } {
  const { isPzone, isFzone } = placeDestLocation(move);
  if (isFzone) return { check: "true" };
  if (isPzone) {
    return {
      check: `(Duel.CheckLocation(${playerExpr},LOCATION_PZONE,0) or Duel.CheckLocation(${playerExpr},LOCATION_PZONE,1))`,
    };
  }
  // A non-Continuous/non-Field/non-Equip Spell or non-Continuous Trap activated from hand occupies 1 SZone itself.
  const occupiesSzoneFromHand =
    ctx.effect.kind === "ACTIVATE" &&
    ((ctx.card.printed.kind === "SPELL" && !["CONTINUOUS", "FIELD", "EQUIP"].includes(ctx.card.printed.subType)) ||
      (ctx.card.printed.kind === "TRAP" && ctx.card.printed.subType !== "CONTINUOUS"));
  if (occupiesSzoneFromHand) {
    return {
      preDecls: ["local ft=e:IsHasType(EFFECT_TYPE_ACTIVATE) and e:GetHandler():IsLocation(LOCATION_HAND) and 1 or 0"],
      check: `Duel.GetLocationCount(${playerExpr},LOCATION_SZONE)>ft`,
    };
  }
  return { check: `Duel.GetLocationCount(${playerExpr},LOCATION_SZONE)>0` };
}

function chkcCondition(spec: TargetSpec, ctx: MoveContext, summonZoneCheck?: string): string {
  const parts: string[] = [];
  if (spec.fromOwn !== "0" && spec.fromOppo === "0") parts.push("chkc:IsControler(tp)");
  else if (spec.fromOwn === "0" && spec.fromOppo !== "0") parts.push("chkc:IsControler(1-tp)");
  const unionLoc = locations([...(spec.move.from?.own ?? []), ...(spec.move.from?.opponent ?? [])]);
  if (unionLoc !== "0") parts.push(`chkc:IsLocation(${unionLoc})`);
  if (spec.filter.states?.includes("NOT_SELF")) parts.push("chkc~=e:GetHandler()");
  const { cleaned } = splitNotSelf(spec.filter);
  const expr = expression(cleaned, {
    card: "chkc",
    self: "e:GetHandler()",
    tp: "tp",
    dialect: ctx.script.dialect,
    script: ctx.script,
    effect: "e",
    eg: "eg",
    ep: "ep",
    ev: "ev",
    re: "re",
    r: "r",
    rp: "rp",
    bindings: ctx.bindings,
    counted: ctx.counted,
    globalCheck: ctx.globalCheck,
    summonZones: spec.zones,
    summonZoneCheck,
  });
  if (expr !== "true") parts.push(expr);
  return and(parts);
}

/** Synthesizes `Duel.SetOperationInfo(...)` lines from `effect.declares` or `effect.does`. */
/** The moves that make a player draw, take damage or gain LP: those an effect that targets a player targets them for. */
const PLAYER_MOVES = new Set<MoveName>(["DRAW", "DAMAGE", "GAIN_LP"]);

/**
 * The player an effect targets (ruling: which-effects-target-a-player), when it has PLAYER_TARGET: the one its resolution
 * makes draw, take damage or gain LP. The target function names them (Duel.SetTargetPlayer), and those moves of the
 * operation act on the chain's target player, so an effect that changes it (Mystical Refpanel) changes who they act on.
 */
export function targetedPlayer(effect: EffectSchema): Side | undefined {
  if (!effect.flags?.includes("PLAYER_TARGET")) return undefined;
  const sides = playerMoveSides(effect.does);
  const [side] = sides;
  if (sides.size !== 1 || side === "BOTH") return unwritten("moves: PLAYER_TARGET without one player its resolution draws for, damages or gives LP");
  return side;
}

/** The players the first thing a resolution does (not after "then") makes draw, take damage or gain LP. */
export function playerMoveSides(does: Part[] | undefined): Set<Side> {
  return new Set(
    (does ?? [])
      .filter((part) => part.level === "EFFECT")
      .flatMap((part) => part.moves ?? [])
      .filter((move) => PLAYER_MOVES.has(move.move))
      .map((move) => move.player ?? "OWN"),
  );
}

/** A move's player as the operation names them: the chain's target player for a move on the player the effect targets. */
function movePlayer(move: Move, ctx: MoveContext): string {
  const side = move.player ?? "OWN";
  if (PLAYER_MOVES.has(move.move) && targetedPlayer(ctx.effect) === side) return "Duel.GetChainInfo(0,CHAININFO_TARGET_PLAYER)";
  return player(side, "tp");
}

/** What the target function tells the chain, `Duel.SetTargetPlayer` and every `Duel.SetOperationInfo`. */
export function writeOpInfo(ctx: MoveContext, targetVar?: string, targetMin?: string, targetSingle?: boolean): string[] {
  const side = targetedPlayer(ctx.effect);
  return [...(side ? [`Duel.SetTargetPlayer(${player(side, "tp")})`] : []), ...operationInfo(ctx, targetVar, targetMin, targetSingle)];
}

function operationInfo(ctx: MoveContext, targetVar?: string, targetMin?: string, targetSingle?: boolean): string[] {
  prepareSummonMoves(ctx);
  const infoBindings = ctx.bindings.clone();
  if (targetVar) {
    if (targetSingle) infoBindings.bindCard("TARGET", `${targetVar}:GetFirst()`, "target");
    else infoBindings.bindGroup("TARGET", targetVar, "target");
  }
  const condCtx: ConditionContext = makeCondCtx(ctx, "tp", infoBindings);
  const isDeferredOpError = (err: unknown): boolean => {
    if (!(err instanceof Unwritten)) return false;
    const msg = err.message;
    const m = /^conditions: unresolved card ref (\S+)$/.exec(msg);
    if (m && (ctx.bindings.isPlanned(m[1]) || /^TARGET\d*$/.test(m[1]))) return true;
    const sc = /^conditions: single card expected for \{"ref":"([^"]+)"\}$/.exec(msg);
    if (sc && (ctx.bindings.isPlanned(sc[1]) || /^TARGET\d*$/.test(sc[1]))) return true;
    if (/^conditions: (moved count for|result of|the card \{"moved":) /.test(msg)) return true;
    if (/^conditions: the card \{"moved":"[A-Z_]+"\}$/.test(msg)) return true;
    if (msg === "conditions: value chosen") return true;
    return false;
  };

  if (ctx.effect.declares?.length) {
    const out: string[] = [];
    for (const d of ctx.effect.declares) {
      if (d.requires?.length) continue;
      const cat = constant("CATEGORY_", d.category);
      let cardsArg = "nil";
      let countArg = "0";
      if (d.cards) {
        if ("ref" in d.cards && targetVar && (d.cards.ref === "TARGET" || d.cards.ref === "ALL1")) cardsArg = targetVar;
        else if ("who" in d.cards && d.cards.who === "THIS_CARD") cardsArg = "e:GetHandler()";
        else if ("who" in d.cards && (d.cards.who === "CHAIN_LINK" || d.cards.who === "CHAIN_LINK_CARD")) cardsArg = "eg";
        else if ("who" in d.cards && d.cards.who === "EVENT_CARDS") cardsArg = "eg";
      }
      if (d.count && d.count !== "ALL") countArg = typeof d.count.min === "number" ? String(d.count.min) : valueExpr(d.count.min, condCtx);
      else if (d.count === "ALL" && cardsArg !== "nil") countArg = `#${cardsArg}`;
      const pArg = d.amount !== undefined ? "tp" : d.places?.length ? "tp" : "0";
      const valArg = d.amount !== undefined ? valueExpr(d.amount, condCtx) : d.places?.length ? locations(d.places) : "0";
      out.push(`Duel.SetOperationInfo(0,${cat},${cardsArg},${countArg},${pArg},${valArg})`);
    }
    if (out.length) return out;
  }

  const lines: string[] = [];
  const emittedCats = new Set<string>();
  const addLine = (cat: string, line: string) => {
    const key = `${cat}:${line}`;
    if (!emittedCats.has(key)) {
      emittedCats.add(key);
      lines.push(line);
    }
  };

  if (ctx.effect.onActivation?.some((m) => m.move === "DECLARE" && m.declare?.includes("CODE"))) {
    addLine("CATEGORY_ANNOUNCE", "Duel.SetOperationInfo(0,CATEGORY_ANNOUNCE,nil,0,tp,0)");
  }

  for (const part of ctx.effect.does ?? []) {
    for (const move of part.moves ?? []) {
      if (ctx.foldedMoves.has(move)) continue;
      const sumRes = getSummonMoveResult(move, ctx);
      if (sumRes) {
        for (const l of sumRes.opInfoLines) addLine("SUMMON", l);
        continue;
      }
      if (move.move === "PLACE" && move.pick === "TARGETED" && targetVar && usesGrave(move.from) && ctx.categories?.includes("LEAVE_GRAVE")) {
        addLine("CATEGORY_LEAVE_GRAVE", `Duel.SetOperationInfo(0,CATEGORY_LEAVE_GRAVE,${targetVar},${targetMin ?? `#${targetVar}`},0,0)`);
        continue;
      }
      const cat = CATEGORY_BY_MOVE[move.move];
      if (!cat) continue;
      if (move.pick === "TARGETED" && targetVar) {
        const ct = targetMin ?? `#${targetVar}`;
        addLine(cat, `Duel.SetOperationInfo(0,${cat},${targetVar},${ct},0,0)`);
        continue;
      }
      if (move.move === "TO_GRAVE" && ((move.cards && "deckTop" in move.cards) || move.pick === "DECK_TOP")) {
        const dt = move.cards && "deckTop" in move.cards ? move.cards.deckTop : undefined;
        const p = dt?.player ? player(dt.player, "tp") : move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        const amt = dt?.count !== undefined ? valueExpr(dt.count, condCtx) : move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        addLine("CATEGORY_DECKDES", `Duel.SetOperationInfo(0,CATEGORY_DECKDES,nil,0,${p},${amt})`);
        continue;
      }
      if (move.move === "DRAW" || move.move === "DAMAGE" || move.move === "GAIN_LP") {
        let p = move.player ? player(move.player, "tp") : "tp";
        if (move.move === "DAMAGE" && move.ofController) {
          try {
            p = ofControllerExpr(move.ofController, ctx, condCtx);
          } catch (err) {
            if (isDeferredOpError(err)) {
              p = "PLAYER_ALL";
            } else {
              throw err;
            }
          }
        }
        let amt = "1";
        if (move.amount !== undefined) {
          try {
            amt = valueExpr(move.amount, condCtx);
          } catch (err) {
            if (isDeferredOpError(err)) {
              amt = "0";
            } else {
              throw err;
            }
          }
        }
        addLine(cat, `Duel.SetOperationInfo(0,${cat},nil,0,${p},${amt})`);
        continue;
      }
      if (move.move === "NEGATE_SUMMON" || (move.pick === "EVENT_CARDS" && (move.move === "DESTROY" || move.move === "BANISH" || move.move === "TO_GRAVE"))) {
        addLine(cat, `Duel.SetOperationInfo(0,${cat},eg,#eg,0,0)`);
        continue;
      }
      if ((move.move === "NEGATE_EFFECT" || move.move === "NEGATE_ACTIVATION" || move.pick === "CHAIN_LINK") && move.cards && "who" in move.cards && move.cards.who.includes("CHAIN_LINK")) {
        addLine(cat, `Duel.SetOperationInfo(0,${cat},eg,1,0,0)`);
        continue;
      }
      if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
        addLine(cat, `Duel.SetOperationInfo(0,${cat},e:GetHandler(),1,0,0)`);
        continue;
      }
      if (move.move === "EQUIP") {
        addLine(cat, `Duel.SetOperationInfo(0,CATEGORY_EQUIP,e:GetHandler(),1,0,0)`);
        continue;
      }
      if (move.from) {
        const own = move.from.own ?? [];
        const oppo = move.from.opponent ?? [];
        const locs = locations([...own, ...oppo]);
        const ownP = move.ofOwner ? "e:GetHandler():GetOwner()" : "tp";
        const p = own.length && !oppo.length ? ownP : !own.length && oppo.length ? (move.ofOwner ? `1-${ownP}` : "1-tp") : "PLAYER_ALL";
        let min = "1";
        if (move.count && move.count !== "ALL") {
          try {
            min = boundsExpr(move.count, condCtx).min;
          } catch (err) {
            if (isDeferredOpError(err)) {
              min = "1";
            } else {
              throw err;
            }
          }
        }
        addLine(cat, `Duel.SetOperationInfo(0,${cat},nil,${min},${p},${locs})`);
      } else {
        addLine(cat, `Duel.SetOperationInfo(0,${cat},nil,1,0,0)`);
      }
    }
  }
  return lines;
}

/** A Summon's named materials (`to: { cards }`) as a group, with the effect's target as `target` (a card or a group). */
function namedMaterials(move: Move, ctx: MoveContext, target?: string, singleTarget?: boolean): string {
  const b = ctx.bindings.clone();
  if (target) {
    if (singleTarget) b.bindCard("TARGET", target, "target");
    else b.bindGroup("TARGET", target, "target");
  }
  return cardRefExpr(move.to!, makeCondCtx(ctx, "tp", b));
}

/**
 * What the target and the activation must also allow when a part that isn't optional Summons using the target
 * (Hop Ear Squadron's "Synchro Summon ... using only this card and that target"). Cheesestrat, 2026-12-08: the player
 * must be legally able to perform every part of an effect that isn't optional to activate it (a Synchro Monster the
 * materials can make, the Levels, being able to Summon). So the target must be one such a Summon can use
 * (`candidate`), and the activation checks the other moves of those parts and, for 2 or more Special Summons,
 * `Duel.IsPlayerCanSpecialSummonCount`, as MyCard's script does. Applying the rule to every other effect is task 034's.
 */
function targetMaterialChecks(ctx: MoveContext): { candidate: (card: string) => string[]; group: (gVar: string) => string[]; activation: string[] } | undefined {
  const parts = (ctx.effect.does ?? []).filter((p) => !p.optional && !p.requires?.length);
  const moves = parts.flatMap((p) => p.moves ?? []);
  const summons = moves.filter(
    (m) => getSummonMoveResult(m, ctx)?.materialsCheck && JSON.stringify(m.to).includes('"ref":"TARGET"'),
  );
  if (!summons.length) return undefined;
  const activation: string[] = [];
  for (const m of moves) {
    if (summons.includes(m) || m.pick === "TARGETED") continue;
    const syn = synthesizeMoveCheck(m, ctx);
    if (syn.preDecls?.length) unwritten("target: a Summon using the target, after a move checked with declarations");
    if (syn.check !== "true") activation.push(syn.check);
  }
  const specialSummons = moves.filter((m) => m.move === "SPECIAL_SUMMON" || /^(FUSION|SYNCHRO|XYZ|LINK|RITUAL)_SUMMON$/.test(m.move)).length;
  if (specialSummons >= 2) activation.unshift(`Duel.IsPlayerCanSpecialSummonCount(tp,${specialSummons})`);
  return {
    candidate: (card) => summons.map((m) => getSummonMoveResult(m, ctx)!.materialsCheck!(namedMaterials(m, ctx, card, true))),
    group: (gVar) => summons.map((m) => getSummonMoveResult(m, ctx)!.materialsCheck!(namedMaterials(m, ctx, gVar, false))),
    activation,
  };
}

/** Synthesizes the `chk==0` legality condition for a non-targeted move. */
/**
 * A move of a card with the name the activation declares, checked as the effect is activated, before anything is
 * declared: a card there whose name can be declared (MyCard's Artmage Academic Arcane Arts Acropolis' anfilter): the
 * DECLARE's card filter, not the name of a face-up monster its player controls, not a name declared this turn.
 */
function declaredCodeCheck(move: Move, ctx: MoveContext): string | undefined {
  const names = move.card?.names;
  if (!names?.some((n) => typeof n === "object" && n !== null && "declared" in n)) return undefined;
  const declare = ctx.effect.onActivation?.find((m) => m.move === "DECLARE" && JSON.stringify(m.declare) === '["CODE"]');
  if (!declare?.card) return undefined;
  if (names.length !== 1 || !move.from?.own?.length || move.from.opponent?.length || move.count === "ALL") {
    unwritten("moves: a move of the declared card name, checked as it is activated");
  }
  const { names: _, ...rest } = move.card!;
  const filter = effectiveMoveFilter({ ...move, card: { ...rest, ...declare.card } }, false);
  const f = compiledFilter(filter, ctx, "anfilter", false);
  const params = [...new Set(["tp", ...f.args])];
  const checks = [f.fn === "nil" ? "true" : `${f.fn}(c${f.args.length ? `,${f.args.join(",")}` : ""})`];
  if (declare.requires?.length) {
    const ex = ctx.script.fn("anexfilter", "c,code", ["return c:IsFaceup() and c:IsCode(code)"]);
    checks.push(`not Duel.IsExistingMatchingCard(${ex},tp,LOCATION_MZONE,0,1,nil,c:GetCode())`);
  }
  if (declare.uniqueThisTurn) {
    const declared = ctx.script.fn("declared", "tp,code", [
      "for _,te in ipairs({Duel.IsPlayerAffectedByEffect(tp,id)}) do",
      "\tif te:GetLabel()==code then return true end",
      "end",
      "return false",
    ]);
    checks.push(`not ${declared}(tp,c:GetCode())`);
  }
  const fn = ctx.script.fn("anfilter", `c,${params.join(",")}`, [`return ${and(checks)}`]);
  const { min } = boundsExpr(move.count, makeCondCtx(ctx));
  return `Duel.IsExistingMatchingCard(${fn},tp,${locations(move.from.own)},0,${min},nil,${params.join(",")})`;
}

/** Zone mask (and any prelude locals) for `TAKE_CONTROL` to particular zones. */
function takeControlZone(zones: string[], targetPlayer: string): { pre: string[]; mask: string } {
  if (zones.length !== 1) unwritten(`moves: TAKE_CONTROL to zones ${zones.join(",")}`);
  const z = zones[0];
  if (z === "LINKED_BY_THIS") return { pre: [], mask: `bit.band(e:GetHandler():GetLinkedZone(${targetPlayer}),0x1f)` };
  if (z === "LINKED") return { pre: [], mask: `bit.band(Duel.GetLinkedZone(${targetPlayer}),0x1f)` };
  if (z === "ADJACENT_COLUMNS") {
    const seqExpr =
      targetPlayer === "1-tp"
        ? "4-aux.MZoneSequence(e:GetHandler():GetSequence())"
        : "aux.MZoneSequence(e:GetHandler():GetSequence())";
    return {
      pre: [
        `local seq=${seqExpr}`,
        "local zone=0",
        "if seq>0 then zone=bit.bor(zone,1<<(seq-1)) end",
        "if seq<4 then zone=bit.bor(zone,1<<(seq+1)) end",
      ],
      mask: "zone",
    };
  }
  return unwritten(`moves: TAKE_CONTROL to zones ${zones.join(",")}`);
}

/** Resolves `move.ofController` to a Lua player expression. */
function ofControllerExpr(ref: CardRef, ctx: MoveContext, condCtx: ConditionContext): string {
  const cardExpr = isGroupRef(ref, condCtx) ? `${cardRefExpr(ref, condCtx, true)}:GetFirst()` : cardRefExpr(ref, condCtx);
  const isLeaveEvent =
    "who" in ref &&
    ref.who === "EVENT_CARDS" &&
    ["BATTLE_DESTROYED", "DESTROYED", "TO_GRAVE", "REMOVE", "LEAVE_FIELD"].includes(ctx.effect.event ?? "");
  return `${cardExpr}:${isLeaveEvent ? "GetPreviousControler" : "GetControler"}()`;
}

/**
 * Classifies a `DETACH` move into one of three YGOPro idioms:
 * 1. `field`: detach from any monster(s) on the field (`Duel.CheckRemoveOverlayCard` / `Duel.RemoveOverlayCard`).
 * 2. `filtered`: detach materials matching a filter from a named Xyz Monster (`GetOverlayGroup():Filter` + `SendtoGrave` + `RaiseSingleEvent`).
 * 3. `card`: detach any materials from a named Xyz Monster (`owner:CheckRemoveOverlayCard` / `owner:RemoveOverlayCard`).
 */
function detachSpec(
  move: Move,
  ctx: MoveContext,
  condCtx: ConditionContext,
):
  | { kind: "field"; s: number; o: number }
  | { kind: "filtered"; owner: string; filter: CardFilter }
  | { kind: "card"; owner: string } {
  const among = move.card?.among;
  if (among) {
    const of = among.length === 1 && "who" in among[0] && among[0].who === "MATERIALS_OF" ? among[0] : undefined;
    if (of && Object.keys(move.card!).length > 1) {
      const { among: _, ...rest } = move.card!;
      const owner = of.of ? cardRefExpr(of.of, condCtx) : "e:GetHandler()";
      return { kind: "filtered", owner, filter: rest };
    }
  } else if (
    move.from &&
    (move.from.own?.includes("OVERLAY") || move.from.opponent?.includes("OVERLAY")) &&
    Object.keys(move.card ?? {}).length === 0
  ) {
    return {
      kind: "field",
      s: move.from.own?.includes("OVERLAY") ? 1 : 0,
      o: move.from.opponent?.includes("OVERLAY") ? 1 : 0,
    };
  }
  return { kind: "card", owner: detachedFrom(move, condCtx) };
}

/** Temporary banish returning during the opponent's next End Phase (Sky Striker Ace - Zeke). */
function writeOpponentNextEndPhaseTempBanish(
  script: Script,
  opts: { groupVar: string; tp: string; flagOffset: number; reasons: string; resultVar?: string },
): string[] {
  const flag = script.dialect.flagCode(opts.flagOffset);
  const retcon = script.fn("retcon", "e,tp,eg,ep,ev,re,r,rp", [
    "if Duel.GetTurnPlayer()~=1-tp or Duel.GetTurnCount()==e:GetLabel() then return false end",
    "local g=e:GetLabelObject()",
    `if not g or not g:IsExists(Card.GetFlagEffect,1,nil,${flag}) then`,
    "\tif g then g:DeleteGroup() end",
    "\te:Reset()",
    "\treturn false",
    "end",
    "return true",
  ]);
  const retop = script.fn("retop", "e,tp,eg,ep,ev,re,r,rp", [
    "local g=e:GetLabelObject()",
    `local sg=g:Filter(Card.GetFlagEffect,nil,${flag})`,
    "for p in aux.TurnPlayers() do",
    "\tlocal tg=sg:Filter(Card.IsPreviousControler,nil,p)",
    "\tfor tc in aux.Next(tg) do",
    "\t\tDuel.ReturnToField(tc)",
    "\tend",
    "end",
    "g:DeleteGroup()",
  ]);
  const remCall = `Duel.Remove(${opts.groupVar},0,${opts.reasons})`;
  const remLine = opts.resultVar ? `${opts.resultVar}=${remCall}` : `local rct=${remCall}`;
  const remVar = opts.resultVar ?? "rct";
  return [
    remLine,
    `if ${remVar}~=0 then`,
    "\tlocal og=Duel.GetOperatedGroup()",
    "\tlocal ct=(Duel.GetTurnPlayer()==1-tp and Duel.GetCurrentPhase()==PHASE_END) and 2 or 1",
    "\tfor tc in aux.Next(og) do",
    `\t\ttc:RegisterFlagEffect(${flag},RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END+RESET_OPPO_TURN,0,ct)`,
    "\tend",
    "\tog:KeepAlive()",
    "\tlocal e1=Effect.CreateEffect(e:GetHandler())",
    "\te1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
    "\te1:SetCode(EVENT_PHASE+PHASE_END)",
    "\te1:SetCountLimit(1)",
    "\te1:SetLabel(ct==2 and Duel.GetTurnCount() or 0)",
    "\te1:SetLabelObject(og)",
    `\te1:SetCondition(${retcon})`,
    `\te1:SetOperation(${retop})`,
    "\te1:SetReset(RESET_PHASE+PHASE_END+RESET_OPPO_TURN,ct)",
    `\tDuel.RegisterEffect(e1,${opts.tp})`,
    "end",
  ];
}

function synthesizeMoveCheck(
  move: Move,
  ctx: MoveContext,
  freed: FreedMzone = earlierFreedMzone(ctx, 0),
): { check: string; preDecls?: string[]; chkLines?: string[] } {
  // MyCard's Angelechy Enlisted summons its owner's monster after "then", where nothing checks it
  if (move.ofOwner) unwritten("moves: ofOwner in a move its effect checks as it is activated");
  const declaredCode = declaredCodeCheck(move, ctx);
  if (declaredCode) return { check: declaredCode };
  const sumRes = getSummonMoveResult(move, ctx);
  if (sumRes) return { check: toCheckExpr(sumRes.chkLines, ctx.script), chkLines: sumRes.chkLines };

  const condCtx = makeCondCtx(ctx);

  if (move.move === "SWAP_ZONES") {
    if (!move.to || !("all" in move.to)) unwritten("moves: SWAP_ZONES without { to: { all } }");
    const seqChk = move.card
      ? expression(move.card, { card: "e:GetHandler()", self: "e:GetHandler()", tp: "tp", dialect: ctx.script.dialect, script: ctx.script, effect: "e" })
      : "e:GetHandler():GetSequence()<5";
    const { fn, args } = compiledFilter(move.to.all.card, ctx, "swfilter", true);
    const own = locations(move.to.all.from.own);
    const oppo = locations(move.to.all.from.opponent);
    const trail = args.length ? `,${args.join(",")}` : "";
    return { check: and([seqChk, `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},1,e:GetHandler()${trail})`]) };
  }

  if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
    const c = "e:GetHandler()";
    switch (move.move) {
      case "SPECIAL_SUMMON": {
        const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
        const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
        const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
        const sumtype = summonValue(move, ctx.script.dialect.engine);
        const p = move.player === "OPPONENT" ? "1-tp" : "tp";
        const mzoneChk =
          p !== "tp"
            ? [`Duel.GetLocationCount(${p},LOCATION_MZONE)>0`]
            : freed === "SELF"
              ? ["Duel.GetMZoneCount(tp,e:GetHandler())>0"]
              : freed === "OTHER"
                ? []
                : ["Duel.GetLocationCount(tp,LOCATION_MZONE)>0"];
        return {
          check: and([...mzoneChk, `${c}:IsCanBeSpecialSummoned(e,${sumtype},tp,${nocheck},${nolimit},${pos},${p})`]),
        };
      }
      case "PLACE": {
        const p = move.player ? player(move.player, "tp") : "tp";
        const z = placeZoneCheckExpr(ctx, move, p);
        return { check: and([`not ${c}:IsForbidden()`, z.check]), preDecls: z.preDecls };
      }
      case "TO_HAND":
        return { check: `${c}:IsAbleToHand()` };
      case "TO_GRAVE":
        return { check: `${c}:IsAbleToGrave()` };
      case "BANISH":
        return { check: `${c}:IsAbleToRemove()` };
      case "TO_DECK":
        return { check: `${c}:IsAbleToDeck()` };
      case "TO_EXTRA_FACEUP":
        return { check: `${c}:IsAbleToExtra()` };
      case "SET":
        return { check: `${c}:IsSSetable()` };
      case "REVEAL":
        return { check: `not ${c}:IsPublic()` };
      case "ATTACK_AGAIN":
        return { check: `${c}:IsChainAttackable()` };
      default:
        return { check: "true" };
    }
  }

  if (move.move === "TAKE_CONTROL" && move.zones?.length && move.cards && !move.pick) {
    const p = move.player ? player(move.player, "tp") : "tp";
    const tz = takeControlZone(move.zones, p);
    const subj = cardRefExpr(move.cards, condCtx);
    return { check: `${subj}:IsControlerCanBeChanged(false,${tz.mask})`, preDecls: tz.pre };
  }

  if (move.move === "CHANGE_EFFECT" && move.parts?.length) {
    const childEff: EffectSchema = {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      targets: false,
      offered: { own: [], opponent: [] },
      does: move.parts,
    };
    const childCtx = createMoveContext(ctx.script, ctx.card, childEff, {
      tokenStats: ctx.tokenStats,
      globalCheck: ctx.globalCheck,
    });
    const part0 = move.parts[0];
    const chks: string[] = [];
    const preDecls: string[] = [];
    for (const m of part0.moves ?? []) {
      const syn = synthesizeMoveCheck(m, childCtx);
      const asRp = (s: string) => s.replace(/\btp\b/g, "rp");
      for (const d of syn.preDecls ?? []) preDecls.push(asRp(d));
      if (syn.check !== "true") chks.push(asRp(syn.check));
    }
    return { check: chks.length ? and(chks) : "true", preDecls: preDecls.length ? preDecls : undefined };
  }

  if (move.move === "REPEAT" && move.parts?.length) {
    const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
    const childEff: EffectSchema = {
      kind: ctx.effect.kind,
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      targets: false,
      offered: { own: [], opponent: [] },
      does: move.parts,
    };
    const childCtx = createMoveContext(ctx.script, ctx.card, childEff, {
      tokenStats: ctx.tokenStats,
      globalCheck: ctx.globalCheck,
    });
    const part0 = move.parts[0];
    const chks: string[] = [`(${amt})>0`];
    const preDecls: string[] = [];
    for (const m of part0.moves ?? []) {
      const syn = synthesizeMoveCheck(m, childCtx);
      for (const d of syn.preDecls ?? []) preDecls.push(d);
      if (syn.check !== "true") chks.push(syn.check);
    }
    return { check: and(chks), preDecls: preDecls.length ? preDecls : undefined };
  }

  if (move.move === "TO_GRAVE" && (move.pick === "DECK_TOP" || (move.cards && "deckTop" in move.cards))) {
    const dt = move.cards && "deckTop" in move.cards ? move.cards.deckTop : undefined;
    const p = dt?.player ? player(dt.player, "tp") : move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
    const amt = dt?.count !== undefined ? valueExpr(dt.count, condCtx) : move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
    return { check: `Duel.IsPlayerCanDiscardDeck(${p},${amt})` };
  }

  if (move.move === "REVEAL" && move.pick === "DECK_TOP") {
    const p = move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
    let ct = "1";
    if (move.count && move.count !== "ALL") {
      if (typeof move.count.min === "object" && "chosen" in move.count.min) {
        ct = valueExpr(move.count.min.chosen.min, condCtx);
      } else {
        ct = boundsExpr(move.count, condCtx).min;
      }
    }
    return { check: `Duel.GetFieldGroupCount(${p},LOCATION_DECK,0)>=${ct}` };
  }

  if (move.move === "BANISH" && move.pick === "DECK_TOP") {
    const p = move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
    const ct = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
    const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
    return { check: `Duel.GetDecktopGroup(${p},${ct}):FilterCount(Card.IsAbleToRemove,nil,${pos})>=${ct}` };
  }

  // Materials detached from an Xyz Monster, or from any monster(s) on the field, or matching a filter
  if (move.move === "DETACH") {
    const { min } = boundsExpr(move.count, condCtx);
    const spec = detachSpec(move, ctx, condCtx);
    if (spec.kind === "field") {
      return { check: `Duel.CheckRemoveOverlayCard(tp,${spec.s},${spec.o},${min},${reasonMask(move)})` };
    }
    if (spec.kind === "filtered") {
      const { fn, args } = compiledFilter(spec.filter, ctx, "ovfilter", false);
      const trail = args.length ? `,${args.join(",")}` : "";
      return {
        check: `${spec.owner}:CheckRemoveOverlayCard(tp,${min},${reasonMask(move)}) and ${spec.owner}:GetOverlayGroup():IsExists(${fn},${min},nil${trail})`,
      };
    }
    return { check: `${spec.owner}:CheckRemoveOverlayCard(tp,${min},${reasonMask(move)})` };
  }

  if (move.pick === "CHOSEN" || move.pick === "ALL") {
    if (!move.from) return { check: "true" };
    const own = locations(move.from.own);
    const oppo = locations(move.from.opponent);
    const hasCostCountRef = Boolean(findCostCountRef(ctx, move.count));
    const { min, max } =
      move.count === "ALL" || hasCostCountRef ? { min: "1", max: "1" } : boundsExpr(move.count, condCtx);
    const dynamicBoundsCheck =
      !hasCostCountRef && move.count && move.count !== "ALL" && typeof move.count.max !== "number"
        ? [`(${max})>=(${min})`]
        : [];

    if (move.pickRequires?.length) {
      if (ctx.script.dialect.engine === "edopro") unwritten("edopro: subgroup pickRequires");
      const refName = move.cards && "ref" in move.cards ? move.cards.ref : "CHOSEN1";
      const zones = summonZones(move, ctx);
      const targetP = move.player === "OPPONENT" ? "1-tp" : "tp";
      const fc = targetP === "tp" && freed === "SELF" ? "e:GetHandler()" : "nil";
      const exZone = extraDeckZoneExpr(move, targetP, fc);
      const filterInfo = compiledFilter(
        effectiveMoveFilter(move, false, false),
        ctx,
        move.move === "SPECIAL_SUMMON" ? "spfilter" : "filter",
        false,
        zones,
        exZone,
        undefined,
        cannotChooseGuard(ctx.script, ctx.card, move),
      );
      const trail = filterInfo.args.length ? `,${filterInfo.args.join(",")}` : "";
      const sg = compilePickRequires(
        ctx.script,
        move.pickRequires,
        refName,
        { min: Number.isNaN(Number(min)) ? undefined : Number(min), max: Number.isNaN(Number(max)) ? undefined : Number(max) },
        {
          self: "e:GetHandler()",
          tp: "tp",
          dialect: ctx.script.dialect,
          script: ctx.script,
          effect: "e",
          eg: "eg",
          ep: "ep",
          ev: "ev",
          re: "re",
          r: "r",
          rp: "rp",
          bindings: ctx.bindings,
          counted: ctx.counted,
          globalCheck: ctx.globalCheck,
        },
        condCtx,
      );
      const sgTrail = sg.args.length ? `,${sg.args.join(",")}` : "";
      const preDecls: string[] = [];
      const extraChks: string[] = [...dynamicBoundsCheck];
      if (move.move === "SPECIAL_SUMMON") {
        if (!zones && !exZone && move.player !== "BOTH") {
          if (targetP !== "tp") {
            extraChks.push(`Duel.GetLocationCount(${targetP},LOCATION_MZONE)>=${min}`);
          } else if (freed === "SELF") {
            extraChks.push(`Duel.GetMZoneCount(tp,e:GetHandler())>=${min}`);
          } else if (freed === "NONE") {
            extraChks.push(`Duel.GetLocationCount(tp,LOCATION_MZONE)>=${min}`);
          }
        }
      } else if (move.move === "PLACE") {
        const pz = placeZoneCheckExpr(ctx, move, move.player ? player(move.player, "tp") : "tp");
        if (pz.preDecls) preDecls.push(...pz.preDecls);
        extraChks.push(pz.check);
      }
      preDecls.push(`local g=Duel.GetMatchingGroup(${filterInfo.fn},tp,${own},${oppo},${filterInfo.exclude}${trail})`);
      return {
        preDecls,
        check: and([...extraChks, `g:CheckSubGroup(${sg.fn},${min},${max}${sgTrail})`]),
      };
    }

    if (move.move === "SPECIAL_SUMMON") {
      const zones = summonZones(move, ctx);
      const sumP = move.by ? player(move.by, "tp") : "tp";
      const targetP = move.player ? player(move.player, "tp") : sumP;
      const fc = targetP === "tp" && freed === "SELF" ? "e:GetHandler()" : "nil";
      const exZone = extraDeckZoneExpr(move, targetP, fc);
      const z = compileMoveFilter(
        move,
        false,
        false,
        false,
        ctx,
        "spfilter",
        false,
        zones,
        exZone,
        undefined,
        cannotChooseGuard(ctx.script, ctx.card, move),
      );
      const trail = z.args.length ? `,${z.args.join(",")}` : "";
      const freeMzone =
        zones || exZone || move.player === "BOTH"
          ? []
          : targetP !== "tp"
            ? [`Duel.GetLocationCount(${targetP},LOCATION_MZONE${sumP !== targetP ? `,${sumP}` : ""})>=${min}`]
            : freed === "SELF"
              ? [`Duel.GetMZoneCount(tp,e:GetHandler())>=${min}`]
              : freed === "OTHER"
                ? []
                : [`Duel.GetLocationCount(tp,LOCATION_MZONE)>=${min}`];
      return {
        check: and([...dynamicBoundsCheck, ...freeMzone, `Duel.IsExistingMatchingCard(${z.fn},tp,${own},${oppo},${min},${z.exclude}${trail})`]),
      };
    }

    const pool = emptyFromPoolGroup(move, condCtx);
    const { fn, exclude, args } = compiledFilter(
      effectiveMoveFilter(move, false, false),
      ctx,
      "filter",
      false,
      undefined,
      undefined,
      undefined,
      cannotChooseGuard(ctx.script, ctx.card, move),
    );
    const trail = args.length ? `,${args.join(",")}` : "";
    const extraChks: string[] = [...dynamicBoundsCheck];
    let preDecls: string[] | undefined;
    if (move.move === "PLACE") {
      const pz = placeZoneCheckExpr(ctx, move, move.player ? player(move.player, "tp") : "tp");
      preDecls = pz.preDecls;
      extraChks.push(pz.check);
    }
    if (pool) {
      const f = fn === "nil" ? "aux.TRUE" : fn;
      return { preDecls, check: and([...extraChks, `${pool}:IsExists(${f},${min},${exclude}${trail})`]) };
    }
    return {
      preDecls,
      check: and([...extraChks, `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},${min},${exclude}${trail})`]),
    };
  }

  if (move.move === "DRAW") {
    const p = move.player ? player(move.player, "tp") : "tp";
    const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
    return { check: `Duel.IsPlayerCanDraw(${p},${amt})` };
  }
  if (move.move === "TO_GRAVE" && move.cards && "deckTop" in move.cards) {
    const p = move.cards.deckTop.player ? player(move.cards.deckTop.player, "tp") : "tp";
    const amt = move.cards.deckTop.count !== undefined ? valueExpr(move.cards.deckTop.count, condCtx) : "1";
    return { check: `Duel.IsPlayerCanDiscardDeck(${p},${amt})` };
  }
  if (move.move === "DESTROY" && move.cards && "who" in move.cards && move.cards.who === "CHAIN_LINK_CARD") {
    return { check: "re:GetHandler():IsDestructable()" };
  }
  if (move.move === "NEGATE_EFFECT" && move.cards && "who" in move.cards && move.cards.who.includes("CHAIN_LINK")) {
    const linkEv = move.cards.who === "PREVIOUS_CHAIN_LINK" ? "ev-1" : "ev";
    return { check: `Duel.IsChainDisablable(${linkEv})` };
  }
  if (move.move === "NEGATE_ACTIVATION" && move.cards && "who" in move.cards && move.cards.who.includes("CHAIN_LINK")) {
    const linkEv = move.cards.who === "PREVIOUS_CHAIN_LINK" ? "ev-1" : "ev";
    return { check: `Duel.IsChainNegatable(${linkEv})` };
  }
  if (move.move === "NEGATE_SUMMON") {
    return { check: "Duel.GetReadyChain()==0" };
  }
  if (move.move === "TO_GRAVE" && move.pick === "RANDOM" && move.player === "OPPONENT") {
    const ct = move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
    return { check: `Duel.GetFieldGroupCount(1-tp,LOCATION_HAND,0)>=${ct}` };
  }
  return { check: "true" };
}

export interface TargetPlan {
  hasTargets: boolean;
  chkcExpr?: string;
  legalExpr: string;
  tgLines: string[];
  params: string;
  body: string[];
  isEmptyTarget: boolean;
}

/** Computes target legality, `chkc`, selection lines, and `SetOperationInfo` for both standard effects and `modes` branches. */
export function buildTargetPlan(ctx: MoveContext): TargetPlan {
  prepareSummonMoves(ctx);
  const targets = findTargets(ctx);
  if (ctx.effect.targets && !targets.length && !ctx.effect.legal?.length) {
    unwritten("target: effect marks targets=true without TARGETED move or legal condition");
  }

  const condCtx = makeCondCtx(ctx);
  const replacesNormalDraw = Boolean(
    ctx.effect.replaces && "normalDraw" in ctx.effect.replaces && ctx.effect.replaces.normalDraw,
  );
  const hasOnAct =
    Boolean(ctx.effect.onActivation?.length) &&
    (!(ctx.effect.cost?.length || ctx.effect.costChecks?.length) || onActivationAfterTarget(ctx.effect));
  const onActLines = hasOnAct ? writeOnActivationLines(ctx) : [];
  // A DECLARE that can't be what a monster is: the activation needs something left to declare for it
  const except = hasOnAct ? effectDeclaredExcept(ctx.effect) : undefined;

  if (targets.length === 1) {
    const spec = targets[0];
    const hasCostCountRef = Boolean(findCostCountRef(ctx, spec.move.count));
    const hasCostObjRef = referencesCostObject(spec.filter, ctx);
    const chkParts: string[] = replacesNormalDraw ? ["aux.IsPlayerCanNormalDraw(tp)"] : [];
    const preDecls: string[] = [];

    const extraLegal = spec.fromLegal
      ? (ctx.effect.legal ?? []).filter((c) => !("atLeast" in c && "matching" in c.of && c.of.matching.targetable))
      : (ctx.effect.legal ?? []);
    if (extraLegal.length) chkParts.push(conditions(extraLegal, condCtx));
    const materialChecks = targetMaterialChecks(ctx);
    const singleMaterialChecks = materialChecks && spec.single ? materialChecks : undefined;
    const multiMaterialChecks = materialChecks && !spec.single ? materialChecks : undefined;
    if (materialChecks) chkParts.push(...materialChecks.activation);

    // Non-optional Special Summons alongside a target (e.g. Aleister, Bystials, Crimson Dragon, K9-X Forced Release)
    const targetCandidateChecks: ((card: string) => string)[] = [];
    if (hasOnAct) chkParts.push(...declareChecks(ctx.effect));
    if (except?.subject === "TARGET") {
      // Only a monster something can be declared for is a target (MyCard's Theorealize and Mixousia target filters)
      if (materialChecks || !spec.single) unwritten("target: a DECLARE about the target, with a Summon or more than 1 target");
      targetCandidateChecks.push((card) => declarableCheck(except.kinds, card));
    }
    if (!materialChecks) {
      const does = ctx.effect.does ?? [];
      const hasNonOptSp = does.some(
        (p, idx) => !p.optional && !p.requires?.length && (idx === 0 || p.link === "AND_IF_YOU_DO" || p.link === "AND") && (p.moves ?? []).some((m) => m.move === "SPECIAL_SUMMON"),
      );
      for (let i = 0; i < does.length; i++) {
        const part = does[i];
        if (part.optional || part.requires?.length) continue;
        if (i > 0 && part.link !== "AND_IF_YOU_DO" && part.link !== "AND") continue;
        const freed = earlierFreedMzone(ctx, i);
        for (const m of part.moves ?? []) {
          if (m === spec.move || m.pick === "TARGETED") continue;
          const mJson = JSON.stringify(m.pick === "CHOSEN" || m.pick === "ALL" ? { ...m, cards: undefined } : m);
          if (!mJson.includes('"ref":')) {
            if (m.move === "SPECIAL_SUMMON" || (i === 0 && m.move === "DETACH") || (i === 0 && isThisCardMove(m) && hasNonOptSp)) {
              const syn = synthesizeMoveCheck(m, ctx, freed);
              if (syn.preDecls) preDecls.push(...syn.preDecls);
              if (syn.check !== "true") chkParts.push(syn.check);
            }
          } else if (
            spec.single &&
            (m.move === "SPECIAL_SUMMON" || Boolean(cannotChooseGuard(ctx.script, ctx.card, m))) &&
            m.pick === "CHOSEN" &&
            m.from &&
            mJson.includes('"ref":"TARGET"') &&
            !m.pickRequires?.length
          ) {
            const targetP = m.player === "OPPONENT" ? "1-tp" : "tp";
            const fc = targetP === "tp" && freed === "SELF" ? "e:GetHandler()" : m.to && "ref" in m.to && m.to.ref === "TARGET" ? "tc" : "nil";
            const zones = m.move === "SPECIAL_SUMMON" ? summonZones(m, ctx) : undefined;
            const exZone = m.move === "SPECIAL_SUMMON" ? extraDeckZoneExpr(m, targetP, fc) : undefined;
            const spCtx: MoveContext = {
              ...ctx,
              bindings: ctx.bindings.clone({ [spec.refName]: { expr: "tc", kind: "card", origin: "target" } }),
            };
            const spInfo = compiledFilter(
              effectiveMoveFilter(m, false, false),
              spCtx,
              m.move === "SPECIAL_SUMMON" ? "spfilter" : "filter",
              false,
              zones,
              exZone,
              undefined,
              cannotChooseGuard(ctx.script, ctx.card, m),
            );
            const own = locations(m.from.own);
            const oppo = locations(m.from.opponent);
            const { min } = m.count === "ALL" ? { min: "1" } : boundsExpr(m.count, makeCondCtx(spCtx));
            if (m.move === "SPECIAL_SUMMON" && !zones && !exZone && m.player !== "BOTH") {
              if (targetP !== "tp") chkParts.push(`Duel.GetLocationCount(${targetP},LOCATION_MZONE)>=${min}`);
              else if (freed === "SELF") chkParts.push(`Duel.GetMZoneCount(tp,e:GetHandler())>=${min}`);
              else if (freed === "NONE") chkParts.push(`Duel.GetLocationCount(tp,LOCATION_MZONE)>=${min}`);
            }
            targetCandidateChecks.push((cand) => {
              const args = spInfo.args.map((a) => (a === "tc" ? cand : a));
              const tr = args.length ? `,${args.join(",")}` : "";
              return `Duel.IsExistingMatchingCard(${spInfo.fn},tp,${own},${oppo},${min},${spInfo.exclude}${tr})`;
            });
          }
        }
      }
    }

    const specTargetP = spec.move.player === "OPPONENT" ? "1-tp" : "tp";
    const costFreed = earlierFreedMzone(ctx, 0);
    const specFc = specTargetP === "tp" && costFreed === "SELF" ? "e:GetHandler()" : "nil";
    const specExZone = extraDeckZoneExpr(spec.move, specTargetP, specFc);
    let ssInfo = compiledFilter(spec.filter, ctx, "tgfilter", false, spec.zones, specExZone);
    const allCandidateChecks = (cand: string) => [
      ...(singleMaterialChecks ? singleMaterialChecks.candidate(cand) : []),
      ...targetCandidateChecks.map((fn) => fn(cand)),
    ];
    if (singleMaterialChecks || targetCandidateChecks.length) {
      // The target filter also checks the Summon the target must be able to make, as a filter of (c,e,tp,...)
      const extra = [...new Set(["e", "tp", ...ssInfo.args])];
      const inner = `${ssInfo.fn}(c${ssInfo.args.length ? `,${ssInfo.args.join(",")}` : ""})`;
      const fn = ctx.script.fn("tgfilter", `c,${extra.join(",")}`, [`return ${and([inner, ...allCandidateChecks("c")])}`]);
      ssInfo = { ...ssInfo, fn, args: extra };
    }
    if (spec.needsMzoneCheck && !specExZone) {
      const mMin = hasCostCountRef ? "1" : spec.min;
      chkParts.push(
        costFreed === "SELF"
          ? `Duel.GetMZoneCount(tp,e:GetHandler())>=${mMin}`
          : `Duel.GetLocationCount(tp,LOCATION_MZONE)>=${mMin}`,
      );
    }
    if (spec.move.move === "PLACE") {
      const pz = placeZoneCheckExpr(ctx, spec.move, spec.move.player ? player(spec.move.player, "tp") : "tp");
      if (pz.preDecls) preDecls.push(...pz.preDecls);
      chkParts.push(pz.check);
    }
    const trail = ssInfo.args.length ? `,${ssInfo.args.join(",")}` : "";
    const chkcBase = !spec.single && (spec.pickRequires?.length || multiMaterialChecks) ? undefined : chkcCondition(spec, ctx, specExZone);
    const chkcExtra = allCandidateChecks("chkc");
    const chkc = chkcBase && chkcExtra.length ? and([chkcBase, ...chkcExtra]) : chkcBase;
    const chkcLine = chkc ? `if chkc then return ${chkc} end` : "if chkc then return false end";
    const hint = HINTMSG_BY_MOVE[spec.move.move] ?? "HINTMSG_TARGET";

    let selectLines: string[];
    if (spec.pickRequires?.length || multiMaterialChecks) {
      if (ctx.script.dialect.engine === "edopro") unwritten("edopro: targeted pickRequires");
      const numMin = Number(spec.min);
      const numMax = Number(spec.max);
      let sgFn: string;
      let sgArgs: string[];
      if (spec.pickRequires?.length) {
        const sg = compilePickRequires(
          ctx.script,
          spec.pickRequires,
          spec.refName,
          { min: Number.isNaN(numMin) ? undefined : numMin, max: Number.isNaN(numMax) ? undefined : numMax },
          {
            self: "e:GetHandler()",
            tp: "tp",
            dialect: ctx.script.dialect,
            script: ctx.script,
            effect: "e",
            eg: "eg",
            ep: "ep",
            ev: "ev",
            re: "re",
            r: "r",
            rp: "rp",
            bindings: ctx.bindings,
            counted: ctx.counted,
            globalCheck: ctx.globalCheck,
          },
          condCtx,
        );
        if (multiMaterialChecks) {
          const matChks = multiMaterialChecks.group("g");
          const combinedArgs = [...new Set([...sg.args, "tp", ...(/\be\b/.test(matChks.join(" ")) ? ["e"] : [])])];
          const sgCall = `${sg.fn}(g${sg.args.length ? `,${sg.args.join(",")}` : ""})`;
          sgFn = ctx.script.fn("sgselect", `g,${combinedArgs.join(",")}`, [`return ${and([sgCall, ...matChks])}`]);
          sgArgs = combinedArgs;
        } else {
          sgFn = sg.fn;
          sgArgs = sg.args;
        }
      } else {
        const matChks = multiMaterialChecks!.group("g");
        const combinedArgs = ["tp", ...(/\be\b/.test(matChks.join(" ")) ? ["e"] : [])];
        sgFn = ctx.script.fn("sgselect", `g,${combinedArgs.join(",")}`, [`return ${and(matChks)}`]);
        sgArgs = combinedArgs;
      }
      const sgTrail = sgArgs.length ? `,${sgArgs.join(",")}` : "";
      preDecls.push(`local g=Duel.GetMatchingGroup(${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${ssInfo.exclude}${trail})`);
      chkParts.push(`g:CheckSubGroup(${sgFn},${spec.min},${spec.max}${sgTrail})`);
      selectLines = [
        `local g=Duel.GetMatchingGroup(${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${ssInfo.exclude}${trail})`,
        `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
        `local tg=g:SelectSubGroup(tp,${sgFn},false,${spec.min},${spec.max}${sgTrail})`,
        "Duel.SetTargetCard(tg)",
        ...writeOpInfo(ctx, "tg", spec.min, spec.single),
      ];
    } else {
      const checkMin = hasCostCountRef ? "1" : spec.min;
      const pool = emptyFromPoolGroup(spec.move, condCtx);
      if (hasCostObjRef) {
        chkParts.push("e:IsCostChecked()");
      } else {
        if (hasCostCountRef) chkParts.push("e:IsCostChecked()");
        if (pool) {
          const f = ssInfo.fn === "nil" ? "aux.TRUE" : ssInfo.fn;
          chkParts.push(`${pool}:IsExists(${f},${checkMin},${ssInfo.exclude}${trail})`);
        } else {
          chkParts.push(`Duel.IsExistingTarget(${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${checkMin},${ssInfo.exclude}${trail})`);
        }
      }
      if (pool) {
        const f = ssInfo.fn === "nil" ? "aux.TRUE" : ssInfo.fn;
        selectLines = [
          ...(hasCostCountRef ? ["local ct=e:GetLabel()"] : []),
          `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
          `local g=${pool}:FilterSelect(tp,${f},${hasCostCountRef ? "ct,ct" : `${spec.min},${spec.max}`},${ssInfo.exclude}${trail})`,
          "Duel.SetTargetCard(g)",
          ...writeOpInfo(ctx, "g", spec.min, spec.single),
        ];
      } else {
        selectLines = [
          ...(hasCostCountRef ? ["local ct=e:GetLabel()"] : []),
          `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
          `local g=Duel.SelectTarget(tp,${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${hasCostCountRef ? "ct,ct" : `${spec.min},${spec.max}`},${ssInfo.exclude}${trail})`,
          ...writeOpInfo(ctx, "g", spec.min, spec.single),
        ];
      }
    }

    const chkLines = [...preDecls, `return ${and(chkParts)}`];
    const legalExpr = toCheckExpr(chkLines, ctx.script);
    const body: string[] = [chkcLine];

    // A mandatory effect that targets is activated even with nothing to target, and then does nothing (Konami's FAQ:
    // Traptrix Myrmeleo, cid 10636, effect 2; Old Vindictive Magician's Flip Effect, cid 5651; Cheesestrat, 2026-12-10)
    if (ctx.effect.mandatory && (ctx.effect.kind === "FLIP" || ctx.effect.kind === "TRIGGER" || ctx.effect.kind === "QUICK")) {
      body.push("if chk==0 then return true end");
      if (preDecls.length) body.push(...preDecls);
      body.push(`if ${and(chkParts)} then`, ...indent(selectLines), "end");
      if (onActLines.length) body.push(...onActLines);
      return { hasTargets: true, chkcExpr: chkc, legalExpr: "true", tgLines: [...selectLines, ...onActLines], params: "e,tp,eg,ep,ev,re,r,rp,chk,chkc", body, isEmptyTarget: false };
    }

    if (preDecls.length) body.push(...preDecls);
    body.push(`if chk==0 then return ${and(chkParts)} end`);
    const drawLines = replacesNormalDraw ? ["aux.GiveUpNormalDraw(e,tp)"] : [];
    body.push(...drawLines, ...selectLines, ...onActLines);
    return {
      hasTargets: true,
      chkcExpr: chkc,
      legalExpr,
      tgLines: [...drawLines, ...selectLines, ...onActLines],
      params: "e,tp,eg,ep,ev,re,r,rp,chk,chkc",
      body,
      isEmptyTarget: false,
    };
  }

  if (targets.length === 2) {
    const [spec1, spec2] = targets;
    if (!spec1.single || !spec2.single) unwritten("target: two distinct targets where one selects multiple cards");
    if (ctx.bindings.hasLabelObject()) unwritten("target: two distinct targets with a cost LabelObject");
    const chkParts: string[] = replacesNormalDraw ? ["aux.IsPlayerCanNormalDraw(tp)"] : [];
    const extraLegal = (ctx.effect.legal ?? []).filter((c) => !("atLeast" in c && "matching" in c.of && c.of.matching.targetable));
    if (extraLegal.length) chkParts.push(conditions(extraLegal, condCtx));
    const costFreed = earlierFreedMzone(ctx, 0);
    const selectLines: string[] = [];
    for (let idx = 0; idx < 2; idx++) {
      const sp = targets[idx];
      const info = compiledFilter(sp.filter, ctx, `tgfilter${idx + 1}`, false, sp.zones);
      const tr = info.args.length ? `,${info.args.join(",")}` : "";
      const pool = emptyFromPoolGroup(sp.move, condCtx);
      if (sp.needsMzoneCheck) {
        chkParts.push(
          costFreed === "SELF"
            ? `Duel.GetMZoneCount(tp,e:GetHandler())>=${sp.min}`
            : `Duel.GetLocationCount(tp,LOCATION_MZONE)>=${sp.min}`,
        );
      }
      if (pool) {
        const f = info.fn === "nil" ? "aux.TRUE" : info.fn;
        chkParts.push(`${pool}:IsExists(${f},${sp.min},${info.exclude}${tr})`);
      } else {
        chkParts.push(`Duel.IsExistingTarget(${info.fn},tp,${sp.fromOwn},${sp.fromOppo},${sp.min},${info.exclude}${tr})`);
      }
      const hint = HINTMSG_BY_MOVE[sp.move.move] ?? "HINTMSG_TARGET";
      const gVar = `g${idx + 1}`;
      selectLines.push(`Duel.Hint(HINT_SELECTMSG,tp,${hint})`);
      if (pool) {
        const f = info.fn === "nil" ? "aux.TRUE" : info.fn;
        selectLines.push(`local ${gVar}=${pool}:FilterSelect(tp,${f},${sp.min},${sp.max},${info.exclude}${tr})`, `Duel.SetTargetCard(${gVar})`);
      } else {
        selectLines.push(`local ${gVar}=Duel.SelectTarget(tp,${info.fn},tp,${sp.fromOwn},${sp.fromOppo},${sp.min},${sp.max},${info.exclude}${tr})`);
      }
      if (idx === 0) selectLines.push(`e:SetLabelObject(${gVar}:GetFirst())`);
    }
    const opInfoBindings = ctx.bindings.clone();
    opInfoBindings.bindCard(spec1.refName, "g1:GetFirst()", "target");
    opInfoBindings.bindCard(spec2.refName, "g2:GetFirst()", "target");
    selectLines.push(...writeOpInfo({ ...ctx, bindings: opInfoBindings }));
    const chkLines = [`return ${and(chkParts)}`];
    const legalExpr = toCheckExpr(chkLines, ctx.script);
    const drawLines = replacesNormalDraw ? ["aux.GiveUpNormalDraw(e,tp)"] : [];
    const body = ["if chkc then return false end", `if chk==0 then return ${and(chkParts)} end`, ...drawLines, ...selectLines, ...onActLines];
    return {
      hasTargets: true,
      legalExpr,
      tgLines: [...drawLines, ...selectLines, ...onActLines],
      params: "e,tp,eg,ep,ev,re,r,rp,chk,chkc",
      body,
      isEmptyTarget: false,
    };
  }

  const chkParts: string[] = replacesNormalDraw ? ["aux.IsPlayerCanNormalDraw(tp)"] : [];
  const preDecls: string[] = [];
  let singleSummonChkLines: string[] | undefined;

  if (ctx.effect.legal?.length) {
    chkParts.push(conditions(ctx.effect.legal, condCtx));
  } else {
    const does = ctx.effect.does ?? [];
    for (let i = 0; i < does.length; i++) {
      const part = does[i];
      if (part.optional) continue;
      if (part.requires?.length && !(i === 0 && referencesCostObject(part.requires, ctx))) continue;
      if (i > 0 && part.link !== "AND_IF_YOU_DO" && part.link !== "AND") continue;
      const freed = earlierFreedMzone(ctx, i);
      const moves = part.moves ?? [];
      for (let mIdx = 0; mIdx < moves.length; mIdx++) {
        const m = moves[mIdx];
        const mForRefs = m.pick === "CHOSEN" || m.pick === "ALL" ? { ...m, cards: undefined } : m;
        const mJson = JSON.stringify(mForRefs);
        if ((i > 0 || mIdx > 0) && (mJson.includes('"ref":') || mJson.includes('"moved":'))) continue;
        if (i > 0 && m.move !== "SPECIAL_SUMMON" && (chkParts.length > 0 || singleSummonChkLines || freed !== "NONE")) continue;
        if (referencesCostObject(mForRefs, ctx)) {
          chkParts.push("e:IsCostChecked()");
          if (m.move === "SPECIAL_SUMMON" && !summonZones(m, ctx) && !extraDeckZoneExpr(m, m.player === "OPPONENT" ? "1-tp" : "tp", freed === "SELF" ? "e:GetHandler()" : "nil") && m.player !== "BOTH") {
            const targetP = m.player === "OPPONENT" ? "1-tp" : "tp";
            chkParts.push(
              targetP !== "tp"
                ? `Duel.GetLocationCount(${targetP},LOCATION_MZONE)>0`
                : freed === "SELF"
                  ? "Duel.GetMZoneCount(tp,e:GetHandler())>0"
                  : freed === "NONE"
                    ? "Duel.GetLocationCount(tp,LOCATION_MZONE)>0"
                    : "true",
            );
          }
          continue;
        }
        const syn = synthesizeMoveCheck(m, ctx, freed);
        if (syn.chkLines && moves.length === 1 && !chkParts.length && !preDecls.length && !singleSummonChkLines) {
          singleSummonChkLines = syn.chkLines;
        } else {
          if (singleSummonChkLines) {
            chkParts.push(toCheckExpr(singleSummonChkLines, ctx.script));
            singleSummonChkLines = undefined;
          }
          if (syn.preDecls) preDecls.push(...syn.preDecls);
          if (syn.check !== "true") chkParts.push(syn.check);
        }
      }
    }
  }

  if (except?.subject === "TARGET") unwritten("target: a DECLARE about the target of an effect that doesn't target");
  const activationChecks = hasOnAct ? declareChecks(ctx.effect) : [];
  if (activationChecks.length) {
    if (singleSummonChkLines) {
      chkParts.push(toCheckExpr(singleSummonChkLines, ctx.script));
      singleSummonChkLines = undefined;
    }
    chkParts.push(...activationChecks);
  }
  const infoLines = writeOpInfo(ctx);
  const drawLines = replacesNormalDraw ? ["aux.GiveUpNormalDraw(e,tp)"] : [];
  const tgLines = [...drawLines, ...infoLines, ...onActLines];
  const chkLines = singleSummonChkLines ?? [...preDecls, `return ${and(chkParts)}`];
  const legalExpr = toCheckExpr(chkLines, ctx.script);
  const body = [...(singleSummonChkLines ? ["if chk==0 then", ...indent(singleSummonChkLines), "end"] : [...preDecls, `if chk==0 then return ${and(chkParts)} end`]), ...tgLines];
  const isEmptyTarget =
    !ctx.effect.legal?.length &&
    tgLines.length === 0 &&
    !singleSummonChkLines &&
    body.length === 1 &&
    body[0] === "if chk==0 then return true end";

  return {
    hasTargets: Boolean(ctx.effect.targets),
    legalExpr,
    tgLines,
    params: ctx.effect.targets ? "e,tp,eg,ep,ev,re,r,rp,chk,chkc" : "e,tp,eg,ep,ev,re,r,rp,chk",
    body,
    isEmptyTarget,
  };
}

/**
 * Generates `s.target(e,tp,eg,ep,ev,re,r,rp,chk[,chkc])` (including `SetOperationInfo`). Returns `undefined` only
 * when no `targets`, no `legal`, no checks, and no `SetOperationInfo` are needed.
 */
/**
 * Whether an activated `EVENT_CHAINING` effect's resolution is strictly "negate the activation, and if you do, banish
 * that card" (`aux.nbtg`), which checks `Duel.IsPlayerCanRemove(tp)` + `IsAbleToRemove()` and dynamically toggles
 * `CATEGORY_GRAVE_ACTION`. The caller moves `Duel.IsChainNegatable(ev)` into `SetCondition`.
 */
export function isAuxNbtgEffect(effect: EffectSchema): boolean {
  if (
    effect.event !== "CHAINING" ||
    effect.targets ||
    effect.modes?.length ||
    effect.onActivation?.length ||
    effect.legal?.length ||
    effect.declares?.length ||
    effect.replaces ||
    effect.flags?.includes("PLAYER_TARGET")
  ) {
    return false;
  }
  const does = effect.does ?? [];
  if (does.length !== 2) return false;
  const [p1, p2] = does;
  if (p1.optional || p1.requires?.length || p1.moves?.length !== 1) return false;
  if (p2.optional || p2.requires?.length || p2.link !== "AND_IF_YOU_DO" || p2.moves?.length !== 1) return false;
  const m1 = p1.moves[0];
  const m2 = p2.moves[0];
  return (
    m1.move === "NEGATE_ACTIVATION" &&
    Boolean(m1.cards && "who" in m1.cards && m1.cards.who === "CHAIN_LINK") &&
    m2.move === "BANISH" &&
    Boolean(m2.cards && "who" in m2.cards && m2.cards.who === "CHAIN_LINK_CARD") &&
    (!m2.position?.length || m2.position[0] === "FACEUP")
  );
}

export function writeTarget(ctx: MoveContext): string | undefined {
  if (isAuxNbtgEffect(ctx.effect)) {
    const helper = ctx.script.dialect.auxHelper("aux.nbtg");
    if (helper) return helper;
  }
  const plan = buildTargetPlan(ctx);
  if (plan.isEmptyTarget) return undefined;
  return ctx.script.fn("target", plan.params, plan.body);
}

/** Compiles a single non-cost Move into Lua statements and returns emitted count variable expression if needed by THEN/AND_IF_YOU_DO. */
export function writeCoreMove(
  move: Move,
  ctx: MoveContext,
  options: {
    targetVar?: string;
    singleTarget?: boolean;
    selfMovedInPart?: boolean;
    captureResult?: string;
    lastPlaced?: { ref?: string; locConst: string };
  } = {},
): { lines: string[]; resultExpr?: string } {
  // No YGOPro idiom for these: MyCard writes each card its own way
  if (move.move === "ACTIVATE_CARD") {
    // Its scripts move the card to the field, pay its cost and raise a custom event (4179255, for Ancient Fairy Dragon):
    // no activation, so its legality, target and "when a card is activated" events don't happen (Generaider Boss Fight)
    unwritten("moves: ACTIVATE_CARD (YGOPro can't activate a card as an effect resolves)");
  }
  if (move.move === "APPLY_EFFECT") {
    // Its scripts reach the effect applied through a field the archetype's scripts set (Shaddoll's shadoll_flip_effect,
    // Kewl Tune's killer_tune_be_material_effect), which a written script doesn't
    unwritten("moves: APPLY_EFFECT (MyCard finds the applied effect through its archetype's own metatable field)");
  }
  if (move.ofOwner) {
    // The card's owner makes the whole Special Summon from their own places, or shifts control of this card back to
    // its owner (Camellia), or adds a card to its owner's hand (Subspace Battle).
    if (move.move === "TO_HAND" && !move.pick) {
      return writeCoreMove({ ...move, ofOwner: undefined }, ctx, options);
    }
    if (move.move === "SPECIAL_SUMMON" && move.pick === "ALL") {
      // Special Summon as many as possible from a group (e.g. Zealantis's banished monsters) to their owners' fields
      const condCtx = makeCondCtx(ctx);
      const posList = move.position?.length ? move.position : ["FACEUP"];
      const posMask = mask(posList.map((p) => constant("POS_", p)));
      const hasFacedown = posList.some((p) => p.startsWith("FACEDOWN"));
      const sumtype = summonValue(move, ctx.script.dialect.engine);
      const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
      const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
      const isMovedBanish = Boolean(move.cards && "moved" in move.cards && move.cards.moved === "BANISH");
      const filterChecks = [
        ...(isMovedBanish ? ["not c:IsType(TYPE_TOKEN)", "c:IsFaceup()", "c:IsLocation(LOCATION_REMOVED)", "not c:IsReason(REASON_REDIRECT)"] : []),
        ...(move.card ? [expression(move.card, { card: "c", self: "e:GetHandler()", tp: "tp", effect: "e", dialect: ctx.script.dialect, script: ctx.script })] : []),
        `c:IsCanBeSpecialSummoned(e,${sumtype},tp,${nocheck},${nolimit},${posMask},c:GetOwner())`,
      ].filter((c) => c !== "true");
      const spf = ctx.script.fn("spofowner", "c,e,tp", [`return ${and(filterChecks)}`]);
      const sourceExpr = move.cards
        ? "moved" in move.cards
          ? "Duel.GetOperatedGroup()"
          : cardRefExpr(move.cards, condCtx)
        : move.from
          ? `Duel.GetMatchingGroup(aux.TRUE,tp,${locations(move.from.own)},${locations(move.from.opponent)},nil)`
          : unwritten("moves: SPECIAL_SUMMON ALL with ofOwner without cards or from");
      const outLines = [
        "Duel.AdjustAll()",
        `local og=${sourceExpr}:Filter(${spf},nil,e,tp)`,
        "if #og>0 then",
        "\tlocal ft1=Duel.GetLocationCount(tp,LOCATION_MZONE)",
        "\tlocal ft2=Duel.GetLocationCount(1-tp,LOCATION_MZONE,tp)",
        "\tif ft1>0 or ft2>0 then",
        "\t\tlocal spg=Group.CreateGroup()",
        "\t\tif Duel.IsPlayerAffectedByEffect(tp,59822133) then",
        "\t\t\tDuel.Hint(HINT_SELECTMSG,tp,HINTMSG_SPSUMMON)",
        "\t\t\tif ft1>0 and ft2>0 then",
        "\t\t\t\tspg=og:Select(tp,1,1,nil)",
        "\t\t\telse",
        "\t\t\t\tlocal p=ft1>0 and tp or 1-tp",
        "\t\t\t\tspg=og:FilterSelect(tp,Card.IsOwner,1,1,nil,p)",
        "\t\t\tend",
        "\t\telse",
        "\t\t\tfor _,p in ipairs({tp,1-tp}) do",
        "\t\t\t\tlocal sg=og:Filter(Card.IsOwner,nil,p)",
        "\t\t\t\tlocal ft=Duel.GetLocationCount(p,LOCATION_MZONE,tp)",
        "\t\t\t\tif #sg>ft then",
        "\t\t\t\t\tDuel.Hint(HINT_SELECTMSG,tp,HINTMSG_SPSUMMON)",
        "\t\t\t\t\tsg=sg:Select(tp,ft,ft,nil)",
        "\t\t\t\tend",
        "\t\t\t\tspg:Merge(sg)",
        "\t\t\tend",
        "\t\tend",
        "\t\tif #spg>0 then",
        "\t\t\tfor tc in aux.Next(spg) do",
        `\t\t\t\tDuel.SpecialSummonStep(tc,${sumtype},tp,tc:GetOwner(),${nocheck},${nolimit},${posMask})`,
        "\t\t\tend",
        "\t\t\tDuel.SpecialSummonComplete()",
        ...(hasFacedown
          ? [
              "\t\t\tlocal cg=spg:Filter(Card.IsFacedown,nil)",
              "\t\t\tif #cg>0 then Duel.ConfirmCards(1-tp,cg) end",
            ]
          : []),
        "\t\tend",
        "\tend",
        "end",
      ];
      return { lines: outLines };
    }
    if (
      !(move.move === "SPECIAL_SUMMON" && move.pick === "CHOSEN") &&
      move.move !== "TAKE_CONTROL"
    ) {
      unwritten(`moves: ${move.move} ${move.pick} with ofOwner`);
    }
    const inner = writeCoreMove({ ...move, ofOwner: undefined }, ctx, options);
    if (inner.lines.some((l) => /\bp\b/.test(l))) unwritten("moves: ofOwner in a move that names its own p");
    const asOwner = (l: string) => l.replace(/\btp\b/g, "p");
    return { lines: ["local p=e:GetHandler():GetOwner()", ...inner.lines.map(asOwner)], resultExpr: inner.resultExpr && asOwner(inner.resultExpr) };
  }
  validateUnsupportedMoveFields(move, false);
  if (ctx.foldedMoves.has(move)) return { lines: [] };
  const condCtx = makeCondCtx(ctx);
  const lines: string[] = [];
  // An Extra Deck Summon's requires (materials including this card or FCheckAdditional) are its own
  const ownRequires =
    move.move === "SYNCHRO_SUMMON" ||
    move.move === "XYZ_SUMMON" ||
    move.move === "LINK_SUMMON" ||
    (move.move === "FUSION_SUMMON" &&
      (materialsIncludeThisCard(move) || Boolean(move.requires?.length && JSON.stringify(move.requires).includes('"SUMMON_MATERIALS"'))));
  if (move.requires?.length && !ownRequires) {
    const inner = writeCoreMove({ ...move, requires: undefined }, ctx, options);
    lines.push(`if ${conditions(move.requires, condCtx)} then`, ...inner.lines.map((l) => `\t${l}`), "end");
    return { lines };
  }

  const sumRes = getSummonMoveResult(move, ctx);
  if (sumRes?.materialsCheck) {
    if (move.move === "LINK_SUMMON") {
      if (options.singleTarget && options.targetVar) {
        const usesSelf = JSON.stringify(move.to).includes('"who":"THIS_CARD"');
        const guards = [
          ...(usesSelf ? ["e:GetHandler():IsFaceup()", "e:GetHandler():IsRelateToEffect(e)", "e:GetHandler():IsControler(tp)"] : []),
          `${options.targetVar}`,
          `${options.targetVar}:IsFaceup()`,
          `${options.targetVar}:IsRelateToEffect(e)`,
          `not ${options.targetVar}:IsImmuneToEffect(e)`,
        ];
        return {
          lines: [
            `if ${and(guards)} then`,
            `\tlocal mg=${namedMaterials(move, ctx, options.targetVar, options.singleTarget)}`,
            ...indent(sumRes.opLines),
            "end",
          ],
        };
      }
      if (!options.singleTarget && options.targetVar) {
        const mtfilter = ctx.script.fn("lnkmtfilter", "c,e", [
          "return c:IsLocation(LOCATION_MZONE) and c:IsFaceup() and not c:IsImmuneToEffect(e)",
        ]);
        const targets = findTargets(ctx);
        const fixedCt = targets.length === 1 && targets[0].min === targets[0].max ? targets[0].min : undefined;
        return {
          lines: [
            `local mg=${namedMaterials(move, ctx, options.targetVar, false)}:Filter(${mtfilter},nil,e)`,
            `if ${fixedCt ? `#mg==${fixedCt}` : "#mg>0"} then`,
            ...indent(sumRes.opLines),
            "end",
          ],
        };
      }
    }
    return { lines: [`local mg=${namedMaterials(move, ctx, options.targetVar, options.singleTarget)}`, ...sumRes.opLines] };
  }
  if (sumRes) return { lines: sumRes.opLines };

  const resolveSubject = (): { expr: string; isGroup: boolean; guard?: string; preLines: string[] } => {
    const pre: string[] = [];
    if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
      // Outside a chain this card relates to no effect: an AUTO effect moves it as it is, as scripts do
      const guard =
        options.selfMovedInPart && move.move === "GIVE_EFFECT"
          ? "e:GetHandler():IsLocation(LOCATION_ONFIELD)"
          : ctx.inChain
            ? "e:GetHandler():IsRelateToEffect(e)"
            : undefined;
      return { expr: "e:GetHandler()", isGroup: false, guard, preLines: pre };
    }
    if (move.pick === "TARGETED") {
      if (move.cards && "ref" in move.cards) {
        const bound = ctx.bindings.get(move.cards.ref);
        if (bound && bound.origin === "target") {
          return { expr: bound.expr, isGroup: bound.kind === "group", preLines: pre };
        }
      }
      if (!options.targetVar) unwritten("moves: TARGETED move without resolved target variable");
      return { expr: options.targetVar, isGroup: !options.singleTarget, preLines: pre };
    }
    if (move.pick === "CHAIN_LINK") {
      if (move.cards && "who" in move.cards && move.cards.who === "PREVIOUS_CHAIN_LINK_CARD") {
        return {
          expr: "Duel.GetChainInfo(ev-1,CHAININFO_TRIGGERING_EFFECT):GetHandler()",
          isGroup: false,
          guard: "ev>=2 and Duel.GetChainInfo(ev-1,CHAININFO_TRIGGERING_EFFECT):GetHandler():IsRelateToChain(ev-1)",
          preLines: pre,
        };
      }
      if (move.cards && "who" in move.cards && move.cards.who === "CHAIN_LINK_CARD") {
        const extra = move.card
          ? ` and ${expression(move.card, { card: "re:GetHandler()", self: "e:GetHandler()", tp: "tp", script: ctx.script })}`
          : "";
        return { expr: "eg", isGroup: true, guard: `re:GetHandler():IsRelateToEffect(re)${extra}`, preLines: pre };
      }
      return { expr: "eg", isGroup: true, preLines: pre };
    }
    if (move.pick === "EVENT_CARDS") return { expr: "eg", isGroup: true, preLines: pre };
    if (move.pick === "CHOSEN" || move.pick === "ALL") {
      if (!move.from) unwritten(`moves: ${move.pick} without from`);
      const own = locations(move.from.own);
      const oppo = locations(move.from.opponent);
      const necro = isNecrovalleySensitiveMove(move.move) && usesGrave(move.from);
      const zones = summonZones(move, ctx);
      const sumP = move.by ? player(move.by, "tp") : "tp";
      const targetP = move.player ? player(move.player, "tp") : sumP;
      const fc =
        move.to && "ref" in move.to && move.to.ref === "TARGET" && options.singleTarget && options.targetVar
          ? options.targetVar
          : "nil";
      const exZone = extraDeckZoneExpr(move, targetP, fc);
      const compiled = compileMoveFilter(
        move,
        false,
        false,
        false,
        ctx,
        move.move === "SPECIAL_SUMMON" ? "spfilter" : "filter",
        false,
        zones,
        exZone,
        undefined,
        cannotChooseGuard(ctx.script, ctx.card, move),
      );
      const { exclude, args } = compiled;
      const fn = necro ? wrapNecrovalley(compiled.fn, ctx.script) : compiled.fn;
      const trail = args.length ? `,${args.join(",")}` : "";
      const baseVar = move.pick === "ALL" ? "sg" : "g";
      let gVar = baseVar;
      for (let suffix = 2; ctx.bindings.usesLocalVar(gVar); suffix++) {
        gVar = `${baseVar}${suffix}`;
      }
      const maxOne = move.pick !== "ALL" && singleCount(move.count);
      const pool = emptyFromPoolGroup(move, condCtx);
      const picker = move.by ? player(move.by, "tp") : "tp";
      if (move.pick === "ALL") {
        if (zones && move.move === "SPECIAL_SUMMON") {
          pre.push(
            `local ${gVar}=Group.CreateGroup()`,
            `local zone=${zones.mask}`,
            `local ft=Duel.GetLocationCount(${targetP},LOCATION_MZONE,${sumP},LOCATION_REASON_TOFIELD,zone)`,
            `if ft>1 and Duel.IsPlayerAffectedByEffect(${sumP},59822133) then ft=1 end`,
            "if zone~=0 and ft>0 then",
            `\t${gVar}=${pool ? `${pool}:Filter(${fn === "nil" ? "aux.TRUE" : fn},${exclude}${trail})` : `Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`}`,
            `\tif #${gVar}>ft then`,
            `\t\tDuel.Hint(HINT_SELECTMSG,${picker},HINTMSG_SPSUMMON)`,
            `\t\t${gVar}=${gVar}:Select(${picker},ft,ft,nil)`,
            "\tend",
            "end",
          );
        } else if (pool) {
          const f = fn === "nil" ? "aux.TRUE" : fn;
          pre.push(`local ${gVar}=${pool}:Filter(${f},${exclude}${trail})`);
        } else {
          pre.push(`local ${gVar}=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`);
        }
      } else if (move.pickRequires?.length) {
        if (ctx.script.dialect.engine === "edopro") unwritten("edopro: operation pickRequires");
        const { min, max } = boundsExpr(move.count, condCtx);
        const numMin = Number(min);
        const numMax = Number(max);
        const refName = move.cards && "ref" in move.cards ? move.cards.ref : "CHOSEN1";
        const setExtraCheck =
          move.move === "SET" && max !== "1"
            ? `sg:FilterCount(Card.IsType,nil,TYPE_FIELD)<=1 and #sg-sg:FilterCount(Card.IsType,nil,TYPE_FIELD)<=Duel.GetLocationCount(${targetP},LOCATION_SZONE)`
            : undefined;
        const sg = compilePickRequires(
          ctx.script,
          move.pickRequires,
          refName,
          { min: Number.isNaN(numMin) ? undefined : numMin, max: Number.isNaN(numMax) ? undefined : numMax },
          {
            self: "e:GetHandler()",
            tp: "tp",
            dialect: ctx.script.dialect,
            script: ctx.script,
            effect: "e",
            eg: "eg",
            ep: "ep",
            ev: "ev",
            re: "re",
            r: "r",
            rp: "rp",
            bindings: ctx.bindings,
            counted: ctx.counted,
            globalCheck: ctx.globalCheck,
          },
          condCtx,
          setExtraCheck ? { extraCheck: setExtraCheck } : undefined,
        );
        const sgTrail = sg.args.length ? `,${sg.args.join(",")}` : "";
        const hint = HINTMSG_BY_MOVE[move.move] ?? "HINTMSG_TARGET";
        let sgVar = "sg";
        for (let suffix = 2; ctx.bindings.usesLocalVar(sgVar); suffix++) {
          sgVar = `sg${suffix}`;
        }
        if (move.move === "SPECIAL_SUMMON" && max !== "1") {
          pre.push(
            "local ft=Duel.GetLocationCount(tp,LOCATION_MZONE)",
            ...(Number.isNaN(numMax) || numMax > 1 ? ["if Duel.IsPlayerAffectedByEffect(tp,59822133) then ft=1 end"] : []),
            `local ${gVar}=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`,
            `local ${sgVar}=Group.CreateGroup()`,
            `if ft>0 and #${gVar}>0 then`,
            `\tDuel.Hint(HINT_SELECTMSG,${picker},${hint})`,
            `\t${sgVar}=${gVar}:SelectSubGroup(${picker},${sg.fn},false,${min},math.min(ft,${max})${sgTrail})`,
            "end",
          );
          if (move.cards && "ref" in move.cards) ctx.bindings.bindGroup(move.cards.ref, sgVar, "part", { maxOne });
          return { expr: sgVar, isGroup: true, guard: `${sgVar} and #${sgVar}>0`, preLines: pre };
        }
        pre.push(
          `local ${gVar}=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`,
          `Duel.Hint(HINT_SELECTMSG,${picker},${hint})`,
          `local ${sgVar}=${gVar}:SelectSubGroup(${picker},${sg.fn},false,${min},${max}${sgTrail}) or Group.CreateGroup()`,
        );
        if (move.cards && "ref" in move.cards) ctx.bindings.bindGroup(move.cards.ref, sgVar, "part", { maxOne });
        return { expr: sgVar, isGroup: true, guard: `${sgVar} and #${sgVar}>0`, preLines: pre };
      } else {
        const { min, max } = boundsExpr(move.count, condCtx);
        const hint = HINTMSG_BY_MOVE[move.move] ?? "HINTMSG_TARGET";
        if (pool) {
          const f = fn === "nil" ? "aux.TRUE" : fn;
          pre.push(`Duel.Hint(HINT_SELECTMSG,${picker},${hint})`);
          pre.push(`local ${gVar}=${pool}:FilterSelect(${picker},${f},${min},${max},${exclude}${trail})`);
        } else if (move.move === "SPECIAL_SUMMON" && !zones && !exZone && move.player !== "BOTH") {
          const locArgs = sumP !== targetP ? `${targetP},LOCATION_MZONE,${sumP}` : `${targetP},LOCATION_MZONE`;
          if (max !== "1") {
            pre.push(
              `local ${gVar}=Group.CreateGroup()`,
              `local ft=Duel.GetLocationCount(${locArgs})`,
              `if ft>1 and Duel.IsPlayerAffectedByEffect(${sumP},59822133) then ft=1 end`,
              `local maxct=math.min(ft,${max})`,
              `if maxct>=${min} then`,
              `\tDuel.Hint(HINT_SELECTMSG,${picker},${hint})`,
              `\t${gVar}=Duel.SelectMatchingCard(${picker},${fn},tp,${own},${oppo},${min},maxct,${exclude}${trail})`,
              "end",
            );
          } else {
            pre.push(
              `local ${gVar}=Group.CreateGroup()`,
              `if Duel.GetLocationCount(${locArgs})>=${min} then`,
              `\tDuel.Hint(HINT_SELECTMSG,${picker},${hint})`,
              `\t${gVar}=Duel.SelectMatchingCard(${picker},${fn},tp,${own},${oppo},${min},${max},${exclude}${trail})`,
              "end",
            );
          }
        } else {
          pre.push(`Duel.Hint(HINT_SELECTMSG,${picker},${hint})`);
          pre.push(`local ${gVar}=Duel.SelectMatchingCard(${picker},${fn},tp,${own},${oppo},${min},${max},${exclude}${trail})`);
        }
      }
      if (move.cards && "ref" in move.cards) ctx.bindings.bindGroup(move.cards.ref, gVar, "part", { maxOne });
      return { expr: gVar, isGroup: true, guard: `#${gVar}>0`, preLines: pre };
    }
    if (move.pick === "RANDOM") {
      if (!move.from) unwritten("moves: RANDOM without from");
      const own = locations(move.from.own);
      const oppo = locations(move.from.opponent);
      const { fn, exclude, args } = compiledFilter(effectiveMoveFilter(move, false, false), ctx, "filter", false);
      const { min } = boundsExpr(move.count, condCtx);
      const trail = args.length ? `,${args.join(",")}` : "";
      // Who picks at random, as MyCard's My Friend Purrely's opponent does (RandomSelect(1-tp,1))
      const picker = move.by ? player(move.by, "tp") : "tp";
      // Its own name, so it doesn't hide the cards it is picked among (a g picked before it)
      pre.push(`local rg=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail}):RandomSelect(${picker},${min})`);
      if (move.cards && "ref" in move.cards) ctx.bindings.bindGroup(move.cards.ref, "rg", "part", { maxOne: singleCount(move.count) });
      return { expr: "rg", isGroup: true, guard: "#rg>0", preLines: pre };
    }
    if (move.cards) {
      const expr = cardRefExpr(move.cards, condCtx);
      const isGrp = isGroupRef(move.cards, condCtx);
      let guard: string | undefined;
      if (move.cards && "who" in move.cards && move.cards.who === "ATTACKER") {
        guard = `${expr} and ${expr}:IsRelateToBattle()`;
      }
      return { expr, isGroup: isGrp, guard, preLines: pre };
    }
    return unwritten(`moves: ${move.move} without subject`);
  };

  const withSubject = (fn: (subj: { expr: string; isGroup: boolean }) => string[]) => {
    const s = resolveSubject();
    lines.push(...s.preLines);
    const inner = fn({ expr: s.expr, isGroup: s.isGroup });
    if (s.guard) {
      lines.push(`if ${s.guard} then`, ...inner.map((l) => `\t${l}`), "end");
    } else {
      lines.push(...inner);
    }
    return lines;
  };

  switch (move.move) {
    case "DRAW": {
      const p = movePlayer(move, ctx);
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      lines.push(`Duel.Draw(${p},${amt},${reasonMask(move)})`);
      return { lines, resultExpr: `Duel.Draw(${p},${amt},${reasonMask(move)})>0` };
    }
    case "DAMAGE": {
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("moves: DAMAGE without amount");
      if (move.ofController) {
        if ("who" in move.ofController && move.ofController.who === "EVENT_CARDS") {
          const rsn = reasonMask(move);
          const amtForDc = amt.replace(/\beg:GetFirst\(\)/g, "dc");
          const cap = options.captureResult;
          lines.push(
            ...(cap ? [] : ["local dres=0"]),
            "for dc in aux.Next(eg) do",
            `\tlocal dmg=Duel.Damage(dc:GetPreviousControler(),${amtForDc},${rsn},true)`,
            `\t${cap ?? "dres"}=${cap ?? "dres"}+dmg`,
            "end",
            `if ${cap ?? "dres"}>0 then Duel.RDComplete() end`,
          );
          return { lines, resultExpr: cap ? `${cap}>0` : undefined };
        }
        const p = ofControllerExpr(move.ofController, ctx, condCtx);
        lines.push(`Duel.Damage(${p},${amt},${reasonMask(move)})`);
        return { lines, resultExpr: `Duel.Damage(${p},${amt},${reasonMask(move)})>0` };
      }
      const p = movePlayer(move, ctx);
      lines.push(`Duel.Damage(${p},${amt},${reasonMask(move)})`);
      return { lines, resultExpr: `Duel.Damage(${p},${amt},${reasonMask(move)})>0` };
    }
    case "GAIN_LP": {
      const p = movePlayer(move, ctx);
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("moves: GAIN_LP without amount");
      lines.push(`Duel.Recover(${p},${amt},${reasonMask(move)})`);
      return { lines, resultExpr: `Duel.Recover(${p},${amt},${reasonMask(move)})>0` };
    }
    case "PAY_LP": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("moves: PAY_LP without amount");
      lines.push(`Duel.PayLPCost(${p},${amt})`);
      return { lines };
    }
    case "SHUFFLE_DECK": {
      const p = move.player ? player(move.player, "tp") : "tp";
      lines.push(`Duel.ShuffleDeck(${p})`);
      return { lines };
    }
    case "NEGATE_ATTACK":
      lines.push("Duel.NegateAttack()");
      return { lines };
    case "NEGATE_ACTIVATION": {
      const linkEv = move.cards && "who" in move.cards && move.cards.who === "PREVIOUS_CHAIN_LINK" ? "ev-1" : "ev";
      lines.push(`Duel.NegateActivation(${linkEv})`);
      return { lines };
    }
    case "NEGATE_SUMMON": {
      withSubject(({ expr }) => [`Duel.NegateSummon(${expr})`]);
      return { lines };
    }
    case "NEGATE_EFFECT": {
      if (move.cards && "who" in move.cards && move.cards.who.includes("CHAIN_LINK")) {
        const linkEv = move.cards.who === "PREVIOUS_CHAIN_LINK" ? "ev-1" : "ev";
        lines.push(`Duel.NegateEffect(${linkEv})`);
        return { lines };
      }
      return {
        lines: withSubject(({ expr }) => {
          const reset = resetValueOrUndefined(move.until, move.times, true) ?? { expr: "RESET_EVENT+RESETS_STANDARD" };
          return [
            `Duel.NegateRelatedChain(${expr},RESET_TURN_SET)`,
            ...writeTemporaryEffectLines(
              ctx.script,
              ctx.card,
              "e:GetHandler()",
              expr,
              {
                kind: "CONTINUOUS",
                fromProcedure: false,
                inSummons: false,
                mandatory: false,
                targets: false,
                offered: { own: [], opponent: [] },
                applies: [
                  { effect: "DISABLE", to: "THIS_CARD" },
                  { effect: "DISABLE_EFFECT", to: "THIS_CARD", value: "RESET_TURN_SET" },
                ],
              },
              reset,
            ),
          ];
        }),
      };
    }
    case "DESTROY": {
      withSubject(({ expr }) => [`Duel.Destroy(${expr},${reasonMask(move)})`]);
      return { lines };
    }
    case "TO_GRAVE": {
      if ((move.cards && "deckTop" in move.cards) || move.pick === "DECK_TOP") {
        const dt = move.cards && "deckTop" in move.cards ? move.cards.deckTop : undefined;
        const p = dt?.player ? player(dt.player, "tp") : move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        const amt = dt?.count !== undefined ? valueExpr(dt.count, condCtx) : move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(`Duel.DiscardDeck(${p},${amt},${reasonMask(move)})`);
        return { lines };
      }
      if (move.pick === "RANDOM" && move.player === "OPPONENT") {
        const min = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(
          `local g=Duel.GetFieldGroup(1-tp,LOCATION_HAND,0):RandomSelect(tp,${min})`,
          "if #g>0 then",
          `\tDuel.SendtoGrave(g,${reasonMask(move)})`,
          "end",
        );
        return { lines };
      }
      const doneBy = move.doneBy ? `,${player(move.doneBy, "tp")}` : "";
      withSubject(({ expr }) => [`Duel.SendtoGrave(${expr},${reasonMask(move)}${doneBy})`]);
      return { lines };
    }
    case "TO_HAND": {
      const p = move.player ? player(move.player, "tp") : "nil";
      const confirm =
        move.pick !== "TARGETED" && (!move.from || usesGrave(move.from) || (move.from.own ?? []).includes("DECK") || (move.from.opponent ?? []).includes("DECK"));
      withSubject(({ expr }) => [
        `Duel.SendtoHand(${expr},${p},${reasonMask(move)})`,
        ...(confirm ? [`Duel.ConfirmCards(1-${p === "nil" ? "tp" : p},${expr})`] : []),
      ]);
      return { lines };
    }
    case "TO_DECK": {
      if (
        move.deckPlace?.includes("DECKBOT") &&
        move.cards &&
        "ref" in move.cards &&
        move.cards.ref.startsWith("DECK_TOP")
      ) {
        const p = move.player ? player(move.player, "tp") : "tp";
        withSubject(({ expr }) => [
          `local ct=${expr}:FilterCount(Card.IsLocation,nil,LOCATION_DECK)`,
          "if ct>0 then",
          `\tif ct>1 then Duel.SortDecktop(tp,${p},ct) end`,
          "\tfor i=1,ct do",
          `\t\tlocal mg=Duel.GetDecktopGroup(${p},1)`,
          "\t\tDuel.MoveSequence(mg:GetFirst(),SEQ_DECKBOTTOM)",
          "\tend",
          "end",
        ]);
        return { lines };
      }
      const p = move.player ? player(move.player, "tp") : "nil";
      const seq = deckPlaceSeq(ctx.script, move.deckPlace);
      withSubject(({ expr }) => [`Duel.SendtoDeck(${expr},${p},${seq},${reasonMask(move)})`]);
      return { lines };
    }
    case "TO_EXTRA_FACEUP": {
      const p = move.player ? player(move.player, "tp") : "nil";
      withSubject(({ expr }) => [`Duel.SendtoExtraP(${expr},${p},${reasonMask(move)})`]);
      return { lines };
    }
    case "BANISH": {
      if (move.pick === "DECK_TOP") {
        const p = move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        const ct = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
        const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;
        const gVar = refName && refName.startsWith("DECK_TOP") ? "dg" : "g";
        lines.push(
          `local ${gVar}=Duel.GetDecktopGroup(${p},${ct})`,
          `if #${gVar}>0 then`,
          "\tDuel.DisableShuffleCheck()",
          `\tDuel.Remove(${gVar},${pos},${reasonMask(move)})`,
          "end",
        );
        if (refName) ctx.bindings.bindGroup(refName, gVar, "part", { maxOne: singleCount(move.count) });
        return { lines };
      }
      if (move.until?.length) {
        if (move.until.length !== 1 || (move.times && move.times > 1)) {
          unwritten(`moves: temporary BANISH until ${move.until.join(",")}`);
        }
        const phaseToken = move.until[0];
        if (phaseToken === "OPPONENT_NEXT_END_PHASE") {
          if (ctx.script.dialect.engine === "edopro") unwritten("edopro: temporary BANISH until");
          ctx.script.reserveFlags(0);
          withSubject(({ expr, isGroup }) => {
            const groupVar = isGroup ? expr : "rg";
            const pre = isGroup ? [] : [`local rg=Group.FromCards(${expr})`];
            return [
              ...pre,
              ...writeOpponentNextEndPhaseTempBanish(ctx.script, {
                groupVar,
                tp: "tp",
                flagOffset: 0,
                reasons: reasonMask(move),
                resultVar: options.captureResult,
              }),
            ];
          });
          return { lines, resultExpr: options.captureResult ? `${options.captureResult}>0` : undefined };
        }
        if (!["END_PHASE", "STANDBY_PHASE", "DRAW_PHASE", "BATTLE_PHASE"].includes(phaseToken) && !phaseToken.startsWith("PHASE_")) {
          unwritten(`moves: temporary BANISH until ${phaseToken}`);
        }
        if (ctx.script.dialect.engine === "edopro") unwritten("edopro: temporary BANISH until");
        ctx.script.reserveFlags(0);
        withSubject(({ expr, isGroup }) => {
          const groupVar = isGroup ? expr : "rg";
          const pre = isGroup ? [] : [`local rg=Group.FromCards(${expr})`];
          return [
            ...pre,
            ...writeTempBanish(ctx.script, {
              groupVar,
              phase: phaseToken,
              tp: "tp",
              flagOffset: 0,
              reasons: reasonMask(move),
              resultVar: options.captureResult,
            }),
          ];
        });
        return { lines, resultExpr: options.captureResult ? `${options.captureResult}>0` : undefined };
      }
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      const doneBy = move.doneBy ? `,${player(move.doneBy, "tp")}` : "";
      withSubject(({ expr }) => [`Duel.Remove(${expr},${pos},${reasonMask(move)}${doneBy})`]);
      return { lines };
    }
    case "DISCARD": {
      if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
        withSubject(({ expr }) => [`Duel.SendtoGrave(${expr},${reasonMask(move)})`]);
        return { lines };
      }
      if (move.pick === "RANDOM") {
        const p = player(move.player ?? move.by ?? "OPPONENT", "tp");
        const min = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(
          `local g=Duel.GetFieldGroup(${p},LOCATION_HAND,0):RandomSelect(tp,${min})`,
          "if #g>0 then",
          `\tDuel.SendtoGrave(g,${reasonMask(move)})`,
          "end",
        );
        return { lines };
      }
      if (move.pick === "ALL" || move.count === "ALL") {
        withSubject(({ expr }) => [`Duel.SendtoGrave(${expr},${reasonMask(move)})`]);
        return { lines };
      }
      const p = player(move.by ?? move.player ?? "OWN", "tp");
      const { fn, exclude, args } = compiledFilter(effectiveMoveFilter(move, false, false), ctx, "disfilter", false);
      const { min, max } = boundsExpr(move.count, condCtx);
      const trail = args.length ? `,${args.join(",")}` : "";
      lines.push(`Duel.DiscardHand(${p},${fn},${min},${max},${reasonMask(move)},${exclude}${trail})`);
      if (move.cards && "ref" in move.cards) {
        ctx.bindings.bindGroup(move.cards.ref, "Duel.GetOperatedGroup()", "part", { maxOne: singleCount(move.count) });
      }
      return { lines };
    }
    case "TRIBUTE":
      withSubject(({ expr }) => [`Duel.Release(${expr},${reasonMask(move)})`]);
      return { lines };
    case "SPECIAL_SUMMON": {
      if (move.together) unwritten("moves: SPECIAL_SUMMON together (Step/Complete)");
      const zones = summonZones(move, ctx);
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      const sumtype = summonValue(move, ctx.script.dialect.engine);
      const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
      const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
      const sumP = move.by ? player(move.by, "tp") : "tp";
      const targetP = move.player ? player(move.player, "tp") : sumP;
      withSubject(({ expr }) => [
        `Duel.SpecialSummon(${expr},${sumtype},${sumP},${targetP},${nocheck},${nolimit},${pos}${zones ? `,${zones.mask}` : ""})`,
      ]);
      return { lines };
    }
    case "CHANGE_POSITION": {
      const posExpr =
        move.position?.length === 1
          ? constant("POS_", move.position[0])
          : move.position?.length
            ? unwritten(`moves: CHANGE_POSITION multiple positions ${move.position.join(",")}`)
            : undefined;
      withSubject(({ expr, isGroup }) => {
        if (posExpr) return [`Duel.ChangePosition(${expr},${posExpr})`];
        if (!isGroup) return [`Duel.ChangePosition(${expr},${expr}:IsAttackPos() and POS_FACEUP_DEFENSE or POS_FACEUP_ATTACK)`];
        return [`Duel.ChangePosition(${expr},POS_FACEUP_DEFENSE)`];
      });
      return { lines };
    }
    case "EQUIP": {
      if (!move.to) unwritten("moves: EQUIP without target");
      const to = cardRefExpr(move.to, condCtx);
      // A monster equipped by an effect can be equipped only to that monster: ocgcore sends an equipped card without an
      // equip limit back to the GY at once, so it is given one, as MyCard's scripts give it (Sari of the Silverwing Axe)
      const fromPlaces = [...(move.from?.own ?? []), ...(move.from?.opponent ?? [])];
      const monster = isThisCardMove(move)
        ? ctx.card.printed.kind === "MONSTER"
        : Boolean(move.card?.types?.includes("MONSTER") || (fromPlaces.length > 0 && fromPlaces.every((p) => p === "MZONE")));
      const tracksEquippedByThis = JSON.stringify(ctx.card.effects ?? []).includes('"EQUIPPED_BY_THIS"');
      const eqFlag = tracksEquippedByThis
        ? (ctx.script.once("equipped_by_this_flag", () => ctx.script.autoFlag()) as string)
        : undefined;
      withSubject(({ expr, isGroup }) => {
        if (!monster && !eqFlag) return [`Duel.Equip(tp,${expr},${to})`];
        // Duel.Equip takes one card: a pick of 1 is its first
        if (isGroup && !singleCount(move.count)) return unwritten("moves: EQUIP of more than 1 monster");
        const card = isGroup ? "ec" : expr;
        const innerLines: string[] = [];
        if (monster) {
          const limit = ctx.script.fn("eqlimit", "e,c", ["return c==e:GetLabelObject()"]);
          innerLines.push(
            "local e1=Effect.CreateEffect(e:GetHandler())",
            "e1:SetType(EFFECT_TYPE_SINGLE)",
            "e1:SetCode(EFFECT_EQUIP_LIMIT)",
            "e1:SetProperty(EFFECT_FLAG_CANNOT_DISABLE)",
            "e1:SetReset(RESET_EVENT+RESETS_STANDARD)",
            `e1:SetLabelObject(${to})`,
            `e1:SetValue(${limit})`,
            `${card}:RegisterEffect(e1)`,
          );
        }
        if (eqFlag) {
          innerLines.push(`${card}:RegisterFlagEffect(${eqFlag},RESET_EVENT+RESETS_STANDARD,0,0)`);
        }
        return [
          ...(isGroup ? [`local ec=${expr}:GetFirst()`] : []),
          `if Duel.Equip(tp,${card},${to}) then`,
          ...indent(innerLines),
          "end",
        ];
      });
      return { lines };
    }
    case "SET": {
      if (move.card?.types?.includes("MONSTER") && !move.card.types.includes("SPELL") && !move.card.types.includes("TRAP")) {
        unwritten("moves: SET monster");
      }
      const p = move.player ? player(move.player, "tp") : "tp";
      withSubject(({ expr }) => [`Duel.SSet(${p},${expr})`]);
      return { lines };
    }
    case "ATTACH": {
      if (!move.to) unwritten("moves: ATTACH without Xyz target");
      const to = cardRefExpr(move.to, condCtx);
      withSubject(({ expr }) => [`Duel.Overlay(${to},${expr})`]);
      return { lines };
    }
    case "TAKE_CONTROL": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const [resetPhase, resetCount] = move.until?.length
        ? (() => {
            if (move.until.length === 1 && move.until[0] === "END_PHASE") return ["PHASE_END", String(move.times ?? 1)] as const;
            return unwritten(`moves: TAKE_CONTROL until ${move.until.join(",")}`);
          })()
        : (["0", "0"] as const);
      if (move.zones?.length) {
        const tz = takeControlZone(move.zones, p);
        withSubject(({ expr }) => [...tz.pre, `Duel.GetControl(${expr},${p},${resetPhase},${resetCount},${tz.mask})`]);
        return { lines };
      }
      const untilArgs = move.until?.length ? `,${resetPhase},${resetCount}` : "";
      withSubject(({ expr }) => [`Duel.GetControl(${expr},${p}${untilArgs})`]);
      return { lines };
    }
    case "ADD_COUNTER": {
      if (!move.counter) unwritten("moves: ADD_COUNTER without counter");
      const ctr = /^(0x|\d+)/i.test(move.counter) ? move.counter : constant("COUNTER_", move.counter);
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      withSubject(({ expr, isGroup }) =>
        isGroup
          ? [`for sc in aux.Next(${expr}) do`, `\tsc:AddCounter(${ctr},${amt})`, "end"]
          : [`${expr}:AddCounter(${ctr},${amt})`],
      );
      return { lines };
    }
    case "REMOVE_COUNTER": {
      const { remove } = counterRemoval(move, condCtx);
      // This card relates to the effect only while in a chain, as resolveSubject guards it
      const guard = !move.cards && move.from ? undefined : ctx.inChain && isThisCardMove(move) ? "e:GetHandler():IsRelateToEffect(e)" : undefined;
      lines.push(...(guard ? [`if ${guard} then`, `\t${remove}`, "end"] : [remove]));
      return { lines };
    }
    case "DETACH": {
      const { min, max } = boundsExpr(move.count, condCtx);
      const rsn = reasonMask(move);
      const spec = detachSpec(move, ctx, condCtx);
      if (spec.kind === "field") {
        lines.push(`Duel.RemoveOverlayCard(tp,${spec.s},${spec.o},${min},${max},${rsn})`);
        return { lines };
      }
      if (spec.kind === "filtered") {
        const { fn, args } = compiledFilter(spec.filter, ctx, "ovfilter", false);
        const trail = args.length ? `,${args.join(",")}` : "";
        const cap = options.captureResult;
        const inner = [
          `if ${spec.owner}:CheckRemoveOverlayCard(tp,${min},${rsn}) then`,
          `\tlocal og=${spec.owner}:GetOverlayGroup():Filter(${fn},nil${trail})`,
          `\tif #og>=${min} then`,
          "\t\tDuel.Hint(HINT_SELECTMSG,tp,HINTMSG_REMOVEXYZ)",
          `\t\tlocal g=og:Select(tp,${min},${max},nil)`,
          "\t\tif #g>0 then",
          `\t\t\tlocal dct=Duel.SendtoGrave(g,${rsn})`,
          `\t\t\tif dct>0 then Duel.RaiseSingleEvent(${spec.owner},EVENT_DETACH_MATERIAL,e,0,0,0,0) end`,
          ...(cap ? [`\t\t\t${cap}=dct`] : []),
          "\t\tend",
          "\tend",
          "end",
        ];
        const guard = ctx.inChain && spec.owner === "e:GetHandler()" ? "e:GetHandler():IsRelateToEffect(e)" : undefined;
        lines.push(...(guard ? [`if ${guard} then`, ...inner.map((l) => `\t${l}`), "end"] : inner));
        return { lines, resultExpr: cap ? `${cap}>0` : undefined };
      }
      // From an Xyz Monster's materials, as Card:RemoveOverlayCard takes them: this card's only while it is still there
      const remove = `${spec.owner}:RemoveOverlayCard(tp,${min},${max},${rsn})`;
      const guard = ctx.inChain && spec.owner === "e:GetHandler()" ? "e:GetHandler():IsRelateToEffect(e)" : undefined;
      lines.push(...(guard ? [`if ${guard} then`, `\t${remove}`, "end"] : [remove]));
      return { lines };
    }
    case "SET_LP": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("moves: SET_LP without amount");
      if (options.captureResult) {
        lines.push(`local lp=Duel.GetLP(${p})`, `Duel.SetLP(${p},${amt})`, `${options.captureResult}=Duel.GetLP(${p})~=lp`);
        return { lines, resultExpr: options.captureResult };
      }
      lines.push(`Duel.SetLP(${p},${amt})`);
      return { lines };
    }
    case "ATTACK_AGAIN": {
      withSubject(() => ["Duel.ChainAttack()"]);
      return { lines };
    }
    case "CHANGE_EFFECT": {
      if (!move.parts?.length) unwritten("moves: CHANGE_EFFECT without parts");
      const childEff: EffectSchema = {
        kind: "IGNITION",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        targets: false,
        offered: { own: [], opponent: [] },
        does: move.parts,
      };
      const childCtx = createMoveContext(ctx.script, ctx.card, childEff, {
        tokenStats: ctx.tokenStats,
        globalCheck: ctx.globalCheck,
      });
      const repLines = compileParts(move.parts, childCtx);
      const repop = ctx.script.fn("repop", "e,tp,eg,ep,ev,re,r,rp", repLines);
      lines.push("local g=Group.CreateGroup()", "Duel.ChangeTargetCard(ev,g)", `Duel.ChangeChainOperation(ev,${repop})`);
      return { lines };
    }
    case "REPEAT": {
      if (!move.parts?.length) unwritten("moves: REPEAT without parts");
      if (/"moved":"[A-Z_]+","by":"/.test(JSON.stringify(move.parts))) {
        unwritten("conditions: moved card ref with by");
      }
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      const childEff: EffectSchema = {
        kind: ctx.effect.kind,
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        targets: false,
        offered: { own: [], opponent: [] },
        does: move.parts,
      };
      const childCtx = createMoveContext(ctx.script, ctx.card, childEff, {
        tokenStats: ctx.tokenStats,
        globalCheck: ctx.globalCheck,
      });
      const part0 = move.parts[0];
      const iterChks: string[] = [];
      for (const m of part0.moves ?? []) {
        const syn = synthesizeMoveCheck(m, childCtx);
        if (syn.check !== "true") iterChks.push(syn.check);
      }
      const bodyLines = compileParts(move.parts, childCtx);
      lines.push(
        `local rct=${amt}`,
        "for ri=1,rct do",
        ...(iterChks.length ? [`\tif not (${and(iterChks)}) then break end`] : []),
        ...bodyLines.map((l) => `\t${l}`),
        "end",
      );
      return { lines };
    }
    case "REMEMBER":
    case "FORGET":
    case "END_EFFECT": {
      lines.push(...emitMemoryMove(ctx, move));
      return { lines };
    }
    case "CHAIN_LIMIT": {
      let chainlm: string;
      if (move.canRespond === "NONE") {
        chainlm = "aux.FALSE";
      } else if (move.canRespond === "YOU") {
        if (move.card) {
          const condExpr = expression(move.card, {
            card: "re:GetHandler()",
            self: "e:GetHandler()",
            tp: "tp",
            dialect: ctx.script.dialect,
            script: ctx.script,
            effect: "e",
            bindings: ctx.bindings,
            counted: ctx.counted,
            globalCheck: ctx.globalCheck,
          });
          if (/\be:GetLabelObject\(\)/.test(condExpr)) {
            const fn = ctx.script.fn("chainlm", "cg", [
              "return function(re,rp,tp)",
              `\treturn tp==rp or not (${condExpr.replaceAll("e:GetLabelObject()", "cg")})`,
              "end",
            ]);
            chainlm = `${fn}(e:GetLabelObject())`;
          } else {
            chainlm = ctx.script.fn("chainlm", "re,rp,tp", [`return tp==rp or not (${condExpr})`]);
          }
        } else {
          chainlm = ctx.script.fn("chainlm", "e,rp,tp", ["return tp==rp"]);
        }
      } else {
        unwritten(`moves: CHAIN_LIMIT canRespond ${move.canRespond ?? "missing"}`);
      }
      if (move.until?.includes("THIS_CHAIN_LINK")) {
        lines.push(`Duel.SetChainLimit(${chainlm})`);
      } else if (move.until?.some((u) => u === "CHAIN_END" || u === "SUMMON")) {
        lines.push(`Duel.SetChainLimitTillChainEnd(${chainlm})`);
      } else {
        unwritten(`moves: CHAIN_LIMIT until ${(move.until ?? []).join(",") || "none"}`);
      }
      return { lines };
    }
    case "KEEP_TARGETING": {
      if (!move.to) unwritten("moves: KEEP_TARGETING without target");
      const toExpr = cardRefExpr(move.to, condCtx);
      const toIsGrp = isGroupRef(move.to, condCtx);
      withSubject(({ expr, isGroup }) => {
        if (isGroup) unwritten("moves: KEEP_TARGETING with group owner");
        return toIsGrp
          ? [`for sc in aux.Next(${toExpr}) do`, `\t${expr}:SetCardTarget(sc)`, "end"]
          : [`${expr}:SetCardTarget(${toExpr})`];
      });
      return { lines };
    }
    case "PLACE": {
      const dest = placeDestLocation(move);
      const p = move.player ? player(move.player, "tp") : "tp";
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      const pz = placeZoneCheckExpr(ctx, move, p);
      if (options.lastPlaced) {
        options.lastPlaced.ref = move.cards && "ref" in move.cards ? move.cards.ref : undefined;
        options.lastPlaced.locConst = dest.locConst;
      }
      withSubject(({ expr, isGroup }) => {
        if (dest.isFzone) {
          // One card fits in the Field Zone: the Field Spell already there is sent to the GY first, as scripts do
          if (isGroup && move.count && (move.count === "ALL" || typeof move.count.max !== "number" || move.count.max > 1)) {
            unwritten("moves: PLACE more than one card in the Field Zone");
          }
          const fieldCard = isGroup ? `${expr}:GetFirst()` : expr;
          return [
            `local fc=Duel.GetFieldCard(${p},LOCATION_FZONE,0)`,
            "if fc then",
            "\tDuel.SendtoGrave(fc,REASON_RULE)",
            "\tDuel.BreakEffect()",
            "end",
            `Duel.MoveToField(${fieldCard},tp,${p},LOCATION_FZONE,${pos},true)`,
          ];
        }
        const moveStmts = isGroup
          ? [`for sc in aux.Next(${expr}) do`, `\tDuel.MoveToField(sc,tp,${p},${dest.locConst},${pos},true)`, "end"]
          : [`Duel.MoveToField(${expr},tp,${p},${dest.locConst},${pos},true)`];
        if (pz.check === "true" && !pz.preDecls?.length) return moveStmts;
        return [
          ...(pz.preDecls ?? []),
          ...(pz.check === "true" ? moveStmts : [`if ${pz.check} then`, ...moveStmts.map((l) => `\t${l}`), "end"]),
        ];
      });
      return { lines };
    }
    case "CHOOSE": {
      const sub = resolveSubject();
      lines.push(...sub.preLines);
      const places = [...(move.from?.own ?? []), ...(move.from?.opponent ?? [])];
      const isPublic = places.length > 0 && places.every((p) => !["DECK", "HAND", "EXTRA"].includes(p));
      if (isPublic) {
        if (sub.guard) lines.push(`if ${sub.guard} then Duel.HintSelection(${sub.expr}) end`);
        else lines.push(`Duel.HintSelection(${sub.expr})`);
      }
      return { lines, resultExpr: sub.guard };
    }
    case "REVEAL": {
      if (move.pick === "DECK_TOP") {
        const p = move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;
        const gVar = refName && refName.startsWith("DECK_TOP") ? "dg" : "g";
        if (move.count && move.count !== "ALL" && typeof move.count.min === "object" && "chosen" in move.count.min) {
          const cMin = valueExpr(move.count.min.chosen.min, condCtx);
          const cMax = move.count.min.chosen.max !== undefined ? valueExpr(move.count.min.chosen.max, condCtx) : cMin;
          const chooseFn = ctx.script.fn("choosenum", "tp,min,max", [
            "local t={}",
            "for i=min,max do t[#t+1]=i end",
            "if #t==0 then return 0 end",
            "if #t==1 then return t[1] end",
            "return Duel.AnnounceNumber(tp,table.unpack(t))",
          ]);
          lines.push(
            `local maxct=math.min(Duel.GetFieldGroupCount(${p},LOCATION_DECK,0),${cMax})`,
            `local ac=maxct>=${cMin} and ${chooseFn}(tp,${cMin},maxct) or 0`,
            `if ac>0 then Duel.ConfirmDecktop(${p},ac) end`,
            `local ${gVar}=ac>0 and Duel.GetDecktopGroup(${p},ac) or Group.CreateGroup()`,
          );
          if (refName) ctx.bindings.bindGroup(refName, gVar, "part", { maxOne: false });
          return { lines, resultExpr: `#${gVar}>0` };
        }
        const ct = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(`Duel.ConfirmDecktop(${p},${ct})`, `local ${gVar}=Duel.GetDecktopGroup(${p},${ct})`);
        if (refName) ctx.bindings.bindGroup(refName, gVar, "part", { maxOne: singleCount(move.count) });
        return { lines, resultExpr: `#${gVar}>0` };
      }
      const viewer = move.player ? player(move.player, "tp") : "1-tp";
      const ownHand = Boolean(move.from?.own?.includes("HAND"));
      let revealGuard: string | undefined;
      withSubject(({ expr, isGroup }) => {
        revealGuard = isGroup ? `#${expr}>0` : `${expr}~=nil`;
        return [
          `Duel.ConfirmCards(${viewer},${expr})`,
          ...(ownHand ? ["Duel.ShuffleHand(tp)"] : []),
        ];
      });
      return { lines, resultExpr: revealGuard };
    }
    case "SWAP_ZONES": {
      if (!move.to || !("all" in move.to)) unwritten("moves: SWAP_ZONES without { to: { all } }");
      const { fn, args } = compiledFilter(move.to.all.card, ctx, "swfilter", true);
      const own = locations(move.to.all.from.own);
      const oppo = locations(move.to.all.from.opponent);
      const trail = args.length ? `,${args.join(",")}` : "";
      lines.push(
        "local swc=e:GetHandler()",
        "if swc:IsRelateToEffect(e) and swc:IsLocation(LOCATION_MZONE) and swc:GetSequence()<5 then",
        `\tlocal swg=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},swc${trail})`,
        "\tlocal swtc=swg:GetFirst()",
        "\tif swtc then",
        "\t\tlocal cs=swc:GetSequence()",
        "\t\tDuel.SwapSequence(swc,swtc)",
        ...(options.captureResult ? [`\t\t${options.captureResult}=swc:GetSequence()~=cs`] : []),
        "\tend",
        "end",
      );
      return { lines, resultExpr: options.captureResult };
    }
    case "GIVE_EFFECT": {
      if (!move.effect) unwritten("moves: GIVE_EFFECT without effect schema");
      if (move.effect.requires?.length && move.until?.some((u) => u === "NEXT_OWN_BATTLE_PHASE" || u === "OWN_PENDULUM_SUMMON")) {
        unwritten(`reset: ${move.until.join(",")} on an effect with requires`);
      }
      const reset = resetValueOrUndefined(move.until, move.times, true, ctx.script);
      let effSpec = move.effect;
      // Rewrite cost-bound `{ countOf: { moved: M } }` / `{ moved: M }` inside GIVE_EFFECT to `memory` refs
      // (`e:GetLabel()` / `e:GetLabelObject()`), since writeTemporaryEffectLines evaluates CONTINUOUS values without `moved`.
      const effStr = JSON.stringify(effSpec);
      if (effStr.includes('"moved":')) {
        let patched = effStr;
        for (const m of effStr.matchAll(/"moved":"([A-Z_]+)"/g)) {
          const mb = ctx.bindings.getMoved(m[1]);
          if (mb?.countExpr === "e:GetLabel()") {
            patched = patched.replaceAll(
              JSON.stringify({ countOf: { moved: m[1] } }),
              JSON.stringify({ memory: { effect: "THIS", slot: "NUMBER" } }),
            );
          }
          if (mb?.cardsExpr === "e:GetLabelObject()") {
            patched = patched.replaceAll(
              JSON.stringify({ moved: m[1] }),
              JSON.stringify({ memory: { effect: "THIS", slot: "OBJECT" } }),
            );
          }
        }
        if (patched !== effStr) effSpec = JSON.parse(patched) as EffectSchema;
      }
      // An effect activated as a Chain Link, given to this card: an effect of the card from the start (Stardust Dragon)
      if (effSpec.kind === "TRIGGER") {
        return { lines: writeGivenTrigger(ctx.script, ctx.card, ctx.effect, move, reset) };
      }
      const needsDisableChain =
        effSpec.applies?.some((a) => a.effect === "DISABLE_EFFECT") ?? false;
      const placedLocGuard =
        options.lastPlaced?.locConst &&
        effSpec.applies?.some((a) => a.effect === "CHANGE_TYPE") &&
        (!options.lastPlaced.ref || (move.cards && "ref" in move.cards && move.cards.ref === options.lastPlaced.ref))
          ? options.lastPlaced.locConst
          : undefined;
      const needsFaceupGuard = Boolean(
        options.captureResult &&
          effSpec.applies?.some((a) =>
            ["UPDATE_LEVEL", "CHANGE_LEVEL", "SET_ATTACK", "SET_DEFENSE", "SET_ATTACK_FINAL", "SET_DEFENSE_FINAL", "UPDATE_ATTACK", "UPDATE_DEFENSE", "CHANGE_ATTRIBUTE", "CHANGE_RACE", "CHANGE_CODE"].includes(a.effect),
          ),
      );
      withSubject(({ expr, isGroup }) => {
        if (isGroup) {
          const itemBindings = ctx.bindings.clone({ AFFECTED_CARD: { expr: "sc", kind: "card", origin: "local" } });
          const itemLines = [
            ...(needsDisableChain ? [`Duel.NegateRelatedChain(sc,RESET_TURN_SET)`] : []),
            ...writeTemporaryEffectLines(ctx.script, ctx.card, "e:GetHandler()", "sc", effSpec, reset, undefined, itemBindings),
          ];
          const inner = placedLocGuard ? [`if sc:IsLocation(${placedLocGuard}) then`, ...itemLines.map((l) => `\t${l}`), "end"] : itemLines;
          return [
            "for sc in aux.Next(" + expr + ") do",
            ...inner.map((l) => `\t${l}`),
            "end",
            ...(options.captureResult ? ["Duel.AdjustAll()", `${options.captureResult}=true`] : []),
          ];
        }
        const singleBindings = ctx.bindings.clone({ AFFECTED_CARD: { expr, kind: "card", origin: "local" } });
        let stmtLines = [
          ...(needsDisableChain ? [`Duel.NegateRelatedChain(${expr},RESET_TURN_SET)`] : []),
          ...writeTemporaryEffectLines(ctx.script, ctx.card, "e:GetHandler()", expr, effSpec, reset, undefined, singleBindings),
        ];
        if (placedLocGuard) {
          stmtLines = [`if ${expr}:IsLocation(${placedLocGuard}) then`, ...stmtLines.map((l) => `\t${l}`), "end"];
        }
        if (options.captureResult) {
          const body = [...stmtLines, "Duel.AdjustAll()", `${options.captureResult}=true`];
          if (needsFaceupGuard) {
            // Applied only to a card still face-up and not immune (bridge decision faceup-field-target)
            ctx.script.bridge("faceup-field-target");
            return [`if ${expr}:IsFaceup() and not ${expr}:IsImmuneToEffect(e) then`, ...body.map((l) => `\t${l}`), "end"];
          }
          return body;
        }
        return stmtLines;
      });
      return { lines, resultExpr: options.captureResult };
    }
    case "PLAYER_EFFECT": {
      if (!move.effect) unwritten("moves: PLAYER_EFFECT without effect schema");
      if (move.effect.requires?.length && move.until?.some((u) => u === "NEXT_OWN_BATTLE_PHASE" || u === "OWN_PENDULUM_SUMMON")) {
        unwritten(`reset: ${move.until.join(",")} on an effect with requires`);
      }
      const reset = resetValueOrUndefined(move.until, move.times, false, ctx.script);
      const targetTp = move.player ? player(move.player, "tp") : "tp";
      if (move.occurrence !== undefined && move.effect.kind !== "AUTO") unwritten("moves: PLAYER_EFFECT occurrence of an effect that isn't AUTO");
      // "... the turn you activate this": EFFECT_FLAG_OATH, which ocgcore resets when the activation that registered it is
      // negated (ruling activation-turn-locks-are-oaths); it is registered as the effect is activated (onActivation)
      if (move.oath && move.effect.kind === "AUTO") unwritten("moves: an oath PLAYER_EFFECT of an AUTO effect");
      let given: EffectSchema = move.oath ? { ...move.effect, flags: [...(move.effect.flags ?? []), "OATH"] } : move.effect;
      let effBindings = ctx.bindings;
      let labelExpr: string | undefined;
      let labelObjExpr: string | undefined;

      if (given.kind === "AUTO") {
        // Rewrite `{ moved: M }` inside delayed AUTO effects to a synthetic ref backed by the captured moved group,
        // so writeTemporaryEffectLines's fid + KeepAlive machinery tracks those cards automatically.
        let givenStr = JSON.stringify(given);
        const movedNames = [...new Set([...givenStr.matchAll(/"moved":"([A-Z_]+)"/g)].map((m) => m[1]))];
        if (movedNames.length) {
          effBindings = ctx.bindings.clone();
          let patched = givenStr;
          for (const mvName of movedNames) {
            const mb = ctx.bindings.getMoved(mvName);
            if (!mb?.cardsExpr) continue;
            const synRef = `MOVED_${mvName}`;
            if (mb.single) effBindings.bindCard(synRef, mb.cardsExpr, "part");
            else effBindings.bindGroup(synRef, mb.cardsExpr, "part");
            patched = patched.replaceAll(JSON.stringify({ moved: mvName }), JSON.stringify({ ref: synRef }));
          }
          givenStr = patched;
          given = JSON.parse(givenStr) as EffectSchema;
        }
        // When a delayed AUTO effect (e.g. Called by the Grave's CHAIN_SOLVING negation) only reads a parent
        // single card's immutable original name (`{ code: { ref: R }, original: true }`), pass the card via
        // `SetLabelObject(tc)` with no `fid` flag so the effect continues even if the card leaves banishment.
        const origCodeMatch = /\{"code":\{"ref":"([^"]+)"\},"original":true\}/.exec(givenStr);
        if (origCodeMatch) {
          const refName = origCodeMatch[1];
          const replaced = givenStr.replaceAll(
            origCodeMatch[0],
            JSON.stringify({ code: { memory: { effect: "THIS", slot: "OBJECT" } }, original: true }),
          );
          if (!replaced.includes(JSON.stringify(refName))) {
            const single = effBindings.singleCardExpr(refName);
            if (single) {
              labelObjExpr = single;
              given = JSON.parse(replaced) as EffectSchema;
            }
          }
        }
      } else if (given.kind === "CONTINUOUS") {
        // Capture local single-card `{ code: { ref: R } }`, `{ code: { ref: R }, original: true }`,
        // `except: [{ ref: R }]`, or `{ declared: K }` inside target/value callbacks (`cards` / `requires`)
        // into the temporary effect's Label / LabelObject, since those callbacks run in separate Lua functions.
        // Direct scalar values (`value: { value: { declared: K } }`, e.g. Rebirth Judgment's SetValue(e:GetLabel()))
        // are already evaluated in the enclosing operation by writeValue and must stay untouched.
        const givenStr = JSON.stringify(given);
        const origCodeMatch = /\{"code":\{"ref":"([^"]+)"\},"original":true\}/.exec(givenStr);
        const codeMatch = !origCodeMatch ? /\{"code":\{"ref":"([^"]+)"\}\}/.exec(givenStr) : null;
        const declaredInCallback =
          !origCodeMatch &&
          !codeMatch &&
          (given.applies ?? []).some(
            (a) =>
              /\{"declared":"(CODE|RACE|ATTRIBUTE|LEVEL)"\}/.test(JSON.stringify(a.cards ?? null)) ||
              /\{"declared":"(CODE|RACE|ATTRIBUTE|LEVEL)"\}/.test(JSON.stringify(a.requires ?? null)),
          );
        const declaredMatch = declaredInCallback ? /\{"declared":"(CODE|RACE|ATTRIBUTE|LEVEL)"\}/.exec(givenStr) : null;
        if (origCodeMatch) {
          const single = ctx.bindings.singleCardExpr(origCodeMatch[1]);
          if (single) {
            labelObjExpr = single;
            given = JSON.parse(
              givenStr.replaceAll(
                origCodeMatch[0],
                JSON.stringify({ code: { memory: { effect: "THIS", slot: "OBJECT" } }, original: true }),
              ),
            ) as EffectSchema;
          }
        } else if (codeMatch) {
          const single = ctx.bindings.singleCardExpr(codeMatch[1]);
          if (single) {
            labelExpr = `${single}:GetCode()`;
            given = JSON.parse(
              givenStr.replaceAll(codeMatch[0], JSON.stringify({ memory: { effect: "THIS", slot: "NUMBER" } })),
            ) as EffectSchema;
          }
        } else if (declaredMatch) {
          const declaredExpr = ctx.bindings.get(declaredRef(declaredMatch[1]))?.expr;
          if (declaredExpr) {
            labelExpr = declaredExpr;
            const mem = JSON.stringify({ memory: { effect: "THIS", slot: "NUMBER" } });
            const cloned = JSON.parse(givenStr) as EffectSchema;
            for (const app of cloned.applies ?? []) {
              if (app.cards) app.cards = JSON.parse(JSON.stringify(app.cards).replaceAll(declaredMatch[0], mem));
              if (app.requires) app.requires = JSON.parse(JSON.stringify(app.requires).replaceAll(declaredMatch[0], mem));
            }
            given = cloned;
          }
        } else {
          const exceptMatch = /"except":\[\{"ref":"([^"]+)"\}\]/.exec(givenStr);
          if (exceptMatch) {
            const single = ctx.bindings.singleCardExpr(exceptMatch[1]);
            if (single) {
              labelExpr = `${single}:GetFieldID()`;
              const cloned = JSON.parse(givenStr) as EffectSchema;
              for (const app of cloned.applies ?? []) {
                if (app.cards?.except?.length === 1 && "ref" in app.cards.except[0] && app.cards.except[0].ref === exceptMatch[1]) {
                  delete app.cards.except;
                  app.cards.compare = [
                    ...(app.cards.compare ?? []),
                    {
                      value: { fieldId: { who: "CHECKED_CARD" } },
                      is: "NOT_EQUAL",
                      to: { memory: { effect: "THIS", slot: "NUMBER" } },
                    },
                  ];
                }
              }
              given = cloned;
            }
          }
        }
      }

      const effLines = writeTemporaryEffectLines(
        ctx.script,
        ctx.card,
        "e:GetHandler()",
        "nil",
        given,
        reset,
        targetTp,
        effBindings,
        undefined,
        move.occurrence,
      );
      if (labelExpr || labelObjExpr) {
        const injected: string[] = [];
        for (const l of effLines) {
          const reg = /^(\t*)Duel\.RegisterEffect\((e\d+),/.exec(l);
          if (reg) {
            if (labelExpr) injected.push(`${reg[1]}${reg[2]}:SetLabel(${labelExpr})`);
            if (labelObjExpr) injected.push(`${reg[1]}${reg[2]}:SetLabelObject(${labelObjExpr})`);
          }
          injected.push(l);
        }
        lines.push(...injected);
      } else {
        lines.push(...effLines);
      }
      return { lines };
    }
    default:
      return unwritten(`moves: ${move.move}`);
  }
}

/**
 * Generates body lines for `s.operation(e,tp,eg,ep,ev,re,r,rp)` (reused by both `writeOperation` and modal branches).
 */
export function buildOperationLines(ctx: MoveContext, opts: { allowMode?: boolean } = {}): string[] {
  const parts = ctx.effect.does ?? [];
  if (!parts.length) return [];

  const targets = findTargets(ctx);
  const body: string[] = [];

  if (targets.length === 1) {
    const spec = targets[0];
    const tVar = spec.single ? "tc" : "tg";
    if (spec.single) ctx.bindings.bindCard(spec.refName, tVar, "target");
    else ctx.bindings.bindGroup(spec.refName, tVar, "target");

    if (spec.single) {
      body.push("local tc=Duel.GetFirstTarget()");
    } else {
      const chainTargets = ctx.script.dialect.chainTargets;
      body.push(`local tg=${chainTargets}`);
    }

    // Wrap single/multi-part when every part works directly on that target
    if (parts.length === 1 && !parts[0].optional) {
      const part = parts[0];
      if (part.mode !== undefined && !opts.allowMode) unwritten("moves: modal effect part (mode)");
      const conds: string[] = [];
      if (spec.single) {
        conds.push("tc", "tc:IsRelateToEffect(e)");
        if (spec.needsNecrovalley) {
          const nv = ctx.script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
          conds.push(`${nv}()(tc)`);
        }
      } else {
        if (spec.needsNecrovalley) {
          const nv = ctx.script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
          body.push(`tg=tg:Filter(${nv}(aux.TRUE),nil)`);
        }
        conds.push("#tg>0");
      }
      if (part.requires?.length) conds.push(conditions(part.requires, makeCondCtx(ctx)));
      const inner: string[] = [];
      let selfMovedInPart = false;
      const lastPlaced: { ref?: string; locConst: string } = { locConst: "" };
      for (const m of part.moves ?? []) {
        const res = writeCoreMove(m, ctx, { targetVar: tVar, singleTarget: spec.single, selfMovedInPart, lastPlaced });
        inner.push(...res.lines);
        if ((m.move === "SET" || m.move === "SPECIAL_SUMMON") && (m.pick === "THIS_CARD" || (m.cards && "who" in m.cards && m.cards.who === "THIS_CARD"))) {
          selfMovedInPart = true;
        }
      }
      body.push(`if ${and(conds)} then`, ...inner.map((l) => `\t${l}`), "end");
      return body;
    }

    // Multi-part with target: validate target availability on parts referencing it cleanly
    if (spec.single) {
      if (spec.needsNecrovalley) {
        const nv = ctx.script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
        body.push(`if not tc or not tc:IsRelateToEffect(e) or not ${nv}()(tc) then return end`);
      } else {
        body.push("if not tc or not tc:IsRelateToEffect(e) then return end");
      }
    } else {
      if (spec.needsNecrovalley) {
        const nv = ctx.script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
        body.push(`tg=tg:Filter(${nv}(aux.TRUE),nil)`);
      }
      body.push("if #tg==0 then return end");
    }
    body.push(...compileParts(parts, ctx, { targetVar: tVar, singleTarget: spec.single, allowMode: opts.allowMode }));
    return body;
  }

  if (targets.length === 2) {
    const [spec1, spec2] = targets;
    ctx.bindings.bindCard(spec1.refName, "tc1", "target");
    ctx.bindings.bindCard(spec2.refName, "tc2", "target");
    body.push(
      "local tc1=e:GetLabelObject()",
      "local tg=Duel.GetChainInfo(0,CHAININFO_TARGET_CARDS)",
      "local tc2=tg:GetFirst()",
      "if tc2==tc1 then tc2=tg:GetNext() end",
    );
    const guards = ["not tc1", "not tc1:IsRelateToEffect(e)", "not tc2", "not tc2:IsRelateToEffect(e)"];
    const nv = ctx.script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
    if (spec1.needsNecrovalley) guards.push(`not ${nv}()(tc1)`);
    if (spec2.needsNecrovalley) guards.push(`not ${nv}()(tc2)`);
    body.push(`if ${guards.join(" or ")} then return end`);
    body.push(...compileParts(parts, ctx, { allowMode: opts.allowMode }));
    return body;
  }

  body.push(...compileParts(parts, ctx, { allowMode: opts.allowMode }));
  return body;
}

/**
 * Generates `s.operation(e,tp,eg,ep,ev,re,r,rp)` from `effect.does` (`Part` tree + `Link` + targets + Necrovalley guards).
 */
export function writeOperation(ctx: MoveContext): string | undefined {
  const parts = ctx.effect.does ?? [];
  if (!parts.length) return undefined;
  return ctx.script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", buildOperationLines(ctx));
}

function compileParts(
  parts: Part[],
  ctx: MoveContext,
  opts: { targetVar?: string; singleTarget?: boolean; allowMode?: boolean } = {},
): string[] {
  const lines: string[] = [];
  let prevSuccessGuard: string | undefined;
  const doesJson = JSON.stringify(parts);
  const trackedMoved = new Set<string>();
  for (const m of doesJson.matchAll(/"moved":"([A-Z_]+)"/g)) trackedMoved.add(m[1]);
  // Track which moved names are actually produced by a move in `parts` (as opposed to cost-bound moved)
  const producedMoved = new Set<string>();
  for (const part of parts) {
    for (const m of part.moves ?? []) {
      if (trackedMoved.has(m.move)) producedMoved.add(m.move);
    }
  }
  const movedGroupVar = new Map<string, string>();
  let movedGroupIdx = 0;
  for (const mvName of producedMoved) {
    if (mvName === "REMOVE_COUNTER" || mvName === "PAY_LP") continue;
    const v = `mog${++movedGroupIdx}`;
    movedGroupVar.set(mvName, v);
    lines.push(`local ${v}=Group.CreateGroup()`);
  }
  let movedCounter = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.mode !== undefined && !opts.allowMode) unwritten("moves: modal effect part (mode)");
    const partLines: string[] = [];
    const needsNextResult =
      i + 1 < parts.length && (parts[i + 1].link === "THEN" || parts[i + 1].link === "AND_IF_YOU_DO");
    const hasTempBanish = (part.moves ?? []).some((m) => m.move === "BANISH" && Boolean(m.until?.length));
    const hasNumericPreCapture =
      hasTempBanish ||
      (part.moves ?? []).some(
        (m) =>
          (m.move === "DETACH" && Boolean(m.card?.among) && Object.keys(m.card ?? {}).length > 1) ||
          (m.move === "DAMAGE" && Boolean(m.ofController && "who" in m.ofController && m.ofController.who === "EVENT_CARDS")),
      );
    const hasPreCapture =
      hasNumericPreCapture ||
      (part.moves ?? []).some((m) => m.move === "GIVE_EFFECT" || m.move === "SWAP_ZONES" || m.move === "SET_LP");
    const captureName = needsNextResult && hasPreCapture ? `res${i + 1}` : undefined;

    let selfMovedInPart = false;
    const lastPlaced: { ref?: string; locConst: string } = { locConst: "" };
    let exprResult: string | undefined;
    for (const m of part.moves ?? []) {
      const res = writeCoreMove(m, ctx, {
        ...opts,
        selfMovedInPart,
        captureResult: captureName,
        lastPlaced,
      });
      const mLines = [...res.lines];
      if (res.resultExpr) exprResult = res.resultExpr;
      if (trackedMoved.has(m.move)) {
        const duelAct = /^(\t*)((?:Duel\.(?:Destroy|Sendto\w+|Remove|DiscardHand|DiscardDeck|Release|Draw|Damage|Recover|SpecialSummon\w*|ChangePosition|GetControl|SSet|MoveToField|RemoveCounter)|\S+:(?:RemoveOverlayCard|RemoveCounter))\(.*\))$/;
        let wrapIdx = -1;
        for (let j = mLines.length - 1; j >= 0; j--) {
          if (duelAct.test(mLines[j])) {
            wrapIdx = j;
            break;
          }
        }
        const mgVar = movedGroupVar.get(m.move);
        if (wrapIdx !== -1) {
          const mvVar = `mct${++movedCounter}`;
          const isRemoveCounter = /RemoveCounter\(/.test(mLines[wrapIdx]);
          if (isRemoveCounter) {
            const amtExpr = m.amount !== undefined ? valueExpr(m.amount, makeCondCtx(ctx)) : "1";
            const rctVar = `rct${movedCounter}`;
            partLines.push(`local ${mvVar}=0`, `local ${rctVar}=${amtExpr}`);
            mLines[wrapIdx] = mLines[wrapIdx]
              .replace(amtExpr, rctVar)
              .replace(duelAct, `$1if ${rctVar}>0 and $2 then ${mvVar}=${rctVar} end`);
          } else {
            partLines.push(`local ${mvVar}=0`);
            const mergeSuffix = mgVar ? ` if ${mvVar}>0 then ${mgVar}:Merge(Duel.GetOperatedGroup()) end` : "";
            mLines[wrapIdx] = mLines[wrapIdx].replace(duelAct, `$1${mvVar}=$2${mergeSuffix}`);
          }
          ctx.bindings.bindMoved(m.move, {
            countExpr: mvVar,
            cardsExpr: mgVar ?? "Duel.GetOperatedGroup()",
            origin: "part",
          });
          exprResult = `${mvVar}>0`;
        } else {
          ctx.bindings.bindMoved(m.move, {
            cardsExpr: mgVar ?? "Duel.GetOperatedGroup()",
            origin: "part",
          });
        }
      }
      partLines.push(...mLines);
      if ((m.move === "SET" || m.move === "SPECIAL_SUMMON") && (m.pick === "THIS_CARD" || (m.cards && "who" in m.cards && m.cards.who === "THIS_CARD"))) {
        selfMovedInPart = true;
      }
    }

    const otherwise = parts[i + 1]?.link === "OTHERWISE" ? parts[i + 1] : undefined;
    let wrapped = partLines;
    if (part.optional) {
      const checkParts: string[] = [];
      // Locals the checks read (e.g. `local ft=`) are declared before the `if` that reads them
      const preDecls: string[] = [];
      for (const m of part.moves ?? []) {
        const syn = synthesizeMoveCheck(m, ctx);
        for (const decl of syn.preDecls ?? []) {
          // A check's early `return false` would end the whole operation here: it becomes part of the `if` instead
          const bail = /^if (.+) then return false end$/.exec(decl);
          if (bail) checkParts.push(`not ${atomic(bail[1])}`);
          else preDecls.push(decl);
        }
        if (syn.check !== "true") checkParts.push(syn.check);
      }
      const decider = part.decides ? player(part.decides, "tp") : "tp";
      const ask = `Duel.SelectYesNo(${decider},${ctx.script.stringId()})`;
      const cond = checkParts.length ? and([...checkParts, ask]) : ask;
      const optElse = otherwise && !part.requires?.length ? ["else", ...otherwiseLines(otherwise, part, ctx, opts).map((l) => `\t${l}`)] : [];
      wrapped = [`if ${cond} then`, ...wrapped.map((l) => `\t${l}`), ...optElse, "end"];
      // In their own block, so they don't shadow the locals later parts read (such as a `g` picked before)
      if (preDecls.length) wrapped = ["do", ...[...preDecls, ...wrapped].map((l) => `\t${l}`), "end"];
    }
    // A part done instead of this one when this one's check fails: the else of its if, as MyCard's Allure of Darkness
    // writes "banish 1 DARK monster from your hand, or, if you have none, send your entire hand to the GY"
    if (part.requires?.length) {
      const elseLines = otherwise ? ["else", ...otherwiseLines(otherwise, part, ctx, opts).map((l) => `\t${l}`)] : [];
      wrapped = [`if ${conditions(part.requires, makeCondCtx(ctx))} then`, ...wrapped.map((l) => `\t${l}`), ...elseLines, "end"];
    } else if (otherwise && !part.optional) {
      unwritten("moves: OTHERWISE after a part with no check");
    }

    let capturedVar: string | undefined;
    let capturedIsBool = false;
    let directResultGuard: string | undefined;
    if (needsNextResult) {
      if (captureName) {
        lines.push(`local ${captureName}=${hasNumericPreCapture ? "0" : "false"}`);
        directResultGuard = hasNumericPreCapture ? `${captureName}>0` : captureName;
      } else if (exprResult && !exprResult.includes("(")) {
        directResultGuard = exprResult;
      } else if ((part.moves ?? []).some((m) => m.move === "NEGATE_SUMMON")) {
        // Duel.NegateSummon returns nil and always negates the summon once activated
        directResultGuard = "true";
      } else {
        // Instrument the primary Duel.* return value of the part (even inside an `if ... then ... end` target/pick guard)
        const duelActions = /^(\t*)((?:Duel\.(?:Destroy|Sendto\w+|Remove|RemoveOverlayCard|DiscardHand|DiscardDeck|Release|Draw|Damage|Recover|SpecialSummon\w*|ChangePosition|GetControl|SSet|MoveToField|NegateActivation|NegateEffect|NegateAttack|Equip)|\S+:(?:RemoveOverlayCard|AddCounter))\(.*\))$/;
        let idxToWrap = -1;
        for (let j = wrapped.length - 1; j >= 0; j--) {
          if (duelActions.test(wrapped[j])) {
            idxToWrap = j;
            break;
          }
        }
        if (idxToWrap === -1) unwritten(`moves: ${parts[i + 1].link} after move without return count`);
        capturedVar = `res${i + 1}`;
        capturedIsBool = /(?:Duel\.(?:MoveToField|NegateActivation|NegateEffect|NegateAttack|Equip)|:AddCounter)\(/.test(wrapped[idxToWrap]);
        wrapped[idxToWrap] = wrapped[idxToWrap].replace(duelActions, `$1${capturedVar}=$2`);
      }
    }

    const link = part.link;
    if (capturedVar) lines.push(`local ${capturedVar}=${capturedIsBool ? "false" : "0"}`);
    if (link === "ALSO_AFTER_THAT") {
      lines.push("Duel.BreakEffect()", ...wrapped);
    } else if (link === "THEN" || link === "AND_IF_YOU_DO") {
      if (!prevSuccessGuard) unwritten(`moves: part link ${link} without checkable prior move`);
      lines.push(`if ${prevSuccessGuard} then`);
      if (link === "THEN") lines.push("\tDuel.BreakEffect()");
      lines.push(...wrapped.map((l) => `\t${l}`), "end");
    } else if (link === "OTHERWISE") {
      unwritten("moves: part link OTHERWISE");
    } else {
      lines.push(...wrapped);
    }

    prevSuccessGuard = directResultGuard ?? (capturedVar ? (capturedIsBool ? capturedVar : `${capturedVar}>0`) : undefined);
    // The part done otherwise is written in this one's else: what follows depends on neither
    if (otherwise) {
      prevSuccessGuard = undefined;
      i++;
    }
  }
  return lines;
}

/**
 * The lines of a part done otherwise (OTHERWISE), for the else of the part before it: under its own check, unless that
 * check is only that the part before's failed, which the else already is.
 */
function otherwiseLines(
  part: Part,
  before: Part,
  ctx: MoveContext,
  opts: { targetVar?: string; singleTarget?: boolean; allowMode?: boolean },
): string[] {
  if (part.optional) unwritten("moves: OTHERWISE with an optional part");
  if (part.mode !== undefined && !opts.allowMode) unwritten("moves: modal effect part (mode)");
  const lines = (part.moves ?? []).flatMap((m) => writeCoreMove(m, ctx, opts).lines);
  const onlyNotBefore = JSON.stringify(part.requires) === JSON.stringify(before.requires?.length === 1 ? [{ not: before.requires[0] }] : undefined);
  if (!part.requires?.length || onlyNotBefore) return lines;
  return [`if ${conditions(part.requires, makeCondCtx(ctx))} then`, ...lines.map((l) => `\t${l}`), "end"];
}

/**
 * Compiles explicit `REMEMBER`, `FORGET`, and `END_EFFECT` moves through `MoveContext`'s unified `Bindings`
 * (replacing `advanced.ts`'s standalone `writeMemoryMove`).
 */
function emitMemoryMove(ctx: MoveContext, move: Move): string[] {
  const condCtx = makeCondCtx(ctx, "tp");
  const script = ctx.script;

  if (move.move === "END_EFFECT") {
    const eff = effectRefExpr(move.ended ?? "THIS", condCtx);
    return [`${eff}:Reset()`];
  }

  if (move.move === "FORGET") {
    const m = move.memory ?? unwritten("memoryMove: FORGET without memory");
    if ("effect" in m) {
      const eff = effectRefExpr(m.effect, condCtx);
      if (m.slot === "NUMBER") return [`${eff}:SetLabel(0)`];
      if (move.cards) {
        const target = cardRefExpr(move.cards, condCtx);
        return isGroupRef(move.cards, condCtx)
          ? [`${eff}:GetLabelObject():Sub(${target})`]
          : [`${eff}:GetLabelObject():RemoveCard(${target})`];
      }
      return [`local lo=${eff}:GetLabelObject()`, "if lo then lo:DeleteGroup() end"];
    }

    const code = flagCodeExpr(m.flag, script.dialect);
    if (move.seat !== undefined) return [`Duel.ResetFlagEffect(${move.seat},${code})`];
    if (move.player) return [`Duel.ResetFlagEffect(${player(move.player, "tp")},${code})`];
    const cards = move.cards ?? { who: "THIS_CARD" };
    const target = cardRefExpr(cards, condCtx);
    return isGroupRef(cards, condCtx)
      ? [`for tc in aux.Next(${target}) do`, `\ttc:ResetFlagEffect(${code})`, "end"]
      : [`${target}:ResetFlagEffect(${code})`];
  }

  if (move.move === "REMEMBER") {
    const m = move.memory ?? unwritten("memoryMove: REMEMBER without memory");
    if ("effect" in m) {
      const eff = effectRefExpr(m.effect, condCtx);
      if (m.slot === "NUMBER") {
        const nums = (move.numbers ?? []).map((v) => valueExpr(v, condCtx));
        if (!nums.length) unwritten("memoryMove: REMEMBER NUMBER without numbers");
        if (m.at !== undefined && m.at > 0 && nums.length === 1) {
          return [
            `local labels={${eff}:GetLabel()}`,
            `labels[${m.at + 1}]=${nums[0]}`,
            `${eff}:SetLabel(table.unpack(labels))`,
          ];
        }
        return [`${eff}:SetLabel(${nums.join(",")})`];
      }
      if (move.keptEffect) {
        return [`${eff}:SetLabelObject(${effectRefExpr(move.keptEffect, condCtx)})`];
      }
      if (!move.cards) unwritten("memoryMove: REMEMBER OBJECT without cards or keptEffect");
      const target = cardRefExpr(move.cards, condCtx);
      const isGrp = isGroupRef(move.cards, condCtx);
      if (move.adding) {
        return [isGrp ? `${eff}:GetLabelObject():Merge(${target})` : `${eff}:GetLabelObject():AddCard(${target})`];
      }
      if (!isGrp) return [`${eff}:SetLabelObject(${target})`];
      if (/^[a-zA-Z_]\w*$/.test(target)) {
        return [`${target}:KeepAlive()`, `${eff}:SetLabelObject(${target})`];
      }
      return [`local mg=${target}`, "mg:KeepAlive()", `${eff}:SetLabelObject(mg)`];
    }

    const code = flagCodeExpr(m.flag, script.dialect);
    const isPlayerFlag = move.seat !== undefined || move.player !== undefined;
    const until = move.until ?? (isPlayerFlag ? ["END_PHASE"] : ["LEAVES_FIELD_OR_FLIPS"]);
    const resetInfo = writeReset(until, move.times, { onCard: !isPlayerFlag, tp: "tp" });
    const propExpr = mask((move.flags ?? []).map((f) => constant("EFFECT_FLAG_", f)));
    const labelVal = move.numbers?.length ? valueExpr(move.numbers[0], condCtx) : undefined;
    const hasHint = Boolean(move.flags?.includes("CLIENT_HINT"));
    const descExpr = hasHint || move.description !== undefined ? script.description(move.description) : undefined;

    const emitRegisterCall = (recv: string, extraPrefix: string[], resetExpr: string, resetCountExpr: string) => {
      const allowDesc = !isPlayerFlag && Boolean(descExpr);
      const tailArgs = [
        resetExpr,
        propExpr,
        resetCountExpr,
        ...(allowDesc ? [labelVal ?? "0", descExpr!] : labelVal !== undefined ? [labelVal] : []),
      ];
      return `${recv}(${[...extraPrefix, code, ...tailArgs].join(",")})`;
    };

    const linesForReset = (recv: string, extraPrefix: string[]): string[] => {
      if (!resetInfo.expr && resetInfo.lines) {
        const sample = resetInfo.lines("DUMMY");
        const maskMatch = /SetReset\(([^,]+),2\)/.exec(sample[1] ?? "");
        const resetMask = maskMatch ? maskMatch[1] : "RESET_PHASE+PHASE_END+RESET_SELF_TURN";
        return [
          "local rct=Duel.GetTurnPlayer()==tp and 2 or 1",
          emitRegisterCall(recv, extraPrefix, resetMask, "rct"),
        ];
      }
      const resetExpr = resetInfo.expr ?? "0";
      const resetCount = String(resetInfo.count ?? move.times ?? 1);
      return [emitRegisterCall(recv, extraPrefix, resetExpr, resetCount)];
    };

    if (isPlayerFlag) {
      const p = move.seat !== undefined ? String(move.seat) : player(move.player!, "tp");
      return linesForReset("Duel.RegisterFlagEffect", [p]);
    }

    const cards = move.cards ?? { who: "THIS_CARD" };
    const target = cardRefExpr(cards, condCtx);
    if (isGroupRef(cards, condCtx)) {
      return [
        `for tc in aux.Next(${target}) do`,
        ...indent(linesForReset("tc:RegisterFlagEffect", [])),
        "end",
      ];
    }
    return linesForReset(`${target}:RegisterFlagEffect`, []);
  }

  unwritten(`memoryMove: unsupported move ${move.move}`);
}
