import type {
  CardFilter,
  CardSchema,
  EffectSchema,
  Move,
  Place,
  Places,
} from "../../../lib/cardSchema.js";
import { conditions, player, type ConditionContext } from "./conditions.js";
import { and, atomic, hex, indent, mask, Script, unwritten } from "./emit.js";
import { expression, filterFunction, isAny } from "./filters.js";
import { locations } from "./tables.js";
import type { TokenStats, TokenStatsLookup } from "./tokenStats.js";

/**
 * Compiled YGOPro Lua blocks and metadata for action-based Summon moves, Token Special Summons,
 * and Trap Monster activations, ready for direct delegation from `moves.ts` and `effects.ts`.
 */
export interface SummonMoveResult {
  chkLines: string[];
  opInfoLines: string[];
  opLines: string[];
  categories: string[];
  flags?: string[];
}

const RACES: ReadonlyArray<readonly [number, string]> = [
  [0x1, "RACE_WARRIOR"],
  [0x2, "RACE_SPELLCASTER"],
  [0x4, "RACE_FAIRY"],
  [0x8, "RACE_FIEND"],
  [0x10, "RACE_ZOMBIE"],
  [0x20, "RACE_MACHINE"],
  [0x40, "RACE_AQUA"],
  [0x80, "RACE_PYRO"],
  [0x100, "RACE_ROCK"],
  [0x200, "RACE_WINDBEAST"],
  [0x400, "RACE_PLANT"],
  [0x800, "RACE_INSECT"],
  [0x1000, "RACE_THUNDER"],
  [0x2000, "RACE_DRAGON"],
  [0x4000, "RACE_BEAST"],
  [0x8000, "RACE_BEASTWARRIOR"],
  [0x10000, "RACE_DINOSAUR"],
  [0x20000, "RACE_FISH"],
  [0x40000, "RACE_SEASERPENT"],
  [0x80000, "RACE_REPTILE"],
  [0x100000, "RACE_PSYCHO"],
  [0x200000, "RACE_DIVINE"],
  [0x400000, "RACE_CREATORGOD"],
  [0x800000, "RACE_WYRM"],
  [0x1000000, "RACE_CYBERSE"],
  [0x2000000, "RACE_ILLUSION"],
];

const ATTRIBUTES: ReadonlyArray<readonly [number, string]> = [
  [0x1, "ATTRIBUTE_EARTH"],
  [0x2, "ATTRIBUTE_WATER"],
  [0x4, "ATTRIBUTE_FIRE"],
  [0x8, "ATTRIBUTE_WIND"],
  [0x10, "ATTRIBUTE_LIGHT"],
  [0x20, "ATTRIBUTE_DARK"],
  [0x40, "ATTRIBUTE_DIVINE"],
];

const TOKEN_TYPES: ReadonlyArray<readonly [number, string]> = [
  [0x1, "TYPE_MONSTER"],
  [0x10, "TYPE_NORMAL"],
  [0x20, "TYPE_EFFECT"],
  [0x1000, "TYPE_TUNER"],
  [0x4000, "TYPE_TOKEN"],
];

const POSITIONS: Record<string, string> = {
  FACEUP: "POS_FACEUP",
  FACEDOWN: "POS_FACEDOWN",
  FACEUP_ATTACK: "POS_FACEUP_ATTACK",
  FACEDOWN_ATTACK: "POS_FACEDOWN_ATTACK",
  FACEUP_DEFENSE: "POS_FACEUP_DEFENSE",
  FACEDOWN_DEFENSE: "POS_FACEDOWN_DEFENSE",
};

function decodeBitmask(bits: number, table: ReadonlyArray<readonly [number, string]>, kind: string): string {
  if (bits === 0) return "0";
  const parts: string[] = [];
  let remaining = bits;
  for (const [flag, name] of table) {
    if ((remaining & flag) !== 0) {
      parts.push(name);
      remaining &= ~flag;
    }
  }
  if (remaining !== 0) unwritten(`moves: unknown ${kind} bitmask ${hex(bits)}`);
  return mask(parts);
}

function decodeTokenType(bits: number): string {
  if ((bits & 0x4011) === 0x4011) {
    const rest = bits & ~0x4011;
    const extra = rest === 0 ? "" : `+${decodeBitmask(rest, TOKEN_TYPES, "TYPE")}`;
    return `TYPES_TOKEN_MONSTER${extra}`;
  }
  if (bits === 0x4000) return "TYPES_TOKEN_MONSTER";
  return decodeBitmask(bits, TOKEN_TYPES, "TYPE");
}

function decodePosition(positions: string[] | undefined, fallback = "POS_FACEUP"): string {
  if (!positions?.length) return fallback;
  if (positions.length === 1) return POSITIONS[positions[0]] ?? unwritten(`moves: position ${positions[0]}`);
  return mask(positions.map((p) => POSITIONS[p] ?? unwritten(`moves: position ${p}`)));
}

function setcodeExpr(stats: TokenStats): string {
  return stats.setcodes.length ? hex(stats.setcodes[0]) : "0";
}

function nextSmVar(script: Script): string {
  const used = script.setup.filter((line) => /\blocal sm\d+=/.test(line)).length;
  return `sm${used + 1}`;
}

function baseFilterContext(script: Script, tp = "tp") {
  return {
    card: "c",
    self: "e:GetHandler()",
    tp,
    effect: "e",
    dialect: script.dialect,
    script,
  };
}

function filterPredicate(script: Script, filter: CardFilter | undefined, prefix: string, tp = "tp"): string | undefined {
  if (!filter || isAny(filter)) return undefined;
  return filterFunction(script, filter, { self: "e:GetHandler()", tp, effect: "e", script }, prefix);
}

function callPredicate(fn: string, cardVar = "c"): string {
  const single = /^aux\.FilterBoolFunction\(([^,]+),(.*)\)$/.exec(fn);
  if (single) return `${single[1]}(${cardVar},${single[2]})`;
  return `${fn}(${cardVar})`;
}

