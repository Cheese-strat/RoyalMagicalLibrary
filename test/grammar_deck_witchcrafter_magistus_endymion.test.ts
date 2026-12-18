// Task 058: Grammar support for the 14 Witchcrafter, Magistus, and Endymion cards.
// Covers:
// - Spell-effect copying & application ("this effect becomes that Spell's effect when that card is activated",
//   "Reveal 1 \"Witchcrafter\" Normal or Quick-Play Spell in your hand; apply that Spell's activation effect")
// - Spell Counter distribution & placement ("count the number of \"Spell Power Mastery\" and \"Spell Power Grasp\"
//   you control and/or have in your GY, and place that many Spell Counters among card(s) you control that you can
//   place a Spell Counter on", "Place Spell Counters on this card, equal to the number of Spells on the field and
//   in the GYs"), attack-target lock ("your opponent's monsters cannot target this card for attacks"), and linked-zone
//   Special Summon ("Special Summon 1 Spellcaster monster from your hand or GY in Defense Position, to your zone
//   this card points to")
// - Equip & return moves ("equip 1 \"Magistus\" monster from your Extra Deck or GY to it as an Equip Spell",
//   "Target 1 Effect Monster in your GY or your opponent controls; equip that Effect Monster to this card",
//   "Return 1 of your banished Level 4 or lower Spellcaster monsters to your GY", "return 1 of your banished
//   \"Witchcrafter\" cards to the GY")
// - LP loss ("you lose LP equal to the revealed monster's Level x 300"), sequential cost ("Tribute this card, then
//   discard 1 Spell"), non-targeted dual-side pick ("Destroy 1 \"Witchcrafter\" monster you control and 1 card your
//   opponent controls"), Spell + filtered monster activation trigger ("When a Spell Card or effect, or a non-Fusion
//   Spellcaster monster effect, is activated"), ATK halving ("Halve the ATK of 1 monster your opponent controls until
//   the end of this turn"), contact Fusion material wording ("by sending the correct Fusion Material Monster Cards
//   you control to the GY"), attack-declaration target-it & ATK gain, bulleted modal conditions (including "When your
//   opponent activates a card or effect:"), and "if a Spell Card or effect was activated this turn".
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const card = (code: number, warnings: TextWarning[] = []): CardSchema =>
  untagged(konamiReader(library, code, "test", warnings));
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const WITCHCRAFTER_MAGISTUS_ENDYMION_CODES = [
  21744288, // Witchcrafter Schmietta
  64756282, // Witchcrafter Genni
  6958567, // Witchcrafter Celebration
  9603252, // Witchcrafter Vice-Madame
  69964858, // Witchcrafter Pupils
  72498838, // Rilliona, the Magistus of Verre
  42544773, // Spenta, the Magistus Sealer
  37260677, // Zoroa, the Magistus Verethragna
  66532962, // Magistus Chorozo
  73664385, // Verre Magic - Lacrima of Light
  22623509, // Verre, the Maid of Endymion
  96228804, // Regulus, the Prince of Endymion
  38943357, // Spell Power Mastery
  45819647, // Selene, Queen of the Master Magicians
] as const;

test("all 14 Witchcrafter, Magistus & Endymion target cards read completely with 0 ambiguities", () => {
  for (const code of WITCHCRAFTER_MAGISTUS_ENDYMION_CODES) {
    const parsed = card(code);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 1, `${code} should have at least 1 effect`);
    assert.equal(parsed.rules.unread, undefined, `${code} (${parsed.name}) should have no unread rules`);
    for (const eff of parsed.effects ?? []) {
      assert.equal(eff.unread, undefined, `${code} (${parsed.name}) should have no unread effects`);
    }
  }
});

test("Witchcrafter Schmietta (21744288): sequential Tribute-then-discard Quick Effect cost and GY foolish", () => {
  const [quick, gySend] = card(21744288).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.deepEqual(quick.from, ["MZONE"]);
  assert.deepEqual(
    quick.cost?.map((m: Move) => m.move),
    ["TRIBUTE", "DISCARD"],
  );
  assert.equal(moves(quick)[0].move, "SPECIAL_SUMMON");
  assert.equal(gySend.kind, "IGNITION");
  assert.deepEqual(gySend.from, ["GRAVE"]);
  assert.equal(moves(gySend)[0].move, "TO_GRAVE");
});

