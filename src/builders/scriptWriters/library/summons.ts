import type { CardFilter, CardSchema, ExtraMaterials, Material, Move, Place, SummonMethod } from "../../../lib/cardSchema.js";
import { createGlobalCheckResolver, writeReset } from "./advanced.js";
import { conditions, player } from "./conditions.js";
import type { FusionGroupRelation } from "./dialect.js";
import { writeTemporaryEffectLines } from "./effects.js";
import { and, mask, Script, unwritten } from "./emit.js";
import { compilePickRequires, expression, isAny } from "./filters.js";
import { constant, EXTRA_DECK_FRAMES, locations, reasonMask } from "./tables.js";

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
          writeXyzGroup(script, xyzSummons, card);
        }
        break;
      case "LINK":
        writeLink(script, summon, card);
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
    ? script.fn("sumcon", "e", [
        `return ${conditions(extra.requires, {
          script,
          tp: "e:GetHandlerPlayer()",
          globalCheck: createGlobalCheckResolver(script, "e:GetHandlerPlayer()"),
        })}`,
      ])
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

  onlySummonFields(rest, ["method", "from", "kind", "positions", "requires", "materials", "player"]);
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
    const req = rest.requires?.length
      ? conditions(rest.requires, { script, tp: "tp", globalCheck: createGlobalCheckResolver(script, "tp") })
      : undefined;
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

  // Custom TRIBUTE Summon (e.g., Clown Crew Biancaviso, Sphere Mode)
  if (rest.materials?.length !== 1) unwritten("summons: a Tribute Summon with multiple material groups");
  const mat = rest.materials[0];
  if (mat.role !== "ANY") unwritten("summons: a Tribute Summon material with a role");
  const { min, max } = bounds(mat, "Tribute");
  if (min !== max || min < 1) unwritten("summons: a Tribute Summon with variable tribute count");

  const minLevel = card.printed.kind === "MONSTER" && (card.printed.level ?? 0) >= 7 ? 7 : 5;
  const matExpr = expression(mat.card, { card: "c", self: "ec", tp: "tp", dialect: script.dialect, script });
  const usesEc = /\bec\b/.test(matExpr);
  const req = rest.requires?.length
    ? conditions(rest.requires, { script, tp: "tp", globalCheck: createGlobalCheckResolver(script, "tp") })
    : undefined;

  if (rest.player === "OPPONENT" || rest.player === "BOTH") {
    if (script.dialect.engine === "edopro") unwritten("edopro: TRIBUTE Summon to opponent's field");
    const matChecks = matExpr === "true" ? [] : [matExpr];
    const sideFilter = matChecks.length
      ? script.fn("otfilter", usesEc ? "c,tp,ec" : "c,tp", [`return ${and(matChecks)}`])
      : "nil";
    const filterTrail = sideFilter === "nil" ? "" : `,tp${usesEc ? ",e:GetHandler()" : ""}`;

    if (rest.player === "BOTH") {
      const ttcon1 = script.fn("ttcon", "e,c,minc", [
        "if c==nil then return true end",
        "local tp=c:GetControler()",
        ...(sideFilter === "nil"
          ? [`return ${and([`minc<=${min}`, `Duel.CheckTribute(c,${min})`, ...(req ? [req] : [])])}`]
          : [
              `local mg=Duel.GetMatchingGroup(${sideFilter},tp,LOCATION_MZONE,0,nil${filterTrail})`,
              `return ${and([`minc<=${min}`, `Duel.CheckTribute(c,${min},${min},mg)`, ...(req ? [req] : [])])}`,
            ]),
      ]);
      const ttop1 = script.fn("ttop", "e,tp,eg,ep,ev,re,r,rp,c", [
        ...(sideFilter === "nil"
          ? [`local sg=Duel.SelectTribute(tp,c,${min},${min})`]
          : [
              `local mg=Duel.GetMatchingGroup(${sideFilter},tp,LOCATION_MZONE,0,nil${filterTrail})`,
              `local sg=Duel.SelectTribute(tp,c,${min},${min},mg)`,
            ]),
        "c:SetMaterial(sg)",
        "Duel.Release(sg,REASON_SUMMON+REASON_MATERIAL)",
      ]);
      script.effect([
        `SetDescription(${script.stringId()})`,
        "SetType(EFFECT_TYPE_SINGLE)",
        `SetProperty(${flags})`,
        `SetCode(${summonCode})`,
        `SetCondition(${ttcon1})`,
        `SetOperation(${ttop1})`,
        "SetValue(SUMMON_TYPE_ADVANCE)",
      ]);
    }

    const ttcon2 = script.fn("ttcon", "e,c,minc", [
      "if c==nil then return true end",
      "local tp=c:GetControler()",
      sideFilter === "nil"
        ? "local mg=Duel.GetFieldGroup(tp,0,LOCATION_MZONE)"
        : `local mg=Duel.GetMatchingGroup(${sideFilter},tp,0,LOCATION_MZONE,nil${filterTrail})`,
      `return ${and([`minc<=${min}`, `Duel.CheckTribute(c,${min},${min},mg,1-tp)`, ...(req ? [req] : [])])}`,
    ]);
    const ttop2 = script.fn("ttop", "e,tp,eg,ep,ev,re,r,rp,c", [
      sideFilter === "nil"
        ? "local mg=Duel.GetFieldGroup(tp,0,LOCATION_MZONE)"
        : `local mg=Duel.GetMatchingGroup(${sideFilter},tp,0,LOCATION_MZONE,nil${filterTrail})`,
      `local sg=Duel.SelectTribute(tp,c,${min},${min},mg,1-tp)`,
      "c:SetMaterial(sg)",
      "Duel.Release(sg,REASON_SUMMON+REASON_MATERIAL)",
    ]);
    script.effect([
      `SetDescription(${script.stringId()})`,
      "SetType(EFFECT_TYPE_SINGLE)",
      `SetProperty(${flags}+EFFECT_FLAG_SPSUM_PARAM)`,
      `SetCode(${summonCode})`,
      "SetTargetRange(POS_FACEUP_ATTACK,1)",
      `SetCondition(${ttcon2})`,
      `SetOperation(${ttop2})`,
      "SetValue(SUMMON_TYPE_ADVANCE)",
    ]);
    return;
  }

  const otfilter = script.fn("otfilter", usesEc ? "c,tp,ec" : "c,tp", [
    `return ${and([...(matExpr === "true" ? [] : [matExpr]), "(c:IsControler(tp) or c:IsFaceup())"])}`,
  ]);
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

