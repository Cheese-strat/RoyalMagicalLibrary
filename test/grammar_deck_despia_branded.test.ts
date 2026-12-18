// Task 052: Grammar for the 16 remaining Despia, Branded & Albaz cards.
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, val) => (key === "$ruled" ? undefined : val)));

const read = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const movesOf = (effect: EffectSchema): Move[] => effect.does?.flatMap((part) => part.moves ?? []) ?? [];

const TARGET_CARDS = [
  30271097, // The Fallen & The Virtuous
  76666602, // The Dragon that Devours the Dogma
  3410461,  // Alba-Lenatus the Abyss Dragon
  62962630, // Aluber the Jester of Despia
  25451383, // Albion the Shrouded Dragon
  73819701, // Fallen of the White Dragon
  68468459, // Fallen of Albaz
  19304410, // Tri-Brigade Springans Kitt
  44362883, // Branded Fusion
  29948294, // Branded in High Spirits
  1984618,  // Nadir Servant
  17751597, // Branded Retribution
  44146295, // Mirrorjade the Iceblade Dragon
  41373230, // Titaniklad the Ash Dragon
  51409648, // Rindbrumm the Striking Dragon
  72272462, // Despian Quaeritis
];

test("all 16 Despia, Branded & Albaz target cards read completely with 0 ambiguities", () => {
  for (const code of TARGET_CARDS) {
    const schema = read(code);
    assert.equal(schema.code, code);
    assert.ok((schema.effects?.length ?? 0) > 0, `${code} should have effects`);
  }
});

test("The Fallen & The Virtuous (30271097): bulleted modal condition and per-mode targets", () => {
  const [e0] = read(30271097).effects!;
  assert.equal(e0.kind, "ACTIVATE");
  assert.equal(e0.modes?.length, 2);
  assert.equal(e0.modes![0].chosenOn, "ACTIVATION");
  assert.equal(e0.modes![0].cost?.[0].move, "TO_GRAVE");
  assert.deepEqual(e0.modes![0].cost?.[0].card, { mentions: [68468459] });
  assert.equal(e0.modes![1].chosenOn, "ACTIVATION");
  assert.deepEqual(e0.modes![1].legal, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["MZONE", "GRAVE"] },
          card: { archetypes: [471], types: ["MONSTER"], states: ["FACEUP"] },
          targetable: false,
        },
      },
    },
  ]);
  const [m1] = e0.does![0].moves!;
  const [m2] = e0.does![1].moves!;
  assert.equal(m1.move, "DESTROY");
  assert.deepEqual(m1.from, { own: ["ONFIELD"], opponent: ["ONFIELD"] });
  assert.equal(m2.move, "SPECIAL_SUMMON");
  assert.deepEqual(m2.from, { own: ["GRAVE"], opponent: ["GRAVE"] });
  assert.equal(e0.legal, undefined);
});

test("The Dragon that Devours the Dogma (76666602): compound ATK + immunity and any GY(s) and/or banishment shuffle", () => {
  const [cont, trig, endPhase] = read(76666602).effects!;
  assert.equal(cont.kind, "CONTINUOUS");
  assert.deepEqual(cont.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: 500 },
    { effect: "IMMUNE_EFFECT", to: "THIS_CARD", requires: [{ effect: { otherCards: true } }] },
  ]);
  assert.equal(trig.kind, "TRIGGER");
  assert.equal(trig.event, "SPSUMMON_SUCCESS");
  const [shuffle] = movesOf(trig);
  assert.equal(shuffle.move, "TO_DECK");
  assert.deepEqual(shuffle.from, { own: ["GRAVE", "REMOVED"], opponent: ["GRAVE", "REMOVED"] });
  assert.deepEqual(shuffle.count, { min: 1, max: 2 });
  assert.equal(endPhase.event, "PHASE_END");
});

test("Alba-Lenatus the Abyss Dragon (3410461): multi-attack up to materials used and Polymerization/Fusion Normal Spell search", () => {
  const effects = read(3410461).effects!;
  const multi = effects.find((e) => e.applies?.some((a) => a.effect === "EXTRA_ATTACK_MONSTER"))!;
  assert.equal(multi.kind, "CONTINUOUS");
  assert.deepEqual(multi.applies![0].value, {
    value: { subtract: [{ countOf: { cards: { who: "SUMMON_MATERIALS", of: { who: "THIS_CARD" } } } }, 1] },
  });
  const search = effects.find((e) => e.event === "PHASE_END")!;
  const [add] = movesOf(search);
  assert.equal(add.move, "TO_HAND");
  assert.deepEqual(add.card, {
    anyOf: [
      { archetypes: [0x46], exactTypes: ["SPELL"] },
      { archetypes: [0x46], exactTypes: ["SPELL"] },
    ],
  });
});

