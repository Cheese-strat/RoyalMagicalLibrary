import type {
  Applied,
  CardFilter,
  CardSchema,
  Computed,
  Condition,
  EffectSchema,
  Limit,
  Move,
  Need,
  Part,
  Place,
  Value,
} from "../../../lib/cardSchema.js";
import {
  buildDeferredThreeEffectAutoLines,
  createGlobalCheckResolver,
  type Reset,
  type ModeBranch,
  writeAutoEffect,
  writeDeferredSzoneMoveRaise,
  writeGraveAlreadyCheck,
  writeMaterialCheck,
  writeMergedEvent,
  flagLimit,
  type FlagLimit,
  writeModesTargetAndOp,
} from "./advanced.js";
import { Bindings } from "./bindings.js";
import { effectCategories } from "./categories.js";
import {
  cardRefExpr,
  declaredRef,
  type CheckedEffect,
  conditions,
  type ConditionContext,
  player,
  valueExpr,
} from "./conditions.js";
import { and, mask, Script, unwritten } from "./emit.js";
import { expression, filterFunction, filterWithArgs, NUMBER_GETTERS, targetFunction } from "./filters.js";
import {
  buildOperationLines,
  buildTargetPlan,
  CATEGORY_BY_MOVE,
  collectCountedNeeds,
  compileCostMove,
  createMoveContext,
  declarableCheck,
  declarationLink,
  declareChecks,
  effectDeclaredExcept,
  isAuxNbtgEffect,
  linkedDeclaredBindings,
  makeCondCtx,
  playerMoveSides,
  toCheckExpr,
  writeCoreMove,
  writeCost,
  writeOnActivationLines,
  writeOperation,
  writeTarget,
} from "./moves.js";
import { writeRitualSpellEffect } from "./summonMoves.js";
import { constant, eventConstant, locations } from "./tables.js";
import type { WriterContext } from "./writer.js";

interface ContinuousMaterialCheckInfo {
  effect: EffectSchema;
  summonMethod?: string;
  attr: string;
  remainingRequires: Need[] | NonNullable<EffectSchema["requires"]>;
}

function extractContinuousAttrMaterialCheck(effect: EffectSchema): ContinuousMaterialCheckInfo | undefined {
  if (effect.kind !== "CONTINUOUS" || !effect.applies?.length || !effect.requires?.length) return undefined;
  let attr: string | undefined;
  let summonMethod: string | undefined;
  const remaining: NonNullable<EffectSchema["requires"]> = [];

  for (const cond of effect.requires) {
    if (
      !attr &&
      "atLeast" in cond &&
      cond.atLeast === 1 &&
      "among" in cond.of &&
      "who" in cond.of.among.cards &&
      cond.of.among.cards.who === "SUMMON_MATERIALS" &&
      cond.of.among.cards.of &&
      "who" in cond.of.among.cards.of &&
      cond.of.among.cards.of.who === "THIS_CARD" &&
      cond.of.among.card.originalAttributes?.length === 1 &&
      Object.keys(cond.of.among.card).length === 1
    ) {
      attr = cond.of.among.card.originalAttributes[0];
      continue;
    }
    if (
      !summonMethod &&
      "is" in cond &&
      "who" in cond.is.cards &&
      cond.is.cards.who === "THIS_CARD" &&
      cond.is.filter.summonedBy?.length === 1 &&
      Object.keys(cond.is.filter).length === 1
    ) {
      summonMethod = cond.is.filter.summonedBy[0];
      continue;
    }
    remaining.push(cond);
  }

  return attr ? { effect, summonMethod, attr, remainingRequires: remaining } : undefined;
}

const FIELD_ZONES = new Set<Place>(["MZONE", "SZONE", "FZONE"]);

const isEligibleSplitTrigger = (e: EffectSchema): boolean =>
  e.kind === "TRIGGER" && !e.held && !e.global && !e.fromProcedure && !e.inSummons && !e.unread?.length;

const flagsWithoutDamageStep = (flags?: EffectSchema["flags"]) =>
  (flags ?? []).filter((f) => f !== "DAMAGE_STEP" && f !== "DAMAGE_CAL");

const sameOptionalJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function sameTriggerBodyExceptEventAndRequires(a: EffectSchema, b: EffectSchema): boolean {
  return (
    a.eventOf === b.eventOf &&
    a.mandatory === b.mandatory &&
    a.speed === b.speed &&
    a.targets === b.targets &&
    sameOptionalJson(a.from, b.from) &&
    sameOptionalJson(a.limit, b.limit) &&
    sameOptionalJson(a.alsoLimit, b.alsoLimit) &&
    sameOptionalJson(a.legal, b.legal) &&
    sameOptionalJson(a.cost, b.cost) &&
    sameOptionalJson(a.does, b.does) &&
    sameOptionalJson(a.offered, b.offered) &&
    sameOptionalJson(a.modes, b.modes) &&
    sameOptionalJson(flagsWithoutDamageStep(a.flags), flagsWithoutDamageStep(b.flags))
  );
}

function splitThisCardNeeds(requires: NonNullable<EffectSchema["requires"]>): {
  thisCardFilter?: CardFilter;
  others: NonNullable<EffectSchema["requires"]>;
} | undefined {
  let thisCardFilter: CardFilter | undefined;
  const others: NonNullable<EffectSchema["requires"]> = [];
  for (const cond of requires) {
    if ("is" in cond && "who" in cond.is.cards && cond.is.cards.who === "THIS_CARD" && !cond.is.cards.of) {
      if (thisCardFilter) return undefined;
      thisCardFilter = cond.is.filter;
    } else {
      others.push(cond);
    }
  }
  return { thisCardFilter, others };
}

function filterExtension(base: CardFilter, ext: CardFilter): CardFilter | undefined {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) {
    if (sameOptionalJson((ext as Record<string, unknown>)[k], v)) continue;
    return undefined;
  }
  for (const [k, v] of Object.entries(ext)) {
    if (!(k in base)) extra[k] = v;
  }
  return extra as CardFilter;
}

/**
 * Merges a pair of triggers split by EnglishReader into `(BATTLE_DESTROYED, DESTROYED | LEAVE_FIELD)` for the
 * exact same effect ("destroyed by battle, or [destroyed/leaves the field] by ... card effect") into a single
 * `EVENT_DESTROYED` or `EVENT_LEAVE_FIELD` trigger checking `REASON_BATTLE or (...)`, plus `DAMAGE_STEP+DAMAGE_CAL`
 * on `FIELD` triggers. Keeping `EVENT_BATTLE_DESTROYED` separate misses Pendulum/banished monsters in ocgcore.
 */
function mergeBattleDestroyedTriggers(effects: EffectSchema[]): EffectSchema[] {
  const consumed = new Set<number>();
  const replacements = new Map<number, EffectSchema>();

  for (let i = 0; i < effects.length; i++) {
    if (consumed.has(i)) continue;
    const a = effects[i];
    if (!isEligibleSplitTrigger(a) || a.merged) continue;
    if (a.event !== "BATTLE_DESTROYED" && a.event !== "DESTROYED" && a.event !== "LEAVE_FIELD") continue;

    for (let j = i + 1; j < effects.length; j++) {
      if (consumed.has(j)) continue;
      const b = effects[j];
      if (!isEligibleSplitTrigger(b) || b.merged) continue;
      const isPair =
        (a.event === "BATTLE_DESTROYED" && (b.event === "DESTROYED" || b.event === "LEAVE_FIELD")) ||
        (b.event === "BATTLE_DESTROYED" && (a.event === "DESTROYED" || a.event === "LEAVE_FIELD"));
      if (!isPair || !sameTriggerBodyExceptEventAndRequires(a, b)) continue;

      const battleEff = a.event === "BATTLE_DESTROYED" ? a : b;
      const otherEff = a.event === "BATTLE_DESTROYED" ? b : a;
      let mergedReqs: EffectSchema["requires"];

      if (battleEff.eventOf === "SELF") {
        const bSplit = splitThisCardNeeds(battleEff.requires ?? []);
        const oSplit = splitThisCardNeeds(otherEff.requires ?? []);
        if (!bSplit || !oSplit || !oSplit.thisCardFilter || !sameOptionalJson(bSplit.others, oSplit.others)) continue;
        const bFilter = bSplit.thisCardFilter ?? {};
        const oExtra = filterExtension(bFilter, oSplit.thisCardFilter);
        if (!oExtra || Object.keys(oExtra).length === 0) continue;
        const combinedFilter: CardFilter = {
          ...bFilter,
          anyOf: [{ reasons: ["BATTLE"] }, oExtra],
        };
        mergedReqs = [{ is: { cards: { who: "THIS_CARD" }, filter: combinedFilter } }, ...bSplit.others];
      } else {
        const bReqs = battleEff.requires ?? [];
        const oReqs = otherEff.requires ?? [];
        const bEcIdx = bReqs.findIndex((r) => "eventCards" in r);
        const oEcIdx = oReqs.findIndex((r) => "eventCards" in r);
        if (bEcIdx < 0 || oEcIdx < 0) continue;
        const bRest = bReqs.filter((_, k) => k !== bEcIdx);
        const oRest = oReqs.filter((_, k) => k !== oEcIdx);
        if (!sameOptionalJson(bRest, oRest)) continue;
        const bEc = (bReqs[bEcIdx] as Extract<Condition, { eventCards: unknown }>).eventCards;
        const oEc = (oReqs[oEcIdx] as Extract<Condition, { eventCards: unknown }>).eventCards;
        if (bEc.count !== oEc.count) continue;
        const oExtra = filterExtension(bEc.card, oEc.card);
        if (!oExtra || Object.keys(oExtra).length === 0) continue;
        const combinedCard: CardFilter = {
          ...bEc.card,
          anyOf: [{ reasons: ["BATTLE"] }, oExtra],
        };
        mergedReqs = oReqs.map((r, k) => (k === oEcIdx ? { eventCards: { count: oEc.count, card: combinedCard } } : r));
      }

      const flags = [...(otherEff.flags ?? [])];
      if (otherEff.eventOf !== "SELF") {
        if (!flags.includes("DAMAGE_STEP")) flags.push("DAMAGE_STEP");
        if (!flags.includes("DAMAGE_CAL")) flags.push("DAMAGE_CAL");
      }
      replacements.set(i, { ...otherEff, flags, requires: mergedReqs });
      consumed.add(j);
      break;
    }
  }

  return effects.flatMap((eff, idx) => (consumed.has(idx) ? [] : [replacements.get(idx) ?? eff]));
}

const isOnFieldDelayEventCardsTrigger = (e: EffectSchema): boolean =>
  isEligibleSplitTrigger(e) &&
  !e.merged &&
  Boolean(e.event) &&
  e.eventOf !== "SELF" &&
  Boolean(e.flags?.includes("DELAY")) &&
  Boolean(e.from?.length && e.from.every((p) => FIELD_ZONES.has(p))) &&
  (JSON.stringify(e.does ?? []).includes('"EVENT_CARDS"') || JSON.stringify(e.cost ?? []).includes('"EVENT_CARDS"'));

/**
 * Attaches `aux.RegisterMergedDelayedEvent_ToSingleCard` (`merged: { events, perCard: true }`) to on-field `DELAY`
 * `FIELD` triggers whose action/cost operates on `"EVENT_CARDS"` (Bystial Baldrake, Unchained Soul of Abominable
 * Rage, Clown Crew New Face), combining split identical triggers (such as `{SUMMON_SUCCESS, MSET}`) into one.
 */
function mergeDelayedEventCardTriggers(effects: EffectSchema[]): EffectSchema[] {
  const consumed = new Set<number>();
  const out: EffectSchema[] = [];

  for (let i = 0; i < effects.length; i++) {
    if (consumed.has(i)) continue;
    const eff = effects[i];
    if (!isOnFieldDelayEventCardsTrigger(eff)) {
      out.push(eff);
      continue;
    }
    const events = [eff.event!];
    for (let j = i + 1; j < effects.length; j++) {
      if (consumed.has(j)) continue;
      const other = effects[j];
      if (
        isOnFieldDelayEventCardsTrigger(other) &&
        sameTriggerBodyExceptEventAndRequires(eff, other) &&
        sameOptionalJson(eff.requires, other.requires)
      ) {
        if (!events.includes(other.event!)) events.push(other.event!);
        consumed.add(j);
      }
    }
    out.push({ ...eff, merged: { events, perCard: true } });
  }

  return out;
}

/**
 * Compiles all effects of a card, grouping any `CONTINUOUS` effects gated on `SUMMON_MATERIALS`
 * original attributes (e.g. `Chaos Angel` `22850702`) into one shared `EFFECT_MATERIAL_CHECK` setup
 * before running all remaining effects individually through `attempt`.
 */
export function writeEffects(
  script: Script,
  card: CardSchema,
  effects: EffectSchema[],
  context: WriterContext | undefined,
  attempt: (fn: () => void) => void,
): void {
  const merged = mergeBattleDestroyedTriggers(effects);
  const normalized = script.dialect.engine === "edopro" ? merged : mergeDelayedEventCardTriggers(merged);
  const matInfos: ContinuousMaterialCheckInfo[] = [];
  const otherEffects: EffectSchema[] = [];
  for (const eff of normalized) {
    const info = script.dialect.engine !== "edopro" ? extractContinuousAttrMaterialCheck(eff) : undefined;
    if (info && !eff.held && !eff.global && !eff.fromProcedure && !eff.inSummons && !eff.unread?.length) {
      matInfos.push(info);
    } else {
      otherEffects.push(eff);
    }
  }

  // The effects s.initial_effect creates for each effect of the card, by their names (e1, e2...)
  const handles = new Map<EffectSchema, string[]>();
  for (const eff of otherEffects) {
    const at = script.setup.length;
    attempt(() => writeEffect(script, card, eff, context));
    handles.set(
      eff,
      script.setup.slice(at).flatMap((line) => /^local (e\d+)=Effect\.CreateEffect\(c\)$/.exec(line)?.[1] ?? []),
    );
  }
  // The activation keeps what it declares in the label of the effect that reads it (MyCard's DNA Surgery:
  // e1:SetLabelObject(e2))
  attempt(() => {
    const link = declarationLink(card);
    if (!link) return;
    const [declarer, reader] = [handles.get(link.declarer), handles.get(link.reader)];
    if (!declarer?.length || !reader?.length) return;
    if (reader.length !== 1) unwritten("effects: a declared value read by an effect written as more than one");
    script.setup.push(`${declarer[0]}:SetLabelObject(${reader[0]})`);
  });

  if (matInfos.length) {
    attempt(() => {
      // One summon method every effect needs goes in the shared regcon; otherwise each effect checks its own
      const methods = new Set(matInfos.map((m) => m.summonMethod));
      const shared = methods.size === 1 ? [...methods][0] : undefined;
      const summonType = shared ? constant("SUMMON_TYPE_", shared) : undefined;
      const onSummonSuccessLines: string[] = [];
      let effCounter = 1;
      for (const info of matInfos) {
        const eff = info.effect;
        const counted = collectCountedNeeds(eff);
        const remReqs = info.remainingRequires as NonNullable<EffectSchema["requires"]>;
        const con = remReqs.length
          ? script.fn("con", "e", [`return ${conditions(remReqs, { script, tp: HANDLER_PLAYER, counted })}`])
          : undefined;
        const blockLines: string[] = [];
        for (const applied of eff.applies ?? []) {
          for (const sets of buildAppliedSets(script, card, eff, applied, con, counted, false, { expr: "RESET_EVENT+RESETS_STANDARD" })) {
            const eVar = `e${effCounter++}`;
            blockLines.push(`local ${eVar}=Effect.CreateEffect(c)`);
            for (const s of sets) blockLines.push(`${eVar}:${s}`);
            blockLines.push(`c:RegisterEffect(${eVar})`);
          }
        }
        const desc = script.description(eff.description);
        blockLines.push(
          "Duel.AdjustInstantly(c)",
          `c:RegisterFlagEffect(0,RESET_EVENT+RESETS_STANDARD,EFFECT_FLAG_CLIENT_HINT,1,0,${desc})`,
        );
        const applies = [`bit.band(val,${constant("ATTRIBUTE_", info.attr)})~=0`];
        if (info.summonMethod && !shared) applies.push(`c:IsSummonType(${constant("SUMMON_TYPE_", info.summonMethod)})`);
        onSummonSuccessLines.push(`if ${and(applies)} then`, ...blockLines.map((l) => `\t${l}`), "end");
      }
      writeMaterialCheck(script, {
        targetEffectVar: "",
        mode: "SPAWN_CONTINUOUS_ON_SUMMON",
        summonType,
        onSummonSuccessLines,
      });
    });
  }
}

/**
 * Compiles one `EffectSchema` into YGOPro/dialect `Effect` registrations in `s.initial_effect(c)`:
 * effects that apply (`CONTINUOUS`, `CONDITION`, `UNCLASSIFIED`), activated effects (`ACTIVATE`, `IGNITION`,
 * `QUICK`, `TRIGGER`, `FLIP`), and `AUTO` effects that start no Chain (advanced.ts).
 */
export function writeEffect(script: Script, card: CardSchema, effect: EffectSchema, context?: WriterContext) {
  if (effect.held) unwritten("effects: an effect another effect gives (held)");
  if (effect.global && effect.kind !== "AUTO") unwritten("effects: a global check (global)");
  if (effect.fromProcedure) unwritten("effects: registered by a procedure (fromProcedure)");
  if (effect.inSummons) unwritten("effects: read into the card's summons too (inSummons)");
  if (effect.unread?.length) unwritten(`effects: something not read in a ${effect.kind} effect`);
  switch (effect.kind) {
    case "CONTINUOUS":
    case "CONDITION":
    case "UNCLASSIFIED": {
      if (effect.kind === "UNCLASSIFIED") {
        // Off-field monster replacements (Relinkuriboh, Balelynx, Meow-Meow-Mu, etc.) are UNCLASSIFIED in OCG rulings
        // (a-monster-effect-that-applies-off-the-field-is-unclassified), and YGOPro registers them via writeAutoEffect.
        if (
          (effect.event === "COST_REPLACE" || (effect.replaces && "cost" in effect.replaces)) &&
          effect.does?.length
        ) {
          const globalCheck = createGlobalCheckResolver(script, "tp");
          return writeAutoEffect(script, card, effect, {
            globalCheck,
            renderMove: (m, repBindings) => {
              const mCtx = createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck });
              if (repBindings) {
                for (const [k, v] of repBindings.entriesList()) mCtx.bindings.set(k, v);
              }
              return writeCoreMove(m, mCtx).lines;
            },
          });
        }
        if (effect.event === "DESTROY_REPLACE" && effect.replaces && "card" in effect.replaces && effect.does?.length) {
          const globalCheck = createGlobalCheckResolver(script, "tp");
          return writeAutoEffect(script, card, effect, {
            globalCheck,
            renderMove: (m, repBindings) => {
              const mCtx = createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck });
              if (repBindings) {
                for (const [k, v] of repBindings.entriesList()) mCtx.bindings.set(k, v);
              }
              return writeCoreMove(m, mCtx).lines;
            },
          });
        }
      }
      return writeApplying(script, card, effect, context);
    }
    case "ACTIVATE":
      return writeActivation(script, card, effect, context);
    case "IGNITION":
    case "QUICK":
    case "TRIGGER":
    case "FLIP":
      return writeActivatedEffect(script, card, effect, context);
    case "AUTO": {
      const globalCheck = createGlobalCheckResolver(script, "tp");
      return writeAutoEffect(script, card, effect, {
        globalCheck,
        renderMove: (m, repBindings) => {
          const mCtx = createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck });
          if (repBindings) {
            for (const [k, v] of repBindings.entriesList()) mCtx.bindings.set(k, v);
          }
          return writeCoreMove(m, mCtx).lines;
        },
      });
    }
    default:
      unwritten(`effects: ${effect.kind}`);
  }
}

/** The fields an effect has that aren't empty, besides those every effect has. */
function fields(effect: EffectSchema): string[] {
  const every = ["kind", "mandatory", "targets", "offered", "fromProcedure", "inSummons"];
  return Object.entries(effect)
    .filter(([key, value]) => !every.includes(key) && value !== undefined && !(Array.isArray(value) && !value.length))
    .map(([key]) => key);
}

/** Stops the card when the effect has a field this writer doesn't write. */
function only(effect: EffectSchema, allowed: string[], what: string) {
  const extra = fields(effect).filter((key) => !allowed.includes(key));
  if (extra.length) unwritten(`effects: ${what} with ${extra.join(", ")}`);
}

const flag = (name: string) => constant("EFFECT_FLAG_", name);

/**
 * Translates a `Limit` into `SetCountLimit(...)` using the dialect for `TURN`/`DUEL`/`CHAIN` + `COPY`/`NAME` and handling
 * `CHAIN` for this copy, `CARD` and shared-ID limits. "Once while face-up", which the writer keeps as a flag in an
 * activated effect's cost (activatedLimits), stops the card here.
 */
function limitCall(script: Script, limit: Limit): string {
  if (limit.per === "WHILE_FACE_UP") unwritten(`effects: a limit per ${limit.per} outside an activated effect`);
  if (limit.per === "TWO_TURNS") unwritten(`effects: a limit per ${limit.per}`);
  if (limit.per === "CHAIN" && limit.shared !== "NAME") {
    // EFFECT_COUNT_CODE_CHAIN alone counts this effect's own activations in the chain: this copy's
    if (limit.shared !== "COPY" && limit.shared !== "CARD") unwritten(`effects: CHAIN limit shared with ${limit.shared}`);
    if (limit.oath) unwritten("effects: an oath limit per CHAIN for this copy");
    return `SetCountLimit(${limit.count},EFFECT_COUNT_CODE_CHAIN)`;
  }
  if (limit.shared === "CARD") {
    if (limit.per !== "TURN" || limit.oath) unwritten("effects: CARD limit per DUEL or oath");
    return `SetCountLimit(${limit.count},EFFECT_COUNT_CODE_SINGLE)`;
  }
  if (typeof limit.shared === "number") {
    const parts = [
      String(limit.shared),
      ...(limit.oath ? ["EFFECT_COUNT_CODE_OATH"] : []),
      ...(limit.per === "DUEL" ? ["EFFECT_COUNT_CODE_DUEL"] : []),
    ];
    return `SetCountLimit(${limit.count},${parts.join("+")})`;
  }
  return script.dialect.countLimit(limit);
}

