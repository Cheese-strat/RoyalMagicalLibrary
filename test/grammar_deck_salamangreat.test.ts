// Task 067: Grammar — Salamangreat & FIRE Deck Cards (17 Immortal Phoenix cards: 12 in-DB + 5 from Task 064).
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
  [74168099, "Brotherhood of the Fire Fist - Horse Prince"],
  [74652966, "Code of Soul"],
  [25577965, "Flametongue the Burning Blade"],
  [83533296, "Salamangreat Charge"],
  [52155219, "Salamangreat Circle"],
  [41463181, "Salamangreat Heatleo"],
  [87327776, "Salamangreat Miragestallio"],
  [11962031, "Salamangreat of Fire"],
  [14934922, "Salamangreat Rage"],
  [51339637, "Salamangreat Roar"],
  [87871125, "Salamangreat Sunlight Wolf"],
  [64178424, "Will of the Salamangreat"],
  [59128241, "King of Beasts, Risen from the Valley of Flames"],
  [5266584, "Salamangreat Bastella"],
  [45227328, "Salamangreat Gearblade"],
  [79768885, "Salamangreat Markhor"],
  [19832229, "Salamangreat Shrine"],
];

test("all 17 Salamangreat & FIRE target cards read completely", () => {
  for (const [code, name] of TARGET_CARDS) {
    assert.equal(card(code).name, name, `code ${code}`);
  }
});

test("Brotherhood of the Fire Fist - Horse Prince (74168099): Synchro trigger + AUTO post-Synchro Level 5+ lock", () => {
  const [summon, lock] = effects(74168099);
  assert.equal(summon.kind, "TRIGGER");
  assert.equal(summon.event, "SPSUMMON_SUCCESS");
  assert.equal(moves(summon)[0].move, "SPECIAL_SUMMON");

  assert.equal(lock.kind, "AUTO");
  assert.equal(lock.event, "SPSUMMON_SUCCESS");
  assert.equal(lock.eventOf, "SELF");
  const lockMove = moves(lock)[0];
  assert.equal(lockMove.move, "PLAYER_EFFECT");
  assert.deepEqual(lockMove.until, ["END_PHASE"]);
  assert.equal(lockMove.effect!.applies![0].effect, "CANNOT_SPECIAL_SUMMON");
  assert.deepEqual(lockMove.effect!.applies![0].cards, { numbers: { LEVEL: { min: 5 } } });
});

test("Code of Soul (74652966): hand SS, once-this-turn reincarnation EXTRA_LINK_MATERIAL, and GY Quick Link Summon", () => {
  const [ss, reincarnate, quickLink] = effects(74652966);
  assert.equal(ss.kind, "IGNITION");
  assert.deepEqual(ss.from, ["HAND"]);

  assert.equal(reincarnate.kind, "IGNITION");
  const playerEff = moves(reincarnate)[0];
  assert.equal(playerEff.move, "PLAYER_EFFECT");
  assert.deepEqual(playerEff.until, ["END_PHASE"]);
  assert.equal(playerEff.effect!.limit?.count, 1);
  assert.equal(playerEff.effect!.applies![0].effect, "EXTRA_LINK_MATERIAL");
  assert.deepEqual(playerEff.effect!.applies![0].to, { places: { own: ["EXTRA"] } });
  assert.deepEqual(playerEff.effect!.applies![0].cards, { archetypes: [0x119], types: ["LINK"] });
  assert.deepEqual(playerEff.effect!.applies![0].value, {
    archetypes: [0x119],
    types: ["LINK"],
    names: [{ code: { who: "AFFECTED_CARD" } }],
    places: ["MZONE"],
    controller: "OWN",
  });

  assert.equal(quickLink.kind, "QUICK");
  assert.deepEqual(quickLink.from, ["GRAVE"]);
  assert.equal(moves(quickLink)[0].move, "LINK_SUMMON");
});

test("Flametongue the Burning Blade (25577965): S/T protection + banished FIRE recovery with name activation lock", () => {
  const [protect, recover] = effects(25577965);
  assert.equal(protect.kind, "CONTINUOUS");
  assert.equal(protect.applies![0].effect, "INDESTRUCTABLE_EFFECT");

  assert.equal(recover.kind, "IGNITION");
  const [add, lock] = moves(recover);
  assert.equal(add.move, "TO_HAND");
  assert.equal(lock.move, "PLAYER_EFFECT");
  assert.equal(lock.effect!.applies![0].effect, "CANNOT_ACTIVATE");
  assert.deepEqual(lock.effect!.applies![0].requires, [
    { effect: { card: { names: [{ code: { ref: "TARGET" } }] } } },
  ]);
});

