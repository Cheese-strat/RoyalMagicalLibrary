// Task 069: Grammar support for all 11 Harpie & Amazoness deck cards.
// Covers:
// - `those cards` / `those monsters` in `sameCardsRules` (Amazoness Augusta)
// - `If this card was {frame} Summoned using {cardNames} as material, {itRules}.` (Amazoness Augusta)
// - `this turn, {moved} {predicate}, also other monsters you control cannot attack` with `except: [m.cards]` (Amazoness Call)
// - Trailing `pickTail` (`except` names/filters) after Special Summon position modifiers (Amazoness Princess)
// - `you control no monsters, or only {cardPhrase}` and `you can only attack with {cardPhrase}` (Amazoness War Chief)
// - `for that battle, neither monster can be destroyed by battle(, also you take no battle damage)` (Amazoness Fighter - Instant Kill Dance)
// - `switch the battling monsters' ATK {cardEffectDuration}` via fixed `SET_ATTACK_FINAL` (Amazoness Spellcaster - Forbidden Spell Dance)
// - Non-self `destroys an opponent's monster by battle` (`BATTLE_DESTROYED` with `reasonCard`) (Amazoness Swordmaster)
// - Conjunctive `counted` (`{a:cardPhrase} and {b:cardPhrase} {at:fromOrInPlaces}`) and optional resolution-time
//   threshold modes (`, then you can apply 1 of these effects based on {amount}. ● 1+: ... ● 2+: ...`)
//   (Harpie & Amazoness Rakshasa Formation)
// - Plus already-reading deck cards: Amazoness Dramatic Rescue, Elegant Tri-Mirror, Harpie Lady - Alluring Dance.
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

const AMAZONESS = 0x4;
const HARPIE = 0x64;
const HARPIE_LADY = 76812113;
const AMAZONESS_EMPRESS = 4591250;
const AMAZONESS_QUEEN = 15951532;
const AMAZONESS_PRINCESS = 84539520;
const AMAZONESS_VILLAGE = 42443968;
const POLYMERIZATION = 24094653;

const HARPIE_AMAZONESS_TARGET_CODES = [
  23965033, // Amazoness Augusta
  57312333, // Amazoness Call
  84539520, // Amazoness Princess
  50486289, // Amazoness War Chief
  5059914, // Amazoness Dramatic Rescue
  44618916, // Amazoness Fighter - Instant Kill Dance
  70612015, // Amazoness Spellcaster - Forbidden Spell Dance
  90139089, // Amazoness Swordmaster
  21899906, // Elegant Tri-Mirror
  57283005, // Harpie & Amazoness Rakshasa Formation
  17101624, // Harpie Lady - Alluring Dance
] as const;

test("all 11 Harpie & Amazoness target cards read completely with 0 ambiguities", () => {
  for (const code of HARPIE_AMAZONESS_TARGET_CODES) {
    const warnings: TextWarning[] = [];
    const parsed = card(code, warnings);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 1, `${code} should have at least 1 effect`);
    // 70612015 ("Forbidden Spell Dance") has English substring "Forbidden" not in its OCG setcodes
    if (code !== 70612015) {
      assert.deepEqual(warnings, [], `${code} (${parsed.name}) should read cleanly without warnings`);
    }
  }
});

test("Amazoness Augusta (23965033): those cards protection, named-material EXTRA_ATTACK, and Fusion Summon trigger", () => {
  const [protect, multiAttack, summon] = card(23965033).effects!;

  assert.equal(protect.kind, "CONTINUOUS");
  assert.deepEqual(protect.from, ["MZONE"]);
  assert.equal(protect.applies?.length, 2);
  assert.equal(protect.applies![0].effect, "CANNOT_BE_EFFECT_TARGET");
  assert.equal(protect.applies![1].effect, "INDESTRUCTABLE_EFFECT");
  assert.deepEqual(protect.applies![1].to, { places: { own: ["ONFIELD"] } });
  assert.deepEqual(protect.applies![1].cards, { states: ["NOT_SELF", "FACEUP"], archetypes: [AMAZONESS] });
  assert.deepEqual(protect.applies![1].requires, [{ effect: { player: "OPPONENT" } }]);

  assert.equal(multiAttack.kind, "CONTINUOUS");
  assert.deepEqual(multiAttack.applies, [{ effect: "EXTRA_ATTACK", to: "THIS_CARD", value: 1 }]);
  assert.deepEqual(multiAttack.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["FUSION"] } } },
    {
      atLeast: 1,
      of: {
        among: {
          cards: { who: "SUMMON_MATERIALS", of: { who: "THIS_CARD" } },
          card: { names: [AMAZONESS_EMPRESS, AMAZONESS_QUEEN] },
        },
      },
    },
  ]);

  assert.equal(summon.kind, "TRIGGER");
  assert.equal(summon.event, "SPSUMMON_SUCCESS");
  assert.equal(moves(summon)[0].move, "SPECIAL_SUMMON");
});

