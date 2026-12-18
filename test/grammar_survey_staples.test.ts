// Task 027: shared staples, handtraps, draw Spells and generic Extra Deck monsters (60 cards from survey.json).
// All 60 target cards read cleanly without error or ambiguity.
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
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
/** Where a card's text stops: its part, and the words from there to the end of the line (24 characters at most). */
const stopOf = (code: number): string | undefined => {
  try {
    konamiReader(library, code, "test");
    return undefined;
  } catch (e) {
    if (!(e instanceof TextStop)) throw e;
    const part = e.parts[e.part];
    const text = part.replaced ?? part.text;
    return `${part.label}: ${text.slice(e.at, e.at + 24).split(/\r?\n/)[0]}`;
  }
};

const READING = [
  13117073, // Barricadeborg Blocker
  22125101, // Beyond the Pendulum
  31833038, // Borreload Dragon
  85289965, // Borrelsword Dragon
  24224830, // Called by the Grave
  27519978, // Charmer Quartet in Bloom
  87116928, // Chimeratech Megafleet Dragon
  94395649, // Cocatorium the Heavy Metal Avian
  90448279, // Divine Arsenal AA-ZEUS - Sky Thunder
  40366667, // Dominus Impulse
  97045737, // Dominus Purge
  6325660, // Dominus Spark
  78661338, // Fantastical Dragon Phantazmay
  13243124, // Favorite HERO Flame Wingman
  87758525, // Favorite HERO Shining Flare Wingman
  24299458, // Forbidden Droplet
  83656563, // Fossil Machine Skull Wagon
  59531356, // Fossil Warrior Skull Knight
  11765832, // Garura, Wings of Resonant Life
  73642296, // Ghost Belle & Haunted Mansion
  52038441, // Ghost Mourner & Moonlit Chill
  9763474, // Haggard Lizardose
  48815792, // Hiita the Fire Charmer, Ablaze
  65741786, // I:P Masquerena
  66122213, // Infernal Strike Fighter
  10045474, // Infinite Impermanence
  69191257, // Jade Dragon Mech
  2665273, // Jormungandr, Generaider Boss of Eternity
  2857636, // Knightmare Phoenix
  38342335, // Knightmare Unicorn
  14965712, // Kuriboh - Multiply!
  74615388, // Laevatein, Generaider Boss of Shadows
  98978921, // Link Spider
  73104892, // Maple Maiden
  73594093, // Metalfoes Fusion
  80843006, // Mixousia the Confounder
  54757758, // Mudragon of the Swamp
  30194529, // Ningirsu the World Chalice Warrior
  8802510, // PSY-Framelord Lambda
  36346532, // Paleozoic Cambroraster
  26237713, // Pendulum Treasure
  20357457, // Pillar of the Future - Cyanos
  35261759, // Pot of Desires
  49238328, // Pot of Extravagance
  84211599, // Pot of Prosperity
  98476659, // Pot of Sloth
  69946549, // Predaplant Dragostapelia
  94259633, // Relinquished Anima
  89851827, // Secreterion Dragon
  40605147, // Solemn Strike
  45223540, // Sorcerer of the Swamp
  89693655, // Subspace Battle
  48130397, // Super Polymerization
  74405783, // The Three Champions of Swordsoul
  5821478, // Topologic Bomber Dragon
  25311006, // Triple Tactics Talent
  70368879, // Upstart Goblin
  70636044, // Varudras, the Final Bringer of the End Times
  4993187, // W:P Fancy Ball
  45112597, // Worldsea Dragon Zealantis
];

test("all 60 staples read without error or ambiguity", () => {
  for (const code of READING) {
    assert.doesNotThrow(() => card(code), `${code} ${library.cardName(code)}`);
  }
});

test("PSY-Framelord Lambda uses MODIFY_EFFECT.removeRequires; Subspace Battle uses REPEAT", () => {
  const lambda = effects(8802510)[0];
  assert.equal(lambda.applies?.[0].effect, "MODIFY_EFFECT");
  assert.equal(lambda.applies?.[0].modifies?.removeRequires?.length, 1);

  const subspace = effects(89693655)[0];
  const rep = moves(subspace)[0];
  assert.equal(rep.move, "REPEAT");
  assert.equal(rep.amount, 3);
  assert.equal(rep.parts?.length, 3);
});