test("Witchcrafter Genni (64756282): GY banish cost infers GRAVE range and copies banished Spell's activation effect", () => {
  const [quick, copyEff] = card(64756282).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.equal(copyEff.kind, "IGNITION");
  assert.deepEqual(copyEff.from, ["GRAVE"]);
  assert.equal(copyEff.cost?.[0].move, "BANISH");
  const [applyMove] = moves(copyEff);
  assert.equal(applyMove.move, "APPLY_EFFECT");
  assert.deepEqual(applyMove.cards, { ref: "CHOSEN1" });
  assert.deepEqual(applyMove.appliedEffect, { event: "ACTIVATE" });
});

test("Witchcrafter Celebration (6958567): dual-side non-targeted destroy & GY/banishment Fusion Summon without 'as material'", () => {
  const [act, gyAdd] = card(6958567).effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.modes?.length, 2);
  const [destroyMove, fusionMove] = moves(act);
  assert.equal(destroyMove.move, "DESTROY");
  assert.deepEqual(destroyMove.from, { own: ["MZONE"], opponent: ["ONFIELD"] });
  assert.deepEqual(destroyMove.count, { min: 2, max: 2 });
  assert.equal(destroyMove.pickRequires?.length, 2);
  assert.equal(fusionMove.move, "FUSION_SUMMON");
  assert.equal(fusionMove.materialMove, "TO_DECK");
  assert.equal(gyAdd.kind, "TRIGGER");
  assert.equal(gyAdd.event, "PHASE_END");
});

test("Witchcrafter Vice-Madame (9603252): Spell or non-Fusion Spellcaster monster activation Quick Effect with 3 modes", () => {
  const [quick] = card(9603252).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.event, "CHAINING");
  assert.deepEqual(quick.requires, [
    {
      any: [
        { chainLink: { types: ["SPELL"] } },
        {
          chainLink: {
            types: ["MONSTER"],
            card: { none: [{ types: ["FUSION"] }], races: ["SPELLCASTER"] },
          },
        },
      ],
    },
  ]);
  assert.equal(quick.modes?.length, 3);
  assert.deepEqual(
    moves(quick).map((m: Move) => m.move),
    ["DESTROY", "SPECIAL_SUMMON", "TO_HAND"],
  );
});

test("Witchcrafter Pupils (69964858): modal Normal/Quick-Play Spell reveal + APPLY_EFFECT and End Phase banished return to GY", () => {
  const [quick, endPhase] = card(69964858).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.modes?.length, 2);
  const mode2Cost = quick.modes![1].cost?.[0];
  assert.equal(mode2Cost?.move, "REVEAL");
  assert.deepEqual(mode2Cost?.card?.anyOf, [
    { exactTypes: ["SPELL"] },
    { types: ["QUICKPLAY"], allTypes: ["SPELL"] },
  ]);
  const mode2Apply = quick.does!.find((p) => p.mode === 2)?.moves?.[0];
  assert.equal(mode2Apply?.move, "APPLY_EFFECT");
  assert.deepEqual(mode2Apply?.cards, { ref: "CHOSEN2" });
  assert.deepEqual(mode2Apply?.appliedEffect, { event: "ACTIVATE" });

  assert.equal(endPhase.kind, "TRIGGER");
  assert.equal(endPhase.event, "PHASE_END");
  const [retMove] = moves(endPhase);
  assert.equal(retMove.move, "TO_GRAVE");
  assert.deepEqual(retMove.from, { own: ["REMOVED"] });
});

test("Rilliona, the Magistus of Verre (72498838): banished Spellcaster return to GY and GY equip", () => {
  const [onNormal, onSpecial, gyEquip] = card(72498838).effects!;
  assert.equal(onNormal.event, "SUMMON_SUCCESS");
  assert.equal(onSpecial.event, "SPSUMMON_SUCCESS");
  const mode2Move = onNormal.does!.find((p) => p.mode === 2)?.moves?.[0];
  assert.equal(mode2Move?.move, "TO_GRAVE");
  assert.deepEqual(mode2Move?.from, { own: ["REMOVED"] });
  assert.equal(gyEquip.kind, "IGNITION");
  assert.deepEqual(gyEquip.from, ["GRAVE"]);
  assert.equal(moves(gyEquip)[0].move, "EQUIP");
});

