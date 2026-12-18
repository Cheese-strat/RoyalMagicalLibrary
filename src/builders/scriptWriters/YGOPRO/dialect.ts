import type { CardFilter, CardSchema, Limit, Material, Place } from "../../../lib/cardSchema.js";
import type { Check, ScriptDialect, Term } from "../library/dialect.js";
import { and, atomic, hex, or, Script, unwritten } from "../library/emit.js";
import { expression, filterFunction } from "../library/filters.js";
import { bounds, codeOf, MANY, materialWithTunerRole, sorted } from "../library/summons.js";
import { locations, type MaterialSummon } from "../library/tables.js";

/**
 * The Card method a material filter of each Summon checks with in YGOPro (`procedure.lua`), for each check that has one
 * of its own: a Fusion sees a material's Fusion Attribute (what Fusion Substitutes and "also treated as" give it), a
 * Link Summon its Link Race. YGOPro has no `IsFusionRace`, `IsSynchroAttribute`, or `IsXyzAttribute`.
 */
const MATERIAL_METHODS: Record<MaterialSummon, Partial<Record<string, string>>> = {
  FUSION: {
    IsType: "IsFusionType",
    IsSetCard: "IsFusionSetCard",
    IsCode: "IsFusionCode",
    IsAttribute: "IsFusionAttribute",
  },
  SYNCHRO: { IsType: "IsSynchroType" },
  XYZ: { IsType: "IsXyzType" },
  LINK: {
    IsType: "IsLinkType",
    IsSetCard: "IsLinkSetCard",
    IsCode: "IsLinkCode",
    IsAttribute: "IsLinkAttribute",
    IsRace: "IsLinkRace",
  },
};

const RELATION_PRED: Record<string, { fn: string; getter: string }> = {
  NAME: { fn: "Card.IsFusionCode", getter: "c:GetFusionCode()" },
  ATTRIBUTE: { fn: "Card.IsFusionAttribute", getter: "c:GetFusionAttribute()" },
  RACE: { fn: "Card.IsRace", getter: "c:GetRace()" },
};

interface FusionItem {
  arg: string;
  code: boolean;
  min: number;
  max: number;
}

/**
 * What a Link or Xyz Summon's materials must be together, as MyCard's scripts check it: each a different value
 * (`g:GetClassCount(f)==#g`: Aleister the Invoker of Madness, Rilliona) or one they share (`aux.SameValueCheck`, which
 * ANDs the values: Ra'ten). A Link material's values are its Link ones; YGOPro has no Xyz ones. SameValueCheck is for
 * bitmasks, so "the same name" isn't written with it.
 */
const GROUP_VALUES: Record<"LINK" | "XYZ", Record<string, string>> = {
  LINK: { NAME: "Card.GetLinkCode", ATTRIBUTE: "Card.GetLinkAttribute", RACE: "Card.GetLinkRace" },
  XYZ: { NAME: "Card.GetCode", ATTRIBUTE: "Card.GetAttribute", RACE: "Card.GetRace" },
};

function groupRelation(relation: { by: string; same: boolean }, method: "LINK" | "XYZ"): string {
  const getter = GROUP_VALUES[method][relation.by] ?? unwritten(`summons: a ${method} Summon's materialsRequire`);
  if (!relation.same) return `g:GetClassCount(${getter})==#g`;
  if (relation.by === "NAME") unwritten(`summons: a ${method} Summon's materials with the same name`);
  return `aux.SameValueCheck(g,${getter})`;
}

function ygoproFlagCode(counter: number): string {
  return counter === 0 ? "id" : counter === 1 ? "id+o" : `id+o*${counter}`;
}

function synchroTunerOrNonTuner(script: Script, filter: CardFilter, helper: "Tuner" | "NonTuner"): string {
  const f = filterFunction(script, filter, { material: "SYNCHRO" }, "synfilter");
  const single = /^aux\.FilterBoolFunction\((.*)\)$/.exec(f);
  return `aux.${helper}(${single ? single[1] : f})`;
}

