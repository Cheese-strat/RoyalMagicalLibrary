// Task 070: Sun God & The Winged Dragon of Ra deck cards (15 cards).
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
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

test("11587414 The True Sun God", () => {
  const c = card(11587414);
  assert.equal(c.effects?.length, 3);
  const [act, cont, ign] = c.effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(cont.kind, "CONTINUOUS");
  assert.equal(cont.applies?.[0]?.effect, "CANNOT_ATTACK");
  assert.deepEqual(cont.applies?.[0]?.cards?.statuses, ["SPSUMMON_TURN"]);
  assert.deepEqual(cont.applies?.[0]?.cards?.none, [{ names: [10000010], states: ["FACEUP"] }]);
  assert.equal(ign.kind, "IGNITION");
  assert.deepEqual(
    moves(ign).map((m) => m.move),
    ["TO_GRAVE", "TO_GRAVE"],
  );
  assert.ok(ign.does?.[0]?.moves?.[0]?.card?.anyOf);
  assert.deepEqual(ign.does?.[1]?.moves?.[0]?.from, { own: ["MZONE"] });
});

test("10000010 The Winged Dragon of Ra", () => {
  const c = card(10000010);
  const trib = c.summons?.find((s) => s.method === "TRIBUTE" && s.kind === "CONDITION");
  assert.ok(trib);
  assert.deepEqual(trib.materials?.[0]?.count, { min: 3, max: 3 });
  assert.deepEqual(trib.positions, ["FACEUP"]);
  assert.ok(c.effects?.some((e) => e.kind === "CONDITION" && e.applies?.[0]?.effect === "CANNOT_MSET"));
  assert.ok(c.effects?.some((e) => e.kind === "CONDITION" && e.applies?.[0]?.effect === "CANNOT_DISABLE_SUMMON"));
  const chainLock = c.effects?.find((e) => e.kind === "AUTO" && e.event === "SUMMON_SUCCESS");
  assert.equal(chainLock?.does?.[0]?.moves?.[0]?.move, "CHAIN_LIMIT");
  assert.equal(chainLock?.does?.[0]?.moves?.[0]?.canRespond, "NONE");
  const atk = c.effects?.find((e) => e.kind === "TRIGGER" && e.event === "SUMMON_SUCCESS");
  assert.equal(atk?.cost?.[0]?.move, "PAY_LP");
  assert.deepEqual(atk?.cost?.[0]?.amount, { subtract: [{ lifePoints: "OWN" }, 100] });
  const gain = atk?.does?.[0]?.moves?.[0];
  assert.equal(gain?.move, "GIVE_EFFECT");
  assert.deepEqual(
    gain?.effect?.applies?.map((a) => a.effect),
    ["UPDATE_ATTACK", "UPDATE_DEFENSE"],
  );
});

test("10000090 The Winged Dragon of Ra - Immortal Phoenix", () => {
  const c = card(10000090);
  assert.equal(c.rules.mustBeProperlySummoned, true);
  assert.equal(c.rules.cannotNormalSummon, true);
  const cond = c.effects?.find((e) => e.kind === "CONDITION" && e.applies?.[0]?.effect === "SPSUMMON_CONDITION");
  assert.deepEqual(cond?.applies?.[0]?.requires, [{ effect: { otherCards: false } }]);
  const revive = c.effects?.find((e) => e.kind === "TRIGGER" && e.event === "TO_GRAVE");
  assert.equal(revive?.onActivation?.[0]?.move, "CHAIN_LIMIT");
  assert.equal(revive?.onActivation?.[0]?.canRespond, "NONE");
  assert.ok(c.effects?.some((e) => e.kind === "CONTINUOUS" && e.applies?.[0]?.effect === "IMMUNE_EFFECT"));
});

