import type { CardFilter, CardSchema, ExtraMaterials, Material, Move, Place, SummonMethod } from "../../../lib/cardSchema.js";
import { conditions } from "./conditions.js";
import type { FusionGroupRelation } from "./dialect.js";
import { and, mask, Script, unwritten } from "./emit.js";
import { expression, isAny } from "./filters.js";
import { constant, EXTRA_DECK_FRAMES, locations } from "./tables.js";

/**
 * Each way the card is Summoned that needs a script: Extra Deck procedures, Contact Fusions, EFFECT_SPSUMMON_PROC,
 * custom Normal/Tribute Summon procedures, and extra Tribute sources. Engine-specific procedure calls and selection
 * idioms are delegated to `script.dialect`. What can't be written yet stops the card.
 */
export function writeSummons(script: Script, card: CardSchema) {
  const summons = card.summons ?? [];
  const normal = rulesNormalSummon(card);
  const xyzSummons = summons.filter((s) => s.method === "XYZ");
  let wroteXyz = false;
  const isExtraPendulum =
    card.printed.kind === "MONSTER" &&
    (card.printed.abilities?.includes("PENDULUM") ?? false) &&
    EXTRA_DECK_FRAMES.includes(card.printed.frame);

  for (const summon of summons) {
    if (summon.unread?.length) unwritten(`summons: something not read in a ${summon.method} Summon`);
    switch (summon.method) {
      case "NORMAL":
      case "TRIBUTE":
        writeNormalOrTribute(script, summon, card, normal);
        break;
      case "RITUAL":
        if (!sameSummon(summon, { method: "RITUAL", from: ["HAND"] })) unwritten("summons: a Ritual Summon of its own");
        break;
      case "PENDULUM": {
        const expected: SummonMethod = { method: "PENDULUM", from: isExtraPendulum ? ["EXTRA"] : ["HAND", "EXTRA"] };
        if (!sameSummon(summon, expected)) unwritten("summons: a Pendulum Summon from elsewhere than expected");
        break;
      }
      case "FUSION":
        writeFusion(script, summon);
        break;
      case "SYNCHRO":
        writeSynchro(script, summon);
        break;
      case "XYZ":
        if (!wroteXyz) {
          wroteXyz = true;
          writeXyzGroup(script, xyzSummons);
        }
        break;
      case "LINK":
        writeLink(script, summon);
        break;
      case "PROCEDURE":
        writeProcedure(script, summon, card);
        break;
      default:
        unwritten("summons: a Summon with no method");
    }
  }
}

/**
 * The Normal Summon the rules give a Main Deck monster by its Level (monsters-are-normal-summoned-by-level): with no
 * Tribute at Level 4 or lower, 1 at Level 5 or 6, 2 at 7 or higher. None for a monster that can't be Normal Summoned.
 */
function rulesNormalSummon(card: CardSchema): SummonMethod | undefined {
  const printed = card.printed;
  if (printed.kind !== "MONSTER" || card.rules.cannotNormalSummon) return undefined;
  if (EXTRA_DECK_FRAMES.includes(printed.frame) || printed.level === undefined) return undefined;
  if (printed.level <= 4) return { method: "NORMAL", from: ["HAND"] };
  const tributes = printed.level <= 6 ? 1 : 2;
  return {
    method: "TRIBUTE",
    from: ["HAND"],
    materials: [{ count: { min: tributes, max: tributes }, role: "ANY", card: {} }],
  };
}

/** Whether two Summons say the same, field by field. */
const sameSummon = (a: SummonMethod, b: SummonMethod) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
export const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sorted(v)]))
      : value;

/** A Summon's fields this procedure doesn't write: anything else said of it stops the card. */
function onlySummonFields(summon: SummonMethod, fields: (keyof SummonMethod)[]) {
  for (const [key, value] of Object.entries(summon))
    if (value !== undefined && !fields.includes(key as keyof SummonMethod)) unwritten(`summons: a ${summon.method} Summon's ${key}`);
}

function onlyFields(summon: SummonMethod, fields: (keyof SummonMethod)[]) {
  onlySummonFields(summon, fields);
  if (JSON.stringify(summon.from) !== JSON.stringify(["EXTRA"])) unwritten(`summons: a ${summon.method} Summon from elsewhere than the Extra Deck`);
  if (!summon.materials?.length) unwritten(`summons: a ${summon.method} Summon without materials`);
}

