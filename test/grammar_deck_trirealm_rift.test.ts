// Task 053: all 11 core "Trirealm Rift" cards read completely with 0 ambiguities:
// - face-down banishing in moves, resolutions, and activation costs ("banish it (face-down)", "banish both (face-down)",
//   "Activate this card by banishing (face-down) 5 cards from your GY and/or the top of your Deck",
//   "banish (face-down) 1 \"Trirealm Rift\" monster you control whose original Level is 4 or lower")
// - face-down banished card picks and counts ("1 of your face-down banished ...", "up to 2 of your face-down banished ...
//   with different names", "Gains these effects based on the total number of face-down banished cards.", "Skip both players' Draw Phases.")
// - empty-Deck conditions, "with the same Attribute", "choose ... and either add it to your hand or Special Summon it",
//   "you cannot choose the same Attribute again with this effect of ...", and "Once per battle, during damage calculation".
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

const TRIREALM_RIFT: [number, string][] = [
  [60811211, "Trirealm Rift Darkness"],
  [33822112, "Trirealm Rift Savage Storms"],
  [7428507, "Trirealm Rift Gorging Gorge"],
  [61033809, "Trirealm Rift Havocs"],
  [34645790, "Trirealm Rift Blaze"],
  [8540055, "Trirealm Rift Blizzards"],
  [71155456, "Trirealm Rift Heavens"],
  [35761342, "Trirealm Rift Hollows"],
  [96205925, "Trirealm Rift Delectation"],
  [33700664, "Trirealm Rift Vilvortex"],
  [65195679, "Trirealm Rift Verdict"],
];

const ARCHETYPE = 0x1ed; // "Trirealm Rift"

test("all 11 core Trirealm Rift cards read completely", () => {
  for (const [code, name] of TRIREALM_RIFT) {
    const parsed = card(code);
    assert.equal(parsed.name, name, `${code}`);
    assert.ok((parsed.effects?.length ?? 0) > 0, `${code} has effects`);
  }
});

test("Trirealm Rift Darkness (60811211): face-down banished count grants & Skip both players' Draw Phases", () => {
  const list = effects(60811211);
  // 2 summon triggers (Normal/Special) + 4 threshold-granted effects (10+, 20+, 30+, 40+)
  assert.equal(list.length, 6);

  const [ns, ss, g10, g20, g30, g40] = list;
  for (const trig of [ns, ss]) {
    assert.equal(trig.kind, "TRIGGER");
    assert.equal(trig.mandatory, true);
    const banish = moves(trig)[0];
    assert.equal(banish.move, "BANISH");
    assert.equal(banish.pick, "DECK_TOP");
    assert.deepEqual(banish.count, { min: 8, max: 8 });
    assert.deepEqual(banish.position, ["FACEDOWN"]);
  }

  // 10+: Cannot be destroyed by battle
  assert.equal(g10.kind, "CONTINUOUS");
  assert.equal(g10.applies?.[0]?.effect, "INDESTRUCTABLE_BATTLE");
  assert.deepEqual(g10.requires?.[0], {
    atLeast: 10,
    of: {
      matching: {
        count: 10,
        from: { own: ["REMOVED"], opponent: ["REMOVED"] },
        card: { states: ["FACEDOWN"] },
        targetable: false,
      },
    },
  });

  // 20+: Once per turn (Quick Effect): target 1 card on field; destroy it
  assert.equal(g20.kind, "QUICK");
  assert.equal(g20.limit?.per, "TURN");
  assert.equal(g20.targets, true);
  assert.equal(moves(g20)[0].move, "DESTROY");
  assert.equal((g20.requires?.[0] as { atLeast?: number })?.atLeast, 20);

  // 30+: Once per turn, during opponent's End Phase: add 1 face-down banished card to hand
  assert.equal(g30.kind, "TRIGGER");
  assert.equal(g30.event, "PHASE_END");
  const add = moves(g30)[0];
  assert.equal(add.move, "TO_HAND");
  assert.deepEqual(add.from, { own: ["REMOVED"] });
  assert.deepEqual(add.card, { states: ["FACEDOWN"] });
  assert.ok(g30.requires?.some((r) => "atLeast" in r && r.atLeast === 30));

  // 40+: Skip both players' Draw Phases
  assert.equal(g40.kind, "CONTINUOUS");
  assert.deepEqual(g40.applies, [{ effect: "SKIP_DP", to: { players: "BOTH" } }]);
  assert.equal((g40.requires?.[0] as { atLeast?: number })?.atLeast, 40);
});