function stripRedundantTypes(filter: CardFilter | undefined, redundant: string[]): CardFilter | undefined {
  if (!filter) return undefined;
  const copy: CardFilter = { ...filter };
  if (copy.types?.every((t) => redundant.includes(t))) delete copy.types;
  if (copy.allTypes?.every((t) => redundant.includes(t))) delete copy.allTypes;
  return isAny(copy) ? undefined : copy;
}

function ownSumPlaces(from: Places | undefined, fallback: Place[], moveName: string): { places: Place[]; mask: string } {
  if (from?.opponent?.length) unwritten(`moves: ${moveName} summoning to/from opponent pool`);
  const places = from?.own?.length ? from.own : fallback;
  return { places, mask: locations(places) };
}

function staticCodesOnly(filter: CardFilter | undefined, redundantTypes: string[]): number[] | undefined {
  if (!filter) return undefined;
  const cleaned = stripRedundantTypes(filter, redundantTypes);
  if (!cleaned?.names?.length) return undefined;
  const keys = Object.keys(cleaned).filter((k) => cleaned[k as keyof CardFilter] !== undefined);
  if (keys.length !== 1) return undefined;
  const codes = cleaned.names.filter((v): v is number => typeof v === "number");
  return codes.length === cleaned.names.length ? codes : undefined;
}

function isStandardOwnHandMzone(to: Move["to"]): { kind: "standard" | "custom"; fromOwn: Place[]; fromOppo: Place[]; card?: CardFilter } {
  if (!to) return { kind: "standard", fromOwn: ["HAND", "MZONE"], fromOppo: [] };
  if (!("all" in to)) unwritten("moves: summon material specification other than { all }");
  const fromOwn = to.all.from.own ?? [];
  const fromOppo = to.all.from.opponent ?? [];
  const card = stripRedundantTypes(to.all.card, ["MONSTER"]);
  const sortedOwn = [...fromOwn].sort().join(",");
  if (!fromOppo.length && sortedOwn === "HAND,MZONE" && !card) {
    return { kind: "standard", fromOwn, fromOppo };
  }
  return { kind: "custom", fromOwn, fromOppo, card };
}

function forcedSelfFromRequires(move: Move): boolean {
  if (!move.requires?.length) return false;
  if (move.requires.length > 1) unwritten("moves: Extra Deck summon move with multiple requires");
  const req = move.requires[0];
  if (
    "contains" in req &&
    "who" in req.contains.group &&
    req.contains.group.who === "SUMMON_MATERIALS" &&
    "who" in req.contains.card &&
    req.contains.card.who === "THIS_CARD"
  ) {
    return true;
  }
  return unwritten("moves: Extra Deck summon move with unsupported requires");
}

/**
 * Compiles `RITUAL_SUMMON` moves into `chk==0`, `SetOperationInfo`, and resolution blocks using
 * `Duel.GetRitualMaterial`, `aux.RitualCheckAdditional` / `aux.RitualCheck` (resetting
 * `aux.GCheckAdditional = nil` immediately), `Duel.ReleaseRitualMaterial`, and `CompleteProcedure`.
 */