function callFilterExpr(fn: string, varName: string): string {
  const single = /^aux\.FilterBoolFunction\(([^,]+),(.*)\)$/.exec(fn);
  return single ? `${single[1]}(${varName},${single[2]})` : `${fn}(${varName})`;
}

function existsInGroup(script: Script, filter: CardFilter, count: number): string {
  const f = filterFunction(script, filter, { material: "LINK" }, "matfilter");
  const single = /^aux\.FilterBoolFunction\(([^,]+),(.*)\)$/.exec(f);
  return single ? `g:IsExists(${single[1]},${count},nil,${single[2]})` : `g:IsExists(${f},${count},nil)`;
}

function buildFusionItems(
  script: Script,
  materials: Material[],
  extraChecks: { by: string; same: boolean }[] = [],
): FusionItem[] {
  const groupCheckExprs = extraChecks.map((relCheck) => {
    const rel = RELATION_PRED[relCheck.by] ?? unwritten("summons: a FUSION Summon's materialsRequire");
    const sameCheck = `sg:IsExists(${rel.fn},1,c,${rel.getter})`;
    return relCheck.same ? sameCheck : `not ${sameCheck}`;
  });
  return materials.map((material, i) => {
    const filter = materialWithTunerRole(material);
    const { min, max } = bounds(material, "Fusion");
    const code = groupCheckExprs.length ? undefined : codeOf(filter);
    if (code) return { arg: code, code: true, min, max };
    if (groupCheckExprs.length && i === 0) {
      const base = expression(filter, { card: "c", material: "FUSION", tp: "fc:GetControler()", dialect: YGOPRO_DIALECT });
      const groupGuard = `(not sg or sg:FilterCount(aux.TRUE,c)==0 or ${and(groupCheckExprs)})`;
      const fn = script.fn("ffilter", "c,fc,sub,mg,sg", [`return ${and([...(base === "true" ? [] : [base]), groupGuard])}`]);
      return { arg: fn, code: false, min, max };
    }
    const f = filterFunction(script, filter, { material: "FUSION", tp: "fc:GetControler()" }, "ffilter");
    return { arg: f === "nil" ? "aux.TRUE" : f, code: false, min, max };
  });
}

function fusionProcedure(items: FusionItem[], sub: string, insf: string): string {
  const ranged = items.filter((item) => item.min !== item.max);
  if (ranged.length > 1) unwritten("summons: Fusion Materials with more than one count that varies");
  const fixed = items.filter((item) => item.min === item.max);
  const each = fixed.flatMap((item) => Array<string>(item.min).fill(item.arg));
  const codes = fixed.filter((item) => item.code);
  const call = (name: string, args: (string | number)[]) => `AddFusionProc${name}(c,${args.join(",")})`;
  if (ranged.length) {
    const r = ranged[0];
    if (!fixed.length) return r.code ? call("CodeRep2", [r.arg, r.min, r.max, sub, insf]) : call("FunRep2", [r.arg, r.min, r.max, insf]);
    if (!r.code && each.length === 1)
      return codes.length ? call("CodeFunRep", [each[0], r.arg, r.min, r.max, sub, insf]) : call("FunFunRep", [each[0], r.arg, r.min, r.max, insf]);
    return call("MixRep", [sub, insf, r.arg, r.min, r.max, ...each]);
  }
  const distinct = [...new Set(each)];
  if (codes.length === fixed.length) {
    if (distinct.length === 1) return call("CodeRep", [each[0], each.length, sub, insf]);
    if (each.length >= 2 && each.length <= 4) return call(`Code${each.length}`, [...each, sub, insf]);
  }
  if (!codes.length) {
    if (distinct.length === 1) return call("FunRep", [each[0], each.length, insf]);
    if (each.length === 2) return call("Fun2", [...each, insf]);
    if (fixed[0].min === 1 && fixed.length === 2) return call("FunFun", [fixed[0].arg, fixed[1].arg, fixed[1].min, insf]);
  }
  if (codes.length === 1 && fixed[0].code && fixed[0].min === 1 && fixed.length === 2 && !fixed[1].code)
    return call("CodeFun", [fixed[0].arg, fixed[1].arg, fixed[1].min, sub, insf]);
  return call("Mix", [sub, insf, ...each]);
}

