// Task 083: Remaining move and flow-control idioms in moves.ts & effects.ts:
// DECLARE (any card name, LEVEL, USED_OPPONENT_MZONE), TAKE_CONTROL (ADJACENT_COLUMNS, LINKED_BY_THIS, ofOwner),
// AND_IF_YOU_DO / THEN after SET_LP, ADD_COUNTER, RANDOM DISCARD, OTHERWISE after optional part,
// CHANGE_EFFECT with parts, REPEAT with parts, DETACH (field-wide & filtered), ATTACK_AGAIN,
// temporary BANISH until OPPONENT_NEXT_END_PHASE, DAMAGE with ofController, temporary AUTO (moved group & DAMAGE_REPLACE).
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
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript } from "../src/check.js";
import type { CardSchema, Part } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const writerContext = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const readCard = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(card: CardSchema): string {
  const res = writeYgopro(card, writerContext);
  assert.deepEqual(res.unwritten, [], `${card.code} (${card.name}) should write cleanly`);
  assert.equal(typeof res.script, "string", `${card.code} (${card.name}) should emit a script`);
  for (const name of constantsIn(res.script!)) assert.ok(library.constants.has(name), `${card.code}: constant.lua missing ${name}`);
  return res.script!;
}

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const GRAVE = 0x10;
const REMOVED = 0x20;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { ACTIVATE: 5, TO_EP: 7 };

const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal
const ROGUE_DOLL = 91939608; // Lv 4 LIGHT Spellcaster Normal
const RAIGEKI = 12580477;

const AKASHIC_MAGICIAN = 28776350;
const ANGELECHY_ENLISTED = 81797573;
const BORRELOAD_DRAGON = 31833038;
const DECEPTION_SINFUL_SPOILS = 66328392;
const FOSSIL_SKULL_KNIGHT = 59531356;
const GOBLINS_CRAZY_BEAST = 71100270;
const MERCURIUM = 22984000;
const NERVA = 53589300;
const DRAGOSTAPELIA = 69946549;
const AMATSU = 25072579;
const REGULUS_ENDYMION = 96228804;
const HYPERYTON = 9349094;
const CAMELLIA = 63013339;
const ZEKE = 75147529;
const SUN_GOD_DARKNESS = 85804398;
const THEOREALIZE_OVERDRIVE = 94326720;
const RUNICK_DISPELLING = 66712905;
const GRIFFOH = 97462632;

const WRITTEN_TARGET_CODES = [
  AKASHIC_MAGICIAN,
  ANGELECHY_ENLISTED,
  BORRELOAD_DRAGON,
  DECEPTION_SINFUL_SPOILS,
  FOSSIL_SKULL_KNIGHT,
  GOBLINS_CRAZY_BEAST,
  MERCURIUM,
  NERVA,
  DRAGOSTAPELIA,
  AMATSU,
  REGULUS_ENDYMION,
  HYPERYTON,
  CAMELLIA,
  ZEKE,
  SUN_GOD_DARKNESS,
  THEOREALIZE_OVERDRIVE,
  RUNICK_DISPELLING,
  GRIFFOH,
];

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
interface IdleMsg {
  player: number;
  spSummonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}
type Duel = ReturnType<typeof library.wrapper.createDuel>;

const makeCard = (code: number, location: number, sequence = 0, player = 0, owner = player, position?: number): OcgcoreNewCardParams => ({
  code,
  owner,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);
const lp = (d: Duel, player: number) => d.queryFieldInfo().field.players[player].lp;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const announceNumber = (n: number): Advancor => (msg) => {
  if (!("numbers" in msg)) return undefined;
  const m = msg as unknown as { numbers: number[]; prepareResponse(x: number): Uint8Array };
  return m.prepareResponse(n);
};

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: Duel) => Uint8Array | undefined,
  deck = 6,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < deck; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idle: Advancor = (msg) => ("spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++, d) : undefined);
      const fallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      for (const _ of d.advance(CombinedAdvancor(idle, ...advancors, SelectCardAdvancor({}), fallback, SummonPlaceAdvancor(), NoEffectAdvancor())));
      return d;
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  scriptErrors = [];
  const duel = Object.entries(scripts).reduce<() => Duel>(
    (next, [code, script]) => () => library.withScript(Number(code), script, next),
    exec,
  )();
  return { duel, errors: [...scriptErrors] };
}