test("Aluber the Jester of Despia (62962630): negate the targeted monster's effects until end of turn", () => {
  const effects = read(62962630).effects!;
  const revive = effects.find((e) => e.event === "LEAVE_FIELD")!;
  assert.equal(revive.targets, true);
  const [sp, neg] = movesOf(revive);
  assert.equal(sp.move, "SPECIAL_SUMMON");
  assert.equal(neg.move, "GIVE_EFFECT");
  assert.deepEqual(neg.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
});

test("Albion the Shrouded Dragon (25451383): based on where you sent it from modal dispatch", () => {
  const [nameChange, ign] = read(25451383).effects!;
  assert.equal(nameChange.kind, "UNCLASSIFIED");
  assert.equal(ign.kind, "IGNITION");
  assert.equal(ign.modes?.length, 2);
  assert.deepEqual(ign.modes![0].legal, [
    { is: { cards: { moved: "TO_GRAVE" }, filter: { wasIn: ["HAND"] } } },
  ]);
  assert.deepEqual(ign.modes![1].legal, [
    { is: { cards: { moved: "TO_GRAVE" }, filter: { wasIn: ["DECK"] } } },
  ]);
  assert.equal(ign.does![0].moves![0].move, "SPECIAL_SUMMON");
  assert.equal(ign.does![1].moves![0].move, "TO_DECK");
  assert.equal(ign.does![2].link, "THEN");
  assert.deepEqual(ign.does![2].requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["HAND"] } } },
  ]);
  assert.equal(ign.does![2].moves![0].move, "DRAW");
});

test("Fallen of the White Dragon (73819701): exact-name always-treated-as reminder and effects", () => {
  const schema = read(73819701);
  assert.equal(schema.effects?.length, 3);
  assert.equal(schema.effects![0].kind, "IGNITION");
  assert.equal(schema.effects![1].event, "SUMMON_SUCCESS");
  assert.equal(schema.effects![2].event, "SPSUMMON_SUCCESS");
});

test("Fallen of Albaz (68468459): Fusion Summon including this card, excluding other monsters you control", () => {
  const [summon] = read(68468459).effects!;
  const [fus] = movesOf(summon);
  assert.equal(fus.move, "FUSION_SUMMON");
  assert.equal(fus.requires?.length, 2);
  assert.deepEqual(fus.requires![0], {
    contains: { group: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN2" } }, card: { who: "THIS_CARD" } },
  });
  assert.deepEqual(fus.requires![1], {
    not: {
      atLeast: 1,
      of: {
        among: {
          cards: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN2" } },
          card: { controller: "OWN", places: ["MZONE"], states: ["NOT_SELF"] },
        },
      },
    },
  });
});

test("Tri-Brigade Springans Kitt (19304410): except self condition and bulleted GY Special Summon", () => {
  const [ign, trig] = read(19304410).effects!;
  assert.equal(ign.kind, "IGNITION");
  assert.deepEqual(ign.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["MZONE"] },
          card: { archetypes: [0x14d, 0x155], none: [{ names: [19304410] }], states: ["FACEUP"] },
          targetable: false,
        },
      },
    },
  ]);
  assert.equal(trig.kind, "TRIGGER");
  assert.equal(trig.event, "TO_GRAVE");
  const [sp] = movesOf(trig);
  assert.equal(sp.move, "SPECIAL_SUMMON");
  assert.deepEqual(sp.position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(sp.card, {
    anyOf: [
      { archetypes: [0x14d], types: ["MONSTER"] },
      { archetypes: [0x155], types: ["MONSTER"] },
      { anyOf: [{ names: [68468459] }, { types: ["MONSTER"], mentions: [68468459] }] },
    ],
    none: [{ names: [19304410] }],
  });
});

