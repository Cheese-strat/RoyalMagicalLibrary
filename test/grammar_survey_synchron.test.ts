// Survey slice 025: Synchron, Stardust, Elfnote & Synchro toolbox. Quick Synchro Summon immediately after resolution,
// Level modulation (Accel Synchron, Cupid Pitch, F.A. Dawn Dragster), Tribute-to-negate + End Phase revival rider
// (Stardust Dragon), Synchro substitute & protection (Starjunk Synchron), and Synchro Emergency / Centur-Ion Legatia.
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, val) => (key === "$ruled" ? undefined : val)));

const card = (code: number) => untagged(konamiReader(library, code, "test"));
const movesOf = (schema: EffectSchema): Move[] => schema.does?.flatMap((part) => part.moves ?? []) ?? [];

test("all 13 PSCT Synchron / Stardust / Elfnote / Synchro toolbox cards read cleanly", () => {
  for (const code of [
    30983281, // Accel Synchro Stardust Dragon
    37675907, // Accel Synchron
    73580471, // Black Rose Dragon
    15982593, // Centur-Ion Legatia
    63436931, // Crimson Dragon
    50954680, // Crystal Wing Synchro Dragon
    21915012, // Cupid Pitch
    59581480, // Elfnote Tinia
    33158448, // F.A. Dawn Dragster
    1980574, // Hop Ear Squadron
    44508094, // Stardust Dragon
    13021682, // Starjunk Synchron
    49415281, // Synchro Emergency
  ]) {
    assert.doesNotThrow(() => card(code), String(code));
  }
});

test("Accel Synchro Stardust Dragon (30983281): Quick Synchro Summon + immunity rider on both Summoned monsters", () => {
  const quick = card(30983281).effects!.find((e: EffectSchema) => e.kind === "QUICK")!;
  const [sp, syn, imm] = movesOf(quick);
  assert.equal(sp.move, "SPECIAL_SUMMON");
  assert.deepEqual(sp.summonType, ["SYNCHRO"]);
  assert.equal(syn.move, "SYNCHRO_SUMMON");
  assert.deepEqual(syn.to, { all: { from: { own: ["MZONE"] }, card: { types: ["MONSTER"] } } });
  assert.equal(imm.move, "GIVE_EFFECT");
  assert.deepEqual(imm.cards, { cards: [{ moved: "SPECIAL_SUMMON" }, { moved: "SYNCHRO_SUMMON" }] });
  assert.deepEqual(imm.effect!.applies, [
    { effect: "IMMUNE_EFFECT", requires: [{ effect: { player: "OPPONENT", activated: true } }], to: "THIS_CARD" },
  ]);
});

