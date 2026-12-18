// Task 056: Grammar support for the 13 Ars Magna Light & Darkness Ritual, Theorealize, and Chaos/Dark Magician cards.
// Covers:
// - Ritual summoning & support ("This card can be used to Ritual Summon <A> or <B>", GY banish extraMaterials,
//   entire-Tribute EFFECT_RITUAL_LEVEL, "whose name is mentioned on that card", "that mentions that Spell's name",
//   "you do not control any face-up monsters, other than Ritual Monsters")
// - Protections, locks & Chain limits ("Unaffected by your opponent's activated effects, unless they target this card",
//   "This card's activation and effect cannot be negated.", "You cannot activate these effects of <Name> in the same Chain.",
//   "but you cannot activate cards, or the effects of cards, with that name for the rest of this turn.",
//   "The next battle or effect damage you take this turn will become 0.")
// - Multi-card & parameterised moves ("banish it face-down", "in the GYs and/or face-up banishment",
//   "Each player can Special Summon 1 DARK Spellcaster monster from their hand or Deck (but neither player can activate
//   their effects this turn)", "Add to your hand or Special Summon 1 ...", "declare a Level from 1 to 10; that monster
//   becomes that Level until the end of this turn", "each player places cards from their hand on the bottom of the Deck
//   in any order equal to the number returned to their hand", "At the start of your Main Phase 1 or 2: ... for each
//   targeted card, banish 1 ... or 6 ..., face-down", "with a different name than the returned monster, ignoring its
//   Summoning conditions", and "Must be either Fusion Summoned, or Special Summoned (from your Extra Deck) during the
//   turn a Spell Card or effect is activated, by banishing ... as material.")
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

const ARS_MAGNA_RITUAL_TARGET_CODES = [
  44001993, // Magician of Dark Chaos - Black Chaos
  24088928, // Skull Archfiend of Chaos
  97462632, // Griffoh
  78010363, // Witch of the Black Forest
  33599853, // Light and Darkness Ritual
  41350417, // Dark Magical Curtain
  27285068, // Theorealize Liberation
  94326720, // Theorealize Overdrive
  24461358, // Ragged Records of Rites
  2729965, // Spatial Trunade
  66236707, // Gordian Slicer
  24749710, // Mind Shuffle
  59400890, // Dark Magician of Destruction
] as const;

test("all 13 Ars Magna Light & Darkness Ritual target cards read completely with 0 ambiguities", () => {
  for (const code of ARS_MAGNA_RITUAL_TARGET_CODES) {
    const parsed = card(code);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 1, `${code} should have at least 1 effect`);
    assert.equal(parsed.rules.unread, undefined, `${code} (${parsed.name}) should have no unread rules`);
    for (const eff of parsed.effects ?? []) {
      assert.equal(eff.unread, undefined, `${code} (${parsed.name}) should have no unread effects`);
    }
  }
});

test("Magician of Dark Chaos - Black Chaos (44001993): conditional non-targeting immunity, S/T protection, face-down banish", () => {
  const parsed = card(44001993);
  assert.ok(parsed.rules.listed?.mentions?.includes(33599853));
  const [prot, onSS, banish] = parsed.effects!;
  assert.equal(prot.kind, "CONTINUOUS");
  assert.deepEqual(prot.applies?.[0], {
    effect: "IMMUNE_EFFECT",
    to: "THIS_CARD",
    requires: [
      { effect: { player: "OPPONENT", activated: true } },
      { not: { contains: { group: { who: "CHAIN_LINK_TARGETS" }, card: { who: "THIS_CARD" } } } },
    ],
  });
  assert.ok(prot.applies?.some((a) => a.effect === "INDESTRUCTABLE_EFFECT"));
  assert.ok(prot.applies?.some((a) => a.effect === "CANNOT_REMOVE"));
  assert.equal(onSS.kind, "TRIGGER");
  assert.equal(banish.kind, "IGNITION");
  assert.equal(banish.targets, true);
  assert.deepEqual(moves(banish)[0].position, ["FACEDOWN"]);
});

