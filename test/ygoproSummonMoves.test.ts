import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  SelectCardAdvancor,
  SummonPlaceAdvancor,
  type Advancor,
  type OcgcoreNewCardParams,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { indent, mask, Script } from "../src/builders/scriptWriters/library/emit.js";
import {
  writeExtraDeckSummon,
  writeFusionSummon,
  writeNormalSummon,
  writeRitualSpellEffect,
  writeRitualSummon,
  writeTokenSummon,
  writeTrapMonsterSummon,
  type SummonMoveResult,
} from "../src/builders/scriptWriters/library/summonMoves.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import { checkScript } from "../src/check.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const lookup = createTokenStatsLookup(library.db);
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

// Card codes
const BLACK_LUSTER_RITUAL = 55761792;
const BLACK_LUSTER_SOLDIER = 5405694;
const POLYMERIZATION = 24094653;
const FUSIONIST = 1641882;
const PETIT_ANGEL = 38142739;
const MYSTICAL_SHEEP_2 = 83464209;
const SCRAP_ARCHFIEND = 45815891;
const LANPHORHYNCHUS = 77637979;
const TUNE_WARRIOR = 74093656;
const KOJIKOCY = 1184620;
const SUMMONED_SKULL = 70781052;
const BLUE_EYES = 89631139;
const GEM_KNIGHT_PEARL = 71594310;
const PRIMAL_BEING_TOKEN = 27204312;
const SHEEP_TOKEN = 73915052;
const KOAKI_MEIRU_TOKEN = 176393;
const MIMESIS_ELEPHANT = 10632284;
const TIKI_CURSE = 3129635;
const SHADE_BRIGANDINE = 98827725;
const CLOWN_CREW_REHEARSAL = 20448151;

// Real card codes overridden via library.withScript for harness tests
const TEST_SPELL = 32807846; // Reinforcement of the Army (Normal Spell)
const TEST_SPELL_2 = 53129443; // Dark Hole (Normal Spell)
const TEST_MONSTER = 97268402; // Effect Veiler (Effect Monster)

function assertValidConstants(text: string, label: string) {
  for (const name of constantsIn(text)) {
    assert.ok(library.constants.has(name), `${label}: constant.lua missing ${name}`);
  }
}

// ---- Unit & Parity Tests ----

test("createTokenStatsLookup queries fixed tokens, '?' tokens (-2), archetypes, and missing codes cleanly", () => {
  const primal = lookup(PRIMAL_BEING_TOKEN);
  assert.deepEqual(primal, {
    code: PRIMAL_BEING_TOKEN,
    atk: -2,
    def: -2,
    level: 11,
    race: 0x100,
    attribute: 0x10,
    type: 0x4011,
    setcodes: [],
  });
  // Cached repeat lookup returns identical object
  assert.equal(lookup(PRIMAL_BEING_TOKEN), primal);

  const sheep = lookup(SHEEP_TOKEN);
  assert.deepEqual(sheep, {
    code: SHEEP_TOKEN,
    atk: 0,
    def: 0,
    level: 1,
    race: 0x4000,
    attribute: 0x1,
    type: 0x4011,
    setcodes: [],
  });

  const koaki = lookup(KOAKI_MEIRU_TOKEN);
  assert.ok(koaki);
  assert.deepEqual(koaki.setcodes, [0x1d]);

  const mimesis = lookup(MIMESIS_ELEPHANT);
  assert.ok(mimesis);
  assert.equal(mimesis.atk, 0);
  assert.equal(mimesis.def, 2000);
  assert.equal(mimesis.level, 2);

  assert.equal(lookup(999999999), undefined);
  assert.equal(lookup(1.5), undefined);
});

