import type {
  CardFilter,
  CardNumber,
  CardRef,
  Comparison,
  Need,
  Property,
  Range,
  Value,
} from "../../../lib/cardSchema.js";
import type { Check, ScriptDialect, Term } from "./dialect.js";
import { and, atomic, hex, mask, or, Script, unwritten } from "./emit.js";
import {
  cardRefExpr,
  compareExpr,
  type ConditionContext,
  flagCodeExpr,
  isGroupRef,
  matching,
  player,
  PROPERTY_GETTERS,
  valueExpr,
} from "./conditions.js";
import { constant, locations, type MaterialSummon } from "./tables.js";

export type { Check, Term };

/**
 * How a filter is checked: of which card (its Lua name), as which Summon's material, if one's, what else is known
 * where it is checked (this card `self` for NOT_SELF/LINKED_TO_THIS, the effect's player `tp` for controller,
 * active `script` / `effect` / scope refs for complex filters), and optional dialect for engine-specific checks.
 */
export interface FilterContext {
  card: string;
  material?: MaterialSummon;
  self?: string;
  tp?: string;
  dialect?: ScriptDialect;
  /** Active Script when filters emit helpers (`needs`, `equipped`, `relations`, dynamic `Value`). */
  script?: Script;
  /** Current Lua effect expression (`e`) for `TARGET`/`NEGATE`/`SPECIAL_SUMMON`/`IMMUNE_TO_THIS`. */
  effect?: string;
  /** Enclosing checked card (`CHECKED_CARD`), e.g. `"tc"` or `"ec"`. */
  checked?: string;
  /** Formal-parameter renames for nested filter callbacks: `{ formalParam: callSiteArgExpr }`. */
  argBindings?: Record<string, string>;
  /** Named CardRef bindings in scope (`TARGET`, `CHOSEN1`, `ALL1`, `AFFECTED_CARD`, etc.). */
  refs?: Record<string, string>;
  /** Keys in `refs` that hold a single `Card` rather than a `Group`. */
  singleRefs?: Set<string>;
  /** Ordered `{ atLeast, of: { matching } }` Needs from `requires` for lazy `COUNTED1..N` references. */
  counted?: Need[];
  /** Event/chain callback variables in scope. */
  eg?: string;
  ep?: string;
  ev?: string;
  re?: string;
  r?: string;
  rp?: string;
  /** Summoning player expression when relevant. */
  summonPlayer?: string;
}

/** Subgroup constraints compiled for `Group:CheckSubGroup` / `Group:SelectSubGroup`. */
export interface SubgroupContext {
  distinctBy?: Property;
  sameBy?: Property;
  freeMzone?: boolean;
  freeMzoneReason?: "COST" | "EFFECT" | "RELEASE";
  /** Minimum count of members matching this sub-filter (`filterMin`, default `1`). */
  filter?: CardFilter;
  filterMin?: number;
  filterContext?: Omit<FilterContext, "card">;
  /** Two-card distinct filter pair (`aux.gfcheck` / `aux.gffcheck`). */
  pair?: [CardFilter, CardFilter];
  /** Sum constraint over a `CardNumber` across all cards in `sg`. */
  sum?: { number: CardNumber; value: Value; cmp?: "EQUAL" | "AT_LEAST" | "AT_MOST" };
  /** Extra boolean Lua expression referencing `sg` (and optionally `e`, `tp`, etc.). */
  extraCheck?: string;
  tp?: string;
  conditionContext?: ConditionContext;
}

/** Card methods that check a number directly: is, at least, at most. */
const NUMBER_METHODS: Partial<Record<CardNumber, [string, string, string]>> = {
  LEVEL: ["IsLevel", "IsLevelAbove", "IsLevelBelow"],
  RANK: ["IsRank", "IsRankAbove", "IsRankBelow"],
  LINK: ["IsLink", "IsLinkAbove", "IsLinkBelow"],
  ATTACK: ["IsAttack", "IsAttackAbove", "IsAttackBelow"],
  DEFENSE: ["IsDefense", "IsDefenseAbove", "IsDefenseBelow"],
};

/** Card getter methods for numbers without direct predicate methods. */
export const NUMBER_GETTERS: Partial<Record<CardNumber, string>> = {
  ORIGINAL_LEVEL: "GetOriginalLevel",
  BASE_ATTACK: "GetBaseAttack",
  BASE_DEFENSE: "GetBaseDefense",
  PRINTED_ATTACK: "GetTextAttack",
  PRINTED_DEFENSE: "GetTextDefense",
  MATERIALS: "GetOverlayCount",
  SEQUENCE: "GetSequence",
  BATTLED: "GetBattledGroupCount",
  ATTACKS_DECLARED: "GetAttackAnnouncedCount",
  ATTACKS: "GetAttackedCount",
};

/** Builds a ConditionContext when a filter construct needs script/condition resolution. */
function requireCondCtx(context: FilterContext, what: string): ConditionContext {
  const script = context.script ?? unwritten(`filter: ${what} where no Script is given`);
  return {
    script,
    tp: context.tp ?? "tp",
    e: context.effect,
    checked: context.checked,
    argBindings: context.argBindings,
    refs: context.refs,
    singleRefs: context.singleRefs,
    counted: context.counted,
    eg: context.eg,
    ep: context.ep,
    ev: context.ev,
    re: context.re,
    r: context.r,
    rp: context.rp,
    summonPlayer: context.summonPlayer,
  };
}

