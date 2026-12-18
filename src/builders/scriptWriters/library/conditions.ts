import type {
  CardFilter,
  CardNumber,
  CardRef,
  Comparison,
  Condition,
  Counted,
  EffectRef,
  Move,
  Need,
  Property,
  Side,
  Value,
} from "../../../lib/cardSchema.js";
import type { Bindings } from "./bindings.js";
import type { ScriptDialect } from "./dialect.js";
import { and, atomic, hex, mask, or, Script, unwritten } from "./emit.js";
import { expression, filterWithArgs, NUMBER_GETTERS } from "./filters.js";
import { constant, locations, reasonMask } from "./tables.js";

/**
 * Conditions, Values, CardRefs, and Comparisons as Lua expressions: an effect's condition (SetCondition), activation
 * legality, cost/target/operation expressions, and continuous value functions. What each can check depends on what
 * parameters are in scope in the generated Lua callback; anything missing or unimplemented stops the card with Unwritten.
 */

/** The effect a value function is given (te, re, se), and how its player is found. */
export interface CheckedEffect {
  name: string;
  /** Lua for the effect's player: rp, te:GetOwnerPlayer(); none when the function isn't given one. */
  player?: string;
}

/**
 * Resolver request emitted by `ConditionContext.globalCheck`: what `happened` in a turn (counted, or its card types),
 * whether it happened to one card (`happenedTo`: "if this card was banished last turn"), `activations`, and whether a
 * card was activated this turn (`activated`, a filter's ACTIVATED_THIS_TURN). `card` is Lua for the one card.
 */
export type GlobalCheckRequest =
  | {
      kind: "happened";
      happened: Extract<CardRef, { happened: unknown }>["happened"];
      countMode?: "COUNT" | "CARD_TYPES";
      countThreshold?: number;
    }
  | { kind: "happenedTo"; happened: Extract<CardRef, { happened: unknown }>["happened"]; card: string; isSelf?: boolean }
  | { kind: "activated"; card: string }
  | { kind: "whenActivated"; condition: Condition }
  | {
      kind: "activations";
      activations: Extract<Value, { activations: unknown }>["activations"];
    };

export interface ConditionContext {
  script: Script;
  /** Lua for the effect's player: tp, or e:GetHandlerPlayer() where the function isn't given it. */
  tp: string;
  /** The effect variable (`e`), default `"e"`. */
  e?: string;
  /** The effect a value function checks, if it checks one. */
  effect?: CheckedEffect;
  /** The Summon type a summon condition is given (st). */
  summonType?: string;
  /** The Summon position bitmask a summon lock target is given (sumpos). */
  summonPosition?: string;
  /** The card a value function checks (CHECKED_CARD), if it is given one. */
  checked?: string;
  /** Lua variable names for event/chain callback args when in scope (`eg`, `ep`, `ev`, `re`, `r`, `rp`). */
  eg?: string;
  ep?: string;
  ev?: string;
  re?: string;
  r?: string;
  rp?: string;
  /** Formal-parameter renames for nested filter callbacks: `{ paramName: callerArgExpr }`. */
  argBindings?: Record<string, string>;
  /** Unified binding table for card/group/number refs, declared values, and moved counts/groups. */
  bindings?: Bindings;
  /** Ordered `{ atLeast, of: { matching } }` Needs from `requires`, backing lazy `COUNTED1..N` references. */
  counted?: Need[];
  /** Summoning player expression when inside a Summon/cost check (`SUMMONING_PLAYER`). */
  summonPlayer?: string;
  /** Optional duel-wide global check resolver for `CardRef.happened` and `Value.activations`. */
  globalCheck?: (req: GlobalCheckRequest) => string;
}

const HANDLER = "e:GetHandler()";

/** Lua bitwise/equality operator for each Comparison. */
const COMPARISONS: Record<Comparison, string> = {
  EQUAL: "==",
  NOT_EQUAL: "~=",
  LESS: "<",
  AT_MOST: "<=",
  MORE: ">",
  AT_LEAST: ">=",
};

/** Getter method on Card for each Property (scalar `GetClassCount` vs bitmask `SameValueCheck`). */
export const PROPERTY_GETTERS: Partial<Record<Property, { method: string; bitmask: boolean }>> = {
  NAME: { method: "GetCode", bitmask: false },
  ORIGINAL_NAME: { method: "GetOriginalCodeRule", bitmask: false },
  TYPE: { method: "GetType", bitmask: true },
  ATTRIBUTE: { method: "GetAttribute", bitmask: true },
  RACE: { method: "GetRace", bitmask: true },
  LEVEL: { method: "GetLevel", bitmask: false },
  ORIGINAL_LEVEL: { method: "GetOriginalLevel", bitmask: false },
  RANK: { method: "GetRank", bitmask: false },
  PLACE: { method: "GetLocation", bitmask: false },
};

/** The player a side is, from the effect's player's point of view; BOTH is no one player. */
export function player(side: Side, tp: string): string {
  if (side === "BOTH") unwritten("conditions: a player who is either player");
  return side === "OWN" ? tp : `1-${tp}`;
}

/** Optional player expression, falling back to the context player `tp`. */
function sidePlayer(side: Side | undefined, tp: string): string {
  return side ? player(side, tp) : tp;
}

/** Resolves an RML flag name (`THIS_CARD`, `THIS_CARD+1`, `FLAG_ID_*`, numeric code) to Lua using the active dialect. */
export function flagCodeExpr(flag: string, dialect: ScriptDialect): string {
  if (flag === "THIS_CARD") return dialect.flagCode(0);
  const plus = /^THIS_CARD\+(\d+)$/.exec(flag);
  if (plus) return dialect.flagCode(Number(plus[1]));
  if (flag.startsWith("FLAG_ID_")) return flag;
  if (/^\d+$/.test(flag)) return flag;
  return unwritten(`conditions: flag ${flag}`);
}

/** Whether a CardRef evaluates to a Lua Group rather than a single Card (or Effect). */
export function isGroupRef(ref: CardRef, context?: ConditionContext): boolean {
  if ("cards" in ref || "all" in ref || "deckTop" in ref || "happened" in ref) return true;
  if ("moved" in ref) return !(context?.bindings?.getMoved(ref.moved)?.single ?? false);
  if ("memory" in ref) return false;
  if ("ref" in ref) {
    if (ref.plus?.length || ref.minus?.length) return true;
    return !(context?.bindings?.isSingleCard(ref.ref) ?? false);
  }
  if ("who" in ref) {
    return (
      ref.who === "EVENT_CARDS" ||
      ref.who === "CHAIN_LINK_TARGETS" ||
      ref.who === "SUMMON_MATERIALS" ||
      ref.who === "MATERIALS_OF" ||
      ref.who === "EQUIPS_OF" ||
      ref.who === "EQUIPPED_BY_THIS" ||
      ref.who === "FUSION_MATERIALS" ||
      ref.who === "CHAIN_MATERIAL_MATERIALS" ||
      ref.who === "TRIBUTABLE" ||
      ref.who === "REPLACED_CARDS" ||
      ref.who === "HIGHEST" ||
      ref.who === "LOWEST"
    );
  }
  return false;
}