test("10000080 The Winged Dragon of Ra - Sphere Mode", () => {
  const c = card(10000080);
  const trib = c.summons?.find((s) => s.method === "TRIBUTE" && s.kind === "CONDITION");
  assert.equal(trib?.player, "BOTH");
  assert.deepEqual(trib?.materials?.[0]?.count, { min: 3, max: 3 });
  const shift = c.effects?.find((e) => e.kind === "AUTO" && e.event === "SUMMON_SUCCESS");
  assert.equal(shift?.does?.[0]?.moves?.[0]?.move, "PLAYER_EFFECT");
  assert.deepEqual(shift?.does?.[0]?.moves?.[0]?.until, ["NEXT_TURN_END_PHASE"]);
  assert.ok(
    c.effects?.some(
      (e) =>
        e.kind === "CONTINUOUS" &&
        e.applies?.some((a) => a.effect === "CANNOT_BE_BATTLE_TARGET") &&
        e.applies?.some((a) => a.effect === "CANNOT_BE_EFFECT_TARGET"),
    ),
  );
  const ign = c.effects?.find((e) => e.kind === "IGNITION");
  assert.deepEqual(
    moves(ign!).map((m) => m.move),
    ["SPECIAL_SUMMON", "GIVE_EFFECT"],
  );
  const setStats = ign?.does?.[1]?.moves?.[0]?.effect?.applies;
  assert.deepEqual(
    setStats?.map((a) => [a.effect, a.value]),
    [
      ["SET_ATTACK", 4000],
      ["SET_DEFENSE", 4000],
    ],
  );
});

test("79654215 Egyptian God Slime, Protector of the Sun God", () => {
  const c = card(79654215);
  assert.equal(c.effects?.length, 3);
  const [act, trig, ind] = c.effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.does?.[0]?.moves?.[0]?.move, "SPECIAL_SUMMON");
  assert.deepEqual(act.does?.[0]?.moves?.[0]?.summonType, ["SELF"]);
  assert.equal(trig.kind, "TRIGGER");
  assert.equal(trig.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(
    moves(trig).map((m) => m.move),
    ["TO_HAND", "SPECIAL_SUMMON"],
  );
  assert.equal(ind.kind, "CONTINUOUS");
  assert.equal(ind.applies?.[0]?.effect, "INDESTRUCTABLE_EFFECT");
});

test("45430558 Gil Garth, Exterminator of the Sun God", () => {
  const c = card(45430558);
  assert.equal(c.effects?.length, 3);
  const ep = c.effects?.find((e) => e.event === "PHASE_END");
  assert.equal(ep?.kind, "TRIGGER");
  assert.deepEqual(ep?.from, ["GRAVE"]);
  assert.equal(ep?.does?.[0]?.moves?.[0]?.move, "TO_HAND");
});

test("82951145 Helpoemer, Chanter of the Sun God", () => {
  const c = card(82951145);
  assert.equal(c.effects?.length, 3);
  const trig = c.effects?.find((e) => e.event === "SPSUMMON_SUCCESS");
  assert.deepEqual(
    moves(trig!).map((m) => m.move),
    ["TO_HAND", "DISCARD"],
  );
  assert.deepEqual(trig?.does?.[1]?.requires, [
    { compare: { value: { subtract: [{ lifePoints: "OPPONENT" }, { lifePoints: "OWN" }] }, is: "AT_LEAST", to: 2000 } },
  ]);
});

test("64740385 Lava Golem, Steelcage of the Sun God", () => {
  const c = card(64740385);
  const proc = c.summons?.find((s) => s.method === "PROCEDURE");
  assert.equal(proc?.player, "OPPONENT");
  assert.deepEqual(proc?.zones, ["MZONE"]);
  assert.deepEqual(
    proc?.cost?.map((m) => m.move),
    ["TO_GRAVE", "PLAYER_EFFECT"],
  );
  assert.equal(c.rules.summonLimit?.count, 1);
  assert.ok(c.effects?.some((e) => e.event === "PHASE_STANDBY" && e.does?.[0]?.moves?.[0]?.move === "DAMAGE"));
});

test("18446859 Makyura, Destructor of the Sun God", () => {
  const c = card(18446859);
  const setTrig = c.effects?.find((e) => e.event === "SUMMON_SUCCESS");
  assert.deepEqual(
    moves(setTrig!).map((m) => m.move),
    ["SET", "GIVE_EFFECT"],
  );
  assert.deepEqual(
    setTrig?.does?.[1]?.moves?.[0]?.effect?.applies?.map((a) => a.effect),
    ["TRAP_ACT_IN_SET_TURN", "QP_ACT_IN_SET_TURN"],
  );
  assert.ok(c.effects?.some((e) => e.event === "PHASE_END" && e.from?.includes("GRAVE")));
});