/** A material's fixed count, or its bounds: a count of ALL isn't one a procedure takes. */
export function bounds(material: Material, method: string): { min: number; max: number } {
  if (material.count === "ALL") unwritten(`summons: a ${method} material counted as ALL`);
  return material.count;
}

export const MANY = 99;

// ---- Normal / Tribute procedures & extraMaterials ----

function writeExtraMaterial(script: Script, extra: ExtraMaterials) {
  const fields: (keyof ExtraMaterials)[] = ["kind", "from", "positions", "requires"];
  for (const [key, value] of Object.entries(extra))
    if (value !== undefined && !fields.includes(key as keyof ExtraMaterials)) unwritten(`summons: extraMaterials ${key}`);
  const flags = extra.kind === "CONDITION" ? "EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE" : "EFFECT_FLAG_UNCOPYABLE";
  const condFn = extra.requires?.length
    ? script.fn("sumcon", "e", [`return ${conditions(extra.requires, { script, tp: "e:GetHandlerPlayer()" })}`])
    : undefined;
  const tgFn = script.fn("sumtg", "e,c", ["return c~=e:GetHandler() and c:IsType(TYPE_MONSTER)"]);
  let val = "POS_FACEUP_ATTACK+POS_FACEDOWN_DEFENSE";
  if (extra.positions?.length) {
    const posKey = [...extra.positions].sort().join(",");
    if (posKey === "FACEUP" || posKey === "FACEUP_ATTACK") val = "POS_FACEUP_ATTACK";
    else unwritten(`summons: extraMaterials positions ${posKey}`);
  }
  script.effect([
    "SetType(EFFECT_TYPE_SINGLE)",
    `SetProperty(${flags})`,
    "SetCode(EFFECT_ADD_EXTRA_TRIBUTE)",
    ...(condFn ? [`SetCondition(${condFn})`] : []),
    `SetTargetRange(${locations(extra.from.own)},${locations(extra.from.opponent)})`,
    `SetTarget(${tgFn})`,
    `SetValue(${val})`,
  ]);
}