function numberValue(value: Value, context: FilterContext, what: string): string {
  if (typeof value === "number") return String(value);
  return valueExpr(value, requireCondCtx(context, what));
}

function rangeTerms(which: CardNumber, range: Range, context: FilterContext): Term[] {
  const methods = NUMBER_METHODS[which];
  if (!methods) return gotRangeTerms(which, range, context);
  const [is, above, below] = methods;
  const terms: Term[] = [];
  if (range.is?.length) terms.push({ method: is, args: range.is.map((v) => numberValue(v, context, which)) });
  if (range.min !== undefined) terms.push({ method: above, args: [numberValue(range.min, context, which)] });
  if (range.max !== undefined) terms.push({ method: below, args: [numberValue(range.max, context, which)] });
  for (const v of range.not ?? []) terms.push({ expression: `not c:${is}(${numberValue(v, context, which)})` });
  return terms;
}

/** A number with no Card comparison method, compared via its getter (`c:GetSequence()<=4`). */
function gotRangeTerms(which: CardNumber, range: Range, context: FilterContext): Term[] {
  const getter = NUMBER_GETTERS[which];
  if (!getter) unwritten(`filter: its ${which} checked`);
  const got = `c:${getter}()`;
  const terms: Term[] = [];
  if (range.is?.length) terms.push({ expression: or(range.is.map((v) => `${got}==${numberValue(v, context, which)}`)) });
  if (range.min !== undefined) terms.push({ expression: `${got}>=${numberValue(range.min, context, which)}` });
  if (range.max !== undefined) terms.push({ expression: `${got}<=${numberValue(range.max, context, which)}` });
  for (const v of range.not ?? []) terms.push({ expression: `${got}~=${numberValue(v, context, which)}` });
  return terms;
}

/** Direct card state checks (NOT_SELF, LINKED_TO_THIS, IMMUNE_TO_THIS, LEAVES_FREE_MZONE need context). */
const STATES: Record<string, Term> = {
  FACEUP: { method: "IsFaceup", args: [] },
  FACEDOWN: { method: "IsFacedown", args: [] },
  NEGATED: { method: "IsDisabled", args: [] },
  REVEALED: { method: "IsPublic", args: [] },
  FORBIDDEN: { method: "IsForbidden", args: [] },
  IN_BATTLE: { method: "IsRelateToBattle", args: [] },
  LINKED: { method: "IsLinkState", args: [] },
  GEMINI_STATUS: { method: "IsDualState", args: [] },
  STILL_ON_CHAIN: { method: "IsRelateToChain", args: [] },
  HAS_FUSION_MATERIALS: { expression: "c:CheckFusionMaterial()" },
  // It came to where it is this turn
  ARRIVED_THIS_TURN: { expression: "c:GetTurnID()==Duel.GetTurnCount()" },
};

/** Simple zero- or fixed-arg `CardFilter.able` checks. */
const SIMPLE_ABLE: Record<string, Check> = {
  HAND: { method: "IsAbleToHand", args: [] },
  HAND_AS_COST: { method: "IsAbleToHandAsCost", args: [] },
  GRAVE: { method: "IsAbleToGrave", args: [] },
  GRAVE_AS_COST: { method: "IsAbleToGraveAsCost", args: [] },
  REMOVE: { method: "IsAbleToRemove", args: [] },
  REMOVE_AS_COST: { method: "IsAbleToRemoveAsCost", args: [] },
  DECK: { method: "IsAbleToDeck", args: [] },
  DECK_AS_COST: { method: "IsAbleToDeckAsCost", args: [] },
  EXTRA: { method: "IsAbleToExtra", args: [] },
  EXTRA_AS_COST: { method: "IsAbleToExtraAsCost", args: [] },
  DECK_OR_EXTRA: { method: "IsAbleToDeck", args: [] },
  DECK_OR_EXTRA_AS_COST: { method: "IsAbleToDeckOrExtraAsCost", args: [] },
  DISCARD: { method: "IsDiscardable", args: [] },
  DISCARD_AS_EFFECT: { method: "IsDiscardable", args: ["REASON_EFFECT"] },
  TRIBUTE: { method: "IsReleasable", args: [] },
  TRIBUTE_BY_EFFECT: { method: "IsReleasableByEffect", args: [] },
  SET: { method: "IsSSetable", args: [] },
  MSET: { method: "IsMSetable", args: ["true", "nil"] },
  NORMAL_SUMMON: { method: "IsSummonable", args: ["true", "nil"] },
  CHANGE_POSITION: { method: "IsCanChangePosition", args: [] },
  FUSION_MATERIAL: { method: "IsCanBeFusionMaterial", args: [] },
  SYNCHRO_MATERIAL: { method: "IsCanBeSynchroMaterial", args: [] },
  XYZ_MATERIAL: { method: "IsCanBeXyzMaterial", args: ["nil"] },
  LINK_MATERIAL: { method: "IsCanBeLinkMaterial", args: ["nil"] },
  XYZ_SUMMON_NOW: { method: "IsXyzSummonable", args: ["nil"] },
};

