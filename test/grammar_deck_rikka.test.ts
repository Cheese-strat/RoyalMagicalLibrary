// Task 068: Grammar — Rikka & Plant Deck Cards
// Verifies parsed RML for all 14 target cards (9 existing + 5 newly added in Task 064).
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

const TARGET_CARDS: [number, string][] = [
  [8129306, "Primula the Rikka Fairy"],
  [69164989, "Rikka Glamour"],
  [76869711, "Rikka Konkon"],
  [71734607, "Rikka Petal"],
  [3828844, "Rikka Queen Strenna"],
  [32557233, "Rikka Tranquility"],
  [9349094, "Sacred Tree Beast, Hyperyton"],
  [21903613, "Sylvan Dancepione"],
  [33779875, "Teardrop the Rikka Queen"],
  [42651293, "Primrose the Rikka Fairy Duo"],
  [78646298, "Rikka Black Princess"],
  [81611932, "Rikka Moonlit Waters"],
  [20477370, "Rikka Sacred Queen Strenna"],
  [94078362, "Teardrop the Rikka Sacred Queen"],
];

test("all 14 Rikka & Plant target cards read completely with 0 ambiguities", () => {
  for (const [code, name] of TARGET_CARDS) {
    const parsed = card(code);
    assert.equal(parsed.name, name, `${code}`);
  }
});

test("Primula the Rikka Fairy (8129306): targets up to 2 Plants and increases their Level(s) by 2 until End Phase", () => {
  const [sp, lv] = effects(8129306);
  assert.equal(sp.kind, "TRIGGER");
  assert.equal(sp.event, "RELEASE");
  assert.equal(lv.kind, "IGNITION");
  assert.equal(lv.targets, true);
  const [give] = moves(lv);
  assert.equal(give.move, "GIVE_EFFECT");
  assert.deepEqual(give.cards, { ref: "TARGET" });
  assert.deepEqual(give.count, { min: 1, max: 2 });
  assert.deepEqual(give.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(give.effect?.applies, [{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: 2 }]);
});

test("Rikka Glamour (69164989): optional Tribute cost & conditional follow-up search with same original Level and different name", () => {
  const [act] = effects(69164989);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.cost?.length, 1);
  assert.equal(act.cost![0].move, "TRIBUTE");
  assert.equal(act.cost![0].optional, true);
  assert.equal(act.does?.length, 2);
  const [first, second] = act.does!;
  assert.equal(first.moves?.[0].move, "TO_HAND");
  assert.equal(second.link, "THEN");
  assert.deepEqual(second.requires, [
    { atLeast: 1, of: { among: { cards: { moved: "TRIBUTE", by: "OWN" }, card: { types: ["MONSTER"] } } } },
  ]);
  const secondAdd = second.moves![0];
  assert.equal(secondAdd.move, "TO_HAND");
  assert.deepEqual(secondAdd.card?.races, ["PLANT"]);
  assert.deepEqual(secondAdd.card?.none, [{ relations: [{ property: "ORIGINAL_LEVEL", differsFrom: { ref: "CHOSEN2" } }] }]);
  assert.deepEqual(secondAdd.card?.relations, [{ property: "NAME", differsFrom: { ref: "CHOSEN2" } }]);
});

test("Rikka Konkon (76869711): Field Spell Set + COST_REPLACE Tributing opponent's face-up monster", () => {
  const [act, setEff, replace] = effects(76869711);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(setEff.kind, "IGNITION");
  assert.equal(replace.kind, "AUTO");
  assert.equal(replace.event, "COST_REPLACE");
  assert.equal(replace.limit?.count, 1);
  assert.equal(replace.limit?.per, "TURN");
  assert.deepEqual(replace.replaces, {
    cost: "TRIBUTE",
    card: { races: ["PLANT"], controller: "OWN", states: ["FACEUP"], places: ["MZONE"] },
    forEffect: { player: "OWN", card: { archetypes: [0x141] } },
    count: { min: 1, max: 1 },
  });
  assert.equal(replace.does?.[0].optional, true);
  assert.equal(replace.does?.[0].moves?.[0].move, "TRIBUTE");
  assert.deepEqual(replace.does?.[0].moves?.[0].from, { opponent: ["MZONE"] });
});

test("Rikka Petal (71734607) & Rikka Black Princess (78646298): control no monsters or all monsters you control are Plant monsters", () => {
  const [, revive] = effects(71734607);
  assert.equal(revive.kind, "TRIGGER");
  assert.equal(revive.event, "PHASE_END");
  assert.deepEqual(revive.from, ["GRAVE"]);
  const petalOr = revive.requires?.find((c) => "any" in c);
  assert.ok(petalOr && "any" in petalOr && petalOr.any?.length === 2);

  const [ss, tributeSs] = effects(78646298);
  assert.equal(ss.kind, "IGNITION");
  assert.deepEqual(ss.from, ["HAND", "GRAVE"]);
  const blackOr = ss.requires?.find((c) => "any" in c);
  assert.ok(blackOr && "any" in blackOr && blackOr.any?.length === 2);
  assert.equal(tributeSs.kind, "IGNITION");
  assert.equal(tributeSs.cost?.[0].move, "TRIBUTE");
});