test("Mad Tempest Trirealm Rift Ploutonion (33822112): banish both (face-down) & shuffle same-Attribute monster", () => {
  const list = effects(33822112);
  // Hand Quick (reveal 2 -> banish both face-down & draw 2) + 2 summon triggers + Field Quick (shuffle -> shuffle same Attribute)
  assert.equal(list.length, 4);

  const [, , handDraw, shuffle] = list;
  assert.equal(handDraw.kind, "QUICK");
  assert.deepEqual(handDraw.from, ["HAND"]);
  assert.equal(handDraw.cost?.[0]?.move, "REVEAL");
  const [banishBoth, draw2] = moves(handDraw);
  assert.equal(banishBoth.move, "BANISH");
  assert.deepEqual(banishBoth.position, ["FACEDOWN"]);
  assert.equal(draw2.move, "DRAW");
  assert.equal(draw2.amount, 2);

  assert.equal(shuffle.kind, "QUICK");
  assert.equal(shuffle.limit?.shared, "COPY");
  const [first, second] = moves(shuffle);
  assert.equal(first.move, "TO_DECK");
  assert.deepEqual(first.deckPlace, ["DECKSHUFFLE"]);
  assert.deepEqual(first.from, { own: ["REMOVED"] });
  assert.ok(first.card?.states?.includes("FACEDOWN"));
  assert.deepEqual(first.card?.archetypes, [ARCHETYPE]);

  assert.equal(second.move, "TO_DECK");
  assert.deepEqual(second.deckPlace, ["DECKSHUFFLE"]);
  assert.deepEqual(second.from, { opponent: ["MZONE"] });
  assert.ok(
    second.card?.none?.some((f) =>
      f.relations?.some((rel) => rel.property === "ATTRIBUTE"),
    ),
  );
});

test("Burial Summit Trirealm Rift Helheim (7428507) & Sky Thunder Trirealm Rift Yomi (61033809): reveal self -> banish it (face-down) & Level exclusions", () => {
  const helheim = effects(7428507);
  const helheimHand = helheim[2];
  assert.equal(helheimHand.kind, "QUICK");
  assert.deepEqual(helheimHand.from, ["HAND"]);
  assert.equal(helheimHand.cost?.[0]?.move, "REVEAL");
  assert.deepEqual(helheimHand.cost?.[0]?.cards, { who: "THIS_CARD" });
  const [hBanish, hSummon] = moves(helheimHand);
  assert.equal(hBanish.move, "BANISH");
  assert.deepEqual(hBanish.cards, { who: "THIS_CARD" });
  assert.deepEqual(hBanish.position, ["FACEDOWN"]);
  assert.equal(hSummon.move, "SPECIAL_SUMMON");
  assert.ok(hSummon.card?.states?.includes("FACEDOWN"));
  assert.ok(
    hSummon.card?.none?.some((f) => f.numbers?.LEVEL?.is?.includes(6)),
  );

  const yomi = effects(61033809);
  const yomiHand = yomi[2];
  assert.equal(yomiHand.kind, "IGNITION");
  assert.deepEqual(yomiHand.from, ["HAND"]);
  const [yBanish, yAdd] = moves(yomiHand);
  assert.equal(yBanish.move, "BANISH");
  assert.deepEqual(yBanish.cards, { who: "THIS_CARD" });
  assert.deepEqual(yBanish.position, ["FACEDOWN"]);
  assert.equal(yAdd.move, "TO_HAND");
  assert.ok(yAdd.card?.states?.includes("FACEDOWN"));
  assert.ok(
    yAdd.card?.none?.some((f) => f.numbers?.LEVEL?.is?.includes(5)),
  );

  // Yomi's negate effect: shuffle face-down banished Trirealm Rift monster with same Attribute as CHAIN_LINK_CARD
  const yomiNeg = yomi[3];
  assert.equal(yomiNeg.kind, "QUICK");
  assert.equal(yomiNeg.event, "CHAINING");
  const [yShuffle, yNegate] = moves(yomiNeg);
  assert.equal(yShuffle.move, "TO_DECK");
  assert.ok(yShuffle.card?.states?.includes("FACEDOWN"));
  assert.ok(
    yShuffle.card?.none?.some((f) =>
      f.relations?.some(
        (rel) => rel.property === "ATTRIBUTE" && (rel.differsFrom as { who?: string })?.who === "CHAIN_LINK_CARD",
      ),
    ),
  );
  assert.equal(yNegate.move, "NEGATE_ACTIVATION");
});

