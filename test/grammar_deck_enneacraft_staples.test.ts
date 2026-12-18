// Task 061: Enneacraft flip-up & Chain-response monster effects and remaining deck staples
// (Psychic End Punisher, Hideout in the Sky Coulomb, Nerva the Power Patron of Creation,
// Skull Meister, Typhoon, Instant Fusion). Reload (22589918) is pre-PSCT and stays stopped by policy.
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, val) => (key === "$ruled" ? undefined : val)));

const card = (code: number) => untagged(konamiReader(library, code, "test"));

test("Enneacraft - Atil.SPIA (71801447) reads flip-up CHAIN_LIMIT and Chain Link 3+ multi-negate & destroy", () => {
  const atil = card(71801447);
  const effects = atil.effects!;
  assert.equal(effects.length, 5);

  // Monster effect 1: After this card was flipped face-up, while it is in the Monster Zone, opponent cannot respond to own activation
  const chainLock = effects[2];
  assert.equal(chainLock.kind, "AUTO");
  assert.equal(chainLock.event, "CHAINING");
  assert.deepEqual(chainLock.from, ["MZONE"]);
  assert.deepEqual(chainLock.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { states: ["FLIPPED_FACE_UP"] } } },
    { player: { which: "REASON", is: "OPPONENT" } },
  ]);
  assert.deepEqual(chainLock.does?.[0].moves, [
    {
      move: "CHAIN_LIMIT",
      canRespond: "YOU",
      until: ["THIS_CHAIN_LINK"],
      reasons: ["EFFECT"],
    },
  ]);

  // Monster effect 2: When opponent activates as Chain Link 3+, negate preceding opponent links & destroy them
  const negate = effects[3];
  assert.equal(negate.kind, "QUICK");
  assert.equal(negate.event, "CHAINING");
  assert.deepEqual(negate.from, ["MZONE"]);
  assert.deepEqual(negate.requires, [
    { player: { which: "REASON", is: "OPPONENT" } },
    { compare: { value: { chainLinks: true }, is: "AT_LEAST", to: 3 } },
  ]);
  assert.deepEqual(negate.does?.[0].moves, [
    {
      move: "NEGATE_ACTIVATION",
      cards: { who: "PRECEDING_CHAIN_LINKS" },
      pick: "CHAIN_LINK",
      player: "OPPONENT",
      reasons: ["EFFECT"],
    },
  ]);
  assert.equal(negate.does?.[1].link, "AND_IF_YOU_DO");
  assert.deepEqual(negate.does?.[1].moves, [
    {
      move: "DESTROY",
      cards: { who: "PRECEDING_CHAIN_LINK_CARDS" },
      pick: "CHAIN_LINK",
      reasons: ["EFFECT", "DESTROY"],
    },
  ]);
});

test("Enneacraft - Asta.PIXEA (28454232) reads flip-up field/GY target protection", () => {
  const asta = card(28454232);
  const effects = asta.effects!;
  assert.equal(effects.length, 5);

  const protect = effects[2];
  assert.equal(protect.kind, "CONTINUOUS");
  assert.deepEqual(protect.from, ["MZONE"]);
  assert.deepEqual(protect.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { states: ["FLIPPED_FACE_UP"] } } },
  ]);
  assert.deepEqual(protect.applies, [
    {
      effect: "CANNOT_BE_EFFECT_TARGET",
      to: { places: { own: ["ONFIELD", "GRAVE"], opponent: ["ONFIELD", "GRAVE"] } },
      value: 1,
      requires: [{ effect: { player: "OPPONENT" } }],
    },
  ]);
});