/** aux.AddContactFusionProcedure's check and operation for each cost move; rsn is the cost's REASON_ mask. */
const CONTACT_COST: Record<string, { check: string; op: (rsn: string) => string }> = {
  BANISH: { check: "Card.IsAbleToRemoveAsCost", op: (rsn) => `Duel.Remove,POS_FACEUP,${rsn}` },
  TO_DECK: {
    check: "Card.IsAbleToDeckOrExtraAsCost",
    // procedure.lua's helper shows the cards and sends them with REASON_COST
    op: (rsn) => (rsn === "REASON_COST" ? "aux.ContactFusionSendToDeck(c)" : unwritten(`summons: a Contact Fusion that shuffles its materials for ${rsn}`)),
  },
  TO_GRAVE: { check: "Card.IsAbleToGraveAsCost", op: (rsn) => `Duel.SendtoGrave,${rsn}` },
  TRIBUTE: { check: "Card.IsReleasable", op: (rsn) => `Duel.Release,${rsn}` },
};

/**
 * YGOPro (MyCard's ygopro-scripts / koishipro-core.js) engine dialect: `local s,id,o=GetID()` header, `o` stride in
 * per-card count limits, `aux.*` helpers and procedures in `utility.lua` / `procedure.lua`, and material check rewrites.
 */
