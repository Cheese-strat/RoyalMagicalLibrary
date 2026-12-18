// Task 065: Grammar — White Forest, Azamina & Diabell (16 in-database Immortal Phoenix cards).
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const TARGET_CARDS: [number, string][] = [
  [17749468, "Azamina"],
  [39491690, "Azamina Aphes"],
  [46396218, "Azamina Ilia Silvia"],
  [46174776, "Azamina Moa Regina"],
  [64998567, "Curse of Diabell"],
  [66328392, "Deception of the Sinful Spoils"],
  [72270339, "Diabellstar the Black Witch"],
  [23151193, "Diabellstar Vengeance"],
  [65289956, "Like the Diabell"],
  [30138615, "Nightmare-Eyes Restrict"],
  [39881252, "Play the Diabell"],
  [77313225, "Rciela, Sinister Soul of the White Forest"],
  [85065943, "Saint Azamina"],
  [62173132, "Susurrus of the Sinful Spoils"],
  [49299410, "The Black Goat Laughs"],
  [94845588, "The Hallowed Azamina"],
];

test("all 16 White Forest / Azamina / Diabell target cards read completely", () => {
  for (const [code, name] of TARGET_CARDS) {
    assert.equal(card(code).name, name, `code ${code}`);
  }
});

test("Azamina (17749468): alternate Tribute procedure, CHAIN_SOLVED -500 ATK AUTO, and 0 ATK activation lock", () => {
  const c = card(17749468);
  const proc = c.summons!.find((s) => s.method === "PROCEDURE")!;
  assert.equal(proc.kind, "CONDITION");
  assert.deepEqual(proc.from, ["EXTRA"]);
  assert.equal(proc.cost![0].move, "TRIBUTE");
  assert.deepEqual(proc.cost![0].count, { min: 2, max: 2 });
  assert.deepEqual(proc.cost![0].from, { own: ["MZONE"], opponent: ["MZONE"] });

  const [indes, atkDown, lock] = effects(17749468);
  assert.equal(indes.kind, "CONTINUOUS");
  assert.equal(indes.applies![0].effect, "INDESTRUCTABLE_EFFECT");

  assert.equal(atkDown.kind, "AUTO");
  assert.equal(atkDown.event, "CHAIN_SOLVED");
  assert.deepEqual(atkDown.requires, [
    { player: { which: "REASON", is: "OPPONENT" } },
    { chainLink: { activatedWhileOnField: true } },
  ]);
  const [give] = moves(atkDown);
  assert.equal(give.move, "GIVE_EFFECT");
  assert.deepEqual(give.from, { opponent: ["MZONE"] });
  assert.equal(give.effect!.applies![0].effect, "UPDATE_ATTACK");
  assert.equal(give.effect!.applies![0].value, -500);

  assert.equal(lock.kind, "CONTINUOUS");
  assert.deepEqual(lock.applies, [
    {
      effect: "CANNOT_ACTIVATE",
      to: { players: "OPPONENT" },
      requires: [{ effect: { types: ["MONSTER"], card: { numbers: { ATTACK: { is: [0] } } } } }],
    },
  ]);
});

test("Azamina Aphes (39491690): Fusion and Synchro Monsters in field and GY that are Fiend, Illusion, or Spellcaster", () => {
  const [act] = effects(39491690);
  assert.equal(act.kind, "ACTIVATE");
  const [toHand] = moves(act);
  assert.equal(toHand.move, "TO_HAND");
  assert.deepEqual(toHand.count, {
    min: 1,
    max: {
      countOf: {
        matching: {
          count: 1,
          from: { own: ["MZONE", "GRAVE"] },
          card: {
            types: ["FUSION", "SYNCHRO"],
            races: ["FIEND", "ILLUSION", "SPELLCASTER"],
            states: ["FACEUP"],
          },
          targetable: false,
        },
      },
    },
  });
});

