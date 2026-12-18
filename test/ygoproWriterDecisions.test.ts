/**
 * Task 046: the writer decisions task 028 left open, each run in a live koishipro-core.js duel with the script the
 * writer writes from the reader's RML.
 * - A face-down "2 Tributes" monster counts as 2 for its controller only (ruling
 *   a-double-tribute-applies-face-down-for-its-controller).
 * - A mandatory effect that targets is activated with nothing to target (Konami's FAQ: Traptrix Myrmeleo, Old
 *   Vindictive Magician).
 * - The activation of a Spell that isn't Continuous can't target itself on the field (Konami's FAQ: Mystical Space
 *   Typhoon).
 */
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
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants };
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);
const mustWrite = (code: number): string => {
  const result = writeYgopro(read(code), context);
  assert.deepEqual(result.unwritten, [], `${code} must write: ${result.unwritten.join("; ")}`);
  assert.ok(result.script, `${code} must have a script`);
  return result.script!;
};

const KAISER_SEA_HORSE = 17444133; // Level 4 LIGHT: 2 Tributes for the Tribute Summon of a LIGHT monster
const BLUE_EYES = 89631139; // Level 8 LIGHT: 2 Tributes
const SOUL_EXCHANGE = 68005187; // you can Tribute a monster your opponent controls (MyCard's script)
const OLD_VINDICTIVE_MAGICIAN = 45141844; // FLIP: Target 1 monster your opponent controls; destroy that target.
const TRAPTRIX_MYRMELEO = 91812341; // If this card is Special Summoned: Target 1 Spell/Trap your opponent controls; destroy it.
const MONSTER_REBORN = 83764718; // MyCard's script
const MST = 5318639; // Target 1 Spell/Trap on the field; destroy that target.
const UNENDING_NIGHTMARE = 69452756; // Continuous Trap: pay 1000 LP, target 1 face-up Spell/Trap on the field; destroy it.
const KOJIKOCY = 1184620; // Level 4 EARTH Warrior: Deck filler
const SWORDS = 72302403; // Swords of Revealing Light: a Spell/Trap for MST to target

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, FLIP: 2, ACTIVATE: 5 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface IdleMsg {
  summonableCards: IdleCard[];
  activatableCards: IdleCard[];
  reposableCards?: IdleCard[];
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

const at = (cards: IdleCard[] | undefined, code: number) => (cards ?? []).find((c) => c.code === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** A chain link being activated (MSG_CHAINING): the code of its card. */
const chainingCode = (msg: unknown): number | undefined =>
  msg && typeof msg === "object" && "chainCount" in msg && "chainCardLocation" in msg ? (msg as unknown as { code: number }).code : undefined;

/**
 * Runs a duel to its end of input: onIdle answers each idle command (undefined passes to the fallbacks), and every
 * card whose effect is activated is recorded in chained.
 */
function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
) {
  const chained: number[] = [];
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
      const idleAdv: Advancor = (msg) => ("spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++) : undefined);
      const fallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, fallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const result of d.advance(advancor)) {
        // messages holds every message of the step, message the last of them
        for (const msg of result.messages ?? (result.message ? [result.message] : [])) {
          const code = chainingCode(msg);
          if (code !== undefined) chained.push(code);
        }
      }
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
  const duel = fn();
  return { duel, chained, errors: scriptErrors };
}

const fieldCards = (d: ReturnType<typeof runDuel>["duel"], location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffff }).cards ?? []).filter((c) => c?.code);

/** Tributes Kaiser Sea Horse (and nothing else) when a Tribute is asked for. */
const tributeKaiser: Advancor = (msg) => {
  const m = msg as unknown as { cards?: Array<{ code: number; releaseParam?: number }>; prepareResponse(cards: unknown[]): Uint8Array };
  if (!Array.isArray(m.cards) || !m.cards.some((c) => "releaseParam" in c)) return undefined;
  return m.prepareResponse(m.cards.filter((c) => c.code === KAISER_SEA_HORSE));
};