/** Conditions that must all hold, as one expression. */
export function conditions(list: Condition[], context: ConditionContext): string {
  return and(list.map((c) => condition(c, context)));
}

/** One Condition compiled to a Lua boolean expression. */
export function condition(c: Condition, context: ConditionContext): string {
  const eVar = context.e ?? "e";
  if ("all" in c) return conditions(c.all ?? [], context);
  if ("any" in c) return or((c.any ?? []).map((x) => atomic(condition(x, context))));
  if ("not" in c) return `not ${atomic(condition(c.not, context))}`;
  if ("atLeast" in c) return atLeast(c.atLeast, c.of, context);
  if ("exists" in c) {
    if ("happened" in c.exists && context.globalCheck) {
      return context.globalCheck({ kind: "happened", happened: c.exists.happened, countThreshold: 1 });
    }
    const expr = cardRefExpr(c.exists, context);
    return isGroupRef(c.exists, context) ? `#${expr}>0` : `${expr}~=nil`;
  }
  if ("is" in c) {
    if (isGroupRef(c.is.cards, context)) {
      const grp = cardRefExpr(c.is.cards, context, true);
      const { notSelf, cleaned } = splitNotSelf(c.is.filter);
      const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "cfilter");
      const exc = notSelf ? `${eVar}:GetHandler()` : "nil";
      const f = fn === "nil" ? "aux.TRUE" : fn;
      return `(#${grp}>0 and ${grp}:FilterCount(${f},${exc}${args.length ? `,${args.join(",")}` : ""})==#${grp})`;
    }
    return expression(c.is.filter, {
      ...toFilterCtx(context),
      card: card(c.is.cards, context),
    });
  }
  if ("stillOnChain" in c) return stillOnChain(c.stillOnChain, context);
  if ("contains" in c) {
    if ("happened" in c.contains.group && context.globalCheck) {
      const isSelf = "who" in c.contains.card && c.contains.card.who === "THIS_CARD";
      return context.globalCheck({
        kind: "happenedTo",
        happened: c.contains.group.happened,
        card: card(c.contains.card, context),
        isSelf,
      });
    }
    if (!isGroupRef(c.contains.group, context)) unwritten("conditions: contains in a non-group ref");
    return `${cardRefExpr(c.contains.group, context)}:IsContains(${card(c.contains.card, context)})`;
  }
  if ("same" in c) return `${card(c.same[0], context)}==${card(c.same[1], context)}`;
  if ("reasons" in c) {
    const r = context.r ?? unwritten("conditions: reasons where no reason parameter is given");
    return `${r}&${mask(c.reasons.map((name) => constant("REASON_", name)))}~=0`;
  }
  if ("fieldSpell" in c) {
    const args = c.fieldSpell.player
      ? `${c.fieldSpell.name},${player(c.fieldSpell.player, context.tp)},LOCATION_FZONE`
      : String(c.fieldSpell.name);
    return `Duel.IsEnvironment(${args})`;
  }
  if ("oneOfEach" in c) {
    if (!c.oneOfEach.attributes?.length) unwritten("conditions: oneOfEach without attributes");
    const grp = cardRefExpr(c.oneOfEach.in, context, true);
    return and(c.oneOfEach.attributes.map((attr) => `${grp}:IsExists(Card.IsAttribute,1,nil,${constant("ATTRIBUTE_", attr)})`));
  }
  if ("eventCards" in c) {
    const eg = context.eg ?? unwritten("conditions: eventCards where no event group eg is given");
    const { notSelf, cleaned } = splitNotSelf(c.eventCards.card);
    const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "egfilter");
    const exc = notSelf ? `${eVar}:GetHandler()` : "nil";
    const f = fn === "nil" ? "aux.TRUE" : fn;
    return `${eg}:IsExists(${f},${c.eventCards.count},${exc}${args.length ? `,${args.join(",")}` : ""})`;
  }
  if ("turn" in c) return `Duel.GetTurnPlayer()${c.turn === "OWN" ? "==" : "~="}${context.tp}`;
  if ("phase" in c) return or(c.phase.map((name) => phaseExpr(name)));
  if ("phaseStart" in c) return "not Duel.CheckPhaseActivity()";
  if ("whenActivated" in c) {
    if (!context.globalCheck) unwritten("conditions: whenActivated without global check");
    return context.globalCheck({ kind: "whenActivated", condition: c.whenActivated });
  }
  if ("damageCalculated" in c) return "Duel.IsDamageCalculated()";
  if ("canEnterBattlePhase" in c) return "Duel.IsAbleToEnterBP()";
  if ("chainLink" in c) return chainLinkExpr(c.chainLink, context);
  if ("chainLinks" in c) return `Duel.GetCurrentChain()<=${c.chainLinks}`;
  if ("chainNamesUnique" in c) return "Duel.CheckChainUniqueness()";
  if ("sameEffect" in c) return `${effectRefExpr(c.sameEffect[0], context)}==${effectRefExpr(c.sameEffect[1], context)}`;
  if ("compare" in c) return compareExpr(c.compare, context);
  if ("player" in c) {
    const pVar =
      c.player.which === "EVENT"
        ? (context.ep ?? unwritten("conditions: event player where ep is not given"))
        : (context.rp ?? unwritten("conditions: reason player where rp is not given"));
    return `${pVar}==${player(c.player.is, context.tp)}`;
  }
  if ("playerAffectedBy" in c) {
    const code = /^\d+$/.test(c.playerAffectedBy.effect)
      ? c.playerAffectedBy.effect
      : constant("EFFECT_", c.playerAffectedBy.effect);
    return `Duel.IsPlayerAffectedByEffect(${sidePlayer(c.playerAffectedBy.player, context.tp)},${code})`;
  }
  if ("canDraw" in c) {
    const p = sidePlayer(c.canDraw.player, context.tp);
    return `Duel.IsPlayerCanDraw(${p}${c.canDraw.count !== undefined ? `,${c.canDraw.count}` : ""})`;
  }
  if ("canPayLP" in c) {
    return `Duel.CheckLPCost(${sidePlayer(c.canPayLP.player, context.tp)},${valueExpr(c.canPayLP.amount, context)})`;
  }
  if ("playerCan" in c) return playerCanExpr(c.playerCan, context);
  if ("necroValley" in c) {
    const active = `Duel.IsPlayerAffectedByEffect(${context.tp},EFFECT_NECRO_VALLEY)`;
    return c.necroValley === "DOESNT_APPLY" ? `not ${active}` : active;
  }
  if ("costChecked" in c) return `${eVar}:IsCostChecked()`;
  if ("effectIs" in c) return `${eVar}:IsHasType(${mask(c.effectIs.map((t) => constant("EFFECT_TYPE_", t)))})`;
  if ("effect" in c) return checkedEffect(c.effect, context);
  if ("summonType" in c) {
    if (!context.summonType) unwritten("conditions: a Summon type, where none is given");
    return or(c.summonType.map((name) => `${context.summonType}&${constant("SUMMON_TYPE_", name)}==${constant("SUMMON_TYPE_", name)}`));
  }
  if ("summonPosition" in c) {
    const posVar =
      context.summonPosition ??
      (context.summonType === "sumtype" && context.effect?.name === "se" ? "sumpos" : undefined);
    if (!posVar) unwritten("conditions: a Summon position, where none is given");
    const posMask = mask(c.summonPosition.map((name) => constant("POS_", name)));
    return `${posVar}&${posMask}~=0`;
  }
  if ("mode" in c) return `${eVar}:GetLabel()==${c.mode}`;
  if ("never" in c) return "false";
  return unwritten(`conditions: ${Object.keys(c)[0]}`);
}

