// Task 071: Grammar — Reinzwurm & Ritual Deck Cards
// Verifies parsed RML for all 12 target cards (1 existing + 11 newly added in Task 064).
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
  [17535764, "Gokipole"],
  [91251637, "Javelin Beetle of the Alliance"],
  [39590415, "Reinzwurm Amurusa"],
  [57561463, "Reinzwurm Butterfly"],
  [2083229, "Reinzwurm Carcasas"],
  [10177359, "Reinzwurm Carnation"],
  [84788710, "Reinzwurm Conquest"],
  [78432667, "Reinzwurm Encounter"],
  [38478224, "Reinzwurm Gigalovendra"],
  [65866932, "Reinzwurm Giriakarma"],
  [66589510, "Reinzwurm Luvian"],
  [83566162, "Reinzwurm Practice"],
];

test("all 12 Reinzwurm & Ritual target cards read completely with 0 ambiguities", () => {
  for (const [code, name] of TARGET_CARDS) {
    const parsed = card(code);
    assert.equal(parsed.name, name, `${code}`);
  }
});

test("Gokipole (17535764): search Level 4 Insect, conditional Special Summon if Normal Monster, destroy monster with >= ATK", () => {
  const [trig] = effects(17535764);
  assert.equal(trig.kind, "TRIGGER");
  assert.equal(trig.event, "TO_GRAVE");
  assert.equal(trig.eventOf, "SELF");
  assert.equal(trig.does?.length, 3);
  const [search, ss, destroy] = trig.does!;
  assert.equal(search.moves?.[0].move, "TO_HAND");
  assert.equal(ss.link, "THEN");
  assert.equal(ss.optional, true);
  assert.deepEqual(ss.requires, [
    { atLeast: 1, of: { among: { cards: { moved: "TO_HAND", by: "OWN" }, card: { types: ["NORMAL"] } } } },
  ]);
  assert.equal(ss.moves?.[0].move, "SPECIAL_SUMMON");
  assert.deepEqual(ss.moves?.[0].cards, { ref: "CHOSEN1" });
  assert.equal(destroy.link, "THEN");
  assert.equal(destroy.optional, true);
  assert.equal(destroy.moves?.[0].move, "DESTROY");
  assert.deepEqual(destroy.moves?.[0].card?.numbers, {
    ATTACK: { min: { number: "ATTACK", of: { ref: "CHOSEN1" } } },
  });
});

test("Javelin Beetle of the Alliance (91251637): hand Quick Ritual Summon & column destroy + 600 ATK", () => {
  const [ritual, destroy] = effects(91251637);
  assert.equal(ritual.kind, "QUICK");
  assert.deepEqual(ritual.from, ["HAND"]);
  assert.equal(ritual.limit?.per, "DUEL");
  assert.equal(moves(ritual)[0].move, "RITUAL_SUMMON");
  assert.equal(destroy.kind, "TRIGGER");
  assert.equal(destroy.event, "SPSUMMON_SUCCESS");
  assert.equal(destroy.targets, true);
  assert.deepEqual(
    destroy.does?.map((p) => [p.link, p.moves?.map((m) => m.move)]),
    [
      [undefined, ["DESTROY"]],
      ["AND_IF_YOU_DO", ["GIVE_EFFECT"]],
    ],
  );
});

test("Reinzwurm Amurusa (39590415), Carcasas (2083229), Luvian (66589510): Ritual Summon by Tributing and/or shuffling GY Insect/Dragon", () => {
  for (const code of [39590415, 2083229, 66589510]) {
    const [onRitual, onGy] = effects(code);
    assert.equal(onRitual.kind, "TRIGGER", `${code} e1`);
    assert.equal(onRitual.event, "SPSUMMON_SUCCESS", `${code} e1`);
    assert.equal(onGy.kind, "TRIGGER", `${code} e2`);
    assert.equal(onGy.event, "TO_GRAVE", `${code} e2`);
    const [rit] = moves(onGy);
    assert.equal(rit.move, "RITUAL_SUMMON", `${code} e2`);
    assert.deepEqual(rit.card, { races: ["INSECT"], types: ["RITUAL"], allTypes: ["MONSTER"] });
    assert.equal(rit.levels, "AT_LEAST");
    assert.deepEqual(rit.extraMaterials, [
      {
        to: { all: { from: { own: ["GRAVE"] }, card: { races: ["INSECT", "DRAGON"], types: ["MONSTER"] } } },
        materialMove: "TO_DECK",
      },
    ]);
  }
});

