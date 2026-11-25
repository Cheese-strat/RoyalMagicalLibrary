// Wave 3 leftover open grammar items: parenthetical leaves-field tails, Spell/Trap subtype nouns,
// moved variants, opponent-hand TO_HAND player, direct Set to S&T Zone, Zoodiac Gathering detach,
// move-level this-turn predicates / damage protection, Grid Rod multi-clause aboutIt, and Battle Phase rules.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { type Context, finishEffect, prune } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceNames, TextStop } from "../src/builders/EnglishReader/parts.js";
import type { Draft, MoveDraft } from "../src/builders/EnglishReader/phrases.js";
import type { EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);
const MONSTER: Context = { kind: "MONSTER", extraDeck: false, pendulum: false };
const LINK_MONSTER: Context = { kind: "MONSTER", extraDeck: true, pendulum: false };
const TRAP: Context = { kind: "TRAP", subType: "NORMAL", extraDeck: false, pendulum: false };

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, val) => (key === "$ruled" ? undefined : val)));

const effect = (text: string, context: Context = MONSTER): EffectSchema =>
  readingWith(library.rulings, () => {
    const reading = reader.read<Draft>("effect", text);
    assert.ok("value" in reading, `${text}: ${"reason" in reading ? reading.reason : ""}`);
    return untagged(prune(finishEffect(reading.value, context)));
  });

const readMoves = (text: string): MoveDraft[] =>
  readingWith(library.rulings, () => {
    const reading = reader.read<MoveDraft[]>("moves", text);
    assert.ok("value" in reading, `${text}: ${"reason" in reading ? reading.reason : ""}`);
    return untagged(reading.value);
  });

const card = (code: number) => untagged(konamiReader(library, code, "test"));
const moves = (schema: EffectSchema): Move[][] => schema.does!.map((part) => part.moves!);

test('Evilswarm Nightmare (359563) resolves "that Special Summoned monster(s)" to EVENT_CARDS despite CHOSEN1 detach cost', () => {
  const [eff] = card(359563).effects!;
  assert.deepEqual(eff.cost?.map((m) => [m.move, m.cards]), [["DETACH", { ref: "CHOSEN1" }]]);
  const [changePos] = moves(eff)[0];
  assert.deepEqual(changePos, {
    move: "CHANGE_POSITION",
    cards: { who: "EVENT_CARDS" },
    pick: "EVENT_CARDS",
    position: ["FACEDOWN_DEFENSE"],
  });
  // NOT_DAMAGE_STEP from "(except during the Damage Step)"
  assert.equal(eff.flags, undefined);
});

test('Prank-Kids Meow-Meow-Mu (25725326) reads "this card you control or from your GY" cost replacement; card stops only on sentence 1 Link Summon limit', () => {
  assert.throws(
    () => konamiReader(library, 25725326, "test"),
    (err: unknown) => err instanceof TextStop && err.at === 13 && err.reason.includes("Special Summon"),
  );

  const replaced = replaceNames(library, library.cardText(25725326));
  assert.ok("text" in replaced);
  const sentences = replaced.text.split(/(?<=\.)\s+/);
  const s2 = effect(sentences[1], LINK_MONSTER);
  assert.ok(s2.replaces && "cost" in s2.replaces);
  assert.deepEqual(
    [s2.event, s2.replaces.cost, s2.replaces.itself, s2.replaces.card, s2.from],
    ["COST_REPLACE", "TRIBUTE", true, undefined, ["MZONE", "GRAVE"]],
  );
  assert.deepEqual(moves(s2)[0], [{ move: "BANISH", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }]);
  assert.deepEqual(s2.requires, [{ turn: "OPPONENT" }]);

  const s3 = readingWith(library.rulings, () => reader.read("text", sentences[2]));
  assert.ok("value" in s3);
  assert.deepEqual(untagged(s3.value), [
    {
      limitation: {
        of: "PREVIOUS",
        together: false,
        limit: { count: 1, per: "TURN", shared: "NAME", oath: false },
      },
    },
  ]);
});

test('Dragunity Phalanx (59755122) reads "this equipped card" as THIS_CARD from SZONE', () => {
  const [eff] = card(59755122).effects!;
  assert.deepEqual([eff.kind, eff.from, eff.categories], ["IGNITION", ["SZONE"], ["SPECIAL_SUMMON"]]);
  assert.deepEqual(eff.requires, [{ exists: { who: "EQUIPPED_MONSTER" } }]);
  assert.deepEqual(moves(eff)[0], [{ move: "SPECIAL_SUMMON", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }]);
});