test("Skull Archfiend of Chaos (24088928): GYs/face-up banishment target with including, and mentionedBy Ritual search", () => {
  const [ss, search] = card(24088928).effects!;
  assert.equal(ss.kind, "IGNITION");
  assert.deepEqual(ss.from, ["HAND", "GRAVE"]);
  const [toDeck, summon] = moves(ss);
  assert.equal(toDeck.move, "TO_DECK");
  assert.deepEqual(toDeck.from, { own: ["GRAVE", "REMOVED"], opponent: ["GRAVE", "REMOVED"] });
  assert.ok(toDeck.pickRequires?.length === 1);
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.equal(search.kind, "TRIGGER");
  assert.equal(search.cost?.[0].move, "TO_GRAVE");
  const addMove = moves(search)[0];
  assert.equal(addMove.move, "TO_HAND");
  assert.deepEqual(addMove.card?.mentionedBy, [{ ref: "CHOSEN1" }]);
});

test("Griffoh (97462632): next battle/effect damage becomes 0, Set Quick-Play/Trap activatable this turn, UNCLASSIFIED RITUAL_LEVEL", () => {
  const [quick, ritualLv] = card(97462632).effects!;
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.modes?.length, 2);
  const mode1Moves = quick.does!.filter((p) => p.mode === 1).flatMap((p) => p.moves ?? []);
  assert.equal(mode1Moves[0].move, "PLAYER_EFFECT");
  assert.deepEqual(mode1Moves[0].until, ["END_PHASE"]);
  assert.equal(mode1Moves[0].effect?.event, "DAMAGE_REPLACE");
  assert.deepEqual(mode1Moves[0].effect?.replaces, {
    damage: { player: "OWN", reasons: ["BATTLE", "EFFECT"] },
  });
  assert.equal(mode1Moves[0].effect?.limit?.count, 1);

  const mode2Moves = quick.does!.filter((p) => p.mode === 2).flatMap((p) => p.moves ?? []);
  assert.equal(mode2Moves[0].move, "SET");
  assert.deepEqual(mode2Moves[0].card?.anyOf, [
    { types: ["QUICKPLAY"], allTypes: ["SPELL"] },
    { types: ["TRAP"] },
  ]);
  assert.deepEqual(mode2Moves[0].card?.mentions, [33599853]);
  assert.equal(mode2Moves[1].move, "GIVE_EFFECT");
  assert.ok(mode2Moves[1].effect?.applies?.some((a) => a.effect === "QP_ACT_IN_SET_TURN"));
  assert.ok(mode2Moves[1].effect?.applies?.some((a) => a.effect === "TRAP_ACT_IN_SET_TURN"));

  assert.equal(ritualLv.kind, "UNCLASSIFIED");
  assert.deepEqual(ritualLv.applies, [
    {
      effect: "RITUAL_LEVEL",
      to: "THIS_CARD",
      requires: [
        {
          is: {
            cards: { who: "CHECKED_CARD" },
            filter: {
              numbers: { LEVEL: { is: [8] } },
              types: ["RITUAL"],
            },
          },
        },
      ],
    },
  ]);
});

test("Witch of the Black Forest (78010363): search + rest-of-turn CANNOT_ACTIVATE lock for searched name", () => {
  const [search] = card(78010363).effects!;
  assert.equal(search.kind, "TRIGGER");
  assert.equal(search.mandatory, true);
  const [addMove, lockMove] = moves(search);
  assert.equal(addMove.move, "TO_HAND");
  assert.equal(lockMove.move, "PLAYER_EFFECT");
  assert.deepEqual(lockMove.until, ["END_PHASE"]);
  assert.deepEqual(lockMove.effect?.applies, [
    {
      effect: "CANNOT_ACTIVATE",
      to: { players: "OWN" },
      requires: [{ effect: { card: { names: [{ code: { ref: "CHOSEN1" } }] } } }],
    },
  ]);
});

test("Light and Darkness Ritual (33599853): Ritual Summon either named monster with GY banish extraMaterials", () => {
  const [ritual, gyAdd] = card(33599853).effects!;
  assert.equal(ritual.kind, "ACTIVATE");
  const [ritMove] = moves(ritual);
  assert.equal(ritMove.move, "RITUAL_SUMMON");
  assert.deepEqual(ritMove.card?.names, [44001993, 70405001]);
  assert.equal(ritMove.levels, "AT_LEAST");
  assert.deepEqual(ritMove.extraMaterials, [
    {
      to: { all: { from: { own: ["GRAVE"] }, card: { types: ["MONSTER"] } } },
      materialMove: "BANISH",
    },
  ]);
  assert.equal(gyAdd.kind, "IGNITION");
  assert.deepEqual(gyAdd.from, ["GRAVE"]);
});