test("Accel Synchron (37675907): two-mode Level modulation, Quick Synchro using itself, and Synchro Summon limit", () => {
  const [lv, quick, limit] = card(37675907).effects!;
  assert.deepEqual(lv.modes, [
    { mode: 1, chosenOn: "ACTIVATION" },
    { mode: 2, chosenOn: "ACTIVATION" },
  ]);
  const [up, down] = movesOf(lv);
  assert.deepEqual(up.effect!.applies![0].value, { fixed: { number: "LEVEL", of: { ref: "CHOSEN1" } } });
  assert.deepEqual(down.effect!.applies![0].value, { fixed: { subtract: [0, { number: "LEVEL", of: { ref: "CHOSEN1" } }] } });

  assert.equal(quick.kind, "QUICK");
  assert.deepEqual(movesOf(quick)[0].to, { who: "THIS_CARD" });

  assert.equal(limit.kind, "CONDITION");
  assert.equal(limit.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(limit.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  assert.deepEqual(movesOf(limit)[0].effect!.applies![0], {
    effect: "CANNOT_SPECIAL_SUMMON",
    to: { players: "OWN" },
    cards: { names: [37675907] },
    requires: [{ summonType: ["SYNCHRO"] }],
  });
});

test("Black Rose Dragon (73580471): change target to face-up Attack Position and set ATK to 0 until End Phase", () => {
  const ign = card(73580471).effects!.find((e: EffectSchema) => e.kind === "IGNITION")!;
  const [pos, atk] = movesOf(ign);
  assert.equal(pos.move, "CHANGE_POSITION");
  assert.deepEqual(pos.position, ["FACEUP_ATTACK"]);
  assert.equal(atk.move, "GIVE_EFFECT");
  assert.deepEqual(atk.cards, { ref: "TARGET" });
  assert.deepEqual(atk.effect!.applies, [{ effect: "SET_ATTACK_FINAL", to: "THIS_CARD", value: 0 }]);
  assert.deepEqual(atk.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
});

test("Centur-Ion Legatia (15982593): 2000-or-less ATK battle protection + destroy highest ATK opponent monster", () => {
  const [protect, onSummon] = card(15982593).effects!;
  assert.equal(protect.kind, "CONTINUOUS");
  assert.deepEqual(protect.applies![0].cards, {
    numbers: { ATTACK: { max: 2000 } },
    states: ["FACEUP"],
  });
  const destroy = movesOf(onSummon).find((m) => m.move === "DESTROY")!;
  assert.deepEqual(destroy.card!.among, [
    {
      who: "HIGHEST",
      of: { all: { from: { opponent: ["MZONE"] }, card: { states: ["FACEUP"] } } },
      by: "ATTACK",
    },
  ]);
});

test("Crimson Dragon (63436931): Special Summon Dragon Synchro with same Level as targeted monster", () => {
  const quick = card(63436931).effects!.find((e: EffectSchema) => e.kind === "QUICK")!;
  const summon = movesOf(quick).find((m) => m.move === "SPECIAL_SUMMON")!;
  assert.deepEqual(summon.summonType, ["SYNCHRO"]);
  assert.deepEqual(summon.card!.none, [{ relations: [{ property: "LEVEL", differsFrom: { ref: "TARGET" } }] }]);
});

test("Crystal Wing Synchro Dragon (50954680): negate another monster's effect + gain battling Level 5+ ATK during damage calc", () => {
  const [negate, battle] = card(50954680).effects!;
  assert.equal(negate.kind, "QUICK");
  assert.deepEqual(negate.requires, [
    { chainLink: { types: ["MONSTER"] } },
    { not: { same: [{ who: "CHAIN_LINK_CARD" }, { who: "THIS_CARD" }] } },
  ]);
  const gain1 = movesOf(negate).find((m) => m.move === "GIVE_EFFECT")!;
  assert.deepEqual(gain1.effect!.applies![0].value, { fixed: { number: "BASE_ATTACK", of: { who: "EVENT_CARDS" } } });

  assert.equal(battle.kind, "TRIGGER");
  assert.equal(battle.event, "PRE_DAMAGE_CALCULATE");
  const [gain2] = movesOf(battle);
  assert.deepEqual(gain2.until, ["DAMAGE_CAL"]);
  assert.deepEqual(gain2.effect!.applies![0].value, {
    fixed: { number: "ATTACK", of: { who: "OPPONENT_BATTLING_MONSTER" } },
  });
});

test("Cupid Pitch (21915012): resolution-chosen Level modulation, unambiguous ATK gain, and BE_MATERIAL REASON_CARD burn", () => {
  const [lv, atk, mat] = card(21915012).effects!;
  assert.deepEqual(lv.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
  ]);
  assert.deepEqual(movesOf(lv)[0].effect!.applies![0].value, {
    fixed: { number: "LEVEL", of: { who: "SUMMON_MATERIALS", of: { who: "THIS_CARD" }, role: "TUNER" } },
  });

  assert.equal(atk.kind, "CONTINUOUS");
  assert.deepEqual(atk.applies![0].value, {
    value: { multiply: [{ number: "LEVEL", of: { who: "AFFECTED_CARD" } }, 400] },
  });

  assert.equal(mat.event, "BE_MATERIAL");
  const burn = movesOf(mat).find((m) => m.move === "DAMAGE")!;
  assert.deepEqual(burn.amount, { multiply: [{ number: "LEVEL", of: { who: "REASON_CARD" } }, 100] });
});

test('F.A. Dawn Dragster (33158448): Level-scaled ATK, piercing, and "Each time ... (even during the Damage Step):"', () => {
  const [atk, pierce, trigger] = card(33158448).effects!;
  assert.equal(atk.kind, "CONTINUOUS");
  assert.deepEqual(atk.applies![0].value, {
    value: { multiply: [{ number: "LEVEL", of: { who: "AFFECTED_CARD" } }, 300] },
  });
  assert.equal(pierce.applies![0].effect, "PIERCE");
  assert.equal(trigger.kind, "TRIGGER");
  assert.equal(trigger.event, "CHAINING");
  assert.ok(trigger.flags!.includes("DELAY") && trigger.flags!.includes("DAMAGE_STEP"));
});

test("Hop Ear Squadron (1980574): Quick Synchro Summon using only this card and that target", () => {
  const [quick] = card(1980574).effects!;
  const syn = movesOf(quick).find((m) => m.move === "SYNCHRO_SUMMON")!;
  assert.deepEqual(syn.to, { cards: [{ who: "THIS_CARD" }, { ref: "TARGET" }] });
});

test("Stardust Dragon (44508094): negate destroy-on-field activation + declarative End Phase revival rider", () => {
  const [quick] = card(44508094).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.deepEqual(quick.requires, [
    { chainLink: { declaredCards: { category: ["DESTROY"], count: 1, card: { places: ["ONFIELD"] } } } },
  ]);
  const reviveRider = movesOf(quick).find((m) => m.move === "GIVE_EFFECT")!;
  assert.deepEqual(reviveRider.cards, { who: "THIS_CARD" });
  assert.equal(reviveRider.effect!.kind, "TRIGGER");
  assert.equal(reviveRider.effect!.event, "PHASE_END");
  assert.equal(movesOf(reviveRider.effect!)[0].move, "SPECIAL_SUMMON");
});

test('Starjunk Synchron (13021682): SYNCHRO_SUBSTITUTE CONDITION, comma-less "but negate its effects", and Junk Warrior protection', () => {
  const [sub, hand, gy] = card(13021682).effects!;
  assert.equal(sub.kind, "CONDITION");
  assert.deepEqual(sub.applies, [{ effect: "SYNCHRO_SUBSTITUTE", to: "THIS_CARD", cards: { archetypes: [0x1017], types: ["TUNER"] } }]);
  assert.ok(movesOf(hand).some((m) => m.move === "GIVE_EFFECT" && m.effect!.applies!.some((a) => a.effect === "DISABLE")));
  assert.deepEqual(movesOf(gy)[0].effect!.applies![0], {
    effect: "INDESTRUCTABLE_EFFECT",
    to: { places: { own: ["ONFIELD"] } },
    cards: { names: [60800381], states: ["FACEUP"] },
    value: 1,
    requires: [{ effect: { player: "OPPONENT" } }],
  });
});

test("Synchro Emergency (49415281): TRAP_ACT_IN_HAND CONDITION, parenthesized (but negate its effects), and 2-turn lock rider", () => {
  const [inHand, activate, gy] = card(49415281).effects!;
  assert.equal(inHand.kind, "CONDITION");
  assert.deepEqual(inHand.applies, [{ effect: "TRAP_ACT_IN_HAND", to: "THIS_CARD" }]);
  const lock = movesOf(activate).find((m) => m.move === "PLAYER_EFFECT")!;
  assert.equal(lock.times, 2);
  assert.deepEqual(lock.until, ["END_PHASE"]);
  assert.equal(gy.kind, "QUICK");
  assert.equal(movesOf(gy)[0].move, "SYNCHRO_SUMMON");
});

test("Majestic Star Dragon (7841112) remains intentionally stopped (pre-Series-10 Graveyard + MajesticCopy)", () => {
  assert.throws(() => card(7841112));
});