test("Black Luster Ritual and Polymerization match MyCard checkScript registrations and compile with valid constants", () => {
  // 1. Black Luster Ritual (55761792) via konamiReader + writeRitualSpellEffect
  const ritualCard = read(BLACK_LUSTER_RITUAL);
  const ritualScript = new Script(ritualCard.code, ritualCard.name, YGOPRO_DIALECT);
  writeRitualSpellEffect(ritualScript, ritualCard, ritualCard.effects![0]);
  const ritualLua = ritualScript.render();
  assertValidConstants(ritualLua, "Black Luster Ritual");
  assert.match(ritualLua, /aux\.AddRitualProcGreaterCode\(c,5405694\)/);
  const ritualChk = checkScript(library, BLACK_LUSTER_RITUAL, ritualLua);
  assert.equal(ritualChk.status, "MATCHES", ritualChk.differences.join("; "));

  // 2. Clown Crew Rehearsal (20448151) GY Ignition Ritual effect via pause=true
  const rehearsalScript = new Script(CLOWN_CREW_REHEARSAL, "Clown Crew Rehearsal", YGOPRO_DIALECT);
  writeRitualSpellEffect(
    rehearsalScript,
    { code: CLOWN_CREW_REHEARSAL, name: "Clown Crew Rehearsal", printed: { kind: "SPELL", subType: "NORMAL" }, rules: { mustBeProperlySummoned: false, cannotNormalSummon: false }, source: { readerVersion: "test", scriptHash: "" } },
    {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      targets: false,
      offered: { own: [], opponent: [] },
      speed: 1,
      from: ["GRAVE"],
      limit: { count: 1, per: "TURN", shared: "NAME", counter: 1, oath: false },
      cost: [{ move: "BANISH", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }],
      does: [
        {
          part: 1,
          level: "EFFECT",
          optional: false,
          moves: [
            {
              move: "RITUAL_SUMMON",
              cards: { ref: "CHOSEN1" },
              pick: "CHOSEN",
              count: { min: 1, max: 1 },
              from: { own: ["HAND"] },
              card: { types: ["RITUAL"], allTypes: ["MONSTER"], archetypes: [476] },
              to: { all: { from: { own: ["HAND", "MZONE"] }, card: { types: ["MONSTER"] } } },
              levels: "AT_LEAST",
            },
          ],
        },
      ],
    },
  );
  const rehearsalLua = rehearsalScript.render();
  assertValidConstants(rehearsalLua, "Clown Crew Rehearsal GY Ritual");
  assert.match(rehearsalLua, /aux\.AddRitualProcGreater2\(c,aux\.FilterBoolFunction\(Card\.IsSetCard,0x1dc\),LOCATION_HAND,nil,nil,true\)/);
  assert.match(rehearsalLua, /\be\d+:SetCost\(aux\.bfgcost\)/);

  // 3. Polymerization (24094653) via konamiReader + writeFusionSummon
  const polyCard = read(POLYMERIZATION);
  const polyBuilder = new Script(polyCard.code, polyCard.name, YGOPRO_DIALECT);
  const polyRes = writeFusionSummon(polyBuilder, polyCard.effects![0].does![0].moves![0]);
  const polyTg = polyBuilder.fn("target", "e,tp,eg,ep,ev,re,r,rp,chk", [
    "if chk==0 then",
    ...indent(polyRes.chkLines),
    "end",
    ...polyRes.opInfoLines,
  ]);
  const polyOp = polyBuilder.fn("activate", "e,tp,eg,ep,ev,re,r,rp", polyRes.opLines);
  polyBuilder.effect([
    `SetCategory(${mask(polyRes.categories.map((c) => `CATEGORY_${c}`))})`,
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${polyTg})`,
    `SetOperation(${polyOp})`,
  ]);
  const polyRendered = polyBuilder.render();
  assertValidConstants(polyRendered, "Polymerization");
  const polyChk = checkScript(library, POLYMERIZATION, polyRendered);
  assert.equal(polyChk.status, "MATCHES", polyChk.differences.join("; "));
});

test("inline Ritual, Extra Deck (Synchro/Xyz/Link), Normal, Token, and Trap Monster builders emit valid constants", () => {
  const s = new Script(TEST_SPELL, "All Summon Moves", YGOPRO_DIALECT);

  const ritInline = writeRitualSummon(s, {
    move: "RITUAL_SUMMON",
    from: { own: ["HAND", "GRAVE"] },
    card: { names: [BLACK_LUSTER_SOLDIER] },
    to: { all: { from: { own: ["HAND"] }, card: { types: ["MONSTER"] } } },
    levels: "EQUAL",
    levelTotal: 8,
  });
  assert.ok(ritInline.categories.includes("GRAVE_SPSUMMON"));

  const edXyz = writeExtraDeckSummon(s, {
    move: "XYZ_SUMMON",
    card: { archetypes: [0x7f] },
    from: { own: ["EXTRA"] },
  });
  assert.match(edXyz.opLines.join("\n"), /Duel\.XyzSummon/);

  const edLinkForced = writeExtraDeckSummon(s, {
    move: "LINK_SUMMON",
    from: { own: ["EXTRA"] },
    card: { types: ["LINK"] },
    requires: [{ contains: { group: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN1" } }, card: { who: "THIS_CARD" } } }],
  });
  assert.match(edLinkForced.opLines.join("\n"), /Duel\.LinkSummon\(tp,tc,nil,c\)/);

  const tokMulti = writeTokenSummon(s, {
    move: "SPECIAL_SUMMON",
    cards: { token: SHEEP_TOKEN },
    count: { min: 2, max: 2 },
    position: ["FACEUP_DEFENSE"],
  }, lookup);
  assert.match(tokMulti.chkLines.join("\n"), /59822133/);
  assert.match(tokMulti.opLines.join("\n"), /Duel\.SpecialSummonStep/);
  assert.match(tokMulti.opLines.join("\n"), /Duel\.SpecialSummonComplete/);

  const trapTiki = writeTrapMonsterSummon(
    s,
    { code: TIKI_CURSE, name: "Tiki Curse", printed: { kind: "TRAP", subType: "CONTINUOUS" }, rules: { mustBeProperlySummoned: false, cannotNormalSummon: false }, effects: [{ kind: "TRIGGER", fromProcedure: false, inSummons: false, mandatory: true, targets: false, from: ["MZONE"], offered: { own: [], opponent: [] } }], source: { readerVersion: "test", scriptHash: "" } },
    { move: "SPECIAL_SUMMON", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", summonType: ["SELF"] },
    lookup,
  );
  assert.match(trapTiki.opLines.join("\n"), /c:AddMonsterAttribute\(TYPE_EFFECT\+TYPE_TRAP\)/);
  assert.match(trapTiki.opLines.join("\n"), /Duel\.SpecialSummon\(c,SUMMON_VALUE_SELF,tp,tp,true,false,POS_FACEUP\)/);

  const trapBrigandine = writeTrapMonsterSummon(
    s,
    { code: SHADE_BRIGANDINE, name: "The Phantom Knights of Shade Brigandine", printed: { kind: "TRAP", subType: "NORMAL" }, rules: { mustBeProperlySummoned: false, cannotNormalSummon: false }, source: { readerVersion: "test", scriptHash: "" } },
    { move: "SPECIAL_SUMMON", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", position: ["FACEUP_DEFENSE"] },
    lookup,
  );
  assert.match(trapBrigandine.chkLines.join("\n"), /TYPES_NORMAL_TRAP_MONSTER/);
  assert.match(trapBrigandine.opLines.join("\n"), /c:AddMonsterAttribute\(TYPE_NORMAL\)/);
  assert.match(trapBrigandine.opLines.join("\n"), /POS_FACEUP_DEFENSE/);

  assertValidConstants(s.render(), "combined summon moves script");
});

// ---- Live koishipro-core.js duel harness ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const STATUS_PROC_COMPLETE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, SSET: 4, ACTIVATE: 5, TO_EP: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface IdleMsg {
  summonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const fieldCards = (d: ReturnType<typeof runDuel>["duel"], location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

function buildSpellScript(code: number, name: string, build: (script: Script) => SummonMoveResult): string {
  const script = new Script(code, name, YGOPRO_DIALECT);
  const res = build(script);
  const tg = script.fn("target", "e,tp,eg,ep,ev,re,r,rp,chk", [
    "if chk==0 then",
    ...indent(res.chkLines),
    "end",
    ...res.opInfoLines,
  ]);
  const op = script.fn("activate", "e,tp,eg,ep,ev,re,r,rp", res.opLines);
  script.effect([
    `SetCategory(${mask(res.categories.map((c) => `CATEGORY_${c}`))})`,
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${tg})`,
    `SetOperation(${op})`,
  ]);
  const text = script.render();
  assertValidConstants(text, `${name} (${code})`);
  return text;
}

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) {
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) =>
        "spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++) : undefined;
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) {
          return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        }
        if ("chains" in msg) {
          return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      return d;
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  scriptErrors = [];
  let fn = exec;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = fn;
    fn = () => library.withScript(Number(code), text, inner);
  }
  const d = fn();
  return { duel: d, errors: scriptErrors };
}