test("Spenta, the Magistus Sealer (42544773): halve opponent monster ATK until end of turn and equip as Equip Spell", () => {
  const [handEff, gyEquip] = card(42544773).effects!;
  assert.equal(handEff.kind, "IGNITION");
  assert.deepEqual(handEff.from, ["HAND"]);
  assert.equal(handEff.modes?.length, 2);
  const halveMove = handEff.does!.find((p) => p.mode === 2)?.moves?.[0];
  assert.equal(halveMove?.move, "GIVE_EFFECT");
  assert.deepEqual(halveMove?.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.equal(halveMove?.effect?.applies?.[0].effect, "SET_ATTACK_FINAL");

  assert.equal(gyEquip.kind, "IGNITION");
  assert.deepEqual(gyEquip.from, ["GRAVE"]);
  const [eqMove] = moves(gyEquip);
  assert.equal(eqMove.move, "EQUIP");
  assert.deepEqual(eqMove.from, { own: ["EXTRA", "GRAVE"] });
  assert.deepEqual(eqMove.to, { ref: "TARGET" });
});

test("Zoroa, the Magistus Verethragna (37260677): target Effect Monster in own GY or opponent controls and equip to this card", () => {
  const [equipEff, negateEff] = card(37260677).effects!;
  assert.equal(equipEff.kind, "IGNITION");
  assert.equal(equipEff.targets, true);
  const [eqMove] = moves(equipEff);
  assert.equal(eqMove.move, "EQUIP");
  assert.deepEqual(eqMove.from, { own: ["GRAVE"], opponent: ["MZONE"] });
  assert.deepEqual(eqMove.to, { who: "THIS_CARD" });
  assert.equal(negateEff.kind, "QUICK");
  assert.equal(negateEff.event, "CHAINING");
});

test("Magistus Chorozo (66532962): contact Fusion by sending correct Fusion Material Monster Cards & attack-negate target-it trigger", () => {
  const parsed = card(66532962);
  const proc = parsed.summons?.find((s) => s.method === "PROCEDURE");
  assert.ok(proc);
  assert.equal(proc.kind, "CONDITION");
  assert.deepEqual(proc.from, ["EXTRA"]);
  assert.equal(proc.cost?.[0].move, "TO_GRAVE");

  const [atkTrig] = parsed.effects!;
  assert.equal(atkTrig.kind, "TRIGGER");
  assert.equal(atkTrig.event, "ATTACK_ANNOUNCE");
  assert.equal(atkTrig.targets, true);
  const [negPart, gainPart, bouncePart] = atkTrig.does!;
  assert.equal(negPart.moves?.[0].move, "NEGATE_ATTACK");
  assert.equal(gainPart.link, "AND_IF_YOU_DO");
  assert.equal(gainPart.moves?.[0].move, "GIVE_EFFECT");
  assert.deepEqual(gainPart.moves?.[0].until, ["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE", "END_PHASE"]);
  assert.equal(bouncePart.link, "THEN");
  assert.equal(bouncePart.optional, true);
  assert.equal(bouncePart.moves?.[0].move, "TO_HAND");
  assert.deepEqual(bouncePart.moves?.[0].cards, { ref: "TARGET" });
});

test("Verre Magic - Lacrima of Light (73664385): bulleted modal conditions for control check and opponent activation response", () => {
  const [act] = card(73664385).effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.modes?.length, 2);
  assert.equal(act.modes?.[0].legal?.length, 1);
  assert.deepEqual(act.modes?.[1].legal, [
    { chainLink: { link: "PREVIOUS", exists: true } },
    { player: { which: "REASON", is: "OPPONENT" } },
  ]);
  assert.deepEqual(
    moves(act).map((m: Move) => m.move),
    ["TO_GRAVE", "SPECIAL_SUMMON"],
  );
});

