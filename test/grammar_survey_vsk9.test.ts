// Task 020: Vanquish Soul & K9 (VSK9) survey deck slice (21 cards).
// Covers Vanquish Soul's Attribute-reveal modal Quick Effects (per-mode REVEAL costs + shared per-Chain alsoLimit),
// SAME_COLUMN, HIGHEST/LOWEST ATK/DEF picks & battle-target lock, attached-material Attribute grants, threshold
// reveal sequences (Snow Devil), K9 opponent-activated-monster-effect conditions (activations.from), Rank-Up Xyz
// Summon (Forced Release), turn-dependent modes (Werewolf), Xyz Material grant (Lupis), and Number C101 / C104.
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

const VSK9_CODES = [
  80181649, // "A Case for K9"
  27420823, // K9-17 "Ripper"
  92248362, // K9-17 Izuna
  28642461, // K9-66a Jokul
  55031170, // K9-66b Lantern
  90303227, // K9-X "Werewolf"
  53792930, // K9-X Forced Release
  91025875, // K9-ØØ Lupis
  12744567, // Number C101: Silent Honor DARK
  49456901, // Number C104: Umbral Horror Masquerade
  28168628, // Rock of the Vanquisher
  54562327, // Stake your Soul!
  91073013, // Vanquish Soul Caesar Valius
  29280200, // Vanquish Soul Dr. Mad Love
  92895501, // Vanquish Soul Heavy Borger
  93156774, // Vanquish Soul Hollie Sue
  9091064, // Vanquish Soul Jiaolong
  29302858, // Vanquish Soul Razen
  77894049, // Vanquish Soul Rocks
  60883493, // Vanquish Soul Snow Devil
  35550352, // Vanquish Soul, Start!
];

test("all 21 VSK9 survey cards read cleanly without error or ambiguity", () => {
  for (const code of VSK9_CODES) {
    assert.doesNotThrow(() => card(code), `${code} ${library.cardName(code)}`);
  }
});

test("Vanquish Soul main-deck monsters: per-mode Attribute-reveal costs, shared per-Chain alsoLimit, SAME_COLUMN, and LOWEST picks", () => {
  const caesar = effects(91073013);
  assert.equal(caesar.length, 2);
  assert.equal(caesar[0].limit?.per, "TURN");
  assert.equal(caesar[0].alsoLimit?.per, "CHAIN");
  assert.equal(caesar[0].alsoLimit?.shared, "NAME");
  assert.equal(caesar[1].alsoLimit?.counter, caesar[0].alsoLimit?.counter);
  assert.equal(caesar[1].modes?.length, 2);
  assert.deepEqual(caesar[1].modes?.[0].cost?.[0].card, { types: ["MONSTER"], attributes: ["EARTH"] });
  assert.deepEqual(caesar[1].modes?.[1].cost?.[0].pickRequires, [
    { oneOfEach: { in: caesar[1].modes?.[1].cost?.[0].cards, attributes: ["EARTH", "FIRE", "DARK"] } },
  ]);

  const razen = effects(29302858);
  const colDestroy = razen[2].does?.find((p) => p.mode === 2)?.moves?.[0];
  assert.equal(colDestroy?.move, "DESTROY");
  assert.deepEqual(colDestroy?.card?.states, ["NOT_SELF", "SAME_COLUMN"]);

  const madLove = effects(29280200);
  const lowestDef = madLove[2].does?.find((p) => p.mode === 2)?.moves?.[0];
  assert.equal(lowestDef?.move, "TO_HAND");
  assert.deepEqual(lowestDef?.card?.among, [
    {
      who: "LOWEST",
      of: { all: { from: { own: ["MZONE"], opponent: ["MZONE"] }, card: { states: ["FACEUP"] } } },
      by: "DEFENSE",
    },
  ]);

  const hollie = effects(93156774);
  const takeLowest = hollie[1].does?.find((p) => p.mode === 1)?.moves?.[0];
  assert.equal(takeLowest?.move, "TAKE_CONTROL");
  assert.deepEqual(takeLowest?.until, ["END_PHASE"]);

  const jiaolong = effects(9091064);
  assert.equal(jiaolong[0].event, "REVEAL");
  assert.deepEqual(jiaolong[1].modes?.[1].cost?.[0].count, { min: 2, max: 2 });
  assert.deepEqual(jiaolong[1].modes?.[1].cost?.[0].card, { types: ["MONSTER"], attributes: ["FIRE"] });
});