test("Azamina Ilia Silvia (46396218): doubled battle damage for Azamina monsters except itself", () => {
  const [doubleDmg] = effects(46396218);
  assert.equal(doubleDmg.kind, "CONTINUOUS");
  assert.deepEqual(doubleDmg.applies, [
    {
      effect: "CHANGE_BATTLE_DAMAGE",
      to: { places: { own: ["MZONE"] } },
      cards: { archetypes: [0x1bc], none: [{ names: [46396218] }], states: ["FACEUP"] },
      value: "DOUBLE_DAMAGE",
      requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
    },
  ]);
});

test("Azamina Moa Regina (46174776): archetype card/effect activation trigger excluding itself", () => {
  const [, quick] = effects(46174776);
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.event, "CHAINING");
  assert.deepEqual(quick.requires, [
    { chainLink: { card: { archetypes: [0x1bc, 0x19e] } } },
    { chainLink: { card: { none: [{ names: [46174776] }] } } },
  ]);
});

test("Curse of Diabell (64998567): sent to GY or banished from hand or Deck twins", () => {
  const [, toGy, removed] = effects(64998567);
  assert.equal(toGy.kind, "TRIGGER");
  assert.equal(toGy.event, "TO_GRAVE");
  assert.equal(removed.kind, "TRIGGER");
  assert.equal(removed.event, "REMOVE");
  for (const eff of [toGy, removed]) {
    assert.deepEqual(eff.requires, [{ is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["HAND", "DECK"] } } }]);
  }
});

test("Deception of the Sinful Spoils (66328392): opponent loses 1500 LP + gain 1500 LP, and face-up SZONE End Phase Set", () => {
  const [, , lpEff, setEff] = effects(66328392);
  assert.equal(lpEff.kind, "TRIGGER");
  assert.deepEqual(moves(lpEff), [
    {
      move: "SET_LP",
      player: "OPPONENT",
      amount: { subtract: [{ lifePoints: "OPPONENT" }, 1500] },
      reasons: ["EFFECT"],
    },
    { move: "GAIN_LP", player: "OWN", amount: 1500, reasons: ["EFFECT"] },
  ]);
  assert.equal(setEff.kind, "TRIGGER");
  assert.equal(setEff.event, "PHASE_END");
  assert.deepEqual(setEff.from, ["GRAVE"]);
  assert.deepEqual(setEff.requires, [
    {
      is: {
        cards: { who: "THIS_CARD" },
        filter: { states: ["ARRIVED_THIS_TURN"], wasIn: ["SZONE"], wasPositions: ["FACEUP"] },
      },
    },
  ]);
});

test("Diabellstar the Black Witch (72270339): sent from its owner's hand or field to the GY during opponent's turn", () => {
  const revive = effects(72270339).at(-1)!;
  assert.equal(revive.kind, "TRIGGER");
  assert.equal(revive.event, "TO_GRAVE");
  assert.deepEqual(revive.requires, [
    { turn: "OPPONENT" },
    { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["HAND", "ONFIELD"], wasController: "OWN" } } },
  ]);
});

test("Diabellstar Vengeance (23151193): another Diabell Monster Card on field + parenthetical Tuner Synchro races", () => {
  const [, quick] = effects(23151193);
  assert.equal(quick.kind, "QUICK");
  const summonPart = quick.does![1];
  assert.equal(summonPart.link, "THEN");
  assert.equal(summonPart.optional, true);
  assert.deepEqual(summonPart.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["ONFIELD"], opponent: ["ONFIELD"] },
          card: { states: ["NOT_SELF", "FACEUP"], archetypes: [0x19b], originalTypes: ["MONSTER"] },
          targetable: false,
        },
      },
    },
  ]);
  const [ss] = summonPart.moves!;
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.deepEqual(ss.from, { own: ["EXTRA"] });
  assert.deepEqual(ss.card, { allTypes: ["TUNER", "SYNCHRO"], races: ["ILLUSION", "SPELLCASTER"] });
});