// ---- Mandatory 5+ Live koishipro-core.js Mini-Duels ----

test("duel 1: writeRitualSpellEffect and writeRitualSummon Ritual Summon Black Luster Soldier with CompleteProcedure", () => {
  const card = read(BLACK_LUSTER_RITUAL);
  const ritualScriptObj = new Script(card.code, card.name, YGOPRO_DIALECT);
  writeRitualSpellEffect(ritualScriptObj, card, card.effects![0]);
  const ritualLua = ritualScriptObj.render();

  const { duel, errors } = runDuel(
    { [BLACK_LUSTER_RITUAL]: ritualLua },
    [
      makeCard(BLACK_LUSTER_RITUAL, HAND, 0, 0),
      makeCard(BLACK_LUSTER_SOLDIER, HAND, 1, 0),
      makeCard(BLUE_EYES, HAND, 2, 0),
    ],
    [SelectCardAdvancor({ code: BLACK_LUSTER_SOLDIER }, { code: BLUE_EYES })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, BLACK_LUSTER_RITUAL)!) : undefined,
  );
  try {
    assert.deepEqual(errors, []);
    const bls = fieldCards(duel, MZONE, 0).find((c) => c.code === BLACK_LUSTER_SOLDIER);
    assert.ok(bls, "Black Luster Soldier must be on MZONE");
    assert.ok(((bls.status ?? 0) & STATUS_PROC_COMPLETE) !== 0, "Black Luster Soldier must have STATUS_PROC_COMPLETE");
    assert.equal(fieldCards(duel, GRAVE, 0).some((c) => c.code === BLUE_EYES), true, "Blue-Eyes Tributed to GY");
  } finally {
    duel.endDuel();
  }

  // Also test inline writeRitualSummon (equal 8, hand only)
  const inlineLua = buildSpellScript(TEST_SPELL, "Inline Ritual", (s) =>
    writeRitualSummon(s, {
      move: "RITUAL_SUMMON",
      from: { own: ["HAND"] },
      to: { all: { from: { own: ["HAND"] }, card: { types: ["MONSTER"] } } },
      levels: "EQUAL",
      levelTotal: 8,
    }),
  );
  const inlineDuel = runDuel(
    { [TEST_SPELL]: inlineLua },
    [
      makeCard(TEST_SPELL, HAND, 0, 0),
      makeCard(BLACK_LUSTER_SOLDIER, HAND, 1, 0),
      makeCard(BLUE_EYES, HAND, 2, 0),
    ],
    [SelectCardAdvancor({ code: BLACK_LUSTER_SOLDIER }, { code: BLUE_EYES })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL)!) : undefined,
  );
  try {
    assert.deepEqual(inlineDuel.errors, []);
    assert.equal(fieldCards(inlineDuel.duel, MZONE, 0).some((c) => c.code === BLACK_LUSTER_SOLDIER), true);
  } finally {
    inlineDuel.duel.endDuel();
  }
});