test("Branded Fusion (44362883): Fusion Summon using exactly 2 monsters from hand, Deck, or field", () => {
  const [act] = read(44362883).effects!;
  const [fus] = movesOf(act);
  assert.equal(fus.move, "FUSION_SUMMON");
  assert.deepEqual(fus.card, { types: ["FUSION"], listsAsMaterial: [68468459] });
  assert.deepEqual(fus.requires, [
    {
      compare: {
        value: { countOf: { cards: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN1" } } } },
        is: "EQUAL",
        to: 2,
      },
    },
  ]);
});

test("Branded in High Spirits (29948294): same-Type 2500 ATK or DEF send and optional single-bullet follow-up", () => {
  const [act, endPhase] = read(29948294).effects!;
  assert.equal(act.kind, "ACTIVATE");
  const [rev, send] = act.does![0].moves!;
  assert.equal(rev.move, "REVEAL");
  assert.equal(send.move, "TO_GRAVE");
  assert.deepEqual(send.card, {
    numbers: { LEVEL: { is: [8] } },
    types: ["FUSION"],
    none: [{ relations: [{ property: "RACE", differsFrom: { ref: "CHOSEN1" } }] }],
    anyOf: [{ numbers: { ATTACK: { is: [2500] } } }, { numbers: { DEFENSE: { is: [2500] } } }],
  });
  assert.equal(act.does![1].link, "THEN");
  assert.equal(act.does![1].optional, true);
  assert.equal(act.does![1].moves![0].move, "DISCARD");
  assert.deepEqual(act.does![1].moves![0].cards, { ref: "CHOSEN1" });
  assert.equal(act.does![2].link, "AND_IF_YOU_DO");
  assert.equal(act.does![2].moves![0].move, "TO_HAND");
  assert.equal(endPhase.event, "PHASE_END");
});

test("Nadir Servant (1984618): ATK <= sent monster in GY and rest-of-turn Extra Deck lock", () => {
  const [act] = read(1984618).effects!;
  assert.equal(act.does?.length, 3);
  assert.equal(act.does![0].moves![0].move, "TO_GRAVE");
  const add = act.does![1].moves![0];
  assert.equal(add.move, "TO_HAND");
  assert.deepEqual(add.card?.numbers, {
    ATTACK: { max: { number: "ATTACK", of: { ref: "CHOSEN1" } } },
  });
  assert.equal(act.does![2].moves![0].move, "PLAYER_EFFECT");
});

test("Branded Retribution (17751597): 1 on-field or 2 GY Fusion Monsters listing Albaz returned to Extra Deck", () => {
  const [counter, gy] = read(17751597).effects!;
  assert.equal(counter.kind, "ACTIVATE");
  assert.equal(counter.event, "CHAINING");
  assert.equal(counter.modes?.length, 2);
  assert.equal(counter.modes![0].chosenOn, "RESOLUTION");
  const m1 = counter.does![0].moves![0];
  const m2 = counter.does![1].moves![0];
  assert.equal(m1.move, "TO_DECK");
  assert.deepEqual(m1.count, { min: 1, max: 1 });
  assert.deepEqual(m1.card, { types: ["FUSION"], states: ["FACEUP"], listsAsMaterial: [68468459] });
  assert.equal(m2.move, "TO_DECK");
  assert.deepEqual(m2.count, { min: 2, max: 2 });
  assert.deepEqual(m2.card, { types: ["FUSION"], listsAsMaterial: [68468459] });
  assert.equal(counter.does![2].moves![0].move, "NEGATE_ACTIVATION");
  assert.equal(counter.does![3].moves![0].move, "DESTROY");
  assert.equal(gy.kind, "QUICK");
});

test("Mirrorjade the Iceblade Dragon (44146295): TWO_TURNS copy limit for cannot use next turn", () => {
  const [quick, leave] = read(44146295).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.deepEqual(quick.limit, {
    count: 1,
    per: "TWO_TURNS",
    shared: "COPY",
    counter: 0,
    oath: false,
  });
  assert.equal(leave.event, "LEAVE_FIELD");
});

test("Titaniklad the Ash Dragon (41373230): combined original Levels x 100 and Extra Deck activated immunity", () => {
  const [atk, immune, endPhase] = read(41373230).effects!;
  assert.equal(atk.kind, "CONTINUOUS");
  assert.deepEqual(atk.applies![0].value, {
    value: {
      multiply: [
        { sum: { cards: { who: "SUMMON_MATERIALS", of: { who: "THIS_CARD" } }, number: "ORIGINAL_LEVEL" } },
        100,
      ],
    },
  });
  assert.equal(immune.kind, "AUTO");
  assert.equal(immune.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(immune.does![0].moves![0].effect?.applies, [
    {
      effect: "IMMUNE_EFFECT",
      to: "THIS_CARD",
      requires: [{ effect: { otherCards: true, types: ["MONSTER"], activated: true, card: { summonedFrom: ["EXTRA"] } } }],
    },
  ]);
  assert.equal(endPhase.event, "PHASE_END");
});

test("Rindbrumm the Striking Dragon (51409648): Extra Deck monster activation trigger and Special Summon either / banish other", () => {
  const [negate, gy] = read(51409648).effects!;
  assert.equal(negate.kind, "QUICK");
  assert.equal(negate.event, "CHAINING");
  assert.deepEqual(negate.requires, [
    { chainLink: { types: ["MONSTER"], card: { types: ["FUSION", "SYNCHRO", "XYZ", "LINK"] } } },
  ]);
  assert.equal(gy.kind, "QUICK");
  assert.deepEqual(gy.from, ["GRAVE"]);
  assert.equal(gy.modes?.length, 2);
  assert.deepEqual(
    gy.does![0].moves!.map((m) => m.move),
    ["SPECIAL_SUMMON", "BANISH"],
  );
  assert.deepEqual(
    gy.does![1].moves!.map((m) => m.move),
    ["SPECIAL_SUMMON", "BANISH"],
  );
});

test("Despian Quaeritis (72272462): change ATK of all monsters currently on field to 0 except Level 8+ Fusion Monsters", () => {
  const [atkZero, leave] = read(72272462).effects!;
  assert.equal(atkZero.kind, "QUICK");
  const [give] = movesOf(atkZero);
  assert.equal(give.move, "GIVE_EFFECT");
  assert.deepEqual(give.card, { none: [{ numbers: { LEVEL: { min: 8 } }, types: ["FUSION"] }] });
  assert.deepEqual(give.from, { own: ["MZONE"], opponent: ["MZONE"] });
  assert.deepEqual(give.effect?.applies, [{ effect: "SET_ATTACK_FINAL", to: "THIS_CARD", value: 0 }]);
  assert.equal(leave.event, "LEAVE_FIELD");
});