test("Vanquish Soul support: Rock of the Vanquisher, Stake your Soul!, Start!, Rocks, and Snow Devil", () => {
  const rock = effects(28168628);
  assert.equal(rock[0].kind, "CONDITION");
  assert.equal(rock[1].kind, "CONTINUOUS");
  assert.deepEqual(
    rock[1].applies?.map((a) => a.effect),
    ["CANNOT_SELECT_BATTLE_TARGET", "CANNOT_DIRECT_ATTACK"],
  );

  const stake = effects(54562327)[0];
  const ss = moves(stake)[0];
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.deepEqual(ss.card?.relations, [{ property: "NAME", differsFrom: { ref: "CHOSEN1" } }]);
  assert.deepEqual(ss.card?.none, [{ relations: [{ property: "ATTRIBUTE", differsFrom: { ref: "CHOSEN1" } }] }]);

  const start = effects(35550352);
  assert.deepEqual(moves(start[1])[0].card?.relations, [{ property: "ATTRIBUTE", differsFrom: { ref: "TARGET" } }]);

  const rocks = card(77894049);
  assert.equal(rocks.summons?.length, 2);
  assert.equal(rocks.effects?.length, 3);
  assert.deepEqual(rocks.effects?.[0].requires, [
    { atLeast: 1, of: { among: { cards: { who: "MATERIALS_OF", of: { who: "THIS_CARD" } }, card: { attributes: ["DARK"] } } } },
  ]);

  const snowDevil = effects(60883493)[0];
  assert.equal(snowDevil.cost?.[0].move, "REVEAL");
  assert.deepEqual(snowDevil.cost?.[0].count, { min: 1, max: 3 });
  assert.equal(snowDevil.does?.length, 6);
});

test("K9 archetype: opponent hand/GY monster-effect activations, no-Tribute Summon, Xyz locks, Werewolf, Forced Release, and Lupis", () => {
  const caseK9 = effects(80181649);
  assert.deepEqual(caseK9[1].requires, [
    {
      compare: {
        value: { activations: { player: "OPPONENT", types: ["MONSTER"], from: ["HAND", "GRAVE"] } },
        is: "AT_LEAST",
        to: 1,
      },
    },
  ]);
  assert.deepEqual(caseK9[2].requires?.[0], { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["SZONE"], reasons: ["EFFECT"] } } });

  const ripper = effects(27420823);
  assert.deepEqual(ripper[0].does?.[1].requires, [
    { compare: { value: { activations: { player: "OPPONENT", types: ["MONSTER"] } }, is: "AT_LEAST", to: 1 } },
  ]);

  for (const code of [92248362, 28642461, 55031170]) {
    const nt = card(code).summons?.find((s) => s.method === "NORMAL");
    assert.ok(nt, `${code} should have no-Tribute Normal Summon`);
    assert.deepEqual(nt.requires, [
      { atLeast: 2, of: { matching: { count: 2, from: { opponent: ["HAND"] }, card: {}, targetable: false } } },
    ]);
  }

  const werewolf = effects(90303227);
  assert.equal(werewolf[0].applies?.[0].effect, "EXTRA_ATTACK");
  assert.deepEqual(werewolf[1].modes?.map((m) => m.legal), [[{ turn: "OWN" }], [{ turn: "OPPONENT" }]]);

  const forcedRelease = effects(53792930);
  assert.deepEqual(moves(forcedRelease[0])[0].summonType, ["XYZ"]);
  assert.equal(forcedRelease[1].event, "PHASE_BATTLE");

  const lupis = effects(91025875);
  assert.equal(lupis[0].applies?.[0].to, "ATTACHED_TO");
  assert.equal(moves(lupis[2])[0].move, "XYZ_SUMMON");
});

test("Number C101: Silent Honor DARK and Number C104: Umbral Horror Masquerade", () => {
  const c101 = effects(12744567);
  assert.equal(c101.length, 2);
  assert.equal(c101[1].event, "TO_GRAVE");
  assert.ok(c101[1].requires?.some((r) => "atLeast" in r));
  assert.ok(moves(c101[1]).some((m) => m.move === "GIVE_EFFECT"));

  const c104 = effects(49456901);
  assert.equal(c104.length, 2);
  assert.equal(c104[1].kind, "QUICK");
  const halve = moves(c104[1]).find((m) => m.move === "SET_LP");
  assert.deepEqual(halve, {
    move: "SET_LP",
    reasons: ["EFFECT"],
    player: "OPPONENT",
    amount: { divide: [{ lifePoints: "OPPONENT" }, 2], round: "UP" },
  });
});