test("Reinzwurm Butterfly (57561463): send 2 including Insect + 2-turn Insect lock, GY banish permanent +800 ATK/DEF", () => {
  const [act, gy] = effects(57561463);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.does?.length, 2);
  const [send] = act.does![0].moves!;
  assert.equal(send.move, "TO_GRAVE");
  assert.deepEqual(send.count, { min: 2, max: 2 });
  assert.deepEqual(send.pickRequires, [
    { atLeast: 1, of: { among: { cards: { ref: "CHOSEN1" }, card: { races: ["INSECT"], types: ["MONSTER"] } } } },
  ]);
  const [lock] = act.does![1].moves!;
  assert.equal(lock.move, "PLAYER_EFFECT");
  assert.deepEqual(lock.until, ["END_PHASE"]);
  assert.equal(lock.times, 2);
  assert.equal(lock.effect?.applies?.[0].effect, "CANNOT_SPECIAL_SUMMON");
  assert.deepEqual(lock.effect?.applies?.[0].cards, { none: [{ races: ["INSECT"] }] });

  assert.equal(gy.kind, "TRIGGER");
  assert.deepEqual(gy.from, ["GRAVE"]);
  assert.equal(gy.cost?.[0].move, "BANISH");
  const [buff] = moves(gy);
  assert.equal(buff.move, "GIVE_EFFECT");
  assert.equal(buff.pick, "ALL");
  assert.deepEqual(buff.until, ["LEAVES_FIELD_OR_FLIPS"]);
  assert.deepEqual(buff.effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: 800 },
    { effect: "UPDATE_DEFENSE", to: "THIS_CARD", value: 800 },
  ]);
});

test("Reinzwurm Carnation (10177359): CANNOT_DISEFFECT under OR condition & search same original Level, different original name", () => {
  const [act, cont, search] = effects(10177359);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(cont.kind, "CONTINUOUS");
  assert.deepEqual(cont.from, ["FZONE"]);
  assert.deepEqual(cont.applies, [
    {
      effect: "CANNOT_DISEFFECT",
      to: "DUEL",
      requires: [{ effect: { player: "OWN", types: ["MONSTER"], card: { archetypes: [0x1f3] } } }],
    },
  ]);
  assert.equal(cont.requires?.length, 1);
  assert.ok("any" in cont.requires![0] && cont.requires![0].any?.length === 2);

  assert.equal(search.kind, "IGNITION");
  assert.equal(search.cost?.[0].move, "TO_GRAVE");
  const [add] = moves(search);
  assert.equal(add.move, "TO_HAND");
  assert.deepEqual(add.card?.races, ["INSECT"]);
  assert.deepEqual(add.card?.none, [{ relations: [{ property: "ORIGINAL_LEVEL", differsFrom: { ref: "CHOSEN1" } }] }]);
  assert.deepEqual(add.card?.relations, [{ property: "ORIGINAL_NAME", differsFrom: { ref: "CHOSEN1" } }]);
});

test("Reinzwurm Conquest (84788710): multi-Ritual Summon shuffling Insect/Dragon from GY(s) & GY recovery", () => {
  const [act, recover] = effects(84788710);
  assert.equal(act.kind, "ACTIVATE");
  const [rit] = moves(act);
  assert.equal(rit.move, "RITUAL_SUMMON");
  assert.deepEqual(rit.count, { min: 1, max: 99 });
  assert.equal(rit.materialMove, "TO_DECK");
  assert.equal(rit.levels, "AT_LEAST");
  assert.deepEqual(rit.to, {
    all: {
      from: { own: ["GRAVE"], opponent: ["GRAVE"] },
      card: { races: ["INSECT", "DRAGON"], types: ["MONSTER"] },
    },
  });
  assert.equal(recover.kind, "IGNITION");
  assert.deepEqual(recover.from, ["GRAVE"]);
  assert.equal(recover.cost?.[0].move, "TO_GRAVE");
  assert.equal(moves(recover)[0].move, "TO_HAND");
});