test("duel 2: writeFusionSummon Fusion Summons Fusionist from Extra Deck using hand materials", () => {
  const polyCard = read(POLYMERIZATION);
  const polyLua = buildSpellScript(polyCard.code, polyCard.name, (s) =>
    writeFusionSummon(s, polyCard.effects![0].does![0].moves![0]),
  );

  const { duel, errors } = runDuel(
    { [POLYMERIZATION]: polyLua },
    [
      makeCard(POLYMERIZATION, HAND, 0, 0),
      makeCard(PETIT_ANGEL, HAND, 1, 0),
      makeCard(MYSTICAL_SHEEP_2, HAND, 2, 0),
      makeCard(FUSIONIST, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: FUSIONIST }, { code: PETIT_ANGEL }, { code: MYSTICAL_SHEEP_2 })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, POLYMERIZATION)!) : undefined,
  );
  try {
    assert.deepEqual(errors, []);
    const fusionist = fieldCards(duel, MZONE, 0).find((c) => c.code === FUSIONIST);
    assert.ok(fusionist, "Fusionist must be Fusion Summoned onto MZONE");
    assert.ok(((fusionist.status ?? 0) & STATUS_PROC_COMPLETE) !== 0);
    assert.equal(fieldCards(duel, GRAVE, 0).some((c) => c.code === PETIT_ANGEL), true);
    assert.equal(fieldCards(duel, GRAVE, 0).some((c) => c.code === MYSTICAL_SHEEP_2), true);
  } finally {
    duel.endDuel();
  }
});