/** Single-card phases and the whole Battle Phase (`Duel.IsBattlePhase()`). */
const DIRECT_PHASES = new Set(["DRAW", "STANDBY", "MAIN1", "MAIN2", "END", "BATTLE_START", "BATTLE_STEP", "DAMAGE", "DAMAGE_CAL"]);

function phaseExpr(name: string): string {
  if (name === "BATTLE") return "Duel.IsBattlePhase()";
  if (!DIRECT_PHASES.has(name)) unwritten(`conditions: the phase ${name}`);
  return `Duel.GetCurrentPhase()==${constant("PHASE_", name)}`;
}

/** Builds a filter context sharing scope variables with the surrounding condition context. */
function toFilterCtx(context: ConditionContext) {
  const eVar = context.e ?? "e";
  return {
    self: `${eVar}:GetHandler()`,
    tp: context.tp,
    dialect: context.script.dialect,
    script: context.script,
    effect: eVar,
    checked: context.checked,
    argBindings: context.argBindings,
    bindings: context.bindings,
    counted: context.counted,
    eg: context.eg,
    ep: context.ep,
    ev: context.ev,
    re: context.re,
    r: context.r,
    rp: context.rp,
    summonPlayer: context.summonPlayer,
    globalCheck: context.globalCheck,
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

/** Resolves a CardRef as an expression for one Card (extracting `:GetFirst()` for 1-card groups, EVENT_CARDS, or SUMMON_MATERIALS). */
function card(ref: CardRef, context: ConditionContext): string {
  if ("ref" in ref && !ref.plus?.length && !ref.minus?.length) {
    const single = context.bindings?.singleCardExpr(ref.ref);
    if (single) return single;
  }
  if ("who" in ref && (ref.who === "EVENT_CARDS" || ref.who === "SUMMON_MATERIALS")) {
    return `${cardRefExpr(ref, context, true)}:GetFirst()`;
  }
  if ("moved" in ref) {
    const moved = context.bindings?.getMoved(ref.moved);
    if (moved?.cardsExpr) return moved.single ? moved.cardsExpr : `${moved.cardsExpr}:GetFirst()`;
  }
  if (isGroupRef(ref, context)) unwritten(`conditions: single card expected for ${JSON.stringify(ref)}`);
  return cardRefExpr(ref, context, false);
}

/**
 * The Xyz Monster a DETACH takes materials from: the one whose materials its cards are among (card: { among:
 * [MATERIALS_OF x] }, as RML reads "detach 1 material from this card"), or, for a move that names no materials, this
 * card. Card:RemoveOverlayCard takes no filter, so a DETACH whose materials must also match one stops the card.
 */
export function detachedFrom(move: Move, context: ConditionContext): string {
  const among = move.card?.among;
  if (among) {
    const of = among.length === 1 && "who" in among[0] && among[0].who === "MATERIALS_OF" ? among[0] : undefined;
    if (!of || Object.keys(move.card!).length > 1) unwritten("moves: DETACH of materials that must match a filter");
    return of.of ? card(of.of, context) : `${context.e ?? "e"}:GetHandler()`;
  }
  if (move.cards && "ref" in move.cards) unwritten("moves: DETACH of cards it doesn't say are an Xyz Monster's materials");
  return move.cards ? cardRefExpr(move.cards, context) : `${context.e ?? "e"}:GetHandler()`;
}

/**
 * Where a REMOVE_COUNTER takes counters from: a card (`cards`, this card when none is named), or any of the cards a
 * player has on the field (from: ONFIELD, "remove 1 Spell Counter from your field"), as Duel.RemoveCounter(tp,s,o,…)
 * does (MyCard's Arcanite Magician, Power of the Guardians). `check` is whether they can be removed.
 */
export function counterRemoval(move: Move, context: ConditionContext): { check: string; remove: string } {
  if (!move.counter) unwritten("moves: REMOVE_COUNTER without counter");
  const counter = /^(0x|\d+)/i.test(move.counter) ? move.counter : constant("COUNTER_", move.counter);
  const amount = move.amount !== undefined ? valueExpr(move.amount, context) : "1";
  const tp = context.tp;
  const tail = `${counter},${amount},${reasonMask(move)}`;
  if (!move.cards && move.from) {
    const fields = [move.from.own ?? [], move.from.opponent ?? []];
    if (fields.some((places) => places.some((place) => place !== "ONFIELD")) || move.card) {
      unwritten("moves: REMOVE_COUNTER from cards other than any on the field");
    }
    const [s, o] = fields.map((places) => (places.length ? 1 : 0));
    return { check: `Duel.IsCanRemoveCounter(${tp},${s},${o},${tail})`, remove: `Duel.RemoveCounter(${tp},${s},${o},${tail})` };
  }
  if (move.from) unwritten("moves: REMOVE_COUNTER from named cards and places");
  const holder = move.cards ? cardRefExpr(move.cards, context) : `${context.e ?? "e"}:GetHandler()`;
  return { check: `${holder}:IsCanRemoveCounter(${tp},${tail})`, remove: `${holder}:RemoveCounter(${tp},${tail})` };
}

/**
 * Where a context's refs keep what the effect's activation declared (a DECLARE's RACE, ATTRIBUTE...), for the
 * { declared } values of its operation: a name no RML ref has.
 */
export const declaredRef = (kind: string) => `DECLARED_${kind}`;

/** Resolves a CardRef to Lua (Card, Group, or Effect depending on the ref). */
export function cardRefExpr(ref: CardRef, context: ConditionContext, expectGroup = false): string {
  const eVar = context.e ?? "e";
  if ("unread" in ref) unwritten(`conditions: unread card ref (${ref.unread})`);
  if ("token" in ref) unwritten("conditions: token reference outside summon/token move");
  if ("cards" in ref) {
    const parts = ref.cards.map((item) => cardRefExpr(item, context));
    if (!parts.length) unwritten("conditions: empty combined card ref");
    if (parts.length === 1) return parts[0];
    if (ref.cards.every((item) => !isGroupRef(item, context))) {
      return `Group.FromCards(${parts.join(",")})`;
    }
    const init = isGroupRef(ref.cards[0], context) ? parts[0] : `Group.FromCards(${parts[0]})`;
    return parts.slice(1).reduce((acc, part) => `(${acc}+${part})`, init);
  }
  if ("memory" in ref) {
    const m = ref.memory;
    if (!("effect" in m) || m.slot !== "OBJECT") unwritten(`conditions: memory card ref ${JSON.stringify(m)}`);
    return `${effectRefExpr(m.effect, context)}:GetLabelObject()`;
  }
  if ("deckTop" in ref) {
    const p = sidePlayer(ref.deckTop.player, context.tp);
    const ct = ref.deckTop.count !== undefined ? valueExpr(ref.deckTop.count, context) : "1";
    return `Duel.GetDecktopGroup(${p},${ct})`;
  }
  if ("all" in ref) {
    const { notSelf, cleaned } = splitNotSelf(ref.all.card);
    const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "cfilter");
    const exc = notSelf ? `${eVar}:GetHandler()` : "nil";
    return `Duel.GetMatchingGroup(${fn},${context.tp},${locations(ref.all.from.own)},${locations(ref.all.from.opponent)},${exc}${args.length ? `,${args.join(",")}` : ""})`;
  }
  if ("happened" in ref) unwritten("conditions: happened card ref without global check");
  if ("moved" in ref) {
    const moved = context.bindings?.getMoved(ref.moved);
    if (moved?.cardsExpr) {
      return expectGroup && moved.single ? `Group.FromCards(${moved.cardsExpr})` : moved.cardsExpr;
    }
    unwritten(`conditions: the card ${JSON.stringify(ref)}`);
  }
  if ("ref" in ref) {
    let base: string | undefined = context.bindings?.get(ref.ref)?.expr;
    if (!base) {
      const m = /^COUNTED(\d+)$/.exec(ref.ref);
      const need = m ? context.counted?.[Number(m[1]) - 1] : undefined;
      if (need) {
        const { group, exclude, args, tp } = matching(need, context);
        base = `Duel.GetMatchingGroup(${group.filter},${tp},${group.own},${group.opponent},${exclude}${args.length ? `,${args.join(",")}` : ""})`;
      }
    }
    if (!base) unwritten(`conditions: unresolved card ref ${ref.ref}`);
    const hasMod = Boolean(ref.plus?.length || ref.minus?.length);
    if (hasMod && !isGroupRef({ ref: ref.ref }, context)) base = `Group.FromCards(${base})`;
    for (const add of ref.plus ?? []) base = `(${base}+${cardRefExpr(add, context)})`;
    for (const sub of ref.minus ?? []) base = `(${base}-${cardRefExpr(sub, context)})`;
    return base;
  }
  if ("who" in ref) {
    // The card whose battle target, equip target, materials, etc. are meant: one Card, never a Group
    const ofRef = ref.of;
    const ownerCard = (): string => (ofRef ? card(ofRef, context) : `${eVar}:GetHandler()`);
    switch (ref.who) {
      case "THIS_CARD":
        return context.bindings?.get("THIS_CARD")?.expr ?? `${eVar}:GetHandler()`;
      case "CHECKED_CARD":
        return context.checked ?? unwritten("conditions: CHECKED_CARD where no card is given");
      case "AFFECTED_CARD":
        return context.bindings?.get("AFFECTED_CARD")?.expr ?? context.checked ?? unwritten("conditions: AFFECTED_CARD where none is given");
      case "EVENT_CARDS":
        return context.eg ?? unwritten("conditions: EVENT_CARDS where eg is not given");
      case "CHAIN_LINK":
        return context.re ?? unwritten("conditions: CHAIN_LINK where re is not given");
      case "CHAIN_LINK_CARD":
        return `${context.re ?? unwritten("conditions: CHAIN_LINK_CARD where re is not given")}:GetHandler()`;
      case "CHAIN_LINK_TARGETS":
        return context.bindings?.get("CHAIN_LINK_TARGETS")?.expr ?? context.script.dialect.chainTargets;
      case "REASON_CARD":
        return `${ownerCard()}:GetReasonCard()`;
      case "REPLACED_CARDS":
        return context.bindings?.get("REPLACED_CARDS")?.expr ?? unwritten(`conditions: the card ${JSON.stringify(ref)}`);
      case "PREVIOUS_CHAIN_LINK": {
        const ev = context.ev ?? unwritten("conditions: PREVIOUS_CHAIN_LINK where ev is not given");
        return `Duel.GetChainInfo(${ev}-1,CHAININFO_TRIGGERING_EFFECT)`;
      }
      case "PREVIOUS_CHAIN_LINK_CARD": {
        const ev = context.ev ?? unwritten("conditions: PREVIOUS_CHAIN_LINK_CARD where ev is not given");
        return `Duel.GetChainInfo(${ev}-1,CHAININFO_TRIGGERING_EFFECT):GetHandler()`;
      }
      case "ATTACKER":
        return "Duel.GetAttacker()";
      case "ATTACK_TARGET":
        return "Duel.GetAttackTarget()";
      case "BATTLE_TARGET":
        return `${ownerCard()}:GetBattleTarget()`;
      case "EQUIPPED_MONSTER":
        return `${ownerCard()}:GetEquipTarget()`;
      case "CARD_IT_TARGETS":
        return `${ownerCard()}:GetFirstCardTarget()`;
      case "OWN_BATTLING_MONSTER":
        return `(Duel.GetBattleMonster(${context.tp}))`;
      case "OPPONENT_BATTLING_MONSTER":
        return `(select(2,Duel.GetBattleMonster(${context.tp})))`;
      case "SUMMON_MATERIALS": {
        const bound = context.bindings?.get("SUMMON_MATERIALS");
        if (bound) {
          const mats = bound.expr;
          if (!ref.role) return mats;
          const owner = ownerCard();
          return ref.role === "TUNER"
            ? `${mats}:Filter(Card.IsTuner,nil,${owner})`
            : `${mats}:Filter(Card.IsNotTuner,nil,${owner})`;
        }
        const owner = ownerCard();
        const mats = `${owner}:GetMaterial()`;
        if (!ref.role) return mats;
        return ref.role === "TUNER"
          ? `${mats}:Filter(Card.IsTuner,nil,${owner})`
          : `${mats}:Filter(Card.IsNotTuner,nil,${owner})`;
      }
      case "MATERIALS_OF":
        return `${ownerCard()}:GetOverlayGroup()`;
      case "EQUIPS_OF":
        return `${ownerCard()}:GetEquipGroup()`;
      case "EQUIPPED_BY_THIS": {
        const eqFlag = context.script.once("equipped_by_this_flag", () => context.script.autoFlag()) as string;
        const fn = context.script.fn("eqchk", "c", [`return c:GetFlagEffect(${eqFlag})>0`]);
        return `${ownerCard()}:GetEquipGroup():Filter(${fn},nil)`;
      }
      case "HIGHEST":
      case "LOWEST": {
        const by = ref.by ?? "ATTACK";
        const getter = NUMBER_GETTERS[by] ?? (by === "ATTACK" ? "GetAttack" : by === "DEFENSE" ? "GetDefense" : by === "LEVEL" ? "GetLevel" : by === "RANK" ? "GetRank" : by === "LINK" ? "GetLink" : undefined);
        if (!getter) unwritten(`conditions: ${ref.who} by ${by}`);
        const method = ref.who === "HIGHEST" ? "GetMaxGroup" : "GetMinGroup";
        // GetMaxGroup/GetMinGroup are Group methods: the cards compared must be a Group
        if (!ofRef || !isGroupRef(ofRef, context)) unwritten(`conditions: ${ref.who} of something that isn't a group of cards`);
        return `${cardRefExpr(ofRef, context, true)}:${method}(Card.${getter})`;
      }
      default:
        if (context.bindings?.has(ref.who)) return context.bindings.get(ref.who)!.expr;
        if (!expectGroup) return unwritten(`conditions: the card ${JSON.stringify(ref)}`);
        return unwritten(`conditions: the card group ${JSON.stringify(ref)}`);
    }
  }
  return unwritten(`conditions: the card ${JSON.stringify(ref)}`);
}

/** Resolves an EffectRef (`number | "THIS" | "CHAIN_LINK" | { memory }`) to Lua. */
export function effectRefExpr(ref: EffectRef, context: ConditionContext): string {
  if (typeof ref === "number") {
    const registered = context.script.setup.flatMap((line) => /^c:RegisterEffect\((e\d+)\)$/.exec(line)?.[1] ?? []);
    const targetHandle = registered[ref - 1];
    if (!targetHandle) unwritten(`conditions: effect #${ref}`);
    const key = context.script.once(`effectRef:${ref}:${targetHandle}`, () => {
      const k = context.script.count("s[k]");
      context.script.setup.push(`if not s[${k}] then s[${k}]={} end`, `s[${k}][c]=${targetHandle}`);
      return k;
    }) as number;
    return `s[${key}][${context.e ?? "e"}:GetOwner()]`;
  }
  if (ref === "THIS") return context.e ?? "e";
  if (ref === "CHAIN_LINK") return context.re ?? unwritten("conditions: CHAIN_LINK effect where re is not given");
  if ("memory" in ref && "effect" in ref.memory && ref.memory.slot === "OBJECT") {
    return `${effectRefExpr(ref.memory.effect, context)}:GetLabelObject()`;
  }
  return unwritten(`conditions: effect ref ${JSON.stringify(ref)}`);
}

/** Checks `stillOnChain` for a card, previous/current chain link card, or target group. */
function stillOnChain(ref: CardRef, context: ConditionContext): string {
  if ("who" in ref && ref.who === "PREVIOUS_CHAIN_LINK_CARD") {
    const ev = context.ev ?? unwritten("conditions: stillOnChain on previous chain link without ev");
    return `${ev}>=2 and Duel.GetChainInfo(${ev}-1,CHAININFO_TRIGGERING_EFFECT):GetHandler():IsRelateToChain(${ev}-1)`;
  }
  if ("who" in ref && ref.who === "CHAIN_LINK_CARD") {
    const re = context.re ?? unwritten("conditions: stillOnChain on chain link without re");
    return context.ev ? `${re}:GetHandler():IsRelateToChain(${context.ev})` : `${re}:GetHandler():IsRelateToChain()`;
  }
  const expr = cardRefExpr(ref, context);
  if (isGroupRef(ref, context)) return `${expr}:FilterCount(Card.IsRelateToChain,nil)==#${expr}`;
  return `${expr}:IsRelateToChain()`;
}

/** Evaluates a Counted expression to its numeric Lua count (number of cards, free zones, distinct classes, etc.). */
export function countOfExpr(of: Counted, context: ConditionContext): string {
  if ("cards" in of) {
    if ("happened" in of.cards && context.globalCheck) {
      return context.globalCheck({ kind: "happened", happened: of.cards.happened });
    }
    if ("ref" in of.cards && !of.cards.plus?.length && !of.cards.minus?.length) {
      const b = context.bindings?.get(of.cards.ref);
      if (b?.kind === "number") return b.expr;
    }
    const expr = cardRefExpr(of.cards, context);
    return isGroupRef(of.cards, context) ? `#${expr}` : `(${expr} and 1 or 0)`;
  }
  if ("matching" in of) {
    const { group, exclude, args, tp } = matching(of.matching, context);
    return `Duel.GetMatchingGroupCount(${group.filter},${tp},${group.own},${group.opponent},${exclude}${args.length ? `,${args.join(",")}` : ""})`;
  }
  if ("among" in of) {
    const grp = cardRefExpr(of.among.cards, context, true);
    const { notSelf, cleaned } = splitNotSelf(of.among.card);
    const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "cfilter");
    const exc = notSelf ? `${context.e ?? "e"}:GetHandler()` : "nil";
    const f = fn === "nil" ? "aux.TRUE" : fn;
    return `${grp}:FilterCount(${f},${exc}${args.length ? `,${args.join(",")}` : ""})`;
  }
  if ("different" in of) {
    const prop = PROPERTY_GETTERS[of.different.by];
    if (!prop) unwritten(`conditions: different by ${of.different.by}`);
    const grp = cardRefExpr(of.different.cards, context, true);
    return `${grp}:GetClassCount(Card.${prop.method})`;
  }
  if ("cardTypes" in of) {
    if ("happened" in of.cardTypes.cards && context.globalCheck) {
      if (!of.cardTypes.among.length) return "0";
      const bitmask = context.globalCheck({
        kind: "happened",
        happened: of.cardTypes.cards.happened,
        countMode: "CARD_TYPES",
      });
      return of.cardTypes.among
        .map((t) => `(bit.band(${bitmask},${constant("TYPE_", t)})~=0 and 1 or 0)`)
        .join("+");
    }
    const grp = cardRefExpr(of.cardTypes.cards, context, true);
    if (!of.cardTypes.among.length) return "0";
    return of.cardTypes.among
      .map((t) => `(${grp}:IsExists(Card.IsType,1,nil,${constant("TYPE_", t)}) and 1 or 0)`)
      .join("+");
  }
  if ("freeZones" in of) {
    return freeZonesExpr(of.freeZones, of.forExtraDeck, context.tp);
  }
  if ("moved" in of) {
    return context.bindings?.getMoved(of.moved)?.countExpr ?? unwritten(`conditions: moved count for ${of.moved}`);
  }
  if ("result" in of) {
    return context.bindings?.getMoved(of.result)?.countExpr ?? unwritten(`conditions: result of ${of.result}`);
  }
  return unwritten(`conditions: countOf ${Object.keys(of)[0]}`);
}