test("22011594 Necromancer of Dragon Magic", () => {
  const c = card(22011594);
  assert.equal(c.effects?.length, 1);
  const ign = c.effects![0];
  assert.equal(ign.kind, "IGNITION");
  assert.deepEqual(
    moves(ign).map((m) => m.move),
    ["REVEAL", "CHOOSE", "GIVE_EFFECT", "FUSION_SUMMON", "PLAYER_EFFECT"],
  );
  assert.equal(ign.does?.[1]?.moves?.[0]?.materialMove, "BANISH");
});

test("43266500 Sun God Domination", () => {
  const c = card(43266500);
  assert.equal(c.effects?.length, 2);
  const [act, gy] = c.effects!;
  assert.deepEqual(
    moves(act).map((m) => m.move),
    ["SPECIAL_SUMMON", "TAKE_CONTROL"],
  );
  assert.deepEqual(act.does?.[0]?.moves?.[0]?.from, { own: ["GRAVE"], opponent: ["GRAVE"] });
  assert.equal(gy.kind, "QUICK");
  assert.deepEqual(
    gy.cost?.map((m) => m.move),
    ["BANISH", "TRIBUTE"],
  );
  assert.equal(gy.does?.[0]?.moves?.[0]?.move, "GAIN_LP");
});

test("58406693 The Immortal Sun God", () => {
  const c = card(58406693);
  assert.equal(c.effects?.length, 2);
  const [act, gy] = c.effects!;
  assert.deepEqual(
    moves(act).map((m) => m.move),
    ["SPECIAL_SUMMON", "TO_GRAVE", "SPECIAL_SUMMON", "PLAYER_EFFECT"],
  );
  assert.equal(act.does?.[3]?.link, "AND");
  assert.equal(act.does?.[3]?.optional, false);
  assert.equal(gy.kind, "IGNITION");
  assert.deepEqual(gy.from, ["GRAVE"]);
});

test("85804398 The Sun God Leading Down into Darkness", () => {
  const c = card(85804398);
  assert.equal(c.effects?.length, 3);
  const [act, ign, trig] = c.effects!;
  assert.equal(act.cost?.[0]?.move, "TO_GRAVE");
  assert.equal(ign.kind, "IGNITION");
  assert.equal(trig.event, "BATTLE_DESTROYED");
  assert.deepEqual(
    moves(trig).map((m) => m.move),
    ["DAMAGE", "GAIN_LP"],
  );
  assert.ok(trig.does?.[0]?.moves?.[0]?.ofController);
});

test("10000100 The Winged Dragon of Ra, Sun God of Darkness", () => {
  const c = card(10000100);
  assert.equal(c.effects?.length, 3);
  const [imm, quick, atk] = c.effects!;
  assert.equal(imm.applies?.[0]?.effect, "IMMUNE_EFFECT");
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.cost?.[0]?.move, "DISCARD");
  assert.deepEqual(quick.onActivation?.[0]?.declare, ["USED_OPPONENT_MZONE"]);
  assert.equal(quick.does?.[0]?.moves?.[0]?.move, "TO_GRAVE");
  assert.equal(quick.does?.[0]?.moves?.[0]?.doneBy, "OPPONENT");
  assert.equal(atk.event, "ATTACK_ANNOUNCE");
  assert.deepEqual(atk.cost?.[0]?.amount, { subtract: [{ lifePoints: "OWN" }, 1] });
});

test("81839663 Viser Des Shock, Tormentor of the Sun God", () => {
  const c = card(81839663);
  assert.equal(c.effects?.length, 3);
  assert.equal(c.effects?.[0]?.applies?.[0]?.effect, "INDESTRUCTABLE_BATTLE");
  assert.equal(c.effects?.[1]?.event, "TO_GRAVE");
  assert.equal(c.effects?.[2]?.event, "PHASE_END");
  assert.deepEqual(c.effects?.[2]?.from, ["GRAVE"]);
});