test("Enneacraft - Aiza.LEON (82359538) reads flip-up add-to-hand burn and Chain-response bounce", () => {
  const aiza = card(82359538);
  const effects = aiza.effects!;
  assert.equal(effects.length, 5);

  const burn = effects[2];
  assert.equal(burn.kind, "AUTO");
  assert.equal(burn.event, "TO_HAND");
  assert.deepEqual(burn.from, ["MZONE"]);
  assert.deepEqual(burn.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { states: ["FLIPPED_FACE_UP"] } } },
    { eventCards: { count: 1, card: { controller: "OPPONENT", reasons: ["EFFECT"] } } },
    { player: { which: "REASON", is: "OPPONENT" } },
  ]);
  assert.deepEqual(burn.does?.[0].moves, [
    {
      move: "DAMAGE",
      player: "OPPONENT",
      amount: { multiply: [900, { countOf: { cards: { who: "EVENT_CARDS" } } }] },
      reasons: ["EFFECT"],
    },
  ]);

  const bounce = effects[3];
  assert.equal(bounce.kind, "QUICK");
  assert.equal(bounce.event, "CHAINING");
  assert.deepEqual(bounce.requires, [
    { player: { which: "REASON", is: "OPPONENT" } },
    { chainLink: { link: "PREVIOUS", exists: true, card: { controller: "OWN" } } },
  ]);
  assert.equal(bounce.does?.[0].moves?.[0].move, "TO_HAND");
  assert.deepEqual(bounce.does?.[0].moves?.[0].count, { min: 1, max: 3 });
});

test("Psychic End Punisher (60465049) reads Synchro Summoned conditional immunity and LP-difference ATK gain", () => {
  const pep = card(60465049);
  const [immune, , atkGain] = pep.effects!;

  assert.equal(immune.kind, "CONTINUOUS");
  assert.deepEqual(immune.requires, [
    { compare: { value: { lifePoints: "OWN" }, is: "AT_MOST", to: { lifePoints: "OPPONENT" } } },
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SYNCHRO"] } } },
  ]);
  assert.deepEqual(immune.applies, [
    {
      effect: "IMMUNE_EFFECT",
      to: "THIS_CARD",
      requires: [{ effect: { player: "OPPONENT", activated: true } }],
    },
  ]);

  assert.equal(atkGain.kind, "TRIGGER");
  assert.equal(atkGain.event, "PHASE_BATTLE_START");
  const give = atkGain.does?.[0].moves?.[0];
  assert.equal(give?.move, "GIVE_EFFECT");
  assert.deepEqual(give?.effect?.applies, [
    {
      effect: "UPDATE_ATTACK",
      to: "THIS_CARD",
      value: {
        fixed: {
          when: [
            { compare: { value: { lifePoints: "OWN" }, is: "AT_LEAST", to: { lifePoints: "OPPONENT" } } },
          ],
          then: { subtract: [{ lifePoints: "OWN" }, { lifePoints: "OPPONENT" }] },
          otherwise: { subtract: [{ lifePoints: "OPPONENT" }, { lifePoints: "OWN" }] },
        },
      },
    },
  ]);
});

test("Hideout in the Sky, Coulomb (37654623) reads Normal or Special Summoned from the hand ATK/DEF boost", () => {
  const coulomb = card(37654623);
  const boost = coulomb.effects![1];
  assert.equal(boost.kind, "CONTINUOUS");
  assert.deepEqual(boost.from, ["FZONE"]);
  assert.deepEqual(boost.applies, [
    {
      effect: "UPDATE_ATTACK",
      to: { places: { own: ["MZONE"] } },
      cards: { summonedBy: ["NORMAL", "SPECIAL"], summonedFrom: ["HAND"] },
      value: 500,
    },
    {
      effect: "UPDATE_DEFENSE",
      to: { places: { own: ["MZONE"] } },
      cards: { summonedBy: ["NORMAL", "SPECIAL"], summonedFrom: ["HAND"] },
      value: 500,
    },
  ]);
});

