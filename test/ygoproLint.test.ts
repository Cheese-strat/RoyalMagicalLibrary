// Task 034: Lint over every written YGOPro script to catch activation-legality and body bugs that checkScript
// (which only inspects initial_effect registrations) cannot see.
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { openLibrary } from "../src/lib/library.js";

type LintRule =
  | "extra-deck-zone-check"
  | "double-set-reset"
  | "summon-filter-can-be-spsummoned"
  | "self-summon-can-be-spsummoned"
  | "hardcoded-pendulum-ex-zone"
  | "unused-dummy-fn"
  | "cannot-activate-summoned-from";

interface Finding {
  code: number;
  name: string;
  rule: LintRule;
  detail: string;
}

/**
 * Known exceptions keyed by `<code>:<rule>`, each with its reason. Every entry must correspond to a real finding
 * (stale entries fail the test).
 */
const ALLOWLIST: Record<string, string> = {};

/** Splits a Lua script into top-level `s.<name>` function bodies. */
function parseFunctions(script: string): Map<string, string> {
  const fns = new Map<string, string>();
  for (const m of script.matchAll(/^function (s\.\w+)\([^)]*\)\n([\s\S]*?)^end$/gm)) {
    fns.set(m[1], m[2]);
  }
  return fns;
}

/** Maps each `SetOperation(s.<op>)` in `initial_effect` to its paired `SetTarget(s.<tg>)`, if any. */
function parseEffectPairs(initialBody: string): Array<{ target?: string; operation?: string }> {
  const pairs: Array<{ target?: string; operation?: string }> = [];
  const chunks = initialBody.split(/local (e\d+)=Effect\.CreateEffect/);
  for (let i = 1; i < chunks.length; i += 2) {
    const eVar = chunks[i];
    const block = chunks[i + 1];
    const tg = new RegExp(`\\b${eVar}:SetTarget\\((s\\.\\w+)\\)`).exec(block)?.[1];
    const op = new RegExp(`\\b${eVar}:SetOperation\\((s\\.\\w+)\\)`).exec(block)?.[1];
    if (tg || op) pairs.push({ target: tg, operation: op });
  }
  return pairs;
}