/**
 * A Synchro Summon's materials as YGOPro's procedures take them: 1 Tuner and non-Tuners (`standard`), or single
 * materials (`head`, at most 3) and then a number of materials that are each one of `tail` (`mix`). A count that
 * varies before the last clause can be written that way only when every clause is "N+" (Ghoti of the Deep Beyond's
 * "1+ Tuner Fish monsters + 1+ non-Tuner monsters"): each clause's minimum is single materials, and any number of any
 * clause's follow (MyCard's `c72309040.lua`). One "N+" clause is 1 of it, then N-1 or more (Kewl Tune Loudness War's
 * "2+ Tuners", `c41069676.lua`).
 */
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

  const single = (m: Material): Material => ({ ...m, count: { min: 1, max: 1 } });
  const counts = materials.map((m) => bounds(m, "Synchro"));
  const last = materials.at(-1)!;
  const lastCount = counts.at(-1)!;
  let head: Material[];
  let tail: Material[];
  let min: number;
  let max: number;
  if (materials.length === 1) {
    if (lastCount.min < 2) unwritten("summons: a Synchro Summon of 1 kind of material, fewer than 2");
    head = [single(last)];
    tail = [last];
    min = lastCount.min - 1;
    max = lastCount.max >= MANY ? MANY : lastCount.max - 1;
  } else if (counts.slice(0, -1).every((c) => c.min === 1 && c.max === 1)) {
    head = materials.slice(0, -1);
    tail = [last];
    ({ min, max } = lastCount);
  } else if (counts.every((c) => c.max >= MANY)) {
    head = materials.flatMap((m, i) => Array<Material>(counts[i].min).fill(single(m)));
    tail = materials;
    min = 0;
    max = MANY;
  } else {
    unwritten("summons: a Synchro Summon with a count that varies before its last material");
  }
  if (head.length > 3) unwritten("summons: a Synchro Summon with more than 3 single materials before its last");
  const tuners = materials.reduce((total, m, i) => total + (m.role === "TUNER" ? counts[i].min : 0), 0);
  script.dialect.procedures.synchro(script, { kind: "mix", head, tail, min, max, doubleTuner: tuners >= 2 });
}

// ---- Xyz ----