function writeNormalOrTribute(script: Script, summon: SummonMethod, card: CardSchema, normal: SummonMethod | undefined) {
  for (const extra of summon.extraMaterials ?? []) writeExtraMaterial(script, extra);
  const { extraMaterials: _ignored, ...rest } = summon;
  if (normal && sameSummon(rest, normal)) return;

  onlySummonFields(rest, ["method", "from", "kind", "positions", "requires", "materials"]);
  if (JSON.stringify(rest.from) !== JSON.stringify(["HAND"])) unwritten(`summons: a ${rest.method} Summon from elsewhere than the hand`);

  const hasDefault =
    normal !== undefined &&
    (card.summons ?? []).some((other) => {
      const { extraMaterials: _e, ...clean } = other;
      return sameSummon(clean, normal);
    });
  const flags = rest.kind === "CONDITION" ? "EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE" : "EFFECT_FLAG_UNCOPYABLE";
  const faceupOnly =
    rest.positions?.length !== undefined &&
    rest.positions.length > 0 &&
    rest.positions.every((p) => p === "FACEUP" || p === "FACEUP_ATTACK");
  if (rest.positions?.length && !faceupOnly) unwritten(`summons: Normal/Tribute Summon positions ${rest.positions.join(",")}`);

  const summonCode = hasDefault ? "EFFECT_SUMMON_PROC" : "EFFECT_LIMIT_SUMMON_PROC";
  const setCode = hasDefault ? "EFFECT_SET_PROC" : "EFFECT_LIMIT_SET_PROC";

  if (rest.method === "NORMAL") {
    if (rest.materials?.length) unwritten("summons: a Normal Summon with materials");
    const req = rest.requires?.length ? conditions(rest.requires, { script, tp: "tp" }) : undefined;
    const ntcon = script.fn("ntcon", "e,c,minc", [
      "if c==nil then return true end",
      "local tp=c:GetControler()",
      `return ${and(["minc==0", "c:IsLevelAbove(5)", "Duel.GetLocationCount(tp,LOCATION_MZONE)>0", ...(req ? [req] : [])])}`,
    ]);
    script.effect([
      `SetDescription(${script.stringId()})`,
      "SetType(EFFECT_TYPE_SINGLE)",
      `SetProperty(${flags})`,
      `SetCode(${summonCode})`,
      `SetCondition(${ntcon})`,
    ]);
    if (!faceupOnly) {
      script.effect([
        `SetDescription(${script.stringId()})`,
        "SetType(EFFECT_TYPE_SINGLE)",
        `SetProperty(${flags})`,
        `SetCode(${setCode})`,
        `SetCondition(${ntcon})`,
      ]);
    }
    return;
  }

  // Custom TRIBUTE Summon (e.g., Clown Crew Biancaviso)
  if (rest.materials?.length !== 1) unwritten("summons: a Tribute Summon with multiple material groups");
  const mat = rest.materials[0];
  if (mat.role !== "ANY") unwritten("summons: a Tribute Summon material with a role");
  const { min, max } = bounds(mat, "Tribute");
  if (min !== max || min < 1) unwritten("summons: a Tribute Summon with variable tribute count");

  const minLevel = card.printed.kind === "MONSTER" && (card.printed.level ?? 0) >= 7 ? 7 : 5;
  const matExpr = expression(mat.card, { card: "c", self: "ec", tp: "tp", dialect: script.dialect });
  const usesEc = /\bec\b/.test(matExpr);
  const otfilter = script.fn("otfilter", usesEc ? "c,tp,ec" : "c,tp", [
    `return ${and([...(matExpr === "true" ? [] : [matExpr]), "(c:IsControler(tp) or c:IsFaceup())"])}`,
  ]);
  const req = rest.requires?.length ? conditions(rest.requires, { script, tp: "tp" }) : undefined;
  const otcon = script.fn("otcon", "e,c,minc", [
    "if c==nil then return true end",
    "local tp=c:GetControler()",
    `local mg=Duel.GetMatchingGroup(${otfilter},tp,LOCATION_MZONE,LOCATION_MZONE,nil,tp${usesEc ? ",e:GetHandler()" : ""})`,
    `return ${and([`c:IsLevelAbove(${minLevel})`, `minc<=${min}`, `Duel.CheckTribute(c,${min},${min},mg)`, ...(req ? [req] : [])])}`,
  ]);
  const otop = script.fn("otop", "e,tp,eg,ep,ev,re,r,rp,c", [
    `local mg=Duel.GetMatchingGroup(${otfilter},tp,LOCATION_MZONE,LOCATION_MZONE,nil,tp${usesEc ? ",e:GetHandler()" : ""})`,
    `local sg=Duel.SelectTribute(tp,c,${min},${min},mg)`,
    "c:SetMaterial(sg)",
    "Duel.Release(sg,REASON_SUMMON+REASON_MATERIAL)",
  ]);

  script.effect([
    `SetDescription(${script.stringId()})`,
    "SetType(EFFECT_TYPE_SINGLE)",
    `SetProperty(${flags})`,
    `SetCode(${summonCode})`,
    `SetCondition(${otcon})`,
    `SetOperation(${otop})`,
    "SetValue(SUMMON_TYPE_ADVANCE)",
  ]);
  if (!faceupOnly) {
    script.effect([
      `SetDescription(${script.stringId()})`,
      "SetType(EFFECT_TYPE_SINGLE)",
      `SetProperty(${flags})`,
      `SetCode(${setCode})`,
      `SetCondition(${otcon})`,
      `SetOperation(${otop})`,
      "SetValue(SUMMON_TYPE_ADVANCE)",
    ]);
  }
}

// ---- Synchro ----

function normalizeSynchroMaterial(material: Material): Material {
  if (material.role === "ANY" && material.card.allTypes?.includes("TUNER")) {
    const remaining = material.card.allTypes.filter((t) => t !== "TUNER");
    const rest = { ...material.card };
    delete rest.allTypes;
    if (remaining.length === 1 && !rest.types) rest.types = remaining;
    else if (remaining.length) rest.allTypes = remaining;
    return { ...material, role: "TUNER", card: rest };
  }
  return material;
}

