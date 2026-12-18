// Task 059: Grammar support for the 11 Xyz Toolbox, Rank-Up & Material Mechanics cards.
// Covers:
// - Attached-material interactions ("This card's Attribute is also treated as each of its attached materials' Attributes",
//   "Cannot be destroyed by battle with a monster of the same Attribute, also cannot be destroyed by the activated effects
//   of your opponent's monsters with the same Attribute", "detach 2 materials from a monster(s) on the field", "detach 1
//   material from a monster you control instead", "Detach 1 material from this card or take 3000 damage", "up to 2 Equip
//   Cards equipped to this card; attach them to this card as material")
// - Numbered / Rank-Up Xyz mechanics ("attach 1 \"Number\" Xyz Monster from your Extra Deck to this card that has a number
//   between \"101\" and \"107\" in its name", "Special Summon from your Extra Deck, 1 \"Number\" Xyz Monster that has a
//   number between \"101\" and \"107\" in its name, using this face-up card you control (this is treated as an Xyz Summon,
//   transfer its materials to the Summoned monster), but destroy it during your opponent's next End Phase", "1 Xyz Monster
//   you control that did not activate its effects in the Monster Zone this turn")
// - Halving battle damage & stat boosts ("Any battle damage this card inflicts to your opponent while it has material is
//   halved", "this card can attack directly, but when it does so using this effect, the battle damage inflicted to your
//   opponent is halved", "during the Battle Phase of this turn, Xyz Monsters you control gain ATK equal to their Rank x 100")
// - Conditions & limits ("monsters in their GY with the same Attribute as a monster in your GY", "While you have 7 or more
//   \"tellarknight\" monsters with different names in your GY and/or banishment", "Once per Chain, during your Main Phase
//   or your opponent's Battle Phase, if your opponent has more total cards in their hand and field than you do")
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

const XYZ_TOOLBOX_CODES = [
  22984000, // Mercurium the Living Quicksilver
  6195332, // Exstellarknight Constellar Ptolemy Ω7
  92517928, // Galaxy-Eyes Antimatter Dragon
  39030163, // Galaxy-Eyes Full Armor Photon Dragon
  64626565, // Dark Ceruvim Irisfil
  53701457, // Number 28: Titanic Moth
  92015800, // Number 76: Harmonizer Gradielle
  46772449, // Evilswarm Exciton Knight
  71100270, // Goblin's Crazy Beast
  34876719, // N.As.H. Knight
  61374414, // CXyz N.As.Ch. Knight
] as const;

test("all 11 Xyz Toolbox & Rank-Up target cards read completely with 0 ambiguities", () => {
  for (const code of XYZ_TOOLBOX_CODES) {
    const parsed = card(code);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 1, `${code} should have at least 1 effect`);
    assert.equal(parsed.rules.unread, undefined, `${code} (${parsed.name}) should have no unread rules`);
    for (const effect of parsed.effects ?? []) {
      assert.equal(effect.unread, undefined, `${code} (${parsed.name}) should have no unread effects`);
    }
  }
});

test("22984000 Mercurium the Living Quicksilver: GY same-Attribute lock and End Phase detach-or-3000-damage", () => {
  const parsed = card(22984000);
  assert.equal(parsed.effects?.length, 3);

  const lock = parsed.effects![1];
  assert.equal(lock.kind, "CONTINUOUS");
  assert.deepEqual(lock.requires, [
    { atLeast: 1, of: { cards: { who: "MATERIALS_OF", of: { who: "THIS_CARD" } } } },
  ]);
  assert.deepEqual(lock.applies, [
    {
      effect: "CANNOT_ACTIVATE",
      to: { players: "OPPONENT" },
      requires: [
        {
          effect: {
            types: ["MONSTER"],
            card: {
              places: ["GRAVE"],
              controller: "OPPONENT",
              needs: [
                {
                  count: 1,
                  from: { own: ["GRAVE"] },
                  card: {
                    types: ["MONSTER"],
                    none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: { who: "CHECKED_CARD" } }] }],
                  },
                  targetable: false,
                },
              ],
            },
          },
        },
      ],
    },
  ]);

  const maintenance = parsed.effects![2];
  assert.equal(maintenance.kind, "TRIGGER");
  assert.equal(maintenance.event, "PHASE_END");
  assert.equal(maintenance.does?.length, 2);
  assert.equal(maintenance.does![0].optional, true);
  assert.equal(maintenance.does![0].moves?.[0].move, "DETACH");
  assert.equal(maintenance.does![1].link, "OTHERWISE");
  assert.equal(maintenance.does![1].optional, false);
  assert.deepEqual(maintenance.does![1].moves?.[0], {
    move: "DAMAGE",
    amount: 3000,
    player: "OWN",
    reasons: ["EFFECT"],
  });
});

