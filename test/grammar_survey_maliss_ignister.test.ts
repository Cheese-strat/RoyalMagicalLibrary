// Task 019: the Maliss and Cyberse/@Ignister slice of the survey. Covers Trap activation-the-turn-it-was-Set conditions
// ("You can activate this card the turn it was Set, by ..."), reverse Link-pointer ("that point(s) to this card") and
// co-link ("co-linked to this card") filters, "While this card points to a monster", "This Link Summoned card ...",
// "Special Summon as many ... as possible to your zones this card points to", "this card gains N ATK for each",
// "double its ATK", "SWAP_BASE_AD", "BATTLE_DESTROY_REDIRECT", "can only target X for attacks", "negate that card's
// effect", "with a different name than the cards in your GY", "both this card in your hand and that monster", and
// "1 Link Monster that was used as its Link Material" / "this card gains ATK equal to ...".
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

test("Maliss <C> MTP-07 (94722358) & TB-11 (57111661): Trap activate-turn-set CONDITION with cost + TB-11 rest-of-turn rider across both modes", () => {
  const [mtpCond, mtpAct] = card(94722358).effects!;
  assert.equal(mtpCond.kind, "CONDITION");
  assert.deepEqual(mtpCond.flags, ["CANNOT_DISABLE", "UNCOPYABLE", "SET_AVAILABLE"]);
  assert.deepEqual(mtpCond.applies, [{ effect: "TRAP_ACT_IN_SET_TURN", to: "THIS_CARD" }]);
  assert.equal(mtpCond.cost![0].move, "BANISH");
  assert.deepEqual(mtpCond.cost![0].from, { own: ["MZONE"] });
  assert.equal(mtpAct.kind, "ACTIVATE");
  assert.equal(mtpAct.does![1].link, "THEN");
  assert.equal(mtpAct.does![1].optional, true);

  const [tbCond, tbAct] = card(57111661).effects!;
  assert.equal(tbCond.kind, "CONDITION");
  assert.deepEqual(tbCond.flags, ["CANNOT_DISABLE", "UNCOPYABLE", "SET_AVAILABLE"]);
  assert.equal(tbAct.kind, "ACTIVATE");
  assert.equal(tbAct.modes!.length, 2);
  // Rider applies to whichever mode Special Summoned a monster via { moved: "SPECIAL_SUMMON" }
  const riderPart = tbAct.does!.at(-1)!;
  assert.equal(riderPart.mode, undefined);
  assert.equal(riderPart.link, "AND");
  assert.deepEqual(riderPart.moves![0].cards, { moved: "SPECIAL_SUMMON" });
  assert.deepEqual(
    riderPart.moves![0].effect!.applies!.map((a) => a.effect),
    ["CANNOT_ATTACK", "CANNOT_TRIGGER"],
  );
  assert.deepEqual(riderPart.moves![0].until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
});

test("Maliss Pawns (96676583, 32061192, 20938824, 69272449): reverse Link pointer POINTS_TO_THIS, BATTLE_DESTROY_REDIRECT, and different name than GY", () => {
  const [chessyRule, chessyIgn, chessyBan] = card(96676583).effects!;
  assert.equal(chessyRule.kind, "CONTINUOUS");
  assert.deepEqual(chessyRule.applies, [
    {
      effect: "BATTLE_DESTROY_REDIRECT",
      to: { places: { own: ["MZONE"], opponent: ["MZONE"] } },
      cards: { archetypes: [0x1bf], types: ["LINK"], states: ["POINTS_TO_THIS", "FACEUP"] },
      value: "LOCATION_REMOVED",
    },
  ]);
  assert.equal(chessyIgn.kind, "IGNITION");
  assert.equal(chessyBan.event, "REMOVE");
  assert.deepEqual(chessyBan.cost, [{ move: "PAY_LP", reasons: ["COST"], amount: 300, player: "OWN" }]);

  const [dormouseRule] = card(32061192).effects!;
  assert.equal(dormouseRule.applies![0].effect, "INDESTRUCTABLE_EFFECT");
  assert.deepEqual(dormouseRule.applies![0].cards!.states, ["POINTS_TO_THIS", "FACEUP"]);

  const [marchRule, marchHand, marchBan] = card(20938824).effects!;
  assert.equal(marchRule.applies![0].effect, "CANNOT_BE_EFFECT_TARGET");
  assert.deepEqual(marchRule.applies![0].cards!.states, ["POINTS_TO_THIS", "FACEUP"]);
  assert.equal(marchHand.kind, "QUICK");
  assert.deepEqual(marchHand.from, ["HAND"]);
  assert.equal(marchBan.event, "REMOVE");

  const [rabbitRule, rabbitNorm, rabbitSp] = card(69272449).effects!;
  assert.equal(rabbitRule.applies![0].effect, "AVOID_BATTLE_DAMAGE");
  assert.deepEqual(rabbitRule.applies![0].cards!.states, ["POINTS_TO_THIS", "FACEUP"]);
  assert.equal(rabbitNorm.event, "SUMMON_SUCCESS");
  assert.equal(rabbitSp.event, "SPSUMMON_SUCCESS");
  const setMove = moves(rabbitNorm)[0];
  assert.equal(setMove.move, "SET");
  assert.deepEqual(setMove.card!.relations, [
    { property: "NAME", differsFrom: { all: { from: { own: ["GRAVE"] }, card: {} } } },
  ]);
});

test("Maliss <Q> Red Ransom (68059897) & Maliss in Underground (68337209): SWAP_BASE_AD, banished distinct count, and attack target restriction", () => {
  const [ransomRule, ransomSp, ransomBan] = card(68059897).effects!;
  assert.equal(ransomRule.kind, "CONTINUOUS");
  assert.deepEqual(ransomRule.applies, [
    {
      effect: "SWAP_BASE_AD",
      to: { places: { opponent: ["MZONE"] } },
      cards: { types: ["EFFECT"], states: ["FACEUP"] },
    },
  ]);
  assert.deepEqual(ransomRule.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["MZONE"], opponent: ["MZONE"] },
          card: { states: ["LINKED_TO_THIS"] },
          targetable: false,
        },
      },
    },
  ]);
  assert.equal(ransomSp.event, "SPSUMMON_SUCCESS");
  assert.equal(ransomBan.event, "REMOVE");

  const [ugAct, ugAtk, ugLock] = card(68337209).effects!;
  assert.equal(ugAct.kind, "ACTIVATE");
  assert.equal(ugAtk.applies![0].effect, "UPDATE_ATTACK");
  assert.equal(ugAtk.applies![0].value, 3000);
  assert.deepEqual(ugAtk.requires, [
    {
      atLeast: 3,
      of: {
        different: {
          cards: {
            all: {
              from: { own: ["REMOVED"] },
              card: { archetypes: [0x1bf], types: ["TRAP"], states: ["FACEUP"] },
            },
          },
          by: "NAME",
        },
      },
    },
  ]);
  assert.deepEqual(
    ugLock.applies!.map((a) => a.effect),
    ["CANNOT_SELECT_BATTLE_TARGET", "CANNOT_DIRECT_ATTACK"],
  );
});