function writeSynchro(script: Script, summon: SummonMethod) {
  onlyFields(summon, ["method", "from", "materials"]);
  const materials = summon.materials!.map(normalizeSynchroMaterial);
  if (materials.length === 2) {
    const [m1, m2] = materials;
    const b1 = bounds(m1, "Synchro");
    if (m1.role === "TUNER" && m2.role === "NON_TUNER" && b1.min === 1 && b1.max === 1) {
      const { min, max } = bounds(m2, "Synchro");
      script.dialect.procedures.synchro(script, { kind: "standard", tuner: m1.card, nonTuner: m2.card, min, max });
      return;
    }
  }

  if (materials.length < 2 || materials.length > 4) unwritten("summons: a Synchro Summon with more than 4 material clauses");
  const head = materials.slice(0, -1);
  const tail = materials.at(-1)!;
  for (const m of head) {
    const b = bounds(m, "Synchro");
    if (b.min !== 1 || b.max !== 1) unwritten("summons: a Synchro Mix head material without count 1..1");
  }
  const { min, max } = bounds(tail, "Synchro");
  const doubleTuner = materials.filter((m) => m.role === "TUNER").length >= 2;
  script.dialect.procedures.synchro(script, { kind: "mix", head, tail, min, max, doubleTuner });
}

// ---- Xyz ----

function writeXyzGroup(script: Script, xyzSummons: SummonMethod[]) {
  if (xyzSummons.length > 2) unwritten("summons: more than two ways to Xyz Summon it");
  const base = xyzSummons.find((s) => s.kind !== "CONDITION") ?? xyzSummons[0];
  const alt = xyzSummons.length === 2 ? xyzSummons.find((s) => s !== base) ?? xyzSummons[1] : undefined;

  let altSpec: { card: CardFilter; desc: string; op?: string } | undefined;
  if (alt) {
    onlyFields(alt, ["method", "from", "materials", "kind", "limit", "requires", "cost"]);
    if (alt.cost?.length) unwritten("summons: an alternate Xyz Summon with a cost");
    if (alt.materials!.length !== 1) unwritten("summons: alternate Xyz materials of more than one kind");
    const altMat = alt.materials![0];
    if (altMat.role !== "ANY") unwritten("summons: alternate Xyz material with a role");
    const b = bounds(altMat, "Xyz");
    if (b.min !== 1 || b.max !== 1) unwritten("summons: alternate Xyz material without count 1..1");

    const cleanCard: CardFilter = altMat.card.states
      ? { ...altMat.card, states: altMat.card.states.filter((st) => st !== "FACEUP") }
      : { ...altMat.card };
    if (cleanCard.states && !cleanCard.states.length) delete cleanCard.states;
    const desc = script.stringId();
    let op: string | undefined;

    if (alt.limit || alt.requires?.length) {
      const chk0: string[] = [];
      const opLines: string[] = [];
      if (alt.limit) {
        if (alt.limit.count !== 1 || alt.limit.per !== "TURN" || alt.limit.shared !== "NAME")
          unwritten("summons: alternate Xyz Summon with unsupported limit");
        const codeExpr = script.dialect.flagCode(alt.limit.counter);
        chk0.push(`Duel.GetFlagEffect(tp,${codeExpr})==0`);
        opLines.push(`Duel.RegisterFlagEffect(tp,${codeExpr},RESET_PHASE+PHASE_END,${alt.limit.oath ? "EFFECT_FLAG_OATH" : "0"},1)`);
      }
      if (alt.requires?.length) chk0.push(conditions(alt.requires, { script, tp: "tp" }));
      op = script.fn("xyzop", "e,tp,chk", [`if chk==0 then return ${and(chk0)} end`, ...opLines]);
    }
    altSpec = { card: cleanCard, desc, op };
  }

  onlyFields(base, ["method", "from", "materials"]);
  const [material, ...more] = base.materials!;
  if (more.length) unwritten("summons: Xyz materials of more than one kind");
  if (material.role !== "ANY") unwritten("summons: Xyz material with a role");
  const { min, max } = bounds(material, "Xyz");
  const { numbers, ...rest } = material.card;
  const { LEVEL, ...otherNumbers } = numbers ?? {};
  const level = LEVEL?.is;
  const fixedLevel = level && level.length === 1 && typeof level[0] === "number" && Object.keys(LEVEL!).length === 1;
  const filter: CardFilter = fixedLevel
    ? Object.keys(otherNumbers).length
      ? { ...rest, numbers: otherNumbers }
      : rest
    : material.card;

  script.dialect.procedures.xyz(script, {
    filter,
    level: fixedLevel ? (level[0] as number) : undefined,
    min,
    max,
    alt: altSpec,
  });
}