// ---- a face-down "2 Tributes" monster ----

test("the ruling gives Kaiser Sea Horse's 2 Tributes the face-down condition, and the writer writes it from RML", () => {
  const card = read(KAISER_SEA_HORSE);
  const applied = card.effects![0].applies![0];
  assert.deepEqual(applied.requires?.[1], {
    any: [
      { is: { cards: { who: "THIS_CARD" }, filter: { states: ["FACEUP"] } } },
      { is: { cards: { who: "CHECKED_CARD" }, filter: { controller: "OWN" } } },
    ],
  });
  assert.ok(card.ruled?.some((r) => r.rulings.includes("a-double-tribute-applies-face-down-for-its-controller")));
  assert.match(mustWrite(KAISER_SEA_HORSE), /c:IsAttribute\(ATTRIBUTE_LIGHT\) and \(\(e:GetHandler\(\):IsFaceup\(\)\) or c:IsControler\(e:GetHandlerPlayer\(\)\)\)/);
});

test("duel: a face-down Kaiser Sea Horse is 2 Tributes for its controller's Tribute Summon of a LIGHT monster", () => {
  let summonable = false;
  const { duel, errors } = runDuel(
    { [KAISER_SEA_HORSE]: mustWrite(KAISER_SEA_HORSE) },
    [makeCard(KAISER_SEA_HORSE, MZONE, 0, 0, POS_FACEDOWN_DEFENSE), makeCard(BLUE_EYES, HAND, 0, 0)],
    [tributeKaiser],
    (idle, step) => {
      if (step !== 0) return undefined;
      const blueEyes = at(idle.summonableCards, BLUE_EYES);
      summonable = Boolean(blueEyes);
      return blueEyes ? idle.prepareResponse(IDLE.SUMMON, blueEyes) : undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(summonable, true, "Blue-Eyes can be Tribute Summoned with the face-down Kaiser alone");
    assert.deepEqual(fieldCards(duel, MZONE, 0).map((c) => c.code), [BLUE_EYES]);
    assert.ok(fieldCards(duel, GRAVE, 0).some((c) => c.code === KAISER_SEA_HORSE));
  } finally {
    duel.endDuel();
  }
});

for (const [position, twoTributes] of [
  [POS_FACEUP_ATTACK, true],
  [POS_FACEDOWN_DEFENSE, false],
] as const) {
  test(`duel: the opponent's ${position === POS_FACEUP_ATTACK ? "face-up" : "face-down"} Kaiser Sea Horse, Tributed by Soul Exchange, is ${twoTributes ? "2 Tributes" : "1 Tribute"}`, () => {
    let summonable: boolean | undefined;
    const { duel, errors } = runDuel(
      { [KAISER_SEA_HORSE]: mustWrite(KAISER_SEA_HORSE) },
      [makeCard(SOUL_EXCHANGE, HAND, 0, 0), makeCard(BLUE_EYES, HAND, 1, 0), makeCard(KAISER_SEA_HORSE, MZONE, 0, 1, position)],
      [SelectCardAdvancor({ code: KAISER_SEA_HORSE })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, SOUL_EXCHANGE)!);
        if (step === 1) summonable = Boolean(at(idle.summonableCards, BLUE_EYES));
        return undefined;
      },
    );
    try {
      assert.deepEqual(errors, []);
      assert.ok(fieldCards(duel, GRAVE, 0).some((c) => c.code === SOUL_EXCHANGE), "Soul Exchange resolved");
      assert.equal(summonable, twoTributes);
    } finally {
      duel.endDuel();
    }
  });
}

// ---- a mandatory effect that targets, with nothing to target ----