test('"from their hand" and TO_HAND player:OWN vs omitted player on own-side / owner-hand moves', () => {
  // Amazoness Chain Master (29654737): opponent HAND -> player's own hand
  const [chainMaster] = card(29654737).effects!;
  const [reveal, add] = moves(chainMaster);
  assert.deepEqual([reveal[0].move, reveal[0].from, reveal[0].player], ["REVEAL", { opponent: ["HAND"] }, "OWN"]);
  assert.deepEqual([add[0].move, add[0].from, add[0].player], ["TO_HAND", { opponent: ["HAND"] }, "OWN"]);

  // Spiritual Water Art - Aoi (6540606): REVEAL opponent HAND + send 1 card from their hand to GY
  const [aoi] = card(6540606).effects!;
  const [aoiReveal, aoiSend] = moves(aoi);
  assert.deepEqual([aoiReveal[0].move, aoiReveal[0].from, aoiReveal[0].player], ["REVEAL", { opponent: ["HAND"] }, "OWN"]);
  assert.deepEqual([aoiSend[0].move, aoiSend[0].from], ["TO_GRAVE", { opponent: ["HAND"] }]);

  // Own-side search (Terraforming 73628505) and return to owner's hand (Compulsory 94192410) keep player omitted
  const [terra] = moves(card(73628505).effects![0])[0];
  assert.equal("player" in terra, false);
  const [ced] = moves(card(94192410).effects![0])[0];
  assert.equal("player" in ced, false);
});

