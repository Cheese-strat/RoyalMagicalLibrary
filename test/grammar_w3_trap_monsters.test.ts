// Task 006: Trap Monsters. "Special Summon this card as an Effect/Normal Monster (Type/Attribute/Level/ATK/DEF)" is a
// SPECIAL_SUMMON of this card by its own effect (summonType SELF) with the types it has as a monster (monster.types), its
// printed stats checked against its own database row and left out, and whether it is "also still a Trap" or "NOT treated
// as a Trap", printed in the move or in a sentence after it. That Summon is the card's activation, and the effects the
// card has as a monster ("If Summoned this way", "While this card is an Effect Monster") are monster effects.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { finishEffect, type Context } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import type { Draft } from "../src/builders/EnglishReader/phrases.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith, textAlone, withRulings } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const read = <T>(kind: string, text: string): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, text);
    return "value" in r ? untagged(r.value) : undefined;
  });
const card = (code: number, warnings: TextWarning[] = []): CardSchema =>
  untagged(konamiReader(library, code, "test", warnings));
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);
const stop = (code: number): TextStop => {
  try {
    konamiReader(library, code, "test");
  } catch (error) {
    if (error instanceof TextStop) return error;
    throw error;
  }
  assert.fail(`${code} reads`);
};
const CONTINUOUS_TRAP: Context = { kind: "TRAP", subType: "CONTINUOUS", pendulum: false };
const finished = (draft: Draft, context = CONTINUOUS_TRAP): EffectSchema =>
  untagged(readingWith(library.rulings, () => finishEffect(draft, context)));
const SELF_SUMMON = { who: "THIS_CARD" } as const;

test("Embodiment of Apophis: a Continuous Trap's Summon of itself as a Normal Monster is its activation, still a Trap", () => {
  const warnings: TextWarning[] = [];
  const apophis = card(28649820, warnings);
  assert.deepEqual(warnings, []);
  // One effect: the Summon is the card's activation, not an effect after an empty one (Konami's FAQ of Trap Monsters)
  assert.equal(apophis.effects!.length, 1);
  const [activation] = apophis.effects!;
  assert.equal(activation.kind, "ACTIVATE");
  assert.equal(activation.speed, 2);
  assert.equal(activation.event, "FREE_CHAIN");
  assert.deepEqual(effectCategories(apophis, activation), ["SPECIAL_SUMMON"]);
  assert.deepEqual(activation.requires, [{ phase: ["MAIN1", "MAIN2"] }]);
  // Its stats are its database row's: the printed ones only repeat it, as a Token's
  assert.deepEqual(moves(activation), [
    {
      move: "SPECIAL_SUMMON",
      reasons: ["EFFECT"],
      cards: SELF_SUMMON,
      pick: "THIS_CARD",
      monster: { types: ["MONSTER", "NORMAL", "TRAP"] },
      summonType: ["SELF"],
    },
  ]);
  assert.equal(apophis.ruled, undefined);
});