function writeXyzGroup(script: Script, xyzSummons: SummonMethod[], card: CardSchema) {
  if (xyzSummons.length > 2) unwritten("summons: more than two ways to Xyz Summon it");
  const base = xyzSummons.find((s) => s.kind !== "CONDITION") ?? xyzSummons[0];
  const alt = xyzSummons.length === 2 ? xyzSummons.find((s) => s !== base) ?? xyzSummons[1] : undefined;

  let altSpec: { card: CardFilter; desc: string; op?: string } | undefined;
  if (alt) {
    onlyFields(alt, ["method", "from", "materials", "kind", "limit", "requires", "cost"]);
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

    if (alt.cost?.length) {
      if (script.dialect.engine === "edopro") unwritten("edopro: alternate Xyz Summon with cost");
      for (const m of alt.cost) {
        if (m.move !== "PLAYER_EFFECT" || !m.effect || m.requires?.length) {
          unwritten("summons: an alternate Xyz Summon with unsupported cost");
        }
      }
    }

    if (alt.limit || alt.requires?.length || alt.cost?.length) {
      const chk0: string[] = [];
      const opLines: string[] = [];
      if (alt.limit) {
        if (alt.limit.count !== 1 || alt.limit.per !== "TURN" || alt.limit.shared !== "NAME")
          unwritten("summons: alternate Xyz Summon with unsupported limit");
        const codeExpr = script.dialect.flagCode(alt.limit.counter);
        chk0.push(`Duel.GetFlagEffect(tp,${codeExpr})==0`);
        opLines.push(`Duel.RegisterFlagEffect(tp,${codeExpr},RESET_PHASE+PHASE_END,${alt.limit.oath ? "EFFECT_FLAG_OATH" : "0"},1)`);
      }
      if (alt.requires?.length) {
        chk0.push(conditions(alt.requires, { script, tp: "tp", globalCheck: createGlobalCheckResolver(script, "tp") }));
      }
      if (alt.cost?.length) {
        const cardFlag = script.dialect.flagCode(alt.limit?.counter ?? 0);
        opLines.push(
          `e:GetHandler():RegisterFlagEffect(${cardFlag},RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD+RESET_PHASE+PHASE_END,0,1)`,
        );
        const regLines: string[] = [];
        for (const m of alt.cost) {
          const reset = m.until?.length ? writeReset(m.until, m.times, { onCard: false, tp: "tp" }) : undefined;
          const targetTp = m.player ? player(m.player, "tp") : "tp";
          if (m.occurrence !== undefined) unwritten("summons: a PLAYER_EFFECT on an occurrence");
          regLines.push(...writeTemporaryEffectLines(script, card, "e:GetHandler()", "nil", m.effect!, reset, targetTp));
        }
        const lscon = script.fn("lscon", "e,tp,eg,ep,ev,re,r,rp", [`return e:GetHandler():GetFlagEffect(${cardFlag})>0`]);
        const lsop = script.fn("lsop", "e,tp,eg,ep,ev,re,r,rp", regLines);
        script.effect([
          "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS)",
          "SetCode(EVENT_SPSUMMON_SUCCESS)",
          "SetProperty(EFFECT_FLAG_UNCOPYABLE+EFFECT_FLAG_CANNOT_DISABLE)",
          `SetCondition(${lscon})`,
          `SetOperation(${lsop})`,
        ]);
      }
      op = script.fn("xyzop", "e,tp,chk", [
        `if chk==0 then return ${chk0.length ? and(chk0) : "true"} end`,
        ...opLines,
      ]);
    }
    altSpec = { card: cleanCard, desc, op };
  }

  onlyFields(base, ["method", "from", "materials", "materialsRequire"]);
  const relations = groupRelations(base);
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
    relations,
  });
}

// ---- Link ----

const LINK_TYPE_BITS: Record<string, number> = {
  MONSTER: 0x1,
  NORMAL: 0x10,
  EFFECT: 0x20,
  FUSION: 0x40,
  RITUAL: 0x80,
  SYNCHRO: 0x2000,
  TOKEN: 0x4000,
  XYZ: 0x800000,
  PENDULUM: 0x1000000,
  LINK: 0x4000000,
};

function singleTypeMask(filter: CardFilter): number | undefined {
  const keys = Object.keys(filter).filter((k) => filter[k as keyof CardFilter] !== undefined);
  if (keys.length !== 1 || !filter.types?.length) return undefined;
  let bits = 0;
  for (const t of filter.types) {
    const bit = LINK_TYPE_BITS[t];
    if (bit === undefined) return undefined;
    bits |= bit;
  }
  return bits;
}

function singleNegatedTypeMask(filter: CardFilter): number | undefined {
  const keys = Object.keys(filter).filter((k) => filter[k as keyof CardFilter] !== undefined);
  if (keys.length !== 1 || filter.none?.length !== 1) return undefined;
  return singleTypeMask(filter.none[0]);
}