test("Naraka (34645790), Tuonela (8540055), Sheol (71155456), Gehenna (35761342): face-down banished recovery & Trirealm Rift lock", () => {
  for (const code of [34645790, 8540055]) {
    const list = effects(code);
    const recover = list[list.length - 1];
    const [sp, lock] = moves(recover);
    assert.equal(sp.move, "SPECIAL_SUMMON", `${code}`);
    assert.deepEqual(sp.from, { own: ["REMOVED"] });
    assert.ok(sp.card?.states?.includes("FACEDOWN"), `${code}`);
    assert.equal(sp.card?.numbers?.LEVEL?.min, 5, `${code}`);
    assert.equal(lock.move, "PLAYER_EFFECT", `${code}`);
    assert.equal(lock.effect?.applies?.[0]?.effect, "CANNOT_ACTIVATE", `${code}`);
  }

  // Sheol: up to 2 face-down banished Trirealm Rift Spells/Traps with different names
  const sheolRecover = effects(71155456).at(-1)!;
  const [sheolAdd, sheolLock] = moves(sheolRecover);
  assert.equal(sheolAdd.move, "TO_HAND");
  assert.deepEqual(sheolAdd.count, { min: 1, max: 2 });
  assert.deepEqual(sheolAdd.from, { own: ["REMOVED"] });
  assert.ok(sheolAdd.card?.states?.includes("FACEDOWN"));
  assert.ok((sheolAdd.pickRequires?.length ?? 0) > 0);
  assert.equal(sheolLock.move, "PLAYER_EFFECT");

  // Gehenna: up to 2 face-down banished Trirealm Rift monsters with different names, except Gehenna
  const gehennaRecover = effects(35761342).at(-1)!;
  const [gehennaAdd, gehennaLock] = moves(gehennaRecover);
  assert.equal(gehennaAdd.move, "TO_HAND");
  assert.deepEqual(gehennaAdd.count, { min: 1, max: 2 });
  assert.ok(gehennaAdd.card?.states?.includes("FACEDOWN"));
  assert.ok(gehennaAdd.card?.none?.some((f) => f.names?.includes(35761342)));
  assert.ok((gehennaAdd.pickRequires?.length ?? 0) > 0);
  assert.equal(gehennaLock.move, "PLAYER_EFFECT");
});