test("6195332 Exstellarknight Constellar Ptolemy Ω7: 7+ different-named tellarknight GY/banishment condition", () => {
  const parsed = card(6195332);
  assert.equal(parsed.summons?.length, 2);
  assert.equal(parsed.summons![1].kind, "CONDITION");
  assert.equal(parsed.effects?.length, 2);

  const buff = parsed.effects![0];
  assert.equal(buff.kind, "CONTINUOUS");
  assert.deepEqual(buff.requires, [
    {
      atLeast: 7,
      of: {
        different: {
          cards: {
            all: {
              from: { own: ["GRAVE", "REMOVED"] },
              card: { archetypes: [0x9c], types: ["MONSTER"], states: ["FACEUP"] },
            },
          },
          by: "NAME",
        },
      },
    },
  ]);
  assert.equal(buff.applies?.length, 3);
  assert.equal(buff.applies![0].effect, "UPDATE_ATTACK");
  assert.equal(buff.applies![0].value, 2700);
  assert.equal(buff.applies![1].effect, "UPDATE_DEFENSE");
  assert.equal(buff.applies![1].value, 2700);
  assert.equal(buff.applies![2].effect, "IMMUNE_EFFECT");
});

test("92517928 Galaxy-Eyes Antimatter Dragon: halved battle damage while it has material & double-attack + Type mill", () => {
  const parsed = card(92517928);
  assert.equal(parsed.effects?.length, 2);

  const halve = parsed.effects![0];
  assert.equal(halve.kind, "CONTINUOUS");
  assert.deepEqual(halve.requires, [
    { atLeast: 1, of: { cards: { who: "MATERIALS_OF", of: { who: "THIS_CARD" } } } },
  ]);
  assert.deepEqual(halve.applies, [
    {
      effect: "CHANGE_BATTLE_DAMAGE",
      to: "THIS_CARD",
      value: "HALF_DAMAGE",
      requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
    },
  ]);

  const ign = parsed.effects![1];
  assert.equal(ign.kind, "IGNITION");
  assert.equal(ign.cost?.[0].move, "DETACH");
  assert.equal(ign.does?.length, 2);
  assert.deepEqual(ign.does![0].moves?.[0].cards, { who: "THIS_CARD" });
  assert.equal(ign.does![1].link, "THEN");
  assert.deepEqual(ign.does![1].requires, [
    { is: { cards: { ref: "CHOSEN1" }, filter: { types: ["MONSTER"] } } },
  ]);
  assert.deepEqual(ign.does![1].moves?.[0].card, {
    types: ["MONSTER"],
    none: [{ relations: [{ property: "RACE", differsFrom: { ref: "CHOSEN1" } }] }],
  });
});

test("39030163 Galaxy-Eyes Full Armor Photon Dragon: attach up to 2 Equip Cards equipped to this card", () => {
  const parsed = card(39030163);
  assert.equal(parsed.effects?.length, 2);
  const attach = moves(parsed.effects![0])[0];
  assert.equal(attach.move, "ATTACH");
  assert.equal(attach.pick, "TARGETED");
  assert.deepEqual(attach.count, { min: 1, max: 2 });
  assert.deepEqual(attach.from, { own: ["SZONE"], opponent: ["SZONE"] });
  assert.deepEqual(attach.card?.among, [{ who: "EQUIPS_OF", of: { who: "THIS_CARD" } }]);
  assert.deepEqual(attach.to, { who: "THIS_CARD" });
});