function freeZonesExpr(places: { own?: string[]; opponent?: string[] }, forExtraDeck: boolean, tp: string): string {
  const parts: string[] = [];
  for (const [sidePlaces, p] of [
    [places.own ?? [], tp],
    [places.opponent ?? [], `1-${tp}`],
  ] as const) {
    for (const loc of sidePlaces) {
      if (forExtraDeck) {
        if (loc !== "MZONE") unwritten(`conditions: freeZones forExtraDeck in ${loc}`);
        parts.push(`Duel.GetLocationCountFromEx(${p},${tp},nil,TYPE_PENDULUM)`);
      } else if (loc === "MZONE" || loc === "SZONE") {
        parts.push(`Duel.GetLocationCount(${p},${constant("LOCATION_", loc)})`);
      } else if (loc === "PZONE") {
        parts.push(`((Duel.CheckLocation(${p},LOCATION_PZONE,0) and 1 or 0)+(Duel.CheckLocation(${p},LOCATION_PZONE,1) and 1 or 0))`);
      } else {
        unwritten(`conditions: freeZones in ${loc}`);
      }
    }
  }
  if (!parts.length) return "0";
  return parts.length === 1 ? parts[0] : `(${parts.join("+")})`;
}

/** Resolves a `Value` to a Lua numeric expression. */
export function valueExpr(v: Value, context: ConditionContext): string {
  if (typeof v === "number") return String(v);
  if ("unread" in v) unwritten(`conditions: unread value (${v.unread})`);
  if ("declared" in v) {
    return context.bindings?.get(declaredRef(v.declared))?.expr ?? unwritten(`conditions: the declared ${v.declared} where the effect that declared it isn't resolving`);
  }
  if ("number" in v) {
    const method = NUMBER_GETTERS[v.number];
    const cardMethod =
      method ??
      (v.number === "LEVEL"
        ? "GetLevel"
        : v.number === "RANK"
          ? "GetRank"
          : v.number === "LINK"
            ? "GetLink"
            : v.number === "ATTACK"
              ? "GetAttack"
              : v.number === "DEFENSE"
                ? "GetDefense"
                : v.number === "PREVIOUS_MATERIALS"
                  ? "GetPreviousOverlayCountOnField"
                  : undefined);
    if (!cardMethod) unwritten(`conditions: card number ${v.number}`);
    if (
      "who" in v.of &&
      v.of.who === "EQUIPPED_BY_THIS" &&
      (v.number === "ATTACK" || v.number === "DEFENSE" || v.number === "BASE_ATTACK" || v.number === "BASE_DEFENSE")
    ) {
      const grp = cardRefExpr(v.of, context, true);
      const textMethod = v.number === "ATTACK" || v.number === "BASE_ATTACK" ? "GetTextAttack" : "GetTextDefense";
      const fn = context.script.fn(`eq${textMethod.slice(7).toLowerCase()}`, "g", [
        "local tc=g:GetFirst()",
        "if not tc or tc:GetOriginalType()&TYPE_MONSTER==0 then return 0 end",
        `return math.max(tc:${textMethod}(),0)`,
      ]);
      return `${fn}(${grp})`;
    }
    return `${card(v.of, context)}:${cardMethod}()`;
  }
  if ("counters" in v) {
    if (isGroupRef(v.on, context)) {
      return `${cardRefExpr(v.on, context, true)}:GetSum(Card.GetCounter,${hex(v.counters)})`;
    }
    return `${card(v.on, context)}:GetCounter(${hex(v.counters)})`;
  }
  if ("countOf" in v) return countOfExpr(v.countOf, context);
  if ("code" in v) return `${card(v.code, context)}:${v.original ? "GetOriginalCodeRule" : "GetCode"}()`;
  if ("race" in v || "attribute" in v) {
    const [ref, property] = "race" in v ? [v.race, "Race"] : [v.attribute, "Attribute"];
    // Of a group, the Types or Attributes any of its cards has (Number 76: Harmonizer Gradielle's Xyz Materials)
    if (isGroupRef(ref, context)) {
      const together = context.script.fn(`${property.toLowerCase()}s`, "g", [
        "local v=0",
        `for tc in aux.Next(g) do v=v|tc:Get${property}() end`,
        "return v",
      ]);
      return `${together}(${cardRefExpr(ref, context, true)})`;
    }
    return `${card(ref, context)}:Get${property}()`;
  }
  if ("fieldId" in v) return `${card(v.fieldId, context)}:GetFieldID()`;
  if ("turn" in v) return "Duel.GetTurnCount()";
  if ("chainLinks" in v) return "Duel.GetCurrentChain()";
  if ("lifePoints" in v) return `Duel.GetLP(${player(v.lifePoints, context.tp)})`;
  if ("holds" in v) return `(${atomic(conditions(v.holds, context))} and 1 or 0)`;
  if ("add" in v) return `(${valueExpr(v.add[0], context)}+${valueExpr(v.add[1], context)})`;
  if ("subtract" in v) return `(${valueExpr(v.subtract[0], context)}-${valueExpr(v.subtract[1], context)})`;
  if ("multiply" in v) return `(${valueExpr(v.multiply[0], context)}*${valueExpr(v.multiply[1], context)})`;
  if ("divide" in v) {
    const fn = v.round === "UP" ? "math.ceil" : "math.floor";
    return `${fn}(${valueExpr(v.divide[0], context)}/${valueExpr(v.divide[1], context)})`;
  }
  if ("smallest" in v) return `math.min(${v.smallest.map((x) => valueExpr(x, context)).join(",")})`;
  if ("largest" in v) return `math.max(${v.largest.map((x) => valueExpr(x, context)).join(",")})`;
  if ("when" in v) {
    return `(${atomic(conditions(v.when, context))} and ${valueExpr(v.then, context)} or ${valueExpr(v.otherwise, context)})`;
  }
  if ("sum" in v) {
    const getter =
      NUMBER_GETTERS[v.sum.number] ??
      (v.sum.number === "LEVEL"
        ? "GetLevel"
        : v.sum.number === "RANK"
          ? "GetRank"
          : v.sum.number === "LINK"
            ? "GetLink"
            : v.sum.number === "ATTACK"
              ? "GetAttack"
              : v.sum.number === "DEFENSE"
                ? "GetDefense"
                : v.sum.number === "PREVIOUS_MATERIALS"
                  ? "GetPreviousOverlayCountOnField"
                  : undefined);
    if (!getter) unwritten(`conditions: sum of ${v.sum.number}`);
    let grp = cardRefExpr(v.sum.cards, context, true);
    if (v.sum.card) {
      const { notSelf, cleaned } = splitNotSelf(v.sum.card);
      const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "sfilter");
      const exc = notSelf ? `${context.e ?? "e"}:GetHandler()` : "nil";
      const f = fn === "nil" ? "aux.TRUE" : fn;
      grp = `${grp}:Filter(${f},${exc}${args.length ? `,${args.join(",")}` : ""})`;
    }
    if (
      "who" in v.sum.cards &&
      v.sum.cards.who === "EQUIPPED_BY_THIS" &&
      (v.sum.number === "ATTACK" || v.sum.number === "DEFENSE" || v.sum.number === "BASE_ATTACK" || v.sum.number === "BASE_DEFENSE")
    ) {
      const textMethod = v.sum.number === "ATTACK" || v.sum.number === "BASE_ATTACK" ? "GetTextAttack" : "GetTextDefense";
      const fn = context.script.fn(`eqsum${textMethod.slice(7).toLowerCase()}`, "g", [
        "local v=0",
        "for tc in aux.Next(g) do",
        `\tif tc:IsFaceup() and tc:GetOriginalType()&TYPE_MONSTER~=0 then v=v+math.max(tc:${textMethod}(),0) end`,
        "end",
        "return v",
      ]);
      return `${fn}(${grp})`;
    }
    return `${grp}:GetSum(Card.${getter})`;
  }
  if ("memory" in v) {
    const m = v.memory;
    if ("effect" in m) {
      if (m.slot !== "NUMBER") unwritten("conditions: memory OBJECT used as number Value");
      const eff = effectRefExpr(m.effect, context);
      return m.at !== undefined ? `(select(${m.at + 1},${eff}:GetLabel()))` : `${eff}:GetLabel()`;
    }
    const code = flagCodeExpr(m.flag, context.script.dialect);
    if (!v.on && (v.player !== undefined || v.seat !== undefined)) {
      const p =
        v.player === "SUMMONING_PLAYER"
          ? (context.summonPlayer ?? unwritten("conditions: SUMMONING_PLAYER memory where none is given"))
          : v.player
            ? player(v.player, context.tp)
            : String(v.seat!);
      return v.count ? `Duel.GetFlagEffect(${p},${code})` : `Duel.GetFlagEffectLabel(${p},${code})`;
    }
    const target = v.on ? card(v.on, context) : `${context.e ?? "e"}:GetHandler()`;
    return v.count ? `${target}:GetFlagEffect(${code})` : `${target}:GetFlagEffectLabel(${code})`;
  }
  if ("chosen" in v) {
    const min = valueExpr(v.chosen.min, context);
    const max = v.chosen.max !== undefined ? valueExpr(v.chosen.max, context) : min;
    const fn = context.script.fn("choosenum", "tp,min,max", [
      "local t={}",
      "for i=min,max do t[#t+1]=i end",
      "if #t==0 then return 0 end",
      "if #t==1 then return t[1] end",
      "return Duel.AnnounceNumber(tp,table.unpack(t))",
    ]);
    return `${fn}(${context.tp},${min},${max})`;
  }
  if ("activations" in v) {
    return context.globalCheck
      ? context.globalCheck({ kind: "activations", activations: v.activations })
      : unwritten("conditions: activations Value without global check");
  }
  return unwritten(`conditions: value ${Object.keys(v)[0]}`);
}

