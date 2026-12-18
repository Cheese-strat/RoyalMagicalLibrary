// Task 023: Survey Deck Slice — Runick & Ghoti (Water Synchro).
// Covers all 16 passcodes in the slice: Runick (Fountain, Hugin, Geri, Dispelling, Slumber),
// Ghoti (Paces, Shif, Zep, Snopios, Keaf, Arionpos, Deep Beyond), and Water Synchro staples
// (Swordsoul Supreme Sovereign - Chengying, White Aura Whale, Icejade Gymir Aegirine, Lifeless Leaffish).
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const SLICE_CODES = [
  65910922, // Arionpos, Serpent of the Ghoti
  28373620, // Geri the Runick Fangs
  72309040, // Ghoti of the Deep Beyond
  55990317, // Hugin the Runick Wings
  86682165, // Icejade Gymir Aegirine
  99529628, // Keaf, Murk of the Ghoti
  89617515, // Lifeless Leaffish
  46037983, // Paces, Light of the Ghoti
  66712905, // Runick Dispelling
  92107604, // Runick Fountain
  67835547, // Runick Slumber
  73421698, // Shif, Fairy of the Ghoti
  39522887, // Snopios, Shade of the Ghoti
  96633955, // Swordsoul Supreme Sovereign - Chengying
  5614808,  // White Aura Whale
  76133574, // Zep, Ruby of the Ghoti
];

test("all 16 Runick & Ghoti (Water Synchro) survey cards read cleanly", () => {
  for (const code of SLICE_CODES) {
    const parsed = card(code);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) > 0, `${code} (${parsed.name}) should have effects`);
  }
});

test("Runick Fountain (92107604): Quick-Play activation trigger, bottom-of-Deck recycle, and draw same number", () => {
  const fountain = card(92107604);
  const [act, qpHand, drawTrigger] = fountain.effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(qpHand.kind, "CONTINUOUS");
  assert.deepEqual(qpHand.from, ["FZONE"]);
  assert.equal(drawTrigger.kind, "TRIGGER");
  assert.equal(drawTrigger.event, "CHAINING");
  assert.deepEqual(drawTrigger.from, ["FZONE"]);
  assert.ok(drawTrigger.flags?.includes("CARD_TARGET"));
  assert.ok(drawTrigger.flags?.includes("DELAY"));
  const [toDeck, draw] = moves(drawTrigger);
  assert.equal(toDeck.move, "TO_DECK");
  assert.deepEqual(toDeck.deckPlace, ["DECKBOT"]);
  assert.deepEqual(draw, {
    move: "DRAW",
    reasons: ["EFFECT"],
    amount: { countOf: { moved: "TO_DECK" } },
    player: "OWN",
  });
});

test("Runick Slumber (67835547), Dispelling (66712905), Geri (28373620), and Hugin (55990317)", () => {
  const [slumber] = card(67835547).effects!;
  assert.equal(slumber.kind, "ACTIVATE");
  assert.equal(slumber.modes?.length, 2);
  const slumberMoves = moves(slumber);
  assert.ok(
    slumberMoves.some(
      (m) => m.move === "GIVE_EFFECT" && m.effect?.applies?.some((a) => a.effect === "INDESTRUCTABLE_COUNT"),
    ),
  );
  assert.ok(
    slumberMoves.some(
      (m) => m.move === "GIVE_EFFECT" && m.effect?.applies?.some((a) => a.effect === "CANNOT_ATTACK"),
    ),
  );
  assert.ok(slumberMoves.some((m) => m.move === "BANISH" && m.pick === "DECK_TOP"));

  // Runick Dispelling: event-triggered TO_HAND activation + FREE_CHAIN Extra Deck Summon activation
  const dispelling = card(66712905).effects!;
  assert.equal(dispelling.length, 2);
  assert.equal(dispelling[0].kind, "ACTIVATE");
  assert.equal(dispelling[0].event, "TO_HAND");
  assert.ok(dispelling[0].flags?.includes("DELAY"));
  assert.ok(effectCategories(card(66712905), dispelling[0]).includes("HANDES_OPPO"));
  assert.equal(dispelling[1].kind, "ACTIVATE");
  assert.equal(dispelling[1].event, "FREE_CHAIN");
  assert.deepEqual(dispelling[0].limit, dispelling[1].limit);

  // Geri the Runick Fangs: non-Quick-Play "Runick" Spell in GY
  const geri = card(28373620).effects!;
  const recover = geri.find((e) => e.event === "SPSUMMON_SUCCESS")!;
  const recoverMove = moves(recover)[0];
  assert.equal(recoverMove.move, "TO_HAND");
  assert.deepEqual(recoverMove.card?.none, [{ types: ["QUICKPLAY"] }]);

  // Hugin the Runick Wings
  assert.ok(card(55990317).effects!.some((e) => e.event === "DESTROY_REPLACE"));
});

test("Ghoti Tuners (Paces 46037983, Shif 73421698, Zep 76133574): banished Standby return & opponent-turn Synchro Summon", () => {
  for (const code of [46037983, 73421698]) {
    const effects = card(code).effects!;
    const standby = effects.find((e) => e.event === "PHASE_STANDBY")!;
    assert.deepEqual(standby.from, ["REMOVED"]);
    assert.deepEqual(standby.requires, [
      { contains: { group: { happened: { events: ["REMOVE"], turnsAgo: 1 } }, card: { who: "THIS_CARD" } } },
    ]);
    const synchro = effects.find((e) => e.kind === "QUICK")!;
    assert.equal(synchro.event, "FREE_CHAIN");
    const [synMove] = moves(synchro);
    assert.equal(synMove.move, "SYNCHRO_SUMMON");
    assert.deepEqual(synMove.to, { who: "THIS_CARD" });
  }

  // Zep: Trigger Synchro Summon on Special Summon (except during the Damage Step)
  const zep = card(76133574).effects!;
  const zepSyn = zep.find((e) => e.event === "SPSUMMON_SUCCESS")!;
  assert.equal(zepSyn.kind, "TRIGGER");
  const [zepMove] = moves(zepSyn);
  assert.equal(zepMove.move, "SYNCHRO_SUMMON");
  assert.deepEqual(zepMove.to, { who: "THIS_CARD" });
});