const SUMMON_MODIFIERS: [string, string][] = [
  ["_AS_FUSION", "SUMMON_TYPE_FUSION"],
  ["_AS_RITUAL", "SUMMON_TYPE_RITUAL"],
  ["_AS_SYNCHRO", "SUMMON_TYPE_SYNCHRO"],
  ["_AS_XYZ", "SUMMON_TYPE_XYZ"],
  ["_AS_LINK", "SUMMON_TYPE_LINK"],
];

const POS_MODIFIERS: [string, string][] = [
  ["_IN_FACEUP_DEFENSE", "POS_FACEUP_DEFENSE"],
  ["_IN_FACEDOWN_DEFENSE", "POS_FACEDOWN_DEFENSE"],
  ["_IN_FACEUP_ATTACK", "POS_FACEUP_ATTACK"],
  ["_IN_FACEDOWN_ATTACK", "POS_FACEDOWN_ATTACK"],
  ["_IN_FACEUP", "POS_FACEUP"],
  ["_IN_DEFENSE", "POS_DEFENSE"],
  ["_IN_ATTACK", "POS_ATTACK"],
];

function specialSummonCheck(spec: string, context: FilterContext): Check {
  const eff = context.effect ?? unwritten(`filter: able ${spec} without effect in scope`);
  const tp = context.tp ?? unwritten(`filter: able ${spec} without player in scope`);
  let rest = spec.slice("SPECIAL_SUMMON".length);
  let sumtype = "0";
  for (const [tok, val] of SUMMON_MODIFIERS) {
    if (rest.includes(tok)) {
      sumtype = val;
      rest = rest.replace(tok, "");
      break;
    }
  }
  let ignoreCond = "false";
  if (rest.includes("_IGNORING_CONDITIONS")) {
    ignoreCond = "true";
    rest = rest.replace("_IGNORING_CONDITIONS", "");
  }
  let ignoreLimit = "false";
  if (rest.includes("_IGNORING_REVIVE_LIMIT")) {
    ignoreLimit = "true";
    rest = rest.replace("_IGNORING_REVIVE_LIMIT", "");
  }
  let pos: string | undefined;
  for (const [tok, val] of POS_MODIFIERS) {
    if (rest.includes(tok)) {
      pos = val;
      rest = rest.replace(tok, "");
      break;
    }
  }
  let toOppo = false;
  if (rest.includes("_TO_OPPONENT")) {
    toOppo = true;
    rest = rest.replace("_TO_OPPONENT", "");
  }
  if (rest.length) unwritten(`filter: unknown SPECIAL_SUMMON modifier in ${spec}`);
  const args = [eff, sumtype, tp, ignoreCond, ignoreLimit];
  if (toOppo) args.push(pos ?? "POS_FACEUP", `1-${tp}`);
  else if (pos) args.push(pos);
  return { method: "IsCanBeSpecialSummoned", args };
}

function ableTerm(item: string, context: FilterContext): Term {
  if (SIMPLE_ABLE[item]) return SIMPLE_ABLE[item];
  if (item === "TARGET") {
    const eff = context.effect ?? unwritten("filter: able TARGET without effect in scope");
    return { method: "IsCanBeEffectTarget", args: [eff] };
  }
  if (item === "NEGATE") {
    const eff = context.effect ?? unwritten("filter: able NEGATE without effect in scope");
    return { method: "IsCanBeDisabledByEffect", args: [eff] };
  }
  if (item === "SPECIAL_SUMMON" || item.startsWith("SPECIAL_SUMMON_")) {
    return specialSummonCheck(item, context);
  }
  return unwritten(`filter: able ${item}`);
}