/** Compiles a `{ value, is, to }` comparison to a Lua relational expression. */
export function compareExpr(cmp: { value: Value; is: Comparison; to: Value }, context: ConditionContext): string {
  return `${atomic(valueExpr(cmp.value, context))}${COMPARISONS[cmp.is]}${atomic(valueExpr(cmp.to, context))}`;
}

/** At least n of what is counted: cards that match in places, or cards among any group. */
function atLeast(n: number, of: Counted, context: ConditionContext): string {
  if ("cards" in of && "happened" in of.cards && context.globalCheck) {
    return context.globalCheck({ kind: "happened", happened: of.cards.happened, countThreshold: n });
  }
  if ("matching" in of) {
    if (of.matching.count !== n) unwritten(`conditions: at least ${n} of ${of.matching.count} that match`);
    const { group, exclude, args, tp } = matching(of.matching, context);
    const call = of.matching.targetable ? "IsExistingTarget" : "IsExistingMatchingCard";
    return `Duel.${call}(${group.filter},${tp},${group.own},${group.opponent},${n},${exclude}${args.length ? `,${args.join(",")}` : ""})`;
  }
  if ("among" in of) {
    const grp = cardRefExpr(of.among.cards, context, true);
    const { notSelf, cleaned } = splitNotSelf(of.among.card);
    const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "matfilter");
    const exc = notSelf ? `${context.e ?? "e"}:GetHandler()` : "nil";
    const f = fn === "nil" ? "aux.TRUE" : fn;
    return `${grp}:IsExists(${f},${n},${exc}${args.length ? `,${args.join(",")}` : ""})`;
  }
  return `${countOfExpr(of, context)}>=${n}`;
}