test("Nerva the Power Patron of Creation (53589300) reads Defense Position Tribute procedure, Field Zone protection, and CHANGE_EFFECT", () => {
  const nerva = card(53589300);
  const proc = nerva.summons![1];
  assert.equal(proc.method, "PROCEDURE");
  assert.equal(proc.kind, "CONDITION");
  assert.deepEqual(proc.from, ["EXTRA"]);
  assert.deepEqual(proc.positions, ["FACEUP_DEFENSE"]);
  assert.equal(proc.cost?.[0].move, "TRIBUTE");
  assert.deepEqual(proc.cost?.[0].count, { min: 3, max: 3 });
  assert.deepEqual(proc.cost?.[0].pickRequires, [
    {
      compare: {
        value: { countOf: { different: { cards: { ref: "CHOSEN1" }, by: "RACE" } } },
        is: "EQUAL",
        to: { countOf: { cards: { ref: "CHOSEN1" } } },
      },
    },
  ]);

  const [protect, rewrite] = nerva.effects!;
  assert.equal(protect.kind, "CONTINUOUS");
  assert.deepEqual(protect.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["FZONE"], opponent: ["FZONE"] },
          card: {},
          targetable: false,
        },
      },
    },
  ]);
  assert.deepEqual(protect.applies, [{ effect: "INDESTRUCTABLE_EFFECT", to: "THIS_CARD", value: 1 }]);

  assert.equal(rewrite.kind, "QUICK");
  assert.equal(rewrite.event, "CHAINING");
  assert.deepEqual(rewrite.requires, [
    { player: { which: "REASON", is: "OWN" } },
    { chainLink: { types: ["MONSTER"], card: { archetypes: [0x1cd] } } },
  ]);
  assert.equal(rewrite.does?.[0].moves?.[0].move, "CHANGE_EFFECT");
  assert.deepEqual(rewrite.does?.[0].moves?.[0].parts?.[0].moves, [
    {
      move: "DESTROY",
      cards: { ref: "ALL1" },
      pick: "ALL",
      count: "ALL",
      card: {},
      from: { opponent: ["ONFIELD"] },
      reasons: ["EFFECT", "DESTROY"],
    },
  ]);
});

test("Skull Meister (67750322) reads passive opponent GY activation trigger", () => {
  const meister = card(67750322);
  const [eff] = meister.effects!;
  assert.equal(eff.kind, "QUICK");
  assert.equal(eff.event, "CHAINING");
  assert.deepEqual(eff.from, ["HAND"]);
  assert.deepEqual(eff.requires, [
    { player: { which: "REASON", is: "OPPONENT" } },
    { chainLink: { from: ["GRAVE"] } },
  ]);
  assert.equal(eff.cost?.[0].move, "TO_GRAVE");
  assert.equal(eff.does?.[0].moves?.[0].move, "NEGATE_EFFECT");
});

test("Typhoon (14883228) reads compound condition for activating Trap from hand", () => {
  const typhoon = card(14883228);
  const [, handAct] = typhoon.effects!;
  assert.equal(handAct.kind, "CONDITION");
  assert.deepEqual(handAct.applies, [{ effect: "TRAP_ACT_IN_HAND", to: "THIS_CARD" }]);
  assert.deepEqual(handAct.requires, [
    {
      atLeast: 2,
      of: {
        matching: {
          count: 2,
          from: { opponent: ["ONFIELD"] },
          card: { types: ["SPELL", "TRAP"] },
          targetable: false,
        },
      },
    },
    {
      not: {
        atLeast: 1,
        of: {
          matching: {
            count: 1,
            from: { own: ["ONFIELD"] },
            card: { types: ["SPELL", "TRAP"] },
            targetable: false,
          },
        },
      },
    },
  ]);
});

test("Instant Fusion (1845204) reads compound but-clause (cannot attack + End Phase destroy) and Fusion Summon rider", () => {
  const instant = card(1845204);
  const [act] = instant.effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.deepEqual(act.cost, [{ move: "PAY_LP", amount: 1000, player: "OWN", reasons: ["COST"] }]);
  const part1 = act.does![0].moves!;
  assert.equal(part1.length, 2);
  assert.equal(part1[0].move, "SPECIAL_SUMMON");
  assert.deepEqual(part1[0].summonType, ["FUSION"]);
  assert.equal(part1[1].move, "GIVE_EFFECT");
  assert.deepEqual(part1[1].effect?.applies, [{ effect: "CANNOT_ATTACK", to: "THIS_CARD" }]);
  assert.equal(act.does![1].link, "AND");
  const delayed = act.does![1].moves![0];
  assert.equal(delayed.move, "PLAYER_EFFECT");
  assert.deepEqual(delayed.until, ["END_PHASE"]);
  assert.equal(delayed.effect?.event, "PHASE_END");
  assert.deepEqual(delayed.effect?.does?.[0].moves, [
    { move: "DESTROY", cards: { ref: "CHOSEN1" }, reasons: ["EFFECT", "DESTROY"] },
  ]);
});

test("Reload (22589918) remains stopped as pre-PSCT wording per policy", () => {
  assert.throws(() => konamiReader(library, 22589918, "test"), TextStop);
});
