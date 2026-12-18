// Task 022: Power Patron & Artmage survey deck slice (13 cards).
// Covers Artmage Field/Spell/Trap/Monster effects (Acropolis, Graflare, Impasto, Litera, Pact, Power Patron,
// Vandalism, Varnish) and Power Patron bosses/support (Junora, Jupiter, Jupredo, Vidolia, Theorealize).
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

const ARTMAGE_POWER_PATRON_CODES = [
  74733322, // Artmage Academic Arcane Arts Acropolis
  60946049, // Artmage Graflare
  44654994, // Artmage Impasto -Recapture-
  97434754, // Artmage Litera
  23599634, // Artmage Pact -Awakening-
  23829452, // Artmage Power Patron
  1122030,  // Artmage Vandalism -Assault-
  74011784, // Artmage Varnish -Alteration-
  5914858,  // Junora the Power Patron of Tuning
  68231287, // Jupiter the Power Patron of Destruction
  43871165, // Jupredo the Shademachine Power Patron
  51669847, // Plundered Power Patron Plane - Vidolia
  48739627, // Theorealize
];

test("all 13 Power Patron & Artmage survey cards read cleanly without error or ambiguity", () => {
  for (const code of ARTMAGE_POWER_PATRON_CODES) {
    assert.doesNotThrow(() => card(code), `${code} ${library.cardName(code)}`);
  }
});