test("Verre, the Maid of Endymion (22623509): Main Phase Spell-activated-this-turn hand Special Summon", () => {
  const [atkBoost, ssEff, searchEff] = card(22623509).effects!;
  assert.equal(atkBoost.kind, "CONTINUOUS");
  assert.equal(ssEff.kind, "IGNITION");
  assert.deepEqual(ssEff.from, ["HAND"]);
  assert.deepEqual(ssEff.requires, [
    {
      compare: {
        value: { activations: { player: "BOTH", types: ["SPELL"] } },
        is: "AT_LEAST",
        to: 1,
      },
    },
  ]);
  assert.equal(moves(ssEff)[0].move, "SPECIAL_SUMMON");
  assert.equal(searchEff.kind, "TRIGGER");
});

test("Regulus, the Prince of Endymion (96228804): reveal Spellcaster and lose LP equal to Level x 300 via SET_LP subtract", () => {
  const [battleProt, ssEff, searchEff] = card(96228804).effects!;
  assert.equal(battleProt.kind, "CONTINUOUS");
  assert.equal(ssEff.kind, "IGNITION");
  assert.deepEqual(ssEff.from, ["HAND"]);
  assert.equal(ssEff.cost?.[0].move, "REVEAL");
  const [losePart, ssPart] = ssEff.does!;
  const loseMove = losePart.moves?.[0]!;
  assert.equal(loseMove.move, "SET_LP");
  assert.equal(loseMove.player, "OWN");
  assert.deepEqual(loseMove.amount, {
    subtract: [
      { lifePoints: "OWN" },
      { multiply: [{ number: "LEVEL", of: { ref: "CHOSEN1" } }, 300] },
    ],
  });
  assert.equal(ssPart.link, "AND_IF_YOU_DO");
  assert.equal(ssPart.moves?.[0].move, "SPECIAL_SUMMON");
  assert.equal(searchEff.kind, "TRIGGER");
});

test("Spell Power Mastery (38943357): search Endymion + REPEAT Spell Counter distribution among eligible cards you control", () => {
  const [act] = card(38943357).effects!;
  assert.equal(act.kind, "ACTIVATE");
  const [addPart, counterPart] = act.does!;
  assert.equal(addPart.moves?.[0].move, "TO_HAND");
  assert.equal(counterPart.link, "THEN");
  assert.equal(counterPart.optional, true);
  const rep = counterPart.moves?.[0]!;
  assert.equal(rep.move, "REPEAT");
  assert.deepEqual(rep.amount, {
    countOf: {
      matching: {
        count: 1,
        from: { own: ["ONFIELD", "GRAVE"] },
        card: { names: [38943357, 75014062], states: ["FACEUP"] },
        targetable: false,
      },
    },
  });
  const placeMove = rep.parts?.[0].moves?.[0]!;
  assert.equal(placeMove.move, "ADD_COUNTER");
  assert.equal(placeMove.counter, "0x1");
  assert.equal(placeMove.amount, 1);
  assert.deepEqual(placeMove.card?.canPlaceCounters, [{ counter: 1, count: 1 }]);
});

test("Selene, Queen of the Master Magicians (45819647): Link Summon Spell Counters, battle-target lock, and linked-zone Defense SS", () => {
  const [onLink, lockEff, quickSS] = card(45819647).effects!;
  assert.equal(onLink.kind, "TRIGGER");
  assert.equal(onLink.mandatory, true);
  const [addCtr] = moves(onLink);
  assert.equal(addCtr.move, "ADD_COUNTER");
  assert.equal(addCtr.counter, "0x1");
  assert.deepEqual(addCtr.cards, { who: "THIS_CARD" });

  assert.equal(lockEff.kind, "CONTINUOUS");
  assert.equal(lockEff.applies?.[0].effect, "CANNOT_BE_BATTLE_TARGET");

  assert.equal(quickSS.kind, "QUICK");
  assert.equal(quickSS.cost?.[0].move, "REMOVE_COUNTER");
  const [ssMove] = moves(quickSS);
  assert.equal(ssMove.move, "SPECIAL_SUMMON");
  assert.deepEqual(ssMove.position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(ssMove.zones, ["LINKED_BY_THIS"]);
});