test("draw Spells: Upstart Goblin's opponent gains LP, Pot of Desires' face-down banish of the top 10", () => {
  const upstart = moves(effects(70368879)[0]);
  assert.deepEqual(upstart[1], { move: "GAIN_LP", reasons: ["EFFECT"], amount: 1000, player: "OPPONENT" });

  const desires = effects(35261759)[0];
  assert.equal(desires.cost?.[0].move, "BANISH");
  assert.equal(desires.cost?.[0].pick, "DECK_TOP");
  assert.deepEqual(desires.cost?.[0].count, { min: 10, max: 10 });
  assert.deepEqual(desires.cost?.[0].position, ["FACEDOWN"]);
});

test("Dominus Spark: the opponent decides whether to Special Summon from their hand", () => {
  const spark = effects(6325660)[1];
  const part = spark.does?.[1];
  assert.equal(part?.decides, "OPPONENT");
  assert.equal(part?.optional, true);
  assert.equal(part?.moves?.[0].by, "OPPONENT");
  assert.equal(part?.moves?.[0].player, "OPPONENT");
});

test("Borrelsword Dragon's chain limit; Knightmare Unicorn's co-link at activation and its normal draw", () => {
  assert.deepEqual(effects(85289965)[1].onActivation, [
    { move: "CHAIN_LIMIT", reasons: ["EFFECT"], canRespond: "YOU", until: ["THIS_CHAIN_LINK"] },
  ]);
  const unicorn = effects(38342335);
  assert.deepEqual(unicorn[0].does?.[1].requires, [
    { whenActivated: { is: { cards: { who: "THIS_CARD" }, filter: { states: ["CO_LINKED"] } } } },
  ]);
  assert.equal(unicorn[1].applies?.[0].effect, "DRAW_COUNT");
});

test("Pendulum Treasure adds face-up to the Extra Deck; Barricadeborg Blocker adds a Continuous or Field Spell", () => {
  assert.equal(moves(effects(26237713)[0])[0].move, "TO_EXTRA_FACEUP");
  const delayed = moves(effects(13117073)[0])[0];
  assert.equal(delayed.move, "PLAYER_EFFECT");
  assert.deepEqual(moves(delayed.effect!)[0].card, { types: ["CONTINUOUS", "FIELD"], allTypes: ["SPELL"] });
});

test("this card destroying a monster by battle: \"that monster\" is the monster it destroyed", () => {
  const flare = card(87758525);
  assert.deepEqual(flare.summons?.[0].materials?.[1].card, { places: ["MZONE"], states: ["FACEUP"] });
  assert.deepEqual(moves(flare.effects![1])[0].amount, { number: "BASE_ATTACK", of: { who: "BATTLE_TARGET" } });
  // Goyo Guardian read "that monster" as this card before
  assert.deepEqual(moves(effects(7391448)[0])[0].cards, { who: "BATTLE_TARGET" });
});

test("Metalfoes Fusion: \"If this card is in your GY: You can shuffle it\" shuffles this card", () => {
  const gy = effects(73594093)[1];
  assert.deepEqual(gy.from, ["GRAVE"]);
  assert.deepEqual(moves(gy)[0].cards, { who: "THIS_CARD" });
});

test("Paleozoic Cambroraster: other monsters' effects, and a Trap Set from the Deck that can be activated this turn", () => {
  const cambro = effects(36346532);
  assert.deepEqual(cambro[0].applies?.[0].requires, [{ effect: { otherCards: true, types: ["MONSTER"] } }]);
  const [set, given] = cambro[1].does![1].moves!;
  assert.equal(set.move, "SET");
  assert.equal(given.move, "GIVE_EFFECT");
  assert.deepEqual(given.cards, set.cards);
  assert.deepEqual(
    given.effect?.applies?.map((applied) => applied.effect),
    ["TRAP_ACT_IN_SET_TURN", "QP_ACT_IN_SET_TURN"],
  );
});