test("Spell/Trap subtype cardBaseNouns (Demise of the Land 48934760, Terraforming 73628505, Normal/Equip/Quick-Play/Ritual/Counter)", () => {
  const [demise] = card(48934760).effects!;
  assert.equal(demise.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(moves(demise)[0][0].card, { types: ["FIELD"], allTypes: ["SPELL"] });

  const [terra] = card(73628505).effects!;
  assert.deepEqual(moves(terra)[0][0].card, { types: ["FIELD"], allTypes: ["SPELL"] });

  assert.deepEqual(readMoves("add 1 Normal Spell Card from your Deck to your hand")[0].picked?.card, {
    exactTypes: ["SPELL"],
  });
  assert.deepEqual(readMoves("add 1 Normal Trap from your Deck to your hand")[0].picked?.card, {
    exactTypes: ["TRAP"],
  });
  assert.deepEqual(readMoves("add 1 Equip Spell Card from your Deck to your hand")[0].picked?.card, {
    types: ["EQUIP"],
    allTypes: ["SPELL"],
  });
  assert.deepEqual(readMoves("add 1 Quick-Play Spell from your Deck to your hand")[0].picked?.card, {
    types: ["QUICKPLAY"],
    allTypes: ["SPELL"],
  });
  assert.deepEqual(readMoves("add 1 Ritual Spell from your Deck to your hand")[0].picked?.card, {
    types: ["RITUAL"],
    allTypes: ["SPELL"],
  });
  assert.deepEqual(readMoves("add 1 Counter Trap Card from your Deck to your hand")[0].picked?.card, {
    types: ["COUNTER"],
    allTypes: ["TRAP"],
  });
  assert.deepEqual(readMoves("add 1 Continuous Spell Card from your Deck to your hand")[0].picked?.card, {
    allTypes: ["CONTINUOUS", "SPELL"],
  });
});

test('Grid Rod (30552375) reads multi-clause aboutIt + "you currently control" + "this face-up card on the field"', () => {
  const effectsList = card(30552375).effects!;
  const cont = effectsList.find((e) => e.kind === "CONTINUOUS")!;
  assert.deepEqual(cont.applies, [
    { effect: "UPDATE_ATTACK", to: "EQUIPPED_MONSTER", value: 300 },
    { effect: "IMMUNE_EFFECT", to: "EQUIPPED_MONSTER", requires: [{ effect: { player: "OPPONENT" } }] },
    {
      effect: "INDESTRUCTABLE_COUNT",
      to: "EQUIPPED_MONSTER",
      value: 1,
      requires: [{ reasons: ["BATTLE"] }],
    },
  ]);

  const gyTrigger = effectsList.find((e) => e.kind === "TRIGGER")!;
  const [give] = moves(gyTrigger)[0];
  assert.deepEqual(
    [give.move, give.pick, give.from, give.card],
    ["GIVE_EFFECT", "ALL", { own: ["MZONE"] }, { races: ["CYBERSE"], states: ["FACEUP"] }],
  );
  assert.deepEqual(gyTrigger.requires, [
    {
      is: {
        cards: { who: "THIS_CARD" },
        filter: { wasPositions: ["FACEUP"], wasIn: ["ONFIELD"], reasons: ["DESTROY"] },
      },
    },
  ]);
});

test('Move-level "this turn," / "for the rest of this turn," predicates and damage protection (93302695, 27240101, 46132282, 89127526, 26329679)', () => {
  // Kozmoll Wickedwitch (93302695)
  const [, witchQuick] = card(93302695).effects!;
  const [witchGive] = moves(witchQuick)[0];
  assert.deepEqual(witchGive.cards, { who: "THIS_CARD" });
  assert.deepEqual(witchGive.until, ["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE", "END_PHASE"]);
  assert.deepEqual(
    witchGive.effect?.applies?.map((a) => a.effect),
    ["INDESTRUCTABLE_BATTLE", "INDESTRUCTABLE_EFFECT"],
  );

  // Kikinagashi Fucho (27240101): AVOID_BATTLE_DAMAGE attached to THIS_CARD (matching c27240101.lua)
  const [, fuchoQuick] = card(27240101).effects!;
  const [fuchoIndes, fuchoNoDmg] = moves(fuchoQuick)[0];
  assert.deepEqual(fuchoIndes.cards, { who: "THIS_CARD" });
  assert.deepEqual(fuchoIndes.effect?.applies, [{ effect: "INDESTRUCTABLE_BATTLE", to: "THIS_CARD", value: 1 }]);
  assert.deepEqual(fuchoNoDmg.cards, { who: "THIS_CARD" });
  assert.deepEqual(fuchoNoDmg.until, ["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE", "END_PHASE"]);
  assert.deepEqual(fuchoNoDmg.effect?.applies, [{ effect: "AVOID_BATTLE_DAMAGE", to: "THIS_CARD", value: 1 }]);

  // Powered Inzektron (46132282): cannot be destroyed by battle or by card effects, also you take no damage
  const [inzektron] = card(46132282).effects!;
  const [inzGive, inzPlayer] = moves(inzektron)[0];
  assert.deepEqual(
    inzGive.effect?.applies?.map((a) => a.effect),
    ["INDESTRUCTABLE_BATTLE", "INDESTRUCTABLE_EFFECT"],
  );
  assert.deepEqual([inzPlayer.move, inzPlayer.player, inzPlayer.until], ["PLAYER_EFFECT", "OWN", ["END_PHASE"]]);
  assert.deepEqual(inzPlayer.effect?.applies, [
    { effect: "CHANGE_DAMAGE", to: { players: "OWN" }, value: 0 },
    { effect: "NO_EFFECT_DAMAGE", to: { players: "OWN" }, value: 0 },
  ]);

  // Barrier Resonator (89127526): target pronoun "it" shared across both GIVE_EFFECT moves
  const [resonator] = card(89127526).effects!;
  const [resIndes, resNoDmg] = moves(resonator)[0];
  assert.deepEqual(resIndes.cards, { ref: "TARGET" });
  assert.deepEqual(resNoDmg.cards, { ref: "TARGET" });
  assert.deepEqual(resNoDmg.effect?.applies, [{ effect: "AVOID_BATTLE_DAMAGE", to: "THIS_CARD", value: 1 }]);

  // Constellar Omega (26329679): "all ... you currently control" stays GIVE_EFFECT ALL without ambiguity
  const [omega] = card(26329679).effects!;
  assert.equal(moves(omega)[0][0].move, "GIVE_EFFECT");
  assert.equal(moves(omega)[0][0].pick, "ALL");
});

test("Zoodiac Gathering (98918572) reads COST_REPLACE DETACH from another Xyz Monster excluding CHAIN_LINK_CARD", () => {
  // Card itself still stops on sentence 3's pre-PSCT "Graveyard"
  assert.throws(
    () => konamiReader(library, 98918572, "test"),
    (err: unknown) => err instanceof TextStop && err.at === 268 && err.reason.includes("GY"),
  );

  const replaced = replaceNames(library, library.cardText(98918572));
  assert.ok("text" in replaced);
  const sentences = replaced.text.split(/(?<=\.)\s+/);
  const s1 = effect(sentences[0], TRAP);
  assert.ok(s1.replaces && "cost" in s1.replaces);
  assert.deepEqual([s1.event, s1.replaces.cost, s1.from], ["COST_REPLACE", "DETACH", ["SZONE"]]);
  const [detachMove] = moves(s1)[0];
  assert.deepEqual(detachMove, {
    move: "DETACH",
    cards: { ref: "CHOSEN1" },
    pick: "CHOSEN",
    count: { min: 1, max: 99 },
    card: {
      among: [
        {
          who: "MATERIALS_OF",
          of: {
            all: {
              from: { own: ["MZONE"] },
              card: { types: ["XYZ"], states: ["FACEUP"], except: [{ who: "CHAIN_LINK_CARD" }] },
            },
          },
        },
      ],
    },
    from: { own: ["OVERLAY"] },
  });

  const s2 = readingWith(library.rulings, () => reader.read("text", sentences[1]));
  assert.ok("value" in s2);
});

test('Rocket Warrior (30860696) reads sentence 1 ("During your Battle Phase, ... also you take no damage from battles involving this card.")', () => {
  // Sentence 2 ("If this card attacks a monster...") stops on pre-PSCT wording
  assert.throws(
    () => konamiReader(library, 30860696, "test"),
    (err: unknown) =>
      err instanceof TextStop && err.at === 148 && err.reason.includes("Defense Position monster, inflict"),
  );

  const replaced = replaceNames(library, library.cardText(30860696));
  assert.ok("text" in replaced);
  const [s1Text] = replaced.text.split(/(?<=\.)\s+/);
  const s1 = effect(s1Text, MONSTER);
  assert.equal(s1.kind, "CONTINUOUS");
  assert.deepEqual(s1.applies, [
    { effect: "INDESTRUCTABLE_BATTLE", to: "THIS_CARD", value: 1 },
    { effect: "AVOID_BATTLE_DAMAGE", to: "THIS_CARD", value: 1 },
  ]);
  assert.deepEqual(s1.requires, [
    { turn: "OWN" },
    { phase: ["BATTLE_START", "BATTLE_STEP", "DAMAGE", "DAMAGE_CAL", "BATTLE"] },
  ]);
});

test('Direct "Set ... directly from your Deck to your Spell & Trap Zone" sets zones: ["SZONE"] (Fluffal Bear / Rusty Bardiche vs Kirin)', () => {
  const bearEff = effect(
    "You can send this card from your hand to the GY; Set 1 {#53244294} directly from your Deck to your Spell & Trap Zone.",
    MONSTER,
  );
  const [bearSet] = moves(bearEff)[0];
  assert.deepEqual([bearSet.move, bearSet.zones, bearSet.card, bearSet.from], [
    "SET",
    ["SZONE"],
    { names: [53244294] },
    { own: ["DECK"] },
  ]);

  const bardicheReplaced = replaceNames(library, library.cardText(26692769));
  assert.ok("text" in bardicheReplaced);
  const bardicheBody = bardicheReplaced.text.split("\n").slice(1).join(" ");
  const bardicheFirstSentence = bardicheBody.split(/(?<=\.)\s+/)[0];
  const bardicheEff = effect(bardicheFirstSentence, LINK_MONSTER);
  const [, bardicheSet] = moves(bardicheEff);
  assert.deepEqual([bardicheSet[0].move, bardicheSet[0].zones, bardicheSet[0].from], [
    "SET",
    ["SZONE"],
    { own: ["DECK"] },
  ]);

  // Generic "Set 1 ... from your Deck" without "to your Spell & Trap Zone" keeps zones omitted
  const [kirinSet] = moves(card(89856523).effects![0])[0];
  assert.equal(kirinSet.move, "SET");
  assert.equal("zones" in kirinSet, false);
});

test('"(even if this card leaves the field)" parses without ambiguity on durationed and non-durationed effects', () => {
  // Non-durationed (Risebell the Summoner 45103815)
  const [risebell] = card(45103815).effects!;
  assert.deepEqual(moves(risebell)[0][0].until, ["LEAVES_FIELD_OR_FLIPS"]);

  // Durationed (Virtual World Gate - Qinglong 50275295, Castle of Dragon Souls 13513663, Speedroid Marble Machine 96708940)
  const [, qinglong] = card(50275295).effects!;
  assert.deepEqual(moves(qinglong)[0][0].until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.equal(card(13513663).effects![1].kind, "QUICK");
  assert.equal(card(96708940).effects![0].event, "BE_BATTLE_TARGET");

  // Clause-level "(even if this card leaves the field)" after target negation
  const targetNegate = effect(
    "You can target 1 face-up Effect Monster your opponent controls; negate its effects until the end of this turn (even if this card leaves the field).",
    TRAP,
  );
  const [negate] = moves(targetNegate);
  assert.deepEqual(negate[0].cards, { ref: "TARGET" });
  assert.deepEqual(negate[0].until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
});
