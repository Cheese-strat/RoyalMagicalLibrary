import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { EDOPRO_DIALECT } from "../src/builders/scriptWriters/EdoPro/dialect.js";
import { writeEdopro } from "../src/builders/scriptWriters/EdoPro/edoproWriter.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { writeOmega } from "../src/builders/scriptWriters/OmegaYGO/omegaWriter.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import type { CardSchema, SummonMethod } from "../src/lib/cardSchema.js";
import { Constants } from "../src/lib/constants.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const edoproConstants = new Constants(readFileSync("official/edopro-scripts/constant.lua", "utf8"));
const ygoproContext = { constants: library.constants };
const edoproContext = { constants: edoproConstants };

const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(
  fn: (card: CardSchema, ctx: { constants: Constants }) => { script?: string | null; unwritten: string[] },
  card: CardSchema,
  ctx: { constants: Constants },
): string | null {
  const res = fn(card, ctx);
  assert.deepEqual(res.unwritten, [], `${card.name}: ${res.unwritten.join("; ")}`);
  return res.script ?? null;
}

function assertEdoproConstants(code: number, script: string) {
  for (const name of constantsIn(script)) {
    assert.ok(edoproConstants.has(name), `${code}: EDOPro constant.lua missing ${name}`);
  }
}

function withFusion(code: number, said: Partial<SummonMethod>): CardSchema {
  const card = read(code);
  return { ...card, summons: card.summons!.map((s) => (s.method === "FUSION" ? { ...s, ...said } : s)) };
}

// ---- Card codes ----
const BLUE_EYES = 89631139;
const SINGING_LANIUS = 31314549;
const THE_TRICKY = 14778250;
const TRAP_EATER = 13821299;
const GUARDIAN_OF_ORDER = 71799173;
const WIND_PEGASUS = 98506199;
const ARCHFIEND_ZOMBIE_SKULL = 59969392;
const GEM_KNIGHT_PEARL = 71594310;
const GAIA_DRAGON = 91949988;
const LANPHORHYNCHUS = 77637979;
const BERSERKER_OF_THE_TENYI = 5402805;
const DOUBLE_DRAGON_LORDS = 65711558;
const FUSIONIST = 1641882;
const ALLVAIN = 3544583;
const ESSEDARII = 73285669;
const FLASH_KNIGHT = 17390179;
const COUVERTURE = 26435595;
const DARK_ENERGY = 4614116;
const JURASSIC_WORLD = 10080320;
const CHAOS_ANGEL = 22850702;
const PAIR_CYCROID = 16114248;

test("Normal Monsters produce null across YGOPro, YGO Omega, and EDOPro", () => {
  const card = read(BLUE_EYES);
  assert.equal(mustWrite(writeYgopro, card, ygoproContext), null);
  assert.equal(mustWrite(writeOmega, card, ygoproContext), null);
  assert.equal(mustWrite(writeEdopro, card, edoproContext), null);
});

test("YGO Omega inherits YGOPro output identically across representative cards", () => {
  for (const code of [SINGING_LANIUS, THE_TRICKY, GUARDIAN_OF_ORDER, WIND_PEGASUS, DARK_ENERGY, JURASSIC_WORLD]) {
    const card = read(code);
    assert.equal(
      mustWrite(writeOmega, card, ygoproContext),
      mustWrite(writeYgopro, card, ygoproContext),
      `${code} mismatch between YGOPro and Omega`,
    );
  }
});

