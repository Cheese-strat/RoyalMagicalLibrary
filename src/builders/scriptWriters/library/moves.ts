import type {
  CardFilter,
  CardSchema,
  EffectSchema,
  Move,
  MoveName,
  Need,
  Part,
  PickCount,
  Side,
} from "../../../lib/cardSchema.js";
import { and, atomic, hex, mask, or, Script, unwritten } from "./emit.js";
import {
  cardRefExpr,
  conditions,
  type ConditionContext,
  isGroupRef,
  player,
  valueExpr,
} from "./conditions.js";
import { writeTemporaryEffectLines } from "./effects.js";
import { expression, filterWithArgs, isAny } from "./filters.js";
import { constant, locations } from "./tables.js";

/**
 * Activated effect compilation: `SetCost`, `SetTarget` (including `chkc`, `chk==0`, `Duel.SelectTarget`, and
 * `Duel.SetOperationInfo`), `SetOperation` (`Part`/`Link` sequencing, chain relation guards, `NecroValleyFilter`,
 * hidden-zone `ConfirmCards`, and core YGOPro moves). Anything unhandled stops the card with `Unwritten`.
 */

export interface MoveContext {
  script: Script;
  card: CardSchema;
  effect: EffectSchema;
  refs: Record<string, string>;
  singleRefs: Set<string>;
  moveVars: Record<string, { moved?: string; result?: string }>;
  counted: Need[];
  /** Non-continuous Spell/Trap ACTIVATE excludes `e:GetHandler()` when picking on ONFIELD/SZONE. */
  excludeSelfOnField: boolean;
  /** True when cost pays by moving a monster out of tp's MZone before resolution Summons. */
  costFreesMzone: boolean;
  /** Event/chain variables in scope inside callbacks (`e,tp,eg,ep,ev,re,r,rp`). */
  inChain: boolean;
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
  excludeSelf: boolean;
  needsMzoneCheck: boolean;
  needsNecrovalley: boolean;
  zoneVar?: string;
  fromLegal?: boolean;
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
  TAKE_CONTROL: "HINTMSG_CONTROL",
  NEGATE_EFFECT: "HINTMSG_DISABLE",
  ATTACH: "HINTMSG_XMATERIAL",
  EQUIP: "HINTMSG_EQUIP",
  ADD_COUNTER: "HINTMSG_COUNTER",
  REMOVE_COUNTER: "HINTMSG_COUNTER",
  GIVE_EFFECT: "HINTMSG_FACEUP",
  REVEAL: "HINTMSG_CONFIRM",
};