function lintScript(code: number, name: string, script: string): Finding[] {
  const findings: Finding[] = [];
  const fns = parseFunctions(script);

  // 1. SetReset called twice on one effect variable (outside mutually exclusive if/else branches).
  for (const [fnName, body] of fns) {
    const chunks = body.split(/local (e\d+)=Effect\.CreateEffect/);
    for (let i = 1; i < chunks.length; i += 2) {
      const eVar = chunks[i];
      const block = chunks[i + 1];
      const stripped = block.replace(
        /if [^\n]+ then\n\t+[^\n]*:SetReset\([^\n]+\n\t*else\n\t+[^\n]*:SetReset\([^\n]+\n\t*end/g,
        "RESET_BRANCH",
      );
      const resets = stripped.match(new RegExp(`\\b${eVar}:SetReset\\(`, "g")) ?? [];
      const branches = stripped.match(/RESET_BRANCH/g) ?? [];
      if (resets.length + branches.length > 1) {
        findings.push({ code, name, rule: "double-set-reset", detail: `${fnName} calls ${eVar}:SetReset more than once` });
      }
    }
  }

  // 2. Hardcoded TYPE_PENDULUM in GetLocationCountFromEx (blocks Fusion/Synchro/Xyz when EMZ is full).
  if (/GetLocationCountFromEx\([^)]*TYPE_PENDULUM\)/.test(script)) {
    findings.push({
      code,
      name,
      rule: "hardcoded-pendulum-ex-zone",
      detail: "uses GetLocationCountFromEx(..., TYPE_PENDULUM) instead of per-card c",
    });
  }

  // 3. Dead s.dummy helper function.
  if (fns.has("s.dummy")) {
    findings.push({ code, name, rule: "unused-dummy-fn", detail: "emits unused s.dummy function" });
  }

  // 4. Extra Deck Special Summon without GetLocationCountFromEx, and summon filters lacking IsCanBeSpecialSummoned.
  for (const [fnName, body] of fns) {
    if (!body.includes("Duel.SpecialSummon(")) continue;
    // Fusion/Synchro/Xyz/Link summons check Extra Deck zones via CheckFusionMaterial / Is*Summonable.
    const isProcedureSummon =
      body.includes("SelectFusionMaterial") ||
      body.includes("Duel.SynchroSummon") ||
      body.includes("Duel.XyzSummon") ||
      body.includes("Duel.LinkSummon");

    // Find filters passed to SelectMatchingCard / GetMatchingGroup before Duel.SpecialSummon.
    for (const sel of body.matchAll(
      /Duel\.(?:SelectMatchingCard|GetMatchingGroup)\([^,]*,(?:aux\.NecroValleyFilter\()?(s\.\w+)\)?,[^,]+,([^,]+),([^,]+),/g,
    )) {
      const filterName = sel[1];
      const ownLoc = sel[2];
      const oppoLoc = sel[3];
      const filterBody = fns.get(filterName) ?? "";

      // Check if this selection is for a Special Summon (either filter is spfilter or HINTMSG_SPSUMMON precedes it).
      const before = body.slice(Math.max(0, (sel.index ?? 0) - 80), sel.index ?? 0);
      const isSpSelect = filterName.startsWith("s.spfilter") || before.includes("HINTMSG_SPSUMMON");
      if (!isSpSelect) continue;

      // 4a. Summon filter must check IsCanBeSpecialSummoned (unless procedure summon).
      if (!isProcedureSummon && !filterBody.includes("IsCanBeSpecialSummoned")) {
        findings.push({
          code,
          name,
          rule: "summon-filter-can-be-spsummoned",
          detail: `${fnName} selects with ${filterName} lacking IsCanBeSpecialSummoned`,
        });
      }

      // 4b. Extra Deck Special Summon must check GetLocationCountFromEx (or pass explicit 8-arg zone mask to IsCanBeSpecialSummoned).
      const touchesExtra = ownLoc.includes("LOCATION_EXTRA") || oppoLoc.includes("LOCATION_EXTRA");
      if (touchesExtra && !isProcedureSummon) {
        const hasExCheck =
          filterBody.includes("GetLocationCountFromEx") ||
          body.includes("GetLocationCountFromEx") ||
          /IsCanBeSpecialSummoned\([^)]*,[^)]*,[^)]*,[^)]*,[^)]*,[^)]*,[^)]*,[^)]+\)/.test(filterBody);
        if (!hasExCheck) {
          findings.push({
            code,
            name,
            rule: "extra-deck-zone-check",
            detail: `${fnName} Special Summons from LOCATION_EXTRA via ${filterName} without GetLocationCountFromEx`,
          });
        }
      }
    }
  }

  // 5. Effect whose operation calls Duel.SpecialSummon(e:GetHandler(), ...) must check IsCanBeSpecialSummoned in target.
  const initialBody = fns.get("s.initial_effect") ?? "";
  for (const { target, operation } of parseEffectPairs(initialBody)) {
    if (!operation) continue;
    const opBody = fns.get(operation) ?? "";
    if (!/Duel\.SpecialSummon\(e:GetHandler\(\),/.test(opBody)) continue;
    // Optional self-summon ("then you can Special Summon this card") checks IsCanBeSpecialSummoned at SelectYesNo.
    if (opBody.includes("Duel.SelectYesNo(") && opBody.includes("IsCanBeSpecialSummoned")) continue;
    const tgBody = target ? (fns.get(target) ?? "") : "";
    const hasCheck =
      tgBody.includes("IsCanBeSpecialSummoned") ||
      tgBody.includes("IsPlayerCanSpecialSummonMonster") ||
      // Helper called by target (e.g. s.mchk)
      [...tgBody.matchAll(/\b(s\.\w+)\(/g)].some((m) => (fns.get(m[1]) ?? "").includes("IsCanBeSpecialSummoned"));
    if (!hasCheck) {
      findings.push({
        code,
        name,
        rule: "self-summon-can-be-spsummoned",
        detail: `${operation} Special Summons e:GetHandler() without IsCanBeSpecialSummoned in ${target ?? "missing target"}`,
      });
    }
  }

  // 6. CANNOT_ACTIVATE value function checking IsSummonLocation on TYPE_MONSTER must also check SUMMON_TYPE_SPECIAL and LOCATION_MZONE.
  for (const [fnName, body] of fns) {
    if (body.includes("EFFECT_CANNOT_ACTIVATE")) {
      for (const vm of body.matchAll(/SetValue\((s\.\w+)\)/g)) {
        const valBody = fns.get(vm[1]) ?? "";
        if (valBody.includes("IsActiveType(TYPE_MONSTER)") && valBody.includes("IsSummonLocation(")) {
          if (!valBody.includes("IsSummonType(SUMMON_TYPE_SPECIAL)") || !valBody.includes("IsLocation(LOCATION_MZONE)")) {
            findings.push({
              code,
              name,
              rule: "cannot-activate-summoned-from",
              detail: `${vm[1]} checks IsSummonLocation without SUMMON_TYPE_SPECIAL and LOCATION_MZONE`,
            });
          }
        }
      }
    }
  }

  return findings;
}

test("every written YGOPro script passes activation-legality and body lint rules", async () => {
  const library = await openLibrary();
  const tokenStats = createTokenStatsLookup(library.db);
  const writerContext = { constants: library.constants, tokenStats };
  const rows = library.db.exec("SELECT id FROM datas");
  const codes = (rows[0]?.values ?? []).map((v) => Number(v[0]));

  const findings: Finding[] = [];
  let written = 0;

  for (const code of codes) {
    let rml;
    try {
      rml = konamiReader(library, code, "lint", [], library.rulings);
    } catch (err) {
      if (err instanceof TextStop) continue;
      continue;
    }
    const res = writeYgopro(rml, writerContext);
    if (res.unwritten.length || !res.script) continue;
    written++;
    findings.push(...lintScript(code, library.cardName(code), res.script));
  }

  assert.ok(written > 1500, `expected >1500 written scripts, got ${written}`);

  const matchedAllowlist = new Set<string>();
  const unexpected: Finding[] = [];
  for (const f of findings) {
    const key = `${f.code}:${f.rule}`;
    if (ALLOWLIST[key]) {
      matchedAllowlist.add(key);
    } else {
      unexpected.push(f);
    }
  }

  const staleAllowlist = Object.keys(ALLOWLIST).filter((k) => !matchedAllowlist.has(k));

  assert.deepEqual(
    unexpected.map((f) => `${f.code} (${f.name}) [${f.rule}]: ${f.detail}`),
    [],
    `unexpected lint findings (${unexpected.length})`,
  );
  assert.deepEqual(staleAllowlist, [], "stale ALLOWLIST entries should be removed");
});