function writeLink(script: Script, summon: SummonMethod, card: CardSchema) {
  onlyFields(summon, ["method", "from", "materials", "materialsRequire"]);
  const relations = groupRelations(summon);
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

  if (relations.some((r) => r.by === "LEVEL")) {
    if (script.dialect.engine === "edopro") unwritten("edopro: Link Summon materialsRequire LEVEL");
    if (check) unwritten("summons: a LINK Summon with both LEVEL materialsRequire and mixed material kinds");
    const baseExpr = baseFilter && !isAny(baseFilter)
      ? expression(baseFilter, { card: "c", material: "LINK", dialect: script.dialect, script })
      : undefined;
    const matChecks = ["c:IsLevelAbove(1)", ...(baseExpr && baseExpr !== "true" ? [baseExpr] : [])];
    const mfilter = script.fn("matfilter", "c", [`return ${and(matChecks)}`]);
    const LINK_GETTERS: Record<string, string> = {
      NAME: "Card.GetLinkCode",
      ATTRIBUTE: "Card.GetLinkAttribute",
      RACE: "Card.GetLinkRace",
      LEVEL: "Card.GetLevel",
    };
    const relChecks = relations.map((r) => {
      const getter = LINK_GETTERS[r.by] ?? unwritten("summons: a LINK Summon's materialsRequire");
      if (!r.same) return `g:GetClassCount(${getter})==#g`;
      if (r.by === "LEVEL") return "g:GetClassCount(Card.GetLevel)==1";
      if (r.by === "NAME") unwritten("summons: a LINK Summon's materials with the same name");
      return `aux.SameValueCheck(g,${getter})`;
    });
    const lcheck = script.fn("lcheck", "g,lc", [`return ${and(relChecks)}`]);
    const args: (string | number)[] = [mfilter, min, max < MANY ? max : "nil", lcheck];
    script.setup.push(`aux.AddLinkProcedure(c,${args.join(",")})`);
    return;
  }

  script.dialect.procedures.link(script, { baseFilter, min, max, check, relations });

  if (script.dialect.engine === "ygopro") {
    const lr = card.printed.kind === "MONSTER" ? card.printed.link : undefined;
    const maxResolved = max < MANY ? max : lr;
    const gf = check || relations.length ? "s.function" : "nil";
    const tagLink = (
      decision: "link-max-default" | "link-material-type-check" | "link-negated-type-filter",
      theirArgs: string,
      ourArgs: string,
    ) => {
      script.bridge(decision, { setup: "setup only in MyCard's: aux.AddLinkProcedure" });
      script.bridge(decision, { setup: "setup only in ours: aux.AddLinkProcedure" });
      script.bridge(decision, { setup: `Condition aux.LinkCondition(${theirArgs}) / aux.LinkCondition(${ourArgs})` });
      script.bridge(decision, { setup: `Target aux.LinkTarget(${theirArgs}) / aux.LinkTarget(${ourArgs})` });
      script.bridge(decision, { setup: `Operation aux.LinkOperation(${theirArgs}) / aux.LinkOperation(${ourArgs})` });
    };

    if (max >= MANY && lr !== undefined && (!baseFilter || isAny(baseFilter))) {
      tagLink("link-max-default", `nil,${min},99,${gf}`, `nil,${min},${lr},${gf}`);
    } else if (baseFilter && maxResolved !== undefined) {
      const typeMask = singleTypeMask(baseFilter);
      if (typeMask !== undefined) {
        tagLink(
          "link-material-type-check",
          `aux.FilterBoolFunction(Card.IsType,${typeMask}),${min},${maxResolved},${gf}`,
          `aux.FilterBoolFunction(Card.IsLinkType,${typeMask}),${min},${maxResolved},${gf}`,
        );
      } else {
        const negMask = singleNegatedTypeMask(baseFilter);
        if (negMask !== undefined) {
          tagLink(
            "link-negated-type-filter",
            `aux.NOT(aux.FilterBoolFunction(Card.IsLinkType,${negMask})),${min},${maxResolved},${gf}`,
            `s.function,${min},${maxResolved},${gf}`,
          );
        }
      }
    }
  }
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

/**
 * What a Summon's materialsRequire says of its materials together, as relations a procedure checks: all with
 * different names, Attributes or Types ("2 monsters with different Attributes"), or all the same one ("2+ monsters
 * with the same Type"). Anything else stops the card.
 */
function groupRelations(summon: SummonMethod): FusionGroupRelation[] {
  const reason = `summons: a ${summon.method} Summon's materialsRequire`;
  const out: FusionGroupRelation[] = [];
  for (const cond of summon.materialsRequire ?? []) {
    if (!("compare" in cond) || cond.compare.is !== "EQUAL") unwritten(reason);
    const val = cond.compare.value;
    if (typeof val !== "object" || !("countOf" in val) || !("different" in val.countOf)) unwritten(reason);
    const { cards, by } = val.countOf.different;
    if (!("who" in cards) || cards.who !== "SUMMON_MATERIALS" || !cards.of || !("who" in cards.of) || cards.of.who !== "THIS_CARD")
      unwritten(reason);
    if (!["NAME", "ATTRIBUTE", "RACE", ...(summon.method === "LINK" ? ["LEVEL"] : [])].includes(by)) unwritten(reason);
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
      unwritten(reason);
    }
  }
  return out;
}