test("Like the Diabell (65289956) & Play the Diabell (39881252): GY banish 3 Spells/Traps including this card", () => {
  for (const code of [65289956, 39881252]) {
    const [, gyEff] = effects(code);
    assert.equal(gyEff.kind, "IGNITION", `code ${code}`);
    assert.deepEqual(gyEff.from, ["GRAVE"], `code ${code}`);
    const [cost] = gyEff.cost!;
    assert.equal(cost.move, "BANISH");
    assert.deepEqual(cost.count, { min: 3, max: 3 });
    assert.deepEqual(cost.from, { own: ["GRAVE"] });
    assert.deepEqual(cost.card, { types: ["SPELL", "TRAP"] });
    assert.deepEqual(cost.pickRequires, [{ contains: { group: { ref: "CHOSEN1" }, card: { who: "THIS_CARD" } } }]);
  }
});

test("Nightmare-Eyes Restrict (30138615): parenthetical material races, combined equipped ATK, attack lock, and SS/Battle Phase end twins", () => {
  const c = card(30138615);
  assert.deepEqual(c.summons![0].materials, [
    { count: { min: 2, max: 2 }, role: "ANY", card: { races: ["FIEND", "ILLUSION", "SPELLCASTER"] } },
  ]);
  assert.equal(c.summons![0].materialsRequire!.length, 1);

  const [atkGain, battleIndes, attackLock, ssEquip, bpEquip] = effects(30138615);
  assert.deepEqual(atkGain.applies, [
    {
      effect: "UPDATE_ATTACK",
      to: "THIS_CARD",
      value: { value: { sum: { cards: { who: "EQUIPPED_BY_THIS", of: { who: "THIS_CARD" } }, number: "ATTACK" } } },
    },
  ]);
  assert.equal(battleIndes.applies![0].effect, "INDESTRUCTABLE_BATTLE");
  assert.equal(attackLock.applies![0].effect, "CANNOT_SELECT_BATTLE_TARGET");
  assert.equal(ssEquip.event, "SPSUMMON_SUCCESS");
  assert.equal(ssEquip.eventOf, "SELF");
  assert.equal(bpEquip.event, "PHASE_BATTLE");
  assert.equal(bpEquip.eventOf, "ANY");
  assert.deepEqual(bpEquip.from, ["MZONE"]);
  assert.deepEqual(bpEquip.requires, [
    { contains: { group: { happened: { events: ["BATTLED"] } }, card: { who: "THIS_CARD" } } },
  ]);
  assert.deepEqual(ssEquip.limit, bpEquip.limit);
});

test("Rciela, Sinister Soul of the White Forest (77313225): Illusion and Spellcaster Synchro Monsters continuous boost & protection", () => {
  const [, cont] = effects(77313225);
  assert.equal(cont.kind, "CONTINUOUS");
  assert.deepEqual(cont.applies, [
    {
      effect: "UPDATE_ATTACK",
      to: { places: { own: ["MZONE"] } },
      cards: { races: ["ILLUSION", "SPELLCASTER"], types: ["SYNCHRO"], states: ["FACEUP"] },
      value: 500,
    },
    {
      effect: "INDESTRUCTABLE_EFFECT",
      to: { places: { own: ["MZONE"] } },
      cards: { races: ["ILLUSION", "SPELLCASTER"], types: ["SYNCHRO"], states: ["FACEUP"] },
      value: 1,
      requires: [{ effect: { player: "OPPONENT" } }],
    },
  ]);
});

test("Saint Azamina (85065943): parenthetical Fusion+Synchro materials, target protection, reflect battle damage, Fusion Summoned this turn Quick", () => {
  const c = card(85065943);
  assert.deepEqual(c.summons![0].materials, [
    { count: { min: 1, max: 1 }, role: "ANY", card: { numbers: { LEVEL: { min: 6 } }, types: ["FUSION"] } },
    { count: { min: 1, max: 1 }, role: "ANY", card: { numbers: { LEVEL: { min: 6 } }, types: ["SYNCHRO"] } },
  ]);

  const [noTarget, reflect, quick] = effects(85065943);
  assert.equal(noTarget.kind, "CONTINUOUS");
  assert.deepEqual(noTarget.applies, [
    {
      effect: "CANNOT_BE_EFFECT_TARGET",
      to: { places: { opponent: ["ONFIELD", "GRAVE", "REMOVED"] } },
      value: 1,
      requires: [{ effect: { player: "OPPONENT" } }],
    },
    {
      effect: "CANNOT_BE_EFFECT_TARGET",
      to: "THIS_CARD",
      value: 1,
      requires: [{ effect: { player: "OPPONENT" } }],
    },
  ]);
  assert.deepEqual(reflect.applies, [{ effect: "REFLECT_BATTLE_DAMAGE", to: { players: "OWN" } }]);
  assert.equal(quick.kind, "QUICK");
  assert.deepEqual(quick.requires, [
    {
      contains: {
        group: { happened: { events: ["SPSUMMON_SUCCESS"], card: { summonedBy: ["FUSION"] } } },
        card: { who: "THIS_CARD" },
      },
    },
  ]);
});