test("YGOPro vs EDOPro headers, count limits, and PROCEDURE cost selection idioms", () => {
  const lanius = read(SINGING_LANIUS);
  const yLanius = mustWrite(writeYgopro, lanius, ygoproContext)!;
  const eLanius = mustWrite(writeEdopro, lanius, edoproContext)!;
  assert.match(yLanius, /^--.*\nlocal s,id,o=GetID\(\)/);
  assert.match(eLanius, /^--.*\nlocal s,id=GetID\(\)/);
  assert.ok(yLanius.includes("e1:SetCountLimit(1,id+EFFECT_COUNT_CODE_OATH)"));
  assert.ok(eLanius.includes("e1:SetCountLimit(1,id,EFFECT_COUNT_CODE_OATH)"));
  assertEdoproConstants(SINGING_LANIUS, eLanius);

  const tricky = read(THE_TRICKY);
  const yTricky = mustWrite(writeYgopro, tricky, ygoproContext)!;
  const eTricky = mustWrite(writeEdopro, tricky, edoproContext)!;
  assert.ok(yTricky.includes("g:CancelableSelect(tp,1,1,nil)"));
  assert.ok(eTricky.includes("aux.SelectUnselectGroup(g,e,tp,1,1,nil,0)"));
  assert.ok(eTricky.includes("aux.SelectUnselectGroup(g,e,tp,1,1,nil,1,tp,HINTMSG_DISCARD,nil,nil,true)"));
  assertEdoproConstants(THE_TRICKY, eTricky);

  const trapEater = read(TRAP_EATER);
  assertEdoproConstants(TRAP_EATER, mustWrite(writeEdopro, trapEater, edoproContext)!);

  const baseEffect = {
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    targets: false,
    offered: { own: [], opponent: [] },
  };
  const testSource = { readerVersion: "test", scriptHash: "" };

  // Per-duel + counter=1 limit formats `id+o+...` in YGOPro vs `{id,1},...|...` in EDOPro
  const duelLimitCard: CardSchema = {
    code: 99990001,
    name: "Synthetic Counter Limit",
    printed: { kind: "SPELL", subType: "CONTINUOUS" },
    rules: { mustBeProperlySummoned: false, cannotNormalSummon: false },
    source: testSource,
    effects: [
      {
        ...baseEffect,
        kind: "ACTIVATE",
        speed: 1,
        event: "FREE_CHAIN",
        limit: { count: 1, per: "DUEL", shared: "NAME", counter: 1, oath: true },
      },
    ],
  };
  const yLimit = mustWrite(writeYgopro, duelLimitCard, ygoproContext)!;
  const eLimit = mustWrite(writeEdopro, duelLimitCard, edoproContext)!;
  assert.ok(yLimit.includes("e1:SetCountLimit(1,id+o+EFFECT_COUNT_CODE_OATH+EFFECT_COUNT_CODE_DUEL)"));
  assert.ok(eLimit.includes("e1:SetCountLimit(1,{id,1},EFFECT_COUNT_CODE_OATH|EFFECT_COUNT_CODE_DUEL)"));

  // Multi-tribute freeing MZONE uses aux.mzctcheck in YGOPro vs aux.ChkfMMZ(1) in EDOPro
  const mzoneProc: CardSchema = {
    code: 99990002,
    name: "Synthetic MZone Proc",
    printed: { kind: "MONSTER", frame: "EFFECT", level: 8, atk: 2500, def: 2000, race: "WARRIOR", attribute: "LIGHT" },
    rules: { mustBeProperlySummoned: false, cannotNormalSummon: false },
    source: testSource,
    summons: [
      {
        method: "PROCEDURE",
        from: ["HAND"],
        kind: "CONDITION",
        cost: [{ move: "TRIBUTE", pick: "CHOSEN", count: { min: 2, max: 2 }, from: { own: ["MZONE"] }, card: { types: ["MONSTER"] }, reasons: ["COST", "RELEASE"] }],
      },
    ],
  };
  const yMzone = mustWrite(writeYgopro, mzoneProc, ygoproContext)!;
  const eMzone = mustWrite(writeEdopro, mzoneProc, edoproContext)!;
  assert.ok(yMzone.includes("g:CheckSubGroup(aux.mzctcheck,2,2,tp)"));
  assert.ok(eMzone.includes("aux.SelectUnselectGroup(g,e,tp,2,2,aux.ChkfMMZ(1),0)"));
});