export function writeRitualSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult {
  if (move.move !== "RITUAL_SUMMON") unwritten(`moves: expected RITUAL_SUMMON, got ${move.move}`);
  if (move.levels && move.levels !== "AT_LEAST" && move.levels !== "EQUAL") {
    unwritten(`moves: RITUAL_SUMMON with levels comparison ${move.levels}`);
  }
  const tp = opts?.tp ?? "tp";
  const cmpMode = move.levels === "EQUAL" ? "Equal" : "Greater";
  const { places: sumPlaces, mask: sumLoc } = ownSumPlaces(move.from, ["HAND"], "RITUAL_SUMMON");
  const includesGrave = sumPlaces.includes("GRAVE");
  const matSpec = isStandardOwnHandMzone(move.to);
  if (matSpec.fromOppo.length) unwritten("moves: RITUAL_SUMMON Tributing opponent monsters");
  if (matSpec.fromOwn.some((p) => p !== "HAND" && p !== "MZONE")) {
    unwritten(`moves: RITUAL_SUMMON custom material location ${matSpec.fromOwn.join(",")}`);
  }

  const extraSumCard = stripRedundantTypes(move.card, ["RITUAL", "MONSTER"]);
  const sumCardExpr = extraSumCard ? expression(extraSumCard, baseFilterContext(script, tp)) : undefined;
  const sumFilterChecks = [
    "c:IsType(TYPE_RITUAL) and c:IsType(TYPE_MONSTER)",
    ...(sumCardExpr && sumCardExpr !== "true" ? [atomic(sumCardExpr)] : []),
    `c:IsCanBeSpecialSummoned(e,SUMMON_TYPE_RITUAL,${tp},false,true)`,
  ];

  const lvCheckExpr = move.levelTotal !== undefined ? String(move.levelTotal) : "c:GetLevel()";
  const ritFilter = script.fn("ritfilter", "c,e,tp,m", [
    `if not (${and(sumFilterChecks)}) then return false end`,
    "local mg=m:Filter(Card.IsCanBeRitualMaterial,c,c)",
    "if c.mat_filter then",
    "\tmg=mg:Filter(c.mat_filter,c,tp)",
    "else",
    "\tmg:RemoveCard(c)",
    "end",
    `local lv=${lvCheckExpr}`,
    `aux.GCheckAdditional=aux.RitualCheckAdditional(c,lv,"${cmpMode}")`,
    `local res=mg:CheckSubGroup(aux.RitualCheck,1,lv,tp,c,lv,"${cmpMode}")`,
    "aux.GCheckAdditional=nil",
    "return res",
  ]);

  let matFilterLine = "";
  if (matSpec.kind === "custom") {
    const locChecks: string[] = [];
    if (matSpec.fromOwn.length === 1) locChecks.push(`c:IsLocation(LOCATION_${matSpec.fromOwn[0]})`);
    if (matSpec.card) {
      const cardExpr = expression(matSpec.card, baseFilterContext(script, tp));
      if (cardExpr !== "true") locChecks.push(atomic(cardExpr));
    }
    if (locChecks.length) {
      const mfilter = script.fn("ritmfilter", "c,e,tp", [`return ${and(locChecks)}`]);
      matFilterLine = `mg=mg:Filter(${mfilter},nil,e,${tp})`;
    }
  }

  const chkLines = [
    `local mg=Duel.GetRitualMaterial(${tp})`,
    ...(matFilterLine ? [matFilterLine] : []),
    `return Duel.IsExistingMatchingCard(${ritFilter},${tp},${sumLoc},0,1,nil,e,${tp},mg)`,
  ];
  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];
  const selectFilter = includesGrave ? `aux.NecroValleyFilter(${ritFilter})` : ritFilter;
  const lvOpExpr = move.levelTotal !== undefined ? String(move.levelTotal) : "tc:GetLevel()";
  const opLines = [
    `local mg=Duel.GetRitualMaterial(${tp})`,
    ...(matFilterLine ? [matFilterLine] : []),
    `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
    `local tg=Duel.SelectMatchingCard(${tp},${selectFilter},${tp},${sumLoc},0,1,1,nil,e,${tp},mg)`,
    "local tc=tg:GetFirst()",
    "if tc then",
    "\tmg=mg:Filter(Card.IsCanBeRitualMaterial,tc,tc)",
    "\tif tc.mat_filter then",
    `\t\tmg=mg:Filter(tc.mat_filter,tc,${tp})`,
    "\telse",
    "\t\tmg:RemoveCard(tc)",
    "\tend",
    `\tDuel.Hint(HINT_SELECTMSG,${tp},HINTMSG_RELEASE)`,
    `\tlocal lv=${lvOpExpr}`,
    `\taux.GCheckAdditional=aux.RitualCheckAdditional(tc,lv,"${cmpMode}")`,
    `\tlocal mat=mg:SelectSubGroup(${tp},aux.RitualCheck,false,1,lv,${tp},tc,lv,"${cmpMode}")`,
    "\taux.GCheckAdditional=nil",
    "\tif mat and #mat>0 then",
    "\t\ttc:SetMaterial(mat)",
    "\t\tDuel.ReleaseRitualMaterial(mat)",
    "\t\tDuel.BreakEffect()",
    `\t\tDuel.SpecialSummon(tc,SUMMON_TYPE_RITUAL,${tp},${tp},false,true,POS_FACEUP)`,
    "\t\ttc:CompleteProcedure()",
    "\tend",
    "end",
  ];

  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: includesGrave ? ["SPECIAL_SUMMON", "GRAVE_SPSUMMON"] : ["SPECIAL_SUMMON"],
  };
}

/**
 * Emits a standalone Ritual Spell `Effect` on `script`: uses `aux.AddRitualProc*` (bare when plain,
 * `pause=true` when `limit` / `requires` / `cost` / `from` / non-`ACTIVATE` kind exist), or falls back
 * to `writeRitualSummon` for fixed `levelTotal` on generic filters or custom Tribute subsets.
 */
export function writeRitualSpellEffect(script: Script, _card: CardSchema, effect: EffectSchema): void {
  if (effect.unread?.length) unwritten(`effects: something not read in a ${effect.kind} Ritual effect`);
  if (!effect.does || effect.does.length !== 1 || effect.does[0].optional || effect.does[0].mode !== undefined) {
    unwritten("effects: Ritual Spell with multiple or optional resolution parts");
  }
  const moves = effect.does[0].moves;
  if (!moves || moves.length !== 1 || moves[0].move !== "RITUAL_SUMMON") {
    unwritten("effects: expected single RITUAL_SUMMON move");
  }
  const move = moves[0];
  if (move.levels && move.levels !== "AT_LEAST" && move.levels !== "EQUAL") {
    unwritten(`moves: RITUAL_SUMMON with levels comparison ${move.levels}`);
  }
  const { places: sumPlaces, mask: sumLoc } = ownSumPlaces(move.from, ["HAND"], "RITUAL_SUMMON");
  const matSpec = isStandardOwnHandMzone(move.to);
  if (matSpec.fromOppo.length) unwritten("moves: RITUAL_SUMMON Tributing opponent monsters");
  if (matSpec.fromOwn.some((p) => p !== "HAND" && p !== "MZONE")) {
    unwritten(`moves: RITUAL_SUMMON custom material location ${matSpec.fromOwn.join(",")}`);
  }

  let condFn: string | undefined;
  if (effect.requires?.length) {
    const condCtx: ConditionContext = { script, tp: "tp", e: "e" };
    condFn = script.fn("ritcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${conditions(effect.requires, condCtx)}`]);
  }

  let costArg: string | undefined;
  if (effect.cost?.length) {
    if (
      effect.cost.length === 1 &&
      effect.cost[0].move === "BANISH" &&
      effect.cost[0].pick === "THIS_CARD" &&
      !effect.cost[0].position?.length
    ) {
      costArg = "aux.bfgcost";
    } else {
      unwritten("effects: Ritual Spell with non-bfgcost cost");
    }
  }

  const isPlainActivate =
    effect.kind === "ACTIVATE" &&
    !effect.from?.length &&
    !effect.limit &&
    !condFn &&
    !costArg &&
    !effect.flags?.length;

  const isEqual = move.levels === "EQUAL";
  const staticCodes = staticCodesOnly(move.card, ["RITUAL", "MONSTER"]);
  const canUseStandardProc =
    matSpec.kind === "standard" &&
    (move.levelTotal === undefined || (staticCodes?.length === 1 && effect.kind === "ACTIVATE"));

  if (canUseStandardProc) {
    const needsPause = !isPlainActivate;
    const sumArg = !needsPause && sumPlaces.length === 1 && sumPlaces[0] === "HAND" ? undefined : sumLoc;

    let procCall: string | undefined;
    if (staticCodes?.length === 1 && move.levelTotal !== undefined) {
      const helper = isEqual ? "aux.AddRitualProcEqualCode" : "aux.AddRitualProcGreaterCode";
      const args = needsPause
        ? [String(staticCodes[0]), sumLoc, "nil", "nil", "true"]
        : sumArg
          ? [String(staticCodes[0]), sumArg]
          : [String(staticCodes[0])];
      procCall = `${helper}(c,${args.join(",")})`;
    } else if (move.levelTotal === undefined && staticCodes && staticCodes.length >= 1 && staticCodes.length <= 2) {
      const suffix = staticCodes.length === 2 ? "2Code2" : "2Code";
      const helper = `aux.AddRitualProc${isEqual ? "Equal" : "Greater"}${suffix}`;
      const args = needsPause
        ? [...staticCodes.map(String), sumLoc, "nil", "nil", "true"]
        : sumArg
          ? [...staticCodes.map(String), sumArg]
          : staticCodes.map(String);
      procCall = `${helper}(c,${args.join(",")})`;
    } else if (move.levelTotal === undefined) {
      const cleanedCard = stripRedundantTypes(move.card, ["RITUAL", "MONSTER"]);
      const filterFn = filterPredicate(script, cleanedCard, "rfilter") ?? "aux.TRUE";
      const helper = isEqual ? "aux.AddRitualProcEqual2" : "aux.AddRitualProcGreater2";
      const args = needsPause
        ? [filterFn, sumLoc, "nil", "nil", "true"]
        : sumArg
          ? [filterFn, sumArg]
          : [filterFn];
      procCall = `${helper}(c,${args.join(",")})`;
    }

    if (procCall) {
      if (!needsPause) {
        script.setup.push(procCall);
        return;
      }
      const sm = nextSmVar(script);
      const sets: string[] = [`local ${sm}=${procCall}`];
      if (effect.kind !== "ACTIVATE") {
        if (effect.kind !== "IGNITION") unwritten(`effects: Ritual effect kind ${effect.kind}`);
        sets.push(`${sm}:SetType(EFFECT_TYPE_IGNITION)`);
      }
      if (effect.from?.length) sets.push(`${sm}:SetRange(${locations(effect.from)})`);
      if (effect.flags?.length) {
        const flags = effect.flags.map((f) => `EFFECT_FLAG_${f}`);
        sets.push(`${sm}:SetProperty(${mask(flags)})`);
      }
      if (effect.limit) sets.push(`${sm}:${script.dialect.countLimit(effect.limit)}`);
      if (condFn) sets.push(`${sm}:SetCondition(${condFn})`);
      if (costArg) sets.push(`${sm}:SetCost(${costArg})`);
      sets.push(`c:RegisterEffect(${sm})`);
      script.setup.push(...sets);
      return;
    }
  }

  if (effect.kind !== "ACTIVATE" && effect.kind !== "IGNITION") {
    unwritten(`effects: inline Ritual effect kind ${effect.kind}`);
  }
  const built = writeRitualSummon(script, move);
  const tgFn = script.fn("rittg", "e,tp,eg,ep,ev,re,r,rp,chk", [
    "if chk==0 then",
    ...indent(built.chkLines),
    "end",
    ...built.opInfoLines,
  ]);
  const opFn = script.fn("ritop", "e,tp,eg,ep,ev,re,r,rp", built.opLines);
  const sm = nextSmVar(script);
  const sets: string[] = [
    `local ${sm}=Effect.CreateEffect(c)`,
    `${sm}:SetCategory(${mask(built.categories.map((cat) => `CATEGORY_${cat}`))})`,
    effect.kind === "ACTIVATE" ? `${sm}:SetType(EFFECT_TYPE_ACTIVATE)` : `${sm}:SetType(EFFECT_TYPE_IGNITION)`,
    ...(effect.kind === "ACTIVATE" ? [`${sm}:SetCode(EVENT_FREE_CHAIN)`] : []),
    ...(effect.from?.length ? [`${sm}:SetRange(${locations(effect.from)})`] : []),
    ...(effect.limit ? [`${sm}:${script.dialect.countLimit(effect.limit)}`] : []),
    ...(condFn ? [`${sm}:SetCondition(${condFn})`] : []),
    ...(costArg ? [`${sm}:SetCost(${costArg})`] : []),
    `${sm}:SetTarget(${tgFn})`,
    `${sm}:SetOperation(${opFn})`,
    `c:RegisterEffect(${sm})`,
  ];
  script.setup.push(...sets);
}