test("Salamangreat Charge (83533296): Mode 1 shuffle 2 of 3 + SS remaining w/ negate & no-attack; Mode 2 ATK-diff pop", () => {
  const [act] = effects(83533296);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.modes?.length, 2);

  // Mode 1: legal describes TARGET1 (3 FIRE banished/GY), part 1 shuffles 2 of TARGET1, part 2 SS remaining (ALL1) + negates/no-attack ALL1
  assert.equal(act.legal?.length, 1);
  const mode1Moves = (act.does ?? []).filter((p) => p.mode === 1).flatMap((p) => p.moves ?? []);
  assert.equal(mode1Moves[0].move, "TO_DECK");
  assert.deepEqual(mode1Moves[0].count, { min: 2, max: 2 });
  assert.deepEqual(mode1Moves[0].card, { among: [{ ref: "TARGET1" }] });
  assert.equal(mode1Moves[1].move, "SPECIAL_SUMMON");
  assert.deepEqual(mode1Moves[1].card, { among: [{ ref: "TARGET1" }], except: [{ moved: "TO_DECK" }] });
  assert.equal(mode1Moves[2].move, "GIVE_EFFECT");
  assert.deepEqual(mode1Moves[2].cards, { ref: "ALL1" });
  assert.equal(mode1Moves[3].move, "GIVE_EFFECT");
  assert.deepEqual(mode1Moves[3].cards, { ref: "ALL1" });
  assert.equal(mode1Moves[3].effect!.applies![0].effect, "CANNOT_ATTACK");

  // Mode 2: ATK != original ATK check + destroy TARGET2
  const mode2Legal = JSON.stringify(act.modes![1].legal);
  assert.match(mode2Legal, /"NOT_EQUAL"/);
  assert.match(mode2Legal, /"BASE_ATTACK"/);
  const mode2Moves = (act.does ?? []).filter((p) => p.mode === 2).flatMap((p) => p.moves ?? []);
  assert.equal(mode2Moves[0].move, "DESTROY");
  assert.deepEqual(mode2Moves[0].cards, { ref: "TARGET2" });
});

test("Salamangreat Circle (52155219): Mode 1 search + Mode 2 reincarnation Link monster unaffected except its own", () => {
  const [act] = effects(52155219);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.modes?.length, 2);
  const mode2Move = (act.does ?? []).find((p) => p.mode === 2)!.moves![0];
  assert.equal(mode2Move.move, "GIVE_EFFECT");
  assert.deepEqual(mode2Move.card?.summonedBy, ["LINK"]);
  assert.ok(mode2Move.card?.compare?.length);
  assert.deepEqual(mode2Move.effect!.applies![0], {
    effect: "IMMUNE_EFFECT",
    to: "THIS_CARD",
    requires: [{ effect: { types: ["MONSTER"], otherCards: true } }],
  });
});

test("Salamangreat Heatleo (41463181): Link Summon S/T spin + reincarnation ATK copy between first and other target", () => {
  const [spin, atkCopy] = effects(41463181);
  assert.equal(spin.kind, "TRIGGER");
  assert.equal(moves(spin)[0].move, "TO_DECK");

  assert.equal(atkCopy.kind, "IGNITION");
  assert.ok(JSON.stringify(atkCopy.requires).includes("41463181"));
  assert.equal(atkCopy.legal?.length, 1); // TARGET2 in GY
  const give = moves(atkCopy)[0];
  assert.equal(give.move, "GIVE_EFFECT");
  assert.deepEqual(give.cards, { ref: "TARGET1" });
  assert.deepEqual(give.effect!.applies![0], {
    effect: "SET_ATTACK_FINAL",
    to: "THIS_CARD",
    value: { fixed: { number: "ATTACK", of: { ref: "TARGET2" } } },
  });
});