test("YGOPro vs EDOPro Extra Deck procedures, Contact Fusion, Pendulum, and material filters", () => {
  const pegasus = read(WIND_PEGASUS);
  const ePegasus = mustWrite(writeEdopro, pegasus, edoproContext)!;
  assert.ok(ePegasus.includes("Synchro.AddProcedure(c,nil,1,1,Synchro.NonTuner(nil),1,99)"));
  assertEdoproConstants(WIND_PEGASUS, ePegasus);

  const zombie = read(ARCHFIEND_ZOMBIE_SKULL);
  const yZombie = mustWrite(writeYgopro, zombie, ygoproContext)!;
  const eZombie = mustWrite(writeEdopro, zombie, edoproContext)!;
  assert.ok(yZombie.includes("aux.AddSynchroMixProcedure(c,"));
  assert.ok(eZombie.includes("Synchro.AddProcedure(c,aux.FilterSummonCode(33420078),1,1,Synchro.NonTunerEx(Card.IsRace,RACE_ZOMBIE),2,99)"));
  assertEdoproConstants(ARCHFIEND_ZOMBIE_SKULL, eZombie);

  const pearl = read(GEM_KNIGHT_PEARL);
  const ePearl = mustWrite(writeEdopro, pearl, edoproContext)!;
  assert.ok(ePearl.includes("Xyz.AddProcedure(c,nil,4,2)"));
  assertEdoproConstants(GEM_KNIGHT_PEARL, ePearl);

  const gaia = read(GAIA_DRAGON);
  const eGaia = mustWrite(writeEdopro, gaia, edoproContext)!;
  assert.ok(eGaia.includes("Xyz.AddProcedure(c,nil,7,2,s.ovfilter,aux.Stringid(id,0))"));
  assertEdoproConstants(GAIA_DRAGON, eGaia);

  const lan = read(LANPHORHYNCHUS);
  const eLan = mustWrite(writeEdopro, lan, edoproContext)!;
  assert.ok(eLan.includes("Link.AddProcedure(c,nil,2,2)"));

  const berserker = read(BERSERKER_OF_THE_TENYI);
  const eBerserker = mustWrite(writeEdopro, berserker, edoproContext)!;
  assert.ok(eBerserker.includes("Link.AddProcedure(c,nil,2,nil,s.lcheck)"));
  assert.ok(eBerserker.includes("function s.lfilter(c,lc,sumtype,tp)"));
  assert.ok(eBerserker.includes("c:IsType(TYPE_LINK,lc,sumtype,tp)"));
  assertEdoproConstants(BERSERKER_OF_THE_TENYI, eBerserker);

  const ddl = { ...read(DOUBLE_DRAGON_LORDS), effects: [] };
  const eDdl = mustWrite(writeEdopro, ddl, edoproContext)!;
  assert.ok(eDdl.includes("Link.AddProcedure(c,aux.FilterBoolFunctionEx(Card.IsRace,RACE_BEASTWARRIOR),2,2,s.lcheck)"));
  assertEdoproConstants(DOUBLE_DRAGON_LORDS, eDdl);

  const fusionist = withFusion(FUSIONIST, { substitutes: true, withoutMaterials: true });
  const eFusionist = mustWrite(writeEdopro, fusionist, edoproContext)!;
  assert.ok(eFusionist.includes("Fusion.AddProcMix(c,true,true,38142739,83464209)"));

  const allvain = withFusion(ALLVAIN, { withoutMaterials: true });
  const eAllvain = mustWrite(writeEdopro, allvain, edoproContext)!;
  assert.ok(eAllvain.includes("Fusion.AddProcMixN(c,false,true,aux.FilterBoolFunctionEx(Card.IsType,TYPE_NORMAL),2)"));

  const essedarii = read(ESSEDARII);
  const eEssedarii = mustWrite(writeEdopro, essedarii, edoproContext)!;
  assert.ok(eEssedarii.includes("Fusion.AddProcMixN(c,false,false,aux.FilterBoolFunctionEx(Card.IsSetCard,0x1019),2)"));
  assert.ok(eEssedarii.includes("Fusion.AddContactProc(c,s.contactfil,s.contactop,s.splimit)"));
  assert.ok(eEssedarii.includes("function s.contactfil(tp)"));
  assertEdoproConstants(ESSEDARII, eEssedarii);

  const flash = read(FLASH_KNIGHT);
  const eFlash = mustWrite(writeEdopro, flash, edoproContext)!;
  assert.ok(eFlash.includes("Pendulum.AddProcedure(c)"));

  const couverture = { ...withFusion(COUVERTURE, { withoutMaterials: true }), effects: [] };
  const eCouverture = mustWrite(writeEdopro, couverture, edoproContext)!;
  assert.ok(eCouverture.includes("Pendulum.AddProcedure(c,false)"));
  assertEdoproConstants(COUVERTURE, eCouverture);

  // Infinite-material Xyz uses Xyz.InfiniteMats instead of deprecated 99
  const infXyz: CardSchema = {
    code: 99990003,
    name: "Synthetic Infinite Xyz",
    printed: { kind: "MONSTER", frame: "XYZ", rank: 4, atk: 2000, def: 2000, race: "MACHINE", attribute: "LIGHT" },
    rules: { mustBeProperlySummoned: true, cannotNormalSummon: false },
    source: { readerVersion: "test", scriptHash: "" },
    summons: [
      {
        method: "XYZ",
        from: ["EXTRA"],
        materials: [{ count: { min: 2, max: 99 }, role: "ANY", card: { numbers: { LEVEL: { is: [4] } } } }],
      },
    ],
  };
  const eInfXyz = mustWrite(writeEdopro, infXyz, edoproContext)!;
  assert.ok(eInfXyz.includes("Xyz.AddProcedure(c,nil,4,2,nil,nil,Xyz.InfiniteMats)"));
});