test("Rikka Queen Strenna (3828844): triggered when Tributed with Xyz Material (PREVIOUS_MATERIALS >= 1)", () => {
  const [detach, tributed] = effects(3828844);
  assert.equal(detach.kind, "IGNITION");
  assert.equal(tributed.kind, "TRIGGER");
  assert.equal(tributed.event, "RELEASE");
  assert.equal(tributed.eventOf, "SELF");
  assert.deepEqual(tributed.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["MZONE"], numbers: { PREVIOUS_MATERIALS: { min: 1 } } } } },
  ]);
  assert.deepEqual(
    tributed.does?.map((p) => [p.link, p.optional, p.moves?.map((m) => m.move)]),
    [
      [undefined, false, ["SPECIAL_SUMMON"]],
      ["THEN", true, ["ATTACH"]],
    ],
  );
});

test("Rikka Tranquility (32557233): optional Tribute cost & conditional second Special Summon from GY", () => {
  const [act] = effects(32557233);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.cost?.[0].move, "TRIBUTE");
  assert.equal(act.cost?.[0].optional, true);
  assert.equal(act.does?.length, 2);
  assert.equal(act.does![1].link, "THEN");
  assert.deepEqual(act.does![1].requires, [
    { atLeast: 1, of: { among: { cards: { moved: "TRIBUTE", by: "OWN" }, card: { types: ["MONSTER"] } } } },
  ]);
  assert.equal(act.does![1].moves?.[0].move, "SPECIAL_SUMMON");
});

test("Sacred Tree Beast, Hyperyton (9349094): same card type (Monster, Spell, or Trap) attach & detach negate", () => {
  const [attachEff, negateEff] = effects(9349094);
  assert.equal(attachEff.kind, "QUICK");
  assert.equal(attachEff.event, "CHAINING");
  assert.equal(attachEff.targets, true);
  const [attach] = moves(attachEff);
  assert.equal(attach.move, "ATTACH");
  assert.deepEqual(attach.card?.none, [{ relations: [{ property: "TYPE", differsFrom: { who: "CHAIN_LINK" } }] }]);

  assert.equal(negateEff.kind, "QUICK");
  assert.equal(negateEff.event, "CHAINING");
  const [detach, neg, destroy] = moves(negateEff);
  assert.equal(detach.move, "DETACH");
  assert.deepEqual(detach.card?.none, [{ relations: [{ property: "TYPE", differsFrom: { who: "CHAIN_LINK" } }] }]);
  assert.equal(neg.move, "NEGATE_ACTIVATION");
  assert.equal(destroy.move, "DESTROY");
});