test("duel 3: writeExtraDeckSummon executes SYNCHRO_SUMMON and LINK_SUMMON cleanly", () => {
  const synSpell = buildSpellScript(TEST_SPELL, "Immediate Synchro", (s) =>
    writeExtraDeckSummon(s, { move: "SYNCHRO_SUMMON", from: { own: ["EXTRA"] } }),
  );
  const synRes = runDuel(
    { [TEST_SPELL]: synSpell },
    [
      makeCard(TEST_SPELL, HAND, 0, 0),
      makeCard(TUNE_WARRIOR, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(KOJIKOCY, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(SCRAP_ARCHFIEND, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: SCRAP_ARCHFIEND }, { code: TUNE_WARRIOR }, { code: KOJIKOCY })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL)!) : undefined,
  );
  try {
    assert.deepEqual(synRes.errors, []);
    assert.equal(fieldCards(synRes.duel, MZONE, 0).some((c) => c.code === SCRAP_ARCHFIEND), true, "Scrap Archfiend Synchro Summoned");
  } finally {
    synRes.duel.endDuel();
  }

  const lnkSpell = buildSpellScript(TEST_SPELL_2, "Immediate Link", (s) =>
    writeExtraDeckSummon(s, { move: "LINK_SUMMON", from: { own: ["EXTRA"] } }),
  );
  const lnkRes = runDuel(
    { [TEST_SPELL_2]: lnkSpell },
    [
      makeCard(TEST_SPELL_2, HAND, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(KOJIKOCY, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(LANPHORHYNCHUS, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: LANPHORHYNCHUS }, { code: KOJIKOCY }, { code: KOJIKOCY })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL_2)!) : undefined,
  );
  try {
    assert.deepEqual(lnkRes.errors, []);
    assert.equal(fieldCards(lnkRes.duel, MZONE, 0).some((c) => c.code === LANPHORHYNCHUS), true, "LANphorhynchus Link Summoned");
  } finally {
    lnkRes.duel.endDuel();
  }

  // XYZ_SUMMON (Gem-Knight Pearl)
  const xyzSpell = buildSpellScript(TEST_SPELL, "Immediate Xyz", (s) =>
    writeExtraDeckSummon(s, { move: "XYZ_SUMMON", from: { own: ["EXTRA"] } }),
  );
  const xyzRes = runDuel(
    { [TEST_SPELL]: xyzSpell },
    [
      makeCard(TEST_SPELL, HAND, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(KOJIKOCY, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(GEM_KNIGHT_PEARL, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: GEM_KNIGHT_PEARL }, { code: KOJIKOCY }, { code: KOJIKOCY })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL)!) : undefined,
  );
  try {
    assert.deepEqual(xyzRes.errors, []);
    assert.equal(fieldCards(xyzRes.duel, MZONE, 0).some((c) => c.code === GEM_KNIGHT_PEARL), true, "Gem-Knight Pearl Xyz Summoned");
  } finally {
    xyzRes.duel.endDuel();
  }

  // Forced THIS_CARD Link Summon via monster Ignition effect
  const forcedScriptObj = new Script(TEST_MONSTER, "Forced Self Linker", YGOPRO_DIALECT);
  const forcedRes = writeExtraDeckSummon(forcedScriptObj, {
    move: "LINK_SUMMON",
    from: { own: ["EXTRA"] },
    card: { types: ["LINK"] },
    requires: [{ contains: { group: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN1" } }, card: { who: "THIS_CARD" } } }],
  });
  const forcedTg = forcedScriptObj.fn("edtg", "e,tp,eg,ep,ev,re,r,rp,chk", [
    "if chk==0 then",
    ...indent(forcedRes.chkLines),
    "end",
    ...forcedRes.opInfoLines,
  ]);
  const forcedOp = forcedScriptObj.fn("edop", "e,tp,eg,ep,ev,re,r,rp", forcedRes.opLines);
  forcedScriptObj.effect([
    `SetCategory(${mask(forcedRes.categories.map((c) => `CATEGORY_${c}`))})`,
    "SetType(EFFECT_TYPE_IGNITION)",
    "SetRange(LOCATION_MZONE)",
    `SetTarget(${forcedTg})`,
    `SetOperation(${forcedOp})`,
  ]);
  const forcedLua = forcedScriptObj.render();
  assertValidConstants(forcedLua, "Forced Self Linker");
  const forcedDuel = runDuel(
    { [TEST_MONSTER]: forcedLua },
    [
      makeCard(TEST_MONSTER, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(TUNE_WARRIOR, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(LANPHORHYNCHUS, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: LANPHORHYNCHUS }, { code: TEST_MONSTER }, { code: TUNE_WARRIOR })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_MONSTER)!) : undefined,
  );
  try {
    assert.deepEqual(forcedDuel.errors, []);
    assert.equal(fieldCards(forcedDuel.duel, MZONE, 0).some((c) => c.code === LANPHORHYNCHUS), true, "Forced self LINK_SUMMON succeeded");
  } finally {
    forcedDuel.duel.endDuel();
  }
});

test("duel 4: writeNormalSummon offers Set choice when position omitted, and restricts to face-up Attack when FACEUP", () => {
  let sawPositionPrompt = false;
  const pickFacedownPos: Advancor = (msg) => {
    if ("positions" in msg) {
      sawPositionPrompt = true;
      const m = msg as unknown as { positions: number[]; prepareResponse(pos: number): Uint8Array };
      return m.prepareResponse(POS_FACEDOWN_DEFENSE);
    }
    return undefined;
  };

  // A: Set allowed (Tribute Set Summoned Skull in face-down Defense)
  const setAllowedLua = buildSpellScript(TEST_SPELL, "Tribute Summon or Set", (s) =>
    writeNormalSummon(s, { move: "NORMAL_SUMMON", from: { own: ["HAND"] }, summonType: ["ADVANCE"] }),
  );
  const setDuel = runDuel(
    { [TEST_SPELL]: setAllowedLua },
    [
      makeCard(TEST_SPELL, HAND, 0, 0),
      makeCard(SUMMONED_SKULL, HAND, 1, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0, POS_FACEUP_ATTACK),
    ],
    [pickFacedownPos, SelectCardAdvancor({ code: SUMMONED_SKULL }, { code: KOJIKOCY })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL)!) : undefined,
  );
  try {
    assert.deepEqual(setDuel.errors, []);
    assert.equal(sawPositionPrompt, true, "SelectPosition must be offered when Set is allowed");
    const skull = fieldCards(setDuel.duel, MZONE, 0).find((c) => c.code === SUMMONED_SKULL);
    assert.ok(skull, "Summoned Skull Tribute Set on field");
    assert.equal(skull.position, POS_FACEDOWN_DEFENSE);
  } finally {
    setDuel.duel.endDuel();
  }

  // B: FACEUP only (no SelectPosition prompt, face-up Attack Position)
  sawPositionPrompt = false;
  const faceupOnlyLua = buildSpellScript(TEST_SPELL_2, "Tribute Summon Faceup", (s) =>
    writeNormalSummon(s, {
      move: "NORMAL_SUMMON",
      from: { own: ["HAND"] },
      summonType: ["ADVANCE"],
      position: ["FACEUP"],
    }),
  );
  const faceupDuel = runDuel(
    { [TEST_SPELL_2]: faceupOnlyLua },
    [
      makeCard(TEST_SPELL_2, HAND, 0, 0),
      makeCard(SUMMONED_SKULL, HAND, 1, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0, POS_FACEUP_ATTACK),
    ],
    [pickFacedownPos, SelectCardAdvancor({ code: SUMMONED_SKULL }, { code: KOJIKOCY })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL_2)!) : undefined,
  );
  try {
    assert.deepEqual(faceupDuel.errors, []);
    assert.equal(sawPositionPrompt, false, "SelectPosition must not trigger when position is FACEUP only");
    const skull = fieldCards(faceupDuel.duel, MZONE, 0).find((c) => c.code === SUMMONED_SKULL);
    assert.ok(skull, "Summoned Skull Tribute Summoned face-up");
    assert.equal(skull.position, POS_FACEUP_ATTACK);
  } finally {
    faceupDuel.duel.endDuel();
  }
});

test("duel 5: writeTokenSummon Summons '?' Primal Being Token to opponent's field with exact dynamic ATK/DEF", () => {
  const tokenSpell = buildSpellScript(TEST_SPELL, "Spawn Primal Token", (s) =>
    writeTokenSummon(
      s,
      { move: "SPECIAL_SUMMON", cards: { token: PRIMAL_BEING_TOKEN }, player: "OPPONENT" },
      lookup,
      { dynamicAtk: "2700", dynamicDef: "2100" },
    ),
  );

  const { duel, errors } = runDuel(
    { [TEST_SPELL]: tokenSpell },
    [makeCard(TEST_SPELL, HAND, 0, 0)],
    [],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL)!) : undefined,
  );
  try {
    assert.deepEqual(errors, []);
    const oppField = fieldCards(duel, MZONE, 1);
    const token = oppField.find((c) => c.code === PRIMAL_BEING_TOKEN);
    assert.ok(token, "Primal Being Token must be Summoned onto opponent's MZONE");
    assert.equal(token.attack, 2700);
    assert.equal(token.defense, 2100);
  } finally {
    duel.endDuel();
  }
  const multiTokenSpell = buildSpellScript(TEST_SPELL_2, "Spawn 2 Sheep Tokens", (s) =>
    writeTokenSummon(
      s,
      { move: "SPECIAL_SUMMON", cards: { token: SHEEP_TOKEN }, count: { min: 2, max: 2 }, position: ["FACEUP_DEFENSE"] },
      lookup,
    ),
  );
  const multiDuel = runDuel(
    { [TEST_SPELL_2]: multiTokenSpell },
    [makeCard(TEST_SPELL_2, HAND, 0, 0)],
    [],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TEST_SPELL_2)!) : undefined,
  );
  try {
    assert.deepEqual(multiDuel.errors, []);
    const tokens = fieldCards(multiDuel.duel, MZONE, 0).filter((c) => c.code === SHEEP_TOKEN);
    assert.equal(tokens.length, 2, "Must Special Summon 2 Sheep Tokens in face-up Defense");
    assert.ok(tokens.every((t) => t.position === 0x4));
  } finally {
    multiDuel.duel.endDuel();
  }
});