test("Dark Magical Curtain (41350417): each player optional DARK Spellcaster Summon + conditional original-name follow-up", () => {
  const [act] = card(41350417).effects!;
  assert.equal(act.kind, "ACTIVATE");
  const [ownPart, oppPart, followPart] = act.does!;
  assert.equal(ownPart.optional, true);
  assert.equal(ownPart.moves?.[0].move, "SPECIAL_SUMMON");
  assert.equal(ownPart.moves?.[1].move, "GIVE_EFFECT");
  assert.equal(oppPart.optional, true);
  assert.equal(oppPart.decides, "OPPONENT");
  assert.equal(oppPart.moves?.[0].move, "SPECIAL_SUMMON");
  assert.equal(oppPart.moves?.[0].by, "OPPONENT");
  assert.equal(followPart.link, "THEN");
  assert.equal(followPart.optional, true);
  assert.deepEqual(followPart.requires, [
    {
      atLeast: 1,
      of: {
        among: {
          cards: { moved: "SPECIAL_SUMMON", by: "OWN" },
          card: { types: ["MONSTER"], originalNames: [46986414, 38033121] },
        },
      },
    },
  ]);
  assert.equal(followPart.moves?.[0].move, "TO_HAND");
});

test("Theorealize Liberation (27285068) & Overdrive (94326720): modal 300/200 search/SS and DECLARE LEVEL 1..10", () => {
  const [libAct, libGy] = card(27285068).effects!;
  assert.equal(libAct.kind, "ACTIVATE");
  assert.equal(libAct.modes?.length, 2);
  assert.equal(libAct.modes?.[0].chosenOn, "RESOLUTION");
  const libMoves = moves(libAct);
  assert.equal(libMoves[0].move, "TO_HAND");
  assert.equal(libMoves[1].move, "SPECIAL_SUMMON");
  assert.deepEqual(libMoves[0].card?.numbers, { ATTACK: { is: [300] }, DEFENSE: { is: [200] } });
  assert.equal(libGy.kind, "IGNITION");

  const [odAct, odGy] = card(94326720).effects!;
  assert.equal(odAct.kind, "ACTIVATE");
  assert.equal(odGy.kind, "IGNITION");
  assert.equal(odGy.onActivation?.length, 1);
  assert.equal(odGy.onActivation?.[0].move, "DECLARE");
  assert.deepEqual(odGy.onActivation?.[0].declare, ["LEVEL"]);
  assert.deepEqual(odGy.onActivation?.[0].amount, { chosen: { min: 1, max: 10 } });
  const [lvMove] = moves(odGy);
  assert.equal(lvMove.move, "GIVE_EFFECT");
  assert.deepEqual(lvMove.effect?.applies, [
    { effect: "CHANGE_LEVEL", to: "THIS_CARD", value: { fixed: { declared: "LEVEL" } } },
  ]);
});

test("Ragged Records of Rites (24461358): mentions that Spell's name + no non-Ritual face-up monsters GY trigger", () => {
  const [act, gyTrig] = card(24461358).effects!;
  assert.equal(act.kind, "ACTIVATE");
  const [reveal, add] = moves(act);
  assert.equal(reveal.move, "REVEAL");
  assert.equal(add.move, "TO_HAND");
  assert.deepEqual(add.card?.mentions, [{ code: { ref: "CHOSEN1" } }]);

  assert.equal(gyTrig.kind, "TRIGGER");
  assert.equal(gyTrig.event, "LEAVE_FIELD");
  assert.deepEqual(gyTrig.from, ["GRAVE"]);
  assert.ok(
    gyTrig.requires?.some(
      (r) =>
        "not" in r &&
        "atLeast" in r.not &&
        "matching" in r.not.of &&
        r.not.of.matching.card.states?.includes("FACEUP") &&
        JSON.stringify(r.not.of.matching.card.none) === JSON.stringify([{ types: ["RITUAL"] }]),
    ),
  );
});