function battleFlagLimit(script: Script, limit: Limit): FlagLimit {
  if (limit.shared !== "COPY" && limit.shared !== "NAME") {
    unwritten(`effects: BATTLE limit shared with ${limit.shared}`);
  }
  script.reserveFlags(limit.counter);
  const holder = limit.shared === "COPY" ? "CARD" : "PLAYER";
  const reset =
    holder === "CARD" ? "RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_DAMAGE" : "RESET_PHASE+PHASE_DAMAGE";
  return {
    holder,
    flag: script.dialect.flagCode(limit.counter),
    count: limit.count,
    reset,
    property: limit.oath ? "EFFECT_FLAG_OATH" : "0",
  };
}

/**
 * An activated effect's limits: SetCountLimit says one of them, the first it can (not "once while face-up" or per
 * battle, which are flags); every other is a flag, checked and counted in its cost as the effect is activated
 * (writeCost). A `TWO_TURNS` limit (Mirrorjade: "Once per turn ... also this card cannot use this effect next turn")
 * uses `SetCountLimit(1)` for the same turn plus a 2-turn card flag checked in `SetCondition` and registered in
 * `SetOperation`.
 */
function activatedLimits(
  script: Script,
  effect: EffectSchema,
): { count?: string; flags: FlagLimit[]; twoTurnFlag?: string } {
  const limits = [effect.limit, effect.alsoLimit].filter((limit): limit is Limit => limit !== undefined);
  let twoTurnFlag: string | undefined;
  const twoTurn = limits.find((limit) => limit.per === "TWO_TURNS");
  if (twoTurn) {
    if (twoTurn.shared !== "COPY" || twoTurn.count !== 1 || twoTurn.oath) {
      unwritten(`effects: a limit per TWO_TURNS shared by ${twoTurn.shared}`);
    }
    script.reserveFlags(twoTurn.counter);
    twoTurnFlag = script.dialect.flagCode(twoTurn.counter);
  }
  const counted = limits.find((limit) => limit.per !== "WHILE_FACE_UP" && limit.per !== "BATTLE" && limit.per !== "TWO_TURNS");
  const count = twoTurn ? "SetCountLimit(1)" : counted && limitCall(script, counted);
  const flagSources = limits.filter((limit) => limit !== twoTurn && (twoTurn || limit !== counted));
  const flags = flagSources.map((limit) =>
    limit.per === "BATTLE" ? battleFlagLimit(script, limit) : flagLimit(script, limit, "effects"),
  );
  return { count, flags, twoTurnFlag };
}

// ---- what applies ----

interface ValueChecks {
  params: string;
  /** Lines before the checks, naming what they read from the parameters. */
  lines?: string[];
  effect?: CheckedEffect;
  summonType?: string;
  r?: string;
  checked?: string;
  /** The chain link a chainLink check reads: its effect and its number. */
  re?: string;
  ev?: string;
  /** Standard aux functions for some checks (by their JSON), resolved per dialect via `dialect.auxHelper`. */
  aux?: Record<string, string>;
}

/**
 * What the writer knows of an EFFECT_ code: the forms its value takes, what its value function is given, and whether it
 * can be given to players. ocgcore reads a missing value as 0, so a code isn't written without this.
 */
interface EffectSpec {
  values: ("NONE" | "NUMBER" | "CONSTANT" | "COMPUTED" | "FILTER" | "DYNAMIC")[];
  /** What its value function is given, and how RML's checks (`requires`) read there. */
  checks?: ValueChecks;
  /**
   * Where ocgcore reads its target and no value: RML's checks go in the target function, with the cards it is about,
   * and read what it is given (`players.target`, or `(e,c)`).
   */
  targetChecks?: Omit<ValueChecks, "params" | "aux">;
  /** It can be given to players; what its target function is given then (the cards it is about). */
  players?: { target?: string };
  /** What is written when RML gives no value, where a missing value would never apply. */
  none?: string;
  /** Its value function can be given no card (no monster named): a FILTER is then about none. */
  nilCard?: boolean;
  /** Why it is written only on the card itself: what its value means when given to other cards isn't shown. */
  onlyThisCard?: string;
  /** Why an effect on this card gets no range even when RML gives it one. */
  noRange?: string;
  /** Whether INDESTRUCTABLE_COUNT requires SetCountLimit. */
  hasCountLimit?: boolean;
  /**
   * Its value function is given nothing RML's checks could read (the card it is about, a number), so what RML checks of
   * the duel (the phase, the cards on the field) is the effect's own condition (MyCard's Dark Ceruvim Irisfil:
   * SetCondition(Duel.IsBattlePhase) on its EFFECT_UPDATE_ATTACK).
   */
  conditionChecks?: boolean;
}

const byPlayer = (side: string) => JSON.stringify([{ effect: { player: side } }]);
const bySummon = (method: string) => JSON.stringify([{ summonType: [method] }]);
/** "Mask Change", which "Masked HERO" monsters must be Special Summoned with. */
const MASK_CHANGE = 21143940;
/** What an effect that would destroy or target the card is given: effect `re`, reason `r`, and player `rp`. */
const REASON_EFFECT: Omit<ValueChecks, "aux"> = { params: "e,re,rp", effect: { name: "re", player: "rp" } };
const REASON_DESTROY: Omit<ValueChecks, "aux"> = { params: "e,re,r,rp", effect: { name: "re", player: "rp" }, r: "r" };
/**
 * What CANNOT_INACTIVATE and CANNOT_DISEFFECT are given: the number of a chain link (ct), whose effect and player they
 * check (MyCard's Magical Meltdown: Duel.GetChainInfo(ct,CHAININFO_TRIGGERING_PLAYER,CHAININFO_TRIGGERING_EFFECT)).
 */
const CHAIN_LINK: Omit<ValueChecks, "aux"> = {
  params: "e,ct",
  lines: ["local te,p=Duel.GetChainInfo(ct,CHAININFO_TRIGGERING_EFFECT,CHAININFO_TRIGGERING_PLAYER)"],
  effect: { name: "te", player: "p" },
  re: "te",
  ev: "ct",
};
/** What a material restriction is given: the monster being Summoned, or nil where none is named (IsCanBeSynchroMaterial()). */
const MATERIAL: Pick<EffectSpec, "values" | "players" | "nilCard"> = { values: ["NUMBER", "FILTER"], players: { target: "e,c" }, nilCard: true };

const EFFECTS: Record<string, EffectSpec> = {
  UPDATE_ATTACK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  UPDATE_DEFENSE: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  UPDATE_LEVEL: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  UPDATE_RANK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  SET_ATTACK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  SET_DEFENSE: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  SET_ATTACK_FINAL: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  SET_DEFENSE_FINAL: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  SET_BASE_ATTACK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  SET_BASE_DEFENSE: { values: ["NUMBER", "COMPUTED", "DYNAMIC"], conditionChecks: true },
  // A Type or Attribute worked out, as a declared one (Crowley, the Magistus of Grimoires)
  CHANGE_RACE: { values: ["NUMBER", "CONSTANT", "DYNAMIC"] },
  CHANGE_ATTRIBUTE: { values: ["NUMBER", "CONSTANT", "DYNAMIC"] },
  CHANGE_LEVEL: { values: ["NUMBER", "DYNAMIC"] },
  // An Attribute worked out as it applies (Number 76: Harmonizer Gradielle, its Xyz Materials' Attributes)
  ADD_ATTRIBUTE: { values: ["NUMBER", "CONSTANT", "DYNAMIC"] },
  ADD_RACE: { values: ["NUMBER", "CONSTANT"] },
  ADD_SETCODE: { values: ["NUMBER"] },
  ADD_CODE: { values: ["NUMBER"] },
  ADD_TYPE: { values: ["NUMBER", "CONSTANT"] },
  REMOVE_TYPE: { values: ["NUMBER", "CONSTANT"] },
  EXTRA_ATTACK: { values: ["NUMBER", "DYNAMIC"] },
  EXTRA_ATTACK_MONSTER: { values: ["NUMBER", "DYNAMIC"] },
  ATTACK_ALL: { values: ["NUMBER", "FILTER"] },
  // A name worked out as the effect is made: that of a card it targeted or chose (Batteryman Solar, Cocatorium)
  CHANGE_CODE: { values: ["NUMBER", "CONSTANT", "DYNAMIC"] },
  CHANGE_TYPE: { values: ["NUMBER", "CONSTANT"] },
  ADD_FUSION_CODE: { values: ["NUMBER"] },
  // "Can be treated as an "Artmage" monster" as Fusion Material (Artmage Vandalism -Assault-): the archetype's number
  ADD_FUSION_SETCODE: { values: ["NUMBER"] },
  DISABLE: { values: ["NONE", "NUMBER", "FILTER"] },
  // Negated until it is turned face-down (MyCard's SetValue(RESET_TURN_SET) on a negated monster)
  DISABLE_EFFECT: { values: ["NONE", "CONSTANT", "NUMBER"], none: "RESET_TURN_SET" },
  CANNOT_TRIGGER: { values: ["NONE", "NUMBER", "FILTER"] },
  CANNOT_DISABLE: { values: ["NONE", "NUMBER"] },
  // A field effect of the duel that ocgcore asks of each chain link; with no value it would never apply
  CANNOT_INACTIVATE: { values: ["NUMBER"], checks: CHAIN_LINK },
  CANNOT_DISEFFECT: { values: ["NUMBER"], checks: CHAIN_LINK },
  CANNOT_TO_HAND: { values: ["NONE", "NUMBER"], players: { target: "e,c" } },
  CANNOT_TO_DECK: { values: ["NONE", "NUMBER"] },
  CANNOT_TO_GRAVE: { values: ["NONE", "NUMBER"] },
  // Read on players, as MyCard's Black Chaos, Icejade Gymir Aegirine and Accesscode Talker give it: the card, its reason
  // player, its reason and the effect banishing it (e,c,rp,r,re)
  CANNOT_REMOVE: {
    values: ["NONE", "NUMBER"],
    players: { target: "e,c,rp,r,re" },
    targetChecks: { checked: "c", effect: { name: "re", player: "rp" }, r: "r" },
  },
  CANNOT_RELEASE: { values: ["NONE", "NUMBER"] },
  CANNOT_USE_AS_COST: { values: ["NONE", "NUMBER"] },
  // The monster a player would Normal Summon, and how (e,c,sump,sumtype: MyCard's Revealer of the Ice Barrier)
  CANNOT_SUMMON: { values: ["NONE", "NUMBER"], players: { target: "e,c,sump,sumtype" }, targetChecks: { checked: "c", summonType: "sumtype" } },
  // A Set: given the same as CANNOT_SUMMON (MyCard's Revealer of the Ice Barrier, a Tribute Set)
  CANNOT_MSET: { values: ["NONE", "NUMBER"], players: { target: "e,c,sump,sumtype" }, targetChecks: { checked: "c", summonType: "sumtype" } },
  CANNOT_SSET: { values: ["NONE", "NUMBER"] },
  CANNOT_FLIP_SUMMON: { values: ["NONE", "NUMBER"] },
  CANNOT_DRAW: { values: ["NONE", "NUMBER"], players: {} },
  CANNOT_CHANGE_CONTROL: { values: ["NONE", "NUMBER"] },
  UNRELEASABLE_SUM: { values: ["NUMBER", "NONE"] },
  UNRELEASABLE_NONSUM: { values: ["NUMBER", "NONE"] },
  DEFENSE_ATTACK: { values: ["NONE", "NUMBER"] },
  MUST_ATTACK: { values: ["NONE", "NUMBER"] },
  AVOID_BATTLE_DAMAGE: { values: ["NUMBER", "NONE"], players: {} },
  NO_BATTLE_DAMAGE: { values: ["NUMBER", "NONE"] },
  CHANGE_BATTLE_DAMAGE: { values: ["NUMBER", "CONSTANT"] },
  REFLECT_BATTLE_DAMAGE: { values: ["NUMBER", "NONE"], players: {} },
  // Damage a player would take is gained as LP: given the damage's effect, reason, player and card (e,re,r,rp,rc)
  REVERSE_DAMAGE: {
    values: ["NONE", "NUMBER"],
    none: "1",
    checks: { params: "e,re,r,rp,rc", effect: { name: "re", player: "rp" }, r: "r" },
    players: {},
  },
  ONLY_BE_ATTACKED: { values: ["NONE", "NUMBER"] },
  LEAVE_FIELD_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
  TO_GRAVE_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
  REMOVE_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
  // Where a monster destroyed by battle with the cards it reaches goes instead (Mementotlan Twin Dragon)
  BATTLE_DESTROY_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
  INDESTRUCTABLE_BATTLE: { values: ["NUMBER", "FILTER"] },
  INDESTRUCTABLE_EFFECT: {
    values: ["NUMBER"],
    checks: { ...REASON_EFFECT, r: undefined, aux: { [byPlayer("OPPONENT")]: "aux.indoval", [byPlayer("OWN")]: "aux.indsval" } },
  },
  INDESTRUCTABLE_COUNT: {
    values: ["NONE", "NUMBER"],
    checks: REASON_DESTROY,
    hasCountLimit: true,
  },
  CANNOT_BE_EFFECT_TARGET: {
    values: ["NUMBER"],
    checks: { ...REASON_EFFECT, aux: { [byPlayer("OPPONENT")]: "aux.tgoval", [byPlayer("OWN")]: "aux.tgsval" } },
  },
  IMMUNE_EFFECT: { values: [], checks: { params: "e,te", effect: { name: "te", player: "te:GetOwnerPlayer()" } } },
  IGNORE_BATTLE_TARGET: { values: ["NUMBER"] },
  CANNOT_SELECT_BATTLE_TARGET: { values: ["NUMBER", "FILTER"], checks: { params: "e,c", checked: "c" } },
  CANNOT_DIRECT_ATTACK: { values: ["NONE", "NUMBER"] },
  CANNOT_BE_FUSION_MATERIAL: { values: ["NUMBER"], players: { target: "e,c" } },
  CANNOT_BE_SYNCHRO_MATERIAL: MATERIAL,
  CANNOT_BE_XYZ_MATERIAL: MATERIAL,
  CANNOT_BE_LINK_MATERIAL: { values: ["NUMBER"], players: { target: "e,c" } },
  DOUBLE_TRIBUTE: {
    values: ["NONE", "NUMBER", "FILTER"],
    checks: { params: "e,c", checked: "c" },
    noRange: "ocgcore checks DOUBLE_TRIBUTE during Tribute Summon evaluation without SINGLE_RANGE",
  },
  EXTRA_SUMMON_COUNT: {
    values: ["NONE"],
    players: { target: "e,c" },
  },
  HAND_SYNCHRO: {
    values: ["NUMBER"],
    noRange: "HAND_SYNCHRO uses EFFECT_FLAG_SPSUM_PARAM with SetTargetRange and checks MZONE via SetCondition",
  },
  NONTUNER: {
    values: ["NONE", "NUMBER", "FILTER"],
    checks: { params: "e,c", checked: "c" },
  },
  PIERCE: { values: ["NONE", "CONSTANT"] },
  DIRECT_ATTACK: { values: ["NONE"] },
  CANNOT_ATTACK: { values: ["NONE"] },
  CANNOT_ATTACK_ANNOUNCE: { values: ["NONE"], players: { target: "e,c" }, targetChecks: { checked: "c" } },
  CANNOT_CHANGE_POSITION: { values: ["NONE"] },
  EQUIP_LIMIT: {
    values: ["NUMBER", "FILTER"],
    noRange:
      "ocgcore checks an equip limit before the card is equipped, wherever it is equipped from (an Equip Spell from the Deck, a monster from the GY), so it must apply everywhere",
  },
  SPSUMMON_CONDITION: {
    values: ["NONE"],
    checks: {
      params: "e,se,sp,st",
      effect: { name: "se" },
      summonType: "st",
      aux: {
        ...Object.fromEntries(
          Object.entries({ FUSION: "fus", RITUAL: "rit", SYNCHRO: "syn", XYZ: "xyz", PENDULUM: "pen", LINK: "link" }).map(
            ([method, prefix]) => [bySummon(method), `aux.${prefix}limit`],
          ),
        ),
        // "Must be Special Summoned with "Mask Change"": by it, or by a card whose Summon is treated as one with it
        // (Mask Change II, Form Change), which YGOPro marks with SUMMON_VALUE_MASK_CHANGE
        // (ruling: a-summon-treated-as-with-a-card-is-with-it)
        [JSON.stringify([{ effect: { card: { names: [MASK_CHANGE] } } }])]: "aux.MaskChangeLimit",
      },
    },
  },
  CANNOT_SPECIAL_SUMMON: {
    values: ["NONE"],
    players: { target: "e,c,sump,sumtype,sumpos,targetp,se" },
    targetChecks: { checked: "c", summonType: "sumtype", effect: { name: "se" } },
  },
  // "Cannot activate cards or effects", with nothing more: every activation
  CANNOT_ACTIVATE: { values: ["NONE"], none: "1", checks: { params: "e,re,tp", effect: { name: "re", player: "tp" } }, players: {} },
  // "You can activate this card from your hand" while its condition holds (Synchro Emergency), with no value as in
  // MyCard's 30 scripts that give it to the card itself
  TRAP_ACT_IN_HAND: {
    values: ["NONE"],
    onlyThisCard: "12 of MyCard's 15 that give it to other Traps set a card's number as its value, which utility.lua and procedure.lua don't read",
  },
  // "You can activate this card the turn it was Set" (Maliss <C> MTP-07, Traptrix Holeutea), with optional SetCost
  TRAP_ACT_IN_SET_TURN: {
    values: ["NONE"],
    onlyThisCard: "only written on the Trap card itself",
  },
  // "It can be activated this turn" on a Set Quick-Play Spell (Dominusteer Rosepamela, Makyura, Paleozoic Cambroraster)
  QP_ACT_IN_SET_TURN: {
    values: ["NONE"],
    onlyThisCard: "only written on the Quick-Play Spell card itself",
  },
  // "You can activate 'Runick' Quick-Play Spell Cards from your hand during your opponent's turn" (Runick Fountain)
  QP_ACT_IN_NTPHAND: { values: ["NONE"] },
  // "Your opponent cannot target this card for attacks" (Selene, Ra - Sphere Mode): aux.imval1 or filter
  CANNOT_BE_BATTLE_TARGET: { values: ["NONE", "NUMBER", "FILTER"], none: "1", checks: { params: "e,c", checked: "c" } },
  // "Your opponent takes no further damage this turn" (Evilswarm Exciton Knight) / "any damage your opponent takes is halved" (Pot of Prosperity)
  CHANGE_DAMAGE: {
    values: ["NUMBER", "CONSTANT"],
    checks: { params: "e,re,val,r,rp,rc", effect: { name: "re", player: "rp" }, r: "r" },
    players: {},
  },
  NO_EFFECT_DAMAGE: { values: ["NONE", "NUMBER"], none: "1", players: {} },
  // Negate Trap Monsters in the Monster Zone (Infinite Impermanence)
  DISABLE_TRAPMONSTER: { values: ["NONE"] },
  // Swap original ATK and DEF (Maliss <Q> Red Ransom)
  SWAP_BASE_AD: { values: ["NONE"] },
  // Skip phases (Number 60: Dugares the Timeless, Trirealm Rift Darkness)
  SKIP_DP: { values: ["NONE"], players: {} },
  SKIP_SP: { values: ["NONE"], players: {} },
  SKIP_M1: { values: ["NONE"], players: {} },
  SKIP_BP: { values: ["NONE"], players: {} },
  SKIP_M2: { values: ["NONE"], players: {} },
  SKIP_TURN: { values: ["NONE"], players: {} },
  // Cannot Summon/Set monsters to zones this card points to (Gorgon of Zilofthonia, Topologic Zeroboros)
  MUST_USE_MZONE: { values: ["CONSTANT", "NUMBER"], players: {} },
  // Normal Summon cannot be negated (The Winged Dragon of Ra)
  CANNOT_DISABLE_SUMMON: {
    values: ["NONE"],
    noRange: "ocgcore checks EFFECT_CANNOT_DISABLE_SUMMON during the summon negation window before the monster is on the field",
  },
  // Can be used as the entire Ritual Tribute (Griffoh)
  RITUAL_LEVEL: {
    values: ["NONE", "NUMBER"],
    checks: { params: "e,c", checked: "c" },
    noRange: "ocgcore evaluates EFFECT_RITUAL_LEVEL wherever the monster is Tributed from (hand, field, GY) without SINGLE_RANGE",
  },
  // Treat a monster without a Level (e.g. Link-1) as a Level for this card's Synchro Summon (Cooky★Yummy Way)
  SYNCHRO_LEVEL_EX: { values: ["NUMBER"] },
  // Extra Link Material: Underworld Goddess, Zenna's Deceiving Doll Maidens, and Reincarnation Link (Code of Soul, Salamangreat Shrine)
  EXTRA_LINK_MATERIAL: { values: ["NUMBER", "FILTER"] },
  // Substitute for any 1 "Synchron" Tuner as Synchro Material (Starjunk Synchron, Quickdraw Synchron): MyCard's code 20932152
  SYNCHRO_SUBSTITUTE: {
    values: ["NONE"],
    onlyThisCard: "only written on the monster substituting as a Synchro material",
  },
  // Effect-modification marker (PSY-Framelord Lambda): FIELD + PLAYER_TARGET with SetCode(id)
  MODIFY_EFFECT: { values: ["NONE"], players: {} },
  // Self-referential "cannot choose a monster with the same Attribute/Type for this card's effect" (Trirealm Rift Verdict): player flag bitmask
  CANNOT_CHOOSE: { values: ["NONE"], players: {} },
  // No engine has an EFFECT_ for it: the dialect writes it (activateAsQuick), on cards in places from where the card is
  ACTIVATE_AS_QUICK: { values: ["NONE"] },
};