test("Sylvan Dancepione (21903613): chosen 1-3 excavate, cannot be Link Material, & Level copy onto linked monsters", () => {
  const [excEff, lvEff] = effects(21903613);
  assert.equal(excEff.kind, "TRIGGER");
  assert.equal(excEff.event, "SPSUMMON_SUCCESS");
  const [reveal, summon, lockLink, sendRest] = moves(excEff);
  assert.equal(reveal.move, "REVEAL");
  assert.deepEqual(reveal.count, { min: { chosen: { min: 1, max: 3 } }, max: { chosen: { min: 1, max: 3 } } });
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.equal(lockLink.move, "GIVE_EFFECT");
  assert.deepEqual(lockLink.effect?.applies, [{ effect: "CANNOT_BE_LINK_MATERIAL", to: "THIS_CARD", value: 1 }]);
  assert.equal(sendRest.move, "TO_GRAVE");

  assert.equal(lvEff.kind, "IGNITION");
  assert.equal(lvEff.targets, true);
  assert.deepEqual(lvEff.legal?.[0], {
    atLeast: 1,
    of: {
      matching: {
        count: 1,
        from: { own: ["GRAVE"] },
        card: { races: ["PLANT"], types: ["MONSTER"], numbers: { LEVEL: { min: 1 } } },
        targetable: true,
      },
    },
  });
  const [copyLv] = moves(lvEff);
  assert.equal(copyLv.move, "GIVE_EFFECT");
  assert.deepEqual(copyLv.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(copyLv.effect?.applies, [
    { effect: "CHANGE_LEVEL", to: "THIS_CARD", value: { fixed: { number: "LEVEL", of: { ref: "TARGET" } } } },
  ]);
});

test("Teardrop the Rikka Queen (33779875): Ignition/Quick conditional upgrade, Tribute target, & Each time ATK gain", () => {
  const [ign, quick, atk] = effects(33779875);
  assert.equal(ign.kind, "IGNITION");
  assert.equal(quick.kind, "QUICK");
  assert.equal(ign.does?.[0].moves?.[0].move, "TRIBUTE");
  assert.equal(quick.does?.[0].moves?.[0].move, "TRIBUTE");
  assert.equal(atk.kind, "TRIGGER");
  assert.equal(atk.event, "RELEASE");
  assert.equal(atk.mandatory, true);
  const [gain] = moves(atk);
  assert.equal(gain.move, "GIVE_EFFECT");
  assert.deepEqual(gain.until, ["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE", "END_PHASE"]);
  assert.deepEqual(gain.effect?.applies, [
    {
      effect: "UPDATE_ATTACK",
      to: "THIS_CARD",
      value: { fixed: { multiply: [200, { countOf: { cards: { who: "EVENT_CARDS" } } }] } },
    },
  ]);
});

test("Primrose the Rikka Fairy Duo (42651293): Defense Position dual-Summon, +/-2 Level, & opponent Main Phase Xyz Summon", () => {
  const [sp, lv, xyz] = effects(42651293);
  assert.equal(sp.kind, "TRIGGER");
  assert.equal(sp.event, "RELEASE");
  assert.equal(sp.does?.[0].moves?.length, 2);
  assert.deepEqual(sp.does![0].moves![0].position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(sp.does![0].moves![1].position, ["FACEUP_DEFENSE"]);
  assert.equal(lv.kind, "IGNITION");
  assert.equal(lv.modes?.length, 2);
  assert.equal(xyz.kind, "QUICK");
  assert.equal(xyz.does?.[0].moves?.[0].move, "XYZ_SUMMON");
});

test("Rikka Moonlit Waters (81611932): optional Tribute cost, same Level / different names pair, conditional protection, & Extra Deck lock", () => {
  const [act] = effects(81611932);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.cost?.[0].move, "TRIBUTE");
  assert.equal(act.cost?.[0].optional, true);
  assert.equal(act.does?.length, 3);
  const [pairPart, protectPart, lockPart] = act.does!;
  const [choose, toHand, toGrave] = pairPart.moves!;
  assert.equal(choose.move, "CHOOSE");
  assert.equal(choose.pickRequires?.length, 2);
  assert.equal(toHand.move, "TO_HAND");
  assert.equal(toGrave.move, "TO_GRAVE");
  assert.deepEqual(protectPart.requires, [
    { atLeast: 1, of: { among: { cards: { moved: "TRIBUTE", by: "OWN" }, card: { types: ["MONSTER"] } } } },
  ]);
  assert.equal(protectPart.moves?.[0].move, "PLAYER_EFFECT");
  assert.equal(lockPart.moves?.[0].move, "PLAYER_EFFECT");
});

test("Rikka Sacred Queen Strenna (20477370): detach 2 Special Summon in Defense except self + conditional Rikka attach + Set Trap on Tribute", () => {
  const [sp, setTrap] = effects(20477370);
  assert.equal(sp.kind, "IGNITION");
  assert.equal(sp.cost?.[0].move, "DETACH");
  assert.deepEqual(sp.cost?.[0].count, { min: 2, max: 2 });
  assert.equal(sp.does?.length, 2);
  assert.deepEqual(sp.does![0].moves?.[0].position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(sp.does![0].moves?.[0].card?.none, [{ names: [20477370] }]);
  assert.equal(sp.does![1].link, "THEN");
  assert.equal(sp.does![1].optional, true);
  assert.equal(sp.does![1].moves?.[0].move, "ATTACH");
  assert.equal(setTrap.kind, "TRIGGER");
  assert.equal(setTrap.event, "RELEASE");
  assert.equal(setTrap.does?.[0].moves?.[0].move, "SET");
});

test("Teardrop the Rikka Sacred Queen (94078362): alternate Xyz Summon, Quick detach up to 6 + Tribute, & Each time GY attach", () => {
  const parsed = card(94078362);
  assert.equal(parsed.summons?.length, 2);
  const [quick, eachTime] = parsed.effects ?? [];
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.cost?.[0].move, "DETACH");
  assert.deepEqual(quick.cost?.[0].count, { min: 1, max: 6 });
  assert.equal(quick.does?.[0].moves?.[0].move, "TO_GRAVE");
  assert.equal(quick.does?.[1].link, "THEN");
  assert.equal(quick.does?.[1].optional, true);
  assert.equal(quick.does?.[1].moves?.[0].move, "TRIBUTE");
  assert.equal(eachTime.kind, "TRIGGER");
  assert.equal(eachTime.event, "RELEASE");
  assert.equal(eachTime.mandatory, true);
  assert.deepEqual(
    eachTime.does?.[0].moves?.map((m) => m.move),
    ["CHOOSE", "ATTACH"],
  );
});
