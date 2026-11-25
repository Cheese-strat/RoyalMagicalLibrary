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
import { Script } from "../src/builders/scriptWriters/library/emit.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import { checkScript } from "../src/check.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants };
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(code: number): string {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.deepEqual(res.unwritten, [], `${card.name} (${code}): ${res.unwritten.join("; ")}`);
  assert.ok(res.script, `${card.name} (${code}) expected non-null script`);
  for (const name of res.script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: constant.lua missing ${name}`);
  }
  return res.script;
}

// Card codes
const KAISER_SEA_HORSE = 17444133;
const TENSU = 10719350;
const DARK_RESONATOR = 97021916;
const RHAPSODIA = 24092792;
const KEWL_TUNE_TRACK_MAKER = 42781164;
const ROTA = 32807846;
const DARK_HOLE = 53129443;
const MST = 5318639;
const ASH_BLOSSOM = 14558127;
const EFFECT_VEILER = 97268402;
const GHOST_OGRE = 59438930;
const MONSTER_REBORN = 83764718;
const SOLAR_RECHARGE = 691925;
const BEETROOPER_FLY_STING = 1712616;
const BRINEGIR = 2102065;
const SINFUL_SPOILS_AWAKENING = 2006591;
const NECROVALLEY = 47355498;
const SHADDOLL_HEDGEHOG = 4939890;
const WHITE_NINJA = 1571945;
const THUNDER_END_DRAGON = 698785;
const GLIFE_PHANTOM_BIRD = 899287;
const DARK_ENERGY = 4614116;

// Fodder
const KOJIKOCY = 1184620; // Level 4 EARTH Warrior 1500/1200
const BLUE_EYES = 89631139; // Level 8 LIGHT Dragon 3000/2500
const BATTLE_OX = 5053103; // Level 4 EARTH Beast-Warrior 1700/1000
const NIN_KEN_DOG = 11987744; // Level 4 WIND Beast-Warrior 1800/1000
const SHADDOLL_BEAST = 3717252;

// ---- Registration parity & script compilation tests ----

test("Phase 2 remainders (DOUBLE_TRIBUTE, EXTRA_SUMMON_COUNT, INDESTRUCTABLE_COUNT, Rhapsodia COUNTED1) compile cleanly", () => {
  const kaiser = mustWrite(KAISER_SEA_HORSE);
  assert.match(kaiser, /SetCode\(EFFECT_DOUBLE_TRIBUTE\)/);
  assert.doesNotMatch(kaiser, /EFFECT_FLAG_SINGLE_RANGE/);

  const tensu = mustWrite(TENSU);
  assert.match(tensu, /SetCode\(EFFECT_EXTRA_SUMMON_COUNT\)/);
  assert.match(tensu, /SetTargetRange\(LOCATION_HAND\+LOCATION_MZONE,0\)/);

  const resonator = mustWrite(DARK_RESONATOR);
  assert.match(resonator, /SetCode\(EFFECT_INDESTRUCTABLE_COUNT\)/);
  assert.match(resonator, /SetCountLimit\(1\)/);

  const equipDark = mustWrite(DARK_ENERGY);
  assert.match(equipDark, /Duel\.SetOperationInfo\(0,CATEGORY_EQUIP,e:GetHandler\(\),1,0,0\)/);

  const rhapsodiaCard = read(RHAPSODIA);
  // Check only the continuous effects & activation compile via writeYgopro if full card is read, or verify Rhapsodia's passive
  const rRes = writeYgopro(rhapsodiaCard, context);
  assert.ok(!rRes.unwritten.some((u) => u.includes("COUNTED") || u.includes("CANNOT_SELECT_BATTLE_TARGET")), rRes.unwritten.join("; "));
});

test("Phase 3 activated effects (ACTIVATE, IGNITION, QUICK, TRIGGER, FLIP) compile and checkScript validates registrations", () => {
  const codes = [
    KAISER_SEA_HORSE,
    TENSU,
    DARK_RESONATOR,
    DARK_ENERGY,
    ROTA,
    DARK_HOLE,
    MST,
    ASH_BLOSSOM,
    EFFECT_VEILER,
    GHOST_OGRE,
    MONSTER_REBORN,
    SOLAR_RECHARGE,
    BEETROOPER_FLY_STING,
    BRINEGIR,
    SINFUL_SPOILS_AWAKENING,
    WHITE_NINJA,
    THUNDER_END_DRAGON,
    GLIFE_PHANTOM_BIRD,
  ];
  for (const code of codes) {
    const script = mustWrite(code);
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code} checkScript engine error: ${chk.differences.join("; ")}`);
  }

  const rota = mustWrite(ROTA);
  assert.match(rota, /Duel\.SetOperationInfo\(0,CATEGORY_TOHAND,nil,1,tp,LOCATION_DECK\)/);
  assert.match(rota, /Duel\.ConfirmCards\(1-tp,/);

  const reborn = mustWrite(MONSTER_REBORN);
  assert.match(reborn, /NecroValleyFilter/);

  const track = writeYgopro(read(KEWL_TUNE_TRACK_MAKER), context);
  assert.ok(!track.unwritten.some((u) => u.includes("HAND_SYNCHRO")), track.unwritten.join("; "));
});