/**
 * Compiles `FUSION_SUMMON` into the canonical 2-branch `Duel.GetFusionMaterial(tp)` +
 * `Duel.GetChainMaterial(tp)` pattern (`c24094653.lua` / `c74631897.lua`), supporting field-only,
 * hand/field, opponent MZone, and Deck/Extra extensions where present.
 */
export function writeFusionSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult {
  if (move.move !== "FUSION_SUMMON") unwritten(`moves: expected FUSION_SUMMON, got ${move.move}`);
  const tp = opts?.tp ?? "tp";
  const { mask: sumLoc } = ownSumPlaces(move.from, ["EXTRA"], "FUSION_SUMMON");
  const matSpec = isStandardOwnHandMzone(move.to);
  if (matSpec.fromOwn.includes("GRAVE") || matSpec.fromOwn.includes("REMOVED")) {
    unwritten("moves: FUSION_SUMMON using GY or banished materials");
  }
  if (matSpec.fromOppo.some((p) => p !== "MZONE")) {
    unwritten(`moves: FUSION_SUMMON using opponent ${matSpec.fromOppo.join(",")}`);
  }

  const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
  const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";

  const extraFusCard = stripRedundantTypes(move.card, ["FUSION"]);
  const extraFusExpr = extraFusCard ? expression(extraFusCard, baseFilterContext(script, tp)) : undefined;
  const fusChecks = [
    "c:IsType(TYPE_FUSION)",
    ...(extraFusExpr && extraFusExpr !== "true" ? [atomic(extraFusExpr)] : []),
    "(not f or f(c))",
    `c:IsCanBeSpecialSummoned(e,SUMMON_TYPE_FUSION,${tp},${nocheck},${nolimit})`,
    "c:CheckFusionMaterial(m,nil,chkf)",
  ];
  const fusFilter2 = script.fn("fusfilter2", "c,e,tp,m,f,chkf", [`return ${and(fusChecks)}`]);

  const cardMatExpr = matSpec.card ? expression(matSpec.card, baseFilterContext(script, tp)) : undefined;
  const hasOwnHand = matSpec.fromOwn.includes("HAND");
  const hasOwnMzone = matSpec.fromOwn.includes("MZONE");
  const hasOwnDeckOrExtra = matSpec.fromOwn.filter((p) => p === "DECK" || p === "EXTRA");

  const ownBaseChecks0: string[] = [];
  if (hasOwnHand && !hasOwnMzone) ownBaseChecks0.push("c:IsLocation(LOCATION_HAND)");
  else if (!hasOwnHand && hasOwnMzone) ownBaseChecks0.push("c:IsOnField()");
  if (cardMatExpr && cardMatExpr !== "true") ownBaseChecks0.push(atomic(cardMatExpr));

  const fusFilter0 = ownBaseChecks0.length ? script.fn("fusfilter0", "c", [`return ${and(ownBaseChecks0)}`]) : undefined;
  const fusFilter1 = script.fn("fusfilter1", "c,e", [
    `return ${and([...ownBaseChecks0, "not c:IsImmuneToEffect(e)"])}`,
  ]);

  const mergeLines = (inOp: boolean): string[] => {
    const lines: string[] = [];
    if (!hasOwnHand && !hasOwnMzone) {
      lines.push(`local mg1=Group.CreateGroup()`);
    } else if (inOp) {
      lines.push(`local mg1=Duel.GetFusionMaterial(${tp}):Filter(${fusFilter1},nil,e)`);
    } else {
      lines.push(
        fusFilter0
          ? `local mg1=Duel.GetFusionMaterial(${tp}):Filter(${fusFilter0},nil)`
          : `local mg1=Duel.GetFusionMaterial(${tp})`,
      );
    }
    if (matSpec.fromOppo.includes("MZONE")) {
      const oppExprs = [
        "c:IsFaceup()",
        "c:IsCanBeFusionMaterial()",
        ...(cardMatExpr && cardMatExpr !== "true" ? [atomic(cardMatExpr)] : []),
        ...(inOp ? ["not c:IsImmuneToEffect(e)"] : []),
      ];
      const oppFn = script.fn(inOp ? "fusopp1" : "fusopp0", inOp ? "c,e" : "c", [`return ${and(oppExprs)}`]);
      lines.push(`local mgopp=Duel.GetMatchingGroup(${oppFn},${tp},0,LOCATION_MZONE,nil${inOp ? ",e" : ""})`);
      lines.push("mg1:Merge(mgopp)");
    }
    if (hasOwnDeckOrExtra.length) {
      const exLoc = locations(hasOwnDeckOrExtra);
      const exExprs = [
        "c:IsType(TYPE_MONSTER)",
        "c:IsCanBeFusionMaterial()",
        "c:IsAbleToGrave()",
        ...(cardMatExpr && cardMatExpr !== "true" ? [atomic(cardMatExpr)] : []),
        ...(inOp ? ["not c:IsImmuneToEffect(e)"] : []),
      ];
      const exFn = script.fn(inOp ? "fusex1" : "fusex0", inOp ? "c,e" : "c", [`return ${and(exExprs)}`]);
      lines.push(`local mgex=Duel.GetMatchingGroup(${exFn},${tp},${exLoc},0,nil${inOp ? ",e" : ""})`);
      lines.push("mg1:Merge(mgex)");
    }
    return lines;
  };

  const chkLines = [
    `local chkf=${tp}`,
    ...mergeLines(false),
    `local res=Duel.IsExistingMatchingCard(${fusFilter2},${tp},${sumLoc},0,1,nil,e,${tp},mg1,nil,chkf)`,
    "if not res then",
    `\tlocal ce=Duel.GetChainMaterial(${tp})`,
    "\tif ce~=nil then",
    "\t\tlocal fgroup=ce:GetTarget()",
    `\t\tlocal mg2=fgroup(ce,e,${tp})`,
    "\t\tlocal mf=ce:GetValue()",
    `\t\tres=Duel.IsExistingMatchingCard(${fusFilter2},${tp},${sumLoc},0,1,nil,e,${tp},mg2,mf,chkf)`,
    "\tend",
    "end",
    "return res",
  ];

  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];
  const opLines = [
    `local chkf=${tp}`,
    ...mergeLines(true),
    `local sg1=Duel.GetMatchingGroup(${fusFilter2},${tp},${sumLoc},0,nil,e,${tp},mg1,nil,chkf)`,
    "local mg2=nil",
    "local sg2=nil",
    `local ce=Duel.GetChainMaterial(${tp})`,
    "if ce~=nil then",
    "\tlocal fgroup=ce:GetTarget()",
    `\tmg2=fgroup(ce,e,${tp})`,
    "\tlocal mf=ce:GetValue()",
    `\tsg2=Duel.GetMatchingGroup(${fusFilter2},${tp},${sumLoc},0,nil,e,${tp},mg2,mf,chkf)`,
    "end",
    "if sg1:GetCount()>0 or (sg2~=nil and sg2:GetCount()>0) then",
    "\tlocal sg=sg1:Clone()",
    "\tif sg2 then sg:Merge(sg2) end",
    `\tDuel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
    `\tlocal tg=sg:Select(${tp},1,1,nil)`,
    "\tlocal tc=tg:GetFirst()",
    `\tif sg1:IsContains(tc) and (sg2==nil or not sg2:IsContains(tc) or ce and not Duel.SelectYesNo(${tp},ce:GetDescription())) then`,
    `\t\tlocal mat1=Duel.SelectFusionMaterial(${tp},tc,mg1,nil,chkf)`,
    "\t\ttc:SetMaterial(mat1)",
    "\t\tDuel.SendtoGrave(mat1,REASON_EFFECT+REASON_MATERIAL+REASON_FUSION)",
    "\t\tDuel.BreakEffect()",
    `\t\tDuel.SpecialSummon(tc,SUMMON_TYPE_FUSION,${tp},${tp},${nocheck},${nolimit},POS_FACEUP)`,
    "\telseif ce then",
    `\t\tlocal mat2=Duel.SelectFusionMaterial(${tp},tc,mg2,nil,chkf)`,
    "\t\tlocal fop=ce:GetOperation()",
    `\t\tfop(ce,e,${tp},tc,mat2)`,
    "\tend",
    "\ttc:CompleteProcedure()",
    "end",
  ];

  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: ["SPECIAL_SUMMON", "FUSION_SUMMON"],
  };
}

/**
 * Compiles `SYNCHRO_SUMMON`, `XYZ_SUMMON`, and `LINK_SUMMON` resolution moves using YGOPro's
 * `IsSynchroSummonable` / `IsXyzSummonable` / `IsLinkSummonable` and `Duel.*Summon` APIs,
 * including optional forced `THIS_CARD` material and custom material groups.
 */
export function writeExtraDeckSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult {
  const tp = opts?.tp ?? "tp";
  const kind =
    move.move === "SYNCHRO_SUMMON"
      ? "SYNCHRO"
      : move.move === "XYZ_SUMMON"
        ? "XYZ"
        : move.move === "LINK_SUMMON"
          ? "LINK"
          : unwritten(`moves: expected Extra Deck summon move, got ${move.move}`);

  const { mask: sumLoc } = ownSumPlaces(move.from, ["EXTRA"], move.move);
  const forcedSelf = forcedSelfFromRequires(move);
  if (forcedSelf && kind === "XYZ") unwritten("moves: XYZ_SUMMON with forced THIS_CARD");

  let customMat: { ownLoc: string; oppoLoc: string; fn: string } | undefined;
  if (move.to) {
    if (!("all" in move.to)) unwritten(`moves: ${move.move} material specification other than { all }`);
    const fromOwn = move.to.all.from.own ?? [];
    const fromOppo = move.to.all.from.opponent ?? [];
    const matCard = stripRedundantTypes(move.to.all.card, ["MONSTER"]);
    const isDefaultOwnMzone = !fromOppo.length && fromOwn.length === 1 && fromOwn[0] === "MZONE" && !matCard;
    if (!isDefaultOwnMzone) {
      const fn = filterPredicate(script, matCard, "matfilter", tp) ?? "aux.TRUE";
      customMat = { ownLoc: locations(fromOwn), oppoLoc: locations(fromOppo), fn };
    }
  }

  const cardExpr = move.card ? expression(move.card, baseFilterContext(script, tp)) : "true";
  const mcParam = forcedSelf ? ",mc" : "";
  const mgParam = customMat ? ",mg" : "";
  const callCheck =
    kind === "SYNCHRO"
      ? `c:IsSynchroSummonable(${forcedSelf ? "mc" : "nil"}${mgParam})`
      : kind === "XYZ"
        ? `c:IsXyzSummonable(${customMat ? "mg" : "nil"})`
        : `c:IsLinkSummonable(${customMat ? "mg" : "nil"}${forcedSelf ? ",mc" : ""})`;
  const filterChecks = [...(cardExpr !== "true" ? [atomic(cardExpr)] : []), callCheck];
  const fnPrefix = kind === "SYNCHRO" ? "synfilter" : kind === "XYZ" ? "xyzfilter" : "lnkfilter";
  const edFilter = script.fn(fnPrefix, `c${mcParam}${mgParam}`, [`return ${and(filterChecks)}`]);

  const mgSetupLines = customMat
    ? [`local mg=Duel.GetMatchingGroup(${customMat.fn},${tp},${customMat.ownLoc},${customMat.oppoLoc},nil)`]
    : [];
  const trailingArgs = `${forcedSelf ? ",e:GetHandler()" : ""}${mgParam}`;

  const chkLines = [
    ...mgSetupLines,
    `return Duel.IsExistingMatchingCard(${edFilter},${tp},${sumLoc},0,1,nil${trailingArgs})`,
  ];
  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];
  const opTrailing = `${forcedSelf ? ",c" : ""}${mgParam}`;
  const summonStmt =
    kind === "SYNCHRO"
      ? `Duel.SynchroSummon(${tp},tc,${forcedSelf ? "c" : "nil"}${mgParam})`
      : kind === "XYZ"
        ? `Duel.XyzSummon(${tp},tc,${customMat ? "mg" : "nil"})`
        : `Duel.LinkSummon(${tp},tc,${customMat ? "mg" : "nil"}${forcedSelf ? ",c" : ""})`;

  const opLines = [
    ...(forcedSelf
      ? [
          "local c=e:GetHandler()",
          `if c:IsControler(1-${tp}) or not c:IsRelateToEffect(e) or c:IsFacedown() then return end`,
        ]
      : []),
    ...mgSetupLines,
    `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
    `local g=Duel.SelectMatchingCard(${tp},${edFilter},${tp},${sumLoc},0,1,1,nil${opTrailing})`,
    "local tc=g:GetFirst()",
    "if tc then",
    `\t${summonStmt}`,
    "end",
  ];

  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: ["SPECIAL_SUMMON"],
  };
}