/**
 * Cards that match in places, as a call's filter, locations, exclude, tp, and trailing filter args:
 * NOT_SELF goes in `exclude`, and any captured scope args (such as `e`, `tp`, `tc`) follow after.
 */
export function matching(need: Need, context: ConditionContext) {
  let effectiveTp = context.tp;
  if (need.viewOf === "CHECKED_CARD") {
    const c = context.checked ?? unwritten("conditions: viewOf CHECKED_CARD where none is given");
    effectiveTp = `${c}:GetControler()`;
  } else if (need.viewOf === "AFFECTED_CARD") {
    const c = context.bindings?.get("AFFECTED_CARD")?.expr ?? context.checked ?? unwritten("conditions: viewOf AFFECTED_CARD where none is given");
    effectiveTp = `${c}:GetControler()`;
  }
  const { notSelf, cleaned } = splitNotSelf(need.card);
  const { fn, args } = filterWithArgs(context.script, cleaned, { ...toFilterCtx(context), tp: effectiveTp }, "cfilter");
  return {
    group: {
      filter: fn,
      own: locations(need.from.own),
      opponent: locations(need.from.opponent),
    },
    exclude: notSelf ? `${context.e ?? "e"}:GetHandler()` : "nil",
    args,
    tp: effectiveTp,
  };
}