test("Allied Code Talker @Ignister (39138610), Cyberse Wicckid (52698008), Firewall Dragon (5043010), Linguriboh (24842059), Wizard @Ignister (3723262)", () => {
  const [alliedSp, alliedNeg] = card(39138610).effects!;
  assert.equal(alliedSp.event, "SPSUMMON_SUCCESS");
  const [summonAll, gainAtk] = moves(alliedSp);
  assert.equal(summonAll.move, "SPECIAL_SUMMON");
  assert.equal(summonAll.count, "ALL");
  assert.deepEqual(summonAll.card!.numbers, { ATTACK: { is: [2300] } });
  assert.deepEqual(summonAll.zones, ["LINKED_BY_THIS"]);
  assert.equal(gainAtk.move, "GIVE_EFFECT");
  assert.deepEqual(gainAtk.effect!.applies![0].value, {
    fixed: { multiply: [500, { countOf: { cards: { ref: "ALL1" } } }] },
  });
  assert.equal(alliedNeg.kind, "QUICK");
  assert.equal(alliedNeg.cost![0].move, "TRIBUTE");
  assert.deepEqual(alliedNeg.cost![0].from, { own: ["MZONE"] });

  const [wicckidSelf, wicckidLink, wicckidTrig] = card(52698008).effects!;
  assert.deepEqual(
    wicckidSelf.applies!.map((a) => a.effect),
    ["INDESTRUCTABLE_BATTLE", "INDESTRUCTABLE_EFFECT"],
  );
  assert.deepEqual(wicckidSelf.requires, [{ is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["LINK"] } } }]);
  assert.equal(wicckidLink.applies![0].effect, "INDESTRUCTABLE_EFFECT");
  assert.equal(wicckidTrig.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(wicckidTrig.from, ["MZONE"]);
  assert.equal(wicckidTrig.flags!.includes("DAMAGE_STEP"), false);

  const [fwBounce, fwBattle, fwGy] = card(5043010).effects!;
  assert.equal(fwBounce.kind, "QUICK");
  assert.deepEqual(moves(fwBounce)[0].from, { own: ["MZONE", "GRAVE"], opponent: ["MZONE", "GRAVE"] });
  assert.equal(fwBattle.event, "BATTLE_DESTROYED");
  assert.equal(fwGy.event, "TO_GRAVE");
  assert.equal(fwBattle.limit!.counter, fwGy.limit!.counter);

  const [lingNeg, lingGy] = card(24842059).effects!;
  assert.equal(lingNeg.kind, "QUICK");
  assert.equal(moves(lingNeg)[0].move, "NEGATE_EFFECT");
  assert.equal(lingGy.kind, "QUICK");
  assert.deepEqual(lingGy.from, ["GRAVE"]);

  const [wizHand, wizPos] = card(3723262).effects!;
  assert.equal(wizHand.kind, "IGNITION");
  assert.deepEqual(wizHand.from, ["HAND"]);
  assert.deepEqual(moves(wizHand)[0].cards, { cards: [{ who: "THIS_CARD" }, { ref: "TARGET" }] });
  assert.deepEqual(moves(wizHand)[0].position, ["FACEUP_DEFENSE"]);
  assert.equal(wizPos.kind, "IGNITION");
  assert.deepEqual(wizPos.from, ["MZONE", "GRAVE"]);
  assert.equal(moves(wizPos)[0].move, "CHANGE_POSITION");
});