test("Trirealm Rift Gospel (96205925) & Territory - Valvols (33700664): activation cost from GY/Deck top, original Level filter, empty-Deck lock", () => {
  // Both Spells activate by banishing (face-down) 5 cards from GY and/or top of Deck
  for (const code of [96205925, 33700664]) {
    const act = effects(code)[0];
    assert.equal(act.kind, "ACTIVATE", `${code}`);
    const cost = act.cost?.[0];
    assert.equal(cost?.move, "BANISH", `${code}`);
    assert.deepEqual(cost?.count, { min: 5, max: 5 }, `${code}`);
    assert.deepEqual(cost?.position, ["FACEDOWN"], `${code}`);
    assert.deepEqual(cost?.from, { own: ["GRAVE", "DECK"] }, `${code}`);
    assert.deepEqual(cost?.card, {
      anyOf: [{ places: ["GRAVE"] }, { places: ["DECK"], states: ["DECK_TOP"] }],
    });
  }

  // Gospel: banish (face-down) 1 Trirealm Rift monster you control with original Level <= 4 -> Special Summon Level 5+
  const gospelIgnition = effects(96205925).find((e) => e.kind === "IGNITION")!;
  const [gBanish, gSummon] = moves(gospelIgnition);
  assert.equal(gBanish.move, "BANISH");
  assert.deepEqual(gBanish.position, ["FACEDOWN"]);
  assert.deepEqual(gBanish.card?.numbers?.ORIGINAL_LEVEL, { max: 4 });
  assert.equal(gSummon.move, "SPECIAL_SUMMON");
  assert.ok(gSummon.card?.states?.includes("FACEDOWN"));
  assert.equal(gSummon.card?.numbers?.LEVEL?.min, 5);

  // Territory - Valvols: add face-down banished Trirealm Rift card except self, and empty-Deck opponent activation lock during own turn
  const valvols = effects(33700664);
  const valvolsAdd = moves(valvols[1])[0];
  assert.equal(valvolsAdd.move, "TO_HAND");
  assert.ok(valvolsAdd.card?.states?.includes("FACEDOWN"));
  assert.ok(valvolsAdd.card?.none?.some((f) => f.names?.includes(33700664)));

  const valvolsLock = valvols[2];
  assert.equal(valvolsLock.kind, "CONTINUOUS");
  assert.deepEqual(valvolsLock.applies, [{ effect: "CANNOT_ACTIVATE", to: { players: "OPPONENT" } }]);
  assert.ok(valvolsLock.requires?.some((r) => "turn" in r && r.turn === "OWN"));
  assert.ok(
    valvolsLock.requires?.some(
      (r) =>
        "not" in r &&
        "atLeast" in r.not &&
        r.not.atLeast === 1 &&
        "matching" in r.not.of &&
        r.not.of.matching.from.own?.includes("DECK"),
    ),
  );
});

test("Trirealm Rift Judgment (65195679): modal choose/add-or-SS, same-Attribute CANNOT_CHOOSE lock, Once per battle damage calc ATK 0", () => {
  const list = effects(65195679);
  // ACTIVATE + SUMMON_SUCCESS trigger + SPSUMMON_SUCCESS trigger + PRE_DAMAGE_CALCULATE battle effect
  assert.equal(list.length, 4);

  const [act, onNormal, onSpecial, onBattle] = list;
  assert.equal(act.kind, "ACTIVATE");

  for (const trig of [onNormal, onSpecial]) {
    assert.equal(trig.kind, "TRIGGER");
    assert.equal(trig.targets, true);
    assert.equal(trig.modes?.length, 2);
    const m = moves(trig);
    assert.equal(m[0].move, "TO_HAND");
    assert.equal(m[1].move, "SPECIAL_SUMMON");
    assert.ok(m[0].card?.states?.includes("FACEDOWN"));
    assert.equal(m[2].move, "PLAYER_EFFECT");
    assert.deepEqual(m[2].until, ["END_PHASE"]);
    const applied = m.slice(2).flatMap((x) => x.effect?.applies ?? []);
    assert.equal(applied[0]?.effect, "CANNOT_CHOOSE");
    assert.equal(applied[1]?.effect, "CANNOT_ACTIVATE");
  }

  assert.equal(onBattle.event, "PRE_DAMAGE_CALCULATE");
  assert.equal(onBattle.limit?.per, "BATTLE");
  assert.equal(onBattle.limit?.count, 1);
  assert.ok(
    onBattle.requires?.some(
      (r) =>
        "not" in r &&
        "atLeast" in r.not &&
        "matching" in r.not.of &&
        r.not.of.matching.from.own?.includes("DECK"),
    ),
  );
  const atkZero = moves(onBattle)[0];
  assert.equal(atkZero.move, "GIVE_EFFECT");
  assert.deepEqual(atkZero.cards, { who: "OPPONENT_BATTLING_MONSTER" });
  assert.deepEqual(atkZero.effect?.applies, [
    { effect: "SET_ATTACK_FINAL", to: "THIS_CARD", value: 0 },
  ]);
});
