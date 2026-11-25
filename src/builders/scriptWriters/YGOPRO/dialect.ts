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
      const base = expression(filter, { card: "c", material: "FUSION", dialect: YGOPRO_DIALECT });
      const groupGuard = `(not sg or sg:FilterCount(aux.TRUE,c)==0 or ${and(groupCheckExprs)})`;
      const fn = script.fn("ffilter", "c,fc,sub,mg,sg", [`return ${and([...(base === "true" ? [] : [base]), groupGuard])}`]);
      return { arg: fn, code: false, min, max };
    }
    const f = filterFunction(script, filter, { material: "FUSION" }, "ffilter");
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

const CONTACT_COST: Record<string, { check: string; op: string }> = {
  BANISH: { check: "Card.IsAbleToRemoveAsCost", op: "Duel.Remove,POS_FACEUP,REASON_COST" },
  TO_DECK: { check: "Card.IsAbleToDeckOrExtraAsCost", op: "aux.ContactFusionSendToDeck(c)" },
  TO_GRAVE: { check: "Card.IsAbleToGraveAsCost", op: "Duel.SendtoGrave,REASON_COST" },
  TRIBUTE: { check: "Card.IsReleasable", op: "Duel.Release,REASON_COST" },
};

/**
 * YGOPro (MyCard's ygopro-scripts / koishipro-core.js) engine dialect: `local s,id,o=GetID()` header, `o` stride in
 * per-card count limits, `aux.*` helpers and procedures in `utility.lua` / `procedure.lua`, and material check rewrites.
 */
export const YGOPRO_DIALECT: ScriptDialect = {
  engine: "ygopro",
  header: "local s,id,o=GetID()",
  flagCode: ygoproFlagCode,
  countLimit(limit: Limit): string {
    if (limit.per !== "TURN" && limit.per !== "DUEL") unwritten(`effects: a limit per ${limit.per}`);
    if (limit.shared === "COPY") {
      if (limit.per !== "TURN" || limit.oath) unwritten("effects: a limit for this copy, per duel or oath");
      return `SetCountLimit(${limit.count})`;
    }
    if (limit.shared !== "NAME") unwritten(`effects: a limit shared with ${limit.shared}`);
    const parts = [
      ygoproFlagCode(limit.counter),
      ...(limit.oath ? ["EFFECT_COUNT_CODE_OATH"] : []),
      ...(limit.per === "DUEL" ? ["EFFECT_COUNT_CODE_DUEL"] : []),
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
    if (checks.length === 1 && "method" in checks[0] && checks[0].args.length)
      return `aux.FilterBoolFunction(Card.${checks[0].method},${checks[0].args.join(",")})`;
    return script.fn(prefix, "c", [`return ${expr()}`]);
  },
  writeListed(script, listed) {
    if (listed.mentions?.length) script.setup.push(`aux.AddCodeList(c,${listed.mentions.join(",")})`);
    if (listed.mentionsArchetypes?.length)
      script.setup.push(`aux.AddSetNameMonsterList(c,${listed.mentionsArchetypes.map(hex).join(",")})`);
    if (listed.materials?.length) script.setup.push(`aux.AddMaterialCodeList(c,${listed.materials.join(",")})`);
    if (listed.materialArchetypes?.length)
      script.setup.push(
        `s.material_setcode=${listed.materialArchetypes.length === 1 ? hex(listed.materialArchetypes[0]) : `{${listed.materialArchetypes.map(hex).join(",")}}`}`,
      );
    if (listed.countersPlaced?.length) script.setup.push(`s.counter_add_list={${listed.countersPlaced.map(hex).join(",")}}`);
    if (listed.countersMentioned?.length)
      script.setup.push(`s.mentioned_counter={${listed.countersMentioned.map((counter) => `[${hex(counter)}]=true`).join(",")}}`);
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
    script.setup.push(`aux.EnableChangeCode(c,${args.join(",")})`);
    return true;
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

      const head = spec.head!;
      const f1 = slotFilter(head[0]);
      const f2 = head[1] ? slotFilter(head[1]) : "nil";
      const f3 = head[2] ? slotFilter(head[2]) : "nil";
      const f4 = slotFilter(spec.tail!);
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
        const altExpr = expression(spec.alt.card, { card: "c", material: "XYZ", self: "e:GetHandler()", tp: "tp", dialect: YGOPRO_DIALECT });
        const fullExpr = and(["c:IsFaceup()", ...(altExpr === "true" ? [] : [altExpr])]);
        const needsE = /\b(e|tp)\b/.test(fullExpr);
        alterf = script.fn("ovfilter", needsE ? "c,e,tp" : "c", [`return ${fullExpr}`]);
        alterdesc = spec.alt.desc;
        alterop = spec.alt.op;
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
      let check: string | undefined;
      if (spec.check?.kind === "exists") {
        check = script.fn("lcheck", "g,lc", [`return ${existsInGroup(script, spec.check.filter, spec.check.count)}`]);
      } else if (spec.check?.kind === "pair") {
        const f1 = filterFunction(script, spec.check.first, { material: "LINK" }, "matfilter");
        const f2 = filterFunction(script, spec.check.second, { material: "LINK" }, "matfilter");
        const pair = script.fn("lpair", "c,g", [`return ${callFilterExpr(f1, "c")} and g:IsExists(${f2},1,c)`]);
        check = script.fn("lcheck", "g,lc", [`return g:IsExists(${pair},1,nil,g)`]);
      }
      const args: (string | number)[] = [f, spec.min];
      if (spec.max < MANY) args.push(spec.max);
      if (check) args.push(...(spec.max < MANY ? [] : ["nil"]), check);
      script.setup.push(`aux.AddLinkProcedure(c,${args.join(",")})`);
    },
    fusion(script, spec) {
      const items = buildFusionItems(script, spec.materials, spec.extraChecks);
      script.setup.push(`aux.${fusionProcedure(items, String(spec.sub), String(spec.insf))}`);
    },
    contactFusion(script, spec) {
      if (!spec.hasNormalFusion) {
        const items = buildFusionItems(script, spec.materials);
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
      script.setup.push(`aux.AddContactFusionProcedure(c,${contact.check},${spec.ownLoc},${spec.oppoLoc},${contact.op})`);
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