/**
 * Compiles `NORMAL_SUMMON` resolution moves (`c82159583.lua` / `c70058649.lua`), respecting
 * `summonType: ["ADVANCE"]` minimum tribute count and `position` Set vs face-up restrictions.
 */
export function writeNormalSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult {
  if (move.move !== "NORMAL_SUMMON") unwritten(`moves: expected NORMAL_SUMMON, got ${move.move}`);
  const tp = opts?.tp ?? "tp";
  const { mask: fromLoc } = ownSumPlaces(move.from, ["HAND"], "NORMAL_SUMMON");
  const minTribArg = move.summonType?.includes("ADVANCE") ? ",1" : "";
  const allowSet =
    !move.position?.length ||
    move.position.includes("FACEDOWN_DEFENSE") ||
    move.position.includes("FACEDOWN");

  if (!allowSet && !move.position?.some((p) => p === "FACEUP" || p === "FACEUP_ATTACK")) {
    unwritten(`moves: NORMAL_SUMMON with unsupported position ${move.position?.join(",")}`);
  }

  const extraCard = stripRedundantTypes(move.card, ["MONSTER"]);
  const baseExpr = extraCard ? expression(extraCard, baseFilterContext(script, tp)) : "true";
  const summonExpr = allowSet
    ? `c:IsSummonable(true,nil${minTribArg}) or c:IsMSetable(true,nil${minTribArg})`
    : `c:IsSummonable(true,nil${minTribArg})`;
  const filterBody = baseExpr === "true" ? summonExpr : `${atomic(baseExpr)} and ${atomic(summonExpr)}`;
  const sumFilter = script.fn("sumfilter", "c", [`return ${filterBody}`]);

  const chkLines = [`return Duel.IsExistingMatchingCard(${sumFilter},${tp},${fromLoc},0,1,nil)`];
  const opInfoLines = ["Duel.SetOperationInfo(0,CATEGORY_SUMMON,nil,1,0,0)"];
  const opLines = [
    `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SUMMON)`,
    `local g=Duel.SelectMatchingCard(${tp},${sumFilter},${tp},${fromLoc},0,1,1,nil)`,
    "local tc=g:GetFirst()",
    "if tc then",
    ...(allowSet
      ? [
          `\tlocal s1=tc:IsSummonable(true,nil${minTribArg})`,
          `\tlocal s2=tc:IsMSetable(true,nil${minTribArg})`,
          `\tif (s1 and s2 and Duel.SelectPosition(${tp},tc,POS_FACEUP_ATTACK+POS_FACEDOWN_DEFENSE)==POS_FACEUP_ATTACK) or not s2 then`,
          `\t\tDuel.Summon(${tp},tc,true,nil${minTribArg})`,
          "\telse",
          `\t\tDuel.MSet(${tp},tc,true,nil${minTribArg})`,
          "\tend",
        ]
      : [`\tDuel.Summon(${tp},tc,true,nil${minTribArg})`]),
    "end",
  ];

  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: allowSet ? ["SUMMON", "MSET"] : ["SUMMON"],
  };
}

