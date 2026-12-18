import type { CardFilter, Limit, Place } from "../../../lib/cardSchema.js";
import type { Check, ScriptDialect, Term } from "../library/dialect.js";
import { and, atomic, hex, Script, unwritten } from "../library/emit.js";
import { expression, filterFunction, filterTerms } from "../library/filters.js";
import { bounds, codeOf, MANY, materialWithTunerRole, sorted } from "../library/summons.js";

/** EDOPro Card methods that differ in name from YGOPro/shared emitter defaults. */
const EDOPRO_METHODS: Record<string, string> = {
  IsDualState: "IsGeminiStatus",
  IsLinkState: "IsLinked",
};

/** EDOPro constants that differ in name from YGOPro's `constant.lua` defaults. */
const EDOPRO_CONSTANTS: Record<string, string> = {
  RACE_WINDBEAST: "RACE_WINGEDBEAST",
  RACE_PSYCHO: "RACE_PSYCHIC",
};

/** EDOPro aux functions where they differ from YGOPro's, or undefined when EDOPro lacks one (falls back to s.val). */
const EDOPRO_AUX: Record<string, string | undefined> = {
  "aux.linklimit": "aux.lnklimit",
  "aux.tgsval": undefined,
  // EDOPro's "Masked HERO" monsters can't be Special Summoned (aux.FALSE), and Mask Change, Mask Change II and Form
  // Change Summon them ignoring that: s.val's check for "Mask Change" is what is left
  "aux.MaskChangeLimit": undefined,
};

const MATERIAL_ARGS_METHODS = new Set(["IsType", "IsRace", "IsAttribute", "IsSetCard"]);

function edoproSynchroNonTuner(script: Script, filter: CardFilter): string {
  const checks = filterTerms(filter, { card: "c", material: "SYNCHRO", dialect: EDOPRO_DIALECT });
  if (!checks.length) return "Synchro.NonTuner(nil)";
  if (checks.length === 1 && "method" in checks[0]) {
    const check = checks[0];
    if (check.method === "IsSummonCode") return `Synchro.NonTunerCode(${check.args.slice(3).join(",")})`;
    if (MATERIAL_ARGS_METHODS.has(check.method) && check.args.length === 4 && check.args[1] === "sc") {
      return `Synchro.NonTunerEx(Card.${check.method},${check.args[0]})`;
    }
    if (!MATERIAL_ARGS_METHODS.has(check.method) && check.args.length) {
      return `Synchro.NonTuner(Card.${check.method},${check.args.join(",")})`;
    }
  }
  const expr = expression(filter, { card: "c", material: "SYNCHRO", dialect: EDOPRO_DIALECT });
  return script.fn("synfilter", "c,sc,st,tp", [`return c:IsNotTuner(sc,tp) and ${atomic(expr)}`]);
}

const CONTACT_COST: Record<string, { check: string; op: string[] }> = {
  BANISH: { check: "c:IsAbleToRemoveAsCost()", op: ["Duel.Remove(g,POS_FACEUP,REASON_COST+REASON_MATERIAL)"] },
  TO_DECK: {
    check: "c:IsAbleToDeckOrExtraAsCost()",
    op: ["Duel.ConfirmCards(1-tp,g)", "Duel.SendtoDeck(g,nil,SEQ_DECKSHUFFLE,REASON_COST+REASON_MATERIAL)"],
  },
  TO_GRAVE: { check: "c:IsAbleToGraveAsCost()", op: ["Duel.SendtoGrave(g,REASON_COST+REASON_MATERIAL)"] },
  TRIBUTE: { check: "c:IsReleasable()", op: ["Duel.Release(g,REASON_COST+REASON_MATERIAL)"] },
};

/**
 * EDOPro (ProjectIgnis CardScripts) engine dialect: `local s,id=GetID()`, `{id,k}` count-limit tables,
 * top-level `s.listed_*` / `s.material*` metadata, `Synchro`/`Xyz`/`Link`/`Fusion`/`Pendulum` procedures,
 * 4-arg `(c,sc,st,tp)` material filters, `aux.SelectUnselectGroup`, and EDOPro method/constant renames.
 */