const CATEGORY_BY_MOVE: Partial<Record<MoveName, string>> = {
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

/** Determines whether activating this card removes it from the field by rule unless Continuous/Field/Equip. */
export function excludesSelfOnField(card: CardSchema, effect: EffectSchema): boolean {
  if (effect.kind !== "ACTIVATE") return false;
  if (card.printed.kind === "SPELL") return !["CONTINUOUS", "FIELD", "EQUIP"].includes(card.printed.subType);
  if (card.printed.kind === "TRAP") return card.printed.subType !== "CONTINUOUS";
  return false;
}

/** Collects ordered `{ atLeast, of: { matching } }` Needs from `effect.requires`. */
export function collectCountedNeeds(effect: EffectSchema): Need[] {
  const out: Need[] = [];
  for (const cond of effect.requires ?? []) {
    if ("atLeast" in cond && "matching" in cond.of) out.push(cond.of.matching);
  }
  return out;
}

/** Builds an initial `MoveContext` for an activated effect. */
export function createMoveContext(script: Script, card: CardSchema, effect: EffectSchema): MoveContext {
  const costFreesMzone = Boolean(
    effect.cost?.some(
      (m) =>
        ["TRIBUTE", "TO_GRAVE", "BANISH", "TO_HAND", "TO_DECK"].includes(m.move) &&
        ((m.cards && "who" in m.cards && m.cards.who === "THIS_CARD" && effect.from?.includes("MZONE")) ||
          Boolean(m.from?.own?.includes("MZONE"))),
    ),
  );
  return {
    script,
    card,
    effect,
    refs: {},
    singleRefs: new Set(),
    moveVars: {},
    counted: collectCountedNeeds(effect),
    excludeSelfOnField: excludesSelfOnField(card, effect),
    costFreesMzone,
    inChain: true,
  };
}

function makeCondCtx(ctx: MoveContext, tp = "tp", refs?: Record<string, string>): ConditionContext {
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
    refs: refs ?? ctx.refs,
    singleRefs: ctx.singleRefs,
    counted: ctx.counted,
    moveVars: ctx.moveVars,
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

function usesOnField(from?: { own?: string[]; opponent?: string[] }): boolean {
  const locs = [...(from?.own ?? []), ...(from?.opponent ?? [])];
  return locs.some((p) => p === "ONFIELD" || p === "SZONE");
}

function usesGrave(from?: { own?: string[]; opponent?: string[] }): boolean {
  return [...(from?.own ?? []), ...(from?.opponent ?? [])].includes("GRAVE");
}

function isNecrovalleySensitiveMove(moveName: MoveName): boolean {
  return moveName === "TO_HAND" || moveName === "TO_DECK" || moveName === "TO_EXTRA_FACEUP" || moveName === "BANISH" || moveName === "SPECIAL_SUMMON";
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

function specialSummonAbleCode(move: Move): string {
  let s = "SPECIAL_SUMMON";
  const st = move.summonType?.[0];
  if (st && st !== "SPECIAL") {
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

function compiledFilter(
  filter: CardFilter,
  ctx: MoveContext,
  prefix: string,
  extraExcludeSelf: boolean,
  tp = "tp",
  refs?: Record<string, string>,
): { fn: string; exclude: string; args: string[]; cleaned: CardFilter } {
  const { notSelf, cleaned } = splitNotSelf(filter);
  const excSelf = notSelf || extraExcludeSelf;
  const { fn, args } = filterWithArgs(
    ctx.script,
    cleaned,
    {
      self: "e:GetHandler()",
      tp,
      dialect: ctx.script.dialect,
      script: ctx.script,
      effect: "e",
      refs: refs ?? ctx.refs,
      singleRefs: ctx.singleRefs,
      counted: ctx.counted,
    },
    prefix,
  );
  return { fn, exclude: excSelf ? "e:GetHandler()" : "nil", args, cleaned };
}

function wrapNecrovalley(fn: string, script: Script): string {
  const helper = script.dialect.auxHelper("aux.NecroValleyFilter") ?? "aux.NecroValleyFilter";
  return fn === "nil" ? `${helper}()` : `${helper}(${fn})`;
}

/** Emits a Special Summon filter supporting linked zones when `move.zones` includes `"LINKED"`. */
function specialSummonZoneFilter(
  move: Move,
  ctx: MoveContext,
  isCost: boolean,
  targetable: boolean,
  prefix: string,
): { fn: string; args: string[]; exclude: string; zoneDecl?: string; zoneArg?: string; cleaned: CardFilter } {
  if (move.zones?.length) {
    if (move.zones.length !== 1 || move.zones[0] !== "LINKED") unwritten(`moves: SPECIAL_SUMMON to zones ${move.zones.join(",")}`);
    if (move.player === "BOTH" || move.player === "OPPONENT") unwritten("moves: SPECIAL_SUMMON LINKED to opponent or both");
    const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
    const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
    const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
    const sumtype = move.summonType?.[0] ? constant("SUMMON_TYPE_", move.summonType[0]) : "0";
    const baseFilter: CardFilter = move.card ? { ...move.card } : {};
    if (targetable) baseFilter.able = [...(baseFilter.able ?? []), "TARGET"];
    const { notSelf, cleaned } = splitNotSelf(baseFilter);
    const { args } = filterWithArgs(
      ctx.script,
      cleaned,
      { self: "e:GetHandler()", tp: "tp", effect: "e", script: ctx.script },
      prefix,
    );
    const bodyExpr = expression(cleaned, { card: "c", self: "e:GetHandler()", tp: "tp", effect: "e", script: ctx.script });
    const ssCall = `c:IsCanBeSpecialSummoned(e,${sumtype},tp,${nocheck},${nolimit},${pos},tp,zone)`;
    const full = bodyExpr === "true" ? ssCall : `${bodyExpr} and ${ssCall}`;
    const baseVars = args.includes("e") ? args : ["e", ...args];
    const vars = baseVars.includes("tp") ? baseVars : [...baseVars.slice(0, 1), "tp", ...baseVars.slice(1)];
    const fn = ctx.script.fn(prefix, `c,${vars.join(",")},zone`, [`return ${full}`]);
    return {
      fn,
      args: [...vars, "zone"],
      exclude: notSelf ? "e:GetHandler()" : "nil",
      zoneDecl: "local zone=Duel.GetLinkedZone(tp)",
      zoneArg: "zone",
      cleaned: baseFilter,
    };
  }
  const fullFilter = effectiveMoveFilter(move, isCost, targetable);
  const { fn, exclude, args, cleaned } = compiledFilter(fullFilter, ctx, prefix, false);
  return { fn, args, exclude, cleaned };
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
    "requires",
  ]);
  for (const k of Object.keys(move)) {
    if (!allowedBase.has(k) && (move as unknown as Record<string, unknown>)[k] !== undefined) {
      unwritten(`moves: ${move.move} with ${k}`);
    }
  }
  if (move.by && move.by !== "OWN" && move.move !== "DISCARD") unwritten(`moves: ${move.move} picked by ${move.by}`);
  if (move.cards && "token" in move.cards) unwritten("moves: Token Summon (Job 4)");
  if (move.cards && "happened" in move.cards) unwritten("moves: global happened group (Job 5)");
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
/** Synthesizes the `chk==0` legality expression and execution lines for a `cost` move. */
function compileCostMove(move: Move, ctx: MoveContext): { check: string; exec: string[]; preDecls?: string[] } {
  validateUnsupportedMoveFields(move, true);
  if (move.requires?.length) unwritten("cost: move with requires");
  const condCtx = makeCondCtx(ctx);
  const mvNeedsFreeZone = ctx.costFreesMzone && Boolean(move.from?.own?.includes("MZONE"));

  switch (move.move) {
    case "DETACH": {
      const { min, max } = boundsExpr(move.count, condCtx);
      const owner = move.cards && !("ref" in move.cards) ? cardRefExpr(move.cards, condCtx) : "e:GetHandler()";
      return {
        check: `${owner}:CheckRemoveOverlayCard(tp,${min},REASON_COST)`,
        exec: [`${owner}:RemoveOverlayCard(tp,${min},${max},REASON_COST)`],
      };
    }
    case "PAY_LP": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("cost: PAY_LP without amount");
      const checkAmt = typeof move.amount === "number" ? amt : `math.max(1,${amt})`;
      return {
        check: `Duel.CheckLPCost(${p},${checkAmt})`,
        exec: [`Duel.PayLPCost(${p},${amt})`],
      };
    }
    case "REMOVE_COUNTER": {
      if (!move.counter) unwritten("cost: REMOVE_COUNTER without counter");
      const ctr = /^(0x|\d+)/i.test(move.counter) ? move.counter : constant("COUNTER_", move.counter);
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      const target = move.cards && !("ref" in move.cards) ? cardRefExpr(move.cards, condCtx) : "e:GetHandler()";
      return {
        check: `${target}:IsCanRemoveCounter(tp,${ctr},${amt},REASON_COST)`,
        exec: [`${target}:RemoveCounter(tp,${ctr},${amt},REASON_COST)`],
      };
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
            exec: [`Duel.SendtoGrave(${self},REASON_COST+REASON_DISCARD)`],
          };
        }
        if (move.move === "TO_GRAVE") {
          return {
            check: `${self}:IsAbleToGraveAsCost()`,
            exec: [`Duel.SendtoGrave(${self},REASON_COST)`],
          };
        }
        if (move.move === "BANISH") {
          const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
          const check = pos === "POS_FACEDOWN" ? `${self}:IsAbleToRemoveAsCost(tp,POS_FACEDOWN)` : `${self}:IsAbleToRemoveAsCost()`;
          return { check, exec: [`Duel.Remove(${self},${pos},REASON_COST)`] };
        }
        if (move.move === "TO_HAND") {
          return { check: `${self}:IsAbleToHandAsCost()`, exec: [`Duel.SendtoHand(${self},nil,REASON_COST)`] };
        }
        if (move.move === "TO_DECK") {
          return {
            check: `${self}:IsAbleToDeckAsCost()`,
            exec: [`Duel.SendtoDeck(${self},nil,SEQ_DECKSHUFFLE,REASON_COST)`],
          };
        }
        if (move.move === "TRIBUTE") {
          return { check: `${self}:IsReleasable()`, exec: [`Duel.Release(${self},REASON_COST)`] };
        }
        return { check: `not ${self}:IsPublic()`, exec: [`Duel.ConfirmCards(1-tp,${self})`] };
      }
      if (move.pick === "CHOSEN" && move.from) {
        const filter =
          move.move === "REVEAL"
            ? { ...(move.card ?? {}), none: [...(move.card?.none ?? []), { states: ["REVEALED"] }] }
            : effectiveMoveFilter(move, true, false, mvNeedsFreeZone);
        const { fn, exclude, args } = compiledFilter(filter, ctx, "costfilter", false);
        const own = locations(move.from.own);
        const oppo = locations(move.from.opponent);
        const { min, max } = boundsExpr(move.count, condCtx);
        const trail = args.length ? `,${args.join(",")}` : "";
        const check = `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},${min},${exclude}${trail})`;
        const hint = HINTMSG_BY_MOVE[move.move] ?? "HINTMSG_TOGRAVE";
        const refName = move.cards && "ref" in move.cards ? move.cards.ref : undefined;

        if (move.move === "DISCARD" && own === "LOCATION_HAND" && oppo === "0") {
          if (refName && isRefUsedLater(ctx.effect, refName)) unwritten("cost: discard ref remembered later");
          return {
            check,
            exec: [`Duel.DiscardHand(tp,${fn},${min},${max},REASON_COST+REASON_DISCARD,${exclude}${trail})`],
          };
        }
        const gVar = "g";
        const exec: string[] = [
          `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
          `local ${gVar}=Duel.SelectMatchingCard(tp,${fn},tp,${own},${oppo},${min},${max},${exclude}${trail})`,
        ];
        if (refName) ctx.refs[refName] = gVar;
        if (move.move === "DISCARD") exec.push(`Duel.SendtoGrave(${gVar},REASON_COST+REASON_DISCARD)`);
        else if (move.move === "TO_GRAVE") exec.push(`Duel.SendtoGrave(${gVar},REASON_COST)`);
        else if (move.move === "BANISH") {
          const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
          exec.push(`Duel.Remove(${gVar},${pos},REASON_COST)`);
        } else if (move.move === "TO_HAND") {
          exec.push(`Duel.SendtoHand(${gVar},nil,REASON_COST)`);
          if ((move.from.own ?? []).includes("DECK") || (move.from.opponent ?? []).includes("DECK")) {
            exec.push(`Duel.ConfirmCards(1-tp,${gVar})`);
          }
        } else if (move.move === "TO_DECK") {
          const seq = deckPlaceSeq(move.deckPlace);
          exec.push(`Duel.SendtoDeck(${gVar},nil,${seq},REASON_COST)`);
        } else if (move.move === "TRIBUTE") {
          exec.push(`Duel.Release(${gVar},REASON_COST)`);
        } else {
          exec.push(`Duel.ConfirmCards(1-tp,${gVar})`);
        }
        return { check, exec };
      }
      return unwritten(`cost: ${move.move} with pick ${move.pick}`);
    }
    default:
      return unwritten(`cost: move ${move.move}`);
  }
}

/** Writes `s.cost(e,tp,eg,ep,ev,re,r,rp,chk)` or returns `aux.bfgcost`, or `undefined` when an effect has no cost. */
export function writeCost(ctx: MoveContext): string | undefined {
  const costMoves = ctx.effect.cost ?? [];
  const costChecks = ctx.effect.costChecks ?? [];
  if (!costMoves.length && !costChecks.length) return undefined;

  if (
    costMoves.length === 1 &&
    !costChecks.length &&
    costMoves[0].move === "BANISH" &&
    (costMoves[0].pick === "THIS_CARD" ||
      (costMoves[0].cards && "who" in costMoves[0].cards && costMoves[0].cards.who === "THIS_CARD")) &&
    (!costMoves[0].position?.length || costMoves[0].position[0] === "FACEUP") &&
    ctx.effect.from?.length === 1 &&
    ctx.effect.from[0] === "GRAVE"
  ) {
    const helper = ctx.script.dialect.auxHelper("aux.bfgcost");
    if (helper) return helper;
  }

  const checks: string[] = [];
  if (costChecks.length) checks.push(conditions(costChecks, makeCondCtx(ctx)));
  const execLines: string[] = [];
  for (const m of costMoves) {
    const compiled = compileCostMove(m, ctx);
    checks.push(compiled.check);
    execLines.push(...compiled.exec);
  }
  const body = [`if chk==0 then return ${and(checks)} end`, ...execLines];
  return ctx.script.fn("cost", "e,tp,eg,ep,ev,re,r,rp,chk", body);
}

/** Collects `pick === "TARGETED"` target definitions from `effect.does`. */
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
      const single = singleCount(move.count);
      const { min, max } = boundsExpr(move.count, condCtx);
      const excludeSelf = ctx.excludeSelfOnField && usesOnField(move.from);
      const needsMzoneCheck =
        move.move === "SPECIAL_SUMMON" && !ctx.costFreesMzone && move.player !== "OPPONENT" && move.player !== "BOTH";
      const needsNecrovalley = isNecrovalleySensitiveMove(move.move) && usesGrave(move.from);
      const filter =
        move.move === "SPECIAL_SUMMON" && move.zones?.length
          ? specialSummonZoneFilter(move, ctx, false, true, "tgfilter").cleaned
          : effectiveMoveFilter(move, false, true);
      found.push({
        move,
        refName,
        single,
        min,
        max,
        filter,
        fromOwn: locations(move.from.own),
        fromOppo: locations(move.from.opponent),
        excludeSelf,
        needsMzoneCheck,
        needsNecrovalley,
        zoneVar: move.move === "SPECIAL_SUMMON" && move.zones?.includes("LINKED") ? "zone" : undefined,
      });
    }
  }
  if (found.length > 1) unwritten("target: multiple distinct TARGETED picks");
  if (!found.length && ctx.effect.targets) {
    // Some effects (e.g., Brinegir) declare the targetable selection in `effect.legal` while `does` reads `{ ref: "TARGET" }`
    const legalTargets = (ctx.effect.legal ?? []).filter(
      (c): c is { atLeast: number; of: { matching: Need } } => "atLeast" in c && "matching" in c.of && c.of.matching.targetable,
    );
    if (legalTargets.length === 1) {
      const need = legalTargets[0].of.matching;
      if (need.count !== legalTargets[0].atLeast) unwritten("target: legal targetable count mismatch");
      const synthMove: Move = {
        move: "REVEAL",
        pick: "TARGETED",
        cards: { ref: "TARGET" },
        count: { min: need.count, max: need.count },
        from: need.from,
        card: need.card,
      };
      const excludeSelf = ctx.excludeSelfOnField && usesOnField(need.from);
      const targetFilter: CardFilter = { ...(need.card ?? {}), able: [...(need.card?.able ?? []), "TARGET"] };
      found.push({
        move: synthMove,
        refName: "TARGET",
        single: need.count === 1,
        min: String(need.count),
        max: String(need.count),
        filter: targetFilter,
        fromOwn: locations(need.from.own),
        fromOppo: locations(need.from.opponent),
        excludeSelf,
        needsMzoneCheck: false,
        needsNecrovalley: false,
        fromLegal: true,
      });
    }
  }
  return found;
}

function deckPlaceSeq(deckPlace?: string[]): string {
  if (!deckPlace?.length) return "SEQ_DECKSHUFFLE";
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

function chkcCondition(spec: TargetSpec, ctx: MoveContext): string {
  const parts: string[] = [];
  if (spec.fromOwn !== "0" && spec.fromOppo === "0") parts.push("chkc:IsControler(tp)");
  else if (spec.fromOwn === "0" && spec.fromOppo !== "0") parts.push("chkc:IsControler(1-tp)");
  const unionLoc = locations([...(spec.move.from?.own ?? []), ...(spec.move.from?.opponent ?? [])]);
  parts.push(`chkc:IsLocation(${unionLoc})`);
  if (spec.excludeSelf || spec.filter.states?.includes("NOT_SELF")) parts.push("chkc~=e:GetHandler()");
  const { cleaned } = splitNotSelf(spec.filter);
  const expr = expression(cleaned, {
    card: "chkc",
    self: "e:GetHandler()",
    tp: "tp",
    dialect: ctx.script.dialect,
    script: ctx.script,
    effect: "e",
    refs: ctx.refs,
    singleRefs: ctx.singleRefs,
    counted: ctx.counted,
  });
  if (expr !== "true") parts.push(expr);
  return and(parts);
}

/** Synthesizes `Duel.SetOperationInfo(...)` lines from `effect.declares` or `effect.does`. */
export function writeOpInfo(ctx: MoveContext, targetVar?: string, targetMin?: string): string[] {
  const condCtx = makeCondCtx(ctx);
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

  for (const part of ctx.effect.does ?? []) {
    for (const move of part.moves ?? []) {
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
        const p = move.player ? player(move.player, "tp") : "tp";
        const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
        addLine(cat, `Duel.SetOperationInfo(0,${cat},nil,0,${p},${amt})`);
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
        const p = own.length && !oppo.length ? "tp" : !own.length && oppo.length ? "1-tp" : "PLAYER_ALL";
        const min = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        addLine(cat, `Duel.SetOperationInfo(0,${cat},nil,${min},${p},${locs})`);
      } else {
        addLine(cat, `Duel.SetOperationInfo(0,${cat},nil,1,0,0)`);
      }
    }
  }
  return lines;
}

/** Synthesizes the `chk==0` legality condition for a non-targeted first-part move when `effect.legal` is omitted. */
function synthesizeMoveCheck(move: Move, ctx: MoveContext): { check: string; preDecls?: string[] } {
  const condCtx = makeCondCtx(ctx);
  if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
    const c = "e:GetHandler()";
    switch (move.move) {
      case "SPECIAL_SUMMON": {
        const able = specialSummonAbleCode(move);
        const { args } = (() => {
          const res = filterWithArgs(ctx.script, { able: [able] }, { tp: "tp", effect: "e", script: ctx.script }, "dummy");
          void res;
          return { args: [] };
        })();
        void args;
        const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
        const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
        const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
        const sumtype = move.summonType?.[0] ? constant("SUMMON_TYPE_", move.summonType[0]) : "0";
        const p = move.player === "OPPONENT" ? "1-tp" : "tp";
        const mzoneChk = ctx.costFreesMzone || p !== "tp" ? [] : [`Duel.GetLocationCount(tp,LOCATION_MZONE)>0`];
        return {
          check: and([...mzoneChk, `${c}:IsCanBeSpecialSummoned(e,${sumtype},tp,${nocheck},${nolimit},${pos},${p})`]),
        };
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
      default:
        return { check: "true" };
    }
  }

  if (move.move === "TO_GRAVE" && (move.pick === "DECK_TOP" || (move.cards && "deckTop" in move.cards))) {
    const dt = move.cards && "deckTop" in move.cards ? move.cards.deckTop : undefined;
    const p = dt?.player ? player(dt.player, "tp") : move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
    const amt = dt?.count !== undefined ? valueExpr(dt.count, condCtx) : move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
    return { check: `Duel.IsPlayerCanDiscardDeck(${p},${amt})` };
  }

  if (move.pick === "CHOSEN" || move.pick === "ALL") {
    if (!move.from) return { check: "true" };
    const own = locations(move.from.own);
    const oppo = locations(move.from.opponent);
    const min = move.count === "ALL" ? "1" : boundsExpr(move.count, condCtx).min;
    const excSelf = ctx.excludeSelfOnField && usesOnField(move.from);
    if (move.move === "SPECIAL_SUMMON") {
      const z = specialSummonZoneFilter(move, ctx, false, false, "spfilter");
      const trail = z.args.length ? `,${z.args.join(",")}` : "";
      const freeMzone =
        ctx.costFreesMzone || move.player === "OPPONENT" || move.player === "BOTH"
          ? []
          : z.zoneArg
            ? [`Duel.GetLocationCount(tp,LOCATION_MZONE,tp,LOCATION_REASON_TOFIELD,zone)>0`]
            : move.from.own?.length && move.from.own.every((p) => p === "EXTRA")
              ? [`Duel.GetLocationCountFromEx(tp,tp,nil,TYPE_PENDULUM)>0`]
              : [`Duel.GetLocationCount(tp,LOCATION_MZONE)>=${min}`];
      const preDecls = z.zoneDecl ? [z.zoneDecl, `if ${z.zoneArg}==0 then return false end`] : undefined;
      return {
        check: and([...freeMzone, `Duel.IsExistingMatchingCard(${z.fn},tp,${own},${oppo},${min},${z.exclude}${trail})`]),
        preDecls,
      };
    }
    const { fn, exclude, args } = compiledFilter(effectiveMoveFilter(move, false, false), ctx, "filter", excSelf);
    const trail = args.length ? `,${args.join(",")}` : "";
    return { check: `Duel.IsExistingMatchingCard(${fn},tp,${own},${oppo},${min},${exclude}${trail})` };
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
  if (move.move === "TO_GRAVE" && move.pick === "RANDOM" && move.player === "OPPONENT") {
    const ct = move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
    return { check: `Duel.GetFieldGroupCount(1-tp,LOCATION_HAND,0)>=${ct}` };
  }
  return { check: "true" };
}

/**
 * Generates `s.target(e,tp,eg,ep,ev,re,r,rp,chk[,chkc])` (including `SetOperationInfo`). Returns `undefined` only
 * when no `targets`, no `legal`, no checks, and no `SetOperationInfo` are needed.
 */
export function writeTarget(ctx: MoveContext): string | undefined {
  const targets = findTargets(ctx);
  if (ctx.effect.targets && !targets.length && !ctx.effect.legal?.length) {
    unwritten("target: effect marks targets=true without TARGETED move or legal condition");
  }

  const body: string[] = [];
  const condCtx = makeCondCtx(ctx);
  let targetVar: string | undefined;
  let targetMin: string | undefined;

  if (targets.length === 1) {
    const spec = targets[0];
    if (spec.zoneVar) body.push("local zone=Duel.GetLinkedZone(tp)");
    const chkc = chkcCondition(spec, ctx);
    body.push(`if chkc then return ${chkc} end`);

    const chkParts: string[] = [];
    const preDecls: string[] = [];
    const extraLegal = spec.fromLegal
      ? (ctx.effect.legal ?? []).filter((c) => !("atLeast" in c && "matching" in c.of && c.of.matching.targetable))
      : (ctx.effect.legal ?? []);
    if (extraLegal.length) chkParts.push(conditions(extraLegal, condCtx));
    const ssInfo = spec.zoneVar
      ? specialSummonZoneFilter(spec.move, ctx, false, true, "spfilter")
      : (() => {
          const res = compiledFilter(spec.filter, ctx, "tgfilter", spec.excludeSelf);
          return { fn: res.fn, args: res.args, exclude: res.exclude, zoneDecl: undefined, zoneArg: undefined, cleaned: res.cleaned };
        })();
    if (spec.zoneVar) preDecls.push("if zone==0 then return false end");
    if (spec.needsMzoneCheck) {
      chkParts.push(
        spec.zoneVar
          ? "Duel.GetLocationCount(tp,LOCATION_MZONE,tp,LOCATION_REASON_TOFIELD,zone)>0"
          : `Duel.GetLocationCount(tp,LOCATION_MZONE)>=${spec.min}`,
      );
    }
    const trail = ssInfo.args.length ? `,${ssInfo.args.join(",")}` : "";
    chkParts.push(`Duel.IsExistingTarget(${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${spec.min},${ssInfo.exclude}${trail})`);
    if (ctx.effect.mandatory && (ctx.effect.kind === "FLIP" || ctx.effect.kind === "TRIGGER" || ctx.effect.kind === "QUICK")) {
      body.push("if chk==0 then return true end");
      if (preDecls.length) body.push(...preDecls);
      const hint = HINTMSG_BY_MOVE[spec.move.move] ?? "HINTMSG_TARGET";
      body.push(`if ${and(chkParts)} then`);
      body.push(`\tDuel.Hint(HINT_SELECTMSG,tp,${hint})`);
      body.push(`\tlocal g=Duel.SelectTarget(tp,${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${spec.min},${spec.max},${ssInfo.exclude}${trail})`);
      const infoLines = writeOpInfo(ctx, "g", spec.min);
      for (const l of infoLines) body.push(`\t${l}`);
      body.push("end");
      return ctx.script.fn("target", "e,tp,eg,ep,ev,re,r,rp,chk,chkc", body);
    }
    if (preDecls.length) body.push(...preDecls);
    body.push(`if chk==0 then return ${and(chkParts)} end`);

    const hint = HINTMSG_BY_MOVE[spec.move.move] ?? "HINTMSG_TARGET";
    body.push(`Duel.Hint(HINT_SELECTMSG,tp,${hint})`);
    body.push(`local g=Duel.SelectTarget(tp,${ssInfo.fn},tp,${spec.fromOwn},${spec.fromOppo},${spec.min},${spec.max},${ssInfo.exclude}${trail})`);
    targetVar = "g";
    targetMin = spec.min;
  } else {
    const chkParts: string[] = [];
    const preDecls: string[] = [];
    if (ctx.effect.legal?.length) chkParts.push(conditions(ctx.effect.legal, condCtx));
    else {
      const firstPart = ctx.effect.does?.[0];
      if (firstPart && !firstPart.optional && !firstPart.requires?.length) {
        for (const m of firstPart.moves ?? []) {
          const syn = synthesizeMoveCheck(m, ctx);
          if (syn.preDecls) preDecls.push(...syn.preDecls);
          if (syn.check !== "true") chkParts.push(syn.check);
        }
      }
    }
    if (preDecls.length) body.push(...preDecls);
    body.push(`if chk==0 then return ${and(chkParts)} end`);
  }

  const infoLines = writeOpInfo(ctx, targetVar, targetMin);
  body.push(...infoLines);

  if (!targets.length && !ctx.effect.legal?.length && infoLines.length === 0 && body.length === 1 && body[0] === "if chk==0 then return true end") {
    return undefined;
  }

  const params = ctx.effect.targets ? "e,tp,eg,ep,ev,re,r,rp,chk,chkc" : "e,tp,eg,ep,ev,re,r,rp,chk";
  return ctx.script.fn("target", params, body);
}

/** Compiles a single non-cost Move into Lua statements and returns emitted count variable expression if needed by THEN/AND_IF_YOU_DO. */
export function writeCoreMove(
  move: Move,
  ctx: MoveContext,
  options: { targetVar?: string; singleTarget?: boolean; selfMovedInPart?: boolean } = {},
): { lines: string[]; resultExpr?: string } {
  validateUnsupportedMoveFields(move, false);
  const condCtx = makeCondCtx(ctx);
  const lines: string[] = [];
  if (move.requires?.length) {
    const inner = writeCoreMove({ ...move, requires: undefined }, ctx, options);
    lines.push(`if ${conditions(move.requires, condCtx)} then`, ...inner.lines.map((l) => `\t${l}`), "end");
    return { lines };
  }

  const resolveSubject = (): { expr: string; isGroup: boolean; guard?: string; preLines: string[] } => {
    const pre: string[] = [];
    if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
      const guard =
        options.selfMovedInPart && move.move === "GIVE_EFFECT"
          ? "e:GetHandler():IsLocation(LOCATION_ONFIELD)"
          : "e:GetHandler():IsRelateToEffect(e)";
      return { expr: "e:GetHandler()", isGroup: false, guard, preLines: pre };
    }
    if (move.pick === "TARGETED") {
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
      const excSelf = ctx.excludeSelfOnField && usesOnField(move.from);
      const necro = isNecrovalleySensitiveMove(move.move) && usesGrave(move.from);
      let fn: string;
      let exclude: string;
      let args: string[];
      if (move.move === "SPECIAL_SUMMON" && move.zones?.length) {
        const z = specialSummonZoneFilter(move, ctx, false, false, "spfilter");
        if (z.zoneDecl) pre.push(z.zoneDecl);
        fn = z.fn;
        exclude = z.exclude;
        args = z.args;
      } else {
        const res = compiledFilter(effectiveMoveFilter(move, false, false), ctx, "filter", excSelf);
        fn = res.fn;
        exclude = res.exclude;
        args = res.args;
      }
      if (necro) fn = wrapNecrovalley(fn, ctx.script);
      const trail = args.length ? `,${args.join(",")}` : "";
      const gVar = move.pick === "ALL" ? "sg" : "g";
      if (move.pick === "ALL") {
        pre.push(`local ${gVar}=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail})`);
      } else {
        const { min, max } = boundsExpr(move.count, condCtx);
        const hint = HINTMSG_BY_MOVE[move.move] ?? "HINTMSG_TARGET";
        pre.push(`Duel.Hint(HINT_SELECTMSG,tp,${hint})`);
        pre.push(`local ${gVar}=Duel.SelectMatchingCard(tp,${fn},tp,${own},${oppo},${min},${max},${exclude}${trail})`);
      }
      if (move.cards && "ref" in move.cards) ctx.refs[move.cards.ref] = gVar;
      return { expr: gVar, isGroup: true, guard: `#${gVar}>0`, preLines: pre };
    }
    if (move.pick === "RANDOM") {
      if (!move.from) unwritten("moves: RANDOM without from");
      const own = locations(move.from.own);
      const oppo = locations(move.from.opponent);
      const { fn, exclude, args } = compiledFilter(effectiveMoveFilter(move, false, false), ctx, "filter", false);
      const { min } = boundsExpr(move.count, condCtx);
      const trail = args.length ? `,${args.join(",")}` : "";
      pre.push(`local g=Duel.GetMatchingGroup(${fn},tp,${own},${oppo},${exclude}${trail}):RandomSelect(tp,${min})`);
      return { expr: "g", isGroup: true, guard: `#g>0`, preLines: pre };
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
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      lines.push(`Duel.Draw(${p},${amt},REASON_EFFECT)`);
      return { lines, resultExpr: `Duel.Draw(${p},${amt},REASON_EFFECT)>0` };
    }
    case "DAMAGE": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("moves: DAMAGE without amount");
      lines.push(`Duel.Damage(${p},${amt},REASON_EFFECT)`);
      return { lines, resultExpr: `Duel.Damage(${p},${amt},REASON_EFFECT)>0` };
    }
    case "GAIN_LP": {
      const p = move.player ? player(move.player, "tp") : "tp";
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : unwritten("moves: GAIN_LP without amount");
      lines.push(`Duel.Recover(${p},${amt},REASON_EFFECT)`);
      return { lines, resultExpr: `Duel.Recover(${p},${amt},REASON_EFFECT)>0` };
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
    case "NEGATE_EFFECT": {
      if (move.cards && "who" in move.cards && move.cards.who.includes("CHAIN_LINK")) {
        const linkEv = move.cards.who === "PREVIOUS_CHAIN_LINK" ? "ev-1" : "ev";
        lines.push(`Duel.NegateEffect(${linkEv})`);
        return { lines };
      }
      return {
        lines: withSubject(({ expr }) => {
          const reset = move.until?.length ? compileReset(move.until, move.times) : "RESET_EVENT+RESETS_STANDARD";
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
      const rsn = move.reasons?.includes("REPLACE") ? "REASON_EFFECT+REASON_REPLACE" : "REASON_EFFECT";
      withSubject(({ expr }) => [`Duel.Destroy(${expr},${rsn})`]);
      return { lines };
    }
    case "TO_GRAVE": {
      if ((move.cards && "deckTop" in move.cards) || move.pick === "DECK_TOP") {
        const dt = move.cards && "deckTop" in move.cards ? move.cards.deckTop : undefined;
        const p = dt?.player ? player(dt.player, "tp") : move.from?.opponent?.includes("DECK") && !move.from?.own?.includes("DECK") ? "1-tp" : "tp";
        const amt = dt?.count !== undefined ? valueExpr(dt.count, condCtx) : move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(`Duel.DiscardDeck(${p},${amt},REASON_EFFECT)`);
        return { lines };
      }
      if (move.pick === "RANDOM" && move.player === "OPPONENT") {
        const min = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(
          `local g=Duel.GetFieldGroup(1-tp,LOCATION_HAND,0):RandomSelect(tp,${min})`,
          "if #g>0 then Duel.SendtoGrave(g,REASON_EFFECT+REASON_DISCARD) end",
        );
        return { lines };
      }
      const rsn = move.reasons?.includes("DISCARD") ? "REASON_EFFECT+REASON_DISCARD" : "REASON_EFFECT";
      withSubject(({ expr }) => [`Duel.SendtoGrave(${expr},${rsn})`]);
      return { lines };
    }
    case "TO_HAND": {
      const p = move.player ? player(move.player, "tp") : "nil";
      const confirm =
        move.pick !== "TARGETED" && (!move.from || usesGrave(move.from) || (move.from.own ?? []).includes("DECK") || (move.from.opponent ?? []).includes("DECK"));
      withSubject(({ expr }) => [
        `Duel.SendtoHand(${expr},${p},REASON_EFFECT)`,
        ...(confirm ? [`Duel.ConfirmCards(1-${p === "nil" ? "tp" : p},${expr})`] : []),
      ]);
      return { lines };
    }
    case "TO_DECK": {
      const p = move.player ? player(move.player, "tp") : "nil";
      const seq = deckPlaceSeq(move.deckPlace);
      withSubject(({ expr }) => [`Duel.SendtoDeck(${expr},${p},${seq},REASON_EFFECT)`]);
      return { lines };
    }
    case "TO_EXTRA_FACEUP": {
      const p = move.player ? player(move.player, "tp") : "nil";
      withSubject(({ expr }) => [`Duel.SendtoExtraP(${expr},${p},REASON_EFFECT)`]);
      return { lines };
    }
    case "BANISH": {
      if (move.until?.length) unwritten("moves: temporary BANISH until");
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      const doneBy = move.doneBy ? `,${player(move.doneBy, "tp")}` : "";
      withSubject(({ expr }) => [`Duel.Remove(${expr},${pos},REASON_EFFECT${doneBy})`]);
      return { lines };
    }
    case "DISCARD": {
      if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
        withSubject(({ expr }) => [`Duel.SendtoGrave(${expr},REASON_EFFECT+REASON_DISCARD)`]);
        return { lines };
      }
      if (move.pick === "RANDOM") {
        const p = player(move.player ?? move.by ?? "OPPONENT", "tp");
        const min = move.count && move.count !== "ALL" ? boundsExpr(move.count, condCtx).min : "1";
        lines.push(
          `local g=Duel.GetFieldGroup(${p},LOCATION_HAND,0):RandomSelect(tp,${min})`,
          "if #g>0 then Duel.SendtoGrave(g,REASON_EFFECT+REASON_DISCARD) end",
        );
        return { lines };
      }
      const p = player(move.by ?? move.player ?? "OWN", "tp");
      const { fn, exclude, args } = compiledFilter(effectiveMoveFilter(move, false, false), ctx, "disfilter", false);
      const { min, max } = boundsExpr(move.count, condCtx);
      const trail = args.length ? `,${args.join(",")}` : "";
      lines.push(`Duel.DiscardHand(${p},${fn},${min},${max},REASON_EFFECT+REASON_DISCARD,${exclude}${trail})`);
      return { lines };
    }
    case "TRIBUTE":
      withSubject(({ expr }) => [`Duel.Release(${expr},REASON_EFFECT)`]);
      return { lines };
    case "SPECIAL_SUMMON": {
      if (move.together) unwritten("moves: SPECIAL_SUMMON together (Step/Complete)");
      if (move.player === "BOTH") unwritten("moves: SPECIAL_SUMMON to both fields");
      if (move.zones?.length && (move.zones.length !== 1 || move.zones[0] !== "LINKED")) {
        unwritten(`moves: SPECIAL_SUMMON to zones ${move.zones.join(",")}`);
      }
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      const sumtype = move.summonType?.[0] ? constant("SUMMON_TYPE_", move.summonType[0]) : "0";
      const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
      const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";
      const sumP = move.by ? player(move.by, "tp") : "tp";
      const targetP = move.player ? player(move.player, "tp") : sumP;
      const linked = move.zones?.includes("LINKED");
      withSubject(({ expr }) => {
        if (linked && move.pick === "TARGETED") {
          return [
            "local zone=Duel.GetLinkedZone(tp)",
            `if zone~=0 then Duel.SpecialSummon(${expr},${sumtype},${sumP},${targetP},${nocheck},${nolimit},${pos},zone) end`,
          ];
        }
        return [
          `Duel.SpecialSummon(${expr},${sumtype},${sumP},${targetP},${nocheck},${nolimit},${pos}${linked ? ",zone" : ""})`,
        ];
      });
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
      withSubject(({ expr }) => [`Duel.Equip(tp,${expr},${to})`]);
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
      const untilArgs = move.until?.length
        ? (() => {
            if (move.until.length === 1 && move.until[0] === "END_PHASE") return `,PHASE_END,${move.times ?? 1}`;
            return unwritten(`moves: TAKE_CONTROL until ${move.until.join(",")}`);
          })()
        : "";
      withSubject(({ expr }) => [`Duel.GetControl(${expr},${p}${untilArgs})`]);
      return { lines };
    }
    case "ADD_COUNTER": {
      if (!move.counter) unwritten("moves: ADD_COUNTER without counter");
      const ctr = /^(0x|\d+)/i.test(move.counter) ? move.counter : constant("COUNTER_", move.counter);
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      withSubject(({ expr }) => [`${expr}:AddCounter(${ctr},${amt})`]);
      return { lines };
    }
    case "REMOVE_COUNTER": {
      if (!move.counter) unwritten("moves: REMOVE_COUNTER without counter");
      const ctr = /^(0x|\d+)/i.test(move.counter) ? move.counter : constant("COUNTER_", move.counter);
      const amt = move.amount !== undefined ? valueExpr(move.amount, condCtx) : "1";
      withSubject(({ expr }) => [`${expr}:RemoveCounter(tp,${ctr},${amt},REASON_EFFECT)`]);
      return { lines };
    }
    case "GIVE_EFFECT": {
      if (!move.effect) unwritten("moves: GIVE_EFFECT without effect schema");
      const reset = move.until?.length ? compileReset(move.until, move.times) : undefined;
      const effSpec = move.effect;
      const needsDisableChain =
        effSpec.applies?.some((a) => a.effect === "DISABLE_EFFECT") ?? false;
      withSubject(({ expr, isGroup }) => {
        if (isGroup) {
          const itemLines = [
            ...(needsDisableChain ? [`Duel.NegateRelatedChain(sc,RESET_TURN_SET)`] : []),
            ...writeTemporaryEffectLines(ctx.script, ctx.card, "e:GetHandler()", "sc", effSpec, reset, undefined, ctx.refs, ctx.singleRefs),
          ];
          return ["for sc in aux.Next(" + expr + ") do", ...itemLines.map((l) => `\t${l}`), "end"];
        }
        return [
          ...(needsDisableChain ? [`Duel.NegateRelatedChain(${expr},RESET_TURN_SET)`] : []),
          ...writeTemporaryEffectLines(ctx.script, ctx.card, "e:GetHandler()", expr, effSpec, reset, undefined, ctx.refs, ctx.singleRefs),
        ];
      });
      return { lines };
    }
    case "PLAYER_EFFECT": {
      if (!move.effect) unwritten("moves: PLAYER_EFFECT without effect schema");
      const reset = move.until?.length ? compileReset(move.until, move.times) : undefined;
      const targetTp = move.player ? player(move.player, "tp") : "tp";
      lines.push(...writeTemporaryEffectLines(ctx.script, ctx.card, "e:GetHandler()", "nil", move.effect, reset, targetTp, ctx.refs, ctx.singleRefs));
      return { lines };
    }
    default:
      return unwritten(`moves: ${move.move}`);
  }
}

const RESET_MAP: Record<string, string> = {
  LEAVES_FIELD_OR_FLIPS: "RESET_EVENT+RESETS_STANDARD",
  LEAVES_FIELD: "RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET",
  LEAVES_FIELD_EXCEPT_TO_FIELD: "RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD",
  RESETS_REDIRECT: "RESET_EVENT+RESETS_REDIRECT",
  END_PHASE: "RESET_PHASE+PHASE_END",
  STANDBY_PHASE: "RESET_PHASE+PHASE_STANDBY",
  DRAW_PHASE: "RESET_PHASE+PHASE_DRAW",
  BATTLE_PHASE: "RESET_PHASE+PHASE_BATTLE",
  CHAIN_END: "RESET_CHAIN",
};

function compileReset(until: string[], times?: number): string {
  const parts: string[] = [];
  let extraCount: string | undefined = times && times > 1 ? String(times) : undefined;
  for (const token of until) {
    if (token === "OWN_NEXT_TURN_END") {
      parts.push("RESET_PHASE+PHASE_END+RESET_SELF_TURN");
      extraCount = "Duel.GetTurnPlayer()==tp and 2 or 1";
    } else if (RESET_MAP[token]) {
      parts.push(RESET_MAP[token]);
    } else if (token.startsWith("RESET_")) {
      parts.push(token);
    } else {
      unwritten(`moves: reset until ${token}`);
    }
  }
  const joined = parts.join("+") || "0";
  return extraCount ? `${joined},${extraCount}` : joined;
}

/**
 * Generates `s.operation(e,tp,eg,ep,ev,re,r,rp)` from `effect.does` (`Part` tree + `Link` + targets + Necrovalley guards).
 */
export function writeOperation(ctx: MoveContext): string | undefined {
  const parts = ctx.effect.does ?? [];
  if (!parts.length) return undefined;

  const targets = findTargets(ctx);
  const body: string[] = [];

  if (targets.length === 1) {
    const spec = targets[0];
    const tVar = spec.single ? "tc" : "tg";
    ctx.refs[spec.refName] = tVar;
    if (spec.single) ctx.singleRefs.add(spec.refName);

    if (spec.single) {
      body.push("local tc=Duel.GetFirstTarget()");
    } else {
      const chainTargets = ctx.script.dialect.chainTargets;
      body.push(`local tg=${chainTargets}`);
    }

    // Wrap single/multi-part when every part works directly on that target
    if (parts.length === 1 && !parts[0].optional) {
      const part = parts[0];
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
      for (const m of part.moves ?? []) {
        const res = writeCoreMove(m, ctx, { targetVar: tVar, singleTarget: spec.single, selfMovedInPart });
        inner.push(...res.lines);
        if ((m.move === "SET" || m.move === "SPECIAL_SUMMON") && (m.pick === "THIS_CARD" || (m.cards && "who" in m.cards && m.cards.who === "THIS_CARD"))) {
          selfMovedInPart = true;
        }
      }
      body.push(`if ${and(conds)} then`, ...inner.map((l) => `\t${l}`), "end");
      return ctx.script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", body);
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
    body.push(...compileParts(parts, ctx, { targetVar: tVar, singleTarget: spec.single }));
    return ctx.script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", body);
  }

  body.push(...compileParts(parts, ctx));
  return ctx.script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", body);
}

function compileParts(parts: Part[], ctx: MoveContext, opts: { targetVar?: string; singleTarget?: boolean } = {}): string[] {
  const lines: string[] = [];
  let prevSuccessGuard: string | undefined;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.mode !== undefined) unwritten("moves: modal effect part (mode)");
    const partLines: string[] = [];

    let selfMovedInPart = false;
    for (const m of part.moves ?? []) {
      const res = writeCoreMove(m, ctx, { ...opts, selfMovedInPart });
      partLines.push(...res.lines);
      if ((m.move === "SET" || m.move === "SPECIAL_SUMMON") && (m.pick === "THIS_CARD" || (m.cards && "who" in m.cards && m.cards.who === "THIS_CARD"))) {
        selfMovedInPart = true;
      }
    }

    let wrapped = partLines;
    if (part.optional) {
      const checkParts: string[] = [];
      for (const m of part.moves ?? []) {
        const syn = synthesizeMoveCheck(m, ctx);
        if (syn.preDecls) partLines.unshift(...syn.preDecls);
        if (syn.check !== "true") checkParts.push(syn.check);
      }
      const ask = `Duel.SelectYesNo(tp,${ctx.script.stringId()})`;
      const cond = checkParts.length ? and([...checkParts, ask]) : ask;
      wrapped = [`if ${cond} then`, ...wrapped.map((l) => `\t${l}`), "end"];
    }
    if (part.requires?.length) {
      wrapped = [`if ${conditions(part.requires, makeCondCtx(ctx))} then`, ...wrapped.map((l) => `\t${l}`), "end"];
    }

    let capturedVar: string | undefined;
    let capturedIsBool = false;
    const needsNextResult =
      i + 1 < parts.length && (parts[i + 1].link === "THEN" || parts[i + 1].link === "AND_IF_YOU_DO");
    if (needsNextResult) {
      // Instrument the primary Duel.* return value of the part (even inside an `if ... then ... end` target/pick guard)
      const duelActions = /^(\t*)(Duel\.(?:Destroy|Sendto\w+|Remove|DiscardHand|DiscardDeck|Release|Draw|Damage|Recover|SpecialSummon\w*|ChangePosition|GetControl|SSet|NegateActivation|NegateEffect|Equip)\(.*\))$/;
      let idxToWrap = -1;
      for (let j = wrapped.length - 1; j >= 0; j--) {
        if (duelActions.test(wrapped[j])) {
          idxToWrap = j;
          break;
        }
      }
      if (idxToWrap === -1) unwritten(`moves: ${parts[i + 1].link} after move without return count`);
      capturedVar = `res${i + 1}`;
      capturedIsBool = /Duel\.(NegateActivation|NegateEffect|Equip)\(/.test(wrapped[idxToWrap]);
      wrapped[idxToWrap] = wrapped[idxToWrap].replace(duelActions, `$1${capturedVar}=$2`);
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

    prevSuccessGuard = capturedVar ? (capturedIsBool ? capturedVar : `${capturedVar}>0`) : undefined;
  }
  return lines;
}