test("Salamangreat Miragestallio (87327776): detach SS + FIRE lock, and BE_MATERIAL bounce for Salamangreat Link Summon", () => {
  const [detach, sent] = effects(87327776);
  assert.equal(detach.kind, "IGNITION");
  assert.equal(detach.cost![0].move, "DETACH");

  assert.equal(sent.kind, "TRIGGER");
  assert.equal(sent.event, "BE_MATERIAL");
  assert.ok(JSON.stringify(sent.requires).includes('"REASON_CARD"'));
  assert.equal(moves(sent)[0].move, "TO_HAND");
});

test("Salamangreat of Fire (11962031): search + FIRE lock, and Damage Step GY banish destroying OWN_BATTLING_MONSTER", () => {
  const [search1, search2, destroy] = effects(11962031);
  assert.equal(search1.kind, "TRIGGER");
  assert.equal(search2.event, "SPSUMMON_SUCCESS");
  assert.equal(moves(search1)[0].move, "TO_HAND");

  assert.equal(destroy.kind, "TRIGGER");
  assert.equal(destroy.event, "BATTLE_START");
  assert.deepEqual(destroy.from, ["GRAVE"]);
  assert.equal(destroy.cost![0].move, "BANISH");
  assert.equal(moves(destroy)[0].move, "DESTROY");
  assert.deepEqual(moves(destroy)[0].cards, { who: "OWN_BATTLING_MONSTER" });
});

test("Salamangreat Rage (14934922): Mode 1 send & pop + Mode 2 pop up to reincarnation Link Monster's Link Rating", () => {
  const [act] = effects(14934922);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.modes?.length, 2);
  const mode2 = (act.does ?? []).find((p) => p.mode === 2)!.moves![0];
  assert.equal(mode2.move, "DESTROY");
  assert.deepEqual(mode2.count, { min: 1, max: { number: "LINK", of: { ref: "TARGET2" } } });
});