test("Reinzwurm Encounter (78432667): Counter Trap negate + optional search & send, GY destruction replacement", () => {
  const [negate, replace] = effects(78432667);
  assert.equal(negate.kind, "ACTIVATE");
  assert.equal(negate.event, "CHAINING");
  assert.deepEqual(
    negate.does?.map((p) => [p.link, p.optional, p.moves?.map((m) => m.move)]),
    [
      [undefined, false, ["NEGATE_ACTIVATION"]],
      ["THEN", true, ["TO_HAND"]],
      ["AND_IF_YOU_DO", false, ["TO_GRAVE"]],
    ],
  );
  assert.equal(replace.kind, "AUTO");
  assert.equal(replace.event, "DESTROY_REPLACE");
  assert.deepEqual(replace.from, ["GRAVE"]);
  assert.equal(moves(replace)[0].move, "TO_DECK");
});

test("Reinzwurm Gigalovendra (38478224): send 2 including this card, compound trigger, GY Ignition with WATER Reinzwurm", () => {
  const [quick, trig, gy] = effects(38478224);
  assert.equal(quick.kind, "QUICK");
  assert.deepEqual(quick.from, ["HAND"]);
  assert.equal(quick.cost?.[0].move, "TO_GRAVE");
  assert.deepEqual(quick.cost?.[0].count, { min: 2, max: 2 });
  assert.deepEqual(quick.cost?.[0].pickRequires, [
    { contains: { group: { ref: "CHOSEN1" }, card: { who: "THIS_CARD" } } },
  ]);
  assert.equal(moves(quick)[0].move, "TO_HAND");

  assert.equal(trig.kind, "TRIGGER");
  assert.equal(trig.event, "SPSUMMON_SUCCESS");
  assert.equal(trig.eventOf, "ANY");
  assert.ok(trig.requires?.[0] && "any" in trig.requires[0] && trig.requires[0].any?.length === 2);
  assert.equal(moves(trig)[0].move, "TO_DECK");

  assert.equal(gy.kind, "IGNITION");
  assert.deepEqual(gy.from, ["GRAVE"]);
  assert.deepEqual(gy.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["GRAVE"] },
          card: { attributes: ["WATER"], archetypes: [0x1f3], types: ["MONSTER"], states: ["NOT_SELF"] },
          targetable: false,
        },
      },
    },
  ]);
});

test("Reinzwurm Giriakarma (65866932): negate field/GY monster, shuffle 1 each from opp field & GY, double ATK if Dragon chosen, GY Ignition", () => {
  const [negate, gy] = effects(65866932);
  assert.equal(negate.kind, "QUICK");
  assert.equal(negate.event, "CHAINING");
  assert.equal(negate.does?.length, 3);
  const [negPart, shufPart, atkPart] = negate.does!;
  assert.equal(negPart.moves?.[0].move, "NEGATE_ACTIVATION");
  assert.equal(shufPart.link, "THEN");
  assert.equal(shufPart.optional, true);
  assert.equal(shufPart.moves?.[0].move, "TO_DECK");
  assert.deepEqual(shufPart.moves?.[0].count, { min: 2, max: 2 });
  assert.deepEqual(shufPart.moves?.[0].from, { opponent: ["MZONE", "GRAVE"] });
  assert.equal(shufPart.moves?.[0].pickRequires?.length, 1);
  assert.equal(atkPart.link, "AND");
  assert.deepEqual(atkPart.requires, [
    { atLeast: 1, of: { among: { cards: { ref: "CHOSEN1" }, card: { races: ["DRAGON"], types: ["MONSTER"] } } } },
  ]);
  assert.equal(atkPart.moves?.[0].move, "GIVE_EFFECT");
  assert.deepEqual(atkPart.moves?.[0].effect?.applies, [
    {
      effect: "SET_ATTACK_FINAL",
      to: "THIS_CARD",
      value: { fixed: { multiply: [{ number: "ATTACK", of: { who: "THIS_CARD" } }, 2] } },
    },
  ]);

  assert.equal(gy.kind, "IGNITION");
  assert.deepEqual(gy.from, ["GRAVE"]);
  assert.deepEqual(gy.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["GRAVE"] },
          card: { attributes: ["LIGHT"], archetypes: [0x1f3], types: ["MONSTER"], states: ["NOT_SELF"] },
          targetable: false,
        },
      },
    },
  ]);
});

test("Reinzwurm Practice (83566162): search 2 Reinzwurm, send 1, conditional GY Insect add, GY banish place Field Spell", () => {
  const [act, place] = effects(83566162);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.does?.length, 3);
  assert.equal(place.kind, "TRIGGER");
  assert.deepEqual(place.from, ["GRAVE"]);
  assert.equal(place.cost?.[0].move, "BANISH");
  assert.equal(moves(place)[0].move, "PLACE");
});