test("Ghoti bosses & support: Arionpos (65910922), Deep Beyond (72309040), Keaf (99529628), Snopios (39522887)", () => {
  // Arionpos: add 1 Fish monster with an equal or lower Level than banished target
  const arionpos = card(65910922).effects!;
  const beMat = arionpos.find((e) => e.event === "BE_MATERIAL")!;
  const [, addFish] = moves(beMat);
  assert.equal(addFish.move, "TO_HAND");
  assert.deepEqual(addFish.card?.numbers?.LEVEL, { max: { number: "LEVEL", of: { ref: "TARGET" } } });

  // Ghoti of the Deep Beyond: original ATK = 500 x banished monsters, opponent-turn Synchro banish, Standby return from MZONE
  const [atkRule, oppSyn, deepStandby] = card(72309040).effects!;
  assert.equal(atkRule.kind, "CONTINUOUS");
  assert.equal(atkRule.applies?.[0].effect, "SET_BASE_ATTACK");
  assert.equal(oppSyn.event, "SPSUMMON_SUCCESS");
  assert.ok(oppSyn.requires?.some((c) => "turn" in c && c.turn === "OPPONENT"));
  assert.deepEqual(deepStandby.from, ["REMOVED"]);
  assert.deepEqual(deepStandby.requires, [
    {
      contains: {
        group: { happened: { events: ["REMOVE"], turnsAgo: 1, card: { wasIn: ["MZONE"] } } },
        card: { who: "THIS_CARD" },
      },
    },
  ]);

  // Keaf: two distinct targets (event monster + own banished Fish)
  const keafTrigger = card(99529628).effects!.find((e) => e.event === "SPSUMMON_SUCCESS")!;
  const [banishBoth, summonOwn] = moves(keafTrigger);
  assert.deepEqual(banishBoth.cards, { cards: [{ ref: "TARGET1" }, { who: "THIS_CARD" }] });
  assert.deepEqual(summonOwn.cards, { ref: "TARGET2" });

  // Snopios: standalone "banish it when it leaves the field"
  const snopios = card(39522887).effects!.find((e) => e.event === "SPSUMMON_SUCCESS")!;
  const [redirect] = moves(snopios);
  assert.equal(redirect.move, "GIVE_EFFECT");
  assert.equal(redirect.effect?.applies?.[0].effect, "LEAVE_FIELD_REDIRECT");
  assert.equal(redirect.effect?.applies?.[0].value, "LOCATION_REMOVED");
});

test("Water Synchro staples: Chengying (96633955), White Aura Whale (5614808), Icejade Gymir Aegirine (86682165), Lifeless Leaffish (89617515)", () => {
  // Chengying: For each banished card scaling + banish 1 each from opponent's field and GY
  const [scale, replace, banishEach] = card(96633955).effects!;
  assert.equal(scale.kind, "CONTINUOUS");
  assert.equal(scale.applies?.length, 4);
  assert.equal(replace.event, "DESTROY_REPLACE");
  const [eachMove] = moves(banishEach);
  assert.equal(eachMove.move, "BANISH");
  assert.deepEqual(eachMove.count, { min: 2, max: 2 });
  assert.deepEqual(eachMove.from, { opponent: ["ONFIELD", "GRAVE"] });

  // White Aura Whale: destroyed by an opponent's card and sent to your GY -> Special Summon as a Tuner
  const whaleRevive = card(5614808).effects!.find((e) => e.event === "TO_GRAVE")!;
  const [ss, addTuner] = moves(whaleRevive);
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.equal(addTuner.move, "GIVE_EFFECT");
  assert.deepEqual(addTuner.effect?.applies, [{ effect: "ADD_TYPE", to: "THIS_CARD", value: "TYPE_TUNER" }]);

  // Icejade Gymir Aegirine: destroy + banish protection + previous chain link banish + GY banish trigger
  const [protectAndBanish, gyRevive] = card(86682165).effects!;
  assert.equal(protectAndBanish.kind, "QUICK");
  const [protectMove, chainBanish] = moves(protectAndBanish);
  assert.equal(protectMove.move, "PLAYER_EFFECT");
  assert.deepEqual(
    protectMove.effect?.applies?.map((a) => a.effect),
    ["INDESTRUCTABLE_EFFECT", "CANNOT_REMOVE"],
  );
  assert.equal(chainBanish.move, "BANISH");
  assert.deepEqual(chainBanish.card, { names: [{ code: { who: "PREVIOUS_CHAIN_LINK_CARD" } }] });
  assert.equal(gyRevive.event, "REMOVE");
  assert.deepEqual(gyRevive.from, ["GRAVE"]);

  // Lifeless Leaffish: shuffle those monsters into your Deck, then draw 1 card
  const leaffishGy = card(89617515).effects!.find((e) => e.kind === "IGNITION")!;
  const [shuffle, draw1] = moves(leaffishGy);
  assert.equal(shuffle.move, "TO_DECK");
  assert.deepEqual(shuffle.deckPlace, ["DECKSHUFFLE"]);
  assert.deepEqual(draw1, { move: "DRAW", reasons: ["EFFECT"], amount: 1, player: "OWN" });
});