// ---- Link ----

function writeLink(script: Script, summon: SummonMethod) {
  onlyFields(summon, ["method", "from", "materials"]);
  const materials = summon.materials!;
  const counts = materials.map((m) => bounds(m, "Link"));
  if (materials.some((m) => m.role !== "ANY")) unwritten("summons: Link materials with a role");
  const min = counts.reduce((total, c) => total + c.min, 0);
  const max = Math.min(counts.reduce((total, c) => total + c.max, 0), MANY);
  const kinds = [...new Set(materials.map((m) => JSON.stringify(sorted(m.card))))];

  let baseFilter: CardFilter | undefined;
  let check:
    | { kind: "exists"; filter: CardFilter; count: number }
    | { kind: "pair"; first: CardFilter; second: CardFilter }
    | undefined;

  if (kinds.length === 1) {
    baseFilter = materials[0].card;
  } else {
    const restricted = materials.filter((m) => !isAny(m.card));
    if (restricted.length === 1) {
      check = { kind: "exists", filter: restricted[0].card, count: bounds(restricted[0], "Link").min };
    } else {
      // Check common-base intersection across all slots (e.g. Ancient Warriors Oath - Double Dragon Lords)
      const firstEntries = Object.entries(materials[0].card).filter(([, v]) => v !== undefined);
      const baseEntries = firstEntries.filter(([k, v]) =>
        materials.every((m) => JSON.stringify(sorted(m.card[k as keyof CardFilter])) === JSON.stringify(sorted(v))),
      );
      const base = Object.fromEntries(baseEntries) as CardFilter;
      const extras = materials.map((m) => {
        const ex = { ...m.card };
        for (const [k] of baseEntries) delete ex[k as keyof CardFilter];
        return { mat: m, extra: ex };
      });
      const extraRestricted = extras.filter((x) => !isAny(x.extra));
      if (!isAny(base) && extraRestricted.length === 1) {
        baseFilter = base;
        check = {
          kind: "exists",
          filter: extraRestricted[0].extra,
          count: bounds(extraRestricted[0].mat, "Link").min,
        };
      } else if (materials.length === 2 && counts[0].min === 1 && counts[1].min === 1) {
        check = { kind: "pair", first: materials[0].card, second: materials[1].card };
      } else {
        unwritten("summons: Link materials of several kinds that each must match");
      }
    }
  }

  script.dialect.procedures.link(script, { baseFilter, min, max, check });
}

// ---- Fusion ----

export function materialWithTunerRole(material: Material): CardFilter {
  if (material.role === "ANY") return material.card;
  if (material.role === "TUNER") {
    if (!material.card.types?.length) return { ...material.card, types: ["TUNER"] };
    if (material.card.types.includes("TUNER")) return material.card;
    return { ...material.card, allOf: [...(material.card.allOf ?? []), { types: ["TUNER"] }] };
  }
  unwritten(`summons: a Fusion Material with role ${material.role}`);
}

/** A material named by its name only: its number, or a table of numbers ("Dark Magician" or a card named it). */
export function codeOf(filter: CardFilter): string | undefined {
  const keys = Object.keys(filter).filter((key) => filter[key as keyof CardFilter] !== undefined);
  if (keys.length !== 1 || !filter.names?.length || filter.names.some((n) => typeof n !== "number")) return undefined;
  return filter.names.length === 1 ? String(filter.names[0]) : `{${filter.names.join(",")}}`;
}

function fusionGroupChecks(summon: SummonMethod): FusionGroupRelation[] {
  const out: FusionGroupRelation[] = [];
  for (const cond of summon.materialsRequire ?? []) {
    if (!("compare" in cond) || cond.compare.is !== "EQUAL") unwritten("summons: a FUSION Summon's materialsRequire");
    const val = cond.compare.value;
    if (typeof val !== "object" || !("countOf" in val) || !("different" in val.countOf))
      unwritten("summons: a FUSION Summon's materialsRequire");
    const { cards, by } = val.countOf.different;
    if (!("who" in cards) || cards.who !== "SUMMON_MATERIALS" || !cards.of || !("who" in cards.of) || cards.of.who !== "THIS_CARD")
      unwritten("summons: a FUSION Summon's materialsRequire");
    if (!["NAME", "ATTRIBUTE", "RACE"].includes(by)) unwritten("summons: a FUSION Summon's materialsRequire");
    const to = cond.compare.to;
    if (to === 1) {
      out.push({ by, same: true });
    } else if (
      typeof to === "object" &&
      "countOf" in to &&
      "cards" in to.countOf &&
      "who" in to.countOf.cards &&
      to.countOf.cards.who === "SUMMON_MATERIALS"
    ) {
      out.push({ by, same: false });
    } else {
      unwritten("summons: a FUSION Summon's materialsRequire");
    }
  }
  return out;
}

