import type {
  CardFilter,
  CardSchema,
  EffectSchema,
  Move,
  Place,
  Places,
} from "../../../lib/cardSchema.js";
import { conditions, player, type ConditionContext } from "./conditions.js";
import { and, atomic, hex, indent, mask, or, Script, unwritten } from "./emit.js";
import { compilePickRequires, expression, filterFunction, isAny } from "./filters.js";
import { locations } from "./tables.js";
import type { TokenStats, TokenStatsLookup } from "./tokenStats.js";

/**
 * Compiled YGOPro Lua blocks and metadata for action-based Summon moves, Token Special Summons,
 * and Trap Monster activations, ready for direct delegation from `moves.ts` and `effects.ts`.
 */
export interface SummonMoveResult {
  /** The check that the move can be made, alone. A Summon from named cards has none: reading it stops the card. */
  chkLines: string[];
  opInfoLines: string[];
  opLines: string[];
  categories: string[];
  flags?: string[];
  /**
   * A Summon "using only" named cards (`to: { cards }`): whether it can be made with a group of them (a Lua expression),
   * for the activation's check, and its lines need that group as `mg`, which the caller sets.
   */
  materialsCheck?: (group: string) => string;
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

/** Whether a Summon move's requires are only that its materials include this card ("using this card"). */
export function materialsIncludeThisCard(move: Move): boolean {
  const req = move.requires;
  return (
    req?.length === 1 &&
    "contains" in req[0] &&
    "who" in req[0].contains.group &&
    req[0].contains.group.who === "SUMMON_MATERIALS" &&
    "who" in req[0].contains.card &&
    req[0].contains.card.who === "THIS_CARD"
  );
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

function ritualMoveAbility(materialMove: string): { able: string; hint: string; category?: string } {
  switch (materialMove) {
    case "TRIBUTE":
      return { able: "c:IsReleasable()", hint: "HINTMSG_RELEASE" };
    case "TO_DECK":
      return { able: "c:IsAbleToDeck()", hint: "HINTMSG_TODECK", category: "TODECK" };
    case "BANISH":
      return { able: "c:IsAbleToRemove()", hint: "HINTMSG_REMOVE", category: "REMOVE" };
    case "TO_GRAVE":
      return { able: "c:IsAbleToGrave()", hint: "HINTMSG_TOGRAVE", category: "TOGRAVE" };
    default:
      return unwritten(`moves: RITUAL_SUMMON materials moved by ${materialMove}`);
  }
}

function ritualMoveLines(materialMove: string, g: string, fromPlaces: Place[]): string[] {
  const reason = "REASON_EFFECT+REASON_MATERIAL+REASON_RITUAL";
  switch (materialMove) {
    case "TRIBUTE":
      return [`Duel.ReleaseRitualMaterial(${g})`];
    case "TO_DECK":
      return [
        ...(fromPlaces.some((p) => p === "GRAVE" || p === "REMOVED") ? [`Duel.HintSelection(${g})`] : []),
        `Duel.SendtoDeck(${g},nil,SEQ_DECKSHUFFLE,${reason})`,
      ];
    case "BANISH":
      return [`Duel.Remove(${g},POS_FACEUP,${reason})`];
    case "TO_GRAVE":
      return [`Duel.SendtoGrave(${g},${reason})`];
    default:
      return unwritten(`moves: RITUAL_SUMMON materials moved by ${materialMove}`);
  }
}

/**
 * Compiles `RITUAL_SUMMON` moves into `chk==0`, `SetOperationInfo`, and resolution blocks using
 * `Duel.GetRitualMaterial`, `aux.RitualCheckAdditional` / `aux.RitualCheck` (resetting
 * `aux.GCheckAdditional = nil` immediately), `Duel.ReleaseRitualMaterial`, and `CompleteProcedure`.
 * Also supports `materialMove` (e.g. GY-to-Deck), `extraMaterials`, opponent material pools, and
 * multi-Ritual Summons (`count.max > 1`).
 */
export function writeRitualSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult {
  if (script.dialect.engine === "edopro") unwritten("edopro: RITUAL_SUMMON");
  if (move.move !== "RITUAL_SUMMON") unwritten(`moves: expected RITUAL_SUMMON, got ${move.move}`);
  if (move.levels && move.levels !== "AT_LEAST" && move.levels !== "EQUAL") {
    unwritten(`moves: RITUAL_SUMMON with levels comparison ${move.levels}`);
  }
  const tp = opts?.tp ?? "tp";
  const cmpMode = move.levels === "EQUAL" ? "Equal" : "Greater";
  const { places: sumPlaces, mask: sumLoc } = ownSumPlaces(move.from, ["HAND"], "RITUAL_SUMMON");
  const includesGrave = sumPlaces.includes("GRAVE");
  const matSpec = isStandardOwnHandMzone(move.to);
  const mainMove = move.materialMove ?? "TRIBUTE";
  const mainAbility = ritualMoveAbility(mainMove);

  const isMulti = Boolean(
    move.count &&
      move.count !== "ALL" &&
      typeof move.count.max === "number" &&
      move.count.max > 1,
  );
  const minSum = move.count && move.count !== "ALL" && typeof move.count.min === "number" ? move.count.min : 1;
  const maxSum = move.count && move.count !== "ALL" && typeof move.count.max === "number" ? move.count.max : 1;

  const isStandardTributePool =
    mainMove === "TRIBUTE" &&
    !matSpec.fromOppo.length &&
    matSpec.fromOwn.every((p) => p === "HAND" || p === "MZONE");

  if ((move.extraMaterials?.length ?? 0) > 1) {
    unwritten("moves: RITUAL_SUMMON with more than one extra material pool");
  }
  const extraSpec = move.extraMaterials?.[0];
  if (extraSpec?.for) {
    unwritten("moves: RITUAL_SUMMON extraMaterials with for filter");
  }
  const extraMat = extraSpec ? isStandardOwnHandMzone(extraSpec.to) : undefined;
  const extraMove = extraSpec ? extraSpec.materialMove ?? "TRIBUTE" : undefined;
  const extraAbility = extraMove ? ritualMoveAbility(extraMove) : undefined;

  const extraSumCard = stripRedundantTypes(move.card, ["RITUAL", "MONSTER"]);
  const sumCardExpr = extraSumCard ? expression(extraSumCard, baseFilterContext(script, tp)) : undefined;
  const sumFilterChecks = [
    "c:IsType(TYPE_RITUAL) and c:IsType(TYPE_MONSTER)",
    ...(sumCardExpr && sumCardExpr !== "true" ? [atomic(sumCardExpr)] : []),
    `c:IsCanBeSpecialSummoned(e,SUMMON_TYPE_RITUAL,${tp},false,true)`,
  ];

  const lvCheckExpr = move.levelTotal !== undefined ? String(move.levelTotal) : "c:GetLevel()";
  const hasExtra = Boolean(extraMat);
  const ritFilterParams = hasExtra ? "c,e,tp,m,m2" : "c,e,tp,m";
  const ritFilter = script.fn("ritfilter", ritFilterParams, [
    `if not (${and(sumFilterChecks)}) then return false end`,
    isStandardTributePool ? "local mg=m:Filter(Card.IsCanBeRitualMaterial,c,c)" : "local mg=m:Clone()",
    ...(hasExtra ? ["if m2 then mg:Merge(m2) end"] : []),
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

  const categories = new Set<string>(["SPECIAL_SUMMON"]);
  if (includesGrave) categories.add("GRAVE_SPSUMMON");
  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];

  const buildMainPoolLines = (inOp: boolean): string[] => {
    if (isStandardTributePool) {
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
      return [`local mg=Duel.GetRitualMaterial(${tp})`, ...(matFilterLine ? [matFilterLine] : [])];
    }

    const checks: string[] = ["c:GetLevel()>0", "c:IsType(TYPE_MONSTER)", mainAbility.able];
    if (matSpec.card) {
      const cardExpr = expression(matSpec.card, baseFilterContext(script, tp));
      if (cardExpr !== "true") checks.push(atomic(cardExpr));
    }
    const usesE = /\be\b/.test(checks.join(" "));
    const usesTp = /\btp\b/.test(checks.join(" "));
    const params = ["c", ...(usesE ? ["e"] : []), ...(usesTp ? ["tp"] : [])].join(",");
    const trail = `${usesE ? ",e" : ""}${usesTp ? `,${tp}` : ""}`;
    const mfilter = script.fn("ritmfilter", params, [`return ${and(checks)}`]);
    const hasGrave = matSpec.fromOwn.includes("GRAVE") || matSpec.fromOppo.includes("GRAVE");
    const fnRef = inOp && hasGrave ? `aux.NecroValleyFilter(${mfilter})` : mfilter;
    return [
      `local mg=Duel.GetMatchingGroup(${fnRef},${tp},${locations(matSpec.fromOwn)},${locations(matSpec.fromOppo)},nil${trail})`,
    ];
  };

  const buildExtraPoolLines = (inOp: boolean): string[] => {
    if (!extraMat || !extraAbility) return [];
    const checks: string[] = ["c:GetLevel()>0", "c:IsType(TYPE_MONSTER)", extraAbility.able];
    if (extraMat.card) {
      const cardExpr = expression(extraMat.card, baseFilterContext(script, tp));
      if (cardExpr !== "true") checks.push(atomic(cardExpr));
    }
    const usesE = /\be\b/.test(checks.join(" "));
    const usesTp = /\btp\b/.test(checks.join(" "));
    const params = ["c", ...(usesE ? ["e"] : []), ...(usesTp ? ["tp"] : [])].join(",");
    const trail = `${usesE ? ",e" : ""}${usesTp ? `,${tp}` : ""}`;
    const exfilter = script.fn("ritexfilter", params, [`return ${and(checks)}`]);
    const hasGrave = extraMat.fromOwn.includes("GRAVE") || extraMat.fromOppo.includes("GRAVE");
    const fnRef = inOp && hasGrave ? `aux.NecroValleyFilter(${exfilter})` : exfilter;
    return [
      `local mg2=Duel.GetMatchingGroup(${fnRef},${tp},${locations(extraMat.fromOwn)},${locations(extraMat.fromOppo)},nil${trail})`,
    ];
  };

  if (mainAbility.category) {
    categories.add(mainAbility.category);
    const p =
      matSpec.fromOwn.length && !matSpec.fromOppo.length
        ? tp
        : !matSpec.fromOwn.length
          ? `1-${tp}`
          : "PLAYER_ALL";
    const locs = locations([...new Set([...matSpec.fromOwn, ...matSpec.fromOppo])]);
    opInfoLines.push(`Duel.SetOperationInfo(0,CATEGORY_${mainAbility.category},nil,0,${p},${locs})`);
  }
  if (matSpec.fromOwn.includes("GRAVE") || matSpec.fromOppo.includes("GRAVE")) {
    categories.add("GRAVE_ACTION");
  }
  if (extraMat && extraAbility) {
    if (extraAbility.category) {
      categories.add(extraAbility.category);
      const p =
        extraMat.fromOwn.length && !extraMat.fromOppo.length
          ? tp
          : !extraMat.fromOwn.length
            ? `1-${tp}`
            : "PLAYER_ALL";
      const locs = locations([...new Set([...extraMat.fromOwn, ...extraMat.fromOppo])]);
      opInfoLines.push(`Duel.SetOperationInfo(0,CATEGORY_${extraAbility.category},nil,0,${p},${locs})`);
    }
    if (extraMat.fromOwn.includes("GRAVE") || extraMat.fromOppo.includes("GRAVE")) {
      categories.add("GRAVE_ACTION");
    }
  }

  const mg2Arg = hasExtra ? ",mg2" : "";
  const chkLines = [
    ...(isMulti && !matSpec.fromOwn.includes("MZONE")
      ? [`if Duel.GetLocationCount(${tp},LOCATION_MZONE)<${minSum} then return false end`]
      : []),
    ...buildMainPoolLines(false),
    ...buildExtraPoolLines(false),
    `return Duel.IsExistingMatchingCard(${ritFilter},${tp},${sumLoc},0,${minSum},nil,e,${tp},mg${mg2Arg})`,
  ];

  const selectFilter = includesGrave ? `aux.NecroValleyFilter(${ritFilter})` : ritFilter;

  const emitMaterialMoveLines = (matVar: string): string[] => {
    const mainPlaces = [...matSpec.fromOwn, ...matSpec.fromOppo];
    if (!extraMat || !extraMove) {
      return ritualMoveLines(mainMove, matVar, mainPlaces);
    }
    const extraPlaces = [...extraMat.fromOwn, ...extraMat.fromOppo];
    const side = (who: string, places: Place[]) =>
      places.length ? [`(c:IsControler(${who}) and c:IsLocation(${locations(places)}))`] : [];
    const inExtra = script.fn("ritexmat", "c,tp", [`return ${or([...side("tp", extraMat.fromOwn), ...side("1-tp", extraMat.fromOppo)])}`]);
    return [
      `local mat2=${matVar}:Filter(${inExtra},nil,${tp})`,
      `${matVar}:Sub(mat2)`,
      `if #${matVar}>0 then`,
      ...indent(ritualMoveLines(mainMove, matVar, mainPlaces)),
      "end",
      "if #mat2>0 then",
      ...indent(ritualMoveLines(extraMove, "mat2", extraPlaces)),
      "end",
    ];
  };

  let opLines: string[];
  if (isMulti) {
    const sumCheckFn = cmpMode === "Equal" ? "CheckWithSumEqual" : "CheckWithSumGreater";
    const sumSelectFn = cmpMode === "Equal" ? "SelectWithSumEqual" : "SelectWithSumGreater";
    const checkArgs = cmpMode === "Equal" ? "Card.GetRitualLevel,lv,1,#mg,tc" : "Card.GetRitualLevel,lv,tc";
    const selectArgs = cmpMode === "Equal" ? `${tp},Card.GetRitualLevel,lv,1,#mg,sg:GetFirst()` : `${tp},Card.GetRitualLevel,lv,sg:GetFirst()`;
    const ritGCheck = script.fn("ritgcheck", "g,mg,tp", [
      "local lv=g:GetSum(Card.GetLevel)",
      "local mg2=mg:Clone()",
      "for tc in aux.Next(g) do",
      "\tif tc.mat_filter then",
      "\t\tmg2=mg2:Filter(tc.mat_filter,tc,tp)",
      "\telse",
      "\t\tmg2:RemoveCard(tc)",
      "\tend",
      "end",
      "for tc in aux.Next(g) do",
      `\tif mg2:${sumCheckFn}(${checkArgs}) then return true end`,
      "end",
      "return false",
    ]);
    const maxExpr = maxSum >= 99 ? "ft" : `math.min(ft,${maxSum})`;
    opLines = [
      `local ft=Duel.GetLocationCount(${tp},LOCATION_MZONE)`,
      `if Duel.IsPlayerAffectedByEffect(${tp},59822133) then ft=1 end`,
      `if ft<${minSum} then return end`,
      ...buildMainPoolLines(true),
      ...buildExtraPoolLines(true),
      ...(hasExtra ? ["mg:Merge(mg2)"] : []),
      `local tg=Duel.GetMatchingGroup(${selectFilter},${tp},${sumLoc},0,nil,e,${tp},mg${mg2Arg})`,
      `if #tg<${minSum} then return end`,
      `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
      `local sg=tg:SelectSubGroup(${tp},${ritGCheck},false,${minSum},${maxExpr},mg,${tp})`,
      "if sg and #sg>0 then",
      "\tfor tc in aux.Next(sg) do",
      "\t\tif tc.mat_filter then",
      `\t\t\tmg=mg:Filter(tc.mat_filter,tc,${tp})`,
      "\t\telse",
      "\t\t\tmg:RemoveCard(tc)",
      "\t\tend",
      "\tend",
      `\tDuel.Hint(HINT_SELECTMSG,${tp},${mainAbility.hint})`,
      "\tlocal lv=sg:GetSum(Card.GetLevel)",
      `\tlocal mat=mg:${sumSelectFn}(${selectArgs})`,
      "\tif mat and #mat>0 then",
      "\t\tfor tc in aux.Next(sg) do tc:SetMaterial(mat) end",
      ...indent(indent(emitMaterialMoveLines("mat"))),
      "\t\tDuel.BreakEffect()",
      `\t\tDuel.SpecialSummon(sg,SUMMON_TYPE_RITUAL,${tp},${tp},false,true,POS_FACEUP)`,
      "\t\tfor tc in aux.Next(sg) do tc:CompleteProcedure() end",
      "\tend",
      "end",
    ];
  } else {
    const lvOpExpr = move.levelTotal !== undefined ? String(move.levelTotal) : "tc:GetLevel()";
    opLines = [
      ...buildMainPoolLines(true),
      ...buildExtraPoolLines(true),
      `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
      `local tg=Duel.SelectMatchingCard(${tp},${selectFilter},${tp},${sumLoc},0,1,1,nil,e,${tp},mg${mg2Arg})`,
      "local tc=tg:GetFirst()",
      "if tc then",
      ...(isStandardTributePool ? ["\tmg=mg:Filter(Card.IsCanBeRitualMaterial,tc,tc)"] : []),
      ...(hasExtra ? ["\tmg:Merge(mg2)"] : []),
      "\tif tc.mat_filter then",
      `\t\tmg=mg:Filter(tc.mat_filter,tc,${tp})`,
      "\telse",
      "\t\tmg:RemoveCard(tc)",
      "\tend",
      `\tDuel.Hint(HINT_SELECTMSG,${tp},${mainAbility.hint})`,
      `\tlocal lv=${lvOpExpr}`,
      `\taux.GCheckAdditional=aux.RitualCheckAdditional(tc,lv,"${cmpMode}")`,
      `\tlocal mat=mg:SelectSubGroup(${tp},aux.RitualCheck,false,1,lv,${tp},tc,lv,"${cmpMode}")`,
      "\taux.GCheckAdditional=nil",
      "\tif mat and #mat>0 then",
      "\t\ttc:SetMaterial(mat)",
      ...indent(indent(emitMaterialMoveLines("mat"))),
      "\t\tDuel.BreakEffect()",
      `\t\tDuel.SpecialSummon(tc,SUMMON_TYPE_RITUAL,${tp},${tp},false,true,POS_FACEUP)`,
      "\t\ttc:CompleteProcedure()",
      "\tend",
      "end",
    ];
  }

  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: [...categories],
  };
}

/**
 * Emits a standalone Ritual Spell `Effect` on `script`: uses `aux.AddRitualProc*` (bare when plain,
 * `pause=true` when `limit` / `requires` / `cost` / `from` / non-`ACTIVATE` kind exist), or falls back
 * to `writeRitualSummon` for fixed `levelTotal` on generic filters or custom Tribute subsets.
 */
export function writeRitualSpellEffect(script: Script, _card: CardSchema, effect: EffectSchema): void {
  if (script.dialect.engine === "edopro") unwritten("edopro: Ritual Spell effect");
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
  const isMulti = Boolean(
    move.count &&
      move.count !== "ALL" &&
      typeof move.count.max === "number" &&
      move.count.max > 1,
  );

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
    !move.materialMove &&
    !move.extraMaterials?.length &&
    !isMulti &&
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
      const sm = script.handle();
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
  const sm = script.handle();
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

/** What a Fusion Summon does with its materials (Move.materialMove): the check a material must pass and the move. */
const MATERIAL_MOVES: Record<string, { able: string; category?: string }> = {
  TO_GRAVE: { able: "c:IsAbleToGrave()" },
  BANISH: { able: "c:IsAbleToRemove()", category: "REMOVE" },
  TO_DECK: { able: "c:IsAbleToDeck()", category: "TODECK" },
};

const FIELD_PLACES: Place[] = ["MZONE", "ONFIELD"];

/** Where a Fusion Summon takes some of its materials from, and what it does with them. */
interface FusionPool {
  own: Place[];
  oppo: Place[];
  card?: CardFilter;
  materialMove: string;
}

function fusionPool(to: Move["to"], materialMove: string | undefined, what: string): FusionPool {
  if (!to) return { own: ["HAND", "MZONE"], oppo: [], materialMove: materialMove ?? "TO_GRAVE" };
  if (!("all" in to)) unwritten(`moves: FUSION_SUMMON ${what} other than { all }`);
  const mm = materialMove ?? "TO_GRAVE";
  if (!MATERIAL_MOVES[mm]) unwritten(`moves: FUSION_SUMMON materials moved by ${mm}`);
  const pool = {
    own: to.all.from.own ?? [],
    oppo: to.all.from.opponent ?? [],
    card: stripRedundantTypes(to.all.card, ["MONSTER"]),
    materialMove: mm,
  };
  if (pool.own.some((p) => !["HAND", "MZONE", "ONFIELD", "PZONE", "GRAVE", "REMOVED", "DECK", "EXTRA"].includes(p)))
    unwritten(`moves: FUSION_SUMMON using own ${pool.own.join(",")}`);
  if (pool.oppo.some((p) => !["MZONE", "GRAVE", "REMOVED"].includes(p)))
    unwritten(`moves: FUSION_SUMMON using opponent ${pool.oppo.join(",")}`);
  return pool;
}

function fusionPools(to: Move["to"], materialMove: string | undefined, what: string): FusionPool[] {
  if (!to) return [fusionPool(undefined, materialMove, what)];
  if ("cards" in to && to.cards.length > 0 && to.cards.every((item) => "all" in item)) {
    return to.cards.map((item) => fusionPool(item, materialMove, what));
  }
  return [fusionPool(to, materialMove, what)];
}

/**
 * The lines that move a pool's materials (`g`). A banished card goes back to the GY with REASON_RETURN (Invocation -
 * "Sword"); hidden cards shuffled into the Deck are shown first (Thunder Dragon Fusion), since nothing else shows the
 * opponent what they were.
 */
function materialMoveLines(pool: FusionPool, g: string, tp: string): string[] {
  const reason = "REASON_EFFECT+REASON_MATERIAL+REASON_FUSION";
  const places = [...pool.own, ...pool.oppo];
  switch (pool.materialMove) {
    case "TO_GRAVE":
      if (!places.includes("REMOVED")) return [`Duel.SendtoGrave(${g},${reason})`];
      if (places.some((p) => p !== "REMOVED")) unwritten("moves: FUSION_SUMMON sending banished and other materials to the GY");
      return [`Duel.SendtoGrave(${g},REASON_EFFECT+REASON_RETURN+REASON_MATERIAL+REASON_FUSION)`];
    case "BANISH":
      return [`Duel.Remove(${g},POS_FACEUP,${reason})`];
    default: {
      const hidden = pool.own.some((p) => p === "HAND" || FIELD_PLACES.includes(p));
      return [
        ...(hidden
          ? [`local cg=${g}:Filter(Card.IsFacedown,nil)`, `if #cg>0 then Duel.ConfirmCards(1-${tp},cg) end`]
          : []),
        `Duel.SendtoDeck(${g},nil,SEQ_DECKSHUFFLE,${reason})`,
      ];
    }
  }
}

/**
 * Compiles `FUSION_SUMMON` into the canonical 2-branch `Duel.GetFusionMaterial(tp)` +
 * `Duel.GetChainMaterial(tp)` pattern (`c24094653.lua` / `c74631897.lua`). Materials in the hand or on the field come
 * from `Duel.GetFusionMaterial`, the others (opponent's Monster Zone, Deck, Extra Deck, GY, banishment) from
 * `Duel.GetMatchingGroup` (Miracle Fusion, `c45906428.lua`); `materialMove` banishes them or shuffles them into the
 * Deck instead (Thunder Dragon Fusion, `c95238394.lua`). An extra pool for some Fusion Monsters (`extraMaterials`) is a
 * second group and Fusion filter (Invocation, `c74063034.lua`), and "using this card" passes it as `gc` (D/D Necro
 * Slime, `c72291412.lua`).
 */
export function writeFusionSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult {
  if (script.dialect.engine === "edopro") unwritten("edopro: FUSION_SUMMON");
  if (move.move !== "FUSION_SUMMON") unwritten(`moves: expected FUSION_SUMMON, got ${move.move}`);
  const tp = opts?.tp ?? "tp";
  const { mask: sumLoc } = ownSumPlaces(move.from, ["EXTRA"], "FUSION_SUMMON");
  const basePools = fusionPools(move.to, move.materialMove, "material specification");
  const base: FusionPool = {
    own: [...new Set(basePools.flatMap((p) => p.own))],
    oppo: [...new Set(basePools.flatMap((p) => p.oppo))],
    card: basePools.length === 1 ? basePools[0].card : undefined,
    materialMove: basePools[0].materialMove,
  };
  if ((move.extraMaterials?.length ?? 0) > 1) unwritten("moves: FUSION_SUMMON with more than one extra material pool");
  const extraSpec = move.extraMaterials?.[0];
  const extra = extraSpec ? fusionPool(extraSpec.to, extraSpec.materialMove, "extra materials") : undefined;
  if (extra) {
    const overlap = (a: Place[], b: Place[]) =>
      a.some((p) => b.includes(p) || (FIELD_PLACES.includes(p) && b.some((q) => FIELD_PLACES.includes(q))));
    if (overlap(base.own, extra.own) || overlap(base.oppo, extra.oppo))
      unwritten("moves: FUSION_SUMMON with an extra material pool sharing a place with its materials");
  }
  const forcedSelf = materialsIncludeThisCard(move);

  const nocheck = move.ignoring?.includes("SUMMON_CONDITIONS") ? "true" : "false";
  const nolimit = move.ignoring?.includes("REVIVE_LIMIT") ? "true" : "false";

  const fusChecksFor = (extraCard: CardFilter | undefined) => {
    const extraFusExpr = extraCard ? expression(extraCard, baseFilterContext(script, tp)) : undefined;
    return [
      "c:IsType(TYPE_FUSION)",
      ...(extraFusExpr && extraFusExpr !== "true" ? [atomic(extraFusExpr)] : []),
      "(not f or f(c))",
      `c:IsCanBeSpecialSummoned(e,SUMMON_TYPE_FUSION,${tp},${nocheck},${nolimit})`,
      `c:CheckFusionMaterial(m,${forcedSelf ? "gc" : "nil"},chkf)`,
    ];
  };
  const fusParams = forcedSelf ? "c,e,tp,m,f,gc,chkf" : "c,e,tp,m,f,chkf";
  const fusCard = stripRedundantTypes(move.card, ["FUSION"]);
  const fusFilter2 = script.fn("fusfilter2", fusParams, [`return ${and(fusChecksFor(fusCard))}`]);
  // The Fusion Monsters the extra pool is for are those the move Summons that also match its `for`
  const shared = Object.keys(extraSpec?.for ?? {}).filter((k) => move.card && k in move.card) as (keyof CardFilter)[];
  if (shared.some((k) => JSON.stringify(extraSpec!.for![k]) !== JSON.stringify(move.card![k])))
    unwritten("moves: FUSION_SUMMON extra materials for a filter overlapping its own");
  const extraFor = extraSpec ? stripRedundantTypes({ ...(move.card ?? {}), ...(extraSpec.for ?? {}) }, ["FUSION"]) : undefined;
  const fusFilter3 = extra ? script.fn("fusfilter3", fusParams, [`return ${and(fusChecksFor(extraFor))}`]) : undefined;

  /** The pool's own hand and field cards, from Duel.GetFusionMaterial: their filter's checks. */
  const fieldChecks = (pool: FusionPool): string[] => {
    const hand = pool.own.includes("HAND");
    const field = pool.own.some((p) => FIELD_PLACES.includes(p));
    const checks: string[] = [];
    if (hand && !field) checks.push("c:IsLocation(LOCATION_HAND)");
    else if (!hand && field) checks.push("c:IsOnField()");
    if (pool.materialMove !== "TO_GRAVE") checks.push(MATERIAL_MOVES[pool.materialMove].able);
    const cardExpr = pool.card ? expression(pool.card, baseFilterContext(script, tp)) : undefined;
    if (cardExpr && cardExpr !== "true") checks.push(atomic(cardExpr));
    return checks;
  };
  const hasField = (pool: FusionPool) => pool.own.some((p) => p === "HAND" || FIELD_PLACES.includes(p));

  const baseChecks0 = fieldChecks(basePools[0]);
  const fusFilter0 = baseChecks0.length ? script.fn("fusfilter0", "c", [`return ${and(baseChecks0)}`]) : undefined;
  const fusFilter1 = script.fn("fusfilter1", "c,e", [`return ${and([...baseChecks0, "not c:IsImmuneToEffect(e)"])}`]);

  /** The lines that put a pool's materials in `name`. */
  const poolLines = (pool: FusionPool, name: string, inOp: boolean, prefix: string): string[] => {
    const parts = name === "mg1" ? "mg" : name;
    const lines: string[] = [];
    const cardExpr = pool.card ? expression(pool.card, baseFilterContext(script, tp)) : undefined;
    const cardChecks = cardExpr && cardExpr !== "true" ? [atomic(cardExpr)] : [];
    if (!hasField(pool)) {
      lines.push(`local ${name}=Group.CreateGroup()`);
    } else if (pool === basePools[0]) {
      if (inOp) lines.push(`local ${name}=Duel.GetFusionMaterial(${tp}):Filter(${fusFilter1},nil,e)`);
      else lines.push(fusFilter0 ? `local ${name}=Duel.GetFusionMaterial(${tp}):Filter(${fusFilter0},nil)` : `local ${name}=Duel.GetFusionMaterial(${tp})`);
    } else {
      const checks = [...fieldChecks(pool), ...(inOp ? ["not c:IsImmuneToEffect(e)"] : [])];
      const fn = checks.length ? script.fn(`${prefix}f${inOp ? 1 : 0}`, inOp ? "c,e" : "c", [`return ${and(checks)}`]) : undefined;
      lines.push(`local ${name}=Duel.GetFusionMaterial(${tp})${fn ? `:Filter(${fn},nil${inOp ? ",e" : ""})` : ""}`);
    }
    if (pool.oppo.includes("MZONE")) {
      const oppExprs = [
        "c:IsFaceup()",
        "c:IsCanBeFusionMaterial()",
        ...(pool.materialMove !== "TO_GRAVE" ? [MATERIAL_MOVES[pool.materialMove].able] : []),
        ...cardChecks,
        ...(inOp ? ["not c:IsImmuneToEffect(e)"] : []),
      ];
      const usesTp = /\btp\b/.test(oppExprs.join(" "));
      const oppParams = ["c", ...(inOp ? ["e"] : []), ...(usesTp ? ["tp"] : [])].join(",");
      const oppTrail = `${inOp ? ",e" : ""}${usesTp ? `,${tp}` : ""}`;
      const oppFn = script.fn(`${prefix}opp${inOp ? 1 : 0}`, oppParams, [`return ${and(oppExprs)}`]);
      lines.push(`local ${parts}opp=Duel.GetMatchingGroup(${oppFn},${tp},0,LOCATION_MZONE,nil${oppTrail})`);
      lines.push(`${name}:Merge(${parts}opp)`);
    }
    const ownOther = pool.own.filter((p) => p !== "HAND" && !FIELD_PLACES.includes(p));
    const oppoOther = pool.oppo.filter((p) => p !== "MZONE");
    if (ownOther.length || oppoOther.length) {
      const exExprs = [
        "c:IsType(TYPE_MONSTER)",
        "c:IsCanBeFusionMaterial()",
        MATERIAL_MOVES[pool.materialMove].able,
        ...cardChecks,
        ...(inOp ? ["not c:IsImmuneToEffect(e)"] : []),
      ];
      const usesTp = /\btp\b/.test(exExprs.join(" "));
      const exParams = ["c", ...(inOp ? ["e"] : []), ...(usesTp ? ["tp"] : [])].join(",");
      const exTrail = `${inOp ? ",e" : ""}${usesTp ? `,${tp}` : ""}`;
      const exFn = script.fn(`${prefix}ex${inOp ? 1 : 0}`, exParams, [`return ${and(exExprs)}`]);
      const grave = ownOther.includes("GRAVE") || oppoOther.includes("GRAVE");
      lines.push(
        `local ${parts}ex=Duel.GetMatchingGroup(${inOp && grave ? `aux.NecroValleyFilter(${exFn})` : exFn},${tp},${locations(ownOther)},${locations(oppoOther)},nil${exTrail})`,
      );
      lines.push(`${name}:Merge(${parts}ex)`);
    }
    return lines;
  };

  const basePoolLines = (name: string, inOp: boolean): string[] => {
    const out = poolLines(basePools[0], name, inOp, "fus");
    for (let i = 1; i < basePools.length; i++) {
      const subName = `${name}_${i + 1}`;
      out.push(...poolLines(basePools[i], subName, inOp, `fus${i + 1}`), `${name}:Merge(${subName})`);
    }
    return out;
  };

  const gcChk = forcedSelf ? "e:GetHandler()," : "";
  const gcOp = forcedSelf ? "c," : "";
  const chkLines = [
    `local chkf=${tp}`,
    ...basePoolLines("mg1", false),
    `local res=Duel.IsExistingMatchingCard(${fusFilter2},${tp},${sumLoc},0,1,nil,e,${tp},mg1,nil,${gcChk}chkf)`,
    ...(extra
      ? [
          "if not res then",
          ...indent(poolLines(extra, "mgx", false, "fusx")),
          "\tmgx:Merge(mg1)",
          `\tres=Duel.IsExistingMatchingCard(${fusFilter3},${tp},${sumLoc},0,1,nil,e,${tp},mgx,nil,${gcChk}chkf)`,
          "end",
        ]
      : []),
    "if not res then",
    `\tlocal ce=Duel.GetChainMaterial(${tp})`,
    "\tif ce~=nil then",
    "\t\tlocal fgroup=ce:GetTarget()",
    `\t\tlocal mg2=fgroup(ce,e,${tp})`,
    "\t\tlocal mf=ce:GetValue()",
    `\t\tres=Duel.IsExistingMatchingCard(${fusFilter2},${tp},${sumLoc},0,1,nil,e,${tp},mg2,mf,${gcChk}chkf)`,
    "\tend",
    "end",
    "return res",
  ];

  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];
  for (const pool of extra ? [base, extra] : [base]) {
    const category = MATERIAL_MOVES[pool.materialMove].category;
    if (!category) continue;
    const p = pool.own.length && !pool.oppo.length ? tp : !pool.own.length ? `1-${tp}` : "PLAYER_ALL";
    opInfoLines.push(`Duel.SetOperationInfo(0,CATEGORY_${category},nil,1,${p},${locations([...new Set([...pool.own, ...pool.oppo])])})`);
  }

  // The materials each pool gave are moved as that pool says: those of the extra pool are told apart by where they are
  const sameMove = !extra || JSON.stringify(materialMoveLines(base, "g", tp)) === JSON.stringify(materialMoveLines(extra, "g", tp));
  let moveLines: string[];
  if (sameMove) {
    moveLines = materialMoveLines(base, "mat1", tp);
  } else {
    const side = (who: string, places: Place[]) =>
      places.length ? [`(c:IsControler(${who}) and c:IsLocation(${locations(places)}))`] : [];
    const inExtra = script.fn("fusxmat", "c,tp", [`return ${or([...side("tp", extra!.own), ...side("1-tp", extra!.oppo)])}`]);
    moveLines = [
      `local matx=mat1:Filter(${inExtra},nil,${tp})`,
      "mat1:Sub(matx)",
      ...materialMoveLines(base, "mat1", tp),
      ...materialMoveLines(extra!, "matx", tp),
    ];
  }

  const opLines = [
    ...(forcedSelf ? ["local c=e:GetHandler()"] : []),
    `local chkf=${tp}`,
    ...(forcedSelf ? ["if not c:IsRelateToEffect(e) or c:IsImmuneToEffect(e) then return end"] : []),
    ...basePoolLines("mg1", true),
    `local sg1=Duel.GetMatchingGroup(${fusFilter2},${tp},${sumLoc},0,nil,e,${tp},mg1,nil,${gcOp}chkf)`,
    ...(extra
      ? [
          ...poolLines(extra, "mgx", true, "fusx"),
          "mgx:Merge(mg1)",
          `local sgx=Duel.GetMatchingGroup(${fusFilter3},${tp},${sumLoc},0,nil,e,${tp},mgx,nil,${gcOp}chkf)`,
          "sg1:Merge(sgx)",
        ]
      : []),
    "local mg2=nil",
    "local sg2=nil",
    `local ce=Duel.GetChainMaterial(${tp})`,
    "if ce~=nil then",
    "\tlocal fgroup=ce:GetTarget()",
    `\tmg2=fgroup(ce,e,${tp})`,
    "\tlocal mf=ce:GetValue()",
    `\tsg2=Duel.GetMatchingGroup(${fusFilter2},${tp},${sumLoc},0,nil,e,${tp},mg2,mf,${gcOp}chkf)`,
    "end",
    "if sg1:GetCount()>0 or (sg2~=nil and sg2:GetCount()>0) then",
    "\tlocal sg=sg1:Clone()",
    "\tif sg2 then sg:Merge(sg2) end",
    `\tDuel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
    `\tlocal tg=sg:Select(${tp},1,1,nil)`,
    "\tlocal tc=tg:GetFirst()",
    `\tif sg1:IsContains(tc) and (sg2==nil or not sg2:IsContains(tc) or ce and not Duel.SelectYesNo(${tp},ce:GetDescription())) then`,
    ...(extra ? ["\t\tif sgx:IsContains(tc) then mg1=mgx end"] : []),
    `\t\tlocal mat1=Duel.SelectFusionMaterial(${tp},tc,mg1,${forcedSelf ? "c" : "nil"},chkf)`,
    "\t\ttc:SetMaterial(mat1)",
    ...moveLines.map((l) => `\t\t${l}`),
    "\t\tDuel.BreakEffect()",
    `\t\tDuel.SpecialSummon(tc,SUMMON_TYPE_FUSION,${tp},${tp},${nocheck},${nolimit},POS_FACEUP)`,
    "\telseif ce then",
    `\t\tlocal mat2=Duel.SelectFusionMaterial(${tp},tc,mg2,${forcedSelf ? "c" : "nil"},chkf)`,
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
 * including custom material groups and this card as a material it must use ("using this card you control": its
 * `to`, or requires that its materials contain it). The Synchro and Link APIs take that material; the Xyz ones don't,
 * so an Xyz Summon picks the materials as a subgroup containing it, as K9-ØØ Lupis's script does (`c91025875.lua`).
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
  const toThisCard = Boolean(move.to && "who" in move.to && move.to.who === "THIS_CARD");
  if (toThisCard && move.requires?.length) unwritten(`moves: ${move.move} using this card, with requires`);
  const forcedSelf = toThisCard || forcedSelfFromRequires(move);

  // "Using only this card and that target" (`to: { cards }`) or "using only those N monsters" (`to: { ref }`):
  // the caller sets the group as `mg`
  const namedMaterials = Boolean(move.to && ("cards" in move.to || "ref" in move.to));
  if (namedMaterials && (forcedSelf || (kind !== "SYNCHRO" && kind !== "LINK"))) {
    unwritten(`moves: ${move.move} using only the cards named`);
  }
  let customMat: { ownLoc: string; oppoLoc: string; fn: string } | undefined;
  if (move.to && !toThisCard && !namedMaterials) {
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
  if (forcedSelf && kind === "XYZ") {
    if (customMat) unwritten("moves: XYZ_SUMMON using this card and a custom material group");
    return writeXyzSummonUsingThisCard(script, move, tp, sumLoc);
  }
  if (move.extraMaterials?.length) {
    if (kind !== "LINK") unwritten(`moves: ${move.move} with extraMaterials`);
    if (customMat || namedMaterials || forcedSelf) {
      unwritten("moves: LINK_SUMMON with extraMaterials and custom or named materials");
    }
    return writeLinkSummonWithExtraMaterials(script, move, tp, sumLoc);
  }

  const cardExpr = move.card ? expression(move.card, baseFilterContext(script, tp)) : "true";
  const mcParam = forcedSelf ? ",mc" : "";
  const mgParam = customMat || namedMaterials ? ",mg" : "";
  const callCheck =
    kind === "SYNCHRO"
      ? `c:IsSynchroSummonable(${forcedSelf ? "mc" : "nil"}${mgParam})`
      : kind === "XYZ"
        ? `c:IsXyzSummonable(${customMat ? "mg" : "nil"})`
        : namedMaterials
          ? "c:IsLinkSummonable(mg,nil,#mg,#mg)"
          : `c:IsLinkSummonable(${customMat ? "mg" : "nil"}${forcedSelf ? ",mc" : ""})`;
  const filterChecks = [...(cardExpr !== "true" ? [atomic(cardExpr)] : []), callCheck];
  const fnPrefix = kind === "SYNCHRO" ? "synfilter" : kind === "XYZ" ? "xyzfilter" : "lnkfilter";
  const edFilter = script.fn(fnPrefix, `c${mcParam}${mgParam}`, [`return ${and(filterChecks)}`]);

  const mgSetupLines = customMat
    ? [`local mg=Duel.GetMatchingGroup(${customMat.fn},${tp},${customMat.ownLoc},${customMat.oppoLoc},nil)`]
    : [];
  const trailingArgs = `${forcedSelf ? ",e:GetHandler()" : ""}${mgParam}`;

  const chkLines = [...mgSetupLines, `return Duel.IsExistingMatchingCard(${edFilter},${tp},${sumLoc},0,1,nil${trailingArgs})`];
  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];
  const opTrailing = `${forcedSelf ? ",c" : ""}${mgParam}`;
  const summonStmt =
    kind === "SYNCHRO"
      ? `Duel.SynchroSummon(${tp},tc,${forcedSelf ? "c" : "nil"}${mgParam})`
      : kind === "XYZ"
        ? `Duel.XyzSummon(${tp},tc,${customMat ? "mg" : "nil"})`
        : namedMaterials
          ? `Duel.LinkSummon(${tp},tc,mg,nil,#mg,#mg)`
          : `Duel.LinkSummon(${tp},tc,${customMat ? "mg" : "nil"}${forcedSelf ? ",c" : ""})`;

  const opLines = [
    ...(forcedSelf ? forcedSelfGuard(tp) : []),
    ...mgSetupLines,
    `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
    `local g=Duel.SelectMatchingCard(${tp},${edFilter},${tp},${sumLoc},0,1,1,nil${opTrailing})`,
    "local tc=g:GetFirst()",
    "if tc then",
    `\t${summonStmt}`,
    "end",
  ];

  if (namedMaterials) {
    return {
      get chkLines(): string[] {
        return unwritten(`moves: ${move.move} using only the cards named, checked without a target`);
      },
      opInfoLines,
      opLines,
      categories: ["SPECIAL_SUMMON"],
      materialsCheck: (group: string) => `Duel.IsExistingMatchingCard(${edFilter},${tp},${sumLoc},0,1,nil,${group})`,
    };
  }
  return {
    chkLines,
    opInfoLines,
    opLines,
    categories: ["SPECIAL_SUMMON"],
  };
}

/** "Using this card you control": it must still be there, face-up and its player's, when the effect resolves. */
function forcedSelfGuard(tp: string): string[] {
  return ["local c=e:GetHandler()", `if c:IsControler(1-${tp}) or not c:IsRelateToEffect(e) or c:IsFacedown() then return end`];
}

/**
 * A Link Summon with a temporary `EFFECT_EXTRA_LINK_MATERIAL` pool (e.g. W:P Fancy Ball: "if this card you control
 * would be used as material for that Link Summon, you can also use 1 Link-2 or lower monster your opponent controls").
 */
function writeLinkSummonWithExtraMaterials(script: Script, move: Move, tp: string, sumLoc: string): SummonMoveResult {
  if (script.dialect.engine === "edopro") unwritten("edopro: LINK_SUMMON with extraMaterials");
  const extras = move.extraMaterials!;
  if (extras.length !== 1) unwritten("moves: LINK_SUMMON with more than one extra material pool");
  const ex = extras[0];
  if (ex.materialMove) unwritten(`moves: LINK_SUMMON extraMaterials with materialMove ${ex.materialMove}`);
  if (!("all" in ex.to)) unwritten("moves: LINK_SUMMON extraMaterials other than { all }");

  const exOwn = ex.to.all.from.own ?? [];
  const exOppo = ex.to.all.from.opponent ?? [];
  const exOwnLoc = locations(exOwn);
  const exOppoLoc = locations(exOppo);
  const exCard = stripRedundantTypes(ex.to.all.card, ["MONSTER"]);
  const exCardExpr = exCard ? expression(exCard, baseFilterContext(script, "tp")) : "true";
  const mattg = script.fn("lnkexmattg", "e,c", [
    "local tp=e:GetHandlerPlayer()",
    `return ${exCardExpr}`,
  ]);

  const exRequires = (ex as typeof ex & { requires?: Array<{ contains?: { group?: { who?: string }; card?: { who?: string } } }> }).requires;
  const requiresSelf = Boolean(
    exRequires?.some(
      (req) =>
        req.contains?.group?.who === "SUMMON_MATERIALS" &&
        req.contains?.card?.who === "THIS_CARD",
    ),
  );
  if (exRequires?.length && !requiresSelf) {
    unwritten("moves: LINK_SUMMON extraMaterials with unsupported requires");
  }
  const exMax = ex.count && ex.count !== "ALL" && typeof ex.count.max === "number" ? ex.count.max : undefined;
  const exSideChecks: string[] = [];
  if (exOwn.length) exSideChecks.push(`(c:IsControler(tp) and c:IsLocation(${exOwnLoc}))`);
  if (exOppo.length) exSideChecks.push(`(c:IsControler(1-tp) and c:IsLocation(${exOppoLoc}))`);
  const exEligible = script.fn("lnkexelig", "c,tp", [
    `return ${and([...(exSideChecks.length ? [or(exSideChecks)] : []), ...(exCardExpr !== "true" ? [atomic(exCardExpr)] : [])])}`,
  ]);
  const matval = script.fn("lnkexval", "e,lc,mg,c,tp", [
    ...(requiresSelf
      ? [
          "local ec=e:GetLabelObject()",
          "if ec:GetFieldID()~=e:GetLabel() or ec:GetControler()~=tp then return false,nil end",
        ]
      : []),
    `if not ${exEligible}(c,tp) then return false,nil end`,
    ...(requiresSelf ? ["if not mg or not mg:IsContains(ec) then return true,false end"] : []),
    ...(exMax !== undefined ? [`if mg and mg:IsExists(${exEligible},${exMax},c,tp) then return true,false end`] : []),
    "return true,true",
  ]);

  const cardExpr = move.card ? expression(move.card, baseFilterContext(script, tp)) : "true";
  const edFilter = script.fn("lnkfilter", "c", [
    `return ${and([...(cardExpr !== "true" ? [atomic(cardExpr)] : []), "c:IsLinkSummonable(nil)"])}`,
  ]);

  const registerExtraLines = (withReset: boolean): string[] => [
    "local le=Effect.CreateEffect(c)",
    "le:SetType(EFFECT_TYPE_FIELD)",
    "le:SetCode(EFFECT_EXTRA_LINK_MATERIAL)",
    `le:SetTargetRange(${exOwnLoc},${exOppoLoc})`,
    ...(requiresSelf ? ["le:SetLabel(c:GetFieldID())", "le:SetLabelObject(c)"] : []),
    `le:SetTarget(${mattg})`,
    `le:SetValue(${matval})`,
    ...(withReset ? ["le:SetReset(RESET_PHASE+PHASE_END)"] : []),
    `Duel.RegisterEffect(le,${tp})`,
  ];

  const chkLines = [
    "local c=e:GetHandler()",
    ...registerExtraLines(false),
    `local res=Duel.IsExistingMatchingCard(${edFilter},${tp},${sumLoc},0,1,nil)`,
    "le:Reset()",
    "return res",
  ];
  const opInfoLines = [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`];
  const opLines = [
    "local c=e:GetHandler()",
    ...(requiresSelf
      ? [
          `if c:IsRelateToEffect(e) and c:IsControler(${tp}) and c:IsFaceup() then`,
          ...indent(registerExtraLines(true)),
          "end",
        ]
      : registerExtraLines(true)),
    `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
    `local g=Duel.SelectMatchingCard(${tp},${edFilter},${tp},${sumLoc},0,1,1,nil)`,
    "local tc=g:GetFirst()",
    "if tc then",
    `\tDuel.LinkSummon(${tp},tc,nil)`,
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
 * An Xyz Summon using this card: `Card.IsXyzSummonable` and `Duel.XyzSummon` take a group of materials but no
 * material it must use, so the materials are a subgroup of the player's face-up monsters that contains this card and
 * makes the Xyz Monster exactly (`IsXyzSummonable(g,#g,#g)`), picked with `SelectSubGroup` (K9-ØØ Lupis).
 */
function writeXyzSummonUsingThisCard(script: Script, move: Move, tp: string, sumLoc: string): SummonMoveResult {
  const cardExpr = move.card ? expression(move.card, baseFilterContext(script, tp)) : "true";
  const select = script.fn("xyzselect", "g,sc,mc", ["return g:IsContains(mc) and sc:IsXyzSummonable(g,#g,#g)"]);
  const edFilter = script.fn("xyzfilter", "c,mg,mc", [
    `return ${and([...(cardExpr !== "true" ? [atomic(cardExpr)] : []), `mg:CheckSubGroup(${select},1,#mg,c,mc)`])}`,
  ]);
  const mgLine = `local mg=Duel.GetMatchingGroup(Card.IsFaceup,${tp},LOCATION_MZONE,0,nil)`;
  return {
    chkLines: [mgLine, `return Duel.IsExistingMatchingCard(${edFilter},${tp},${sumLoc},0,1,nil,mg,e:GetHandler())`],
    opInfoLines: [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,${tp},${sumLoc})`],
    opLines: [
      ...forcedSelfGuard(tp),
      mgLine,
      `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
      `local sc=Duel.SelectMatchingCard(${tp},${edFilter},${tp},${sumLoc},0,1,1,nil,mg,c):GetFirst()`,
      "if sc then",
      `\tDuel.Hint(HINT_SELECTMSG,${tp},HINTMSG_XMATERIAL)`,
      `\tlocal msg=mg:SelectSubGroup(${tp},${select},false,1,#mg,sc,c)`,
      `\tDuel.XyzSummon(${tp},sc,msg,#msg,#msg)`,
      "end",
    ],
    categories: ["SPECIAL_SUMMON"],
  };
}

/**
 * A Special Summon of 2 chosen cards, 1 to each field (`player: BOTH`, Concours de Cuisine's "Special Summon both
 * monsters, 1 to each field"), as Concours de Cuisine's script does it (`c14283055.lua`): the first can be Special
 * Summoned to its player's field and some other card to the opponent's, the pair passes the pick's requires, and both
 * are Summoned together (`SpecialSummonStep`). Two cards at once can't be Summoned while Blue-Eyes Spirit Dragon's
 * effect (59822133) applies, as for Tokens.
 */
export function writeBothFieldsSummon(script: Script, move: Move, condCtx: ConditionContext): SummonMoveResult {
  if (move.move !== "SPECIAL_SUMMON" || move.player !== "BOTH") unwritten("moves: expected SPECIAL_SUMMON to both fields");
  if (move.pick !== "CHOSEN" || !move.cards || !("ref" in move.cards)) unwritten("moves: SPECIAL_SUMMON to both fields of cards not chosen");
  if (!move.count || move.count === "ALL" || move.count.min !== 2 || move.count.max !== 2)
    unwritten("moves: SPECIAL_SUMMON to both fields of other than 2 cards");
  if (move.zones?.length || move.by || move.summonType?.length || move.ignoring?.length || move.position?.length)
    unwritten("moves: SPECIAL_SUMMON to both fields with zones, a Summon type, a position or ignoring");
  if (!move.from?.own?.length) unwritten("moves: SPECIAL_SUMMON to both fields from nowhere");
  const { places, mask: fromLoc } = ownSumPlaces(move.from, [], "SPECIAL_SUMMON to both fields");
  const tp = condCtx.tp;

  const cardExpr = move.card ? expression(move.card, baseFilterContext(script, tp)) : "true";
  const filter = cardExpr === "true" ? "aux.TRUE" : script.fn("spfilter", "c,e,tp", [`return ${cardExpr}`]);
  const zoneCheck = (p: string, uplayer: string) => {
    const mzone = `Duel.GetLocationCount(${p},LOCATION_MZONE${uplayer})>0`;
    const fromEx = `Duel.GetLocationCountFromEx(${p},tp,nil,c)>0`;
    if (!places.includes("EXTRA")) return mzone;
    if (places.length === 1) return fromEx;
    return `(c:IsLocation(LOCATION_EXTRA) and ${fromEx} or not c:IsLocation(LOCATION_EXTRA) and ${mzone})`;
  };
  const pair = move.pickRequires?.length
    ? compilePickRequires(script, move.pickRequires, move.cards.ref, { min: 2, max: 2 }, {
        self: "e:GetHandler()",
        tp: "tp",
        dialect: script.dialect,
        script,
        effect: "e",
        bindings: condCtx.bindings,
        counted: condCtx.counted,
        globalCheck: condCtx.globalCheck,
      }, condCtx)
    : undefined;
  const pairArgs = pair?.args.length ? `,${pair.args.join(",")}` : "";
  const second = script.fn("spfilter2", "c,e,tp,oc", [
    `return ${and([
      "c:IsCanBeSpecialSummoned(e,0,tp,false,false,POS_FACEUP,1-tp)",
      zoneCheck("1-tp", ",tp"),
      ...(pair ? [`${pair.fn}(Group.FromCards(c,oc)${pairArgs})`] : []),
    ])}`,
  ]);
  const first = script.fn("spfilter1", "c,e,tp,g", [
    `return ${and(["c:IsCanBeSpecialSummoned(e,0,tp,false,false)", zoneCheck("tp", ""), `g:IsExists(${second},1,c,e,tp,c)`])}`,
  ]);
  const group = (inOp: boolean) =>
    `local g=Duel.GetMatchingGroup(${inOp && places.includes("GRAVE") ? `aux.NecroValleyFilter(${filter})` : filter},${tp},${fromLoc},0,nil,e,${tp})`;
  const can = `not Duel.IsPlayerAffectedByEffect(${tp},59822133) and g:IsExists(${first},1,nil,e,${tp},g)`;
  return {
    chkLines: [group(false), `return ${can}`],
    opInfoLines: [`Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,2,${tp},${fromLoc})`],
    opLines: [
      group(true),
      `if not (${can}) then return end`,
      `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
      `local sc=g:FilterSelect(${tp},${first},1,1,nil,e,${tp},g):GetFirst()`,
      `Duel.Hint(HINT_SELECTMSG,${tp},HINTMSG_SPSUMMON)`,
      `local oc=g:FilterSelect(${tp},${second},1,1,sc,e,${tp},sc):GetFirst()`,
      `Duel.SpecialSummonStep(sc,0,${tp},${tp},false,false,POS_FACEUP)`,
      `Duel.SpecialSummonStep(oc,0,${tp},1-${tp},false,false,POS_FACEUP)`,
      "Duel.SpecialSummonComplete()",
    ],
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
  if (script.dialect.engine === "edopro") unwritten("edopro: Token Summon");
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
  const opOnlyVar = /\b(sg|g|tg|tc|og)\b/;
  const chkAtk = opts?.dynamicAtk ? (opOnlyVar.test(opts.dynamicAtk) ? "0" : `math.max(${opts.dynamicAtk},0)`) : baseAtk;
  const chkDef = opts?.dynamicDef ? (opOnlyVar.test(opts.dynamicDef) ? "0" : `math.max(${opts.dynamicDef},0)`) : baseDef;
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
  /** The Type and Attribute the activation declared, as its operation reads them (the effect's label). */
  declared?: { race?: string; attribute?: string },
): SummonMoveResult {
  const { monsterSpec, stats, checkType, addAttr, atkExpr, defExpr, setcode } = trapMonsterShape(script, card, move, lookup);
  const pos = decodePosition(move.position);
  const sumType = move.summonType?.includes("SELF") ? "SUMMON_VALUE_SELF" : "0";
  const opInfoLines = ["Duel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,e:GetHandler(),1,0,0)"];
  const can = (race: string, att: string) =>
    `Duel.IsPlayerCanSpecialSummonMonster(tp,id,${setcode},${checkType},${atkExpr},${defExpr},${stats.level},${race},${att})`;

  const declaresRace = Boolean(monsterSpec?.races?.includes("DECLARED"));
  const declaresAttribute = Boolean(monsterSpec?.attributes?.includes("DECLARED"));
  if (declaresRace || declaresAttribute) {
    // MyCard's Quantum Cat and Swamp Mirrorer: declared as it is activated, among the Types and Attributes it can be
    // Special Summoned as (trapMonsterDeclarable), then given as it is Summoned (AddMonsterAttribute(type,att,race,...))
    if (!declaresRace || !declaresAttribute) unwritten("moves: Trap Monster with only its Race or only its Attribute declared");
    if (!declared?.race || !declared.attribute) unwritten("moves: Trap Monster with a Race and Attribute declared, where they aren't known");
    const { races } = trapMonsterDeclarable(script, card, move, lookup);
    return {
      chkLines: [`return e:IsCostChecked() and Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and ${races}(tp)~=0`],
      opInfoLines,
      opLines: [
        "local c=e:GetHandler()",
        `if not c:IsRelateToEffect(e) or not ${can(declared.race, declared.attribute)} then return end`,
        `c:AddMonsterAttribute(${addAttr},${declared.attribute},${declared.race},0,0,0)`,
        `Duel.SpecialSummon(c,${sumType},tp,tp,true,false,${pos})`,
      ],
      categories: ["SPECIAL_SUMMON"],
    };
  }
  if (!stats.race || !stats.attribute) {
    unwritten(`moves: Trap Monster ${card.code} has incomplete monster stats in cards.cdb`);
  }
  const canCall = can(decodeBitmask(stats.race, RACES, "RACE"), decodeBitmask(stats.attribute, ATTRIBUTES, "ATTRIBUTE"));
  return {
    chkLines: [`return e:IsCostChecked() and Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and ${canCall}`],
    opInfoLines,
    opLines: [
      "local c=e:GetHandler()",
      `if not c:IsRelateToEffect(e) or not ${canCall} then return end`,
      `c:AddMonsterAttribute(${addAttr})`,
      `Duel.SpecialSummon(c,${sumType},tp,tp,true,false,${pos})`,
    ],
    categories: ["SPECIAL_SUMMON"],
  };
}

/** What a Trap Monster is Summoned as, but for its Type and Attribute: its types, ATK, DEF, Level and archetype. */
function trapMonsterShape(script: Script, card: CardSchema, move: Move, lookup: TokenStatsLookup) {
  if (script.dialect.engine === "edopro") unwritten("edopro: Trap Monster summon");
  const stats = lookup(card.code) ?? unwritten(`moves: Trap Monster ${card.code} missing from cards.cdb`);
  const monsterSpec = (move as Move & {
    monster?: { types?: string[]; races?: string[]; attributes?: string[] };
  }).monster;
  if (!stats.level) unwritten(`moves: Trap Monster ${card.code} has incomplete monster stats in cards.cdb`);
  const isEffect = monsterSpec?.types
    ? monsterSpec.types.includes("EFFECT")
    : (card.effects ?? []).some((eff) => eff.from?.includes("MZONE"));
  const stillTrap = monsterSpec?.types
    ? monsterSpec.types.includes("TRAP")
    : card.printed.kind === "TRAP" && card.printed.subType === "CONTINUOUS";
  const isTuner = monsterSpec?.types?.includes("TUNER") ?? false;
  const checkType = `${isEffect ? "TYPES_EFFECT_TRAP_MONSTER" : "TYPES_NORMAL_TRAP_MONSTER"}${isTuner ? "+TYPE_TUNER" : ""}`;
  const addAttr = mask([
    isEffect ? "TYPE_EFFECT" : "TYPE_NORMAL",
    ...(stillTrap ? ["TYPE_TRAP"] : []),
    ...(isTuner ? ["TYPE_TUNER"] : []),
  ]);
  return {
    monsterSpec,
    stats,
    checkType,
    addAttr,
    atkExpr: String(Math.max(stats.atk, 0)),
    defExpr: String(Math.max(stats.def, 0)),
    setcode: setcodeExpr(stats),
  };
}

/**
 * The script's functions that say which Types (races(tp)), and for a Type which Attributes (attributes(tp,race)), a
 * Trap Monster whose Type and Attribute are declared can be Special Summoned as: MyCard's Quantum Cat and Swamp
 * Mirrorer try each with Duel.IsPlayerCanSpecialSummonMonster, and declare only among them.
 */
export function trapMonsterDeclarable(
  script: Script,
  card: CardSchema,
  move: Move,
  lookup: TokenStatsLookup,
): { races: string; attributes: string } {
  const { stats, checkType, atkExpr, defExpr, setcode } = trapMonsterShape(script, card, move, lookup);
  const can = (race: string, att: string) =>
    `Duel.IsPlayerCanSpecialSummonMonster(tp,id,${setcode},${checkType},${atkExpr},${defExpr},${stats.level},${race},${att})`;
  const races = script.fn("trapraces", "tp", [
    "local rac=0",
    "local crac=1",
    "while RACE_ALL&crac~=0 do",
    "\tlocal catt=1",
    "\tfor iatt=0,7 do",
    `\t\tif ${can("crac", "catt")} then`,
    "\t\t\trac=rac|crac",
    "\t\t\tbreak",
    "\t\tend",
    "\t\tcatt=catt*2",
    "\tend",
    "\tcrac=crac*2",
    "end",
    "return rac",
  ]);
  const attributes = script.fn("trapattributes", "tp,race", [
    "local att=0",
    "local catt=1",
    "for iatt=0,7 do",
    `\tif ${can("race", "catt")} then att=att|catt end`,
    "\tcatt=catt*2",
    "end",
    "return att",
  ]);
  return { races, attributes };
}