test("64626565 Dark Ceruvim Irisfil: Rank-Up condition, Battle Phase Rank x 100 ATK boost, and detach replacement", () => {
  const parsed = card(64626565);
  assert.equal(parsed.summons?.length, 2);
  assert.deepEqual(parsed.summons![1].materials?.[0].card, {
    types: ["XYZ"],
    none: [{ states: ["ACTIVATED_EFFECT_IN_MZONE_THIS_TURN"] }],
  });

  const boost = parsed.effects![0];
  assert.equal(boost.kind, "TRIGGER");
  const playerEff = moves(boost)[0];
  assert.equal(playerEff.move, "PLAYER_EFFECT");
  assert.deepEqual(playerEff.until, ["END_PHASE"]);
  assert.deepEqual(playerEff.effect?.applies?.[0], {
    effect: "UPDATE_ATTACK",
    to: { places: { own: ["MZONE"] } },
    cards: { types: ["XYZ"], states: ["FACEUP"] },
    value: { value: { multiply: [{ number: "RANK", of: { who: "AFFECTED_CARD" } }, 100] } },
    requires: [{ phase: ["BATTLE_START", "BATTLE_STEP", "DAMAGE", "DAMAGE_CAL", "BATTLE"] }],
  });

  const replace = parsed.effects![1];
  assert.equal(replace.kind, "AUTO");
  assert.equal(replace.event, "DESTROY_REPLACE");
  const detach = moves(replace)[0];
  assert.equal(detach.move, "DETACH");
  assert.deepEqual(detach.from, { own: ["OVERLAY"] });
  assert.deepEqual(detach.card, {});
});

test("53701457 Number 28: Titanic Moth: conditional direct attack with halved battle damage", () => {
  const parsed = card(53701457);
  assert.equal(parsed.effects?.length, 2);
  const direct = parsed.effects![0];
  assert.equal(direct.kind, "CONTINUOUS");
  assert.equal(direct.applies?.length, 2);
  assert.equal(direct.applies![0].effect, "DIRECT_ATTACK");
  assert.deepEqual(direct.applies![1], {
    effect: "CHANGE_BATTLE_DAMAGE",
    to: "THIS_CARD",
    value: "HALF_DAMAGE",
    requires: [
      { player: { which: "EVENT", is: "OPPONENT" } },
      { not: { exists: { who: "ATTACK_TARGET" } } },
      {
        atLeast: 1,
        of: { matching: { count: 1, from: { opponent: ["MZONE"] }, card: {}, targetable: false } },
      },
    ],
  });
});

test("92015800 Number 76: Harmonizer Gradielle: material Attribute inheritance and same-Attribute battle/effect protection", () => {
  const parsed = card(92015800);
  assert.equal(parsed.effects?.length, 3);

  const attr = parsed.effects![0];
  assert.equal(attr.kind, "CONTINUOUS");
  assert.deepEqual(attr.applies, [
    {
      effect: "ADD_ATTRIBUTE",
      to: "THIS_CARD",
      value: { value: { attribute: { who: "MATERIALS_OF", of: { who: "THIS_CARD" } } } },
    },
  ]);

  const protection = parsed.effects![1];
  assert.equal(protection.kind, "CONTINUOUS");
  assert.equal(protection.applies?.length, 2);
  assert.deepEqual(protection.applies![0], {
    effect: "INDESTRUCTABLE_BATTLE",
    to: "THIS_CARD",
    value: {
      types: ["MONSTER"],
      none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: { who: "AFFECTED_CARD" } }] }],
    },
  });
  assert.deepEqual(protection.applies![1], {
    effect: "INDESTRUCTABLE_EFFECT",
    to: "THIS_CARD",
    value: 1,
    requires: [
      {
        effect: {
          player: "OPPONENT",
          types: ["MONSTER"],
          activated: true,
          card: {
            none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: { who: "AFFECTED_CARD" } }] }],
          },
        },
      },
    ],
  });
});