test("Metal Reflect Slime: in Defense Position as an Effect Monster, and 'If Summoned this way' a monster's Continuous Effect", () => {
  const [activation, cannotAttack] = card(26905245).effects!;
  assert.equal(activation.kind, "ACTIVATE");
  assert.deepEqual(moves(activation), [
    {
      move: "SPECIAL_SUMMON",
      reasons: ["EFFECT"],
      cards: SELF_SUMMON,
      pick: "THIS_CARD",
      position: ["FACEUP_DEFENSE"],
      monster: { types: ["MONSTER", "EFFECT", "TRAP"] },
      summonType: ["SELF"],
    },
  ]);
  // c26905245.lua's e2: EFFECT_CANNOT_ATTACK while GetSummonType()==SUMMON_TYPE_SPECIAL+SUMMON_VALUE_SELF
  assert.equal(cannotAttack.kind, "CONTINUOUS");
  assert.deepEqual(cannotAttack.from, ["MZONE"]);
  assert.deepEqual(cannotAttack.applies, [{ effect: "CANNOT_ATTACK", to: "THIS_CARD" }]);
  assert.deepEqual(cannotAttack.requires, [{ is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SELF"] } } }]);
});

test("'(This card is NOT treated as a Trap.)', a sentence of its own, leaves TRAP out; 'Tuner' among the stats is a type", () => {
  // The Phantom Knights of Tomb Shield: a Normal Trap, in Attack Position
  const [tombShield] = card(51606429).effects!;
  assert.equal(tombShield.kind, "ACTIVATE");
  assert.deepEqual(moves(tombShield)[0].monster, { types: ["MONSTER", "NORMAL"] });
  assert.deepEqual(moves(tombShield)[0].position, ["FACEUP_ATTACK"]);
  // Shapesister: "(Fiend/Tuner/EARTH/...)" and "(This card is also still a Trap.)", c92099232.lua's TYPE_NORMAL+TYPE_TUNER+TYPE_TRAP
  const [shapesister] = card(92099232).effects!;
  assert.equal(shapesister.kind, "ACTIVATE");
  assert.deepEqual(shapesister.limit, { count: 1, per: "TURN", shared: "NAME", oath: true, counter: 0 });
  assert.deepEqual(moves(shapesister)[0].monster, { types: ["MONSTER", "NORMAL", "TUNER", "TRAP"] });
  // Speedroid Dupligate: from the GY, a Tuner, not a Trap (c58543073.lua's TYPE_NORMAL+TYPE_TUNER)
  const gy = card(58543073).effects![1];
  assert.equal(gy.kind, "QUICK");
  assert.deepEqual(gy.from, ["GRAVE"]);
  const summon = moves(gy).find((move) => move.move === "SPECIAL_SUMMON")!;
  assert.deepEqual(summon.monster, { types: ["MONSTER", "NORMAL", "TUNER"] });
  assert.deepEqual(summon.summonType, ["SELF"]);
});

test("a Summon of itself from the GY isn't the activation: The Prime Monarch keeps the rules' activation and its GY effect", () => {
  const monarch = card(54241725);
  assert.equal(monarch.effects!.length, 3);
  assert.deepEqual(
    monarch.effects!.map(({ kind, from }) => [kind, from]),
    [["ACTIVATE", undefined], ["QUICK", ["SZONE"]], ["QUICK", ["GRAVE"]]],
  );
  assert.deepEqual(moves(monarch.effects![2]).at(-1), {
    move: "SPECIAL_SUMMON",
    reasons: ["EFFECT"],
    cards: SELF_SUMMON,
    pick: "THIS_CARD",
    position: ["FACEUP_DEFENSE"],
    monster: { types: ["MONSTER", "NORMAL"] },
    summonType: ["SELF"],
  });
  assert.deepEqual(effectCategories(monarch, monarch.effects![2]), ["SPECIAL_SUMMON", "GRAVE_SPSUMMON"]);
});

test("the inline '(this card is also still a Trap)' before ', then': Ragnaraika Wisteria of Woe, and Ashtra Insect Poison's mode", () => {
  const [activation] = card(77573354).effects!;
  assert.equal(activation.kind, "ACTIVATE");
  assert.deepEqual(moves(activation)[0].monster, { types: ["MONSTER", "NORMAL", "TRAP"] });
  assert.equal(activation.does![1].link, "THEN");
  const poison = card(64455720).effects![0];
  assert.deepEqual(
    moves(poison).find((move) => move.move === "SPECIAL_SUMMON" && move.monster)!.monster,
    { types: ["MONSTER", "NORMAL", "TUNER"] },
  );
});

test("the move: only this card is Summoned as a monster, with both stat layouts, and both ways of saying whether it's a Trap", () => {
  const summon = (text: string) => read<{ move: string; monster?: unknown; stillTrap?: boolean }[]>("move", text);
  assert.deepEqual(summon("Special Summon this card as an Effect Monster (Rock/DARK/Level 4/ATK 1800/DEF 1000) (this card is also still a Trap)"), [
    {
      move: "SPECIAL_SUMMON",
      cards: SELF_SUMMON,
      monster: { types: ["MONSTER", "EFFECT"] },
      monsterStats: { race: "ROCK", attribute: "DARK", level: 4, atk: 1800, def: 1000 },
      summonType: ["SELF"],
      stillTrap: true,
    },
  ]);
  assert.deepEqual(
    summon("Special Summon this card in Defense Position as a Normal Monster (Warrior/DARK/Level 4/ATK 0/DEF 300) (this card is NOT treated as a Trap)")?.[0].stillTrap,
    false,
  );
  // ATK/DEF "?" is null, as a Token's
  assert.deepEqual(
    (summon("Special Summon this card as an Effect Monster (Machine/EARTH/Level 4/ATK ?/DEF ?)")?.[0] as unknown as { monsterStats: unknown }).monsterStats,
    { race: "MACHINE", attribute: "EARTH", level: 4, atk: null, def: null },
  );
  // Another card isn't Summoned "as a monster" by these words
  assert.equal(summon("Special Summon 1 monster from your GY as an Effect Monster (Rock/DARK/Level 4/ATK 1800/DEF 1000)"), undefined);
  // The sentence after it says it, as a rider of the effect before
  assert.deepEqual(read("rider", "(This card is also still a Trap.)"), { stillTrap: true });
  assert.deepEqual(read("rider", "(This card is NOT treated as a Trap.)"), { stillTrap: false });
});

test("'If Summoned this way:' alone is its Summon's trigger, a monster effect; before other clauses it is a condition", () => {
  // The First Monarch's ①: a Trigger Effect on its Summon by its own effect (SPSUMMON_SUCCESS of this card, SELF)
  const trigger = read<Draft>("header", "If Summoned this way");
  assert.deepEqual(trigger, {
    events: ["SPSUMMON_SUCCESS"],
    eventOf: "SELF",
    requires: [{ is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SELF"] } } }],
    delay: true,
  });
  // Machine King - 3000 B.C.: a condition of an effect used in the Monster Zone, there an Ignition Effect (Spell Speed 1)
  const header = read<Draft>("header", "If Summoned this way, once per turn, during your Main Phase")!;
  assert.deepEqual(header.where, ["MZONE"]);
  assert.equal(header.events, undefined);
  const ignition = finished({ ...header, does: [{ optional: false, moves: [{ move: "DRAW", amount: 1, player: "OWN" }] }] });
  assert.equal(ignition.kind, "IGNITION");
  assert.equal(ignition.speed, 1);
  assert.deepEqual(ignition.from, ["MZONE"]);
  assert.deepEqual(ignition.requires, [{ is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SELF"] } } }]);
  // "If this card was Summoned this way" and "While this card is an Effect Monster" are conditions in the Monster Zone
  assert.deepEqual(read("conditionClause", "this card was Summoned this way"), {
    where: ["MZONE"],
    requires: [{ is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SELF"] } } }],
  });
  assert.deepEqual(read("conditionClause", "this card is an Effect Monster"), {
    where: ["MZONE"],
    requires: [{ is: { cards: { who: "THIS_CARD" }, filter: { allTypes: ["EFFECT", "MONSTER"] } } }],
  });
  // Zoma the Spirit's "If this card Summoned this way is destroyed by battle:" is this card's destruction, Summoned that way
  const zoma = read<Draft>("header", "If this card Summoned this way is destroyed by battle")!;
  assert.deepEqual(zoma.events, ["BATTLE_DESTROYED"]);
  assert.equal(zoma.eventOf, "SELF");
  assert.ok(JSON.stringify(zoma).includes('"summonedBy":["SELF"]'));
});

test("a Trap Card that is a monster is one that is still a Trap", () => {
  assert.deepEqual(read("cardNoun", "Trap Card that is a monster"), {
    card: { allTypes: ["TRAP", "MONSTER"] },
    monster: true,
  });
});

test("a Trap's Trigger Effects are Spell Speed 2, but not those it has as a monster", () => {
  // Metal Reflect Slime, given three triggers: one in the Monster Zone and one on its Summon by its own effect (monster
  // effects: Dimension Reflector's FAQ), and one in the GY (a Trap's: Zoma the Spirit's FAQ)
  const slime = card(26905245);
  const trigger = (more: Partial<EffectSchema>): EffectSchema => ({
    ...slime.effects![1],
    kind: "TRIGGER",
    speed: 1,
    applies: undefined,
    requires: undefined,
    ...more,
  });
  const ruled = withRulings(
    {
      ...slime,
      effects: [
        trigger({ event: "BATTLED", eventOf: "ANY", from: ["MZONE"] }),
        trigger({ event: "SPSUMMON_SUCCESS", eventOf: "SELF", from: undefined }),
        trigger({ event: "BATTLE_DESTROYED", eventOf: "SELF", from: undefined }),
      ],
    },
    library.rulings,
  );
  // (The rules' activation is added before them: this card has none)
  const speeds = (effects: EffectSchema[]) =>
    effects.filter((effect) => effect.kind === "TRIGGER").map((effect) => effect.speed);
  assert.deepEqual(speeds(ruled.effects!), [1, 1, 2]);
  assert.deepEqual(speeds(textAlone(ruled).effects!), [1, 1, 1]);
});

test("Tiki Curse: 'While this card is an Effect Monster, if another Trap Card that is a monster battles an opponent's monster, after damage calculation'", () => {
  const [activation, destroy] = card(3129635).effects!;
  assert.equal(activation.kind, "ACTIVATE");
  assert.deepEqual(moves(activation)[0].monster, { types: ["MONSTER", "EFFECT", "TRAP"] });
  assert.equal(destroy.kind, "TRIGGER");
  assert.equal(destroy.mandatory, true);
  assert.equal(destroy.speed, 1);
  assert.equal(destroy.event, "BATTLED");
  assert.equal(destroy.eventOf, "ANY");
  assert.deepEqual(destroy.from, ["MZONE"]);
  assert.deepEqual(destroy.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { allTypes: ["EFFECT", "MONSTER"] } } },
    {
      is: {
        cards: { who: "OWN_BATTLING_MONSTER" },
        filter: { states: ["NOT_SELF", "FACEUP"], allTypes: ["TRAP", "MONSTER"] },
      },
    },
    { exists: { who: "OPPONENT_BATTLING_MONSTER" } },
  ]);
  assert.deepEqual(moves(destroy), [
    { move: "DESTROY", cards: { who: "OPPONENT_BATTLING_MONSTER" }, reasons: ["EFFECT", "DESTROY"] },
  ]);
});

test("cards that still stop: where 'this way' isn't this card's Summon, and the parts of Trap Monsters not read yet", () => {
  // Gladiator Beast Andabata's "If Summoned this way:" is its Contact Fusion: no Trap Monster to have Summoned itself
  assert.match(stop(3779662).reason, /doesn't Special Summon itself as a monster/);
  // Tiki Peace's bullet: where a bullet ends isn't in the text the reader is given (line breaks are dropped)
  assert.match(stop(14554127).reason, /expected/);
  assert.match(stop(14554127).parts[0].text.slice(stop(14554127).at), /^with the following effect/);
});