test("duel 6: writeTrapMonsterSummon activates Set Mimesis Elephant into MZONE with printed stats", () => {
  const trapCard: CardSchema = {
    code: MIMESIS_ELEPHANT,
    name: "Mimesis Elephant",
    printed: { kind: "TRAP", subType: "CONTINUOUS" },
    rules: { mustBeProperlySummoned: false, cannotNormalSummon: false },
    effects: [
      {
        kind: "QUICK",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        targets: true,
        from: ["MZONE"],
        offered: { own: [], opponent: [] },
      },
    ],
    source: { readerVersion: "test", scriptHash: "" },
  };
  const trapLua = buildSpellScript(MIMESIS_ELEPHANT, "Mimesis Elephant", (s) =>
    writeTrapMonsterSummon(
      s,
      trapCard,
      { move: "SPECIAL_SUMMON", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" },
      lookup,
    ),
  );

  let activatedTrap = false;
  const chainTrap: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const elephant = at(m.chains, MIMESIS_ELEPHANT);
      if (elephant && !activatedTrap) {
        activatedTrap = true;
        return m.prepareResponse(elephant);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };

  const { duel, errors } = runDuel(
    { [MIMESIS_ELEPHANT]: trapLua },
    [makeCard(MIMESIS_ELEPHANT, SZONE, 0, 0, POS_FACEDOWN_DEFENSE)],
    [chainTrap],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.TO_EP);
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(activatedTrap, true, "Set Mimesis Elephant activated on opponent's turn");
    const elephant = fieldCards(duel, MZONE, 0).find((c) => c.code === MIMESIS_ELEPHANT);
    assert.ok(elephant, "Mimesis Elephant Special Summoned onto MZONE");
    assert.equal(elephant.attack, 0);
    assert.equal(elephant.defense, 2000);
  } finally {
    duel.endDuel();
  }
});