/** Allocates a fresh local formal alias (e.g. `ec`, `ec2`) that won't shadow active scope variables or bindings. */
function freshAlias(context: FilterContext, base = "ec"): string {
  const used = new Set<string>([
    "c",
    "e",
    "tp",
    "eg",
    "ep",
    "ev",
    "re",
    "r",
    "rp",
    ...Object.keys(context.argBindings ?? {}),
    ...Object.values(context.refs ?? {}),
  ]);
  if (context.checked) used.add(context.checked);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

function relationTerm(rel: { property: string; differsFrom: CardRef }, context: FilterContext): Term {
  const condCtx = requireCondCtx(context, `relation ${rel.property}`);
  const other = cardRefExpr(rel.differsFrom, condCtx, false);
  switch (rel.property) {
    case "NAME":
      return { expression: `not c:IsCode(${other}:GetCode())` };
    case "ORIGINAL_NAME":
      return { expression: `not c:IsOriginalCodeRule(${other}:GetOriginalCodeRule())` };
    case "ATTRIBUTE":
      return { expression: `c:GetAttribute()&${other}:GetAttribute()==0` };
    case "ORIGINAL_ATTRIBUTE":
      return { expression: `c:GetOriginalAttribute()&${other}:GetOriginalAttribute()==0` };
    case "RACE":
      return { expression: `c:GetRace()&${other}:GetRace()==0` };
    case "ORIGINAL_RACE":
      return { expression: `c:GetOriginalRace()&${other}:GetOriginalRace()==0` };
    case "LEVEL":
      return { expression: `not c:IsLevel(${other}:GetLevel())` };
    case "ORIGINAL_LEVEL":
      return { expression: `c:GetOriginalLevel()~=${other}:GetOriginalLevel()` };
    case "RANK":
      return { expression: `not c:IsRank(${other}:GetRank())` };
    case "LINK":
      return { expression: `not c:IsLink(${other}:GetLink())` };
    case "ORIGINAL_LEVEL_RANK_LINK": {
      const fn = condCtx.script.fn("lvrklk", "c", [
        "if c:GetOriginalLevel()>0 then return c:GetOriginalLevel()",
        "elseif c:GetOriginalRank()>0 then return c:GetOriginalRank()",
        "elseif c:GetLink()>0 then return c:GetLink()",
        "else return 0 end",
      ]);
      return { expression: `${fn}(c)>0 and ${fn}(c)~=${fn}(${other})` };
    }
    default:
      return unwritten(`filter: relation property ${rel.property}`);
  }
}

/** The checks a filter makes, in the order card scripts usually make them; anything it can't check yet stops the card. */
export function filterTerms(filter: CardFilter, context: FilterContext): Term[] {
  const out: Term[] = [];
  const masked = (prefix: string, names: string[]) => mask(names.map((name) => constant(prefix, name)));
  const dialect = context.dialect ?? context.script?.dialect;

  for (const [key, value] of Object.entries(filter) as [keyof CardFilter, unknown][]) {
    if (value === undefined) continue;
    switch (key) {
      case "states":
        for (const state of filter.states!) {
          if (state === "NOT_SELF") {
            if (!context.self) unwritten("filter: not this card, where this card isn't known");
            out.push({ expression: `c~=${context.self}` });
          } else if (state === "LINKED_TO_THIS") {
            if (!context.self) unwritten("filter: linked to this card, where this card isn't known");
            out.push({ expression: `${context.self}:GetLinkedGroup():IsContains(c)` });
          } else if (state === "IMMUNE_TO_THIS") {
            if (!context.effect) unwritten("filter: immune to this effect, where no effect is given");
            out.push({ method: "IsImmuneToEffect", args: [context.effect] });
          } else if (state === "LEAVES_FREE_MZONE") {
            if (!context.tp) unwritten("filter: leaves free MZone, where player isn't known");
            out.push({ expression: `Duel.GetMZoneCount(${context.tp},c)>0` });
          } else if (STATES[state]) {
            out.push(STATES[state]);
          } else {
            unwritten(`filter: the state ${state}`);
          }
        }
        break;
      case "places":
        out.push({ method: "IsLocation", args: [locations(filter.places)] });
        break;
      case "wasIn":
        out.push({ method: "IsPreviousLocation", args: [locations(filter.wasIn)] });
        break;
      case "positions":
        out.push({ method: "IsPosition", args: [masked("POS_", filter.positions!)] });
        break;
      case "wasPositions":
        out.push({ method: "IsPreviousPosition", args: [masked("POS_", filter.wasPositions!)] });
        break;
      case "summonedBy": {
        const types = filter.summonedBy!.map((name) => `c:IsSummonType(${constant("SUMMON_TYPE_", name)})`);
        out.push(types.length === 1 ? { method: "IsSummonType", args: [constant("SUMMON_TYPE_", filter.summonedBy![0])] } : { expression: or(types) });
        break;
      }
      case "summonedFrom":
        out.push({ method: "IsSummonLocation", args: [locations(filter.summonedFrom)] });
        break;
      case "summonedByPlayer":
        if (!context.tp) unwritten("filter: who summoned a card, where the effect's player isn't known");
        if (filter.summonedByPlayer !== "BOTH") {
          out.push({ method: "IsSummonPlayer", args: [player(filter.summonedByPlayer!, context.tp)] });
        }
        break;
      case "controller":
        if (!context.tp) unwritten("filter: whose a card is, where the effect's player isn't known");
        if (filter.controller !== "BOTH") {
          out.push({ method: "IsControler", args: [player(filter.controller!, context.tp)] });
        }
        break;
      case "wasController":
        if (!context.tp) unwritten("filter: whose a card was, where the effect's player isn't known");
        if (filter.wasController !== "BOTH") {
          out.push({ method: "IsPreviousControler", args: [player(filter.wasController!, context.tp)] });
        }
        break;
      case "reasons":
        out.push({ method: "IsReason", args: [masked("REASON_", filter.reasons!)] });
        break;
      case "reasonPlayer":
        if (!context.tp) unwritten("filter: whose effect moved a card, where player isn't known");
        if (filter.reasonPlayer !== "BOTH") {
          out.push({ expression: `c:GetReasonPlayer()==${player(filter.reasonPlayer!, context.tp)}` });
        }
        break;
      case "statuses":
        out.push({ method: "IsStatus", args: [masked("STATUS_", filter.statuses!)] });
        break;
      case "hasEffects":
        out.push({
          expression: or(
            filter.hasEffects!.map((eff) => `c:IsHasEffect(${/^\d+$/.test(eff) ? eff : constant("EFFECT_", eff)})`),
          ),
        });
        break;
      case "flags": {
        if (!dialect) unwritten("filter: flags without active dialect");
        for (const f of filter.flags!) {
          const code = flagCodeExpr(f.flag, dialect);
          out.push({ expression: `c:GetFlagEffect(${code})${f.set ? ">0" : "==0"}` });
        }
        break;
      }
      case "counters":
        out.push({
          expression: or(
            filter.counters!.map((ctr) => `c:GetCounter(${/^(0x|\d+)/i.test(ctr) ? ctr : constant("COUNTER_", ctr)})>0`),
          ),
        });
        break;
      case "detachable":
        if (!context.tp) unwritten("filter: detachable without player in scope");
        out.push({
          method: "CheckRemoveOverlayCard",
          args: [context.tp, String(filter.detachable!.count), masked("REASON_", filter.detachable!.reasons)],
        });
        break;
      case "able":
        for (const item of filter.able!) out.push(ableTerm(item, context));
        break;
      case "originalAttributes":
        out.push({ expression: `c:GetOriginalAttribute()&(${masked("ATTRIBUTE_", filter.originalAttributes!)})~=0` });
        break;
      case "originalArchetypes":
        out.push({ method: "IsOriginalSetCard", args: filter.originalArchetypes!.map(hex) });
        break;
      case "types":
        out.push({ method: "IsType", args: [masked("TYPE_", filter.types!)] });
        break;
      case "exactTypes":
        out.push({ expression: `c:GetType()==${masked("TYPE_", filter.exactTypes!)}` });
        break;
      case "originalTypes":
        out.push({ expression: `c:GetOriginalType()&(${masked("TYPE_", filter.originalTypes!)})~=0` });
        break;
      case "fusionTypes":
        out.push({ method: "IsFusionType", args: [masked("TYPE_", filter.fusionTypes!)] });
        break;
      case "allTypes": {
        if (context.material) unwritten(`filter: all of several types, of a ${context.material} material`);
        const typesMask = masked("TYPE_", filter.allTypes!);
        out.push({
          expression: dialect ? dialect.allTypes("c", typesMask) : `c:IsAllTypes(${typesMask})`,
        });
        break;
      }
      case "archetypes":
        out.push({ method: "IsSetCard", args: filter.archetypes!.map(hex) });
        break;
      case "fusionArchetypes":
        out.push({ method: "IsFusionSetCard", args: filter.fusionArchetypes!.map(hex) });
        break;
      case "names":
        out.push({ method: "IsCode", args: filter.names!.map((v) => numberValue(v, context, "its name")) });
        break;
      case "mentions":
        out.push({
          expression: or(
            filter.mentions!.map((code) => (dialect ? dialect.mentions("c", String(code)) : `aux.IsCodeListed(c,${code})`)),
          ),
        });
        break;
      case "mentionedBy": {
        const condCtx = requireCondCtx(context, "mentionedBy");
        out.push({
          expression: or(
            filter.mentionedBy!.map((ref) => {
              const ec = cardRefExpr(ref, condCtx, false);
              return dialect ? dialect.mentions(ec, "c:GetCode()") : `aux.IsCodeListed(${ec},c:GetCode())`;
            }),
          ),
        });
        break;
      }
      case "listsAsMaterial": {
        const helper = dialect?.auxHelper("aux.IsMaterialListCode") ?? "aux.IsMaterialListCode";
        out.push({ expression: or(filter.listsAsMaterial!.map((code) => `${helper}(c,${code})`)) });
        break;
      }
      case "attributes":
        out.push({ method: "IsAttribute", args: [masked("ATTRIBUTE_", filter.attributes!)] });
        break;
      case "races":
        out.push({ method: "IsRace", args: [masked("RACE_", filter.races!)] });
        break;
      case "numbers":
        for (const [which, range] of Object.entries(filter.numbers!) as [CardNumber, Range][]) {
          out.push(...rangeTerms(which, range, context));
        }
        break;
      case "equipped": {
        const condCtx = requireCondCtx(context, "equipped");
        const alias = freshAlias(context);
        const { fn, args } = filterWithArgs(
          condCtx.script,
          filter.equipped!,
          {
            ...context,
            script: condCtx.script,
            checked: alias,
            argBindings: { ...(context.argBindings ?? {}), [alias]: context.card },
          },
          "eqfilter",
        );
        const f = fn === "nil" ? "aux.TRUE" : fn;
        out.push({ expression: `c:GetEquipGroup():IsExists(${f},1,nil${args.length ? `,${args.join(",")}` : ""})` });
        break;
      }
      case "needs": {
        const condCtx = requireCondCtx(context, "needs");
        const alias = freshAlias(context);
        const nestedCtx: ConditionContext = {
          ...condCtx,
          checked: alias,
          argBindings: { ...(context.argBindings ?? {}), [alias]: context.card },
        };
        for (const need of filter.needs!) {
          const { group, exclude, args, tp } = matching(need, nestedCtx);
          const callName = need.targetable ? "IsExistingTarget" : "IsExistingMatchingCard";
          out.push({
            expression: `Duel.${callName}(${group.filter},${tp},${group.own},${group.opponent},${need.count},${exclude}${args.length ? `,${args.join(",")}` : ""})`,
          });
        }
        break;
      }
      case "relations":
        for (const rel of filter.relations!) out.push(relationTerm(rel, context));
        break;
      case "except": {
        const condCtx = requireCondCtx(context, "except");
        for (const ref of filter.except!) {
          const expr = cardRefExpr(ref, condCtx);
          out.push({ expression: isGroupRef(ref, condCtx) ? `not ${expr}:IsContains(c)` : `c~=${expr}` });
        }
        break;
      }
      case "among": {
        const condCtx = requireCondCtx(context, "among");
        const checks = filter.among!.map((ref) => {
          const expr = cardRefExpr(ref, condCtx);
          return isGroupRef(ref, condCtx) ? `${expr}:IsContains(c)` : `c==${expr}`;
        });
        out.push({ expression: or(checks) });
        break;
      }
      case "compare": {
        const condCtx = requireCondCtx(context, "compare");
        const cmpCtx: ConditionContext = { ...condCtx, checked: context.card };
        for (const cmp of filter.compare!) out.push({ expression: compareExpr(cmp, cmpCtx) });
        break;
      }
      case "none":
        for (const f of filter.none!) out.push({ expression: `not ${atomic(expression(f, context))}` });
        break;
      case "anyOf":
        out.push({ expression: or(filter.anyOf!.map((f) => atomic(expression(f, context)))) });
        break;
      case "allOf":
        for (const f of filter.allOf!) out.push(...filterTerms(f, context));
        break;
      case "unread":
        unwritten(`filter: unread (${filter.unread!.join(", ")})`);
      default:
        unwritten(`filter: ${key}`);
    }
  }
  // A material is checked as its Summon sees it
  const material = context.material;
  return material && dialect
    ? out.map((term) => ("method" in term ? dialect.rewriteMaterialCheck(material, term) : term))
    : out;
}

const call = (card: string, check: Check) => `${card}:${check.method}(${check.args.join(",")})`;

/** A filter as one Lua expression of its card (`c:IsFaceup() and c:IsLevel(3)`); `true` for a filter that checks nothing. */
export function expression(filter: CardFilter, context: FilterContext): string {
  return and(
    filterTerms(filter, context).map((term) =>
      "method" in term ? call(context.card, term) : term.expression.replace(/(?<![.:\w])c(?!\w)/g, context.card),
    ),
  );
}

const STANDARD_SCOPE_VARS = ["e", "tp", "eg", "ep", "ev", "re", "r", "rp"] as const;

/** Whether a check argument is safe to capture at `initial_effect` time inside `aux.FilterBoolFunction`/`aux.TargetBoolFunction`. */
function isStaticArg(arg: string): boolean {
  return !/[:().[\]]/.test(arg) && !/\b(e|tp|eg|ep|ev|re|r|rp|c|g|tc|ec|sg|tg|chk)\b/.test(arg);
}

/**
 * Extracts referenced Lua scope variable names from `expr` in deterministic order, mapping formal
 * callback params to caller-side argument expressions via `argBindings`.
 */
export function freeVarsInExpr(
  expr: string,
  context: Pick<FilterContext, "argBindings" | "refs" | "checked">,
): { params: string[]; args: string[] } {
  const candidates: string[] = [...STANDARD_SCOPE_VARS];
  const addCandidate = (v?: string) => {
    if (v && /^[a-zA-Z_]\w*$/.test(v) && v !== "c" && !candidates.includes(v)) candidates.push(v);
  };
  for (const key of Object.keys(context.argBindings ?? {}).sort()) addCandidate(key);
  addCandidate(context.checked);
  for (const val of Object.values(context.refs ?? {})) addCandidate(val);

  const params: string[] = [];
  const args: string[] = [];
  for (const v of candidates) {
    if (new RegExp(`(?<![.:\\w])${v}(?!\\w)`).test(expr)) {
      params.push(v);
      args.push(context.argBindings?.[v] ?? v);
    }
  }
  return { params, args };
}

/**
 * Compiles a filter function taking `c` plus any captured scope parameters (e.g. `e,tp,ec`), returning both the
 * function name (or `"nil"` / `aux.FilterBoolFunction(...)`) and the trailing arguments callers pass after `exc`.
 */
export function filterWithArgs(
  script: Script,
  filter: CardFilter,
  context: Omit<FilterContext, "card">,
  prefix: string,
): { fn: string; args: string[] } {
  const fullContext: FilterContext = {
    ...context,
    card: "c",
    dialect: context.dialect ?? script.dialect,
    script: context.script ?? script,
  };
  const checks = filterTerms(filter, fullContext);
  if (fullContext.material) {
    const fn = script.dialect.materialFilterFunction(
      script,
      filter,
      fullContext.material,
      prefix,
      checks,
      () => expression(filter, fullContext),
    );
    const expr = expression(filter, fullContext);
    const { args } = freeVarsInExpr(expr, fullContext);
    return { fn, args };
  }
  if (!checks.length) return { fn: "nil", args: [] };
  if (checks.length === 1 && "method" in checks[0] && checks[0].args.length && checks[0].args.every(isStaticArg)) {
    return { fn: `aux.FilterBoolFunction(Card.${checks[0].method},${checks[0].args.join(",")})`, args: [] };
  }
  const expr = expression(filter, fullContext);
  const { params, args } = freeVarsInExpr(expr, fullContext);
  const sig = params.length ? `c,${params.join(",")}` : "c";
  return { fn: script.fn(prefix, sig, [`return ${expr}`]), args };
}

/**
 * A filter as a function a procedure is given: `nil` for one that checks nothing, `aux.FilterBoolFunction` / dialect helper
 * for a single static check, or a function of the script's own.
 */
export function filterFunction(script: Script, filter: CardFilter, context: Omit<FilterContext, "card">, prefix: string): string {
  return filterWithArgs(script, filter, context, prefix).fn;
}

/**
 * A filter as a field effect's target function `(e,c)`, which is given the card it might apply to: `nil` for one that
 * checks nothing, `aux.TargetBoolFunction` for a single static check, or a function of the script's own.
 */
export function targetFunction(script: Script, filter: CardFilter, prefix: string, params = "e,c"): string {
  const context: FilterContext = {
    card: "c",
    self: "e:GetHandler()",
    tp: "e:GetHandlerPlayer()",
    dialect: script.dialect,
    script,
    effect: "e",
  };
  const checks = filterTerms(filter, context);
  if (!checks.length) return "nil";
  if (params === "e,c" && checks.length === 1 && "method" in checks[0] && checks[0].args.length && checks[0].args.every(isStaticArg))
    return `aux.TargetBoolFunction(Card.${checks[0].method},${checks[0].args.join(",")})`;
  return script.fn(prefix, params, [`return ${expression(filter, context)}`]);
}

const DISTINCT_HELPERS: Partial<Record<Property, string>> = {
  NAME: "aux.dncheck",
  LEVEL: "aux.dlvcheck",
  RANK: "aux.drkcheck",
  ATTRIBUTE: "aux.dabcheck",
  RACE: "aux.drccheck",
};

const SUBGROUP_SUM_GETTERS: Partial<Record<CardNumber, string>> = {
  ...NUMBER_GETTERS,
  LEVEL: "GetLevel",
  RANK: "GetRank",
  LINK: "GetLink",
  ATTACK: "GetAttack",
  DEFENSE: "GetDefense",
};

const SUBGROUP_CMP: Record<"EQUAL" | "AT_LEAST" | "AT_MOST", string> = {
  EQUAL: "==",
  AT_LEAST: ">=",
  AT_MOST: "<=",
};

/**
 * Builds a subgroup validator (`aux.dncheck`, `aux.dabcheck`, `aux.mzctcheck`, `aux.SameValueCheck`, `aux.gfcheck`,
 * `aux.gffcheck`, or custom `s.gcheck(sg,...)`) and the trailing arguments to pass after `min,max` in
 * `Group:CheckSubGroup` / `Group:SelectSubGroup`.
 */
export function subgroupCheck(script: Script, ctx: SubgroupContext): { fn: string; args: string[] } {
  const aux = (name: string) => script.dialect.auxHelper(name) ?? unwritten(`filter: subgroup helper ${name} unsupported`);
  const onlyDistinct =
    Boolean(ctx.distinctBy) && !ctx.sameBy && !ctx.freeMzone && !ctx.filter && !ctx.pair && !ctx.sum && !ctx.extraCheck;
  if (onlyDistinct) {
    const std = DISTINCT_HELPERS[ctx.distinctBy!];
    if (std) return { fn: aux(std), args: [] };
    const prop = PROPERTY_GETTERS[ctx.distinctBy!] ?? unwritten(`filter: subgroup distinctBy ${ctx.distinctBy}`);
    return { fn: script.fn("gcheck", "sg", [`return sg:GetClassCount(Card.${prop.method})==#sg`]), args: [] };
  }

  const onlySame =
    Boolean(ctx.sameBy) && !ctx.distinctBy && !ctx.freeMzone && !ctx.filter && !ctx.pair && !ctx.sum && !ctx.extraCheck;
  if (onlySame) {
    const prop = PROPERTY_GETTERS[ctx.sameBy!] ?? unwritten(`filter: subgroup sameBy ${ctx.sameBy}`);
    if (prop.bitmask) return { fn: aux("aux.SameValueCheck"), args: [`Card.${prop.method}`] };
    return { fn: script.fn("gcheck", "sg", [`return sg:GetClassCount(Card.${prop.method})==1`]), args: [] };
  }

  const onlyFree =
    Boolean(ctx.freeMzone) && !ctx.distinctBy && !ctx.sameBy && !ctx.filter && !ctx.pair && !ctx.sum && !ctx.extraCheck;
  if (onlyFree) {
    const tp = ctx.tp ?? "tp";
    if (ctx.freeMzoneReason === "RELEASE") return { fn: aux("aux.mzctcheckrel"), args: [tp] };
    if (ctx.freeMzoneReason === "EFFECT") return { fn: aux("aux.mzctcheckrel"), args: [tp, "REASON_EFFECT"] };
    return { fn: aux("aux.mzctcheck"), args: [tp] };
  }

  if (ctx.pair && !ctx.distinctBy && !ctx.sameBy && !ctx.freeMzone && !ctx.filter && !ctx.sum && !ctx.extraCheck) {
    const [f1, f2] = ctx.pair;
    const fc = { ...(ctx.filterContext ?? {}), dialect: script.dialect, script };
    const r1 = filterWithArgs(script, f1, fc, "gf1");
    const r2 = filterWithArgs(script, f2, fc, "gf2");
    if (!r1.args.length && !r2.args.length && r1.fn !== "nil" && r2.fn !== "nil") {
      const m1 = /^aux\.FilterBoolFunction\(([^,]+),(.+)\)$/.exec(r1.fn);
      const m2 = /^aux\.FilterBoolFunction\(([^,]+),(.+)\)$/.exec(r2.fn);
      if (m1 && m2 && !m1[2].includes(",") && !m2[2].includes(",")) {
        if (m1[1] === m2[1]) return { fn: aux("aux.gfcheck"), args: [m1[1], m1[2], m2[2]] };
        return { fn: aux("aux.gffcheck"), args: [m1[1], m1[2], m2[1], m2[2]] };
      }
    }
  }

  const parts: string[] = [];
  if (ctx.distinctBy) {
    const std = DISTINCT_HELPERS[ctx.distinctBy];
    if (std) parts.push(`${aux(std)}(sg)`);
    else {
      const prop = PROPERTY_GETTERS[ctx.distinctBy] ?? unwritten(`filter: subgroup distinctBy ${ctx.distinctBy}`);
      parts.push(`sg:GetClassCount(Card.${prop.method})==#sg`);
    }
  }
  if (ctx.sameBy) {
    const prop = PROPERTY_GETTERS[ctx.sameBy] ?? unwritten(`filter: subgroup sameBy ${ctx.sameBy}`);
    parts.push(prop.bitmask ? `${aux("aux.SameValueCheck")}(sg,Card.${prop.method})` : `sg:GetClassCount(Card.${prop.method})==1`);
  }
  if (ctx.freeMzone) {
    const tp = ctx.tp ?? "tp";
    if (ctx.freeMzoneReason === "RELEASE") parts.push(`${aux("aux.mzctcheckrel")}(sg,${tp})`);
    else if (ctx.freeMzoneReason === "EFFECT") parts.push(`${aux("aux.mzctcheckrel")}(sg,${tp},REASON_EFFECT)`);
    else parts.push(`Duel.GetMZoneCount(${tp},sg)>0`);
  }
  if (ctx.filter) {
    const { fn, args } = filterWithArgs(
      script,
      ctx.filter,
      { ...(ctx.filterContext ?? {}), script },
      "subfilter",
    );
    const f = fn === "nil" ? "aux.TRUE" : fn;
    parts.push(`sg:IsExists(${f},${ctx.filterMin ?? 1},nil${args.length ? `,${args.join(",")}` : ""})`);
  }
  if (ctx.pair) {
    const [f1, f2] = ctx.pair;
    const fc = { ...(ctx.filterContext ?? {}), script };
    const r1 = filterWithArgs(script, f1, fc, "gf1");
    const r2 = filterWithArgs(script, f2, fc, "gf2");
    const call1 = r1.fn === "nil" ? "true" : `${r1.fn}(c${r1.args.length ? `,${r1.args.join(",")}` : ""})`;
    const call2 = `${r2.fn === "nil" ? "aux.TRUE" : r2.fn},1,c${r2.args.length ? `,${r2.args.join(",")}` : ""}`;
    const pairBody = `${call1} and sg:IsExists(${call2})`;
    const pExtra = freeVarsInExpr(pairBody, {
      argBindings: ctx.filterContext?.argBindings,
      refs: ctx.filterContext?.refs,
      checked: ctx.filterContext?.checked,
    });
    const p = script.fn("gpair", `c,sg${pExtra.params.length ? `,${pExtra.params.join(",")}` : ""}`, [`return ${pairBody}`]);
    parts.push(`sg:IsExists(${p},1,nil,sg${pExtra.args.length ? `,${pExtra.args.join(",")}` : ""})`);
  }
  if (ctx.sum) {
    const getter = SUBGROUP_SUM_GETTERS[ctx.sum.number] ?? unwritten(`filter: subgroup sum of ${ctx.sum.number}`);
    const condCtx = ctx.conditionContext ?? { script, tp: ctx.tp ?? "tp" };
    const target = typeof ctx.sum.value === "number" ? String(ctx.sum.value) : valueExpr(ctx.sum.value, condCtx);
    const op = SUBGROUP_CMP[ctx.sum.cmp ?? "EQUAL"];
    parts.push(`sg:GetSum(Card.${getter})${op}${atomic(target)}`);
  }
  if (ctx.extraCheck) parts.push(ctx.extraCheck);

  const bodyExpr = and(parts);
  const { params, args } = freeVarsInExpr(bodyExpr, {
    argBindings: ctx.filterContext?.argBindings,
    refs: ctx.filterContext?.refs,
    checked: ctx.filterContext?.checked,
  });
  const sig = params.length ? `sg,${params.join(",")}` : "sg";
  return { fn: script.fn("gcheck", sig, [`return ${bodyExpr}`]), args };
}

/** Whether a filter checks nothing: any card. */
export const isAny = (filter: CardFilter) => Object.values(filter).every((v) => v === undefined);