function writeFusion(script: Script, summon: SummonMethod) {
  onlyFields(summon, ["method", "from", "materials", "materialsRequire", "substitutes", "withoutMaterials"]);
  const extraChecks = groupRelations(summon);
  if (extraChecks.length && summon.materials!.length !== 1) unwritten("summons: a FUSION Summon's materialsRequire");
  const named = !extraChecks.length && summon.materials!.some((m) => Boolean(codeOf(materialWithTunerRole(m))));
  if (summon.withoutMaterials === undefined) unwritten("summons: RML doesn't say whether it can be Fusion Summoned with no materials (withoutMaterials)");
  if (named && summon.substitutes === undefined) unwritten("summons: RML doesn't say whether a Fusion Substitute can replace a named material (substitutes)");

  let materials = summon.materials!;
  // Fusion materials are commutative: place a single named material before a filtered one so YGOPro uses AddFusionProcCodeFun
  if (!extraChecks.length && materials.length === 2) {
    const [m0, m1] = materials;
    const b0 = bounds(m0, "Fusion");
    const b1 = bounds(m1, "Fusion");
    if (
      b0.min === b0.max &&
      b1.min === 1 &&
      b1.max === 1 &&
      !codeOf(materialWithTunerRole(m0)) &&
      codeOf(materialWithTunerRole(m1))
    ) {
      materials = [m1, m0];
    }
  }

  script.dialect.procedures.fusion(script, {
    materials,
    extraChecks,
    sub: summon.substitutes ?? false,
    insf: summon.withoutMaterials,
  });

  if (script.dialect.engine === "ygopro") {
    const ranged = materials.filter((m) => {
      const b = bounds(m, "Fusion");
      return b.min !== b.max && b.max >= MANY;
    });
    const fixed = materials.filter((m) => {
      const b = bounds(m, "Fusion");
      return b.min === b.max;
    });
    if (ranged.length === 1 && fixed.length === 1 && bounds(fixed[0], "Fusion").min === 1) {
      const r = ranged[0];
      const rBounds = bounds(r, "Fusion");
      const sub = String(summon.substitutes ?? false);
      const insf = String(summon.withoutMaterials);
      const proc = codeOf(materialWithTunerRole(fixed[0])) ? "aux.AddFusionProcCodeFunRep" : "aux.AddFusionProcFunFunRep";
      script.bridge("fusion-rep-max", { setup: `setup only in MyCard's: ${proc}` });
      script.bridge("fusion-rep-max", { setup: `setup only in ours: ${proc}` });
      script.bridge("fusion-rep-max", {
        setup: `Condition aux.FConditionMixRep(${insf},${sub},<closure>,${rBounds.min},127,<closure>) / aux.FConditionMixRep(${insf},${sub},<closure>,${rBounds.min},${MANY},<closure>)`,
      });
      script.bridge("fusion-rep-max", {
        setup: `Operation aux.FOperationMixRep(${insf},${sub},<closure>,${rBounds.min},127,<closure>) / aux.FOperationMixRep(${insf},${sub},<closure>,${rBounds.min},${MANY},<closure>)`,
      });
    }
  }
}

// ---- PROCEDURE (Contact Fusion + Special Summon Procedures) ----

const OWN_REVEALED_FILTER = JSON.stringify(sorted([{ places: ["MZONE"], controller: "OWN" }, { states: ["FACEUP"] }]));

function stripContactPlaceWrapper(filter: CardFilter): { filter: CardFilter; own: Place[]; oppo: Place[] } {
  const { places, controller, anyOf, ...rest } = filter;
  const cleaned: CardFilter = { ...rest };
  if (anyOf && JSON.stringify(sorted(anyOf)) !== OWN_REVEALED_FILTER) cleaned.anyOf = anyOf;
  const side = controller ?? "BOTH";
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

  if (script.summonLimitFlag) unwritten("summons: Contact Fusion with shared summonLimit flag");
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
    costReasons: reasonMask(cost),
    ownLoc: locations([...ownSet]),
    oppoLoc: locations([...oppoSet]),
  });
  return true;
}

const PROC_COST_SPEC: Record<
  string,
  {
    check: string;
    checkFacedown?: string;
    hint: string;
    /** rsn: the cost's REASON_ mask (reasonMask). */
    op: (rsn: string, deckPlace?: string[], pos?: string[], fromOwn?: Place[]) => string[];
  }
> = {
  DISCARD: {
    check: "c:IsDiscardable()",
    hint: "HINTMSG_DISCARD",
    op: (rsn) => [`Duel.SendtoGrave(g,${rsn})`],
  },
  TO_GRAVE: {
    check: "c:IsAbleToGraveAsCost()",
    hint: "HINTMSG_TOGRAVE",
    op: (rsn) => [`Duel.SendtoGrave(g,${rsn})`],
  },
  BANISH: {
    check: "c:IsAbleToRemoveAsCost()",
    checkFacedown: "c:IsAbleToRemoveAsCost(POS_FACEDOWN)",
    hint: "HINTMSG_REMOVE",
    op: (rsn, _dp, pos) => [`Duel.Remove(g,${pos?.includes("FACEDOWN") ? "POS_FACEDOWN" : "POS_FACEUP"},${rsn})`],
  },
  TO_DECK: {
    check: "c:IsAbleToDeckOrExtraAsCost()",
    hint: "HINTMSG_TODECK",
    op: (rsn, deckPlace, _pos, fromOwn) => {
      const lines: string[] = [];
      if (fromOwn?.includes("HAND"))
        lines.push("local hg=g:Filter(Card.IsLocation,nil,LOCATION_HAND)", "if #hg>0 then Duel.ConfirmCards(1-tp,hg) end");
      if (fromOwn?.some((p) => p === "GRAVE" || p === "REMOVED"))
        lines.push("local gg=g:Filter(Card.IsLocation,nil,LOCATION_GRAVE+LOCATION_REMOVED)", "if #gg>0 then Duel.HintSelection(gg) end");
      const seq = deckPlace?.[0] === "DECKTOP" ? "SEQ_DECKTOP" : deckPlace?.[0] === "DECKBOT" ? "SEQ_DECKBOTTOM" : "SEQ_DECKSHUFFLE";
      lines.push(`Duel.SendtoDeck(g,nil,${seq},${rsn})`);
      return lines;
    },
  },
  TRIBUTE: {
    check: "c:IsReleasable()",
    hint: "HINTMSG_RELEASE",
    op: (rsn) => [`Duel.Release(g,${rsn})`],
  },
};