test("Artmage monsters: Graflare (60946049), Litera (97434754), and Power Patron (23829452)", () => {
  const graflare = effects(60946049);
  assert.equal(graflare.length, 4);
  assert.equal(graflare[0].applies?.[0].effect, "INDESTRUCTABLE_COUNT");
  assert.equal(graflare[2].kind, "IGNITION");
  assert.equal(graflare[3].kind, "QUICK");
  assert.equal(graflare[2].limit?.counter, graflare[3].limit?.counter);

  const litera = effects(97434754);
  assert.equal(litera[0].applies?.[0].effect, "AVOID_BATTLE_DAMAGE");
  assert.equal(litera[2].kind, "QUICK");
  assert.deepEqual(moves(litera[2]).map((m) => m.move), ["SPECIAL_SUMMON", "TO_HAND"]);
  assert.deepEqual(moves(litera[2])[1].cards, { who: "THIS_CARD" });

  const patron = effects(23829452);
  assert.equal(patron[0].applies?.[0].effect, "CANNOT_SPECIAL_SUMMON");
  const fus = moves(patron[1])[0];
  assert.equal(fus.move, "FUSION_SUMMON");
  assert.deepEqual(fus.card, { anyOf: [{ archetypes: [0x1cd], types: ["FUSION"] }, { names: [53589300] }] });
  assert.deepEqual(fus.requires, [
    { contains: { group: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN1" } }, card: { who: "THIS_CARD" } } },
  ]);
  const search = moves(patron[2])[0];
  assert.equal(search.move, "TO_HAND");
  assert.deepEqual(search.card?.none, [
    {
      needs: [
        {
          count: 1,
          from: { own: ["GRAVE"] },
          card: { names: [{ code: { who: "CHECKED_CARD" } }] },
          targetable: false,
        },
      ],
    },
  ]);
});

test("Artmage Spells & Traps: Acropolis (74733322), Impasto (44654994), Pact (23599634), Vandalism (1122030), Varnish (74011784)", () => {
  const acropolis = effects(74733322);
  assert.equal(acropolis[1].applies?.[0].effect, "EXTRA_SUMMON_COUNT");
  const declare = acropolis[2].onActivation?.[0];
  assert.equal(declare?.move, "DECLARE");
  assert.deepEqual(declare?.declare, ["CODE"]);
  assert.equal(declare?.uniqueThisTurn, "NAME");
  assert.deepEqual(moves(acropolis[2])[0].card, { types: ["MONSTER"], names: [{ declared: "CODE" }] });
  const lock = moves(acropolis[2])[1].effect?.applies?.[0];
  assert.equal(lock?.effect, "CANNOT_SPECIAL_SUMMON");
  assert.deepEqual(lock?.cards, {
    none: [{ anyOf: [{ archetypes: [0x1cd] }, { names: [97556336] }, { places: ["EXTRA"] }] }],
  });

  const impasto = effects(44654994);
  assert.equal(impasto[0].kind, "CONDITION");
  assert.equal(impasto[0].applies?.[0].effect, "TRAP_ACT_IN_SET_TURN");
  assert.ok(impasto[0].flags?.includes("SET_AVAILABLE"));
  const impastoMoves = moves(impasto[1]);
  assert.deepEqual(impastoMoves.map((m) => m.move), ["BANISH", "NEGATE_ACTIVATION", "DESTROY", "TO_HAND"]);
  assert.deepEqual(impastoMoves[0].until, ["END_PHASE"]);
  // "destroy that monster" destroys the negated monster (CHAIN_LINK_CARD), not the banished Fusion Monster
  assert.deepEqual(impastoMoves[2].cards, { who: "CHAIN_LINK_CARD" });

  const pact = effects(23599634);
  const pactMoves = moves(pact[0]);
  assert.deepEqual(pactMoves.map((m) => m.move), ["SPECIAL_SUMMON", "PLAYER_EFFECT", "PLAYER_EFFECT"]);
  assert.equal(pactMoves[1].effect?.applies?.[0].effect, "CANNOT_INACTIVATE");
  assert.equal(pactMoves[2].effect?.kind, "AUTO");
  assert.equal(pactMoves[2].effect?.event, "SPSUMMON_SUCCESS");
  assert.equal(moves(pact[1])[0].move, "TO_HAND");
  assert.equal(moves(pact[1])[1].move, "DESTROY");

  const vandalism = effects(1122030);
  const grant = moves(vandalism[1])[0];
  assert.equal(grant.move, "GIVE_EFFECT");
  assert.deepEqual(grant.effect?.applies, [{ effect: "ADD_FUSION_SETCODE", to: "THIS_CARD", value: 0x1cd }]);
  assert.equal(vandalism[2].kind, "AUTO");
  assert.equal(vandalism[2].event, "DESTROY_REPLACE");
  assert.deepEqual(vandalism[2].replaces, {
    card: { names: [74733322], states: ["FACEUP"], places: ["ONFIELD"], controller: "OWN", reasons: ["EFFECT"] },
    count: "ALL",
  });

  const varnish = effects(74011784);
  assert.equal(varnish[0].does?.length, 2);
  assert.equal(varnish[0].does?.[1].link, "OTHERWISE");
  assert.equal(moves(varnish[0])[0].move, "PLACE");
  assert.deepEqual(moves(varnish[0])[0].zones, ["FZONE"]);
  assert.equal(moves(varnish[0])[1].move, "TO_HAND");
  assert.deepEqual(moves(varnish[0])[1].card, { archetypes: [0x1cd], none: [{ names: [74011784] }] });
  assert.equal(varnish[1].event, "BE_BATTLE_TARGET");
  assert.equal(moves(varnish[1])[0].move, "NEGATE_ATTACK");
});

test("Power Patron bosses & support: Junora (5914858), Jupiter (68231287), Jupredo (43871165), Vidolia (51669847), Theorealize (48739627)", () => {
  const junora = card(5914858);
  assert.deepEqual(junora.summons?.[0].materials?.[0].card, {
    anyOf: [{ types: ["TUNER"] }, { places: ["MZONE"], numbers: { SEQUENCE: { is: [2] } } }],
  });
  const colLock = moves(junora.effects![1])[0];
  assert.equal(colLock.move, "GIVE_EFFECT");
  assert.deepEqual(colLock.card, {
    sameColumnAs: { all: { from: { own: ["MZONE"] }, card: { archetypes: [0x1d8], states: ["FACEUP"] } } },
  });
  assert.deepEqual(
    colLock.effect?.applies?.map((a) => a.effect),
    ["CANNOT_BE_FUSION_MATERIAL", "CANNOT_BE_SYNCHRO_MATERIAL", "CANNOT_BE_XYZ_MATERIAL", "CANNOT_BE_LINK_MATERIAL"],
  );

  const jupiter = card(68231287);
  assert.equal(jupiter.summons?.length, 2);
  assert.equal(jupiter.summons?.[1].kind, "CONDITION");
  assert.deepEqual(jupiter.summons?.[1].materials?.[0].card, { numbers: { EQUIPS: { min: 3 } } });
  const eq = moves(jupiter.effects![0])[0];
  assert.equal(eq.move, "EQUIP");
  assert.deepEqual(eq.count, { min: 1, max: 99 });
  assert.equal(jupiter.effects![1].applies?.[0].effect, "UPDATE_ATTACK");
  assert.equal(jupiter.effects![1].applies?.[0].value, 3000);

  const jupredo = effects(43871165);
  assert.deepEqual(moves(jupredo[0])[0].cards, { ref: "CHOSEN1", plus: [{ who: "THIS_CARD" }] });
  assert.equal(jupredo[1].cost?.[0].move, "BANISH");
  assert.deepEqual(jupredo[1].cost?.[0].position, ["FACEDOWN"]);
  assert.deepEqual(moves(jupredo[1])[1].summonType, ["XYZ"]);
  assert.equal(moves(jupredo[1])[2].move, "ATTACH");
  assert.equal(jupredo[2].event, "TO_DECK");

  const vidolia = effects(51669847);
  assert.equal(vidolia[1].cost?.[0].move, "REVEAL");
  assert.deepEqual(moves(vidolia[1])[1].card, { types: ["MONSTER"], mentions: [{ code: { ref: "CHOSEN1" } }] });
  assert.equal(vidolia[2].applies?.[0].effect, "UPDATE_ATTACK");
  assert.deepEqual(vidolia[2].applies?.[0].value, {
    computed: {
      times: -100,
      per: { matching: { from: { own: ["REMOVED"], opponent: ["REMOVED"] }, card: {}, ofAffectedController: false } },
    },
  });
  assert.equal(vidolia[3].requires?.length, 3);
  // Blocks ALL cards in the GY (not only monsters)
  assert.deepEqual(vidolia[3].applies, [
    { effect: "CANNOT_ACTIVATE", to: { players: "OPPONENT" }, requires: [{ effect: { card: { places: ["GRAVE"] } } }] },
  ]);

  const theorealize = effects(48739627);
  assert.deepEqual(moves(theorealize[0]).map((m) => m.move), ["REVEAL", "TO_DECK"]);
  assert.deepEqual(moves(theorealize[0])[1].deckPlace, ["DECKTOP", "DECKBOT"]);
  assert.deepEqual(theorealize[1].onActivation, [{ move: "DECLARE", reasons: ["EFFECT"], declare: ["RACE", "ATTRIBUTE"], requires: [{ not: { is: { cards: { ref: "TARGET" }, filter: { races: ["DECLARED"], attributes: ["DECLARED"] } } } }] }]);
  const change = moves(theorealize[1])[0];
  assert.equal(change.move, "GIVE_EFFECT");
  assert.deepEqual(change.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE", "RESET_OPPO_TURN"]);
  assert.deepEqual(change.effect?.applies, [
    { effect: "CHANGE_RACE", to: "THIS_CARD", value: { fixed: { declared: "RACE" } } },
    { effect: "CHANGE_ATTRIBUTE", to: "THIS_CARD", value: { fixed: { declared: "ATTRIBUTE" } } },
  ]);
});