test("own-number comparisons: Swordsoul's ATK equal to its own DEF, Jade Dragon Mech's changed Level", () => {
  const checked = { who: "CHECKED_CARD" };
  assert.deepEqual(moves(effects(74405783)[0])[0].card?.compare, [
    { value: { number: "ATTACK", of: checked }, is: "EQUAL", to: { number: "DEFENSE", of: checked } },
  ]);
  const jade = effects(69191257)[0];
  assert.equal(jade.modes?.length, 2);
  const instead = jade.does![1];
  assert.deepEqual(instead.requires?.[0], {
    atLeast: 1,
    of: {
      matching: {
        count: 1,
        from: { own: ["MZONE"] },
        card: {
          compare: [
            { value: { number: "LEVEL", of: checked }, is: "NOT_EQUAL", to: { number: "ORIGINAL_LEVEL", of: checked } },
          ],
          states: ["FACEUP"],
        },
        targetable: false,
      },
    },
  });
  // "Special Summon it instead": a Machine Tuner from the Deck, as the first way picks, not this card
  const summon = instead.moves![0];
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.deepEqual(summon.card, { races: ["MACHINE"], types: ["TUNER"] });
  assert.deepEqual(summon.from, { own: ["DECK"] });
});

test("Ningirsu: 1 card from each player's field, sent together", () => {
  const send = moves(effects(30194529)[1])[0];
  assert.equal(send.move, "TO_GRAVE");
  assert.deepEqual(send.count, { min: 2, max: 2 });
  assert.deepEqual(
    send.pickRequires?.map((c) => ("compare" in c ? c.compare.to : undefined)),
    [1, 1],
  );
});

test("Secreterion Dragon: own banished cards, the opponent's Special Summoned monsters, one Dragon and one Spellcaster", () => {
  const secreterion = effects(89851827);
  const loses = secreterion[0].applies?.[0].value as { computed: { times: number; per: { matching: { from: unknown } } } };
  assert.equal(loses.computed.times, -100);
  assert.deepEqual(loses.computed.per.matching.from, { own: ["REMOVED"] });
  assert.deepEqual(secreterion[1].applies?.[0].requires, [
    {
      effect: {
        types: ["MONSTER"],
        card: { summonedBy: ["SPECIAL"], races: ["DRAGON", "SPELLCASTER"], places: ["MZONE"], controller: "OPPONENT" },
      },
    },
  ]);
  const revive = secreterion[2];
  const need = revive.legal?.[0] as { of: { matching: { pickRequires?: unknown[] } } };
  assert.equal(need.of.matching.pickRequires?.length, 2);
  assert.deepEqual(revive.does?.[1].moves?.[0].card?.except, [{ moved: "SPECIAL_SUMMON" }]);
  assert.deepEqual(revive.does?.[1].moves?.[0].deckPlace, ["DECKBOT"]);
});

test("Predaplant Dragostapelia: Level 1 while it has a Predator Counter, and those monsters' activated effects negated", () => {
  const [counter, negate] = effects(69946549);
  const level = counter.does![1];
  assert.deepEqual(level.requires, [{ is: { cards: { ref: "TARGET" }, filter: { numbers: { LEVEL: { min: 2 } } } } }]);
  assert.deepEqual(level.moves?.[0].effect?.applies?.[0], {
    effect: "CHANGE_LEVEL",
    to: "THIS_CARD",
    value: 1,
    requires: [{ compare: { value: { counters: 0x1041, on: { who: "THIS_CARD" } }, is: "AT_LEAST", to: 1 } }],
  });
  assert.equal(negate.kind, "AUTO");
  assert.equal(negate.event, "CHAIN_SOLVING");
  assert.deepEqual(moves(negate)[0].cards, { who: "CHAIN_LINK" });
});

test("Infernal Strike Fighter: Main Phase 2, as many as possible, and the destroyed monsters' original Levels x 200", () => {
  const strike = effects(66122213)[0];
  assert.deepEqual(strike.requires, [{ phase: ["MAIN2"] }]);
  const [destroy, damage] = moves(strike);
  assert.equal(destroy.pick, "ALL");
  assert.deepEqual(damage.amount, {
    multiply: [{ sum: { cards: { moved: "DESTROY" }, number: "ORIGINAL_LEVEL" } }, 200],
  });
});

test("Haggard Lizardose: the original ATK of the monster its cost banished, and a draw if it was originally Reptile", () => {
  const haggard = effects(9763474)[0];
  assert.deepEqual(moves(haggard)[0].effect?.applies?.[0], {
    effect: "SET_ATTACK_FINAL",
    to: "THIS_CARD",
    value: { fixed: { number: "BASE_ATTACK", of: { moved: "BANISH" } } },
  });
  assert.deepEqual(haggard.does?.[1].requires, [
    { atLeast: 1, of: { among: { cards: { moved: "BANISH" }, card: { originalRaces: ["REPTILE"] } } } },
  ]);
});