function writeFusion(script: Script, summon: SummonMethod) {
  onlyFields(summon, ["method", "from", "materials", "materialsRequire", "substitutes", "withoutMaterials"]);
  const extraChecks = fusionGroupChecks(summon);
  if (extraChecks.length && summon.materials!.length !== 1) unwritten("summons: a FUSION Summon's materialsRequire");
  const named = !extraChecks.length && summon.materials!.some((m) => Boolean(codeOf(materialWithTunerRole(m))));
  if (summon.withoutMaterials === undefined) unwritten("summons: RML doesn't say whether it can be Fusion Summoned with no materials (withoutMaterials)");
  if (named && summon.substitutes === undefined) unwritten("summons: RML doesn't say whether a Fusion Substitute can replace a named material (substitutes)");

  script.dialect.procedures.fusion(script, {
    materials: summon.materials!,
    extraChecks,
    sub: summon.substitutes ?? false,
    insf: summon.withoutMaterials,
  });
}

// ---- PROCEDURE (Contact Fusion + Special Summon Procedures) ----

const OWN_REVEALED_FILTER = JSON.stringify(sorted([{ places: ["ONFIELD"], controller: "OWN" }, { states: ["FACEUP"] }]));

function stripContactPlaceWrapper(filter: CardFilter): { filter: CardFilter; own: Place[]; oppo: Place[] } {
  const { places, controller, anyOf, ...rest } = filter;
  const cleaned: CardFilter = { ...rest };
  if (anyOf && JSON.stringify(sorted(anyOf)) !== OWN_REVEALED_FILTER) cleaned.anyOf = anyOf;
  const side = controller ?? "OWN";
  const locs = places?.length ? places : (["MZONE"] as Place[]);
  return {
    filter: cleaned,
    own: side === "OPPONENT" ? [] : locs,
    oppo: side === "OWN" ? [] : locs,
  };
}

function tryContactFusion(script: Script, summon: SummonMethod, card: CardSchema): boolean {
  const cost = summon.cost?.[0];
  if (
    summon.cost?.length !== 1 ||
    !cost ||
    !summon.materials?.length ||
    JSON.stringify(summon.from) !== JSON.stringify(["EXTRA"]) ||
    !cost.cards ||
    typeof cost.cards !== "object" ||
    !("who" in cost.cards) ||
    cost.cards.who !== "SUMMON_MATERIALS"
  ) {
    return false;
  }

  onlySummonFields(summon, ["method", "from", "cost", "kind", "materials"]);
  const ownSet = new Set<Place>();
  const oppoSet = new Set<Place>();
  const cleanMaterials: Material[] = summon.materials.map((m) => {
    const stripped = stripContactPlaceWrapper(m.card);
    for (const p of stripped.own) ownSet.add(p);
    for (const p of stripped.oppo) oppoSet.add(p);
    return { ...m, card: stripped.filter };
  });

  script.dialect.procedures.contactFusion(script, {
    materials: cleanMaterials,
    hasNormalFusion: (card.summons ?? []).some((s) => s.method === "FUSION"),
    costMove: cost.move,
    ownLoc: locations([...ownSet]),
    oppoLoc: locations([...oppoSet]),
  });
  return true;
}

const PROC_COST_SPEC: Record<
  string,
  { check: string; checkFacedown?: string; hint: string; op: (deckPlace?: string[], pos?: string[], fromOwn?: Place[]) => string[] }