test("Spatial Trunade (2729965): bounce up to 2, then each player places equal count from hand on Deck bottom", () => {
  const [act] = card(2729965).effects!;
  assert.equal(act.kind, "ACTIVATE");
  const [bouncePart, bottomPart] = act.does!;
  assert.equal(bouncePart.moves?.[0].move, "TO_HAND");
  assert.equal(bottomPart.link, "THEN");
  assert.equal(bottomPart.moves?.length, 2);
  for (const [i, side] of (["OWN", "OPPONENT"] as const).entries()) {
    const m: Move = bottomPart.moves![i];
    assert.equal(m.move, "TO_DECK");
    assert.equal(m.by, side);
    assert.deepEqual(m.deckPlace, ["DECKBOT"]);
    assert.deepEqual(m.count, {
      min: { countOf: { among: { cards: { moved: "TO_HAND" }, card: { places: ["HAND"], controller: side } } } },
      max: { countOf: { among: { cards: { moved: "TO_HAND" }, card: { places: ["HAND"], controller: side } } } },
    });
  }
});

test("Gordian Slicer (66236707): unnegatable CONDITION, start of Main Phase 1 or 2, REPEAT per-target face-down banish", () => {
  const [unneg, act] = card(66236707).effects!;
  assert.equal(unneg.kind, "CONDITION");
  assert.ok(unneg.applies?.some((a) => a.effect === "CANNOT_INACTIVATE"));
  assert.ok(unneg.applies?.some((a) => a.effect === "CANNOT_DISEFFECT"));
  assert.ok(unneg.applies?.some((a) => a.effect === "CANNOT_DISABLE"));

  assert.equal(act.kind, "ACTIVATE");
  assert.ok(act.requires?.some((r) => "phaseStart" in r && r.phaseStart === true));
  assert.ok(act.requires?.some((r) => "phase" in r && JSON.stringify(r.phase) === JSON.stringify(["MAIN1", "MAIN2"])));
  const [repPart, retPart] = act.does!;
  const rep = repPart.moves?.[0]!;
  assert.equal(rep.move, "REPEAT");
  assert.deepEqual(rep.amount, { countOf: { cards: { ref: "TARGET" } } });
  assert.equal(rep.parts?.length, 2);
  assert.equal(rep.parts?.[0].mode, 1);
  assert.deepEqual(rep.parts?.[0].moves?.[0].from, { own: ["HAND"] });
  assert.deepEqual(rep.parts?.[0].moves?.[0].position, ["FACEDOWN"]);
  assert.equal(rep.parts?.[1].mode, 2);
  assert.deepEqual(rep.parts?.[1].moves?.[0].from, { own: ["EXTRA"] });
  assert.deepEqual(rep.parts?.[1].moves?.[0].count, { min: 6, max: 6 });
  assert.equal(retPart.link, "THEN");
  assert.deepEqual(retPart.moves?.[0].cards, { ref: "TARGET" });
});

test("Mind Shuffle (24749710) & Dark Magician of Destruction (59400890): same-Chain limit, different name + ignoring conditions, Spell-turn alt summon", () => {
  const [, searchEff, ssEff] = card(24749710).effects!;
  assert.equal(searchEff.alsoLimit?.per, "CHAIN");
  assert.equal(ssEff.limit?.per, "CHAIN");
  const [ssMove] = moves(ssEff);
  assert.equal(ssMove.move, "SPECIAL_SUMMON");
  assert.deepEqual(ssMove.ignoring, ["SUMMON_CONDITIONS"]);
  assert.deepEqual(ssMove.card?.relations, [{ property: "NAME", differsFrom: { ref: "CHOSEN1" } }]);

  const dmod = card(59400890);
  const altSummon = dmod.summons?.find((s) => s.method === "PROCEDURE");
  assert.ok(altSummon);
  assert.equal(altSummon.kind, "CONDITION");
  assert.deepEqual(altSummon.from, ["EXTRA"]);
  assert.deepEqual(altSummon.requires, [
    {
      compare: {
        value: { activations: { player: "BOTH", types: ["SPELL"] } },
        is: "AT_LEAST",
        to: 1,
      },
    },
  ]);
  assert.equal(altSummon.cost?.[0].move, "BANISH");
  assert.equal(dmod.rules.summonLimit?.per, "TURN");
});