test("Salamangreat Roar (51339637): omni-negate + GY Set trigger on reincarnation Link Summon", () => {
  const [negate, reset] = effects(51339637);
  assert.equal(negate.kind, "ACTIVATE");
  assert.equal(moves(negate)[0].move, "NEGATE_ACTIVATION");

  assert.equal(reset.kind, "TRIGGER");
  assert.equal(reset.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(reset.from, ["GRAVE"]);
  assert.ok(JSON.stringify(reset.requires).includes('"SUMMON_MATERIALS"'));
  assert.equal(moves(reset)[0].move, "SET");
});

test("Salamangreat Sunlight Wolf (87871125): pointed-to zone trigger + summon name lock, and reincarnation S/T recovery", () => {
  const [addFire1, addFire2, addST] = effects(87871125);
  assert.equal(addFire1.kind, "TRIGGER");
  assert.equal(addFire1.event, "SUMMON_SUCCESS");
  assert.equal(addFire2.event, "SPSUMMON_SUCCESS");
  assert.ok(JSON.stringify(addFire1.requires).includes('"LINKED_TO_THIS"'));
  const [, lock] = moves(addFire1);
  assert.equal(lock.move, "PLAYER_EFFECT");
  assert.deepEqual(
    lock.effect!.applies!.map((a) => a.effect),
    ["CANNOT_SUMMON", "CANNOT_MSET", "CANNOT_SPECIAL_SUMMON"],
  );

  assert.equal(addST.kind, "IGNITION");
  assert.ok(JSON.stringify(addST.requires).includes("87871125"));
  assert.equal(moves(addST)[0].move, "TO_HAND");
});

test("Will of the Salamangreat (64178424): Ignition SS + send self to SS up to reincarnation Link Rating in Defense", () => {
  const [, ss1, ssMany] = effects(64178424);
  assert.equal(ss1.kind, "IGNITION");
  assert.equal(moves(ss1)[0].move, "SPECIAL_SUMMON");

  assert.equal(ssMany.kind, "IGNITION");
  assert.equal(ssMany.cost![0].move, "TO_GRAVE");
  const summon = moves(ssMany)[0];
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.deepEqual(summon.position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(summon.count, { min: 1, max: { number: "LINK", of: { ref: "TARGET" } } });
});

test("King of Beasts, Risen from the Valley of Flames (59128241): field FIRE rule + reincarnation Quick spin & ATK copy", () => {
  const [toFire, quick] = effects(59128241);
  assert.equal(toFire.kind, "CONTINUOUS");
  assert.equal(toFire.applies![0].effect, "CHANGE_ATTRIBUTE");
  assert.equal(toFire.applies![0].value, "ATTRIBUTE_FIRE");

  assert.equal(quick.kind, "QUICK");
  assert.ok(JSON.stringify(quick.requires).includes("41463181"));
  const [spin, chooseGy, setAtk] = moves(quick);
  assert.equal(spin.move, "TO_DECK");
  assert.equal(chooseGy.move, "CHOOSE");
  assert.equal(setAtk.move, "GIVE_EFFECT");
  assert.equal(setAtk.effect!.applies![0].effect, "SET_ATTACK_FINAL");
});

test("Salamangreat Bastella (5266584): hand SS + optional +/-1 Level modulation, and GY Link-3+ trigger Set Trap", () => {
  const [ss, setTrap] = effects(5266584);
  assert.equal(ss.kind, "IGNITION");
  assert.deepEqual(ss.from, ["HAND"]);
  const lvParts = (ss.does ?? []).filter((p) => p.link === "THEN");
  assert.equal(lvParts.length, 2);
  assert.equal(lvParts[0].optional, true);
  assert.equal(lvParts[0].moves![0].effect!.applies![0].value, 1);
  assert.equal(lvParts[1].moves![0].effect!.applies![0].value, -1);

  assert.equal(setTrap.kind, "TRIGGER");
  assert.equal(setTrap.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(setTrap.from, ["GRAVE"]);
  assert.equal(moves(setTrap)[0].move, "SET");
});

test("Salamangreat Gearblade (45227328): Equip SS, Deck send for Level x 300 ATK boost, and GY recycle", () => {
  const [, , summonEquip, boost, recycle] = effects(45227328);
  assert.equal(moves(summonEquip)[0].move, "SPECIAL_SUMMON");
  assert.equal(moves(summonEquip)[1].move, "EQUIP");

  assert.equal(boost.kind, "IGNITION");
  assert.equal(boost.cost![0].move, "TO_GRAVE");
  const atkMove = moves(boost)[0];
  assert.equal(atkMove.move, "GIVE_EFFECT");
  assert.deepEqual(atkMove.cards, { who: "EQUIPPED_MONSTER" });
  assert.equal(atkMove.effect!.applies![0].effect, "UPDATE_ATTACK");

  assert.equal(recycle.kind, "IGNITION");
  assert.deepEqual(recycle.from, ["GRAVE"]);
  assert.equal(moves(recycle)[0].move, "TO_DECK");
  assert.equal(moves(recycle)[1].move, "TO_HAND");
});

test("Salamangreat Markhor (79768885): summon S/T search, Link-3+ FIRE BE_MATERIAL SS, and shared FIRE-only activation lock", () => {
  const [search1, search2, matSS] = effects(79768885);
  assert.equal(search1.kind, "TRIGGER");
  assert.equal(search2.event, "SPSUMMON_SUCCESS");
  assert.equal(matSS.kind, "TRIGGER");
  assert.equal(matSS.event, "BE_MATERIAL");
  assert.ok(JSON.stringify(matSS.requires).includes('"REASON_CARD"'));
  assert.equal(moves(matSS)[0].move, "SPECIAL_SUMMON");
  // Shared FIRE-only activation-turn lock attached to every activated effect
  for (const eff of [search1, search2, matSS]) {
    assert.ok(eff.onActivation?.some((m) => m.move === "PLAYER_EFFECT" && m.oath === true));
  }
});

test("Salamangreat Shrine (19832229): opponent activated FIRE immunity, reincarnation EXTRA_LINK_MATERIAL, and hand mulligan", () => {
  const [, immune, reincarnate, mulligan] = effects(19832229);
  assert.equal(immune.kind, "CONTINUOUS");
  assert.deepEqual(immune.applies![0].requires, [
    {
      effect: {
        player: "OPPONENT",
        types: ["MONSTER"],
        activated: true,
        card: { attributes: ["FIRE"] },
      },
    },
  ]);

  assert.equal(reincarnate.kind, "CONTINUOUS");
  assert.equal(reincarnate.applies![0].effect, "EXTRA_LINK_MATERIAL");

  assert.equal(mulligan.kind, "IGNITION");
  assert.equal(moves(mulligan)[0].move, "TO_DECK");
  assert.equal(moves(mulligan)[1].move, "DRAW");
});