/** Quickdraw Synchron's card ID, used by MyCard's Synchron Synchro Monsters for `c:IsHasEffect(20932152)`. */
const SYNCHRON_SUBSTITUTE_CODE = 20932152;
const SYNCHRON_ARCHETYPE = 0x1017;

interface CannotChooseSpec {
  property: "ATTRIBUTE" | "RACE";
  ref: string;
  targetCardCode: number;
}

const CANNOT_CHOOSE_PROPS = {
  ATTRIBUTE: { getter: "GetAttribute", checker: "IsAttribute" },
  RACE: { getter: "GetRace", checker: "IsRace" },
} as const;

const cannotChooseFlags = new WeakMap<Script, Map<string, string>>();

function getCannotChooseFlag(script: Script, property: "ATTRIBUTE" | "RACE"): string {
  let map = cannotChooseFlags.get(script);
  if (!map) {
    map = new Map();
    cannotChooseFlags.set(script, map);
  }
  let flag = map.get(property);
  if (!flag) {
    flag = script.autoFlag();
    map.set(property, flag);
  }
  return flag;
}

function parseCannotChoose(applied: Applied): CannotChooseSpec | undefined {
  if (applied.effect !== "CANNOT_CHOOSE") return undefined;
  const rel = applied.cards?.none?.[0]?.relations?.[0];
  if (!rel || (rel.property !== "ATTRIBUTE" && rel.property !== "RACE")) return undefined;
  if (!("differsFrom" in rel) || !rel.differsFrom || !("ref" in rel.differsFrom)) return undefined;
  const req = applied.requires?.[0];
  const targetCardCode =
    req && "effect" in req && req.effect.card?.names?.length === 1 && typeof req.effect.card.names[0] === "number"
      ? req.effect.card.names[0]
      : undefined;
  if (targetCardCode === undefined) return undefined;
  return { property: rel.property, ref: rel.differsFrom.ref, targetCardCode };
}

/**
 * If `card` applies a self-referential `CANNOT_CHOOSE` restriction on `ATTRIBUTE` or `RACE` for its own effects,
 * returns the Lua guard expression to AND into `CHOSEN` move filters on this card.
 */
export function cannotChooseGuard(script: Script, card: CardSchema, move: Move): string | undefined {
  if (move.pick !== "CHOSEN") return undefined;
  const props = new Set<"ATTRIBUTE" | "RACE">();
  const walk = (eff: EffectSchema | undefined) => {
    if (!eff) return;
    for (const a of eff.applies ?? []) {
      const spec = parseCannotChoose(a);
      if (spec && spec.targetCardCode === card.code) props.add(spec.property);
    }
    for (const p of eff.does ?? []) for (const m of p.moves ?? []) if (m.effect) walk(m.effect);
  };
  for (const eff of card.effects ?? []) walk(eff);
  if (!props.size) return undefined;
  const guards = [...props].map((prop) => {
    const flag = getCannotChooseFlag(script, prop);
    const checker = CANNOT_CHOOSE_PROPS[prop].checker;
    return `(Duel.GetFlagEffect(tp,${flag})==0 or not c:${checker}(Duel.GetFlagEffectLabel(tp,${flag})))`;
  });
  return and(guards);
}

const HANDLER_PLAYER = "e:GetHandlerPlayer()";

/**
 * Limits allowed on an effect that applies (`CONTINUOUS`/`CONDITION`/`UNCLASSIFIED`):
 * - `INDESTRUCTABLE_COUNT`: "Once per turn, the first time ... would be destroyed, it is not destroyed" (shared count).
 * - `SUMMON_PROC`: "Once, while this card is face-up on the field, you can Normal Summon ... without Tributing"
 *   (Rahamu, Envoy of the Sacred Tome).
 */
function countedIndestructible(effect: EffectSchema, limit: Limit) {
  const applied = effect.applies?.length === 1 ? effect.applies[0] : undefined;
  if (applied?.effect === "SUMMON_PROC") {
    if ((limit.per !== "TURN" && limit.per !== "WHILE_FACE_UP") || limit.oath) {
      unwritten(`effects: SUMMON_PROC with a limit per ${limit.per}`);
    }
    if (limit.shared !== "COPY" && limit.shared !== "NAME") {
      unwritten(`effects: SUMMON_PROC with a limit shared by ${limit.shared}`);
    }
    return;
  }
  if (applied?.effect !== "INDESTRUCTABLE_COUNT") unwritten(`effects: a ${effect.kind} effect with limit on what isn't INDESTRUCTABLE_COUNT`);
  if (limit.per !== "TURN" || limit.shared !== "COPY" || limit.oath) unwritten(`effects: INDESTRUCTABLE_COUNT with a limit per ${limit.per} shared by ${limit.shared}`);
  if (applied.noTurnReset) unwritten("effects: INDESTRUCTABLE_COUNT with a limit and no turn reset");
  if (applied.value !== undefined && applied.value !== 1) unwritten("effects: INDESTRUCTABLE_COUNT with a limit, more than once for each card");
}

/**
 * A CONDITION effect triggered by an event that registers a restriction (`"You can only Link/Synchro Summon X once per
 * turn"` — Galatea-I, Marincess Blue Slug/Sea Angel, Prank-Kids Meow-Meow-Mu, Accel Synchron): written as an
 * `EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS` `EVENT_SPSUMMON_SUCCESS` listener that registers the `PLAYER_EFFECT`
 * `EFFECT_CANNOT_SPECIAL_SUMMON` for that Summon type, matching MyCard's idiom and preserving the distinction from
 * `SetSPSummonOnce` (which blocks every Special Summon, not just that Summon method).
 */