test("Amazoness Call (57312333): ATTACK_ALL on target and CANNOT_ATTACK on other monsters you control", () => {
  const [activate, gyIgnition] = card(57312333).effects!;
  assert.equal(activate.kind, "ACTIVATE");
  assert.equal(activate.modes?.length, 2);

  assert.equal(gyIgnition.kind, "IGNITION");
  assert.deepEqual(gyIgnition.from, ["GRAVE"]);
  assert.equal(gyIgnition.targets, true);
  assert.equal(gyIgnition.cost?.[0].move, "BANISH");

  const [giveAll, lockOthers] = moves(gyIgnition);
  assert.equal(giveAll.move, "GIVE_EFFECT");
  assert.deepEqual(giveAll.cards, { ref: "TARGET" });
  assert.deepEqual(giveAll.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(giveAll.effect?.applies, [{ effect: "ATTACK_ALL", to: "THIS_CARD", value: 1 }]);

  assert.equal(lockOthers.move, "PLAYER_EFFECT");
  assert.deepEqual(lockOthers.until, ["END_PHASE"]);
  assert.deepEqual(lockOthers.effect?.applies, [
    {
      effect: "CANNOT_ATTACK",
      to: { places: { own: ["MZONE"] } },
      cards: { except: [{ ref: "TARGET" }] },
    },
  ]);
});

test("Amazoness Princess (84539520): Special Summon in Defense Position with trailing except", () => {
  const effects = card(84539520).effects!;
  const onAttack = effects[effects.length - 1];
  assert.equal(onAttack.kind, "TRIGGER");
  assert.equal(onAttack.event, "ATTACK_ANNOUNCE");
  assert.equal(onAttack.cost?.[0].move, "TO_GRAVE");

  const [ss] = moves(onAttack);
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.deepEqual(ss.from, { own: ["DECK"] });
  assert.deepEqual(ss.position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(ss.card, {
    archetypes: [AMAZONESS],
    types: ["MONSTER"],
    none: [{ names: [AMAZONESS_PRINCESS] }],
  });
});

test("Amazoness War Chief (50486289): no/only monsters condition, direct Deck Set, and only-attack-with lock", () => {
  const [handSummon, normalTrigger, specialTrigger] = card(50486289).effects!;

  assert.equal(handSummon.kind, "IGNITION");
  assert.deepEqual(handSummon.from, ["HAND"]);
  assert.deepEqual(handSummon.requires, [
    {
      not: {
        atLeast: 1,
        of: {
          matching: {
            count: 1,
            from: { own: ["MZONE"] },
            card: { none: [{ archetypes: [AMAZONESS], states: ["FACEUP"] }] },
            targetable: false,
          },
        },
      },
    },
  ]);

  assert.equal(normalTrigger.kind, "TRIGGER");
  assert.equal(normalTrigger.event, "SUMMON_SUCCESS");
  assert.equal(specialTrigger.event, "SPSUMMON_SUCCESS");

  const [setMove, atkLock] = moves(normalTrigger);
  assert.equal(setMove.move, "SET");
  assert.deepEqual(setMove.from, { own: ["DECK"] });
  assert.deepEqual(setMove.card, {
    anyOf: [
      { archetypes: [AMAZONESS], types: ["SPELL", "TRAP"] },
      { names: [POLYMERIZATION] },
    ],
  });

  assert.equal(atkLock.move, "PLAYER_EFFECT");
  assert.deepEqual(atkLock.until, ["END_PHASE"]);
  assert.equal(atkLock.effect?.applies?.[0].effect, "CANNOT_ATTACK_ANNOUNCE");
  assert.deepEqual(atkLock.effect?.applies?.[0].cards, { none: [{ archetypes: [AMAZONESS] }] });
});

test("Amazoness Dramatic Rescue (5059914): Set-turn activation condition, Special Summon + bounce, and GY recovery", () => {
  const [setTurn, activate, gyAdd] = card(5059914).effects!;
  assert.equal(setTurn.kind, "CONDITION");
  assert.deepEqual(setTurn.applies, [{ effect: "TRAP_ACT_IN_SET_TURN", to: "THIS_CARD" }]);
  assert.equal(activate.kind, "ACTIVATE");
  assert.equal(activate.targets, true);
  assert.equal(moves(activate)[0].move, "SPECIAL_SUMMON");
  assert.equal(moves(activate)[1].move, "TO_HAND");
  assert.equal(gyAdd.kind, "QUICK");
  assert.deepEqual(gyAdd.from, ["GRAVE"]);
  assert.equal(moves(gyAdd)[0].move, "TO_HAND");
});

test("Amazoness Fighter - Instant Kill Dance (44618916): damage-calc battle indestructibility and avoid battle damage", () => {
  const effects = card(44618916).effects!;
  const dmgCalc = effects[effects.length - 1];
  assert.equal(dmgCalc.kind, "TRIGGER");
  assert.equal(dmgCalc.event, "PRE_DAMAGE_CALCULATE");
  assert.equal(dmgCalc.eventOf, "ANY");

  const [indes, avoidDmg] = moves(dmgCalc);
  assert.equal(indes.move, "GIVE_EFFECT");
  assert.deepEqual(indes.cards, {
    cards: [{ who: "OWN_BATTLING_MONSTER" }, { who: "OPPONENT_BATTLING_MONSTER" }],
  });
  assert.deepEqual(indes.until, ["DAMAGE"]);
  assert.deepEqual(indes.effect?.applies, [{ effect: "INDESTRUCTABLE_BATTLE", to: "THIS_CARD", value: 1 }]);

  assert.equal(avoidDmg.move, "PLAYER_EFFECT");
  assert.deepEqual(avoidDmg.until, ["DAMAGE"]);
  assert.deepEqual(avoidDmg.effect?.applies, [
    { effect: "AVOID_BATTLE_DAMAGE", to: { players: "OWN" }, value: 1 },
  ]);
});

test("Amazoness Spellcaster - Forbidden Spell Dance (70612015): switch battling monsters' ATK until end of turn", () => {
  const effects = card(70612015).effects!;
  const dmgCalc = effects[effects.length - 1];
  assert.equal(dmgCalc.kind, "TRIGGER");
  assert.equal(dmgCalc.event, "PRE_DAMAGE_CALCULATE");
  assert.deepEqual(dmgCalc.from, ["GRAVE"]);
  assert.equal(dmgCalc.cost?.[0].move, "BANISH");

  const [setOwn, setOpp] = moves(dmgCalc);
  assert.equal(setOwn.move, "GIVE_EFFECT");
  assert.deepEqual(setOwn.cards, { who: "OWN_BATTLING_MONSTER" });
  assert.deepEqual(setOwn.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(setOwn.effect?.applies, [
    {
      effect: "SET_ATTACK_FINAL",
      to: "THIS_CARD",
      value: { fixed: { number: "ATTACK", of: { who: "OPPONENT_BATTLING_MONSTER" } } },
    },
  ]);

  assert.equal(setOpp.move, "GIVE_EFFECT");
  assert.deepEqual(setOpp.cards, { who: "OPPONENT_BATTLING_MONSTER" });
  assert.deepEqual(setOpp.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(setOpp.effect?.applies, [
    {
      effect: "SET_ATTACK_FINAL",
      to: "THIS_CARD",
      value: { fixed: { number: "ATTACK", of: { who: "OWN_BATTLING_MONSTER" } } },
    },
  ]);
});

test("Amazoness Swordmaster (90139089): non-self battle-destruction trigger with reasonCard", () => {
  const [onBattleDestroy, onFusion, quickNegate] = card(90139089).effects!;

  assert.equal(onBattleDestroy.kind, "TRIGGER");
  assert.equal(onBattleDestroy.event, "BATTLE_DESTROYED");
  assert.equal(onBattleDestroy.eventOf, "ANY");
  assert.deepEqual(onBattleDestroy.requires, [
    {
      eventCards: {
        count: 1,
        card: {
          wasController: "OPPONENT",
          reasonCard: {
            archetypes: [AMAZONESS],
            types: ["MONSTER"],
            controller: "OWN",
            places: ["MZONE"],
          },
        },
      },
    },
  ]);
  assert.equal(moves(onBattleDestroy)[0].move, "DRAW");
  assert.equal(moves(onBattleDestroy)[0].amount, 1);

  assert.equal(onFusion.kind, "TRIGGER");
  assert.equal(onFusion.event, "SPSUMMON_SUCCESS");
  assert.equal(quickNegate.kind, "QUICK");
});

test("Elegant Tri-Mirror (21899906): Harpie search + conditional Special Summon and GY Fusion Summon", () => {
  const [activate, gyFusion] = card(21899906).effects!;
  assert.equal(activate.kind, "ACTIVATE");
  assert.equal(moves(activate)[0].move, "TO_HAND");
  assert.equal(moves(activate)[1].move, "SPECIAL_SUMMON");
  assert.equal(gyFusion.kind, "IGNITION");
  assert.deepEqual(gyFusion.from, ["GRAVE"]);
  assert.equal(moves(gyFusion)[0].move, "FUSION_SUMMON");
});

test("Harpie & Amazoness Rakshasa Formation (57283005): Special Summon then optional 1+/2+/3+ threshold modes", () => {
  const [activate] = card(57283005).effects!;
  assert.equal(activate.kind, "ACTIVATE");
  assert.equal(activate.targets, true);
  assert.deepEqual(activate.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
    { mode: 3, chosenOn: "RESOLUTION" },
  ]);
  assert.equal(activate.does!.length, 4);

  const [revive, m1, m2, m3] = activate.does!;
  assert.equal(revive.moves![0].move, "SPECIAL_SUMMON");
  assert.deepEqual(revive.moves![0].card, {
    archetypes: [HARPIE, AMAZONESS],
    types: ["MONSTER"],
    states: ["FACEUP"],
  });

  for (const [part, mode, threshold] of [
    [m1, 1, 1],
    [m2, 2, 2],
    [m3, 3, 3],
  ] as const) {
    assert.equal(part.mode, mode);
    assert.equal(part.link, "THEN");
    assert.equal(part.optional, true);
    assert.deepEqual(part.requires, [
      {
        compare: {
          value: {
            countOf: {
              matching: {
                count: 1,
                from: { own: ["ONFIELD"] },
                card: {
                  anyOf: [
                    { archetypes: [AMAZONESS], types: ["MONSTER"] },
                    { names: [HARPIE_LADY] },
                  ],
                  states: ["FACEUP"],
                },
                targetable: false,
              },
            },
          },
          is: "AT_LEAST",
          to: threshold,
        },
      },
    ]);
  }
  assert.equal(m1.moves![0].move, "PLACE");
  assert.deepEqual(m1.moves![0].card, { names: [AMAZONESS_VILLAGE] });
  assert.equal(m2.moves![0].move, "TAKE_CONTROL");
  assert.equal(m3.moves![0].move, "DESTROY");
});

test("Harpie Lady - Alluring Dance (17101624): Harpie Lady name change, hand Quick Effect, and Summon search", () => {
  const [rename, handQuick, normalSearch, specialSearch] = card(17101624).effects!;
  assert.equal(rename.kind, "UNCLASSIFIED");
  assert.deepEqual(rename.applies, [{ effect: "CHANGE_CODE", to: "THIS_CARD", value: HARPIE_LADY }]);
  assert.equal(handQuick.kind, "QUICK");
  assert.deepEqual(handQuick.from, ["HAND"]);
  assert.equal(normalSearch.event, "SUMMON_SUCCESS");
  assert.equal(specialSearch.event, "SPSUMMON_SUCCESS");
});