function validateProcedureCost(cost: Move) {
  const allowed: (keyof Move)[] = [
    "move",
    "cards",
    "pick",
    "count",
    "card",
    "from",
    "position",
    "deckPlace",
    "reasons",
    "pickRequires",
  ];
  for (const [key, value] of Object.entries(cost))
    if (value !== undefined && !allowed.includes(key as keyof Move)) unwritten(`summons: PROCEDURE cost with ${key}`);
}

const PROC_MONSTER_TYPES = new Set([
  "MONSTER",
  "FUSION",
  "SYNCHRO",
  "XYZ",
  "LINK",
  "RITUAL",
  "PENDULUM",
  "TUNER",
  "EFFECT",
  "NORMAL",
]);
const PROC_ST_TYPES = new Set(["SPELL", "TRAP"]);
const PROC_OFF_FIELD = new Set<Place>(["HAND", "DECK", "GRAVE", "REMOVED", "EXTRA"]);

function expandProcedurePlaces(places: Place[] | undefined): Set<Place> {
  const out = new Set<Place>();
  for (const p of places ?? []) {
    if (p === "ONFIELD") {
      out.add("MZONE");
      out.add("SZONE");
    } else {
      out.add(p);
    }
  }
  return out;
}

function areProcedureCostsDisjoint(a: Move, b: Move): boolean {
  const ownOverlap = [...expandProcedurePlaces(a.from?.own)].filter((p) => expandProcedurePlaces(b.from?.own).has(p));
  const oppoOverlap = [...expandProcedurePlaces(a.from?.opponent)].filter((p) =>
    expandProcedurePlaces(b.from?.opponent).has(p),
  );
  const allOverlap = [...ownOverlap, ...oppoOverlap];
  if (!allOverlap.length) return true;
  if (!allOverlap.every((p) => PROC_OFF_FIELD.has(p))) return false;
  const aTypes = a.card?.types;
  const bTypes = b.card?.types;
  if (!aTypes?.length || !bTypes?.length) return false;
  const aMonster = aTypes.every((t) => PROC_MONSTER_TYPES.has(t));
  const bMonster = bTypes.every((t) => PROC_MONSTER_TYPES.has(t));
  const aST = aTypes.every((t) => PROC_ST_TYPES.has(t));
  const bST = bTypes.every((t) => PROC_ST_TYPES.has(t));
  return (aMonster && bST) || (aST && bMonster);
}

type ProcCostSpec = (typeof PROC_COST_SPEC)[string];

interface PreparedProcedureCost {
  cost: Move;
  spec: ProcCostSpec;
  min: number;
  max: number;
  ownPlaces: Place[];
  ownLoc: string;
  oppoLoc: string;
  exclude: string;
  freesOwnMzone: boolean;
  spfilter: string;
  filterArgs: string;
}

function prepareProcedureCostMove(
  script: Script,
  summon: SummonMethod,
  cost: Move,
  fromExtra: boolean,
  zoneMask: string | undefined,
  allowSingleMzoneFilterCheck: boolean,
): PreparedProcedureCost {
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

  const filterExpr = expression(cost.card ?? {}, { card: "c", self: "sc", tp: "tp", dialect: script.dialect, script });
  const mzoneCheck =
    allowSingleMzoneFilterCheck && freesOwnMzone && min === 1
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

  return { cost, spec, min, max, ownPlaces, ownLoc, oppoLoc, exclude, freesOwnMzone, spfilter, filterArgs };
}

function procedureZoneCheck(fromExtra: boolean, zoneMask: string | undefined): string {
  return fromExtra
    ? "Duel.GetLocationCountFromEx(tp,tp,nil,c)>0"
    : zoneMask
      ? `Duel.GetLocationCount(tp,LOCATION_MZONE,tp,LOCATION_REASON_TOFIELD,${zoneMask})>0`
      : "Duel.GetLocationCount(tp,LOCATION_MZONE)>0";
}