function writeConditionEvent(script: Script, card: CardSchema, effect: EffectSchema, context?: WriterContext) {
  only(effect, ["event", "eventOf", "from", "flags", "description", "requires", "does"], "a CONDITION effect");
  const scope = effect.eventOf === "ANY" ? "EFFECT_TYPE_FIELD" : "EFFECT_TYPE_SINGLE";
  const sets: string[] = [];
  if (effect.description !== undefined) sets.push(`SetDescription(${script.description(effect.description)})`);
  sets.push(`SetType(${scope}+EFFECT_TYPE_CONTINUOUS)`);
  if (effect.flags?.length) sets.push(`SetProperty(${mask(effect.flags.map(flag))})`);
  sets.push(`SetCode(${eventConstant(effect.event!)})`);
  if (scope === "EFFECT_TYPE_FIELD" && effect.from?.length) sets.push(`SetRange(${locations(effect.from)})`);
  const globalCheck = createGlobalCheckResolver(script, "tp");
  const moveCtx = createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck });
  if (effect.requires?.length) {
    const condExpr = conditions(effect.requires, {
      script,
      tp: "tp",
      e: "e",
      eg: "eg",
      ep: "ep",
      ev: "ev",
      re: "re",
      r: "r",
      rp: "rp",
      counted: moveCtx.counted,
      globalCheck,
    });
    sets.push(`SetCondition(${script.fn("regcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${condExpr}`])})`);
  }
  const opLines = buildOperationLines(moveCtx);
  sets.push(`SetOperation(${script.fn("regop", "e,tp,eg,ep,ev,re,r,rp", opLines)})`);
  const condFlags = (effect.flags ?? []).filter((f) => f === "CANNOT_DISABLE" || f === "UNCOPYABLE");
  if (condFlags.length) {
    script.bridge("condition-effect-flags", { sets, atoms: condFlags.map((f) => `Property +${f}`) });
  }
  script.effect(sets);
}

function writeApplying(script: Script, card: CardSchema, effect: EffectSchema, context?: WriterContext) {
  if (effect.kind === "CONDITION" && effect.event && effect.does?.length && !effect.applies?.length) {
    writeConditionEvent(script, card, effect, context);
    return;
  }
  const allowedFields = [
    "from",
    "applies",
    "requires",
    "flags",
    "description",
    "limit",
    ...(effect.kind === "CONDITION" ? ["cost"] : []),
  ];
  only(effect, allowedFields, `a ${effect.kind} effect`);
  if (!effect.applies?.length) unwritten(`effects: a ${effect.kind} effect that applies nothing`);
  if (effect.cost?.length) {
    const costOk = effect.applies.every(
      (a) => a.effect === "TRAP_ACT_IN_SET_TURN" || a.effect === "QP_ACT_IN_SET_TURN" || a.effect === "TRAP_ACT_IN_HAND",
    );
    if (!costOk) unwritten(`effects: a ${effect.kind} effect with cost on ${effect.applies.map((a) => a.effect).join(",")}`);
  }
  if (effect.limit) countedIndestructible(effect, effect.limit);
  // Non-CONDITION effects should only carry explicit property flags we support cleanly
  if (effect.kind !== "CONDITION" && effect.flags?.length) {
    const allowed = new Set(["CANNOT_DISABLE", "UNCOPYABLE", "CLIENT_HINT", "IGNORE_IMMUNE", "SET_AVAILABLE", "SINGLE_RANGE"]);
    if (effect.flags.some((f) => !allowed.has(f))) unwritten(`effects: a ${effect.kind} effect with flags ${effect.flags.join(",")}`);
  }
  const counted = collectCountedNeeds(effect);
  const globalCheck = createGlobalCheckResolver(script, HANDLER_PLAYER);
  const contMatCheck =
    script.dialect.engine !== "edopro" && effect.kind === "CONTINUOUS"
      ? extractTriggerMaterialCheck(effect.requires)
      : undefined;
  let condition: string | undefined;
  if (contMatCheck) {
    let summonMethod: string | undefined;
    const rem: NonNullable<EffectSchema["requires"]> = [];
    for (const cond of contMatCheck.remaining) {
      if (
        !summonMethod &&
        "is" in cond &&
        "who" in cond.is.cards &&
        cond.is.cards.who === "THIS_CARD" &&
        cond.is.filter.summonedBy?.length === 1 &&
        Object.keys(cond.is.filter).length === 1
      ) {
        summonMethod = cond.is.filter.summonedBy[0];
        continue;
      }
      rem.push(cond);
    }
    const flag = script.autoFlag();
    const matExpr = expression(contMatCheck.matFilter, {
      card: "c",
      self: "sc",
      tp: "sc:GetControler()",
      dialect: script.dialect,
      script,
    });
    const filterFn = script.fn("valfilter", "c,sc", [`return ${matExpr}`]);
    writeMaterialCheck(script, {
      targetEffectVar: "",
      mode: "FLAG_ON_SUMMON",
      filterFn,
      summonType: summonMethod ? constant("SUMMON_TYPE_", summonMethod) : undefined,
      flag,
      minCount: contMatCheck.atLeast,
    });
    const flagCond = `e:GetHandler():GetFlagEffect(${flag})>0`;
    const remExpr = rem.length ? conditions(rem, { script, tp: HANDLER_PLAYER, counted, globalCheck }) : undefined;
    condition = script.fn("con", "e", [`return ${and([flagCond, ...(remExpr && remExpr !== "true" ? [remExpr] : [])])}`]);
  } else if (effect.requires?.length) {
    condition = script.fn("con", "e", [`return ${conditions(effect.requires, { script, tp: HANDLER_PLAYER, counted, globalCheck })}`]);
  }
  const costFn = effect.cost?.length
    ? writeCost(createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck: createGlobalCheckResolver(script, "tp") }))
    : undefined;
  // What the card's activation declared, kept in this effect's label (DNA Surgery: e2:SetValue(s.value), e:GetLabel())
  const declared = new Bindings();
  linkedDeclaredBindings(card, effect, declared);
  const bindings = declared.names().length ? declared : undefined;
  if (bindings && effect.applies.length > 1) unwritten("effects: a declared value read by an effect that applies more than one thing");
  for (const applied of effect.applies) {
    if (isGrantLinkProc(applied)) {
      const grant = buildGrantLinkProc(script, effect, applied, condition, false, undefined, () => script.handle(), "c");
      script.setup.push(...grant.before);
      script.effect(grant.sets);
      continue;
    }
    for (const sets of buildAppliedSets(script, card, effect, applied, condition, counted, false, undefined, bindings)) {
      if (costFn) sets.push(`SetCost(${costFn})`);
      script.effect(sets);
    }
  }
}

export type ResetSpec = Reset | string;

/** Where this card is once an effect has done what it does to it: the GY after it is Tributed or sent there as a cost. */
function zoneAfter(effect: EffectSchema): string {
  let zone = effect.from?.length === 1 ? effect.from[0] : undefined;
  const moves = [...(effect.cost ?? []), ...(effect.does ?? []).flatMap((p) => p.moves ?? [])];
  for (const m of moves) {
    if (!(m.cards && "who" in m.cards && m.cards.who === "THIS_CARD")) continue;
    if (["TRIBUTE", "TO_GRAVE", "DISCARD"].includes(m.move)) zone = "GRAVE";
    else if (m.move === "BANISH" && !m.until?.length) zone = "REMOVED";
    else if (!["GIVE_EFFECT", "PLAYER_EFFECT", "REVEAL", "ADD_COUNTER", "REMOVE_COUNTER"].includes(m.move))
      unwritten(`moves: an activated effect given to this card after ${m.move} moves it`);
  }
  return zone ?? unwritten("moves: an activated effect given to this card, where this card is isn't known");
}

/**
 * A TRIGGER effect an effect gives this card (Stardust Dragon's "During the End Phase, if this effect was activated this
 * turn: You can Special Summon this card from your GY"): MyCard's c44508094.lua writes it as an effect of the card from
 * the start, in the zone the card is in once the giving effect is done, that can be activated only while a flag the
 * giving effect sets is on the card (RegisterFlagEffect, reset as long as the given effect lasts). The lines the giving
 * effect's operation writes: the flag.
 */
export function writeGivenTrigger(
  script: Script,
  card: CardSchema,
  giver: EffectSchema,
  move: Move,
  reset: Reset | undefined,
  context?: WriterContext,
): string[] {
  const eff = move.effect!;
  if (eff.kind !== "TRIGGER") unwritten(`moves: GIVE_EFFECT/PLAYER_EFFECT of a ${eff.kind} effect`);
  if (!(move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) unwritten("moves: GIVE_EFFECT of a TRIGGER effect to a card other than this one");
  if (eff.from?.length) unwritten("moves: GIVE_EFFECT of a TRIGGER effect that says where it is activated from");
  if (!reset?.expr || reset.lines || reset.notThisTurn) unwritten("moves: GIVE_EFFECT of a TRIGGER effect without a reset a flag can have");
  const zone = zoneAfter(giver);
  const flag = script.autoFlag();
  const at = script.setup.length;
  writeEffect(script, card, { ...eff, from: [zone] as EffectSchema["from"] }, context);
  const added = script.setup.slice(at);
  const handles = added.flatMap((line) => /^local (e\d+)=Effect\.CreateEffect\(c\)$/.exec(line)?.[1] ?? []);
  if (handles.length !== 1) unwritten("moves: GIVE_EFFECT of a TRIGGER effect written as more than one effect");
  const [h] = handles;
  if (added.some((line) => line.startsWith(`${h}:SetCondition(`))) unwritten("moves: GIVE_EFFECT of a TRIGGER effect with its own condition");
  const con = script.fn("flagcon", "e,tp,eg,ep,ev,re,r,rp", [`return e:GetHandler():GetFlagEffect(${flag})>0`]);
  const reg = script.setup.lastIndexOf(`c:RegisterEffect(${h})`);
  script.setup.splice(reg, 0, `${h}:SetCondition(${con})`);
  return [`e:GetHandler():RegisterFlagEffect(${flag},${reset.expr},0,${reset.count ?? 1})`];
}

/**
 * Generates statements creating, resetting, and registering temporary effects for `moves.ts` (`GIVE_EFFECT` /
 * `PLAYER_EFFECT`), including delayed `AUTO` effects (`Mulcharmy` 3-effect deferral, `PHASE_END` cleanup).
 */
export function writeTemporaryEffectLines(
  script: Script,
  card: CardSchema,
  ownerVar: string,
  targetVar: string,
  eff: EffectSchema,
  reset?: ResetSpec,
  targetTp?: string,
  bindings?: Bindings,
  context?: WriterContext,
  occurrence?: number,
): string[] {
  const resetObj = typeof reset === "string" ? { expr: reset } : reset;
  if (occurrence !== undefined && (eff.kind !== "AUTO" || !Number.isInteger(occurrence) || occurrence < 1)) {
    unwritten(`moves: a temporary ${eff.kind} effect on occurrence ${occurrence}`);
  }

  if (eff.kind === "AUTO") {
    if (script.dialect.engine === "edopro") unwritten("edopro: temporary AUTO effect");
    if (eff.event === "DAMAGE_REPLACE" && eff.replaces && "damage" in eff.replaces) {
      const dmg = eff.replaces.damage;
      const dmgTarget = dmg.player === "OPPONENT" ? "0,1" : dmg.player === "BOTH" ? "1,1" : "1,0";
      const rMask = mask(dmg.reasons.map((r: string) => constant("REASON_", r)));
      const resetExpr = resetObj?.expr ?? "RESET_PHASE+PHASE_END";
      const onceFlag = eff.limit?.count === 1;
      const flagCode = onceFlag ? script.dialect.flagCode(0) : undefined;
      if (onceFlag) script.reserveFlags(0);
      const valBody = onceFlag
        ? [
            "local tp=e:GetHandlerPlayer()",
            `if bit.band(r,${rMask})~=0 then`,
            `\tDuel.RegisterFlagEffect(tp,${flagCode},${resetExpr},0,1)`,
            "\treturn 0",
            "end",
            "return val",
          ]
        : [`if bit.band(r,${rMask})~=0 then return 0 end`, "return val"];
      const damVal = script.fn("damval", "e,re,val,r,rp,rc", valBody);
      const damCon = onceFlag
        ? script.fn("damcon", "e", [`return Duel.GetFlagEffect(e:GetHandlerPlayer(),${flagCode})==0`])
        : undefined;
      const out: string[] = [
        `local e1=Effect.CreateEffect(${ownerVar})`,
        "e1:SetType(EFFECT_TYPE_FIELD)",
        "e1:SetCode(EFFECT_CHANGE_DAMAGE)",
        "e1:SetProperty(EFFECT_FLAG_PLAYER_TARGET)",
        `e1:SetTargetRange(${dmgTarget})`,
        ...(damCon ? [`e1:SetCondition(${damCon})`] : []),
        `e1:SetValue(${damVal})`,
        `e1:SetReset(${resetExpr})`,
        `Duel.RegisterEffect(e1,${targetTp ?? "tp"})`,
      ];
      if (dmg.reasons.includes("EFFECT")) {
        out.push(
          "local e2=e1:Clone()",
          "e2:SetCode(EFFECT_NO_EFFECT_DAMAGE)",
          "e2:SetValue(1)",
          `Duel.RegisterEffect(e2,${targetTp ?? "tp"})`,
        );
      }
      return out;
    }
    if (!eff.event || !eff.does?.length) unwritten("moves: temporary AUTO without event or does");

    const globalCheck = createGlobalCheckResolver(script, "tp");
    const autoMoves = eff.does.flatMap((p) => p.moves ?? []);
    if (
      occurrence === undefined &&
      targetTp &&
      eff.event === "SPSUMMON_SUCCESS" &&
      eff.does.length === 1 &&
      !eff.does[0].optional &&
      autoMoves.length > 0 &&
      autoMoves.some((m) => m.move === "DRAW" || m.move === "ADD_COUNTER")
    ) {
      if (resetObj?.notThisTurn) unwritten("moves: a chain-solving deferral lasting until the next turn");
      // Inside an operation: its effects are named there, as writeTemporaryEffectLines names its own (e1, e2...)
      let n = 0;
      return buildDeferredThreeEffectAutoLines(script, eff, {
        ownerVar,
        targetTp,
        reset: resetObj,
        globalCheck,
        renderMove: (m) => writeCoreMove(m, createMoveContext(script, card, eff, { tokenStats: context?.tokenStats, globalCheck })).lines,
        handle: () => `e${++n}`,
      });
    }

    if (!targetTp) unwritten("moves: temporary AUTO without player target");

    // Tier 5: Operation -> delayed AUTO via fid flag + SetLabel/SetLabelObject
    const effJson = JSON.stringify(eff);
    const usedRefs = (bindings?.names() ?? []).filter((r) => effJson.includes(JSON.stringify(r)));
    const usedMoved = [...new Set([...effJson.matchAll(/"moved":"([A-Z_]+)"/g)].map((m) => m[1]))].filter((mv) =>
      Boolean(bindings?.getMoved(mv)?.cardsExpr),
    );
    let labelPreLines: string[] = [];
    let labelSetLines: string[] = [];
    let passedKind: "card" | "group" | undefined;
    let fidFilterFn: string | undefined;
    let wrapIfVar: string | undefined;
    let wrapIfCond: string | undefined;
    const childBindings = new Bindings();
    const childMoved: [string, { cardsExpr: string }][] = [];

    if (usedRefs.length === 1) {
      const refName = usedRefs[0];
      const b = bindings!.get(refName)!;
      if (b.kind === "card" || (b.kind === "group" && b.maxOne)) {
        const parentExpr = bindings!.singleCardExpr(refName)!;
        script.reserveFlags(0);
        const fidFlag = script.dialect.flagCode(0);
        const isSimple = /^[a-zA-Z_]\w*$/.test(parentExpr);
        const cardVar = isSimple ? parentExpr : "ac";
        labelPreLines = [
          ...(isSimple ? [] : [`local ac=${parentExpr}`]),
          "local fid=e:GetHandler():GetFieldID()",
          `${cardVar}:RegisterFlagEffect(${fidFlag},RESET_EVENT+RESETS_STANDARD,0,1,fid)`,
        ];
        if (!isSimple) wrapIfVar = "ac";
        labelSetLines = ["e1:SetLabel(fid)", `e1:SetLabelObject(${cardVar})`];
        passedKind = "card";
        childBindings.bindCard(refName, "tc", "delayed");
      } else if (b.kind === "group") {
        const parentExpr = b.expr;
        script.reserveFlags(0);
        const fidFlag = script.dialect.flagCode(0);
        fidFilterFn = script.fn("fidfilter", "c,fid", [`return c:GetFlagEffectLabel(${fidFlag})==fid`]);
        labelPreLines = [
          "local fid=e:GetHandler():GetFieldID()",
          `for fc in aux.Next(${parentExpr}) do`,
          `\tfc:RegisterFlagEffect(${fidFlag},RESET_EVENT+RESETS_STANDARD,0,1,fid)`,
          "end",
          `${parentExpr}:KeepAlive()`,
        ];
        labelSetLines = ["e1:SetLabel(fid)", `e1:SetLabelObject(${parentExpr})`];
        passedKind = "group";
        childBindings.bindGroup(refName, "dg", "delayed");
      } else {
        unwritten("moves: temporary AUTO referencing unpassable parent locals");
      }
    } else if (usedRefs.length > 1) {
      unwritten("bindings: more than one card/group ref across delayed AUTO boundary");
    } else if (usedMoved.length === 1) {
      const mv = usedMoved[0];
      const parentExpr = bindings!.getMoved(mv)!.cardsExpr!;
      script.reserveFlags(0);
      const fidFlag = script.dialect.flagCode(0);
      fidFilterFn = script.fn("fidfilter", "c,fid", [`return c:GetFlagEffectLabel(${fidFlag})==fid`]);
      const isSimple = /^[a-zA-Z_]\w*$/.test(parentExpr);
      const grpVar = isSimple ? parentExpr : "ag";
      labelPreLines = [
        ...(isSimple ? [] : [`local ag=${parentExpr}`]),
        "local fid=e:GetHandler():GetFieldID()",
        `for fc in aux.Next(${grpVar}) do`,
        `\tfc:RegisterFlagEffect(${fidFlag},RESET_EVENT+RESETS_STANDARD,0,1,fid)`,
        "end",
        `${grpVar}:KeepAlive()`,
      ];
      wrapIfCond = `${grpVar} and #${grpVar}>0`;
      labelSetLines = ["e1:SetLabel(fid)", `e1:SetLabelObject(${grpVar})`];
      passedKind = "group";
      childMoved.push([mv, { cardsExpr: "dg" }]);
    } else if (usedMoved.length > 1) {
      unwritten("bindings: more than one moved group ref across delayed AUTO boundary");
    } else if (ownerVar === "e:GetHandler()" && autoMoves.some((m) => m.cards && "who" in m.cards && m.cards.who === "THIS_CARD")) {
      // What it does to this card is done only while this card hasn't moved since (Revival Jam: "Special Summon this card
      // during your next Standby Phase" from the GY it is in; MyCard's flag with RESET_EVENT+RESETS_STANDARD)
      script.reserveFlags(0);
      labelPreLines = [
        "local fid=e:GetHandler():GetFieldID()",
        `e:GetHandler():RegisterFlagEffect(${script.dialect.flagCode(0)},RESET_EVENT+RESETS_STANDARD,0,1,fid)`,
      ];
      labelSetLines = ["e1:SetLabel(fid)", "e1:SetLabelObject(e:GetHandler())"];
      passedKind = "card";
    }

    // Not in the turn it is made: the turn it was made in is kept in its label, after the fid (World Reassembly)
    const notThisTurn = Boolean(resetObj?.notThisTurn);
    if (notThisTurn) {
      labelSetLines = passedKind
        ? ["e1:SetLabel(fid,Duel.GetTurnCount())", ...labelSetLines.filter((l) => !l.startsWith("e1:SetLabel("))]
        : ["e1:SetLabel(Duel.GetTurnCount())"];
    }
    const counted = collectCountedNeeds(eff);
    const conBody: string[] = [];
    if (passedKind === "card") {
      conBody.push(
        "local tc=e:GetLabelObject()",
        `if not tc or tc:GetFlagEffectLabel(${script.dialect.flagCode(0)})~=e:GetLabel() then`,
        "\te:Reset()",
        "\treturn false",
        "end",
      );
    } else if (passedKind === "group") {
      conBody.push(
        "local dg=e:GetLabelObject()",
        `if not dg or not dg:IsExists(${fidFilterFn},1,nil,e:GetLabel()) then`,
        "\tif dg then dg:DeleteGroup() end",
        "\te:Reset()",
        "\treturn false",
        "end",
      );
    }
    if (notThisTurn) conBody.push(`if Duel.GetTurnCount()==${passedKind ? "select(2,e:GetLabel())" : "e:GetLabel()"} then return false end`);
    if (eff.requires?.length) {
      const reqExpr = conditions(eff.requires, {
        script,
        tp: "tp",
        e: "e",
        eg: "eg",
        ep: "ep",
        ev: "ev",
        re: "re",
        r: "r",
        rp: "rp",
        bindings: childBindings,
        counted,
        globalCheck,
      });
      conBody.push(`return ${reqExpr}`);
    } else {
      conBody.push("return true");
    }
    const conFn = passedKind || notThisTurn || eff.requires?.length ? script.fn("autcon", "e,tp,eg,ep,ev,re,r,rp", conBody) : undefined;

    const autoCtx = createMoveContext(script, card, eff, { tokenStats: context?.tokenStats, globalCheck });
    for (const [k, v] of childBindings.entriesList()) autoCtx.bindings.set(k, v);
    for (const [mv, info] of childMoved) autoCtx.bindings.bindMoved(mv, info);
    const rawOpLines = buildOperationLines(autoCtx, { allowMode: true });
    if (notThisTurn && rawOpLines.some((l) => /\be:(Get|Set)Label\(/.test(l))) unwritten("moves: a temporary AUTO effect until the next turn that uses its label");
    // Applies on the occurrence-th time its event comes: each time counts in the label (after the fid, when there is
    // one), as c75500286.lua counts its Standby Phases
    const counting = occurrence !== undefined && occurrence > 1;
    if (counting && notThisTurn) unwritten("moves: a temporary AUTO effect counting occurrences until the next turn");
    if (counting) {
      if (rawOpLines.some((l) => /\be:(Get|Set)Label\(/.test(l)) || labelSetLines.some((l) => !/^e1:SetLabel(Object)?\(/.test(l))) {
        unwritten("moves: a temporary AUTO effect counting occurrences in a label it uses");
      }
      labelSetLines = passedKind ? ["e1:SetLabel(fid,0)", ...labelSetLines.filter((l) => !l.startsWith("e1:SetLabel("))] : ["e1:SetLabel(0)"];
    }
    const countLines = !counting
      ? []
      : passedKind
        ? ["local fid,ct=e:GetLabel()", "ct=ct+1", "e:SetLabel(fid,ct)", `if ct<${occurrence} then return end`]
        : ["local ct=e:GetLabel()+1", "e:SetLabel(ct)", `if ct<${occurrence} then return end`];
    const opHeader =
      passedKind === "card"
        ? ["local tc=e:GetLabelObject()"]
        : passedKind === "group"
          ? [`local dg=e:GetLabelObject():Filter(${fidFilterFn},nil,e:GetLabel())`]
          : [];
    const opFooter = passedKind === "group" ? ["e:GetLabelObject():DeleteGroup()"] : [];
    const opLines = [...countLines, ...opHeader, ...rawOpLines, ...opFooter];
    const opFn = script.fn("autop", "e,tp,eg,ep,ev,re,r,rp", opLines);

    const regLines = [
      `local e1=Effect.CreateEffect(${ownerVar})`,
      "e1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
      `e1:SetCode(${eventConstant(eff.event)})`,
      ...(eff.limit ? [`e1:${limitCall(script, eff.limit)}`] : []),
      ...labelSetLines,
      ...(conFn ? [`e1:SetCondition(${conFn})`] : []),
      `e1:SetOperation(${opFn})`,
      ...(resetObj?.lines ? resetObj.lines("e1") : resetObj?.expr ? [`e1:SetReset(${resetObj.expr})`] : []),
      `Duel.RegisterEffect(e1,${targetTp})`,
    ];
    if (wrapIfVar || wrapIfCond) {
      const cond = wrapIfCond ?? wrapIfVar!;
      const hasDecl = labelPreLines[0]?.startsWith("local ");
      return [
        ...(hasDecl ? [labelPreLines[0]] : []),
        `if ${cond} then`,
        ...[...(hasDecl ? labelPreLines.slice(1) : labelPreLines), ...regLines].map((l) => `\t${l}`),
        "end",
      ];
    }
    return [...labelPreLines, ...regLines];
  }

  // An effect activated as a Chain Link (Stardust Dragon's "During the End Phase … you can Special Summon this card")
  if (!["CONTINUOUS", "UNCLASSIFIED", "CONDITION"].includes(eff.kind)) unwritten(`moves: GIVE_EFFECT/PLAYER_EFFECT of a ${eff.kind} effect`);
  if (!eff.applies?.length) unwritten("moves: GIVE_EFFECT/PLAYER_EFFECT without applies");
  const counted = collectCountedNeeds(eff);
  const globalCheck = createGlobalCheckResolver(script, HANDLER_PLAYER);
  const condition = eff.requires?.length
    ? script.fn("con", "e", [`return ${conditions(eff.requires, { script, tp: HANDLER_PLAYER, counted, bindings, globalCheck })}`])
    : undefined;
  const lines: string[] = [];
  let idx = 1;
  // A value worked out as the effect is given (Artmage Finmel's "their ATK become halved") is of the card it is given to
  const valueBindings =
    targetTp || targetVar === "nil"
      ? bindings
      : (bindings ?? new Bindings()).clone({ AFFECTED_CARD: { expr: targetVar, kind: "card", origin: "local" } });
  for (const applied of eff.applies) {
    if (applied.effect === "CANNOT_CHOOSE") {
      const cc = parseCannotChoose(applied);
      if (!cc || cc.targetCardCode !== card.code) {
        unwritten("effects: EFFECT_CANNOT_CHOOSE other than same-card ATTRIBUTE/RACE restriction");
      }
      if (!targetTp) unwritten("effects: EFFECT_CANNOT_CHOOSE without player target");
      if (!resetObj?.expr || resetObj.lines) unwritten("effects: EFFECT_CANNOT_CHOOSE without a simple reset");
      const cardExpr = valueBindings?.singleCardExpr(cc.ref);
      if (!cardExpr) unwritten(`effects: EFFECT_CANNOT_CHOOSE unresolved ref ${cc.ref}`);
      const flag = getCannotChooseFlag(script, cc.property);
      const getter = CANNOT_CHOOSE_PROPS[cc.property].getter;
      lines.push(
        `local cc_c=${cardExpr}`,
        "if cc_c then",
        `\tlocal cc_v=cc_c:${getter}()`,
        `\tlocal cc_l=Duel.GetFlagEffectLabel(${targetTp},${flag})`,
        "\tif cc_l then",
        `\t\tDuel.SetFlagEffectLabel(${targetTp},${flag},bit.bor(cc_l,cc_v))`,
        "\telse",
        `\t\tDuel.RegisterFlagEffect(${targetTp},${flag},${resetObj.expr},0,${resetObj.count ?? 1},cc_v)`,
        "\tend",
        "end",
      );
      continue;
    }
    if (isGrantLinkProc(applied)) {
      const grant = buildGrantLinkProc(script, eff, applied, condition, true, resetObj, () => `e${idx++}`, ownerVar);
      lines.push(...grant.before);
      const eVar = `e${idx++}`;
      lines.push(`local ${eVar}=Effect.CreateEffect(${ownerVar})`);
      for (const s of grant.sets) lines.push(`${eVar}:${s}`);
      if (resetObj?.lines) lines.push(...resetObj.lines(eVar));
      if (targetTp) lines.push(`Duel.RegisterEffect(${eVar},${targetTp})`);
      else lines.push(`${targetVar}:RegisterEffect(${eVar})`);
      continue;
    }
    for (const sets of buildAppliedSets(script, card, eff, applied, condition, counted, true, resetObj, valueBindings)) {
      const eVar = `e${idx++}`;
      lines.push(`local ${eVar}=Effect.CreateEffect(${ownerVar})`);
      for (const s of sets) lines.push(`${eVar}:${s}`);
      if (resetObj?.lines) lines.push(...resetObj.lines(eVar));
      if (targetTp) lines.push(`Duel.RegisterEffect(${eVar},${targetTp})`);
      else lines.push(`${targetVar}:RegisterEffect(${eVar})`);
    }
  }
  return lines;
}

function canMatchFacedown(filter: CardFilter | undefined): boolean {
  if (!filter) return true;
  if (filter.states?.includes("FACEUP")) return false;
  for (const [k, v] of Object.entries(filter)) {
    if (v === undefined) continue;
    // A card's physical zone on the field (SEQUENCE) is public even while face-down (e.g. Elfnotes: Welcome Home).
    if (k === "numbers") {
      if (Object.keys(v as Record<string, unknown>).some((nk) => nk !== "SEQUENCE")) return false;
      continue;
    }
    if (k !== "states" && k !== "types" && k !== "controller" && k !== "places") return false;
  }
  if (filter.types?.some((t) => t !== "MONSTER" && t !== "SPELL" && t !== "TRAP")) return false;
  return true;
}

function isBattleOnlyDestroy(requires: Applied["requires"]): boolean {
  return Boolean(
    requires?.length === 1 &&
      "reasons" in requires[0] &&
      requires[0].reasons.length === 1 &&
      requires[0].reasons[0] === "BATTLE",
  );
}

/** Builds `Set*` call lists for one `Applied` item (returning usually 1 effect, occasionally empty when dialect emits a helper). */
type EventPlayerCheck = { player: { which: "EVENT"; is: "OWN" | "OPPONENT" | "BOTH" } };
/** RML's check of the player an event is about ("the damage your opponent takes"), and no more. */
/**
 * What a ban on banishing is asked, which RML's checks of "the effect" read (MyCard's Black Chaos, Icejade Gymir Aegirine):
 * the effect that banishes is by effect and not a redirect, and is there to be asked about (a cost and a rule have no
 * `re` to check).
 */
function removalChecks(code: string, requires: NonNullable<Applied["requires"]>, holds: string): string {
  if (code !== "CANNOT_REMOVE") return holds;
  const reasoned = requires.some((r) => "reasons" in r);
  const byEffect = requires.some((r) => "effect" in r);
  const guards = [...(byEffect && !reasoned ? ["r&REASON_EFFECT~=0", "r&REASON_REDIRECT==0"] : []), ...(/\bre:/.test(holds) ? ["re"] : [])];
  return and([...guards, holds]);
}

function isEventPlayerCheck(check: unknown): check is EventPlayerCheck {
  if (typeof check !== "object" || check === null || !("player" in check)) return false;
  const p = (check as { player: Record<string, unknown> }).player;
  return p.which === "EVENT" && typeof p.is === "string" && Object.keys(p).length === 2;
}

function buildAppliedSets(
  script: Script,
  card: CardSchema,
  effect: EffectSchema,
  applied: Applied,
  condition: string | undefined,
  counted: Need[],
  temporary: boolean,
  reset?: { expr?: string; lines?: (eVar: string) => string[] },
  bindings?: Bindings,
): string[][] {
  const code = applied.effect;
  if (code === "GRANT") unwritten(`effects: EFFECT_${code} isn't written yet`);
  if (code === "CANNOT_CHOOSE") {
    unwritten("effects: EFFECT_CANNOT_CHOOSE outside a temporary PLAYER_EFFECT");
  }
  if (code === "SUMMON_PROC") {
    const to = applied.to;
    if (!(typeof to === "object" && "places" in to)) {
      unwritten("effects: EFFECT_SUMMON_PROC without target places");
    }
    const sets: string[] = [];
    sets.push(`SetDescription(${script.description(effect.description)})`);
    sets.push("SetType(EFFECT_TYPE_FIELD)");
    sets.push("SetCode(EFFECT_SUMMON_PROC)");
    const from = effect.from ?? [];
    if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
    const flags: string[] = [];
    if (applied.noTurnReset || effect.limit?.per === "WHILE_FACE_UP") flags.push(flag("NO_TURN_RESET"));
    for (const f of effect.flags ?? []) {
      const c = flag(f);
      if (!flags.includes(c)) flags.push(c);
    }
    if (flags.length) sets.push(`SetProperty(${mask(flags)})`);
    sets.push(`SetTargetRange(${locations(to.places.own)},${locations(to.places.opponent)})`);
    if (effect.limit) {
      if (effect.limit.shared === "NAME") {
        script.reserveFlags(effect.limit.counter);
        sets.push(`SetCountLimit(${effect.limit.count},${script.dialect.flagCode(effect.limit.counter)})`);
      } else {
        sets.push(`SetCountLimit(${effect.limit.count})`);
      }
    }
    const condChecks = ["minc==0", "Duel.GetLocationCount(c:GetControler(),LOCATION_MZONE)>0"];
    if (condition) condChecks.push(`${condition}(e)`);
    const ntcon = script.fn("ntcon", "e,c,minc", ["if c==nil then return true end", `return ${and(condChecks)}`]);
    sets.push(`SetCondition(${ntcon})`);
    if (applied.cards) {
      const tf = targetFunction(script, applied.cards, "nttg");
      if (tf !== "nil") sets.push(`SetTarget(${tf})`);
    }
    if (reset?.expr && !reset?.lines) sets.push(`SetReset(${reset.expr})`);
    return [sets];
  }
  const spec = EFFECTS[code] ?? unwritten(`effects: EFFECT_${code} isn't written yet`);
  if (spec.onlyThisCard && applied.to !== "THIS_CARD") unwritten(`effects: EFFECT_${code} on other cards (${spec.onlyThisCard})`);
  const from = effect.from ?? [];

  // Whose battle damage it changes: RML's check of the event's player, which MyCard's aux.ChangeBattleDamage(player,value) reads
  let battleDamagePlayer: 0 | 1 | undefined;
  if (code === "CHANGE_BATTLE_DAMAGE" && applied.requires?.length) {
    const at = applied.requires.findIndex(isEventPlayerCheck);
    if (at >= 0) {
      const side = (applied.requires[at] as EventPlayerCheck).player.is;
      if (side === "BOTH") unwritten("effects: EFFECT_CHANGE_BATTLE_DAMAGE of either player's damage, with checks");
      if (typeof applied.value !== "string" && typeof applied.value !== "number") {
        unwritten("effects: EFFECT_CHANGE_BATTLE_DAMAGE with a value that is not a number or constant, and checks of the player");
      }
      battleDamagePlayer = side === "OPPONENT" ? 1 : 0;
      applied = { ...applied, requires: applied.requires.filter((_, i) => i !== at) };
    }
  }
  // What it checks of the duel, rather than of what its value function is given, is the effect's condition
  if ((spec.conditionChecks || battleDamagePlayer !== undefined) && applied.requires?.length) {
    const holds = conditions(applied.requires, {
      script,
      tp: HANDLER_PLAYER,
      counted,
      bindings,
      globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
    });
    condition = script.fn("con", "e", [`return ${and([...(condition ? [`${condition}(e)`] : []), holds])}`]);
    applied = { ...applied, requires: undefined };
  }

  if (
    !temporary &&
    code === "CHANGE_CODE" &&
    applied.to === "THIS_CARD" &&
    from.length &&
    typeof applied.value === "number" &&
    !applied.cards &&
    !applied.requires &&
    !effect.flags?.length &&
    script.dialect.writeChangeCode(script, card, applied.value, from, condition)
  ) {
    return [];
  }

  // Special passive idiom: HAND_SYNCHRO (c42781164.lua)
  if (code === "HAND_SYNCHRO") {
    if (applied.to !== "THIS_CARD") unwritten("effects: HAND_SYNCHRO not on THIS_CARD");
    const handFlags = new Set(["CANNOT_DISABLE", "UNCOPYABLE", ...(effect.flags ?? []), "SPSUM_PARAM"]);
    const mzoneConds = [...(from.length ? [`e:GetHandler():IsLocation(${locations(from)})`] : [])];
    if (condition) mzoneConds.push(`${condition}(e)`);
    const condFn = mzoneConds.length
      ? mzoneConds.length === 1 && from.length && !condition
        ? script.fn("syncon", "e", [`return e:GetHandler():IsLocation(${locations(from)})`])
        : script.fn("syncon", "e", [`return ${and(mzoneConds)}`])
      : undefined;
    const stripped: CardFilter = { ...(applied.cards ?? {}) };
    delete stripped.places;
    const tf = targetFunctionWithMaterial(script, stripped, "SYNCHRO", "tfilter");
    const sets = [
      "SetType(EFFECT_TYPE_SINGLE)",
      `SetProperty(${mask([...handFlags].map(flag))})`,
      ...(condFn ? [`SetCondition(${condFn})`] : []),
      "SetCode(EFFECT_HAND_SYNCHRO)",
      `SetTargetRange(0,${typeof applied.value === "number" ? applied.value : 1})`,
      `SetTarget(${tf})`,
      ...(reset?.expr && !reset?.lines ? [`SetReset(${reset.expr})`] : []),
    ];
    return [sets];
  }

  const flags = [...(effect.flags ?? []).map(flag)];
  const addFlag = (name: string) => {
    const f = flag(name);
    if (!flags.includes(f)) flags.push(f);
  };
  if (applied.noTurnReset) addFlag("NO_TURN_RESET");
  const sets: string[] = [];
  const to = applied.to;

  // In ocgcore, EFFECT_TO_GRAVE_REDIRECT across off-field locations requires IGNORE_RANGE, SET_AVAILABLE (for face-down
  // cards), and IGNORE_IMMUNE (unaffected cards sent to GY are still redirected).
  if (typeof to === "object" && "places" in to && code === "TO_GRAVE_REDIRECT") {
    addFlag("SET_AVAILABLE");
    addFlag("IGNORE_RANGE");
    addFlag("IGNORE_IMMUNE");
  }
  if (code === "QP_ACT_IN_SET_TURN" || code === "TRAP_ACT_IN_SET_TURN") {
    addFlag("SET_AVAILABLE");
  }
  if (typeof to === "object" && "places" in to && code === "CANNOT_DISABLE_SUMMON") {
    addFlag("IGNORE_RANGE");
    addFlag("SET_AVAILABLE");
  }
  if (
    typeof to === "object" &&
    "places" in to &&
    ((code === "SYNCHRO_LEVEL_EX" && from.includes("EXTRA")) || (code === "EXTRA_LINK_MATERIAL" && from.includes("EXTRA")))
  ) {
    addFlag("IGNORE_IMMUNE");
  }
  // In ocgcore, EFFECT_TYPE_FIELD skips face-down cards unless EFFECT_FLAG_SET_AVAILABLE is set; protection effects
  // whose filter can match face-down cards (e.g. "each card you control", "Spells/Traps you control") need it.
  if (
    typeof to === "object" &&
    "places" in to &&
    (code === "INDESTRUCTABLE_EFFECT" ||
      code === "CANNOT_BE_EFFECT_TARGET" ||
      (code === "INDESTRUCTABLE_COUNT" && !isBattleOnlyDestroy(applied.requires))) &&
    [...(to.places.own ?? []), ...(to.places.opponent ?? [])].some((p) => p !== "PZONE") &&
    canMatchFacedown(applied.cards)
  ) {
    addFlag("SET_AVAILABLE");
  }

  // Where ocgcore reads the target and no value, RML's checks are the target's, with the cards it is about
  const targetChecks = applied.requires?.length && spec.targetChecks ? applied.requires : undefined;
  // A field effect's target keeps RML's face-up check, which ocgcore makes anyway (bridge decision faceup-field-target)
  if (typeof to === "object" && "places" in to && applied.cards?.states?.includes("FACEUP")) script.bridge("faceup-field-target");
  const target = (prefix: string, params = "e,c", also?: string) => {
    const extra = [
      ...(also ? [also] : []),
      ...(targetChecks
        ? [
            removalChecks(
              code,
              targetChecks,
              conditions(targetChecks, {
                script,
                tp: HANDLER_PLAYER,
                ...spec.targetChecks,
                counted,
                globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
              }),
            ),
          ]
        : []),
    ];
    return targetFunction(script, applied.cards ?? {}, prefix, params, extra.length ? and(extra) : undefined);
  };

  if (code === "MODIFY_EFFECT") {
    // MyCard's effect-modification marker (PSY-Framelord Lambda c8802510.lua): FIELD + PLAYER_TARGET with SetCode(id)
    const modifyFlags = [...flags, flag("PLAYER_TARGET")];
    const [own, opponent] =
      typeof to === "object" && "places" in to
        ? [to.places.own?.length ? 1 : 0, to.places.opponent?.length ? 1 : 0]
        : typeof to === "object" && "players" in to
          ? [to.players === "OWN" || to.players === "BOTH" ? 1 : 0, to.players === "OPPONENT" || to.players === "BOTH" ? 1 : 0]
          : unwritten("effects: EFFECT_MODIFY_EFFECT with unsupported target");
    const modSets = [
      "SetType(EFFECT_TYPE_FIELD)",
      `SetProperty(${mask(modifyFlags)})`,
      `SetCode(${script.dialect.flagCode(0)})`,
      ...(from.length && !temporary ? [`SetRange(${locations(from)})`] : []),
      `SetTargetRange(${own},${opponent})`,
      ...(condition ? [`SetCondition(${condition})`] : []),
      ...(reset?.expr && !reset?.lines ? [`SetReset(${reset.expr})`] : []),
    ];
    return [modSets];
  }

  let avoidOppoPlaces: Place[] | undefined;
  let avoidOppoOnly = false;
  if (to === "THIS_CARD") {
    if (applied.cards && code !== "DOUBLE_TRIBUTE" && code !== "NONTUNER" && code !== "SYNCHRO_SUBSTITUTE") {
      unwritten(`effects: the cards EFFECT_${code} on this card is about`);
    }
    sets.push("SetType(EFFECT_TYPE_SINGLE)");
    if (from.length && !spec.noRange && !temporary) {
      flags.unshift(flag("SINGLE_RANGE"));
      sets.push(`SetRange(${locations(from)})`);
      script.bridge("single-range-from-location", {
        sets,
        atoms: ["Property +SINGLE_RANGE", ...[...new Set(from)].map((place) => `Range +${place}`)],
      });
    }
  } else if (to === "EQUIPPED_MONSTER") {
    if (applied.cards) unwritten(`effects: the cards EFFECT_${code} on the equipped monster is about`);
    if (from.some((place) => place !== "SZONE")) unwritten("effects: an equip effect from elsewhere than the Spell & Trap Zone");
    sets.push("SetType(EFFECT_TYPE_EQUIP)");
  } else if (to === "CARD_IT_TARGETS") {
    if (applied.cards) unwritten(`effects: CARD_IT_TARGETS with extra cards filter`);
    sets.push("SetType(EFFECT_TYPE_TARGET)");
  } else if (to === "ATTACHED_TO") {
    if (applied.cards) unwritten(`effects: ATTACHED_TO with extra cards filter`);
    sets.push("SetType(EFFECT_TYPE_XMATERIAL)");
    if (!spec.noRange) {
      addFlag("SINGLE_RANGE");
      sets.push("SetRange(LOCATION_MZONE)");
    }
  } else if (to === "DUEL") {
    sets.push("SetType(EFFECT_TYPE_FIELD)");
    if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
    const tf = target("tg");
    if (tf !== "nil") sets.push(`SetTarget(${tf})`);
  } else if (typeof to === "object" && "places" in to && code === "CANNOT_REMOVE" && targetChecks) {
    // ocgcore asks a card's own and field effects nothing of who banishes it or why, only players': so a ban on banishing
    // cards that RML checks the reason of is the players', with the cards' places in its target (MyCard's Black Chaos:
    // SetTargetRange(1,1), c:IsControler(tp) and c:IsOnField()), asked of either player banishing
    if (!from.length && !temporary) unwritten("effects: a field effect that works from wherever the card is");
    flags.push(flag("PLAYER_TARGET"));
    sets.push("SetType(EFFECT_TYPE_FIELD)");
    if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
    sets.push("SetTargetRange(1,1)");
    const sides: [string, Place[] | undefined][] = [
      [HANDLER_PLAYER, to.places.own],
      [`1-${HANDLER_PLAYER}`, to.places.opponent],
    ];
    const where = sides.filter(([, places]) => places?.length).map(([side, places]) => `(c:IsControler(${side}) and c:IsLocation(${locations(places)}))`);
    sets.push(`SetTarget(${target("rmlimit", spec.players!.target, where.length === 1 ? where[0] : `(${where.join(" or ")})`)})`);
  } else if (typeof to === "object" && "places" in to) {
    if (!from.length && !temporary) unwritten("effects: a field effect that works from wherever the card is");
    sets.push("SetType(EFFECT_TYPE_FIELD)");
    if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
    if (code === "AVOID_BATTLE_DAMAGE" && to.places.opponent?.length) {
      // In ocgcore, EFFECT_AVOID_BATTLE_DAMAGE prevents battle damage to the affected monster's controller, whereas
      // EFFECT_NO_BATTLE_DAMAGE prevents battle damage to the affected monster's opponent. For "You take no battle
      // damage from battles involving [monsters on either field]" (Maliss <P> White Rabbit), own-field monsters use
      // EFFECT_AVOID_BATTLE_DAMAGE and opponent-field monsters must use EFFECT_NO_BATTLE_DAMAGE.
      if (to.places.own?.length) {
        sets.push(`SetTargetRange(${locations(to.places.own)},0)`);
        avoidOppoPlaces = to.places.opponent;
      } else {
        sets.push(`SetTargetRange(0,${locations(to.places.opponent)})`);
        avoidOppoOnly = true;
      }
    } else {
      sets.push(`SetTargetRange(${locations(to.places.own)},${locations(to.places.opponent)})`);
    }
    const tf = target("tg");
    if (tf !== "nil") sets.push(`SetTarget(${tf})`);
  } else if (typeof to === "object" && "players" in to) {
    if (!from.length && !temporary) unwritten("effects: an effect on players that works from wherever the card is");
    const side = to.players;
    const [ownBool, oppoBool] = side === "BOTH" ? [true, true] : side === "OWN" ? [true, false] : [false, true];
    if (code === "EXTRA_SUMMON_COUNT") {
      // Tensu idiom: FIELD effect with Location target ranges (no PLAYER_TARGET) and description. ocgcore checks it
      // on the card being Summoned: the hand, and the Monster Zone for a Gemini Summon (ruling
      // an-extra-normal-summon-can-be-a-gemini-summon)
      const desc = script.description(effect.description);
      sets.push(`SetDescription(${desc})`, "SetType(EFFECT_TYPE_FIELD)");
      if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
      sets.push(`SetTargetRange(${ownBool ? "LOCATION_HAND+LOCATION_MZONE" : "0"},${oppoBool ? "LOCATION_HAND+LOCATION_MZONE" : "0"})`);
      if (applied.cards) {
        const tf = targetFunction(script, applied.cards, "tg");
        if (tf !== "nil") sets.push(`SetTarget(${tf})`);
      }
      sets.push("SetCode(EFFECT_EXTRA_SUMMON_COUNT)");
      if (flags.length) sets.splice(1, 0, `SetProperty(${mask(flags)})`);
      if (condition) sets.push(`SetCondition(${condition})`);
      if (reset?.expr && !reset?.lines) sets.push(`SetReset(${reset.expr})`);
      return [sets];
    }
    if (code === "CANNOT_ATTACK_ANNOUNCE" && applied.cards) {
      // Elfnote June Pride (c5559570.lua): a lock on players binds unaffected monsters (ruling
      // a-lock-on-players-binds-unaffected-monsters), so the monster-targeted FIELD effect needs IGNORE_IMMUNE.
      addFlag("IGNORE_IMMUNE");
      sets.push("SetType(EFFECT_TYPE_FIELD)");
      if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
      sets.push(`SetTargetRange(${ownBool ? "LOCATION_MZONE" : "0"},${oppoBool ? "LOCATION_MZONE" : "0"})`);
      sets.push(`SetTarget(${target("antg")})`);
    } else if (/^CANNOT_BE_(FUSION|SYNCHRO|XYZ|LINK)_MATERIAL$/.test(code)) {
      // Branded / Concours de Cuisine (c14283055.lua): SetTargetRange(0xff,0xff), check player in SetValue
      sets.push("SetType(EFFECT_TYPE_FIELD)");
      if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
      sets.push("SetTargetRange(0xff,0xff)");
      if (applied.cards) {
        const tf = targetFunction(script, applied.cards, "matlimit");
        if (tf !== "nil") sets.push(`SetTarget(${tf})`);
      }
    } else {
      if (!spec.players) unwritten(`effects: EFFECT_${code} given to players`);
      flags.push(flag("PLAYER_TARGET"));
      const [own, opponent] = [ownBool ? 1 : 0, oppoBool ? 1 : 0];
      sets.push("SetType(EFFECT_TYPE_FIELD)");
      if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
      sets.push(`SetTargetRange(${own},${opponent})`);
      if (applied.cards || targetChecks) {
        if (!spec.players.target) unwritten(`effects: the cards EFFECT_${code} on players is about`);
        sets.push(`SetTarget(${target("splimit", spec.players.target)})`);
      }
    }
  } else {
    unwritten(`effects: an effect on ${typeof to === "string" ? to : Object.keys(to)[0]}`);
  }

  const perCardIndestructible =
    code === "INDESTRUCTABLE_COUNT" &&
    !effect.limit &&
    (applied.to === "DUEL" || (typeof applied.to === "object" && "places" in applied.to));

  const quick = code === "ACTIVATE_AS_QUICK" ? activateAsQuick(script, from, applied, temporary || !!reset) : undefined;
  if (code === "SYNCHRO_SUBSTITUTE") {
    const isSynchronTuner =
      applied.cards?.archetypes?.length === 1 &&
      applied.cards.archetypes[0] === SYNCHRON_ARCHETYPE &&
      (!applied.cards.types?.length || (applied.cards.types.length === 1 && applied.cards.types[0] === "TUNER"));
    if (!isSynchronTuner) unwritten("effects: EFFECT_SYNCHRO_SUBSTITUTE for cards other than a Synchron Tuner");
    sets.push(`SetCode(${SYNCHRON_SUBSTITUTE_CODE})`);
  } else {
    sets.push(`SetCode(${quick ? quick.code : avoidOppoOnly ? "EFFECT_NO_BATTLE_DAMAGE" : constant("EFFECT_", code)})`);
  }
  if (flags.length) sets.splice(1, 0, `SetProperty(${mask(flags)})`);
  if (spec.hasCountLimit && !perCardIndestructible) {
    const ct = effect.limit ? effect.limit.count : typeof applied.value === "number" ? applied.value : 1;
    sets.push(`SetCountLimit(${ct})`);
  }
  // In ocgcore, EFFECT_CANNOT_DRAW inherently applies only to REASON_EFFECT draws (never the normal Draw Phase draw)
  // and takes no reason callback; drop redundant `{ reasons: ["EFFECT"] }` from its requires.
  const effectiveAppliedRequires =
    code === "CANNOT_DRAW" && applied.requires?.length
      ? applied.requires.filter(
          (req) => !("reasons" in req && req.reasons.length === 1 && req.reasons[0] === "EFFECT"),
        )
      : applied.requires;
  // Where ocgcore reads no value-function checks or target checks, applied.requires is an effect condition (e.g. Dragostapelia's CHANGE_LEVEL while it has a Predator Counter)
  const appliedCondRequires =
    effectiveAppliedRequires?.length && !spec.checks && !targetChecks && !["RITUAL_LEVEL", "CHANGE_DAMAGE"].includes(code)
      ? effectiveAppliedRequires
      : undefined;
  let effectiveCondition = condition;
  if (appliedCondRequires) {
    const condExpr = conditions(appliedCondRequires, {
      script,
      tp: HANDLER_PLAYER,
      counted,
      globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
    });
    const combined = effectiveCondition ? `${effectiveCondition}(e) and ${condExpr}` : condExpr;
    effectiveCondition = script.fn("con", "e", [`return ${combined}`]);
  }
  if (effectiveCondition) sets.push(`SetCondition(${effectiveCondition})`);
  if (reset?.expr && !reset?.lines) sets.push(`SetReset(${reset.expr})`);

  const summonLimitFlag = !temporary && code === "SPSUMMON_CONDITION" && !effect.from?.length ? script.summonLimitFlag : undefined;
  // MyCard sets no value on a ban whose checks are in its target (a 1 would only be read as a function's result)
  const valued =
    targetChecks || appliedCondRequires || (code === "CANNOT_DRAW" && effectiveAppliedRequires !== applied.requires)
      ? {
          ...applied,
          requires: effectiveAppliedRequires?.length && !targetChecks && !appliedCondRequires ? effectiveAppliedRequires : undefined,
          ...(code === "CANNOT_REMOVE" && applied.value === 1 ? { value: undefined } : {}),
        }
      : applied;
  let value = writeValue(script, code, spec, valued, counted, bindings, summonLimitFlag, perCardIndestructible, from);
  if (battleDamagePlayer !== undefined && value !== undefined) {
    // Only the damage of the player RML names: -1 changes nothing (aux.ChangeBattleDamage)
    value = `${script.dialect.auxHelper("aux.ChangeBattleDamage") ?? "aux.ChangeBattleDamage"}(${battleDamagePlayer},${value})`;
  }
  if (value !== undefined) sets.push(`SetValue(${value})`);
  // An equip limit is a rule of the card, not an effect: no negation or copy reaches it (bridge decision equip-limit-uncopyable)
  const ruleFlags = code === "EQUIP_LIMIT" && to === "THIS_CARD" ? (effect.flags ?? []).filter((f) => f === "UNCOPYABLE" || f === "CANNOT_DISABLE") : [];
  if (ruleFlags.length) script.bridge("equip-limit-uncopyable", { sets, atoms: ruleFlags.map((f) => `Property +${f}`) });
  // CONDITION hand/set-turn Trap activation rules are not effects (bridge decision condition-effect-flags)
  if (
    effect.kind === "CONDITION" &&
    to === "THIS_CARD" &&
    (code === "TRAP_ACT_IN_HAND" || code === "TRAP_ACT_IN_SET_TURN" || code === "QP_ACT_IN_SET_TURN")
  ) {
    const condFlags = (effect.flags ?? []).filter((f) => f === "UNCOPYABLE" || f === "CANNOT_DISABLE");
    if (condFlags.length) script.bridge("condition-effect-flags", { sets, atoms: condFlags.map((f) => `Property +${f}`) });
  }
  if (quick) {
    script.bridge("activate-as-quick-adjust", {
      sets,
      atoms: ["Property -PLAYER_TARGET", "TargetRange DECK, 0 / MZONE, 0", "Target (none) / s.function"],
    });
    script.bridge("activate-as-quick-adjust", {
      setup: "effect only in ours: Type=FIELD|CONTINUOUS Code=ADJUST",
    });
  }
  const extraSets: string[][] = [];
  if (avoidOppoPlaces) {
    extraSets.push(
      sets.map((s) =>
        s.startsWith("SetTargetRange(")
          ? `SetTargetRange(0,${locations(avoidOppoPlaces!)})`
          : s === "SetCode(EFFECT_AVOID_BATTLE_DAMAGE)"
            ? "SetCode(EFFECT_NO_BATTLE_DAMAGE)"
            : s,
      ),
    );
  }
  return [sets, ...extraSets, ...(quick?.effects ?? [])];
}

/** ACTIVATE_AS_QUICK as the dialect writes it: only from where the card is, on cards in places (Citrinitas). */
function activateAsQuick(script: Script, from: Place[], applied: Applied, given: boolean) {
  const to = applied.to;
  if (given || !from.length || typeof to !== "object" || !("places" in to)) unwritten("effects: EFFECT_ACTIVATE_AS_QUICK other than from where the card is, on cards in places");
  if (!script.dialect.activateAsQuick) unwritten("effects: EFFECT_ACTIVATE_AS_QUICK in this dialect");
  return script.dialect.activateAsQuick(script, from, `${locations(to.places.own)},${locations(to.places.opponent)}`);
}

function targetFunctionWithMaterial(script: Script, filter: CardFilter, material: "SYNCHRO", prefix: string): string {
  const expr = expression(filter, { card: "c", material, dialect: script.dialect, script });
  if (expr === "true") return "nil";
  return script.fn(prefix, "e,c", [`return ${expr}`]);
}

/**
 * Whether an `EXTRA_LINK_MATERIAL` entry represents a Reincarnation Link Summon rule (e.g. Salamangreat Shrine,
 * Code of Soul): `to.places.own` is `["EXTRA"]` and `value` is a `CardFilter` describing the single on-field
 * Link material (typically referencing `AFFECTED_CARD`'s code).
 */
function isGrantLinkProc(applied: Applied): boolean {
  return (
    applied.effect === "EXTRA_LINK_MATERIAL" &&
    typeof applied.to === "object" &&
    "places" in applied.to &&
    Boolean(applied.to.places.own?.includes("EXTRA")) &&
    typeof applied.value === "object" &&
    applied.value !== null &&
    !("computed" in applied.value) &&
    !("value" in applied.value) &&
    !("fixed" in applied.value)
  );
}

/**
 * Emits the MyCard `EFFECT_TYPE_FIELD+EFFECT_TYPE_GRANT` + `EFFECT_SPSUMMON_PROC` (`SUMMON_TYPE_LINK`) idiom for
 * Reincarnation Link Summon (Salamangreat Shrine c19832229, Code of Soul c74652966).
 */
function buildGrantLinkProc(
  script: Script,
  effect: EffectSchema,
  applied: Applied,
  condition: string | undefined,
  temporary: boolean,
  reset: { expr?: string; lines?: (eVar: string) => string[] } | undefined,
  allocHandle: () => string,
  ownerVar: string,
): { before: string[]; sets: string[] } {
  const to = applied.to as { places: { own?: Place[]; opponent?: Place[] } };
  const matFilter = applied.value as CardFilter;
  const matOwnPlaces = matFilter.controller === "OPPONENT" ? undefined : (matFilter.places ?? ["MZONE"]);
  const matOppPlaces = matFilter.controller === "OPPONENT" ? (matFilter.places ?? ["MZONE"]) : undefined;
  const stripped: CardFilter = { ...matFilter };
  delete stripped.places;
  delete stripped.controller;

  const matBindings = Bindings.fromRecord({ AFFECTED_CARD: { expr: "lc", kind: "card", origin: "local" } });
  const matExpr = expression(stripped, {
    card: "c",
    self: "lc",
    tp: "tp",
    material: "LINK",
    dialect: script.dialect,
    script,
    bindings: matBindings,
  });
  const lmFilter = script.fn("lmfilter", "c,lc,tp,og,lmat", [
    `return ${and([
      "c:IsFaceup()",
      "c:IsCanBeLinkMaterial(lc)",
      ...(matExpr !== "true" ? [matExpr] : []),
      "Duel.GetLocationCountFromEx(tp,tp,c,lc)>0",
      "aux.MustMaterialCheck(c,tp,EFFECT_MUST_BE_LMATERIAL)",
      "(not og or og:IsContains(c))",
      "(not lmat or lmat==c)",
    ])}`,
  ]);
  const locArgs = `${locations(matOwnPlaces)},${locations(matOppPlaces)}`;
  const linkCon = script.fn("linkcon", "e,c,og,lmat,min,max", [
    "if c==nil then return true end",
    "local tp=c:GetControler()",
    `return Duel.IsExistingMatchingCard(${lmFilter},tp,${locArgs},1,nil,c,tp,og,lmat)`,
  ]);
  const linkOp = script.fn("linkop", "e,tp,eg,ep,ev,re,r,rp,c,og,lmat,min,max", [
    `local mg=Duel.SelectMatchingCard(tp,${lmFilter},tp,${locArgs},1,1,nil,c,tp,og,lmat)`,
    "c:SetMaterial(mg)",
    "Duel.SendtoGrave(mg,REASON_MATERIAL+REASON_LINK)",
  ]);

  const procVar = allocHandle();
  const procLines = [
    `local ${procVar}=Effect.CreateEffect(${ownerVar})`,
    `${procVar}:SetDescription(${script.description(effect.description)})`,
    `${procVar}:SetType(EFFECT_TYPE_FIELD)`,
    `${procVar}:SetProperty(EFFECT_FLAG_UNCOPYABLE+EFFECT_FLAG_IGNORE_IMMUNE)`,
    `${procVar}:SetCode(EFFECT_SPSUMMON_PROC)`,
    `${procVar}:SetRange(LOCATION_EXTRA)`,
  ];
  if (effect.limit) {
    const flagCode = script.autoFlag();
    procLines.push(`${procVar}:SetCountLimit(${effect.limit.count},${flagCode})`);
  }
  procLines.push(`${procVar}:SetCondition(${linkCon})`, `${procVar}:SetOperation(${linkOp})`, `${procVar}:SetValue(SUMMON_TYPE_LINK)`);

  const sets = ["SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_GRANT)"];
  if (effect.from?.length && !temporary) sets.push(`SetRange(${locations(effect.from)})`);
  sets.push(`SetTargetRange(${locations(to.places.own)},${locations(to.places.opponent)})`);
  const tf = targetFunction(script, applied.cards ?? {}, "mattg");
  if (tf !== "nil") sets.push(`SetTarget(${tf})`);
  if (condition) sets.push(`SetCondition(${condition})`);
  if (reset?.expr && !reset?.lines) sets.push(`SetReset(${reset.expr})`);
  sets.push(`SetLabelObject(${procVar})`);
  return { before: procLines, sets };
}

/** The effect's value, as `SetValue` receives it (`undefined` for none). */
function writeValue(
  script: Script,
  code: string,
  spec: EffectSpec,
  applied: Applied,
  counted: Need[],
  bindings?: Bindings,
  summonLimitFlag?: string,
  perCardIndestructible?: boolean,
  from: Place[] = [],
): string | undefined {
  const { value, requires, to } = applied;
  const can = (form: EffectSpec["values"][number]) => {
    if (!spec.values.includes(form)) unwritten(`effects: EFFECT_${code} with a value of the form ${form}`);
  };

  if (code === "INDESTRUCTABLE_COUNT") {
    if (perCardIndestructible) {
      if (value !== undefined && typeof value !== "number") can("NUMBER");
      const ct = typeof value === "number" ? value : 1;
      if (!requires?.length) return String(ct);
      const checks = spec.checks!;
      const holds = conditions(requires, { script, tp: HANDLER_PLAYER, effect: checks.effect, r: checks.r, counted });
      return script.fn("indct", checks.params, [`if ${holds} then return ${ct} else return 0 end`]);
    }
    if (!requires?.length) return "1";
    const checks = spec.checks!;
    const holds = conditions(requires, { script, tp: HANDLER_PLAYER, effect: checks.effect, r: checks.r, counted });
    return script.fn("valcon", checks.params, [`return ${holds}`]);
  }

  // Face-down, it applies only to its controller's Tribute Summon: RML says so, by the ruling
  // a-double-tribute-applies-face-down-for-its-controller (MyCard's ec:IsFaceup() or c:GetControler()==ec:GetControler())
  if (code === "DOUBLE_TRIBUTE") {
    const inner = requires?.length
      ? conditions(requires, { script, tp: HANDLER_PLAYER, checked: "c", counted })
      : value && typeof value === "object" && !("computed" in value) && !("value" in value) && !("fixed" in value)
        ? expression(value as CardFilter, { card: "c", self: "e:GetHandler()", tp: HANDLER_PLAYER, dialect: script.dialect, script })
        : "true";
    return inner === "true" ? "1" : script.fn("dtval", "e,c", [`return ${inner}`]);
  }

  if (code === "NONTUNER" && value === undefined && !requires?.length) {
    return script.fn("tnval", "e,c", ["return e:GetHandler():IsControler(c:GetControler())"]);
  }

  if (code === "MUST_USE_MZONE" && typeof value === "string") {
    if (value === "NOT_LINKED") {
      return script.fn("zonelimit", "e", ["return bit.band(0x7f007f,bit.bnot(e:GetHandler():GetLinkedZone()))"]);
    }
    if (value === "NOT_LINKED_EMZONE") {
      return script.fn("zonelimit", "e", ["return bit.bor(0x1f001f,bit.band(0x600060,bit.bnot(e:GetHandler():GetLinkedZone())))"]);
    }
    unwritten(`effects: EFFECT_MUST_USE_MZONE with unknown zone mask ${value}`);
  }

  if (code === "SYNCHRO_LEVEL_EX" && from.includes("EXTRA") && typeof value === "number") {
    return script.fn("synval", "e,syncard", [`if e:GetHandler()==syncard then return ${value} else return 0 end`]);
  }

  if (code === "EXTRA_LINK_MATERIAL" && typeof value === "number" && typeof to === "object" && "places" in to) {
    const placeParts: string[] = [];
    if (to.places.own?.length) placeParts.push(`(mc:IsControler(tp) and mc:IsLocation(${locations(to.places.own)}))`);
    if (to.places.opponent?.length) placeParts.push(`(mc:IsControler(1-tp) and mc:IsLocation(${locations(to.places.opponent)}))`);
    const cardExpr = applied.cards && Object.keys(applied.cards).length
      ? expression(applied.cards, { card: "mc", self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script })
      : "true";
    const poolExpr = and([
      ...(placeParts.length ? [placeParts.length === 1 ? placeParts[0] : `(${placeParts.join(" or ")})`] : []),
      ...(cardExpr !== "true" ? [cardExpr] : []),
    ]);
    const exFilter = script.fn("exmatfilter", "mc,tp", [`return ${poolExpr}`]);
    return script.fn("matval", "e,lc,mg,c,tp", [
      "if e:GetHandler()~=lc then return false,nil end",
      "if not mg then return true,true end",
      `if mg:IsExists(${exFilter},${value},c,tp) then return true,false end`,
      "return true,true",
    ]);
  }

  if (code === "RITUAL_LEVEL") {
    const lvExpr = "local lv=aux.GetCappedLevel(e:GetHandler())";
    if (!requires?.length) {
      return script.fn("rlevel", "e,c", [lvExpr, "return bit.lshift(lv,16)+c:GetLevel()"]);
    }
    const holds = conditions(requires, {
      script,
      tp: HANDLER_PLAYER,
      checked: "c",
      counted,
      globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
    });
    return script.fn("rlevel", "e,c", [
      lvExpr,
      `if ${holds} then`,
      "\tlocal clv=c:GetLevel()",
      "\treturn bit.lshift(lv,16)+clv",
      "else return lv end",
    ]);
  }

  if (code === "CHANGE_DAMAGE" && (requires?.length || value === "HALF_DAMAGE" || value === "DOUBLE_DAMAGE")) {
    const valExpr =
      value === "HALF_DAMAGE"
        ? "math.floor(val/2)"
        : value === "DOUBLE_DAMAGE"
          ? "val*2"
          : typeof value === "number"
            ? String(value)
            : can("NUMBER");
    const checks = spec.checks!;
    if (!requires?.length) {
      return script.fn("damval", checks.params, [`return ${valExpr}`]);
    }
    const holds = conditions(requires, {
      script,
      tp: HANDLER_PLAYER,
      effect: checks.effect,
      r: checks.r,
      counted,
      globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
    });
    return script.fn("damval", checks.params, [`if ${holds} then return ${valExpr} else return val end`]);
  }

  if (code === "CANNOT_BE_BATTLE_TARGET" && !requires?.length && JSON.stringify(value) === '{"none":[{"states":["IMMUNE_TO_THIS"]}]}') {
    const imval = script.dialect.auxHelper("aux.imval1");
    if (imval) return imval;
  }

  if (/^CANNOT_BE_(FUSION|SYNCHRO|XYZ|LINK)_MATERIAL$/.test(code) && typeof to === "object" && "players" in to) {
    const side = to.players;
    if (side === "BOTH") return "1";
    const pExpr = player(side, HANDLER_PLAYER);
    return script.fn("matval", "e,c", ["if not c then return false end", `return c:IsControler(${pExpr})`]);
  }

  if (requires?.length) {
    const checks = spec.checks ?? unwritten(`effects: checks of EFFECT_${code}'s value`);
    if (value !== undefined && value !== 1) unwritten(`effects: EFFECT_${code} with the value ${JSON.stringify(value)} and checks`);
    const rawAux = checks.aux?.[JSON.stringify(requires)];
    const aux = rawAux ? script.dialect.auxHelper(rawAux) : undefined;
    if (aux && !(code === "SPSUMMON_CONDITION" && summonLimitFlag)) return aux;
    const context: ConditionContext = {
      script,
      tp: HANDLER_PLAYER,
      effect: checks.effect,
      summonType: checks.summonType,
      r: checks.r,
      checked: checks.checked,
      re: checks.re,
      ev: checks.ev,
      counted,
      globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
    };
    const holds = conditions(requires, context);
    if (code === "SPSUMMON_CONDITION" && summonLimitFlag) {
      return script.fn("splimit", checks.params, [`return ${and([holds, `Duel.GetFlagEffect(sp,${summonLimitFlag})==0`])}`]);
    }
    if (holds === "false" && spec.values.includes("NONE")) return undefined;
    return script.fn("val", checks.params, [...(checks.lines ?? []), `return ${holds}`]);
  }

  if (value === undefined) {
    can("NONE");
    return spec.none;
  }
  if (typeof value === "number") {
    if (code === "CANNOT_DIRECT_ATTACK" && value === 1) return undefined;
    can("NUMBER");
    return String(value);
  }
  if (typeof value === "string") {
    can("CONSTANT");
    const prefix = VALUE_CONSTANT_PREFIX[code];
    if (!prefix || /^(0x|[0-9])/.test(value)) return value;
    return mask(value.split("+").map((part) => (part.startsWith(prefix) ? part : constant(prefix, part))));
  }
  if ("computed" in value) {
    can("COMPUTED");
    return script.fn("val", "e,c", [`return ${computed(script, value.computed)}`]);
  }
  if ("value" in value || "fixed" in value) {
    can("DYNAMIC");
    const vExpr = "value" in value ? value.value : value.fixed;
    // A value worked out as it applies is a value function's, where the activation's label (what it declared) isn't
    // the effect's: only a fixed one, worked out as the effect is made, reads it. What was declared doesn't change once
    // declared, so a value that is only that is fixed (Rebirth Judgment's and Maple Maiden's SetValue(e:GetLabel()))
    // A value another effect declared, kept in this one's label (declarationLink), is read as it applies: a function
    const declaredKind = typeof vExpr === "object" && vExpr !== null && "declared" in vExpr ? String(vExpr.declared) : undefined;
    const fixed =
      "fixed" in value || (declaredKind !== undefined && bindings?.get(declaredRef(declaredKind))?.origin !== "local");
    // A value function's affected card is its own c
    const valBindings = new Bindings();
    valBindings.bindCard("AFFECTED_CARD", "c", "local");
    for (const [k, v] of bindings?.entriesList() ?? []) {
      // A declared value the effect keeps in its own label (declarationLink) is the value function's e:GetLabel() too
      if (fixed || (!(k.startsWith(declaredRef("")) && v.origin === "declared") && k !== "AFFECTED_CARD")) {
        valBindings.set(k, v);
      }
    }
    const lua = valueExpr(vExpr, {
      script,
      tp: HANDLER_PLAYER,
      checked: "c",
      ...(fixed ? { eg: "eg", ep: "ep", ev: "ev", re: "re", r: "r", rp: "rp" } : {}),
      bindings: valBindings,
      counted,
      globalCheck: createGlobalCheckResolver(script, HANDLER_PLAYER),
    });
    if (fixed) return lua;
    return /\b(e|c)\b/.test(lua) ? script.fn("val", "e,c", [`return ${lua}`]) : lua;
  }
  can("FILTER");
  const filter = value as CardFilter;
  return script.fn("val", "e,c", [
    ...(spec.nilCard ? ["if not c then return false end"] : []),
    `return ${expression(filter, {
      card: "c",
      self: "e:GetHandler()",
      tp: HANDLER_PLAYER,
      dialect: script.dialect,
      script,
      effect: "e",
      counted,
    })}`,
  ]);
}

function computed(script: Script, value: Computed): string {
  const per = value.per;
  const ctxBindings = Bindings.fromRecord({ AFFECTED_CARD: { expr: "c", kind: "card", origin: "local" } });
  const ctx: ConditionContext = { script, tp: HANDLER_PLAYER, checked: "c", bindings: ctxBindings };
  if ("matching" in per) {
    const { from, card, ofAffectedController } = per.matching;
    const tp = ofAffectedController ? "c:GetControler()" : HANDLER_PLAYER;
    const { notSelf, cleaned } = splitNotSelfFilter(card);
    const innerBindings = Bindings.fromRecord({ AFFECTED_CARD: { expr: "ec", kind: "card", origin: "local" } });
    const { fn: f, args } = filterWithArgs(
      script,
      cleaned,
      { self: "e:GetHandler()", tp, dialect: script.dialect, script, effect: "e", argBindings: { ec: "c" }, bindings: innerBindings },
      "cfilter",
    );
    const exc = notSelf ? "e:GetHandler()" : "nil";
    const trail = args.length ? `,${args.join(",")}` : "";
    const count = `Duel.GetMatchingGroupCount(${f},${tp},${locations(from.own)},${locations(from.opponent)},${exc}${trail})`;
    return value.times === 1 ? count : `${count}*${value.times}`;
  }
  if ("number" in per) {
    const target = cardRefExpr(per.of, ctx, false);
    const getter =
      NUMBER_GETTERS[per.number] ??
      (per.number === "LEVEL"
        ? "GetLevel"
        : per.number === "RANK"
          ? "GetRank"
          : per.number === "LINK"
            ? "GetLink"
            : per.number === "ATTACK"
              ? "GetAttack"
              : per.number === "DEFENSE"
                ? "GetDefense"
                : unwritten(`effects: computed number ${per.number}`));
    const base = `${target}:${getter}()`;
    return value.times === 1 ? base : `${base}*${value.times}`;
  }
  if ("counters" in per) {
    const target = cardRefExpr(per.on, ctx, false);
    const base = `${target}:GetCounter(0x${per.counters.toString(16)})`;
    return value.times === 1 ? base : `${base}*${value.times}`;
  }
  return unwritten(`effects: computed ${Object.keys(per)[0]}`);
}

function splitNotSelfFilter(filter: CardFilter): { notSelf: boolean; cleaned: CardFilter } {
  const notSelf = filter.states?.includes("NOT_SELF") ?? false;
  if (!notSelf) return { notSelf: false, cleaned: filter };
  const remaining = filter.states!.filter((s) => s !== "NOT_SELF");
  const cleaned: CardFilter = { ...filter };
  if (remaining.length) cleaned.states = remaining;
  else delete cleaned.states;
  return { notSelf: true, cleaned };
}

// ---- activated effects & Spell/Trap activations ----

function hintTiming(offered: { own: string[]; opponent: string[] }): string | undefined {
  if (!offered.own.length && !offered.opponent.length) return undefined;
  const toMask = (items: string[]) =>
    items.length ? mask(items.map((x) => (x === "CHECK_MONSTER" ? "TIMINGS_CHECK_MONSTER" : constant("TIMING_", x)))) : "0";
  return `SetHintTiming(${toMask(offered.own)},${toMask(offered.opponent)})`;
}

function isStandardRitualSpellEffect(script: Script, effect: EffectSchema): boolean {
  if (script.dialect.engine === "edopro") return false;
  if (effect.kind !== "ACTIVATE" && effect.kind !== "IGNITION") return false;
  if (effect.modes?.length || effect.onActivation?.length || effect.legal?.length || effect.costChecks?.length || effect.merged) return false;
  if (effect.does?.length !== 1 || effect.does[0].optional || effect.does[0].mode !== undefined) return false;
  const moves = effect.does[0].moves;
  if (!moves || moves.length !== 1 || moves[0].move !== "RITUAL_SUMMON") return false;
  // Only what writeRitualSpellEffect writes: anything else (a second limit, an event, targets, declarations) goes the
  // general way, which writes it or stops the card
  const ritualFields = ["from", "limit", "requires", "cost", "flags", "does", "speed", "event", "description", "unread"];
  if (fields(effect).some((key) => !ritualFields.includes(key)) || effect.targets) return false;
  if (effect.kind === "ACTIVATE" ? effect.event !== "FREE_CHAIN" : effect.event !== undefined) return false;
  if (effect.speed !== undefined && effect.speed !== 1) return false;
  if (!effect.cost?.length) return true;
  return (
    effect.cost.length === 1 &&
    effect.cost[0].move === "BANISH" &&
    effect.cost[0].pick === "THIS_CARD" &&
    !effect.cost[0].position?.length
  );
}

/**
 * The flags of an effect's SetCategory that its declaration rules give, beyond the category of each kind of move
 * (bridge decision ocgcore-categories; README, "Categories are the writer's"), as the check's atoms: where a move takes
 * cards from, what the effects it gives apply, a Normal Summon that can be a Set, a return to the Extra Deck, and a
 * change to face-down Defense Position declared as POSITION, not MSET. A move's own category (TOHAND for TO_HAND) isn't
 * one: MyCard's script lacking it is a move to look at.
 */
const BY_WHERE_OR_GIVEN = new Set(["SEARCH", "DECKDES", "GRAVE_SPSUMMON", "GRAVE_ACTION", "LEAVE_GRAVE", "ATKCHANGE", "DEFCHANGE"]);

function categoryBridgeAtoms(effect: EffectSchema, categories: string[]): string[] {
  const moves: Move[] = [];
  const walk = (parts: Part[] | undefined) => {
    for (const move of (parts ?? []).flatMap((part) => part.moves ?? [])) {
      moves.push(move);
      walk(move.effect?.does);
    }
  };
  walk(effect.does);
  const has = (kind: string) => moves.some((move) => move.move === kind);
  const atoms = categories.filter((c) => BY_WHERE_OR_GIVEN.has(c)).map((c) => `Category +${c}`);
  // A negation given (Special Summon it, but negate its effects), when no move negates
  if (categories.includes("DISABLE") && !has("NEGATE_EFFECT")) atoms.push("Category +DISABLE");
  // A Normal Summon that can be a Set, when no monster is Set
  if (categories.includes("MSET") && !has("SET")) atoms.push("Category +MSET");
  // A return to the Extra Deck, when nothing is shuffled into the Deck
  if (categories.includes("TOEXTRA") && has("TO_DECK") && !categories.includes("TODECK")) atoms.push("Category +TOEXTRA", "Category -TODECK");
  // A change to face-down Defense Position is a change of position, not a Set
  if (!categories.includes("MSET") && moves.some((move) => move.move === "CHANGE_POSITION" && move.position?.includes("FACEDOWN_DEFENSE")))
    atoms.push("Category -MSET");
  return atoms;
}

/** Handles `ACTIVATE` (plain Continuous/Field, Equip Spell with `SetOperationInfo`, Ritual Spells, and Spell/Trap effects). */
function writeActivation(script: Script, card: CardSchema, effect: EffectSchema, context?: WriterContext) {
  const printed = card.printed;
  if (printed.kind === "MONSTER") unwritten("effects: a monster's activation");
  if (isStandardRitualSpellEffect(script, effect)) {
    return writeRitualSpellEffect(script, card, effect);
  }
  const equip = printed.kind === "SPELL" && printed.subType === "EQUIP";
  if (equip && !effect.does?.some((p) => p.moves?.some((m) => m.move !== "EQUIP"))) {
    return writeSimpleEquipActivation(script, card, effect, context);
  }
  if (!effect.does?.length && !effect.cost?.length && !effect.legal?.length && !effect.requires?.length && !effect.modes?.length && !effect.onActivation?.length) {
    if (!["CONTINUOUS", "FIELD"].includes(printed.subType)) unwritten(`effects: a plain ${printed.subType} ${printed.kind}'s activation`);
    if (effect.event !== "FREE_CHAIN") unwritten(`effects: an activation on ${effect.event}`);
    if (effect.speed !== (printed.kind === "SPELL" ? 1 : 2)) unwritten(`effects: a ${printed.kind} activated at Spell Speed ${effect.speed}`);
    only(effect, ["speed", "event", "description", "limit"], "an activation");
    const sets = ["SetType(EFFECT_TYPE_ACTIVATE)", "SetCode(EVENT_FREE_CHAIN)"];
    if (effect.description !== undefined) sets.push(`SetDescription(${script.description(effect.description)})`);
    if (effect.limit) sets.push(limitCall(script, effect.limit));
    // A Continuous Trap with a Continuous Effect that modifies ATK/DEF (e.g. Blitzclique Alternator) can be activated
    // during the Damage Step before damage calculation (EFFECT_FLAG_DAMAGE_STEP + aux.dscon).
    if (
      printed.kind === "TRAP" &&
      printed.subType === "CONTINUOUS" &&
      card.effects?.some(
        (e) =>
          e.kind === "CONTINUOUS" &&
          !JSON.stringify(e.requires ?? []).includes('"phase"') &&
          !JSON.stringify(e.requires ?? []).includes('"damageCalculated"') &&
          e.applies?.some((a) => ATK_DEF_EFFECTS.has(a.effect)),
      )
    ) {
      sets.push(`SetProperty(${flag("DAMAGE_STEP")})`);
      const dsHelper = script.dialect.auxHelper("aux.dscon");
      const dsCond =
        dsHelper ??
        script.fn("condition", "e,tp,eg,ep,ev,re,r,rp", [
          "return Duel.GetCurrentPhase()~=PHASE_DAMAGE or not Duel.IsDamageCalculated()",
        ]);
      sets.push(`SetCondition(${dsCond})`);
    }
    script.effect(sets);
    return;
  }
  writeActivatedEffect(script, card, effect, context);
}

function extractTriggerMaterialCheck(requires: EffectSchema["requires"]): {
  atLeast: number;
  matFilter: CardFilter;
  remaining: NonNullable<EffectSchema["requires"]>;
} | undefined {
  if (!requires?.length) return undefined;
  let found: { atLeast: number; matFilter: CardFilter } | undefined;
  const remaining: NonNullable<EffectSchema["requires"]> = [];
  for (const cond of requires) {
    if (
      !found &&
      "atLeast" in cond &&
      "among" in cond.of &&
      "who" in cond.of.among.cards &&
      cond.of.among.cards.who === "SUMMON_MATERIALS" &&
      cond.of.among.cards.of &&
      "who" in cond.of.among.cards.of &&
      cond.of.among.cards.of.who === "THIS_CARD"
    ) {
      found = { atLeast: cond.atLeast, matFilter: cond.of.among.card };
      continue;
    }
    remaining.push(cond);
  }
  return found ? { ...found, remaining } : undefined;
}

function modeCategoriesFromDoes(does: Part[]): string[] | undefined {
  const cats = new Set<string>();
  for (const part of does) {
    for (const m of part.moves ?? []) {
      const cat = CATEGORY_BY_MOVE[m.move];
      if (cat) cats.add(cat.replace(/^CATEGORY_/, ""));
      // Summons a script makes by procedure are Special Summons too (a Fusion Summon is also FUSION_SUMMON)
      if (["RITUAL_SUMMON", "FUSION_SUMMON", "SYNCHRO_SUMMON", "XYZ_SUMMON", "LINK_SUMMON"].includes(m.move)) cats.add("SPECIAL_SUMMON");
      if (m.move === "FUSION_SUMMON") cats.add("FUSION_SUMMON");
      if (m.move === "NORMAL_SUMMON") cats.add("SUMMON");
      if (m.move === "TO_HAND" && (m.from?.own?.includes("DECK") || m.from?.opponent?.includes("DECK"))) {
        cats.add("SEARCH");
      }
      if ((m.move === "PLAYER_EFFECT" || m.move === "GIVE_EFFECT") && m.effect?.applies?.some((a) => a.effect.includes("ATTACK"))) {
        cats.add("ATKCHANGE");
      }
    }
  }
  return cats.size ? [...cats] : undefined;
}

const ATK_DEF_EFFECTS = new Set([
  "UPDATE_ATTACK",
  "UPDATE_DEFENSE",
  "SET_ATTACK",
  "SET_DEFENSE",
  "SET_ATTACK_FINAL",
  "SET_DEFENSE_FINAL",
]);

/**
 * Whether a fast FREE_CHAIN effect directly and unconditionally modifies ATK/DEF, so under Konami's Damage Step rules
 * it can activate during the Damage Step before damage calculation (`EFFECT_FLAG_DAMAGE_STEP` + `aux.dscon`).
 */
function needsDamageStepAtkDef(card: CardSchema, effect: EffectSchema): boolean {
  const isFast =
    (effect.kind === "QUICK" && (!effect.event || effect.event === "FREE_CHAIN")) ||
    (effect.kind === "ACTIVATE" &&
      (!effect.event || effect.event === "FREE_CHAIN") &&
      ((card.printed.kind === "SPELL" && card.printed.subType === "QUICKPLAY") || card.printed.kind === "TRAP"));
  if (!isFast) return false;
  if (effect.flags?.includes("DAMAGE_STEP")) return false;
  const reqStr = JSON.stringify(effect.requires ?? []);
  if (reqStr.includes('"phase"') || reqStr.includes('"damageCalculated"')) return false;
  return (
    effect.does?.some(
      (part) =>
        !part.optional &&
        !part.requires?.length &&
        part.moves?.some(
          (m) => m.move === "GIVE_EFFECT" && m.effect?.applies?.some((a) => ATK_DEF_EFFECTS.has(a.effect)),
        ),
    ) ?? false
  );
}

/**
 * Whether an effect is a Cycle-Flip self-flip-face-down soft-OPT Ignition Effect (Geargiarmor family).
 * Per Cheesestrat's temporary PLAYER ruling (2026-12-16): cards that flip themselves face-down cannot reuse that
 * effect in the same turn even if flipped face-up again, tracked via a card flag with `-RESET_TURN_SET` instead of
 * `SetCountLimit(1)` (leaving general soft-OPT semantics untouched).
 */
function isCycleFlipEffect(effect: EffectSchema): boolean {
  if (effect.kind !== "IGNITION") return false;
  const lim = effect.limit;
  if (!lim || lim.count !== 1 || lim.per !== "TURN" || lim.shared !== "COPY" || lim.oath) return false;
  if (effect.alsoLimit || effect.modes?.length || effect.cost?.length || effect.costChecks?.length || effect.onActivation?.length || effect.legal?.length)
    return false;
  if (effect.does?.length !== 1 || effect.does[0].optional) return false;
  const moves = effect.does[0].moves;
  return (
    moves?.length === 1 &&
    moves[0].move === "CHANGE_POSITION" &&
    moves[0].pick === "THIS_CARD" &&
    moves[0].position?.length === 1 &&
    moves[0].position[0] === "FACEDOWN_DEFENSE"
  );
}

/** Recognises exact YGOPro `aux.*` condition helpers (`aux.exccon`, `aux.bdcon`, `aux.bdocon`, `aux.bdogcon`) from RML `requires`. */
function matchAuxCondition(script: Script, effect: EffectSchema): string | undefined {
  const reqs = effect.requires;
  if (!reqs?.length) {
    if (effect.kind === "TRIGGER" && effect.event === "BATTLE_DESTROYING" && effect.eventOf === "SELF") {
      return script.dialect.auxHelper("aux.bdcon");
    }
    return undefined;
  }
  if (
    effect.from?.includes("GRAVE") &&
    reqs.length === 1 &&
    JSON.stringify(reqs[0]) === '{"not":{"is":{"cards":{"who":"THIS_CARD"},"filter":{"states":["ARRIVED_THIS_TURN"]}}}}'
  ) {
    return script.dialect.auxHelper("aux.exccon");
  }
  if (effect.kind === "TRIGGER" && effect.event === "BATTLE_DESTROYING" && effect.eventOf === "SELF" && reqs.length === 1) {
    const s = JSON.stringify(reqs[0]);
    if (s === '{"is":{"cards":{"who":"BATTLE_TARGET"},"filter":{"wasController":"OPPONENT"}}}') {
      return script.dialect.auxHelper("aux.bdocon");
    }
    if (
      s === '{"is":{"cards":{"who":"BATTLE_TARGET"},"filter":{"wasController":"OPPONENT","places":["GRAVE"]}}}' ||
      s === '{"is":{"cards":{"who":"BATTLE_TARGET"},"filter":{"places":["GRAVE"],"wasController":"OPPONENT"}}}'
    ) {
      return script.dialect.auxHelper("aux.bdogcon");
    }
  }
  return undefined;
}

/**
 * Shared writer for all activated effects: `ACTIVATE` with effects (Normal/Quick/Field/Continuous/Trap/Counter),
 * `IGNITION`, `QUICK`, `TRIGGER`, and `FLIP`.
 */
const GRAVE_ALREADY_CHECK_EVENTS = new Set([
  "SUMMON_SUCCESS",
  "SPSUMMON_SUCCESS",
  "FLIP_SUMMON_SUCCESS",
  "MSET",
  "SSET",
  "DESTROYED",
  "TO_GRAVE",
  "LEAVE_FIELD",
  "REMOVE",
  "RELEASE",
  "TO_HAND",
  "TO_DECK",
  "DISCARD",
]);

function isSzoneSpellMoveTrigger(effect: EffectSchema): boolean {
  if (effect.kind !== "TRIGGER" || effect.event !== "MOVE" || effect.eventOf !== "SELF") return false;
  return Boolean(
    effect.requires?.some((cond) => {
      if (!("is" in cond) || !("who" in cond.is.cards) || cond.is.cards.who !== "THIS_CARD") return false;
      const f = cond.is.filter;
      const types = [...(f.allTypes ?? []), ...(f.exactTypes ?? []), ...(f.types ?? [])];
      return Boolean(f.places?.includes("SZONE") && types.includes("SPELL") && types.includes("CONTINUOUS"));
    }),
  );
}

const VALUE_CONSTANT_PREFIX: Partial<Record<string, string>> = {
  CHANGE_RACE: "RACE_",
  ADD_RACE: "RACE_",
  CHANGE_ATTRIBUTE: "ATTRIBUTE_",
  ADD_ATTRIBUTE: "ATTRIBUTE_",
  ADD_TYPE: "TYPE_",
  REMOVE_TYPE: "TYPE_",
  CHANGE_TYPE: "TYPE_",
  LEAVE_FIELD_REDIRECT: "LOCATION_",
  TO_GRAVE_REDIRECT: "LOCATION_",
  REMOVE_REDIRECT: "LOCATION_",
  BATTLE_DESTROY_REDIRECT: "LOCATION_",
};

function writeActivatedEffect(script: Script, card: CardSchema, effect: EffectSchema, context?: WriterContext) {
  if (isStandardRitualSpellEffect(script, effect)) {
    return writeRitualSpellEffect(script, card, effect);
  }

  const replacesNormalDraw =
    effect.kind === "TRIGGER" &&
    effect.event === "PREDRAW" &&
    Boolean(effect.replaces && "normalDraw" in effect.replaces && effect.replaces.normalDraw);

  only(
    effect,
    [
      "speed",
      "event",
      "eventOf",
      "from",
      "limit",
      "alsoLimit",
      "flags",
      "declares",
      "description",
      "cost",
      "costChecks",
      "does",
      "requires",
      "legal",
      "modes",
      "merged",
      "onActivation",
      ...(replacesNormalDraw ? ["replaces"] : []),
    ],
    `a ${effect.kind} effect`,
  );

  for (const limit of [effect.limit, effect.alsoLimit]) if (limit?.counter !== undefined) script.reserveFlags(limit.counter);
  for (const m of effect.modes ?? []) {
    if (m.limit?.counter !== undefined) script.reserveFlags(m.limit.counter);
  }

  const sets: string[] = [];
  if (effect.description !== undefined) sets.push(`SetDescription(${script.description(effect.description)})`);
  // ocgcore's categories aren't in RML: worked out from what the effect does (categories.ts)
  const categories = effectCategories(card, effect);
  if (categories.length) sets.push(`SetCategory(${mask(categories.map((c) => constant("CATEGORY_", c)))})`);
  const declared = categoryBridgeAtoms(effect, categories);
  if (declared.length) script.bridge("ocgcore-categories", { sets, atoms: declared });

  let eventExpr: string | undefined;
  if (effect.event === "MERGED" || effect.merged) {
    if (script.dialect.engine === "edopro") unwritten("edopro: MERGED event");
    if (!effect.merged) unwritten("effects: MERGED event without merged spec");
    eventExpr = writeMergedEvent(script, effect.merged);
  }

  switch (effect.kind) {
    case "ACTIVATE":
      sets.push("SetType(EFFECT_TYPE_ACTIVATE)");
      sets.push(`SetCode(${eventExpr ?? eventConstant(effect.event ?? "FREE_CHAIN")})`);
      break;
    case "IGNITION":
      sets.push("SetType(EFFECT_TYPE_IGNITION)");
      if (effect.from?.length) sets.push(`SetRange(${locations(effect.from)})`);
      break;
    case "QUICK": {
      const suffix = effect.mandatory ? "EFFECT_TYPE_QUICK_F" : "EFFECT_TYPE_QUICK_O";
      sets.push(`SetType(${suffix})`);
      sets.push(`SetCode(${eventExpr ?? eventConstant(effect.event ?? "FREE_CHAIN")})`);
      if (effect.from?.length) sets.push(`SetRange(${locations(effect.from)})`);
      break;
    }
    case "TRIGGER": {
      if (!effect.event && !eventExpr) unwritten("effects: TRIGGER without event");
      // A Spell Speed 2 Trigger Effect responding directly to EVENT_CHAINING (Continuous Traps such as Blitzclique
      // Return Stroke and Mind Shuffle) must register as QUICK_O/QUICK_F in ocgcore; TRIGGER_O runs at Spell Speed 1
      // and cannot chain to an activation.
      if (effect.event === "CHAINING" && effect.speed === 2 && !effect.flags?.includes("DELAY")) {
        const suffix = effect.mandatory ? "EFFECT_TYPE_QUICK_F" : "EFFECT_TYPE_QUICK_O";
        sets.push(`SetType(${suffix})`);
        sets.push(`SetCode(${eventExpr ?? eventConstant(effect.event)})`);
        if (effect.from?.length) sets.push(`SetRange(${locations(effect.from)})`);
        break;
      }
      const scope = effect.eventOf === "SELF" ? "EFFECT_TYPE_SINGLE" : "EFFECT_TYPE_FIELD";
      const suffix = effect.mandatory ? "EFFECT_TYPE_TRIGGER_F" : "EFFECT_TYPE_TRIGGER_O";
      sets.push(`SetType(${scope}+${suffix})`);
      if (script.dialect.engine !== "edopro" && isSzoneSpellMoveTrigger(effect)) {
        const moveCond = conditions(effect.requires!, {
          script,
          tp: "tp",
          globalCheck: createGlobalCheckResolver(script, "tp"),
        });
        const { eventExpr: customEvent, rangeExpr } = writeDeferredSzoneMoveRaise(script, moveCond);
        sets.push(`SetCode(${customEvent})`);
        sets.push(`SetRange(${rangeExpr})`);
      } else {
        sets.push(`SetCode(${eventExpr ?? eventConstant(effect.event!)})`);
        if (effect.from?.length && scope === "EFFECT_TYPE_FIELD") sets.push(`SetRange(${locations(effect.from)})`);
      }
      break;
    }
    case "FLIP": {
      sets.push(effect.mandatory ? "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_FLIP)" : "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_FLIP+EFFECT_TYPE_TRIGGER_O)");
      break;
    }
  }

  const dsAtkDef = needsDamageStepAtkDef(card, effect);
  const propFlags = [...(effect.flags ?? [])];
  if (effect.targets && !propFlags.includes("CARD_TARGET")) propFlags.unshift("CARD_TARGET");
  if (dsAtkDef && !propFlags.includes("DAMAGE_STEP")) propFlags.push("DAMAGE_STEP");
  // A non-Field Spell/Trap whose activation unconditionally places a card into own PZONE (e.g. Enneacraft Release)
  // must not be played from hand into the only remaining Pendulum Zone (EFFECT_FLAG_LIMIT_ZONE + SetValue).
  const needsPzoneLimit =
    effect.kind === "ACTIVATE" &&
    card.printed.kind !== "MONSTER" &&
    card.printed.subType !== "FIELD" &&
    !effect.modes?.length &&
    Boolean(
      effect.does?.some(
        (p) =>
          p.part === 1 &&
          !p.optional &&
          p.moves?.some(
            (m) => m.move === "PLACE" && m.zones?.includes("PZONE") && m.player !== "OPPONENT",
          ),
      ),
    );
  if (needsPzoneLimit && !propFlags.includes("LIMIT_ZONE")) propFlags.push("LIMIT_ZONE");
  // In ocgcore, an effect whose cost flips this face-down monster face-up (Enneacraft) cannot activate while Set
  // unless EFFECT_FLAG_SET_AVAILABLE is set.
  if (
    !propFlags.includes("SET_AVAILABLE") &&
    effect.cost?.some(
      (m) =>
        m.move === "CHANGE_POSITION" &&
        (m.pick === "THIS_CARD" || (m.cards && "who" in m.cards && m.cards.who === "THIS_CARD")) &&
        JSON.stringify(m.requires ?? []).includes('"FACEDOWN"'),
    )
  ) {
    propFlags.push("SET_AVAILABLE");
  }
  if (propFlags.length) sets.push(`SetProperty(${mask(propFlags.map(flag))})`);
  if (needsPzoneLimit) {
    const zoneFn = script.fn("zones", "e,tp,eg,ep,ev,re,r,rp", [
      "local zone=0xff",
      "local p0=Duel.CheckLocation(tp,LOCATION_PZONE,0)",
      "local p1=Duel.CheckLocation(tp,LOCATION_PZONE,1)",
      "if not p0 or not p1 then zone=zone-0x11 end",
      "return zone",
    ]);
    sets.push(`SetValue(${zoneFn})`);
  }
  // Tag redundant Damage Step / Damage Cal flags emitted from RML where ocgcore already permits activation
  // (bridge decision explicit-damage-step-flags).
  const isCounterTrapAct =
    effect.kind === "ACTIVATE" && card.printed.kind === "TRAP" && card.printed.subType === "COUNTER";
  const isDamageStepOnlyEvent =
    effect.event !== undefined &&
    [
      "BATTLE_START",
      "BATTLE_CONFIRM",
      "PRE_DAMAGE_CALCULATE",
      "DAMAGE_CALCULATING",
      "PRE_BATTLE_DAMAGE",
      "BATTLE_DAMAGE",
      "BATTLED",
      "BATTLE_DESTROYING",
      "BATTLE_DESTROYED",
    ].includes(effect.event);
  const isOptionalSelfTrigger =
    effect.kind === "TRIGGER" && effect.eventOf === "SELF" && !effect.mandatory;
  const dsBridgeAtoms: string[] = [];
  if (propFlags.includes("DAMAGE_STEP") && (isCounterTrapAct || isDamageStepOnlyEvent || isOptionalSelfTrigger)) {
    dsBridgeAtoms.push("Property +DAMAGE_STEP");
  }
  if (propFlags.includes("DAMAGE_CAL") && (isCounterTrapAct || isDamageStepOnlyEvent)) {
    dsBridgeAtoms.push("Property +DAMAGE_CAL");
  }
  if (dsBridgeAtoms.length) {
    script.bridge("explicit-damage-step-flags", { sets, atoms: dsBridgeAtoms });
  }

  const hint = hintTiming(effect.offered);
  if (hint) sets.push(hint);
  const cycleFlip = isCycleFlipEffect(effect);
  const limits = cycleFlip
    ? { count: undefined, flags: [] as FlagLimit[], twoTurnFlag: undefined as string | undefined }
    : activatedLimits(script, effect);
  if (limits.count) {
    sets.push(limits.count);
  } else if (
    !cycleFlip &&
    effect.kind === "TRIGGER" &&
    !effect.limit &&
    effect.event?.startsWith("PHASE_") &&
    !effect.cost?.some(
      (m) =>
        ["TRIBUTE", "TO_GRAVE", "BANISH", "TO_HAND", "TO_DECK"].includes(m.move) &&
        (m.pick === "THIS_CARD" || (m.cards && "who" in m.cards && m.cards.who === "THIS_CARD")),
    )
  ) {
    // ocgcore fires EVENT_PHASE+PHASE_* repeatedly during that phase step; a phase trigger whose cost does not remove
    // this card from its zone must cap at 1 activation per phase/turn (e.g. Psychic End Punisher, Lady Heat).
    sets.push("SetCountLimit(1)");
  }

  const globalCheck = createGlobalCheckResolver(script, "tp");
  const moveCtx = createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck });
  moveCtx.categories = categories;
  moveCtx.limitFlags = limits.flags;

  const trigMatCheck =
    script.dialect.engine !== "edopro" &&
    effect.kind === "TRIGGER" &&
    effect.event === "SPSUMMON_SUCCESS" &&
    effect.eventOf === "SELF"
      ? extractTriggerMaterialCheck(effect.requires)
      : undefined;

  // For non-SPSUMMON_SUCCESS-SELF effects (e.g. Saryuja Skull Dread's 2+ and 3+ effects), ocgcore clears
  // Card.GetMaterial() after the Summon window ends, so checking `#c:GetMaterial()>=N` later in SetCondition always
  // evaluates to 0. Capture `c:GetMaterialCount() <op> N` in a SINGLE+CONTINUOUS EVENT_SPSUMMON_SUCCESS
  // (CANNOT_DISABLE) listener that sets a RESET_EVENT+RESETS_STANDARD card flag checked in SetCondition.
  let matCountFlagExpr: string | undefined;
  let effectiveRequires = effect.requires;
  if (
    script.dialect.engine !== "edopro" &&
    !trigMatCheck &&
    !(effect.kind === "TRIGGER" && effect.event === "SPSUMMON_SUCCESS" && effect.eventOf === "SELF") &&
    effect.requires?.length
  ) {
    const remaining: NonNullable<EffectSchema["requires"]> = [];
    const flagExprs: string[] = [];
    for (const cond of effect.requires) {
      if (
        "compare" in cond &&
        typeof cond.compare.to === "number" &&
        typeof cond.compare.value === "object" &&
        cond.compare.value !== null &&
        "countOf" in cond.compare.value &&
        typeof cond.compare.value.countOf === "object" &&
        cond.compare.value.countOf !== null &&
        "cards" in cond.compare.value.countOf &&
        "who" in cond.compare.value.countOf.cards &&
        cond.compare.value.countOf.cards.who === "SUMMON_MATERIALS" &&
        cond.compare.value.countOf.cards.of &&
        "who" in cond.compare.value.countOf.cards.of &&
        cond.compare.value.countOf.cards.of.who === "THIS_CARD"
      ) {
        const op =
          cond.compare.is === "AT_LEAST"
            ? ">="
            : cond.compare.is === "EQUAL"
              ? "=="
              : cond.compare.is === "AT_MOST"
                ? "<="
                : undefined;
        if (op) {
          const key = `matcount:${op}:${cond.compare.to}`;
          const flagCode = script.once(key, () => {
            const fc = script.autoFlag();
            const regop = script.fn("regop", "e,tp,eg,ep,ev,re,r,rp", [
              "local c=e:GetHandler()",
              `if c:GetMaterialCount()${op}${cond.compare.to} then`,
              `\tc:RegisterFlagEffect(${fc},RESET_EVENT+RESETS_STANDARD,0,1)`,
              "end",
            ]);
            script.effect([
              "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS)",
              "SetProperty(EFFECT_FLAG_CANNOT_DISABLE)",
              "SetCode(EVENT_SPSUMMON_SUCCESS)",
              `SetOperation(${regop})`,
            ]);
            return fc;
          });
          flagExprs.push(`e:GetHandler():GetFlagEffect(${flagCode})>0`);
          continue;
        }
      }
      remaining.push(cond);
    }
    if (flagExprs.length) {
      matCountFlagExpr = and(flagExprs);
      effectiveRequires = remaining;
    }
  }

  const needsGraveCheck =
    script.dialect.engine !== "edopro" &&
    effect.kind === "TRIGGER" &&
    effect.eventOf !== "SELF" &&
    !effect.merged &&
    !trigMatCheck &&
    Boolean(effect.from?.includes("GRAVE")) &&
    Boolean(effect.event && GRAVE_ALREADY_CHECK_EVENTS.has(effect.event)) &&
    !effect.modes?.some((m) => Boolean(m.cost?.length)) &&
    declarationLink(card)?.declarer !== effect;

  const useAuxNbtg = isAuxNbtgEffect(effect) && Boolean(script.dialect.auxHelper("aux.nbtg"));
  const twoTurnExpr = limits.twoTurnFlag
    ? `e:GetHandler():GetFlagEffectLabel(${limits.twoTurnFlag})~=Duel.GetTurnCount()-1`
    : undefined;
  const auxCond = !trigMatCheck && !matCountFlagExpr && !dsAtkDef && !useAuxNbtg && !twoTurnExpr ? matchAuxCondition(script, effect) : undefined;
  const dsExpr = "(Duel.GetCurrentPhase()~=PHASE_DAMAGE or not Duel.IsDamageCalculated())";

  const buildConditionExpr = (): string | undefined => {
    if (trigMatCheck) {
      const remExpr = trigMatCheck.remaining.length
        ? conditions(trigMatCheck.remaining, {
            script,
            tp: "tp",
            e: "e",
            eg: "eg",
            ep: "ep",
            ev: "ev",
            re: "re",
            r: "r",
            rp: "rp",
            counted: moveCtx.counted,
            globalCheck,
          })
        : undefined;
      const labelCond = trigMatCheck.atLeast === 1 ? "e:GetLabel()>0" : `e:GetLabel()>=${trigMatCheck.atLeast}`;
      return and([
        ...(remExpr && remExpr !== "true" ? [remExpr] : []),
        labelCond,
        ...(twoTurnExpr ? [twoTurnExpr] : []),
      ]);
    }
    if (effectiveRequires?.length || matCountFlagExpr) {
      // What the card's activation declared, kept in this effect's label (Boompoline!!'s zone: thcon's
      // e:GetLabelObject():GetLabel()), is known as the condition checks
      const linked = new Bindings();
      linkedDeclaredBindings(card, effect, linked);
      const condExpr = effectiveRequires?.length
        ? conditions(effectiveRequires, {
            script,
            tp: "tp",
            e: "e",
            eg: "eg",
            ep: "ep",
            ev: "ev",
            re: "re",
            r: "r",
            rp: "rp",
            counted: moveCtx.counted,
            globalCheck,
            ...(linked.names().length ? { bindings: linked } : {}),
          })
        : undefined;
      return and([
        ...(dsAtkDef ? [dsExpr] : []),
        ...(condExpr && condExpr !== "true" ? [condExpr] : []),
        ...(matCountFlagExpr ? [matCountFlagExpr] : []),
        ...(useAuxNbtg ? ["Duel.IsChainNegatable(ev)"] : []),
        ...(twoTurnExpr ? [twoTurnExpr] : []),
      ]);
    }
    if (dsAtkDef) {
      return and([
        dsExpr,
        ...(useAuxNbtg ? ["Duel.IsChainNegatable(ev)"] : []),
        ...(twoTurnExpr ? [twoTurnExpr] : []),
      ]);
    }
    if (useAuxNbtg || twoTurnExpr) {
      return and([...(useAuxNbtg ? ["Duel.IsChainNegatable(ev)"] : []), ...(twoTurnExpr ? [twoTurnExpr] : [])]);
    }
    return auxCond ? `${auxCond}(e,tp,eg,ep,ev,re,r,rp)` : undefined;
  };

  const emitConditionSet = (graveCheckVar: string | undefined): string | undefined => {
    if (graveCheckVar) {
      const sefilter = script.fn("sefilter", "c,se", ["return c:GetReasonEffect()~=se"]);
      const condExpr = buildConditionExpr();
      const lines = [
        "local se=e:GetLabelObject():GetLabelObject()",
        "if se then",
        `\teg=eg:Filter(${sefilter},nil,se)`,
        "\tif #eg==0 then return false end",
        "end",
        `return ${condExpr ?? "true"}`,
      ];
      return `SetCondition(${script.fn("condition", "e,tp,eg,ep,ev,re,r,rp", lines)})`;
    }
    if (auxCond) return `SetCondition(${auxCond})`;
    if (dsAtkDef && !trigMatCheck && !effectiveRequires?.length && !matCountFlagExpr) {
      const dsHelper = !useAuxNbtg && !twoTurnExpr ? script.dialect.auxHelper("aux.dscon") : undefined;
      if (dsHelper) return `SetCondition(${dsHelper})`;
    }
    const condExpr = buildConditionExpr();
    return condExpr ? `SetCondition(${script.fn("condition", "e,tp,eg,ep,ev,re,r,rp", [`return ${condExpr}`])})` : undefined;
  };

  const condInsertAt = sets.length;
  if (!needsGraveCheck) {
    const condSet = emitConditionSet(undefined);
    if (condSet) sets.push(condSet);
  }

  const costFn = writeCost(moveCtx);
  if (costFn) {
    sets.push(`SetCost(${costFn})`);
    if (costFn === "aux.bfgcost") {
      script.bridge("bfgcost-helper", { sets, atoms: ["Cost s.function / aux.bfgcost"] });
    }
  }
  if (
    limits.flags.length > 0 &&
    (effect.limit?.per === "WHILE_FACE_UP" || effect.alsoLimit?.per === "WHILE_FACE_UP")
  ) {
    script.bridge("while-face-up-flag", {
      sets,
      atoms: ["Property -NO_TURN_RESET", "Cost (none) / s.function", "Condition s.function / (none)"],
    });
  }
  if (
    effect.kind === "IGNITION" &&
    effect.from?.includes("MZONE") &&
    card.printed.archetypes?.includes(486)
  ) {
    // "Ars Magna" (0x1e6) monsters' on-field Ignition Effects are dynamically upgraded to Quick Effects by
    // Ars Magna "Citrinitas" (37279096) via EVENT_ADJUST, without cloning QUICK_O / IsCanBeQuickEffect on each monster.
    if (!sets.some((s) => s.startsWith("SetCondition("))) {
      script.bridge("activate-as-quick-adjust", { sets, atoms: ["Condition s.function / (none)"] });
    }
    script.bridge("activate-as-quick-adjust", { setup: "effect only in MyCard's: Type=QUICK_O Code=FREE_CHAIN" });
  }

  if (effect.modes?.length) {
    if (script.dialect.engine === "edopro") unwritten("edopro: modal effects");
    const chosenSet = new Set(effect.modes.map((m) => m.chosenOn));
    if (chosenSet.size !== 1) unwritten("effects: modes with mixed chosenOn");
    const chosenOn = effect.modes[0].chosenOn;
    // Each mode targets a card, or a player, only if what it does does (Dragon's Gunfire's damage targets a player, its
    // destruction a card)
    const baseFlags = (effect.flags ?? []).filter((f) => f !== "CARD_TARGET" && f !== "PLAYER_TARGET");

    const branches: ModeBranch[] = effect.modes.map((m) => {
      const modeDoes = (effect.does ?? []).filter((p) => p.mode === m.mode || p.mode === undefined);
      const modeHasTarget =
        modeDoes.some((p) => p.moves?.some((mv) => mv.pick === "TARGETED")) ||
        Boolean(effect.targets && effect.legal?.some((c) => "atLeast" in c && "matching" in c.of && c.of.matching.targetable));
      const modeTargetsPlayer = Boolean(effect.flags?.includes("PLAYER_TARGET") && playerMoveSides(modeDoes).size);
      const modeFlags = [...baseFlags, ...(modeTargetsPlayer ? ["PLAYER_TARGET"] : []), ...(modeHasTarget ? ["CARD_TARGET"] : [])];
      const branchEffect: EffectSchema = {
        ...effect,
        modes: undefined,
        does: modeDoes,
        targets: modeHasTarget,
        flags: modeFlags,
      };
      const branchCtx = createMoveContext(script, card, branchEffect, { tokenStats: context?.tokenStats, globalCheck });
      // A mode's moves are the effect's chain link's: its categories are the whole effect's
      branchCtx.categories = categories;
      branchCtx.bindings = moveCtx.bindings.clone();

      // The mode's own cost (a Vanquish Soul reveal, Blitzclique return, etc.), paid once it is chosen on activation
      let costCheck: string | undefined;
      const costLines: string[] = [];
      const namesBefore = new Set(branchCtx.bindings.names());
      if (m.cost?.length) {
        if (chosenOn !== "ACTIVATION") unwritten("effects: a mode's own cost, chosen on resolution");
        const checks: string[] = [];
        for (const mv of m.cost) {
          const compiled = compileCostMove(mv, branchCtx);
          if (compiled.preDecls?.length) {
            checks.push(toCheckExpr([...compiled.preDecls, `return ${compiled.check}`], script));
          } else {
            checks.push(compiled.check);
          }
          costLines.push(...compiled.exec);
        }
        // The mode's choice is kept in `e:SetLabel(op)`: a mode's own cost may keep a card/group in `e:SetLabelObject`,
        // but cannot write a scalar to `e:SetLabel(...)`.
        const addedLabelSlot = branchCtx.bindings
          .entriesList()
          .some(([name, b]) => !namesBefore.has(name) && b.labelSlot !== undefined);
        if (addedLabelSlot || costLines.some((l) => /\be:SetLabel\(/.test(l))) {
          unwritten("effects: a mode's own cost remembered for its resolution");
        }
        costCheck = and(checks);
      }

      const plan = buildTargetPlan(branchCtx);
      const twoTurnOpLines = limits.twoTurnFlag
        ? [
            "local hc=e:GetHandler()",
            "if hc:IsRelateToEffect(e) then",
            `\thc:RegisterFlagEffect(${limits.twoTurnFlag},RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END,0,2,Duel.GetTurnCount())`,
            "end",
          ]
        : [];
      const opLines = [...buildOperationLines(branchCtx, { allowMode: true }), ...twoTurnOpLines];
      const propParts = [...baseFlags, ...(modeTargetsPlayer ? ["PLAYER_TARGET"] : []), ...(plan.hasTargets ? ["CARD_TARGET"] : [])].map(flag);
      // When the mode can be chosen at all (K9-X Werewolf's "during your turn" / "during your opponent's turn")
      const modeLegal = m.legal?.length ? conditions(m.legal, makeCondCtx(branchCtx)) : undefined;
      const legalExpr = modeLegal ? (plan.legalExpr === "true" ? modeLegal : and([plan.legalExpr, modeLegal])) : plan.legalExpr;

      return {
        mode: m.mode,
        descExpr: script.description(m.description),
        legalExpr,
        categories: modeCategoriesFromDoes(modeDoes) ?? [],
        property: mask(propParts),
        limit: m.limit ? flagLimit(script, m.limit, "modes") : undefined,
        costCheck,
        costLines,
        chkcExpr: plan.chkcExpr,
        tgLines: plan.tgLines,
        opLines,
      };
    });

    const { targetFn, opFn } = writeModesTargetAndOp(script, chosenOn, branches, {
      hasTargetsElsewhere: effect.targets,
    });
    sets.push(`SetTarget(${targetFn})`, `SetOperation(${opFn})`);
  } else if (cycleFlip) {
    script.reserveFlags(0);
    const flagExpr = script.dialect.flagCode(0);
    const targetFn = script.fn("target", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "local c=e:GetHandler()",
      `if chk==0 then return c:IsCanTurnSet() and c:GetFlagEffect(${flagExpr})==0 end`,
      `c:RegisterFlagEffect(${flagExpr},RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET+RESET_PHASE+PHASE_END,0,1)`,
      "Duel.SetOperationInfo(0,CATEGORY_POSITION,c,1,0,0)",
    ]);
    const opFn = script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", [
      "local c=e:GetHandler()",
      "if c:IsRelateToEffect(e) and c:IsFaceup() then",
      "\tDuel.ChangePosition(c,POS_FACEDOWN_DEFENSE)",
      "end",
    ]);
    sets.push(`SetTarget(${targetFn})`, `SetOperation(${opFn})`);
  } else {
    const targetFn = writeTarget(moveCtx);
    if (targetFn) sets.push(`SetTarget(${targetFn})`);

    const opFn = limits.twoTurnFlag
      ? script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", [
          ...buildOperationLines(moveCtx),
          "local hc=e:GetHandler()",
          "if hc:IsRelateToEffect(e) then",
          `\thc:RegisterFlagEffect(${limits.twoTurnFlag},RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END,0,2,Duel.GetTurnCount())`,
          "end",
        ])
      : writeOperation(moveCtx);
    if (opFn) sets.push(`SetOperation(${opFn})`);
  }

  if (needsGraveCheck) {
    const usesLabelObj =
      moveCtx.bindings.hasLabelObject() ||
      sets.some((s) => s.startsWith("SetLabelObject(")) ||
      effect.does?.some((p) => p.moves?.some((m) => m.pick === "TARGETED")) === true &&
        JSON.stringify(effect.does ?? []).includes('"TARGET2"');
    const graveCheckVar = usesLabelObj ? undefined : writeGraveAlreadyCheck(script);
    const condSet = emitConditionSet(graveCheckVar);
    if (condSet) sets.splice(condInsertAt, 0, condSet);
    if (graveCheckVar) {
      sets.push(`SetLabelObject(${graveCheckVar})`);
      script.bridge("grave-already-check", { sets, atoms: ["LabelObject (none) / <effect 1>"] });
    }
  }

  const effVar = script.effect(sets);
  if (trigMatCheck) {
    const matExpr = expression(trigMatCheck.matFilter, {
      card: "c",
      self: "sc",
      tp: "sc:GetControler()",
      dialect: script.dialect,
      script,
    });
    const filterFn = script.fn("valfilter", "c,sc", [`return ${matExpr}`]);
    writeMaterialCheck(script, {
      targetEffectVar: effVar,
      mode: "COUNT_OR_MASK",
      filterFn,
    });
  }
}

