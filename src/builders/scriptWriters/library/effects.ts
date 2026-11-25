import type {
  Applied,
  CardFilter,
  CardSchema,
  Computed,
  EffectSchema,
  Limit,
  Need,
  Value,
} from "../../../lib/cardSchema.js";
import { and, mask, Script, unwritten } from "./emit.js";
import {
  cardRefExpr,
  type CheckedEffect,
  conditions,
  type ConditionContext,
  player,
  valueExpr,
} from "./conditions.js";
import { expression, filterFunction, NUMBER_GETTERS, targetFunction } from "./filters.js";
import { collectCountedNeeds, createMoveContext, writeCost, writeOperation, writeTarget } from "./moves.js";
import { constant, locations } from "./tables.js";

/**
 * Compiles `EffectSchema` entries into YGOPro/dialect `Effect` registrations in `s.initial_effect(c)` (and
 * temporary card/player effects in `moves.ts`): Phase 2 passive effects (`CONTINUOUS`, `CONDITION`,
 * `UNCLASSIFIED`), plus Phase 3 activated effects (`ACTIVATE`, `IGNITION`, `QUICK`, `TRIGGER`, `FLIP`).
 */
export function writeEffect(script: Script, card: CardSchema, effect: EffectSchema) {
  if (effect.held) unwritten("effects: an effect another effect gives (held)");
  if (effect.global) unwritten("effects: a global check (global)");
  if (effect.fromProcedure) unwritten("effects: registered by a procedure (fromProcedure)");
  if (effect.inSummons) unwritten("effects: read into the card's summons too (inSummons)");
  if (effect.unread?.length) unwritten(`effects: something not read in a ${effect.kind} effect`);
  switch (effect.kind) {
    case "CONTINUOUS":
    case "CONDITION":
    case "UNCLASSIFIED":
      return writeApplying(script, card, effect);
    case "ACTIVATE":
      return writeActivation(script, card, effect);
    case "IGNITION":
    case "QUICK":
    case "TRIGGER":
    case "FLIP":
      return writeActivatedEffect(script, card, effect);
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

/** Translates a `Limit` into `SetCountLimit(...)` using the dialect for `TURN`/`DUEL` + `COPY`/`NAME` and handling `CHAIN`/`CARD`/shared-ID limits. */
function limitCall(script: Script, limit: Limit): string {
  if (limit.per === "TWO_TURNS" || limit.per === "WHILE_FACE_UP") {
    unwritten(`effects: a limit per ${limit.per}`);
  }
  if (limit.per === "CHAIN") {
    if (limit.shared !== "COPY" && limit.shared !== "CARD" && limit.shared !== "NAME") {
      unwritten(`effects: CHAIN limit shared with ${limit.shared}`);
    }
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

// ---- what applies ----

interface ValueChecks {
  params: string;
  effect?: CheckedEffect;
  summonType?: string;
  r?: string;
  checked?: string;
  /** Standard aux functions for some checks (by their JSON), resolved per dialect via `dialect.auxHelper`. */
  aux?: Record<string, string>;
}

interface EffectSpec {
  values: ("NONE" | "NUMBER" | "CONSTANT" | "COMPUTED" | "FILTER" | "DYNAMIC")[];
  checks?: ValueChecks;
  players?: { target?: string };
  /** Why an effect on this card gets no range even when RML gives it one. */
  noRange?: string;
  /** Whether INDESTRUCTABLE_COUNT requires SetCountLimit. */
  hasCountLimit?: boolean;
}

const byPlayer = (side: string) => JSON.stringify([{ effect: { player: side } }]);
const bySummon = (method: string) => JSON.stringify([{ summonType: [method] }]);
/** What an effect that would destroy or target the card is given: effect `re`, reason `r`, and player `rp`. */
const REASON_EFFECT: Omit<ValueChecks, "aux"> = { params: "e,re,rp", effect: { name: "re", player: "rp" } };
const REASON_DESTROY: Omit<ValueChecks, "aux"> = { params: "e,re,r,rp", effect: { name: "re", player: "rp" }, r: "r" };

const EFFECTS: Record<string, EffectSpec> = {
  UPDATE_ATTACK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  UPDATE_DEFENSE: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  UPDATE_LEVEL: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  UPDATE_RANK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  SET_ATTACK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  SET_DEFENSE: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  SET_ATTACK_FINAL: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  SET_DEFENSE_FINAL: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  SET_BASE_ATTACK: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  SET_BASE_DEFENSE: { values: ["NUMBER", "COMPUTED", "DYNAMIC"] },
  CHANGE_RACE: { values: ["NUMBER", "CONSTANT"] },
  CHANGE_ATTRIBUTE: { values: ["NUMBER", "CONSTANT"] },
  CHANGE_LEVEL: { values: ["NUMBER", "DYNAMIC"] },
  ADD_ATTRIBUTE: { values: ["NUMBER", "CONSTANT"] },
  ADD_RACE: { values: ["NUMBER", "CONSTANT"] },
  ADD_SETCODE: { values: ["NUMBER"] },
  ADD_CODE: { values: ["NUMBER"] },
  ADD_TYPE: { values: ["NUMBER", "CONSTANT"] },
  REMOVE_TYPE: { values: ["NUMBER", "CONSTANT"] },
  EXTRA_ATTACK: { values: ["NUMBER", "DYNAMIC"] },
  EXTRA_ATTACK_MONSTER: { values: ["NUMBER", "DYNAMIC"] },
  ATTACK_ALL: { values: ["NUMBER", "FILTER"] },
  CHANGE_CODE: { values: ["NUMBER", "CONSTANT"] },
  ADD_FUSION_CODE: { values: ["NUMBER"] },
  DISABLE: { values: ["NONE", "NUMBER", "FILTER"] },
  DISABLE_EFFECT: { values: ["NONE", "CONSTANT", "NUMBER"] },
  CANNOT_TRIGGER: { values: ["NONE", "NUMBER", "FILTER"] },
  CANNOT_DISABLE: { values: ["NONE", "NUMBER"] },
  CANNOT_INACTIVATE: { values: ["NONE", "NUMBER"] },
  CANNOT_DISEFFECT: { values: ["NONE", "NUMBER"] },
  CANNOT_TO_HAND: { values: ["NONE", "NUMBER"] },
  CANNOT_TO_DECK: { values: ["NONE", "NUMBER"] },
  CANNOT_TO_GRAVE: { values: ["NONE", "NUMBER"] },
  CANNOT_REMOVE: { values: ["NONE", "NUMBER"] },
  CANNOT_RELEASE: { values: ["NONE", "NUMBER"] },
  CANNOT_USE_AS_COST: { values: ["NONE", "NUMBER"] },
  CANNOT_SUMMON: { values: ["NONE", "NUMBER"] },
  CANNOT_MSET: { values: ["NONE", "NUMBER"] },
  CANNOT_SSET: { values: ["NONE", "NUMBER"] },
  CANNOT_FLIP_SUMMON: { values: ["NONE", "NUMBER"] },
  CANNOT_DRAW: { values: ["NONE", "NUMBER"] },
  CANNOT_CHANGE_CONTROL: { values: ["NONE", "NUMBER"] },
  UNRELEASABLE_SUM: { values: ["NUMBER", "NONE"] },
  UNRELEASABLE_NONSUM: { values: ["NUMBER", "NONE"] },
  DEFENSE_ATTACK: { values: ["NONE", "NUMBER"] },
  MUST_ATTACK: { values: ["NONE", "NUMBER"] },
  AVOID_BATTLE_DAMAGE: { values: ["NUMBER", "NONE"] },
  NO_BATTLE_DAMAGE: { values: ["NUMBER", "NONE"] },
  CHANGE_BATTLE_DAMAGE: { values: ["NUMBER", "CONSTANT"] },
  REFLECT_BATTLE_DAMAGE: { values: ["NUMBER", "NONE"] },
  ONLY_BE_ATTACKED: { values: ["NONE", "NUMBER"] },
  LEAVE_FIELD_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
  TO_GRAVE_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
  REMOVE_REDIRECT: { values: ["CONSTANT", "NUMBER"] },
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
  CANNOT_DIRECT_ATTACK: { values: ["NUMBER"] },
  CANNOT_BE_FUSION_MATERIAL: { values: ["NUMBER"], players: { target: "e,c" } },
  CANNOT_BE_SYNCHRO_MATERIAL: { values: ["NUMBER"], players: { target: "e,c" } },
  CANNOT_BE_XYZ_MATERIAL: { values: ["NUMBER"], players: { target: "e,c" } },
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
  CANNOT_ATTACK_ANNOUNCE: { values: ["NONE"], players: { target: "e,c" } },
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
      aux: Object.fromEntries(
        Object.entries({ FUSION: "fus", RITUAL: "rit", SYNCHRO: "syn", XYZ: "xyz", PENDULUM: "pen", LINK: "link" }).map(
          ([method, prefix]) => [bySummon(method), `aux.${prefix}limit`],
        ),
      ),
    },
  },
  CANNOT_SPECIAL_SUMMON: { values: ["NONE"], players: { target: "e,c,sump,sumtype,sumpos,targetp,se" } },
  CANNOT_ACTIVATE: { values: [], checks: { params: "e,re,tp", effect: { name: "re", player: "tp" } }, players: {} },
};

const HANDLER_PLAYER = "e:GetHandlerPlayer()";

function writeApplying(script: Script, card: CardSchema, effect: EffectSchema) {
  only(effect, ["from", "applies", "requires", "flags", "description"], `a ${effect.kind} effect`);
  if (!effect.applies?.length) unwritten(`effects: a ${effect.kind} effect that applies nothing`);
  // Non-CONDITION effects should only carry explicit property flags we support cleanly
  if (effect.kind !== "CONDITION" && effect.flags?.length) {
    const allowed = new Set(["CANNOT_DISABLE", "UNCOPYABLE", "CLIENT_HINT", "IGNORE_IMMUNE", "SET_AVAILABLE", "SINGLE_RANGE"]);
    if (effect.flags.some((f) => !allowed.has(f))) unwritten(`effects: a ${effect.kind} effect with flags ${effect.flags.join(",")}`);
  }
  const counted = collectCountedNeeds(effect);
  const condition = effect.requires?.length
    ? script.fn("con", "e", [`return ${conditions(effect.requires, { script, tp: HANDLER_PLAYER, counted })}`])
    : undefined;
  for (const applied of effect.applies) {
    for (const sets of buildAppliedSets(script, card, effect, applied, condition, counted, false)) {
      script.effect(sets);
    }
  }
}

/**
 * Generates statements creating, resetting, and registering temporary effects for `moves.ts` (`GIVE_EFFECT` /
 * `PLAYER_EFFECT`).
 */
export function writeTemporaryEffectLines(
  script: Script,
  card: CardSchema | undefined,
  ownerVar: string,
  targetVar: string,
  eff: EffectSchema,
  resetExpr?: string,
  targetTp?: string,
  refs?: Record<string, string>,
  singleRefs?: Set<string>,
): string[] {
  if (!eff.applies?.length) unwritten("moves: GIVE_EFFECT/PLAYER_EFFECT without applies");
  const counted = collectCountedNeeds(eff);
  const condition = eff.requires?.length
    ? script.fn("con", "e", [`return ${conditions(eff.requires, { script, tp: HANDLER_PLAYER, counted, refs, singleRefs })}`])
    : undefined;
  const lines: string[] = [];
  let idx = 1;
  for (const applied of eff.applies) {
    for (const sets of buildAppliedSets(script, card, eff, applied, condition, counted, true, resetExpr, refs, singleRefs)) {
      const eVar = `e${idx++}`;
      lines.push(`local ${eVar}=Effect.CreateEffect(${ownerVar})`);
      for (const s of sets) lines.push(`${eVar}:${s}`);
      if (targetTp) lines.push(`Duel.RegisterEffect(${eVar},${targetTp})`);
      else lines.push(`${targetVar}:RegisterEffect(${eVar})`);
    }
  }
  return lines;
}

/** Builds `Set*` call lists for one `Applied` item (returning usually 1 effect, occasionally empty when dialect emits a helper). */
function buildAppliedSets(
  script: Script,
  card: CardSchema | undefined,
  effect: EffectSchema,
  applied: Applied,
  condition: string | undefined,
  counted: Need[],
  temporary: boolean,
  resetExpr?: string,
  refs?: Record<string, string>,
  singleRefs?: Set<string>,
): string[][] {
  const code = applied.effect;
  if (code === "GRANT" || code === "ACTIVATE_AS_QUICK") unwritten(`effects: EFFECT_${code} isn't written yet`);
  const spec = EFFECTS[code] ?? unwritten(`effects: EFFECT_${code} isn't written yet`);
  const from = effect.from ?? [];

  if (
    !temporary &&
    card &&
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
      ...(resetExpr ? [`SetReset(${resetExpr})`] : []),
    ];
    return [sets];
  }

  const flags = [...(effect.flags ?? []).map(flag)];
  if (applied.noTurnReset) flags.push(flag("NO_TURN_RESET"));
  const sets: string[] = [];
  const to = applied.to;

  if (to === "THIS_CARD") {
    if (applied.cards && code !== "DOUBLE_TRIBUTE" && code !== "NONTUNER") {
      unwritten(`effects: the cards EFFECT_${code} on this card is about`);
    }
    sets.push("SetType(EFFECT_TYPE_SINGLE)");
    if (from.length && !spec.noRange && !temporary) {
      flags.unshift(flag("SINGLE_RANGE"));
      sets.push(`SetRange(${locations(from)})`);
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
  } else if (to === "DUEL") {
    sets.push("SetType(EFFECT_TYPE_FIELD)");
    if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
    if (applied.cards) {
      const tf = targetFunction(script, applied.cards, "tg");
      if (tf !== "nil") sets.push(`SetTarget(${tf})`);
    }
  } else if (typeof to === "object" && "places" in to) {
    if (!from.length && !temporary) unwritten("effects: a field effect that works from wherever the card is");
    sets.push("SetType(EFFECT_TYPE_FIELD)");
    if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
    sets.push(`SetTargetRange(${locations(to.places.own)},${locations(to.places.opponent)})`);
    if (applied.cards) {
      const target = targetFunction(script, applied.cards, "tg");
      if (target !== "nil") sets.push(`SetTarget(${target})`);
    }
  } else if (typeof to === "object" && "players" in to) {
    if (!from.length && !temporary) unwritten("effects: an effect on players that works from wherever the card is");
    const side = to.players;
    const [ownBool, oppoBool] = side === "BOTH" ? [true, true] : side === "OWN" ? [true, false] : [false, true];
    if (code === "EXTRA_SUMMON_COUNT") {
      // Tensu idiom: FIELD effect with Location target ranges (no PLAYER_TARGET) and description
      const desc = effect.description !== undefined && card ? description(card, effect.description) : script.stringId();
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
      if (resetExpr) sets.push(`SetReset(${resetExpr})`);
      return [sets];
    }
    if (code === "CANNOT_ATTACK_ANNOUNCE" && applied.cards) {
      // Elfnote June Pride (c5559570.lua): checks attacking monsters across MZone(s), no PLAYER_TARGET
      sets.push("SetType(EFFECT_TYPE_FIELD)");
      if (from.length && !temporary) sets.push(`SetRange(${locations(from)})`);
      sets.push(`SetTargetRange(${ownBool ? "LOCATION_MZONE" : "0"},${oppoBool ? "LOCATION_MZONE" : "0"})`);
      sets.push(`SetTarget(${targetFunction(script, applied.cards, "antg")})`);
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
      if (applied.cards) {
        if (!spec.players.target) unwritten(`effects: the cards EFFECT_${code} on players is about`);
        sets.push(`SetTarget(${targetFunction(script, applied.cards, "splimit", spec.players.target)})`);
      }
    }
  } else {
    unwritten(`effects: an effect on ${typeof to === "string" ? to : Object.keys(to)[0]}`);
  }

  sets.push(`SetCode(${constant("EFFECT_", code)})`);
  if (flags.length) sets.splice(1, 0, `SetProperty(${mask(flags)})`);
  if (spec.hasCountLimit) {
    const ct = typeof applied.value === "number" ? applied.value : 1;
    sets.push(`SetCountLimit(${ct})`);
  }
  if (condition) sets.push(`SetCondition(${condition})`);
  if (resetExpr) sets.push(`SetReset(${resetExpr})`);

  const value = writeValue(script, code, spec, applied, counted, refs, singleRefs);
  if (value !== undefined) sets.push(`SetValue(${value})`);
  return [sets];
}

function targetFunctionWithMaterial(script: Script, filter: CardFilter, material: "SYNCHRO", prefix: string): string {
  const expr = expression(filter, { card: "c", material, dialect: script.dialect, script });
  if (expr === "true") return "nil";
  return script.fn(prefix, "e,c", [`return ${expr}`]);
}

/** The effect's value, as `SetValue` receives it (`undefined` for none). */
function writeValue(
  script: Script,
  code: string,
  spec: EffectSpec,
  applied: Applied,
  counted: Need[],
  refs?: Record<string, string>,
  singleRefs?: Set<string>,
): string | undefined {
  const { value, requires, to } = applied;
  const can = (form: EffectSpec["values"][number]) => {
    if (!spec.values.includes(form)) unwritten(`effects: EFFECT_${code} with a value of the form ${form}`);
  };

  if (code === "INDESTRUCTABLE_COUNT") {
    if (!requires?.length) return "1";
    const checks = spec.checks!;
    const holds = conditions(requires, { script, tp: HANDLER_PLAYER, effect: checks.effect, r: checks.r, counted });
    return script.fn("valcon", checks.params, [`return ${holds}`]);
  }

  if (code === "DOUBLE_TRIBUTE") {
    const inner = requires?.length
      ? conditions(requires, { script, tp: HANDLER_PLAYER, checked: "c", counted })
      : value && typeof value === "object" && !("computed" in value) && !("value" in value) && !("fixed" in value)
        ? expression(value as CardFilter, { card: "c", self: "ec", tp: HANDLER_PLAYER, dialect: script.dialect, script })
        : "true";
    const full = inner === "true" ? "(ec:IsFaceup() or c:GetControler()==ec:GetControler())" : `${inner} and (ec:IsFaceup() or c:GetControler()==ec:GetControler())`;
    return script.fn("dtval", "e,c", ["local ec=e:GetHandler()", `return ${full}`]);
  }

  if (code === "NONTUNER" && value === undefined && !requires?.length) {
    return script.fn("tnval", "e,c", ["return e:GetHandler():IsControler(c:GetControler())"]);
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
    if (aux) return aux;
    const context: ConditionContext = {
      script,
      tp: HANDLER_PLAYER,
      effect: checks.effect,
      summonType: checks.summonType,
      r: checks.r,
      checked: checks.checked,
      counted,
    };
    const holds = conditions(requires, context);
    if (holds === "false" && spec.values.includes("NONE")) return undefined;
    return script.fn("val", checks.params, [`return ${holds}`]);
  }

  if (value === undefined) {
    if (code === "DISABLE_EFFECT") return "RESET_TURN_SET";
    can("NONE");
    return undefined;
  }
  if (typeof value === "number") {
    can("NUMBER");
    return String(value);
  }
  if (typeof value === "string") {
    can("CONSTANT");
    return value;
  }
  if ("computed" in value) {
    can("COMPUTED");
    return script.fn("val", "e,c", [`return ${computed(script, value.computed)}`]);
  }
  if ("value" in value || "fixed" in value) {
    can("DYNAMIC");
    const vExpr = "value" in value ? value.value : value.fixed;
    const lua = valueExpr(vExpr, {
      script,
      tp: HANDLER_PLAYER,
      checked: "c",
      refs: { AFFECTED_CARD: "c", ...(refs ?? {}) },
      singleRefs,
      counted,
    });
    if ("fixed" in value) return lua;
    return /\b(e|c)\b/.test(lua) ? script.fn("val", "e,c", [`return ${lua}`]) : lua;
  }
  can("FILTER");
  const filter = value as CardFilter;
  return script.fn("val", "e,c", [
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
  const ctx: ConditionContext = { script, tp: HANDLER_PLAYER, checked: "c", refs: { AFFECTED_CARD: "c" } };
  if ("matching" in per) {
    const { from, card, ofAffectedController } = per.matching;
    const tp = ofAffectedController ? "c:GetControler()" : HANDLER_PLAYER;
    const { notSelf, cleaned } = splitNotSelfFilter(card);
    const f = filterFunction(script, cleaned, { self: "e:GetHandler()", tp, dialect: script.dialect, script }, "cfilter");
    const exc = notSelf ? "e:GetHandler()" : "nil";
    const count = `Duel.GetMatchingGroupCount(${f},${tp},${locations(from.own)},${locations(from.opponent)},${exc})`;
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

// ---- Phase 3 activated effects & Spell/Trap activations ----

const EVENT_PHASES = new Set(["DRAW", "STANDBY", "MAIN1", "MAIN2", "END", "BATTLE", "BATTLE_START"]);

function eventCode(event: string): string {
  if (event === "FREE_CHAIN") return "EVENT_FREE_CHAIN";
  if (event === "PHASE_START_DRAW") return "EVENT_PHASE_START+PHASE_DRAW";
  if (event === "PHASE_BATTLE_START") return "EVENT_PHASE+PHASE_BATTLE_START";
  if (event.startsWith("PHASE_")) {
    const phase = event.slice("PHASE_".length);
    if (EVENT_PHASES.has(phase)) return `EVENT_PHASE+${constant("PHASE_", phase)}`;
  }
  return constant("EVENT_", event);
}

function hintTiming(offered: { own: string[]; opponent: string[] }): string | undefined {
  if (!offered.own.length && !offered.opponent.length) return undefined;
  const toMask = (items: string[]) =>
    items.length ? mask(items.map((x) => (x === "CHECK_MONSTER" ? "TIMINGS_CHECK_MONSTER" : constant("TIMING_", x)))) : "0";
  return `SetHintTiming(${toMask(offered.own)},${toMask(offered.opponent)})`;
}

/** Handles `ACTIVATE` (plain Continuous/Field, Equip Spell with `SetOperationInfo`, and Spell/Trap cards with effects). */
function writeActivation(script: Script, card: CardSchema, effect: EffectSchema) {
  const printed = card.printed;
  if (printed.kind === "MONSTER") unwritten("effects: a monster's activation");
  const equip = printed.kind === "SPELL" && printed.subType === "EQUIP";
  if (equip && !effect.does?.some((p) => p.moves?.some((m) => m.move !== "EQUIP"))) {
    return writeSimpleEquipActivation(script, card, effect);
  }
  if (!effect.does?.length && !effect.cost?.length && !effect.legal?.length && !effect.requires?.length) {
    if (!["CONTINUOUS", "FIELD"].includes(printed.subType)) unwritten(`effects: a plain ${printed.subType} ${printed.kind}'s activation`);
    if (effect.event !== "FREE_CHAIN") unwritten(`effects: an activation on ${effect.event}`);
    if (effect.speed !== (printed.kind === "SPELL" ? 1 : 2)) unwritten(`effects: a ${printed.kind} activated at Spell Speed ${effect.speed}`);
    only(effect, ["speed", "event", "description", "limit"], "an activation");
    const sets = ["SetType(EFFECT_TYPE_ACTIVATE)", "SetCode(EVENT_FREE_CHAIN)"];
    if (effect.description !== undefined) sets.push(`SetDescription(${description(card, effect.description)})`);
    if (effect.limit) sets.push(limitCall(script, effect.limit));
    script.effect(sets);
    return;
  }
  writeActivatedEffect(script, card, effect);
}

/**
 * Shared writer for all activated effects: `ACTIVATE` with effects (Normal/Quick/Field/Continuous/Trap/Counter),
 * `IGNITION`, `QUICK`, `TRIGGER`, and `FLIP`.
 */
function writeActivatedEffect(script: Script, card: CardSchema, effect: EffectSchema) {
  only(
    effect,
    [
      "speed",
      "event",
      "eventOf",
      "from",
      "limit",
      "flags",
      "categories",
      "declares",
      "description",
      "cost",
      "costChecks",
      "does",
      "requires",
      "legal",
    ],
    `a ${effect.kind} effect`,
  );

  if (effect.event === "MERGED" || effect.merged) unwritten("effects: MERGED event (Job 5)");
  if (effect.replaces) unwritten("effects: replacement effect (Job 5)");
  if (effect.alsoLimit) unwritten("effects: alsoLimit (Job 5)");
  if (effect.modes?.length) unwritten("effects: modal effect (Job 5)");

  const sets: string[] = [];
  if (effect.description !== undefined) sets.push(`SetDescription(${description(card, effect.description)})`);
  if (effect.categories?.length) sets.push(`SetCategory(${mask(effect.categories.map((c) => constant("CATEGORY_", c)))})`);

  switch (effect.kind) {
    case "ACTIVATE":
      sets.push("SetType(EFFECT_TYPE_ACTIVATE)");
      sets.push(`SetCode(${eventCode(effect.event ?? "FREE_CHAIN")})`);
      break;
    case "IGNITION":
      sets.push("SetType(EFFECT_TYPE_IGNITION)");
      if (effect.from?.length) sets.push(`SetRange(${locations(effect.from)})`);
      break;
    case "QUICK": {
      const suffix = effect.mandatory ? "EFFECT_TYPE_QUICK_F" : "EFFECT_TYPE_QUICK_O";
      sets.push(`SetType(${suffix})`);
      sets.push(`SetCode(${eventCode(effect.event ?? "FREE_CHAIN")})`);
      if (effect.from?.length) sets.push(`SetRange(${locations(effect.from)})`);
      break;
    }
    case "TRIGGER": {
      if (!effect.event) unwritten("effects: TRIGGER without event");
      const scope = effect.eventOf === "SELF" ? "EFFECT_TYPE_SINGLE" : "EFFECT_TYPE_FIELD";
      const suffix = effect.mandatory ? "EFFECT_TYPE_TRIGGER_F" : "EFFECT_TYPE_TRIGGER_O";
      sets.push(`SetType(${scope}+${suffix})`);
      sets.push(`SetCode(${eventCode(effect.event)})`);
      if (effect.from?.length && scope === "EFFECT_TYPE_FIELD") sets.push(`SetRange(${locations(effect.from)})`);
      break;
    }
    case "FLIP": {
      sets.push(effect.mandatory ? "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_FLIP)" : "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_FLIP+EFFECT_TYPE_TRIGGER_O)");
      break;
    }
  }

  const propFlags = [...(effect.flags ?? [])];
  if (effect.targets && !propFlags.includes("CARD_TARGET")) propFlags.unshift("CARD_TARGET");
  if (propFlags.length) sets.push(`SetProperty(${mask(propFlags.map(flag))})`);

  const hint = hintTiming(effect.offered);
  if (hint) sets.push(hint);
  if (effect.limit) sets.push(limitCall(script, effect.limit));

  const moveCtx = createMoveContext(script, card, effect);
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
    });
    sets.push(`SetCondition(${script.fn("condition", "e,tp,eg,ep,ev,re,r,rp", [`return ${condExpr}`])})`);
  }

  const costFn = writeCost(moveCtx);
  if (costFn) sets.push(`SetCost(${costFn})`);

  const targetFn = writeTarget(moveCtx);
  if (targetFn) sets.push(`SetTarget(${targetFn})`);

  const opFn = writeOperation(moveCtx);
  if (opFn) sets.push(`SetOperation(${opFn})`);

  script.effect(sets);
}

function description(card: CardSchema, id: number): string {
  return Math.floor(id / 16) === card.code ? `aux.Stringid(id,${id % 16})` : String(id);
}

/**
 * Simple Equip Spell activation: targets a matching face-up monster in MZone, sets `CATEGORY_EQUIP` operation info
 * (`c4614116.lua` line 43), and equips itself on resolution.
 */
function writeSimpleEquipActivation(script: Script, card: CardSchema, effect: EffectSchema) {
  only(effect, ["speed", "event", "description", "limit", "flags", "categories", "does", "legal"], "an Equip Spell's activation");
  if (effect.event !== "FREE_CHAIN") unwritten(`effects: an activation on ${effect.event}`);
  const sets = ["SetType(EFFECT_TYPE_ACTIVATE)", "SetCode(EVENT_FREE_CHAIN)"];
  if (effect.description !== undefined) sets.push(`SetDescription(${description(card, effect.description)})`);
  if (effect.limit) sets.push(limitCall(script, effect.limit));

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same([...(effect.flags ?? [])].sort(), ["CARD_TARGET", "CONTINUOUS_TARGET"]) || !same(effect.categories, ["EQUIP"]))
    unwritten("effects: an Equip Spell's activation with other flags or categories");
  const equip = { move: "EQUIP", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", to: { ref: "TARGET" } };
  if (!same(effect.does, [{ part: 1, level: "EFFECT", optional: false, moves: [equip] }]))
    unwritten("effects: an Equip Spell's activation that does more than equip it to its target");
  const legal = effect.legal ?? [];
  const need = legal.length === 1 && "atLeast" in legal[0] && legal[0].atLeast === 1 && "matching" in legal[0].of ? legal[0].of.matching : undefined;
  if (!need || need.count !== 1 || !need.targetable || need.viewOf) unwritten("effects: an Equip Spell's activation with other legality");
  const sides = (["own", "opponent"] as const).filter((side) => need.from[side]?.length);
  if (sides.some((side) => !same(need.from[side], ["MZONE"]))) unwritten("effects: an Equip Spell that targets elsewhere than a Monster Zone");

  const { notSelf, cleaned } = splitNotSelfFilter(need.card);
  const f = filterFunction(script, cleaned, { self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script }, "eqfilter");
  const exc = notSelf ? "e:GetHandler()" : "nil";
  const where = `${f},${tpOr()},${locations(need.from.own)},${locations(need.from.opponent)}`;
  function tpOr() {
    return "tp";
  }
  const is = (c: string) => expression(need.card, { card: c, self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script });
  const controller = sides.length === 2 ? [] : [`chkc:IsControler(${sides[0] === "own" ? "tp" : "1-tp"})`];
  const target = script.fn("target", "e,tp,eg,ep,ev,re,r,rp,chk,chkc", [
    `if chkc then return ${and(["chkc:IsLocation(LOCATION_MZONE)", ...controller, is("chkc")].filter((x) => x !== "true"))} end`,
    `if chk==0 then return Duel.IsExistingTarget(${where},1,${exc}) end`,
    "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_EQUIP)",
    `Duel.SelectTarget(tp,${where},1,1,${exc})`,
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