const activateOnce = (code: number) => (idle: IdleMsg, step: number) => {
  if (step > 0) return undefined;
  const card = idle.activatableCards.find((c) => c.code === code);
  return card ? idle.prepareResponse(IDLE.ACTIVATE, card) : undefined;
};

function spellDoing(does: Part[]): CardSchema {
  const card = readCard(RAIGEKI);
  return { ...card, effects: [{ ...card.effects![0], does }] };
}

test("all 16 written target cards + 2 bonus cards register with 0 engine errors", async () => {
  for (const code of WRITTEN_TARGET_CODES) {
    const rml = readCard(code);
    const script = mustWrite(rml);
    const check = await checkScript(library, code, script);
    assert.notEqual(check.status, "ENGINE_ERROR", `${code} (${rml.name}) gave ENGINE_ERROR`);
  }
});

test("emits expected YGOPro idioms for DECLARE, TAKE_CONTROL, DETACH, CHANGE_EFFECT, REPEAT, ATTACK_AGAIN, BANISH, DAMAGE, OTHERWISE", () => {
  const akashic = mustWrite(readCard(AKASHIC_MAGICIAN));
  assert.match(akashic, /Duel\.AnnounceCard\(tp\)/);
  assert.match(akashic, /Duel\.SetTargetParam\(code\)/);

  const overdrive = mustWrite(readCard(THEOREALIZE_OVERDRIVE));
  assert.match(overdrive, /Duel\.AnnounceLevel\(tp,1,10\)/);
  assert.match(overdrive, /e:SetLabel\(lv\)/);

  const enlisted = mustWrite(readCard(ANGELECHY_ENLISTED));
  assert.match(enlisted, /aux\.MZoneSequence\(e:GetHandler\(\):GetSequence\(\)\)/);
  assert.match(enlisted, /Duel\.GetControl\(e:GetHandler\(\),1-tp,0,0,zone\)/);

  const borreload = mustWrite(readCard(BORRELOAD_DRAGON));
  assert.match(borreload, /GetLinkedZone\(tp\)/);
  assert.match(borreload, /Duel\.GetControl\(.+,tp,0,0,bit\.band\(e:GetHandler\(\):GetLinkedZone\(tp\),0x1f\)\)/);
  assert.match(borreload, /Duel\.GetOperatedGroup\(\)/);

  const camellia = mustWrite(readCard(CAMELLIA));
  assert.match(camellia, /local p=e:GetHandler\(\):GetOwner\(\)/);
  assert.match(camellia, /Duel\.GetControl\(e:GetHandler\(\),p\)/);

  const deception = mustWrite(readCard(DECEPTION_SINFUL_SPOILS));
  assert.match(deception, /Duel\.SetLP\(1-tp,/);
  assert.match(deception, /~=lp/);

  const skullKnight = mustWrite(readCard(FOSSIL_SKULL_KNIGHT));
  assert.match(skullKnight, /IsChainAttackable\(\)/);
  assert.match(skullKnight, /Duel\.ChainAttack\(\)/);

  const crazyBeast = mustWrite(readCard(GOBLINS_CRAZY_BEAST));
  assert.match(crazyBeast, /Duel\.CheckRemoveOverlayCard\(tp,1,1,2,REASON_EFFECT\)/);
  assert.match(crazyBeast, /Duel\.RemoveOverlayCard\(tp,1,1,2,2,REASON_EFFECT\)/);

  const hyperyton = mustWrite(readCard(HYPERYTON));
  assert.match(hyperyton, /GetOverlayGroup\(\):Filter\(/);
  assert.match(hyperyton, /EVENT_DETACH_MATERIAL/);

  const mercurium = mustWrite(readCard(MERCURIUM));
  assert.match(mercurium, /Duel\.SelectYesNo\(tp,/);
  assert.match(mercurium, /\belse\b/);
  assert.match(mercurium, /Duel\.Damage\(/);

  const nerva = mustWrite(readCard(NERVA));
  assert.match(nerva, /Duel\.ChangeTargetCard\(ev,g\)/);
  assert.match(nerva, /Duel\.ChangeChainOperation\(ev,/);

  const amatsu = mustWrite(readCard(AMATSU));
  assert.match(amatsu, /Duel\.ChangeTargetCard\(ev,g\)/);
  assert.match(amatsu, /Duel\.ChangeChainOperation\(ev,/);
  assert.match(amatsu, /Duel\.IsExistingMatchingCard\([^,]+,rp,0,LOCATION_MZONE/);

  const zeke = mustWrite(readCard(ZEKE));
  assert.match(zeke, /RESET_PHASE\+PHASE_END\+RESET_OPPO_TURN/);
  assert.match(zeke, /Duel\.ReturnToField\(tc\)/);

  const sunGod = mustWrite(readCard(SUN_GOD_DARKNESS));
  assert.match(sunGod, /GetPreviousControler\(\)/);
  assert.match(sunGod, /Duel\.RDComplete\(\)/);

  const griffoh = mustWrite(readCard(GRIFFOH));
  assert.match(griffoh, /EFFECT_CHANGE_DAMAGE/);
  assert.match(griffoh, /EFFECT_NO_EFFECT_DAMAGE/);

  const repeatSpell = mustWrite(
    spellDoing([
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [
          {
            move: "REPEAT",
            amount: 2,
            parts: [
              {
                part: 1,
                level: "EFFECT",
                optional: false,
                moves: [{ move: "DRAW", amount: 1, player: "OWN", reasons: ["EFFECT"] }],
              },
            ],
            reasons: ["EFFECT"],
          },
        ],
      },
    ]),
  );
  assert.match(repeatSpell, /local rct=2/);
  assert.match(repeatSpell, /for ri=1,rct do/);
  assert.match(repeatSpell, /Duel\.Draw\(tp,1,REASON_EFFECT\)/);

  const usedMzoneSpell = mustWrite({
    ...readCard(RAIGEKI),
    effects: [
      {
        ...readCard(RAIGEKI).effects![0],
        onActivation: [{ move: "DECLARE", declare: ["USED_OPPONENT_MZONE"], amount: 1, reasons: ["EFFECT"] }],
        does: [{ part: 1, level: "EFFECT", optional: false, moves: [{ move: "DRAW", amount: 1, player: "OWN", reasons: ["EFFECT"] }] }],
      },
    ],
  });
  assert.match(usedMzoneSpell, /Duel\.SelectField\(tp,1,0,LOCATION_MZONE/);
});

test("duel: Predaplant Dragostapelia places a Predator Counter and reduces Level 8 Blue-Eyes to Level 1", () => {
  const script = mustWrite(readCard(DRAGOSTAPELIA));
  const { duel, errors } = runDuel(
    { [DRAGOSTAPELIA]: script },
    [makeCard(DRAGOSTAPELIA, MZONE, 0, 0), makeCard(BLUE_EYES, MZONE, 0, 1)],
    [],
    activateOnce(DRAGOSTAPELIA),
  );
  try {
    assert.deepEqual(errors, []);
    const opp = cardsIn(duel, MZONE, 1);
    assert.equal(opp.length, 1);
    assert.equal(opp[0].level, 1, "Blue-Eyes should become Level 1 while it has a Predator Counter");
  } finally {
    duel.endDuel();
  }
});

test("duel: Regulus, the Prince of Endymion reveals a Spellcaster, loses Level*300 LP (SET_LP + AND_IF_YOU_DO), and Special Summons itself", () => {
  const script = mustWrite(readCard(REGULUS_ENDYMION));
  const { duel, errors } = runDuel(
    { [REGULUS_ENDYMION]: script },
    [makeCard(REGULUS_ENDYMION, HAND, 0, 0), makeCard(ROGUE_DOLL, HAND, 1, 0)],
    [],
    activateOnce(REGULUS_ENDYMION),
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(lp(duel, 0), 8000 - 4 * 300, "Player 0 should lose 1200 LP");
    const field = cardsIn(duel, MZONE, 0);
    assert.equal(field.length, 1);
    assert.equal(field[0].code, REGULUS_ENDYMION);
  } finally {
    duel.endDuel();
  }
});

test("duel: Theorealize Overdrive declares Level 8 from GY and changes Kojikocy's Level to 8", () => {
  const script = mustWrite(readCard(THEOREALIZE_OVERDRIVE));
  const { duel, errors } = runDuel(
    { [THEOREALIZE_OVERDRIVE]: script },
    [makeCard(THEOREALIZE_OVERDRIVE, GRAVE, 0, 0), makeCard(KOJIKOCY, MZONE, 0, 0)],
    [announceNumber(8)],
    activateOnce(THEOREALIZE_OVERDRIVE),
  );
  try {
    assert.deepEqual(errors, []);
    const field = cardsIn(duel, MZONE, 0);
    assert.equal(field[0].level, 8, "Kojikocy should become Level 8");
    assert.equal(cardsIn(duel, REMOVED, 0).length, 1, "Theorealize Overdrive should be banished as cost");
  } finally {
    duel.endDuel();
  }
});

test("duel: REPEAT with parts executes its nested draw 2 times", () => {
  const script = mustWrite(
    spellDoing([
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [
          {
            move: "REPEAT",
            amount: 2,
            parts: [
              {
                part: 1,
                level: "EFFECT",
                optional: false,
                moves: [{ move: "DRAW", amount: 1, player: "OWN", reasons: ["EFFECT"] }],
              },
            ],
            reasons: ["EFFECT"],
          },
        ],
      },
    ]),
  );
  const { duel, errors } = runDuel(
    { [RAIGEKI]: script },
    [makeCard(RAIGEKI, HAND, 0, 0)],
    [],
    activateOnce(RAIGEKI),
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(cardsIn(duel, HAND, 0).length, 2, "REPEAT 2 should draw 2 cards");
  } finally {
    duel.endDuel();
  }
});

test("duel: temporary BANISH until OPPONENT_NEXT_END_PHASE returns the monster on the opponent's End Phase, not our own", () => {
  const script = mustWrite(
    spellDoing([
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [
          {
            move: "BANISH",
            cards: { ref: "TARGET" },
            pick: "TARGETED",
            count: { min: 1, max: 1 },
            card: { states: ["FACEUP"] },
            from: { opponent: ["MZONE"] },
            until: ["OPPONENT_NEXT_END_PHASE"],
            reasons: ["EFFECT", "TEMPORARY"],
          },
        ],
      },
    ]),
  );
  // Stop at the start of turn 2 (after our own End Phase): Blue-Eyes is still banished
  const run1 = runDuel(
    { [RAIGEKI]: script },
    [makeCard(RAIGEKI, HAND, 0, 0), makeCard(BLUE_EYES, MZONE, 0, 1)],
    [],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === RAIGEKI)!);
      if (step === 1) return idle.prepareResponse(IDLE.TO_EP);
      return undefined;
    },
  );
  try {
    assert.deepEqual(run1.errors, []);
    assert.equal(cardsIn(run1.duel, REMOVED, 1).length, 1, "Blue-Eyes stays banished after our own End Phase");
  } finally {
    run1.duel.endDuel();
  }

  // Advance through turn 2's End Phase (opponent's End Phase) to turn 3: Blue-Eyes returns to MZONE
  const run2 = runDuel(
    { [RAIGEKI]: script },
    [makeCard(RAIGEKI, HAND, 0, 0), makeCard(BLUE_EYES, MZONE, 0, 1)],
    [],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === RAIGEKI)!);
      if (step === 1 || step === 2) return idle.prepareResponse(IDLE.TO_EP);
      return undefined;
    },
  );
  try {
    assert.deepEqual(run2.errors, []);
    assert.equal(cardsIn(run2.duel, MZONE, 1).length, 1, "Blue-Eyes returns to MZONE on opponent's End Phase");
    assert.equal(cardsIn(run2.duel, REMOVED, 1).length, 0, "Blue-Eyes is no longer banished");
  } finally {
    run2.duel.endDuel();
  }
});