test("Maliss <Q> Hearts Crypter (21848500): conditional unnegatability as a sibling CONDITION effect + double its ATK", () => {
  const [crypterQuick, crypterCond, crypterBan] = card(21848500).effects!;
  assert.equal(crypterQuick.kind, "QUICK");
  assert.equal(crypterQuick.limit!.counter, 0);
  assert.equal(crypterCond.kind, "CONDITION");
  assert.deepEqual(crypterCond.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  assert.deepEqual(crypterCond.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["MZONE"], opponent: ["MZONE"] },
          card: { states: ["LINKED_TO_THIS"] },
          targetable: false,
        },
      },
    },
  ]);
  assert.deepEqual(crypterCond.applies, [
    { effect: "CANNOT_INACTIVATE", to: "DUEL", requires: [{ sameEffect: ["CHAIN_LINK", 1] }] },
    { effect: "CANNOT_DISEFFECT", to: "DUEL", requires: [{ sameEffect: ["CHAIN_LINK", 1] }] },
  ]);
  assert.equal(crypterBan.event, "REMOVE");
  assert.equal(crypterBan.limit!.counter, 1);
  assert.deepEqual(crypterBan.cost, [{ move: "PAY_LP", reasons: ["COST"], amount: 900, player: "OWN" }]);
  const [sp, dbl] = moves(crypterBan);
  assert.equal(sp.move, "SPECIAL_SUMMON");
  assert.equal(dbl.move, "GIVE_EFFECT");
  // Doubling sets the ATK over every earlier change (ruling: a-halved-atk-is-set-or-final)
  assert.deepEqual(dbl.effect!.applies![0], {
    effect: "SET_ATTACK_FINAL",
    to: "THIS_CARD",
    value: { fixed: { multiply: [{ number: "ATTACK", of: { who: "THIS_CARD" } }, 2] } },
  });
});

test("Accesscode Talker (86066372): card-wide CHAIN_LIMIT on all activated effects, Link Material ATK gain, and same-Attribute cost-banish lock", () => {
  const [atkTrig, desIgn] = card(86066372).effects!;
  assert.equal(atkTrig.kind, "TRIGGER");
  assert.equal(atkTrig.event, "SPSUMMON_SUCCESS");
  assert.equal(atkTrig.targets, true);
  assert.deepEqual(atkTrig.onActivation, [
    { move: "CHAIN_LIMIT", reasons: ["EFFECT"], canRespond: "YOU", until: ["THIS_CHAIN_LINK"] },
  ]);
  assert.deepEqual(moves(atkTrig)[0].effect!.applies![0], {
    effect: "UPDATE_ATTACK",
    to: "THIS_CARD",
    value: { fixed: { multiply: [{ number: "LINK", of: { ref: "TARGET" } }, 1000] } },
  });

  assert.equal(desIgn.kind, "IGNITION");
  assert.deepEqual(desIgn.onActivation, [
    { move: "CHAIN_LIMIT", reasons: ["EFFECT"], canRespond: "YOU", until: ["THIS_CHAIN_LINK"] },
  ]);
  assert.equal(desIgn.cost![0].move, "BANISH");
  const [destroyMove, lockMove] = moves(desIgn);
  assert.equal(destroyMove.move, "DESTROY");
  assert.equal(lockMove.move, "PLAYER_EFFECT");
  assert.deepEqual(lockMove.until, ["END_PHASE"]);
  assert.deepEqual(lockMove.effect!.applies, [
    {
      effect: "CANNOT_REMOVE",
      to: { players: "OWN" },
      cards: {
        types: ["MONSTER"],
        none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: { moved: "BANISH" } }] }],
      },
      requires: [
        { reasons: ["COST"] },
        { effect: { activated: true, card: { names: [86066372] } } },
      ],
    },
  ]);
});