/**
 * Compiles Token Special Summons (`{ token: code }`), reading printed stats from `lookup(code)`,
 * handling `?` (`-2`) ATK/DEF safely via `0` / `math.max(..., 0)`, using the critical 3rd argument
 * `tp` in `Duel.GetLocationCount` for opponent zones, and attaching dynamic `SET_ATTACK`/`SET_DEFENSE`
 * before `SpecialSummon`.
 */
export function writeTokenSummon(
  script: Script,
  move: Move,
  lookup: TokenStatsLookup,
  opts?: { tp?: string; dynamicAtk?: string; dynamicDef?: string },
): SummonMoveResult {
  if (!move.cards || !("token" in move.cards)) unwritten("moves: expected { token: code } in writeTokenSummon");
  const tokenCode = move.cards.token;
  const stats = lookup(tokenCode) ?? unwritten(`moves: unknown token code ${tokenCode} in cards.cdb`);
  const tp = opts?.tp ?? "tp";

  if (move.player === "BOTH") unwritten("moves: Token Summon to BOTH fields");
  const targetPlayer = move.player ? player(move.player, tp) : tp;
  const pos = decodePosition(move.position);

  let count = 1;
  if (move.count === "ALL") {
    unwritten("moves: Token Summon with count ALL");
  } else if (move.count) {
    if (typeof move.count.min !== "number" || typeof move.count.max !== "number" || move.count.min !== move.count.max) {
      unwritten("moves: Token Summon with variable count");
    }
    count = move.count.min;
  }

  const baseAtk = stats.atk < 0 ? "0" : String(stats.atk);
  const baseDef = stats.def < 0 ? "0" : String(stats.def);
  const chkAtk = opts?.dynamicAtk ? `math.max(${opts.dynamicAtk},0)` : baseAtk;
  const chkDef = opts?.dynamicDef ? `math.max(${opts.dynamicDef},0)` : baseDef;
  const opAtkVar = opts?.dynamicAtk ? "tatk" : baseAtk;
  const opDefVar = opts?.dynamicDef ? "tdef" : baseDef;

  const setcode = setcodeExpr(stats);
  const typeExpr = decodeTokenType(stats.type);
  const raceExpr = decodeBitmask(stats.race, RACES, "RACE");
  const attrExpr = decodeBitmask(stats.attribute, ATTRIBUTES, "ATTRIBUTE");
  const extraPlayerPos = pos !== "POS_FACEUP" || targetPlayer !== tp ? `,${pos},${targetPlayer}` : "";
  const locArgs = targetPlayer !== tp ? `${targetPlayer},LOCATION_MZONE,${tp}` : `${tp},LOCATION_MZONE`;
  const locCheck = count === 1 ? `Duel.GetLocationCount(${locArgs})>0` : `Duel.GetLocationCount(${locArgs})>=${count}`;

  const canSummonChk = `Duel.IsPlayerCanSpecialSummonMonster(${tp},${tokenCode},${setcode},${typeExpr},${chkAtk},${chkDef},${stats.level},${raceExpr},${attrExpr}${extraPlayerPos})`;
  const canSummonOp = `Duel.IsPlayerCanSpecialSummonMonster(${tp},${tokenCode},${setcode},${typeExpr},${opAtkVar},${opDefVar},${stats.level},${raceExpr},${attrExpr}${extraPlayerPos})`;

  const chkParts = [
    ...(count > 1 ? [`not Duel.IsPlayerAffectedByEffect(${tp},59822133)`] : []),
    locCheck,
    canSummonChk,
  ];
  const chkLines = [`return ${and(chkParts)}`];
  const opInfoLines = [
    `Duel.SetOperationInfo(0,CATEGORY_TOKEN,nil,${count},0,0)`,
    `Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,${count},0,0)`,
  ];

  const tokenBuffLines = (indentPrefix: string): string[] => {
    const out: string[] = [];
    if (opts?.dynamicAtk) {
      out.push(
        `${indentPrefix}local e1=Effect.CreateEffect(c)`,
        `${indentPrefix}e1:SetType(EFFECT_TYPE_SINGLE)`,
        `${indentPrefix}e1:SetCode(EFFECT_SET_ATTACK)`,
        `${indentPrefix}e1:SetValue(${opAtkVar})`,
        `${indentPrefix}e1:SetReset(RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD)`,
        `${indentPrefix}token:RegisterEffect(e1)`,
      );
    }
    if (opts?.dynamicDef) {
      out.push(
        `${indentPrefix}local e2=Effect.CreateEffect(c)`,
        `${indentPrefix}e2:SetType(EFFECT_TYPE_SINGLE)`,
        `${indentPrefix}e2:SetCode(EFFECT_SET_DEFENSE)`,
        `${indentPrefix}e2:SetValue(${opDefVar})`,
        `${indentPrefix}e2:SetReset(RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD)`,
        `${indentPrefix}token:RegisterEffect(e2)`,
      );
    }
    return out;
  };

  const opLines: string[] = [];
  if (opts?.dynamicAtk || opts?.dynamicDef) opLines.push("local c=e:GetHandler()");
  if (opts?.dynamicAtk) opLines.push(`local tatk=math.max(${opts.dynamicAtk},0)`);
  if (opts?.dynamicDef) opLines.push(`local tdef=math.max(${opts.dynamicDef},0)`);
  opLines.push(`if ${and([...(count > 1 ? [`not Duel.IsPlayerAffectedByEffect(${tp},59822133)`] : []), locCheck, canSummonOp])} then`);
  if (count === 1) {
    opLines.push(
      `\tlocal token=Duel.CreateToken(${tp},${tokenCode})`,
      ...tokenBuffLines("\t"),
      `\tDuel.SpecialSummon(token,0,${tp},${targetPlayer},false,false,${pos})`,
    );
  } else {
    opLines.push(
      `\tfor i=1,${count} do`,
      `\t\tlocal token=Duel.CreateToken(${tp},${tokenCode})`,
      ...tokenBuffLines("\t\t"),
      `\t\tDuel.SpecialSummonStep(token,0,${tp},${targetPlayer},false,false,${pos})`,
      "\tend",
      "\tDuel.SpecialSummonComplete()",
    );
  }
  opLines.push("end");

  // Validate constant names against dialect constants via side-effect-free helper use.
  void script;
  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: ["SPECIAL_SUMMON", "TOKEN"],
  };
}