// ---- Live koishipro-core.js duel harness ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, SSET: 4, ACTIVATE: 5, FLIP: 2, TO_EP: 7 };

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
  (d.queryFieldCard({ player, location, queryFlag: 0xffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
  extraDeck?: { p0?: number[]; p1?: number[] },
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) {
        const c0 = extraDeck?.p0?.[i] ?? KOJIKOCY;
        const c1 = extraDeck?.p1?.[i] ?? KOJIKOCY;
        d.newCard({ ...makeCard(c0, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(c1, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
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
        if ("cards" in msg && Array.isArray((msg as { cards?: unknown[] }).cards) && (msg as { cards: Record<string, unknown>[] }).cards.some((c) => "releaseParam" in c)) {
          const m = msg as unknown as {
            min: number;
            cards: Array<{ code: number }>;
            prepareResponse(opts: Array<{ code: number }>): Uint8Array;
          };
          return m.prepareResponse(m.cards.slice(0, Math.max(1, m.min)));
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if ("chains" in msg) {
          return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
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

// ---- Live Duels ----

test("duel 1: RML-compiled ROTA emits SetOperationInfo and RML-compiled Ash Blossom chains and negates it", () => {
  const rotaScript = mustWrite(ROTA);
  const ashScript = mustWrite(ASH_BLOSSOM);

  let ashChained = false;
  const chainAdv: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const ash = at(m.chains, ASH_BLOSSOM);
      if (ash) {
        ashChained = true;
        return m.prepareResponse(ash);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };

  const { duel, errors } = runDuel(
    { [ROTA]: rotaScript, [ASH_BLOSSOM]: ashScript },
    [makeCard(ROTA, HAND, 0, 0), makeCard(ASH_BLOSSOM, HAND, 0, 1)],
    [chainAdv, SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(ashChained, true, "Ash Blossom must see ROTA's Deck SetOperationInfo and chain");
    assert.equal(fieldCards(duel, HAND, 0).length, 0, "ROTA search was negated, so hand stays empty");
    assert.equal(fieldCards(duel, GRAVE, 1).some((c) => c.code === ASH_BLOSSOM), true, "Ash Blossom discarded as cost");
  } finally {
    duel.endDuel();
  }
});

test("duel 2: IGNITION, QUICK, TRIGGER, and FLIP effects compiled by writeYgopro execute cleanly", () => {
  const mstScript = mustWrite(MST);
  const thunderScript = mustWrite(THUNDER_END_DRAGON);
  const glifeScript = mustWrite(GLIFE_PHANTOM_BIRD);
  const whiteNinjaScript = mustWrite(WHITE_NINJA);

  // Quick-Play MST destroys opponent's SZone card; Thunder End Dragon IGNITION detaches to wipe MZone;
  // Glife TRIGGER on Normal Summon destroys opp SZone; White Ninja FLIP destroys opp Defense monster.
  const ignQuickRes = runDuel(
    { [MST]: mstScript, [THUNDER_END_DRAGON]: thunderScript },
    [
      makeCard(MST, HAND, 0, 0),
      makeCard(TENSU, SZONE, 0, 1, POS_FACEUP_ATTACK),
      makeCard(KOJIKOCY, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [SelectCardAdvancor({ code: TENSU })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, MST)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(ignQuickRes.errors, []);
    assert.equal(fieldCards(ignQuickRes.duel, SZONE, 1).length, 0, "QUICK MST destroyed Tensu");
  } finally {
    ignQuickRes.duel.endDuel();
  }

  // TRIGGER: Normal Summon Glife -> destroys opponent's face-down SZone card
  let triggerChainFired = false;
  const isEffectYn = (msg: unknown, targetCode: number): msg is { code: number; prepareResponse(yes: boolean): Uint8Array } =>
    typeof msg === "object" &&
    msg !== null &&
    "code" in msg &&
    "desc" in msg &&
    "position" in msg &&
    !("chains" in msg) &&
    (msg as { code: number }).code === targetCode;

  const trigChainAdv: Advancor = (msg) => {
    if (isEffectYn(msg, GLIFE_PHANTOM_BIRD)) {
      triggerChainFired = true;
      return msg.prepareResponse(true);
    }
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const g = at(m.chains, GLIFE_PHANTOM_BIRD);
      if (g) {
        triggerChainFired = true;
        return m.prepareResponse(g);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };
  const trigRes = runDuel(
    { [GLIFE_PHANTOM_BIRD]: glifeScript },
    [makeCard(GLIFE_PHANTOM_BIRD, HAND, 0, 0), makeCard(TENSU, SZONE, 0, 1, POS_FACEDOWN_DEFENSE)],
    [trigChainAdv, SelectCardAdvancor({ code: TENSU })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.SUMMON, at(idle.summonableCards, GLIFE_PHANTOM_BIRD)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(trigRes.errors, []);
    assert.equal(triggerChainFired, true, "Glife SELF TRIGGER fired on Normal Summon");
    assert.equal(fieldCards(trigRes.duel, SZONE, 1).length, 0, "Glife destroyed opponent's S/T");
  } finally {
    trigRes.duel.endDuel();
  }

  // FLIP: White Ninja (mandatory FLIP) flipped face-up -> automatically triggers and destroys opponent Defense monster
  const flipRes = runDuel(
    { [WHITE_NINJA]: whiteNinjaScript },
    [
      makeCard(WHITE_NINJA, MZONE, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(KOJIKOCY, MZONE, 0, 1, 0x4),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.FLIP, at((idle as unknown as { reposableCards: IdleCard[] }).reposableCards ?? [], WHITE_NINJA)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(flipRes.errors, []);
    assert.equal(fieldCards(flipRes.duel, MZONE, 0).some((c) => c.code === WHITE_NINJA), true);
    assert.equal(fieldCards(flipRes.duel, MZONE, 1).length, 0, "White Ninja mandatory FLIP destroyed opponent Defense monster");
  } finally {
    flipRes.duel.endDuel();
  }

  // Real IGNITION: Glife discards self from hand to add Golden Castle of Stromberg from Deck to hand
  const GOLDEN_CASTLE = 72283691;
  const glifeIgnRes = runDuel(
    { [GLIFE_PHANTOM_BIRD]: glifeScript },
    [makeCard(GLIFE_PHANTOM_BIRD, HAND, 0, 0)],
    [SelectCardAdvancor({ code: GOLDEN_CASTLE })],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, GLIFE_PHANTOM_BIRD)!) : undefined,
    { p0: [GOLDEN_CASTLE, KOJIKOCY, KOJIKOCY, KOJIKOCY, KOJIKOCY] },
  );
  try {
    assert.deepEqual(glifeIgnRes.errors, []);
    assert.equal(
      fieldCards(glifeIgnRes.duel, HAND, 0).some((c) => c.code === GOLDEN_CASTLE),
      true,
      "Glife IGNITION discarded self to search Golden Castle of Stromberg",
    );
  } finally {
    glifeIgnRes.duel.endDuel();
  }
});

test("duel 3: Necrovalley stops RML-compiled Monster Reborn from Special Summoning from GY", () => {
  const rebornScript = mustWrite(MONSTER_REBORN);
  const necroScript = library.script("c47355498.lua"); // Official Necrovalley applies EFFECT_NECRO_VALLEY

  // With Necrovalley -> Monster Reborn resolves negated and Blue-Eyes remains in GY
  const withNV = runDuel(
    { [MONSTER_REBORN]: rebornScript, [NECROVALLEY]: necroScript },
    [
      makeCard(MONSTER_REBORN, HAND, 0, 0),
      makeCard(BLUE_EYES, GRAVE, 0, 0),
      makeCard(NECROVALLEY, SZONE, 5, 1, POS_FACEUP_ATTACK),
    ],
    [SelectCardAdvancor({ code: BLUE_EYES })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, MONSTER_REBORN)!) : undefined),
  );
  try {
    assert.deepEqual(withNV.errors, []);
    assert.equal(fieldCards(withNV.duel, MZONE, 0).length, 0, "Necrovalley prevented GY Special Summon");
    assert.equal(fieldCards(withNV.duel, GRAVE, 0).some((c) => c.code === BLUE_EYES), true, "Blue-Eyes stayed in GY");
  } finally {
    withNV.duel.endDuel();
  }

  // Without Necrovalley -> Monster Reborn Special Summons Blue-Eyes from GY
  const noNV = runDuel(
    { [MONSTER_REBORN]: rebornScript },
    [makeCard(MONSTER_REBORN, HAND, 0, 0), makeCard(BLUE_EYES, GRAVE, 0, 0)],
    [SelectCardAdvancor({ code: BLUE_EYES })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, MONSTER_REBORN)!) : undefined),
  );
  try {
    assert.deepEqual(noNV.errors, []);
    assert.equal(fieldCards(noNV.duel, MZONE, 0).some((c) => c.code === BLUE_EYES), true, "Monster Reborn revived Blue-Eyes");
  } finally {
    noNV.duel.endDuel();
  }
});

test("duel 4: RML-compiled Kaiser Sea Horse acts as 2 Tributes for Tribute Summoning Blue-Eyes White Dragon", () => {
  const kaiserScript = mustWrite(KAISER_SEA_HORSE);
  const { duel, errors } = runDuel(
    { [KAISER_SEA_HORSE]: kaiserScript },
    [makeCard(KAISER_SEA_HORSE, MZONE, 0, 0, POS_FACEUP_ATTACK), makeCard(BLUE_EYES, HAND, 0, 0)],
    [SelectCardAdvancor({ code: KAISER_SEA_HORSE })],
    (idle, step) => {
      if (step === 0) {
        const bewd = at(idle.summonableCards, BLUE_EYES);
        assert.ok(bewd, "Blue-Eyes must be Tribute Summonable with 1 Kaiser Sea Horse");
        return idle.prepareResponse(IDLE.SUMMON, bewd);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(fieldCards(duel, MZONE, 0).some((c) => c.code === BLUE_EYES), true);
  } finally {
    duel.endDuel();
  }
});

test("duel 5: RML-compiled Fire Formation - Tensu grants +100 ATK and a second Beast-Warrior Normal Summon", () => {
  const tensuScript = mustWrite(TENSU);
  let extraSummoned = false;
  const { duel, errors } = runDuel(
    { [TENSU]: tensuScript },
    [makeCard(TENSU, HAND, 0, 0), makeCard(BATTLE_OX, HAND, 1, 0), makeCard(NIN_KEN_DOG, HAND, 2, 0)],
    [],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, TENSU)!);
      if (step === 1) return idle.prepareResponse(IDLE.SUMMON, at(idle.summonableCards, BATTLE_OX)!);
      if (step === 2) {
        const extra = at(idle.summonableCards, NIN_KEN_DOG);
        assert.ok(extra, "Tensu must allow a second Beast-Warrior Normal Summon");
        extraSummoned = true;
        return idle.prepareResponse(IDLE.SUMMON, extra);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(extraSummoned, true);
    const mzone = fieldCards(duel, MZONE, 0);
    assert.equal(mzone.find((c) => c.code === BATTLE_OX)?.attack, 1800, "Battle Ox gained +100 ATK from Tensu");
    assert.equal(mzone.find((c) => c.code === NIN_KEN_DOG)?.attack, 1900, "Nin-Ken Dog gained +100 ATK from Tensu");
  } finally {
    duel.endDuel();
  }
});

test("duel 6 (empirical check): ocgcore skips face-down monsters on field UPDATE_ATTACK even without Card.IsFaceup in SetTarget", () => {
  const JURASSIC_WORLD = 10080320;
  const s = new Script(JURASSIC_WORLD, "EmpiricalFaceupTest", YGOPRO_DIALECT);
  s.effect(["SetType(EFFECT_TYPE_ACTIVATE)", "SetCode(EVENT_FREE_CHAIN)"]);
  s.effect([
    "SetType(EFFECT_TYPE_FIELD)",
    "SetCode(EFFECT_UPDATE_ATTACK)",
    "SetRange(LOCATION_FZONE)",
    "SetTargetRange(LOCATION_MZONE,0)",
    // Explicitly omit SetTarget(Card.IsFaceup) to test ocgcore's built-in face-down skip
    "SetValue(500)",
  ]);

  const { duel, errors } = runDuel(
    { [JURASSIC_WORLD]: s.render() },
    [
      makeCard(JURASSIC_WORLD, HAND, 0, 0),
      makeCard(BATTLE_OX, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(NIN_KEN_DOG, MZONE, 1, 0, POS_FACEDOWN_DEFENSE),
    ],
    [],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, JURASSIC_WORLD)!) : undefined,
  );
  try {
    assert.deepEqual(errors, []);
    const mzone = duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0xffff }).cards ?? [];
    assert.equal(mzone[0]?.attack, 2200, "face-up Battle Ox (1700) receives +500 ATK");
    assert.equal(mzone[1]?.attack, 1800, "face-down Nin-Ken Dog (1800) stays unboosted without Card.IsFaceup");
  } finally {
    duel.endDuel();
  }
});