/**
 * Simple Equip Spell activation: targets a matching face-up monster in MZone, sets `CATEGORY_EQUIP` operation info
 * (`c4614116.lua` line 43), and equips itself on resolution. Supports `requires` (`SetCondition`, e.g. Hercules Base)
 * and `onActivation` (`DECLARE`, e.g. Nephe Shaddoll Fusion).
 */
function writeSimpleEquipActivation(script: Script, card: CardSchema, effect: EffectSchema, context?: WriterContext) {
  only(
    effect,
    ["speed", "event", "description", "limit", "flags", "does", "legal", "requires", "onActivation"],
    "an Equip Spell's activation",
  );
  if (effect.event !== "FREE_CHAIN") unwritten(`effects: an activation on ${effect.event}`);
  const sets = ["SetType(EFFECT_TYPE_ACTIVATE)", "SetCode(EVENT_FREE_CHAIN)"];
  if (effect.description !== undefined) sets.push(`SetDescription(${script.description(effect.description)})`);
  if (effect.limit) sets.push(limitCall(script, effect.limit));

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same([...(effect.flags ?? [])].sort(), ["CARD_TARGET", "CONTINUOUS_TARGET"]) || !same(effectCategories(card, effect), ["EQUIP"]))
    unwritten("effects: an Equip Spell's activation with other flags or categories");
  const equip = { move: "EQUIP", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", to: { ref: "TARGET" }, reasons: ["EFFECT"] };
  if (!same(effect.does, [{ part: 1, level: "EFFECT", optional: false, moves: [equip] }]))
    unwritten("effects: an Equip Spell's activation that does more than equip it to its target");
  const legal = effect.legal ?? [];
  const need = legal.length === 1 && "atLeast" in legal[0] && legal[0].atLeast === 1 && "matching" in legal[0].of ? legal[0].of.matching : undefined;
  if (!need || need.count !== 1 || !need.targetable || need.viewOf) unwritten("effects: an Equip Spell's activation with other legality");
  const sides = (["own", "opponent"] as const).filter((side) => need.from[side]?.length);
  if (sides.some((side) => !same(need.from[side], ["MZONE"]))) unwritten("effects: an Equip Spell that targets elsewhere than a Monster Zone");

  const globalCheck = createGlobalCheckResolver(script, "tp");
  if (effect.requires?.length) {
    const condExpr = conditions(effect.requires, {
      script,
      tp: "tp",
      e: "e",
      eg: "eg",
      ep: "ep",
      ev: "ev",
      re: "re",
      r: "r",
      rp: "rp",
      counted: collectCountedNeeds(effect),
      globalCheck,
    });
    sets.push(`SetCondition(${script.fn("condition", "e,tp,eg,ep,ev,re,r,rp", [`return ${condExpr}`])})`);
  }

  const onActLines = effect.onActivation?.length
    ? writeOnActivationLines(createMoveContext(script, card, effect, { tokenStats: context?.tokenStats, globalCheck }))
    : [];
  const except = effect.onActivation?.length ? effectDeclaredExcept(effect) : undefined;
  const extraChk0 = effect.onActivation?.length ? declareChecks(effect) : [];

  const { notSelf, cleaned } = splitNotSelfFilter(need.card);
  const baseFilterExpr = expression(cleaned, { card: "c", self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script });
  const targetFilterExpr =
    except?.subject === "TARGET"
      ? and([baseFilterExpr, declarableCheck(except.kinds, "c")].filter((x) => x !== "true"))
      : baseFilterExpr;
  const f =
    except?.subject === "TARGET"
      ? script.fn("eqfilter", "c", [`return ${targetFilterExpr}`])
      : filterFunction(script, cleaned, { self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script }, "eqfilter");
  const exc = notSelf ? "e:GetHandler()" : "nil";
  const where = `${f},tp,${locations(need.from.own)},${locations(need.from.opponent)}`;
  const is = (c: string) => expression(need.card, { card: c, self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script });
  const chkcExtra = except?.subject === "TARGET" ? [declarableCheck(except.kinds, "chkc")] : [];
  const controller = sides.length === 2 ? [] : [`chkc:IsControler(${sides[0] === "own" ? "tp" : "1-tp"})`];
  const target = script.fn("target", "e,tp,eg,ep,ev,re,r,rp,chk,chkc", [
    `if chkc then return ${and(["chkc:IsLocation(LOCATION_MZONE)", ...controller, is("chkc"), ...chkcExtra].filter((x) => x !== "true"))} end`,
    `if chk==0 then return ${and([`Duel.IsExistingTarget(${where},1,${exc})`, ...extraChk0])} end`,
    "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_EQUIP)",
    `Duel.SelectTarget(tp,${where},1,1,${exc})`,
    ...onActLines,
    "Duel.SetOperationInfo(0,CATEGORY_EQUIP,e:GetHandler(),1,0,0)",
  ]);
  const operation = script.fn("operation", "e,tp,eg,ep,ev,re,r,rp", [
    "local c=e:GetHandler()",
    "local tc=Duel.GetFirstTarget()",
    `if ${and(["c:IsRelateToEffect(e)", "tc:IsRelateToEffect(e)", is("tc")].filter((x) => x !== "true"))} then`,
    "\tDuel.Equip(tp,c,tc)",
    "end",
  ]);
  sets.unshift("SetCategory(CATEGORY_EQUIP)");
  sets.push(`SetProperty(${mask(["CARD_TARGET", "CONTINUOUS_TARGET"].map(flag))})`, `SetTarget(${target})`, `SetOperation(${operation})`);
  script.effect(sets);
}