> = {
  DISCARD: {
    check: "c:IsDiscardable()",
    hint: "HINTMSG_DISCARD",
    op: () => ["Duel.SendtoGrave(g,REASON_SPSUMMON+REASON_DISCARD)"],
  },
  TO_GRAVE: {
    check: "c:IsAbleToGraveAsCost()",
    hint: "HINTMSG_TOGRAVE",
    op: () => ["Duel.SendtoGrave(g,REASON_SPSUMMON)"],
  },
  BANISH: {
    check: "c:IsAbleToRemoveAsCost()",
    checkFacedown: "c:IsAbleToRemoveAsCost(POS_FACEDOWN)",
    hint: "HINTMSG_REMOVE",
    op: (_dp, pos) => [`Duel.Remove(g,${pos?.includes("FACEDOWN") ? "POS_FACEDOWN" : "POS_FACEUP"},REASON_SPSUMMON)`],
  },
  TO_DECK: {
    check: "c:IsAbleToDeckAsCost()",
    hint: "HINTMSG_TODECK",
    op: (deckPlace, _pos, fromOwn) => {
      const lines: string[] = [];
      if (fromOwn?.includes("HAND"))
        lines.push("local hg=g:Filter(Card.IsLocation,nil,LOCATION_HAND)", "if #hg>0 then Duel.ConfirmCards(1-tp,hg) end");
      if (fromOwn?.some((p) => p === "GRAVE" || p === "REMOVED"))
        lines.push("local gg=g:Filter(Card.IsLocation,nil,LOCATION_GRAVE+LOCATION_REMOVED)", "if #gg>0 then Duel.HintSelection(gg) end");
      const seq = deckPlace?.[0] === "DECKTOP" ? "SEQ_DECKTOP" : deckPlace?.[0] === "DECKBOT" ? "SEQ_DECKBOTTOM" : "SEQ_DECKSHUFFLE";
      lines.push(`Duel.SendtoDeck(g,nil,${seq},REASON_SPSUMMON)`);
      return lines;
    },
  },
  TRIBUTE: {
    check: "c:IsReleasable()",
    hint: "HINTMSG_RELEASE",
    op: () => ["Duel.Release(g,REASON_SPSUMMON)"],
  },
};

function validateProcedureCost(cost: Move) {
  const allowed: (keyof Move)[] = ["move", "cards", "pick", "count", "card", "from", "position", "deckPlace", "reasons"];
  for (const [key, value] of Object.entries(cost))
    if (value !== undefined && !allowed.includes(key as keyof Move)) unwritten(`summons: PROCEDURE cost with ${key}`);
}