test("EDOPro quirks: listed metadata, CHANGE_CODE fallback, allTypes, auxHelpers, and constant/method renames", () => {
  const effBase = {
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    targets: false,
    offered: { own: [], opponent: [] },
  };
  const card: CardSchema = {
    code: 99990004,
    name: "Synthetic Dialect Matrix",
    printed: { kind: "MONSTER", frame: "EFFECT", level: 4, atk: 1600, def: 1200, race: "WINDBEAST", attribute: "WIND" },
    source: { readerVersion: "test", scriptHash: "" },
    rules: {
      mustBeProperlySummoned: false,
      cannotNormalSummon: false,
      listed: {
        mentions: [76812113, 89631139],
        mentionsArchetypes: [0x64],
        mentionsMonsterArchetypes: [0x3008],
        materials: [12206212],
        materialArchetypes: [0x64],
        countersPlaced: [0x1],
        countersMentioned: [0x1],
      },
    },
    effects: [
      {
        ...effBase,
        kind: "UNCLASSIFIED",
        from: ["MZONE"],
        applies: [{ effect: "CHANGE_CODE", to: "THIS_CARD", value: 76812113 }],
      },
      {
        ...effBase,
        kind: "CONTINUOUS",
        from: ["MZONE"],
        applies: [
          { effect: "CANNOT_BE_EFFECT_TARGET", to: "THIS_CARD", value: 1, requires: [{ effect: { player: "OWN" } }] },
          { effect: "SPSUMMON_CONDITION", to: "THIS_CARD", requires: [{ summonType: ["LINK"] }] },
        ],
      },
      {
        ...effBase,
        kind: "CONTINUOUS",
        from: ["MZONE"],
        applies: [
          {
            effect: "UPDATE_ATTACK",
            to: { places: { own: ["MZONE"], opponent: [] } },
            value: 300,
            cards: {
              allTypes: ["MONSTER", "TUNER"],
              races: ["WINDBEAST", "PSYCHO"],
            },
          },
        ],
      },
    ],
  };

  const yScript = mustWrite(writeYgopro, card, ygoproContext)!;
  const eScript = mustWrite(writeEdopro, card, edoproContext)!;

  // listed metadata: inside s.initial_effect in YGOPro (deduplicating EnableChangeCode's 76812113, emitting mentionsMonsterArchetypes only) vs top-level s.* in EDOPro
  assert.ok(yScript.includes("\taux.AddCodeList(c,89631139)"));
  assert.ok(!yScript.includes("aux.AddCodeList(c,76812113"));
  assert.ok(yScript.includes("\taux.AddSetNameMonsterList(c,0x3008)"));
  assert.ok(!yScript.includes("aux.AddSetNameMonsterList(c,0x64)"));
  assert.ok(!eScript.includes("aux.AddCodeList"));
  assert.ok(eScript.includes("\ns.listed_names={76812113,89631139}\n"));
  assert.ok(eScript.includes("\ns.listed_series={0x64}\n"));
  assert.ok(eScript.includes("\ns.material={12206212}\n"));
  assert.ok(eScript.includes("\ns.material_setcode=0x64\n"));
  assert.ok(eScript.includes("\ns.counter_place_list={0x1}\n"));
  assert.ok(eScript.includes("\ns.counter_list={0x1}\n"));

  // CHANGE_CODE shortcut in YGOPro vs standard EFFECT_CHANGE_CODE in EDOPro
  assert.ok(yScript.includes("aux.EnableChangeCode(c,76812113)"));
  assert.ok(eScript.includes("SetCode(EFFECT_CHANGE_CODE)"));
  assert.ok(eScript.includes("SetValue(76812113)"));

  // auxHelper renames: aux.linklimit -> aux.lnklimit; aux.tgsval -> s.val
  assert.ok(yScript.includes("aux.linklimit"));
  assert.ok(eScript.includes("aux.lnklimit"));
  assert.ok(yScript.includes("aux.tgsval"));
  assert.ok(!eScript.includes("aux.tgsval"));
  assert.ok(eScript.includes("function s.val(e,re,rp)"));

  // allTypes & constant renames
  assert.ok(yScript.includes("c:IsAllTypes(TYPE_MONSTER+TYPE_TUNER)"));
  assert.ok(eScript.includes("c:GetType()&(TYPE_MONSTER+TYPE_TUNER)==TYPE_MONSTER+TYPE_TUNER"));
  assert.ok(yScript.includes("RACE_WINDBEAST+RACE_PSYCHO"));
  assert.ok(eScript.includes("RACE_WINGEDBEAST+RACE_PSYCHIC"));

  // EDOPro postProcess renames Card methods cleanly
  assert.equal(EDOPRO_DIALECT.postProcess!("return c:IsDualState() or c:IsLinkState()"), "return c:IsGeminiStatus() or c:IsLinked()");
  assertEdoproConstants(card.code, eScript);
});

test("EDOPro cleanly reports Unwritten for unverified EDOPro-specific procedures rather than emitting partial Lua", () => {
  const chaos = writeEdopro(read(CHAOS_ANGEL), edoproContext);
  assert.equal(chaos.script, undefined);
  assert.ok(chaos.unwritten.some((r) => r.includes("Synchro Mix")), chaos.unwritten.join("; "));

  const pair = writeEdopro(withFusion(PAIR_CYCROID, { withoutMaterials: false }), edoproContext);
  assert.equal(pair.script, undefined);
  assert.ok(pair.unwritten.some((r) => r.includes("materialsRequire")), pair.unwritten.join("; "));
});