export const EDOPRO_DIALECT: ScriptDialect = {
  engine: "edopro",
  header: "local s,id=GetID()",
  flagCode: (counter: number) => (counter === 0 ? "id" : `id+${counter}`),
  countLimit(limit: Limit): string {
    if (limit.per !== "TURN" && limit.per !== "DUEL") unwritten(`effects: a limit per ${limit.per}`);
    if (limit.shared === "COPY") {
      if (limit.per !== "TURN" || limit.oath) unwritten("effects: a limit for this copy, per duel or oath");
      return `SetCountLimit(${limit.count})`;
    }
    if (limit.shared !== "NAME") unwritten(`effects: a limit shared with ${limit.shared}`);
    const code = limit.counter === 0 ? "id" : `{id,${limit.counter}}`;
    const flags = [
      ...(limit.oath ? ["EFFECT_COUNT_CODE_OATH"] : []),
      ...(limit.per === "DUEL" ? ["EFFECT_COUNT_CODE_DUEL"] : []),
    ];
    return flags.length
      ? `SetCountLimit(${limit.count},${code},${flags.join("|")})`
      : `SetCountLimit(${limit.count},${code})`;
  },
  allTypes: (card, typesMask) => `${card}:GetType()&(${typesMask})==${typesMask}`,
  mentions: (card, code) => `${card}:ListsCode(${code})`,
  chainTargets: "Duel.GetTargetCards(e)",
  auxHelper: (name) => (name in EDOPRO_AUX ? EDOPRO_AUX[name] : name),
  rewriteMaterialCheck(_method, check: Check): Check {
    if (MATERIAL_ARGS_METHODS.has(check.method)) {
      return { method: check.method, args: [...check.args, "sc", "st", "tp"] };
    }
    if (check.method === "IsCode") {
      return { method: "IsSummonCode", args: ["sc", "st", "tp", ...check.args] };
    }
    return check;
  },
  materialFilterFunction(script, _filter, _method, prefix, checks: Term[], expr: () => string): string {
    if (!checks.length) return "nil";
    if (checks.length === 1 && "method" in checks[0]) {
      const check = checks[0];
      if (check.method === "IsSummonCode") {
        return `aux.FilterSummonCode(${check.args.slice(3).join(",")})`;
      }
      if (MATERIAL_ARGS_METHODS.has(check.method) && check.args.length === 4 && check.args[1] === "sc") {
        return `aux.FilterBoolFunctionEx(Card.${check.method},${check.args[0]})`;
      }
      if (!MATERIAL_ARGS_METHODS.has(check.method) && check.args.length) {
        return `aux.FilterBoolFunction(Card.${check.method},${check.args.join(",")})`;
      }
    }
    return script.fn(prefix, "c,sc,st,tp", [`return ${expr()}`]);
  },
  writeListed(script, listed) {
    if (listed.mentions?.length) script.meta.push(`s.listed_names={${listed.mentions.join(",")}}`);
    // EDOPro computes Card.ListsCodeWithArchetype dynamically from s.listed_names, so mentionsMonsterArchetypes is not emitted here
    if (listed.mentionsArchetypes?.length) script.meta.push(`s.listed_series={${listed.mentionsArchetypes.map(hex).join(",")}}`);
    if (listed.materials?.length) script.meta.push(`s.material={${listed.materials.join(",")}}`);
    if (listed.materialArchetypes?.length)
      script.meta.push(
        `s.material_setcode=${listed.materialArchetypes.length === 1 ? hex(listed.materialArchetypes[0]) : `{${listed.materialArchetypes.map(hex).join(",")}}`}`,
      );
    if (listed.countersPlaced?.length) script.meta.push(`s.counter_place_list={${listed.countersPlaced.map(hex).join(",")}}`);
    if (listed.countersMentioned?.length) script.meta.push(`s.counter_list={${listed.countersMentioned.map(hex).join(",")}}`);
  },
  writePendulumAttribute(script, customActivate) {
    script.setup.push(customActivate ? "Pendulum.AddProcedure(c,false)" : "Pendulum.AddProcedure(c)");
  },
  writePendulumReviveLimit(script, from?: Place[]) {
    if (from?.length) unwritten("edopro: Main Deck Pendulum revive limit with restricted locations");
    script.setup.push("c:EnableReviveLimit()");
  },
  writeChangeCode(): boolean {
    // EDOPro has no aux.EnableChangeCode helper; fall back to standard EFFECT_CHANGE_CODE effect registration.
    return false;
  },
  procedures: {
    synchro(script, spec) {
      if (spec.kind === "standard") {
        const tuner = filterFunction(script, spec.tuner!, { material: "SYNCHRO" }, "synfilter");
        const nonTuner = edoproSynchroNonTuner(script, spec.nonTuner!);
        script.setup.push(`Synchro.AddProcedure(c,${tuner},1,1,${nonTuner},${spec.min},${Math.min(spec.max, MANY)})`);
        return;
      }

      const head = spec.head!;
      if (spec.tail!.length !== 1) unwritten("edopro: a Synchro Mix tail of several kinds");
      const tail = spec.tail![0];
      const headJson = head.map((m) => JSON.stringify(sorted(m.card)));
      const multiTuner = head.every((m) => m.role === "TUNER") && new Set(headJson).size === 1 && tail.role === "NON_TUNER";
      const namedSingleTuner = head.length === 1 && head[0].role === "ANY" && !head[0].card.anyOf && tail.role === "NON_TUNER";
      if (multiTuner || namedSingleTuner) {
        const tuner = filterFunction(script, head[0].card, { material: "SYNCHRO" }, "synfilter");
        const nonTuner = edoproSynchroNonTuner(script, tail.card);
        script.setup.push(
          `Synchro.AddProcedure(c,${tuner},${head.length},${head.length},${nonTuner},${spec.min},${Math.min(spec.max, MANY)})`,
        );
        return;
      }
      unwritten("edopro: unsupported Synchro Mix procedure");
    },
    xyz(script, spec) {
      if (spec.relations?.length) unwritten("edopro: an Xyz Summon's materialsRequire");
      let alterf: string | undefined;
      let alterdesc: string | undefined;
      let alterop: string | undefined;
      if (spec.alt) {
        const altExpr = expression(spec.alt.card, { card: "c", material: "XYZ", self: "xyzc", tp: "tp", dialect: EDOPRO_DIALECT });
        const fullExpr = and(["c:IsFaceup()", ...(altExpr === "true" ? [] : [altExpr])]);
        const needsContext = /\b(tp|xyzc)\b/.test(fullExpr);
        alterf = script.fn("ovfilter", needsContext ? "c,tp,xyzc" : "c", [`return ${fullExpr}`]);
        alterdesc = spec.alt.desc;
        alterop = spec.alt.op;
      }

      const f = filterFunction(script, spec.filter, { material: "XYZ" }, "xyzfilter");
      const lv = spec.level !== undefined ? String(spec.level) : "nil";
      const maxArg = spec.max >= MANY ? "Xyz.InfiniteMats" : Math.min(spec.max, MANY);
      const args: (string | number)[] = [f, lv, spec.min];
      if (alterop) {
        args.push(alterf!, alterdesc!, maxArg, alterop);
      } else if (alterf) {
        if (spec.max > spec.min) args.push(alterf, alterdesc!, maxArg);
        else args.push(alterf, alterdesc!);
      } else if (spec.max > spec.min) {
        args.push("nil", "nil", maxArg);
      }
      script.setup.push(`Xyz.AddProcedure(c,${args.join(",")})`);
    },
    link(script, spec) {
      if (spec.relations?.length) unwritten("edopro: a Link Summon's materialsRequire");
      const f = spec.baseFilter ? filterFunction(script, spec.baseFilter, { material: "LINK" }, "matfilter") : "nil";
      const linkExpr = (filter: CardFilter) =>
        expression(filter, { card: "c", material: "LINK", dialect: EDOPRO_DIALECT }).replace(
          /\b(sc|st)\b/g,
          (name) => (name === "sc" ? "lc" : "sumtype"),
        );

      let check: string | undefined;
      if (spec.check?.kind === "exists") {
        const lf = script.fn("lfilter", "c,lc,sumtype,tp", [`return ${linkExpr(spec.check.filter)}`]);
        check = script.fn("lcheck", "g,lc,sumtype,tp", [`return g:IsExists(${lf},${spec.check.count},nil,lc,sumtype,tp)`]);
      } else if (spec.check?.kind === "pair") {
        const lf1 = script.fn("lfilter", "c,lc,sumtype,tp", [`return ${linkExpr(spec.check.first)}`]);
        const lf2 = script.fn("lfilter", "c,lc,sumtype,tp", [`return ${linkExpr(spec.check.second)}`]);
        const pair = script.fn("lpair", "c,g,lc,sumtype,tp", [
          `return ${lf1}(c,lc,sumtype,tp) and g:IsExists(${lf2},1,c,lc,sumtype,tp)`,
        ]);
        check = script.fn("lcheck", "g,lc,sumtype,tp", [`return g:IsExists(${pair},1,nil,g,lc,sumtype,tp)`]);
      }
      const args: (string | number)[] = [f, spec.min];
      if (spec.max < MANY) args.push(spec.max);
      if (check) args.push(...(spec.max < MANY ? [] : ["nil"]), check);
      script.setup.push(`Link.AddProcedure(c,${args.join(",")})`);
    },
    fusion(script, spec) {
      if (spec.extraChecks.length) unwritten("edopro: Fusion Summon with materialsRequire");
      const items = spec.materials.map((material) => {
        const filter = materialWithTunerRole(material);
        const { min, max } = bounds(material, "Fusion");
        const code = codeOf(filter);
        if (code) return { arg: code, min, max };
        const f = filterFunction(script, filter, { material: "FUSION" }, "ffilter");
        return { arg: f === "nil" ? "aux.TRUE" : f, min, max };
      });
      const ranged = items.filter((item) => item.min !== item.max);
      if (ranged.length > 1) unwritten("summons: Fusion Materials with more than one count that varies");
      const fixed = items.filter((item) => item.min === item.max);
      const each = fixed.flatMap((item) => Array<string>(item.min).fill(item.arg));
      const sub = String(spec.sub);
      const insf = String(spec.insf);
      if (ranged.length) {
        const r = ranged[0];
        script.setup.push(`Fusion.AddProcMixRep(c,${[sub, insf, r.arg, r.min, r.max, ...each].join(",")})`);
        return;
      }
      const distinct = [...new Set(each)];
      if (distinct.length === 1 && each.length >= 2) {
        script.setup.push(`Fusion.AddProcMixN(c,${sub},${insf},${distinct[0]},${each.length})`);
        return;
      }
      script.setup.push(`Fusion.AddProcMix(c,${sub},${insf},${each.join(",")})`);
    },
    contactFusion(script, spec) {
      if (!spec.hasNormalFusion) {
        EDOPRO_DIALECT.procedures.fusion(script, {
          materials: spec.materials,
          extraChecks: [],
          sub: false,
          insf: false,
        });
      }
      const cost = CONTACT_COST[spec.costMove] ?? unwritten(`summons: Contact Fusion with cost move ${spec.costMove}`);
      const cfil = script.fn("contactfil", "tp", [
        `return Duel.GetMatchingGroup(function(c) return c:IsType(TYPE_MONSTER) and ${cost.check} end,tp,${spec.ownLoc},${spec.oppoLoc},nil)`,
      ]);
      const cop = script.fn("contactop", "g,tp", cost.op);
      if (!spec.hasNormalFusion) {
        const splimit = script.fn("splimit", "e,se,sp,st", ["return not e:GetHandler():IsLocation(LOCATION_EXTRA)"]);
        script.setup.push(`Fusion.AddContactProc(c,${cfil},${cop},${splimit})`);
      } else {
        script.setup.push(`Fusion.AddContactProc(c,${cfil},${cop})`);
      }
    },
    procedureCostSelection(_script, spec) {
      const rescon = spec.freesOwnMzone ? "aux.ChkfMMZ(1)" : "nil";
      const spconLines = [
        `local g=Duel.GetMatchingGroup(${spec.spfilter},tp,${spec.ownLoc},${spec.oppoLoc},${spec.exclude}${spec.filterArgs})`,
        `return ${and([
          ...(spec.needZoneCheck && spec.zoneCheck && !spec.freesOwnMzone ? [spec.zoneCheck] : []),
          `aux.SelectUnselectGroup(g,e,tp,${spec.min},${spec.max},${rescon},0)`,
          ...(spec.reqExpr ? [spec.reqExpr] : []),
        ])}`,
      ];
      const sptgLines = [
        `local g=Duel.GetMatchingGroup(${spec.spfilter},tp,${spec.ownLoc},${spec.oppoLoc},${spec.exclude}${spec.filterArgs})`,
        `local sg=aux.SelectUnselectGroup(g,e,tp,${spec.min},${spec.max},${rescon},1,tp,${spec.hint},nil,nil,true)`,
        "if sg and #sg>0 then",
        "\tsg:KeepAlive()",
        "\te:SetLabelObject(sg)",
        "\treturn true",
        "end",
        "return false",
      ];
      return { spconLines, sptgLines };
    },
  },
  postProcess(text: string): string {
    return text
      .split("\n")
      .map((line) => {
        if (line.trimStart().startsWith("--")) return line;
        const methods = line.replace(/:(\w+)\(/g, (all, name: string) => (EDOPRO_METHODS[name] ? `:${EDOPRO_METHODS[name]}(` : all));
        return methods.replace(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g, (name) => EDOPRO_CONSTANTS[name] ?? name);
      })
      .join("\n");
  },
};