export const YGOPRO_DIALECT: ScriptDialect = {
  engine: "ygopro",
  header: "local s,id,o=GetID()",
  flagCode: ygoproFlagCode,
  // A hard limit per chain is the card's code with EFFECT_COUNT_CODE_CHAIN: ocgcore counts it for the player across
  // every copy, until the chain ends (MyCard's Unending Nightmare; a duel in test/ygoproLimits.test.ts)
  countLimit(limit: Limit): string {
    const perChain = limit.per === "CHAIN" && limit.shared === "NAME";
    if (limit.per !== "TURN" && limit.per !== "DUEL" && !perChain) unwritten(`effects: a limit per ${limit.per}`);
    if (limit.shared === "COPY") {
      if (limit.per !== "TURN" || limit.oath) unwritten("effects: a limit for this copy, per duel or oath");
      return `SetCountLimit(${limit.count})`;
    }
    if (limit.shared !== "NAME") unwritten(`effects: a limit shared with ${limit.shared}`);
    const parts = [
      ygoproFlagCode(limit.counter),
      ...(limit.oath ? ["EFFECT_COUNT_CODE_OATH"] : []),
      ...(limit.per === "DUEL" ? ["EFFECT_COUNT_CODE_DUEL"] : []),
      ...(perChain ? ["EFFECT_COUNT_CODE_CHAIN"] : []),
    ];
    return `SetCountLimit(${limit.count},${parts.join("+")})`;
  },
  allTypes: (card, typesMask) => `${card}:IsAllTypes(${typesMask})`,
  mentions: (card, code) => `aux.IsCodeListed(${card},${code})`,
  chainTargets: "Duel.GetTargetsRelateToChain()",
  auxHelper: (name) => name,
  rewriteMaterialCheck(method: MaterialSummon, check: Check): Check {
    const renamed = MATERIAL_METHODS[method][check.method];
    return renamed ? { ...check, method: renamed } : check;
  },
  materialFilterFunction(script, _filter, _method, prefix, checks: Term[], expr: () => string): string {
    if (!checks.length) return "nil";
    const bodyExpr = expr();
    // Fusion material filters referencing fc receive it as their second parameter in AddFusionProcMix/MixRep.
    const usesFc = /\bfc\b/.test(bodyExpr);
    if (!usesFc && checks.length === 1 && "method" in checks[0] && checks[0].args.length)
      return `aux.FilterBoolFunction(Card.${checks[0].method},${checks[0].args.join(",")})`;
    return script.fn(prefix, usesFc ? "c,fc" : "c", [`return ${bodyExpr}`]);
  },
  writeListed(script, listed) {
    const lines: string[] = [];
    const materials = listed.materials ?? [];
    const needMaterialList = materials.length > 0 && materials.some((code) => !script.implicitMaterialCodes.has(code));
    // aux.AddMaterialCodeList also calls aux.AddCodeList for every code in `materials`
    const materialCovered = new Set(materials);
    const mentions = (listed.mentions ?? []).filter((code) => !script.implicitCodes.has(code) && !materialCovered.has(code));
    if (mentions.length) lines.push(`aux.AddCodeList(c,${mentions.join(",")})`);
    // YGOPro's aux.AddSetNameMonsterList tracks setcodes of specific monsters mentioned by name, not archetype references
    if (listed.mentionsMonsterArchetypes?.length)
      lines.push(`aux.AddSetNameMonsterList(c,${listed.mentionsMonsterArchetypes.map(hex).join(",")})`);
    if (needMaterialList) lines.push(`aux.AddMaterialCodeList(c,${materials.join(",")})`);
    if (listed.materialArchetypes?.length)
      lines.push(
        `s.material_setcode=${listed.materialArchetypes.length === 1 ? hex(listed.materialArchetypes[0]) : `{${listed.materialArchetypes.map(hex).join(",")}}`}`,
      );
    if (listed.countersPlaced?.length) lines.push(`s.counter_add_list={${listed.countersPlaced.map(hex).join(",")}}`);
    if (listed.countersMentioned?.length)
      lines.push(`s.mentioned_counter={${listed.countersMentioned.map((counter) => `[${hex(counter)}]=true`).join(",")}}`);
    script.insertListedSetup(lines);
  },
  writePendulumAttribute(script, customActivate) {
    script.setup.push(customActivate ? "aux.EnablePendulumAttribute(c,false)" : "aux.EnablePendulumAttribute(c)");
  },
  writePendulumReviveLimit(script, from?: Place[]) {
    script.setup.push(`aux.EnableReviveLimitPendulumSummonable(c${from?.length ? `,${locations(from)}` : ""})`);
  },
  writeChangeCode(script: Script, card: CardSchema, code: number, from: Place[], condition?: string): boolean {
    const range = card.printed.kind === "MONSTER" ? "LOCATION_MZONE" : "LOCATION_SZONE";
    const args = [String(code), locations(from) === range && !condition ? undefined : locations(from), condition];
    while (args.length && args[args.length - 1] === undefined) args.pop();
    script.implicitCodes.add(code);
    script.setup.push(`aux.EnableChangeCode(c,${args.join(",")})`);
    return true;
  },
  /**
   * The cards it reaches get the card's own number as a code, as MyCard's Citrinitas gives its player (SetCode(id)). At
   * each adjust, a monster in `range` that has it, and not yet the flag, gets a Quick copy of each Ignition Effect of its
   * own script, sharing its count limit, that applies while the monster has that code; the original Ignition Effect's
   * condition is swapped to require not having the code (recording its original condition in `s.owncon` once, so leaving
   * and returning doesn't double-wrap it), so only one of the two is listed at a time. Flag and copies go when it leaves.
   * Card.GetCardRegistered(f,1): koishipro-core.js's libcard.cpp, whose 1 is GETEFFECT_INITIAL, the effects the card's
   * script registered (constant.lua names none; without the number the core misreads its arguments, and a gained effect
   * could end before its copy does). Nothing in the monsters' own scripts checks for it (MyCard's aux.IsCanBeQuickEffect
   * is in every "Ars Magna" script): Cheesestrat's rule. Duels in test/ygoproEffectCodes.test.ts.
   */
  activateAsQuick(script, from, range) {
    let effects: string[][] = [];
    script.once("activateAsQuick", () => {
      const flag = script.autoFlag();
      script.meta.push("s.owncon={}");
      const ignition = script.fn("ignition", "te", ["return te:IsHasType(EFFECT_TYPE_IGNITION)"]);
      const swapcon = script.fn("swapcon", "con,quick", [
        "return function(e,...)",
        "\treturn (e:GetHandler():IsHasEffect(id)~=nil)==quick and con(e,...)",
        "end",
      ]);
      const quickop = script.fn("quickop", "e,tp", [
        `for tc in aux.Next(Duel.GetMatchingGroup(Card.IsHasEffect,tp,${range},nil,id)) do`,
        `\tif tc:GetFlagEffect(${flag})==0 then`,
        `\t\ttc:RegisterFlagEffect(${flag},RESET_EVENT+RESETS_STANDARD,0,1)`,
        `\t\tfor _,te in ipairs({tc:GetCardRegistered(${ignition},1)}) do`,
        "\t\t\ts.owncon[te]=s.owncon[te] or te:GetCondition() or aux.TRUE",
        "\t\t\tlocal ce=te:Clone()",
        "\t\t\tce:SetType(EFFECT_TYPE_QUICK_O)",
        "\t\t\tce:SetCode(EVENT_FREE_CHAIN)",
        `\t\t\tce:SetCondition(${swapcon}(s.owncon[te],true))`,
        "\t\t\tce:SetReset(RESET_EVENT+RESETS_STANDARD)",
        "\t\t\ttc:RegisterEffect(ce,true)",
        `\t\t\tte:SetCondition(${swapcon}(s.owncon[te],false))`,
        "\t\tend",
        "\tend",
        "end",
      ]);
      effects = [["SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)", "SetCode(EVENT_ADJUST)", `SetRange(${locations(from)})`, `SetOperation(${quickop})`]];
    });
    return { code: "id", effects };
  },
  procedures: {
    synchro(script, spec) {
      if (spec.kind === "standard") {
        const f1 = filterFunction(script, spec.tuner!, { material: "SYNCHRO" }, "synfilter");
        const f2 = synchroTunerOrNonTuner(script, spec.nonTuner!, "NonTuner");
        script.setup.push(`aux.AddSynchroProcedure(c,${[f1, f2, spec.min, ...(spec.max >= MANY ? [] : [spec.max])].join(",")})`);
        return;
      }

      const slotFilter = (mat: Material): string => {
        if (mat.role === "TUNER") return synchroTunerOrNonTuner(script, mat.card, "Tuner");
        if (mat.role === "NON_TUNER") return synchroTunerOrNonTuner(script, mat.card, "NonTuner");
        if (mat.card.anyOf?.some((branch) => JSON.stringify(sorted(branch)) === '{"types":["TUNER"]}')) {
          const branches = mat.card.anyOf.map((branch) =>
            JSON.stringify(sorted(branch)) === '{"types":["TUNER"]}'
              ? "c:IsTuner(syncard)"
              : atomic(expression(branch, { card: "c", material: "SYNCHRO", dialect: YGOPRO_DIALECT })),
          );
          const restFilter: CardFilter = { ...mat.card };
          delete restFilter.anyOf;
          const base = expression(restFilter, { card: "c", material: "SYNCHRO", dialect: YGOPRO_DIALECT });
          return script.fn("matfilter", "c,syncard", [`return ${and([...(base === "true" ? [] : [base]), atomic(or(branches))])}`]);
        }
        return filterFunction(script, mat.card, { material: "SYNCHRO" }, "synfilter");
      };

      // A tail of several kinds: a material that is any one of them, as the role helpers check it (aux.Tuner, aux.NonTuner)
      const tailBranch = (mat: Material): string => {
        if (mat.role === "ANY" && mat.card.anyOf?.some((branch) => JSON.stringify(sorted(branch)) === '{"types":["TUNER"]}'))
          unwritten("summons: a Synchro tail of several kinds, one that is a Tuner or something else");
        const base = expression(mat.card, { card: "c", material: "SYNCHRO", dialect: YGOPRO_DIALECT });
        const role = mat.role === "TUNER" ? ["c:IsTuner(syncard)"] : mat.role === "NON_TUNER" ? ["c:IsNotTuner(syncard)"] : [];
        return atomic(and([...(base === "true" ? [] : [base]), ...role]));
      };

      const head = spec.head!;
      const tail = spec.tail!;
      const f1 = slotFilter(head[0]);
      const f2 = head[1] ? slotFilter(head[1]) : "nil";
      const f3 = head[2] ? slotFilter(head[2]) : "nil";
      const f4 = tail.length === 1 ? slotFilter(tail[0]) : script.fn("matfilter", "c,syncard", [`return ${or(tail.map(tailBranch))}`]);
      script.setup.push(`aux.AddSynchroMixProcedure(c,${f1},${f2},${f3},${f4},${spec.min},${Math.min(spec.max, MANY)})`);

      if (spec.doubleTuner) {
        script.effect(["SetType(EFFECT_TYPE_SINGLE)", "SetProperty(EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE)", "SetCode(21142671)"]);
      }
    },
    xyz(script, spec) {
      let alterf: string | undefined;
      let alterdesc: string | undefined;
      let alterop: string | undefined;
      if (spec.alt) {
        const altExpr = expression(spec.alt.card, { card: "c", material: "XYZ", self: "e:GetHandler()", tp: "tp", dialect: YGOPRO_DIALECT, script });
        const fullExpr = and(["c:IsFaceup()", ...(altExpr === "true" ? [] : [altExpr])]);
        const needsE = /\b(e|tp)\b/.test(fullExpr);
        alterf = script.fn("ovfilter", needsE ? "c,e,tp" : "c", [`return ${fullExpr}`]);
        alterdesc = spec.alt.desc;
        alterop = spec.alt.op;
      }

      // What the materials must be together needs the procedure that takes a group check, with the Level in the filter
      if (spec.relations?.length) {
        const rest = expression(spec.filter, { card: "c", material: "XYZ", dialect: YGOPRO_DIALECT });
        const checks = [...(spec.level !== undefined ? [`c:IsXyzLevel(xyzc,${spec.level})`] : []), ...(rest === "true" ? [] : [rest])];
        const f = checks.length ? script.fn("xyzfilter", "c,xyzc", [`return ${and(checks)}`]) : "nil";
        const gf = script.fn("xyzcheck", "g", [`return ${and(spec.relations.map((r) => groupRelation(r, "XYZ")))}`]);
        const tail = alterop ? [alterf!, alterdesc!, alterop] : alterf ? [alterf, alterdesc!] : [];
        script.setup.push(`aux.AddXyzProcedureLevelFree(c,${[f, gf, spec.min, Math.min(spec.max, MANY), ...tail].join(",")})`);
        return;
      }

      const f = filterFunction(script, spec.filter, { material: "XYZ" }, "xyzfilter");
      if (spec.level !== undefined) {
        const tail: (string | number)[] = [];
        if (alterop) {
          tail.push(alterf!, alterdesc!, Math.min(spec.max, MANY), alterop);
        } else if (alterf) {
          if (spec.max > spec.min) tail.push(alterf, alterdesc!, Math.min(spec.max, MANY));
          else tail.push(alterf, alterdesc!);
        } else if (spec.max > spec.min) {
          tail.push("nil", "nil", Math.min(spec.max, MANY));
        }
        script.setup.push(`aux.AddXyzProcedure(c,${[f, spec.level, spec.min, ...tail].join(",")})`);
        return;
      }

      const tail = alterop ? [alterf!, alterdesc!, alterop] : alterf ? [alterf, alterdesc!] : [];
      script.setup.push(`aux.AddXyzProcedureLevelFree(c,${[f, "nil", spec.min, Math.min(spec.max, MANY), ...tail].join(",")})`);
    },
    link(script, spec) {
      const f = spec.baseFilter ? filterFunction(script, spec.baseFilter, { material: "LINK" }, "matfilter") : "nil";
      const checks: string[] = [];
      if (spec.check?.kind === "exists") {
        checks.push(existsInGroup(script, spec.check.filter, spec.check.count));
      } else if (spec.check?.kind === "pair") {
        const f1 = filterFunction(script, spec.check.first, { material: "LINK" }, "matfilter");
        const f2 = filterFunction(script, spec.check.second, { material: "LINK" }, "matfilter");
        const pair = script.fn("lpair", "c,g", [`return ${callFilterExpr(f1, "c")} and g:IsExists(${f2},1,c)`]);
        checks.push(`g:IsExists(${pair},1,nil,g)`);
      }
      checks.push(...(spec.relations ?? []).map((r) => groupRelation(r, "LINK")));
      const check = checks.length ? script.fn("lcheck", "g,lc", [`return ${and(checks)}`]) : undefined;
      const args: (string | number)[] = [f, spec.min];
      if (spec.max < MANY) args.push(spec.max);
      if (check) args.push(...(spec.max < MANY ? [] : ["nil"]), check);
      script.setup.push(`aux.AddLinkProcedure(c,${args.join(",")})`);
    },
    fusion(script, spec) {
      const items = buildFusionItems(script, spec.materials, spec.extraChecks);
      for (const item of items) {
        if (item.code) {
          const code = Number(item.arg);
          script.implicitMaterialCodes.add(code);
          script.implicitCodes.add(code);
        }
      }
      script.setup.push(`aux.${fusionProcedure(items, String(spec.sub), String(spec.insf))}`);
    },
    contactFusion(script, spec) {
      if (!spec.hasNormalFusion) {
        const items = buildFusionItems(script, spec.materials);
        for (const item of items) {
          if (item.code) {
            const code = Number(item.arg);
            script.implicitMaterialCodes.add(code);
            script.implicitCodes.add(code);
          }
        }
        script.setup.push(`aux.${fusionProcedure(items, "false", "false")}`);
        // Contact-Fusion-only Extra Deck monsters cannot be Fusion Summoned from the Extra Deck, even if effects add another SPSUMMON_CONDITION (e.g. not from GY)
        const splimit = script.fn("splimit", "e,se,sp,st", ["return not e:GetHandler():IsLocation(LOCATION_EXTRA)"]);
        script.effect([
          "SetType(EFFECT_TYPE_SINGLE)",
          "SetProperty(EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE)",
          "SetCode(EFFECT_SPSUMMON_CONDITION)",
          `SetValue(${splimit})`,
        ]);
      }
      const contact = CONTACT_COST[spec.costMove] ?? unwritten(`summons: Contact Fusion with cost move ${spec.costMove}`);
      script.setup.push(`aux.AddContactFusionProcedure(c,${contact.check},${spec.ownLoc},${spec.oppoLoc},${contact.op(spec.costReasons)})`);
    },
    procedureCostSelection(_script, spec) {
      const spconLines =
        spec.freesOwnMzone && spec.min > 1
          ? [
              `local g=Duel.GetMatchingGroup(${spec.spfilter},tp,${spec.ownLoc},${spec.oppoLoc},${spec.exclude}${spec.filterArgs})`,
              `return ${and([...(spec.reqExpr ? [spec.reqExpr] : []), `g:CheckSubGroup(aux.mzctcheck,${spec.min},${spec.max},tp)`])}`,
            ]
          : [
              `return ${and([
                ...(spec.needZoneCheck && spec.zoneCheck ? [spec.zoneCheck] : []),
                `Duel.IsExistingMatchingCard(${spec.spfilter},tp,${spec.ownLoc},${spec.oppoLoc},${spec.min},${spec.exclude}${spec.filterArgs})`,
                ...(spec.reqExpr ? [spec.reqExpr] : []),
              ])}`,
            ];
      const selectLine =
        spec.freesOwnMzone && spec.min > 1
          ? `local sg=g:SelectSubGroup(tp,aux.mzctcheck,true,${spec.min},${spec.max},tp)`
          : `local sg=g:CancelableSelect(tp,${spec.min},${spec.max},nil)`;
      const sptgLines = [
        `local g=Duel.GetMatchingGroup(${spec.spfilter},tp,${spec.ownLoc},${spec.oppoLoc},${spec.exclude}${spec.filterArgs})`,
        `Duel.Hint(HINT_SELECTMSG,tp,${spec.hint})`,
        selectLine,
        "if sg then",
        "\tsg:KeepAlive()",
        "\te:SetLabelObject(sg)",
        "\treturn true",
        "else return false end",
      ];
      return { spconLines, sptgLines };
    },
  },
};