function writeProcedure(script: Script, summon: SummonMethod, card: CardSchema) {
  if (tryContactFusion(script, summon, card)) return;

  onlySummonFields(summon, ["method", "from", "kind", "requires", "limit", "zones", "cost", "positions"]);
  if (!summon.from?.length) unwritten("summons: a PROCEDURE Summon with no from");

  const flags = [summon.kind === "CONDITION" ? "EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE" : "EFFECT_FLAG_UNCOPYABLE"];
  let zoneMask: string | undefined;
  if (summon.zones?.length) {
    if (summon.zones.length === 1 && summon.zones[0] === "CENTER") zoneMask = "0x4";
    else unwritten(`summons: PROCEDURE to zones ${summon.zones.join(",")}`);
  }
  if (summon.positions?.length) flags.push("EFFECT_FLAG_SPSUM_PARAM");

  const sets: string[] = ["SetType(EFFECT_TYPE_FIELD)", "SetCode(EFFECT_SPSUMMON_PROC)", `SetProperty(${mask(flags)})`, `SetRange(${locations(summon.from)})`];
  if (summon.limit) sets.push(script.dialect.countLimit(summon.limit));
  if (summon.positions?.length) sets.push(`SetTargetRange(${mask(summon.positions.map((p) => constant("POS_", p)))},0)`);
  if (zoneMask) sets.push(`SetValue(${script.fn("spval", "e,c", [`return 0,${zoneMask}`])})`);

  const reqExpr = summon.requires?.length ? conditions(summon.requires, { script, tp: "tp" }) : undefined;
  const fromExtra = summon.from.includes("EXTRA");

  if (!summon.cost?.length) {
    const locCheck = fromExtra
      ? "Duel.GetLocationCountFromEx(tp,tp,nil,c)>0"
      : zoneMask
        ? `Duel.GetLocationCount(tp,LOCATION_MZONE,tp,LOCATION_REASON_TOFIELD,${zoneMask})>0`
        : "Duel.GetLocationCount(tp,LOCATION_MZONE)>0";
    const spcon = script.fn("spcon", "e,c", [
      "if c==nil then return true end",
      "local tp=c:GetControler()",
      `return ${and([locCheck, ...(reqExpr ? [reqExpr] : [])])}`,
    ]);
    sets.push(`SetCondition(${spcon})`);
    script.effect(sets);
    return;
  }

  if (summon.cost.length > 1) unwritten("summons: PROCEDURE with multiple cost moves");
  const cost = summon.cost[0];
  validateProcedureCost(cost);
  if (cost.pick !== "CHOSEN" || !cost.count || cost.count === "ALL" || !cost.from)
    unwritten("summons: PROCEDURE cost without CHOSEN count and from");
  const { min, max } = cost.count;
  if (typeof min !== "number" || typeof max !== "number" || min !== max || min < 1)
    unwritten("summons: PROCEDURE cost with non-fixed count");

  const spec = PROC_COST_SPEC[cost.move] ?? unwritten(`summons: PROCEDURE cost move ${cost.move}`);
  const facedown = cost.position?.includes("FACEDOWN") ?? false;
  if (facedown && !spec.checkFacedown) unwritten(`summons: PROCEDURE facedown ${cost.move}`);
  const moveCheck = facedown ? spec.checkFacedown! : spec.check;

  const ownPlaces = cost.from.own ?? [];
  const oppoPlaces = cost.from.opponent ?? [];
  const ownLoc = locations(ownPlaces);
  const oppoLoc = locations(oppoPlaces);
  const exclude = ownPlaces.some((p) => summon.from!.includes(p)) ? "c" : "nil";
  const freesOwnMzone = ownPlaces.some((p) => p === "MZONE" || p === "ONFIELD") && !zoneMask;

  const filterExpr = expression(cost.card ?? {}, { card: "c", self: "sc", tp: "tp", dialect: script.dialect });
  const mzoneCheck =
    freesOwnMzone && min === 1
      ? fromExtra
        ? "Duel.GetLocationCountFromEx(tp,tp,c,sc)>0"
        : "Duel.GetMZoneCount(tp,c)>0"
      : undefined;
  const fullFilter = and([...(filterExpr === "true" ? [] : [filterExpr]), moveCheck, ...(mzoneCheck ? [mzoneCheck] : [])]);
  const usesSc = /\bsc\b/.test(fullFilter);
  const usesTp = /\btp\b/.test(fullFilter);
  const filterParams = ["c", ...(usesTp ? ["tp"] : []), ...(usesSc ? ["sc"] : [])].join(",");
  const filterArgs = `${usesTp ? ",tp" : ""}${usesSc ? ",c" : ""}`;
  const spfilter = script.fn("spfilter", filterParams, [`return ${fullFilter}`]);

  const needZoneCheck = !(freesOwnMzone && min === 1);
  const zoneCheck = fromExtra
    ? freesOwnMzone
      ? undefined
      : "Duel.GetLocationCountFromEx(tp,tp,nil,c)>0"
    : zoneMask
      ? `Duel.GetLocationCount(tp,LOCATION_MZONE,tp,LOCATION_REASON_TOFIELD,${zoneMask})>0`
      : "Duel.GetLocationCount(tp,LOCATION_MZONE)>0";

  const { spconLines, sptgLines } = script.dialect.procedures.procedureCostSelection(script, {
    spfilter,
    ownLoc,
    oppoLoc,
    exclude,
    filterArgs,
    min,
    max,
    freesOwnMzone,
    needZoneCheck,
    zoneCheck,
    reqExpr,
    hint: spec.hint,
  });

  const spcon = script.fn("spcon", "e,c", ["if c==nil then return true end", "local tp=c:GetControler()", ...spconLines]);
  const sptg = script.fn("sptg", "e,tp,eg,ep,ev,re,r,rp,chk,c", sptgLines);
  const spop = script.fn("spop", "e,tp,eg,ep,ev,re,r,rp,c", [
    "local g=e:GetLabelObject()",
    ...spec.op(cost.deckPlace, cost.position, ownPlaces),
    "g:DeleteGroup()",
  ]);

  sets.push(`SetCondition(${spcon})`, `SetTarget(${sptg})`, `SetOperation(${spop})`);
  script.effect(sets);
}