/** Compiles `chainLink` checks against current (`ev`, `re`) or previous (`ev-1`) chain link. */
function chainLinkExpr(cl: Extract<Condition, { chainLink: unknown }>["chainLink"], context: ConditionContext): string {
  if (cl.link === "PREVIOUS") {
    const ev = context.ev ?? unwritten("conditions: PREVIOUS chainLink where ev is not given");
    if (cl.exists && !cl.card && !cl.types && !cl.effectTypes && !cl.activated && !cl.from && !cl.negatable && !cl.categories && !cl.declares && !cl.declaredFrom && !cl.declaredCards && !cl.flags) {
      return `${ev}>=2`;
    }
    const prevContext: ConditionContext = {
      ...context,
      re: "te",
      ev: `${ev}-1`,
    };
    const inner = chainLinkInnerChecks(cl, prevContext, "te", `${ev}-1`);
    const fn = context.script.fn("prevcon", "e,tp,ev", [
      "if ev<2 then return false end",
      ...(inner.usesTe ? ["local te=Duel.GetChainInfo(ev-1,CHAININFO_TRIGGERING_EFFECT)"] : []),
      `return ${and(inner.checks)}`,
    ]);
    return `${fn}(${context.e ?? "e"},${context.tp},${ev})`;
  }
  const re = context.re ?? unwritten("conditions: chainLink where re is not given");
  const inner = chainLinkInnerChecks(cl, context, re, context.ev);
  return and(inner.checks);
}