test("Susurrus of the Sinful Spoils (62173132): return face-up monster to hand or Extra Deck, then Special Summon", () => {
  const [act] = effects(62173132);
  assert.equal(act.kind, "ACTIVATE");
  const [toHand, ss] = moves(act);
  assert.equal(toHand.move, "TO_HAND");
  assert.deepEqual(toHand.cards, { ref: "TARGET" });
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.deepEqual(ss.from, { own: ["GRAVE", "REMOVED"] });
});

test("The Black Goat Laughs (49299410): declare Monster Card name + original-name SS lock (except GY) and field activation lock", () => {
  const [act, gyQuick] = effects(49299410);
  assert.equal(act.kind, "ACTIVATE");
  assert.deepEqual(act.onActivation, [
    { move: "DECLARE", declare: ["CODE"], card: { originalTypes: ["MONSTER"] }, reasons: ["EFFECT"] },
  ]);
  assert.deepEqual(moves(act)[0].effect!.applies, [
    {
      effect: "CANNOT_SPECIAL_SUMMON",
      to: { players: "BOTH" },
      cards: { originalNames: [{ declared: "CODE" }], none: [{ places: ["GRAVE"] }] },
    },
  ]);

  assert.equal(gyQuick.kind, "QUICK");
  assert.deepEqual(gyQuick.from, ["GRAVE"]);
  assert.deepEqual(gyQuick.onActivation, [
    { move: "DECLARE", declare: ["CODE"], card: { originalTypes: ["MONSTER"] }, reasons: ["EFFECT"] },
  ]);
  assert.deepEqual(moves(gyQuick)[0].effect!.applies, [
    {
      effect: "CANNOT_ACTIVATE",
      to: { players: "BOTH" },
      requires: [
        {
          effect: {
            types: ["MONSTER"],
            card: { places: ["MZONE"], originalNames: [{ declared: "CODE" }] },
          },
        },
      ],
    },
  ]);
  assert.deepEqual(act.limit, gyQuick.limit);
});

test("The Hallowed Azamina (94845588): reveal Extra Deck Fusion, send per 4 Levels (round down), Fusion Summon, and GY recycle", () => {
  const [act, gyEff] = effects(94845588);
  assert.equal(act.kind, "ACTIVATE");
  const [reveal, send, ss] = moves(act);
  assert.equal(reveal.move, "REVEAL");
  assert.deepEqual(reveal.from, { own: ["EXTRA"] });
  assert.equal(send.move, "TO_GRAVE");
  assert.deepEqual(send.count, {
    min: { divide: [{ number: "LEVEL", of: { ref: "CHOSEN1" } }, 4], round: "DOWN" },
    max: { divide: [{ number: "LEVEL", of: { ref: "CHOSEN1" } }, 4], round: "DOWN" },
  });
  assert.deepEqual(send.from, { own: ["HAND", "ONFIELD"] });
  assert.deepEqual(send.card, { archetypes: [0x19e], states: ["NOT_SELF"] });
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.deepEqual(ss.cards, { ref: "CHOSEN1" });
  assert.deepEqual(ss.summonType, ["FUSION"]);

  assert.equal(gyEff.kind, "IGNITION");
  assert.deepEqual(gyEff.from, ["GRAVE"]);
});