test("duel: Old Vindictive Magician's mandatory Flip Effect is activated with no monster to target (FAQ cid 5651)", () => {
  const { duel, chained, errors } = runDuel(
    { [OLD_VINDICTIVE_MAGICIAN]: mustWrite(OLD_VINDICTIVE_MAGICIAN) },
    [makeCard(OLD_VINDICTIVE_MAGICIAN, MZONE, 0, 0, POS_FACEDOWN_DEFENSE)],
    [],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.FLIP, at(idle.reposableCards, OLD_VINDICTIVE_MAGICIAN)!) : undefined),
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(chained, [OLD_VINDICTIVE_MAGICIAN]);
    assert.ok(fieldCards(duel, MZONE, 0).some((c) => c.code === OLD_VINDICTIVE_MAGICIAN));
  } finally {
    duel.endDuel();
  }
});

test("duel: Traptrix Myrmeleo's mandatory Trigger Effect is activated with no Spell/Trap to target (FAQ cid 10636)", () => {
  const { duel, chained, errors } = runDuel(
    { [TRAPTRIX_MYRMELEO]: mustWrite(TRAPTRIX_MYRMELEO) },
    [makeCard(MONSTER_REBORN, HAND, 0, 0), makeCard(TRAPTRIX_MYRMELEO, GRAVE, 0, 0, POS_FACEUP_ATTACK)],
    [SelectCardAdvancor({ code: TRAPTRIX_MYRMELEO })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, MONSTER_REBORN)!) : undefined),
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(chained, [MONSTER_REBORN, TRAPTRIX_MYRMELEO]);
    assert.ok(fieldCards(duel, MZONE, 0).some((c) => c.code === TRAPTRIX_MYRMELEO));
  } finally {
    duel.endDuel();
  }
});

// ---- a Spell's activation doesn't target itself (ruling a-non-continuous-spell-or-trap-activation-excludes-itself) ----

test("the ruling gives Mystical Space Typhoon's activation NOT_SELF, and the writer writes e:GetHandler() from RML", () => {
  const card = read(MST);
  assert.ok(card.effects![0].does![0].moves![0].card?.states?.includes("NOT_SELF"));
  assert.ok(card.ruled?.some((r) => r.rulings.includes("a-non-continuous-spell-or-trap-activation-excludes-itself")));
  assert.match(mustWrite(MST), /chkc~=e:GetHandler\(\)/);
  assert.match(mustWrite(MST), /Duel\.IsExistingTarget\(s\.tgfilter,tp,LOCATION_ONFIELD,LOCATION_ONFIELD,1,e:GetHandler\(\)/);
});

for (const other of [false, true]) {
  test(`duel: a Set Mystical Space Typhoon ${other ? "can be activated with another Spell/Trap on the field" : "can't be activated with no other Spell/Trap to target (FAQ cid 4909)"}`, () => {
    let activatable: boolean | undefined;
    const { duel, errors } = runDuel(
      { [MST]: mustWrite(MST) },
      [makeCard(MST, SZONE, 0, 0, POS_FACEDOWN_DEFENSE), ...(other ? [makeCard(SWORDS, SZONE, 0, 1, POS_FACEUP_ATTACK)] : [])],
      [],
      (idle, step) => {
        if (step === 0) activatable = Boolean(at(idle.activatableCards, MST));
        return undefined;
      },
    );
    try {
      assert.deepEqual(errors, []);
      assert.equal(activatable, other);
    } finally {
      duel.endDuel();
    }
  });
}

test("duel: a face-up Continuous Trap (Unending Nightmare) can target and destroy itself with no other Spell/Trap on the field (FAQ cid 12993)", () => {
  const { duel, chained, errors } = runDuel(
    { [UNENDING_NIGHTMARE]: mustWrite(UNENDING_NIGHTMARE) },
    [makeCard(UNENDING_NIGHTMARE, SZONE, 0, 0, POS_FACEUP_ATTACK)],
    [SelectCardAdvancor({ code: UNENDING_NIGHTMARE })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, UNENDING_NIGHTMARE)!) : undefined),
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(chained, [UNENDING_NIGHTMARE]);
    assert.ok(fieldCards(duel, GRAVE, 0).some((c) => c.code === UNENDING_NIGHTMARE));
  } finally {
    duel.endDuel();
  }
});