test("46772449 Evilswarm Exciton Knight: Once per Chain, dual phase, hand+field comparison, and opponent takes no damage", () => {
  const parsed = card(46772449);
  assert.equal(parsed.effects?.length, 1);
  const eff = parsed.effects![0];
  assert.equal(eff.kind, "QUICK");
  assert.equal(eff.limit?.per, "CHAIN");
  assert.deepEqual(eff.requires, [
    {
      any: [
        { all: [{ turn: "OWN" }, { phase: ["MAIN1", "MAIN2"] }] },
        {
          all: [
            { turn: "OPPONENT" },
            { phase: ["BATTLE_START", "BATTLE_STEP", "DAMAGE", "DAMAGE_CAL", "BATTLE"] },
          ],
        },
      ],
    },
    {
      compare: {
        value: {
          countOf: {
            matching: { count: 1, from: { opponent: ["HAND", "ONFIELD"] }, card: {}, targetable: false },
          },
        },
        is: "MORE",
        to: {
          countOf: {
            matching: { count: 1, from: { own: ["HAND", "ONFIELD"] }, card: {}, targetable: false },
          },
        },
      },
    },
  ]);
  const noDmg = eff.does?.[1]?.moves?.[0];
  assert.equal(noDmg?.move, "PLAYER_EFFECT");
  assert.deepEqual(noDmg?.effect?.applies, [
    { effect: "CHANGE_DAMAGE", to: { players: "OPPONENT" }, value: 0 },
    { effect: "NO_EFFECT_DAMAGE", to: { players: "OPPONENT" }, value: 0 },
  ]);
});

test("71100270 Goblin's Crazy Beast: detach 2 materials from a monster(s) on the field and attach targeted Spell/Trap", () => {
  const parsed = card(71100270);
  assert.equal(parsed.effects?.length, 3);
  const eff = parsed.effects![0];
  assert.equal(eff.kind, "QUICK");
  assert.equal(eff.does?.length, 2);
  assert.equal(eff.does![0].moves?.[0].move, "DETACH");
  assert.deepEqual(eff.does![0].moves?.[0].count, { min: 2, max: 2 });
  assert.deepEqual(eff.does![0].moves?.[0].from, { own: ["OVERLAY"], opponent: ["OVERLAY"] });
  assert.equal(eff.does![1].link, "AND_IF_YOU_DO");
  assert.equal(eff.does![1].moves?.[0].move, "ATTACH");
});

test("34876719 N.As.H. Knight: attach Number 101-107 from Extra Deck with trailing NAME_NUMBER filter", () => {
  const parsed = card(34876719);
  assert.equal(parsed.effects?.length, 2);
  const eff = parsed.effects![1];
  assert.equal(eff.kind, "QUICK");
  const firstAttach = eff.does?.[0]?.moves?.[0];
  assert.equal(firstAttach?.move, "ATTACH");
  assert.deepEqual(firstAttach?.from, { own: ["EXTRA"] });
  assert.deepEqual(firstAttach?.card?.numbers, { NAME_NUMBER: { min: 101, max: 107 } });
  assert.deepEqual(firstAttach?.to, { who: "THIS_CARD" });
  const secondAttach = eff.does?.[1]?.moves?.[0];
  assert.equal(secondAttach?.move, "ATTACH");
  assert.deepEqual(secondAttach?.to, { who: "THIS_CARD" });
});

test("61374414 CXyz N.As.Ch. Knight: Rank-Up Number 101-107 using this face-up card and destroy during opponent's next End Phase", () => {
  const parsed = card(61374414);
  assert.equal(parsed.effects?.length, 2);
  const eff = parsed.effects![1];
  assert.equal(eff.kind, "IGNITION");
  const allMoves = moves(eff);
  assert.equal(allMoves.length, 2);
  assert.equal(allMoves[0].move, "SPECIAL_SUMMON");
  assert.deepEqual(allMoves[0].summonType, ["XYZ"]);
  assert.deepEqual(allMoves[0].to, { who: "THIS_CARD" });
  assert.deepEqual(allMoves[0].card?.numbers, { NAME_NUMBER: { min: 101, max: 107 } });
  assert.equal(allMoves[1].move, "PLAYER_EFFECT");
  assert.deepEqual(allMoves[1].until, ["OPPONENT_NEXT_END_PHASE"]);
  assert.deepEqual(allMoves[1].effect?.requires, [{ turn: "OPPONENT" }]);
  assert.equal(allMoves[1].effect?.does?.[0].moves?.[0].move, "DESTROY");
});