function chainLinkInnerChecks(
  cl: Extract<Condition, { chainLink: unknown }>["chainLink"],
  context: ConditionContext,
  te: string,
  evExpr: string | undefined,
): { checks: string[]; usesTe: boolean } {
  const checks: string[] = [];
  let usesTe = false;
  if (cl.exists) {
    checks.push(`${te}~=nil`);
    usesTe = true;
  }
  if (cl.activated !== undefined) {
    checks.push(`${te}:IsActivated()`);
    usesTe = true;
  }
  if (cl.types?.length) {
    checks.push(`${te}:IsActiveType(${mask(cl.types.map((t) => constant("TYPE_", t)))})`);
    usesTe = true;
  }
  if (cl.effectTypes?.length) {
    checks.push(`${te}:IsHasType(${mask(cl.effectTypes.map((t) => constant("EFFECT_TYPE_", t)))})`);
    usesTe = true;
  }
  if (cl.flags?.length) {
    checks.push(`${te}:IsHasProperty(${mask(cl.flags.map((f) => constant("EFFECT_FLAG_", f)))})`);
    usesTe = true;
  }
  const cats = [...(cl.declares ?? []), ...(cl.categories ?? [])];
  if (cats.length) {
    checks.push(`${te}:IsHasCategory(${mask(cats.map((cat) => constant("CATEGORY_", cat)))})`);
    usesTe = true;
  }
  if (cl.declaredFrom) {
    const ev = evExpr ?? unwritten("conditions: declaredFrom where ev is not given");
    const chkFn = context.script.fn("chkinfo", "ev,cat,loc", [
      "local ex,g,gc,dp,dv=Duel.GetOperationInfo(ev,cat)",
      "return ex and dv and (dv&loc)~=0",
    ]);
    const locMask = locations(cl.declaredFrom.places);
    checks.push(or(cl.declaredFrom.category.map((cat) => `${chkFn}(${ev},${constant("CATEGORY_", cat)},${locMask})`)));
  }
  if (cl.declaredCards) {
    const ev = evExpr ?? unwritten("conditions: declaredCards where ev is not given");
    const { notSelf, cleaned } = splitNotSelf(cl.declaredCards.card);
    const { fn, args } = filterWithArgs(context.script, cleaned, toFilterCtx(context), "infofilter");
    const exc = notSelf ? `${context.e ?? "e"}:GetHandler()` : "nil";
    const f = fn === "nil" ? "aux.TRUE" : fn;
    const fCall = fn === "nil" ? `#g>=${cl.declaredCards.count}` : `g:IsExists(${f},${cl.declaredCards.count},${exc}${args.length ? `,${args.join(",")}` : ""})`;
    const extra = args.filter((a) => a !== "e" && a !== "ev" && a !== "cat");
    const extraParams = extra.length ? `,${extra.join(",")}` : "";
    const chkCardsFn = context.script.fn("chkinfocards", `e,ev,cat${extraParams}`, [
      "local ex,g=Duel.GetOperationInfo(ev,cat)",
      `return ex and g and ${fCall}`,
    ]);
    checks.push(
      or(
        cl.declaredCards.category.map(
          (cat) => `${chkCardsFn}(${context.e ?? "e"},${ev},${constant("CATEGORY_", cat)}${extraParams})`,
        ),
      ),
    );
  }
  if (cl.from?.length) {
    const ev = evExpr ?? unwritten("conditions: chainLink.from where ev is not given");
    checks.push(`(Duel.GetChainInfo(${ev},CHAININFO_TRIGGERING_LOCATION)&(${locations(cl.from)}))~=0`);
  }
  if (cl.negatable) {
    const ev = evExpr ?? unwritten("conditions: chainLink.negatable where ev is not given");
    checks.push(cl.negatable === "ACTIVATION" ? `Duel.IsChainNegatable(${ev})` : `Duel.IsChainDisablable(${ev})`);
  }
  if (cl.card) {
    usesTe = true;
    checks.push(
      expression(cl.card, {
        ...toFilterCtx(context),
        card: `${te}:GetHandler()`,
      }),
    );
  }
  if (cl.activatedWhileOnField) {
    checks.push(`${context.e ?? "e"}:GetHandler():GetFlagEffect(FLAG_ID_CHAINING)>0`);
  }
  return { checks, usesTe };
}

/** Checks whether a player can perform a hypothetical Move (`Duel.IsPlayerCan*`). */
function playerCanExpr(pc: Extract<Condition, { playerCan: unknown }>["playerCan"], context: ConditionContext): string {
  const p = sidePlayer(pc.player, context.tp);
  const mv: Move = pc.move;
  if (pc.monster) {
    const m = pc.monster;
    if (m.archetypes && m.archetypes.length > 1) unwritten("conditions: playerCan monster with multiple archetypes");
    const atk = valueExpr(m.attack, context);
    const def = valueExpr(m.defense, context);
    const lv = valueExpr(m.level, context);
    const race = mask(m.races.map((r) => constant("RACE_", r)));
    const attr = mask(m.attributes.map((a) => constant("ATTRIBUTE_", a)));
    const types = mask(m.types.map((t) => constant("TYPE_", t)));
    const arch = m.archetypes?.length ? hex(m.archetypes[0]) : "0";
    return `Duel.IsPlayerCanSpecialSummonMonster(${p},${m.name},${arch},${types},${atk},${def},${lv},${race},${attr})`;
  }
  if (pc.additional) return `Duel.IsPlayerCanAdditionalSummon(${p})`;
  switch (mv.move) {
    case "BANISH":
      return `Duel.IsPlayerCanRemove(${p})`;
    case "TO_GRAVE": {
      if (mv.cards && "deckTop" in mv.cards) {
        const amt = mv.cards.deckTop.count !== undefined ? valueExpr(mv.cards.deckTop.count, context) : "1";
        return `Duel.IsPlayerCanDiscardDeck(${p},${amt})`;
      }
      return `Duel.IsPlayerCanSendtoGrave(${p})`;
    }
    case "TO_HAND":
      return `Duel.IsPlayerCanSendtoHand(${p})`;
    case "TO_DECK":
      return `Duel.IsPlayerCanSendtoDeck(${p})`;
    case "DRAW": {
      const amt = mv.amount !== undefined ? valueExpr(mv.amount, context) : "1";
      return `Duel.IsPlayerCanDraw(${p},${amt})`;
    }
    case "NORMAL_SUMMON":
      return `Duel.IsPlayerCanSummon(${p})`;
    case "SPECIAL_SUMMON":
      return `Duel.IsPlayerCanSpecialSummon(${p})`;
    case "SET":
      return `Duel.IsPlayerCanSSet(${p})`;
    case "TRIBUTE":
      return `Duel.IsPlayerCanRelease(${p})`;
    default:
      return unwritten(`conditions: playerCan ${mv.move}`);
  }
}

/** What a value function checks of the effect it is given. */
function checkedEffect(checks: Extract<Condition, { effect: unknown }>["effect"], context: ConditionContext): string {
  const effect = context.effect ?? unwritten("conditions: the effect checked, where no effect is given");
  const te = effect.name;
  const out: string[] = [];
  if (checks.otherCards) out.push(`${te}:GetOwner()~=${context.e ?? "e"}:GetOwner()`);
  if (checks.player && checks.player !== "BOTH") {
    if (!effect.player) unwritten("conditions: whose the effect checked is, where that isn't given");
    out.push(`${effect.player}==${player(checks.player, context.tp)}`);
  }
  if (checks.types?.length) out.push(`${te}:IsActiveType(${mask(checks.types.map((t) => constant("TYPE_", t)))})`);
  if (checks.activated !== undefined) out.push(`${checks.activated ? "" : "not "}${te}:IsActivated()`);
  if (checks.effectTypes?.length) out.push(`${te}:IsHasType(${mask(checks.effectTypes.map((t) => constant("EFFECT_TYPE_", t)))})`);
  if (checks.card) {
    // "monsters Special Summoned from X" in an effect check (e.g. CANNOT_ACTIVATE) refers to monsters currently on the
    // field that were Special Summoned from X (not Normal Summoned from hand, nor activating in the GY after leaving).
    const cardFilter =
      checks.types?.includes("MONSTER") && checks.card.summonedFrom?.length
        ? {
            ...checks.card,
            ...(checks.card.summonedBy?.length ? {} : { summonedBy: ["SPECIAL"] }),
            ...(checks.card.places?.length ? {} : { places: ["MZONE" as const] }),
          }
        : checks.card;
    out.push(
      expression(cardFilter, {
        ...toFilterCtx(context),
        card: `${te}:GetHandler()`,
      }),
    );
  }
  return and(out);
}