/**
 * Compiles Trap Monster activation moves (`c10632284.lua` / `c3129635.lua` / `c98827725.lua`),
 * checking `e:IsCostChecked()`, `LOCATION_MZONE` space, and `Duel.IsPlayerCanSpecialSummonMonster`,
 * then calling `c:AddMonsterAttribute(...)` immediately before `Duel.SpecialSummon(c, ..., true, false, pos)`.
 */
export function writeTrapMonsterSummon(
  script: Script,
  card: CardSchema,
  move: Move,
  lookup: TokenStatsLookup,
): SummonMoveResult {
  const stats = lookup(card.code) ?? unwritten(`moves: Trap Monster ${card.code} missing from cards.cdb`);
  const monsterSpec = (move as Move & {
    monster?: { types?: string[]; races?: string[]; attributes?: string[] };
  }).monster;

  if (monsterSpec?.races?.includes("DECLARED") || monsterSpec?.attributes?.includes("DECLARED")) {
    unwritten("moves: Trap Monster with declared Race or Attribute");
  }
  if (!stats.race || !stats.attribute || !stats.level) {
    unwritten(`moves: Trap Monster ${card.code} has incomplete monster stats in cards.cdb`);
  }

  const isEffect = monsterSpec?.types
    ? monsterSpec.types.includes("EFFECT")
    : (card.effects ?? []).some((eff) => eff.from?.includes("MZONE"));
  const stillTrap = monsterSpec?.types
    ? monsterSpec.types.includes("TRAP")
    : card.printed.kind === "TRAP" && card.printed.subType === "CONTINUOUS";
  const isTuner = monsterSpec?.types?.includes("TUNER") ?? false;

  const checkType = `${isEffect ? "TYPES_EFFECT_TRAP_MONSTER" : "TYPES_NORMAL_TRAP_MONSTER"}${isTuner ? "+TYPE_TUNER" : ""}`;
  const addAttrParts = [
    isEffect ? "TYPE_EFFECT" : "TYPE_NORMAL",
    ...(stillTrap ? ["TYPE_TRAP"] : []),
    ...(isTuner ? ["TYPE_TUNER"] : []),
  ];
  const addAttr = mask(addAttrParts);

  const atkExpr = String(Math.max(stats.atk, 0));
  const defExpr = String(Math.max(stats.def, 0));
  const setcode = setcodeExpr(stats);
  const raceExpr = decodeBitmask(stats.race, RACES, "RACE");
  const attrExpr = decodeBitmask(stats.attribute, ATTRIBUTES, "ATTRIBUTE");
  const pos = decodePosition(move.position);
  const sumType = move.summonType?.includes("SELF") ? "SUMMON_VALUE_SELF" : "0";
  const canCall = `Duel.IsPlayerCanSpecialSummonMonster(tp,id,${setcode},${checkType},${atkExpr},${defExpr},${stats.level},${raceExpr},${attrExpr})`;

  const chkLines = [
    `return e:IsCostChecked() and Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and ${canCall}`,
  ];

  const opInfoLines = ["Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,e:GetHandler(),1,0,0)"];
  const opLines = [
    "local c=e:GetHandler()",
    `if not c:IsRelateToEffect(e) or not ${canCall} then return end`,
    `c:AddMonsterAttribute(${addAttr})`,
    `Duel.SpecialSummon(c,${sumType},tp,tp,true,false,${pos})`,
  ];

  void script;
  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: ["SPECIAL_SUMMON"],
  };
}