function writeMultiCostProcedure(
  script: Script,
  summon: SummonMethod,
  sets: string[],
  reqExpr: string | undefined,
  fromExtra: boolean,
  zoneMask: string | undefined,
  cardFlagLine: string | undefined,
) {
  if (script.dialect.engine === "edopro") unwritten("edopro: PROCEDURE with multiple cost moves");
  const costs = summon.cost!;
  for (const cost of costs) {
    if (cost.pickRequires?.length) unwritten("summons: PROCEDURE with multiple cost moves and pickRequires");
  }
  for (let i = 0; i < costs.length; i++) {
    for (let j = i + 1; j < costs.length; j++) {
      if (!areProcedureCostsDisjoint(costs[i], costs[j])) unwritten("summons: PROCEDURE with overlapping cost moves");
    }
  }
  const freeing = costs.filter((c) => (c.from?.own ?? []).some((p) => p === "MZONE" || p === "ONFIELD") && !zoneMask);
  if (freeing.length > 1 || (freeing.length === 1 && (freeing[0].count as { min: number }).min > 1)) {
    unwritten("summons: PROCEDURE with multiple cost moves that free Monster Zones");
  }

  const prepared = costs.map((cost) => prepareProcedureCostMove(script, summon, cost, fromExtra, zoneMask, true));
  const zoneCheck = freeing.length === 0 ? procedureZoneCheck(fromExtra, zoneMask) : undefined;
  const spcon = script.fn("spcon", "e,c", [
    "if c==nil then return true end",
    "local tp=c:GetControler()",
    `return ${and([
      ...(zoneCheck ? [zoneCheck] : []),
      ...(reqExpr ? [reqExpr] : []),
      ...prepared.map(
        (m) => `Duel.IsExistingMatchingCard(${m.spfilter},tp,${m.ownLoc},${m.oppoLoc},${m.min},${m.exclude}${m.filterArgs})`,
      ),
    ])}`,
  ]);

  const flagged = prepared.map((m) => ({ ...m, flag: script.autoFlag() }));
  const indent = (n: number, line: string) => `${"\t".repeat(n)}${line}`;
  const sptgLines: string[] = [];
  for (let i = 0; i < flagged.length; i++) {
    const m = flagged[i];
    const n = i + 1;
    sptgLines.push(
      indent(i, `local g${n}=Duel.GetMatchingGroup(${m.spfilter},tp,${m.ownLoc},${m.oppoLoc},${m.exclude}${m.filterArgs})`),
      indent(i, `Duel.Hint(HINT_SELECTMSG,tp,${m.spec.hint})`),
      indent(i, `local sg${n}=g${n}:CancelableSelect(tp,${m.min},${m.max},nil)`),
      indent(i, `if sg${n} then`),
    );
  }
  const inner = flagged.length;
  for (let i = 0; i < flagged.length; i++) {
    const m = flagged[i];
    const n = i + 1;
    sptgLines.push(
      indent(inner, `for tc in aux.Next(sg${n}) do`),
      indent(inner + 1, `tc:RegisterFlagEffect(${m.flag},RESET_EVENT+RESETS_STANDARD,0,1)`),
      indent(inner, "end"),
    );
  }
  sptgLines.push(indent(inner, "local sg=Group.CreateGroup()"));
  for (let i = 0; i < flagged.length; i++) sptgLines.push(indent(inner, `sg:Merge(sg${i + 1})`));
  sptgLines.push(indent(inner, "sg:KeepAlive()"), indent(inner, "e:SetLabelObject(sg)"), indent(inner, "return true"));
  for (let i = flagged.length - 1; i >= 0; i--) sptgLines.push(indent(i, "end"));
  sptgLines.push("return false");
  const sptg = script.fn("sptg", "e,tp,eg,ep,ev,re,r,rp,chk,c", sptgLines);

  const spopLines: string[] = [...(cardFlagLine ? [cardFlagLine] : []), "local all=e:GetLabelObject()", "local g"];
  for (const m of flagged) {
    const cflag = script.fn("cflag", "c", [`return c:GetFlagEffect(${m.flag})>0`]);
    spopLines.push(
      `g=all:Filter(${cflag},nil)`,
      ...m.spec.op(reasonMask(m.cost), m.cost.deckPlace, m.cost.position, m.ownPlaces),
    );
  }
  spopLines.push("all:DeleteGroup()");
  const spop = script.fn("spop", "e,tp,eg,ep,ev,re,r,rp,c", spopLines);

  sets.push(`SetCondition(${spcon})`, `SetTarget(${sptg})`, `SetOperation(${spop})`);
  script.effect(sets);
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

  const limitFlag = script.summonLimitFlag;
  const limitCond = limitFlag ? `Duel.GetFlagEffect(tp,${limitFlag})==0` : undefined;
  const cardFlagLine = limitFlag
    ? `e:GetHandler():RegisterFlagEffect(${limitFlag},RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD+RESET_PHASE+PHASE_END,0,1)`
    : undefined;
  const rawReqExpr = summon.requires?.length
    ? conditions(summon.requires, { script, tp: "tp", globalCheck: createGlobalCheckResolver(script, "tp") })
    : undefined;
  const reqExpr = limitCond || rawReqExpr ? and([...(limitCond ? [limitCond] : []), ...(rawReqExpr ? [rawReqExpr] : [])]) : undefined;
  const fromExtra = summon.from.includes("EXTRA");

  if (!summon.cost?.length) {
    const locCheck = procedureZoneCheck(fromExtra, zoneMask);
    const spcon = script.fn("spcon", "e,c", [
      "if c==nil then return true end",
      "local tp=c:GetControler()",
      `return ${and([locCheck, ...(reqExpr ? [reqExpr] : [])])}`,
    ]);
    sets.push(`SetCondition(${spcon})`);
    if (cardFlagLine) {
      const spop = script.fn("spop", "e,tp,eg,ep,ev,re,r,rp,c", [cardFlagLine]);
      sets.push(`SetOperation(${spop})`);
    }
    script.effect(sets);
    return;
  }

  if (summon.cost.length > 1) {
    writeMultiCostProcedure(script, summon, sets, reqExpr, fromExtra, zoneMask, cardFlagLine);
    return;
  }

  const cost = summon.cost[0];
  const { spec, min, max, ownPlaces, ownLoc, oppoLoc, exclude, freesOwnMzone, spfilter, filterArgs } = prepareProcedureCostMove(
    script,
    summon,
    cost,
    fromExtra,
    zoneMask,
    true,
  );

  const needZoneCheck = !(freesOwnMzone && min === 1);
  const zoneCheck = fromExtra && freesOwnMzone ? undefined : procedureZoneCheck(fromExtra, zoneMask);

  let spconLines: string[];
  let sptgLines: string[];
  if (cost.pickRequires?.length) {
    if (script.dialect.engine === "edopro") unwritten("edopro: PROCEDURE cost with pickRequires");
    const refName = cost.cards && "ref" in cost.cards ? cost.cards.ref : "CHOSEN1";
    const freeCheck = freesOwnMzone
      ? fromExtra && summon.from.length > 1
        ? "(e:GetHandler():IsLocation(LOCATION_EXTRA) and Duel.GetLocationCountFromEx(tp,tp,sg,e:GetHandler())>0 or not e:GetHandler():IsLocation(LOCATION_EXTRA) and Duel.GetMZoneCount(tp,sg)>0)"
        : fromExtra
          ? "Duel.GetLocationCountFromEx(tp,tp,sg,e:GetHandler())>0"
          : "Duel.GetMZoneCount(tp,sg)>0"
      : undefined;
    const { fn: gcheck, args: gArgs } = compilePickRequires(
      script,
      cost.pickRequires,
      refName,
      { min, max },
      { self: "sc", tp: "tp", dialect: script.dialect, script, effect: "e" },
      { script, tp: "tp", e: "e" },
      { extraCheck: freeCheck },
    );
    const gTrail = gArgs.length ? `,${gArgs.join(",")}` : "";
    spconLines = [
      `local g=Duel.GetMatchingGroup(${spfilter},tp,${ownLoc},${oppoLoc},${exclude}${filterArgs})`,
      `return ${and([...(!freesOwnMzone && needZoneCheck && zoneCheck ? [zoneCheck] : []), ...(reqExpr ? [reqExpr] : []), `g:CheckSubGroup(${gcheck},${min},${max}${gTrail})`])}`,
    ];
    sptgLines = [
      `local g=Duel.GetMatchingGroup(${spfilter},tp,${ownLoc},${oppoLoc},${exclude}${filterArgs})`,
      `Duel.Hint(HINT_SELECTMSG,tp,${spec.hint})`,
      `local sg=g:SelectSubGroup(tp,${gcheck},true,${min},${max}${gTrail})`,
      "if sg then",
      "\tsg:KeepAlive()",
      "\te:SetLabelObject(sg)",
      "\treturn true",
      "else return false end",
    ];
  } else {
    ({ spconLines, sptgLines } = script.dialect.procedures.procedureCostSelection(script, {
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
    }));
  }

  const spcon = script.fn("spcon", "e,c", ["if c==nil then return true end", "local tp=c:GetControler()", ...spconLines]);
  const sptg = script.fn("sptg", "e,tp,eg,ep,ev,re,r,rp,chk,c", sptgLines);
  const spop = script.fn("spop", "e,tp,eg,ep,ev,re,r,rp,c", [
    ...(cardFlagLine ? [cardFlagLine] : []),
    "local g=e:GetLabelObject()",
    ...spec.op(reasonMask(cost), cost.deckPlace, cost.position, ownPlaces),
    "g:DeleteGroup()",
  ]);

  sets.push(`SetCondition(${spcon})`, `SetTarget(${sptg})`, `SetOperation(${spop})`);
  script.effect(sets);
}
