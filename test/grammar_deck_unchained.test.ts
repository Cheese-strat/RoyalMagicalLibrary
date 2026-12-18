// Task 054: Grammar support for the 16 Unchained archetype cards.
// Covers:
// - Destruction trigger exclusions ("destroyed by card effect, except [by [the effect of]] <Name> [, or by battle]")
// - GY-arrival destruction conditions ("destroyed [on the field] and sent there this turn")
// - Conditional summon restrictions & field-exit redirects ("place it on the bottom of the Deck when it leaves the
//   field", "while it is face-up in the Monster Zone, ...", "..., while you control either of those face-up monsters",
//   and parenthesized "(but ...) or add it to your hand")
// - Unchained Link Summon & destruction follow-ups ("by using only that opponent's monster and this card you control
//   [as material]", "using only those 2 monsters", "Set it to your field", "up to the number shuffled", "apply any of
//   the following effects, in sequence, based on the original types of the destroyed cards")
// - "target 1 of them", "negate the targeted monster's effects until the end of this turn",
//   "When a monster effect is activated on the field and you control ..." + "destroy the monster that activated that effect"
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const read = <T>(kind: string, text: string): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, text);
    return "value" in r ? untagged(r.value) : undefined;
  });
const card = (code: number, warnings: TextWarning[] = []): CardSchema =>
  untagged(konamiReader(library, code, "test", warnings));
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const UNCHAINED_TARGET_CODES = [
  41165831, // Unchained Soul of Sharvara
  88554436, // Unchained Soul of Shyama
  1966438, // Abominable Unchained Soul
  68625623, // Unchained Malevolent Magistrate Kamura
  31531914, // Unchained Ogre Shma
  95136979, // Unchained Ogre Shara
  26236560, // Unchained Twins - Aruha
  53624265, // Unchained Twins - Rakea
  31588572, // Unchained Twins - Sarama
  67803035, // Reincarnation of the Unchained
  93898740, // Unchained Syncretism
  94014327, // Unchained Firelord of Yama
  21419436, // Unchained Soul Rage Abominator
  67680512, // Unchained Soul of Rage
  93084621, // Unchained Soul of Anguish
  29479265, // Unchained Abomination
] as const;

test("all 16 Unchained target cards read completely with 0 warnings/ambiguities", () => {
  for (const code of UNCHAINED_TARGET_CODES) {
    const warnings: TextWarning[] = [];
    const parsed = card(code, warnings);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 2, `${code} should have at least 2 effects`);
    assert.deepEqual(warnings, [], `${code} (${parsed.name}) should read cleanly without warnings`);
  }
});

test("Sharvara (41165831): while-face-up-in-MZONE Fiend lock on Special Summon", () => {
  const [ss, setTrap] = card(41165831).effects!;
  assert.equal(ss.kind, "QUICK");
  assert.deepEqual(ss.from, ["HAND"]);
  const [, ssPart] = ss.does!;
  assert.equal(ssPart.link, "AND_IF_YOU_DO");
  const [summon, lock] = ssPart.moves!;
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.deepEqual(summon.cards, { who: "THIS_CARD" });
  assert.equal(lock.move, "GIVE_EFFECT");
  assert.deepEqual(lock.cards, { who: "THIS_CARD" });
  assert.deepEqual(lock.until, ["LEAVES_FIELD_OR_FLIPS"]);
  assert.deepEqual(lock.effect?.applies, [
    { effect: "CANNOT_SPECIAL_SUMMON", to: { players: "OWN" }, cards: { none: [{ races: ["FIEND"] }] } },
  ]);
  assert.equal(setTrap.kind, "TRIGGER");
  assert.equal(setTrap.event, "TO_GRAVE");
});

test("Shyama (88554436) & Abominable Unchained Soul (1966438): DECKBOT leave-field redirect & GY destroyed-this-turn condition", () => {
  const [, shyamaRevive] = card(88554436).effects!;
  assert.equal(shyamaRevive.kind, "IGNITION");
  assert.deepEqual(shyamaRevive.from, ["GRAVE"]);
  const [, shyamaRedirect] = shyamaRevive.does![1].moves!;
  assert.equal(shyamaRedirect.move, "GIVE_EFFECT");
  assert.deepEqual(shyamaRedirect.cards, { who: "THIS_CARD" });
  assert.deepEqual(shyamaRedirect.until, ["RESETS_REDIRECT"]);
  assert.deepEqual(shyamaRedirect.effect?.applies, [
    { effect: "LEAVE_FIELD_REDIRECT", to: "THIS_CARD", value: "LOCATION_DECKBOT" },
  ]);

  const [, , abomEndPhase] = card(1966438).effects!;
  assert.equal(abomEndPhase.kind, "TRIGGER");
  assert.equal(abomEndPhase.event, "PHASE_END");
  assert.deepEqual(abomEndPhase.from, ["GRAVE"]);
  assert.deepEqual(abomEndPhase.requires, [
    {
      is: {
        cards: { who: "THIS_CARD" },
        filter: { reasons: ["DESTROY"], wasIn: ["ONFIELD"], states: ["ARRIVED_THIS_TURN"] },
      },
    },
  ]);
  const [abomSummon, abomRedirect] = abomEndPhase.does![0].moves!;
  assert.equal(abomSummon.move, "SPECIAL_SUMMON");
  assert.deepEqual(abomRedirect.effect?.applies, [
    { effect: "LEAVE_FIELD_REDIRECT", to: "THIS_CARD", value: "LOCATION_DECKBOT" },
  ]);
});

test("Kamura (68625623): optional sequential follow-ups based on originalTypes of destroyed cards", () => {
  const [kamuraSummon, kamuraFloat] = card(68625623).effects!;
  assert.equal(kamuraSummon.kind, "IGNITION");
  assert.deepEqual(kamuraSummon.from, ["HAND"]);
  assert.equal(kamuraSummon.does!.length, 4);

  const [pFirst, pMonster, pSpell, pTrap] = kamuraSummon.does!;
  assert.equal(pFirst.moves![0].move, "DESTROY");
  assert.equal(pFirst.moves![1].move, "SPECIAL_SUMMON");

  assert.equal(pMonster.link, "THEN");
  assert.equal(pMonster.optional, true);
  assert.deepEqual(pMonster.requires, [
    { atLeast: 1, of: { among: { cards: { moved: "DESTROY" }, card: { originalTypes: ["MONSTER"] } } } },
  ]);
  assert.equal(pMonster.moves![0].move, "DRAW");

  assert.equal(pSpell.link, "ALSO_AFTER_THAT");
  assert.equal(pSpell.optional, true);
  assert.deepEqual(pSpell.requires, [
    { atLeast: 1, of: { among: { cards: { moved: "DESTROY" }, card: { originalTypes: ["SPELL"] } } } },
  ]);
  assert.equal(pSpell.moves![0].move, "CHANGE_POSITION");

  assert.equal(pTrap.link, "ALSO_AFTER_THAT");
  assert.equal(pTrap.optional, true);
  assert.deepEqual(pTrap.requires, [
    { atLeast: 1, of: { among: { cards: { moved: "DESTROY" }, card: { originalTypes: ["TRAP"] } } } },
  ]);
  assert.equal(pTrap.moves![0].move, "DESTROY");
  assert.deepEqual(pTrap.moves![0].card, { states: ["NOT_SELF"] });

  assert.equal(kamuraFloat.kind, "TRIGGER");
  assert.equal(kamuraFloat.event, "DESTROYED");
});

test("Shma (31531914), Aruha (26236560), Rakea (53624265), Sarama (31588572): self-destruction exclusions & Set it to your field", () => {
  for (const code of [31531914, 26236560, 53624265, 31588572]) {
    const [, floatEff] = card(code).effects!;
    assert.equal(floatEff.kind, "TRIGGER");
    assert.equal(floatEff.event, "DESTROYED");
    assert.equal(floatEff.eventOf, "SELF");
    assert.deepEqual(floatEff.requires, [
      {
        is: {
          cards: { who: "THIS_CARD" },
          filter: {
            wasIn: ["ONFIELD"],
            anyOf: [
              { reasons: ["BATTLE"] },
              { reasons: ["EFFECT"], reasonCard: { none: [{ names: [code] }] } },
            ],
          },
        },
      },
    ]);
  }

  // Sarama's first effect: "Set it to your field, then destroy 1 card you control."
  const [saramaSet] = card(31588572).effects!;
  assert.equal(saramaSet.kind, "IGNITION");
  assert.equal(saramaSet.does![0].moves![0].move, "SET");
  assert.deepEqual(saramaSet.does![0].moves![0].cards, { ref: "TARGET" });
  assert.equal(saramaSet.does![1].link, "THEN");
  assert.equal(saramaSet.does![1].moves![0].move, "DESTROY");
});

test("Shara (95136979) & Abomination (29479265): field destruction exclusions & parenthesized modal redirect", () => {
  const [, sharaGy] = card(95136979).effects!;
  assert.equal(sharaGy.kind, "TRIGGER");
  assert.equal(sharaGy.event, "DESTROYED");
  assert.equal(sharaGy.eventOf, "ANY");
  assert.deepEqual(sharaGy.from, ["GRAVE"]);
  assert.deepEqual(sharaGy.requires, [
    {
      eventCards: {
        count: 1,
        card: {
          wasIn: ["ONFIELD"],
          anyOf: [
            { reasons: ["BATTLE"] },
            { reasons: ["EFFECT"], reasonCard: { none: [{ names: [95136979] }] } },
          ],
        },
      },
    },
  ]);
  assert.deepEqual(sharaGy.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
  ]);
  assert.equal(sharaGy.does![0].moves![0].move, "TO_HAND");
  assert.deepEqual(sharaGy.does![0].moves![0].cards, { who: "THIS_CARD" });
  assert.equal(sharaGy.does![1].moves![0].move, "SPECIAL_SUMMON");
  assert.equal(sharaGy.does![1].moves![1].move, "GIVE_EFFECT");
  assert.deepEqual(sharaGy.does![1].moves![1].effect?.applies, [
    { effect: "LEAVE_FIELD_REDIRECT", to: "THIS_CARD", value: "LOCATION_DECKBOT" },
  ]);

  const [abomEffectDes] = card(29479265).effects!;
  assert.equal(abomEffectDes.kind, "TRIGGER");
  assert.equal(abomEffectDes.event, "DESTROYED");
  assert.equal(abomEffectDes.eventOf, "ANY");
  assert.deepEqual(abomEffectDes.requires, [
    {
      eventCards: {
        count: 1,
        card: {
          wasIn: ["ONFIELD"],
          reasons: ["EFFECT"],
          reasonCard: { none: [{ names: [29479265] }] },
        },
      },
    },
    { not: { phase: ["DAMAGE", "DAMAGE_CAL"] } },
  ]);
});

test("Reincarnation of the Unchained (67803035): destroy other cards you control up to the number shuffled", () => {
  const [, shuffleAndDestroy] = card(67803035).effects!;
  assert.equal(shuffleAndDestroy.kind, "IGNITION");
  assert.equal(shuffleAndDestroy.does![0].moves![0].move, "TO_DECK");
  const bonus = shuffleAndDestroy.does![1];
  assert.equal(bonus.link, "THEN");
  assert.equal(bonus.optional, true);
  assert.equal(bonus.moves![0].move, "DESTROY");
  assert.deepEqual(bonus.moves![0].count, { min: 1, max: { countOf: { moved: "TO_DECK" } } });
  assert.deepEqual(bonus.moves![0].card, { states: ["NOT_SELF"] });
});

test("Syncretism (93898740), Rage (67680512), Anguish (93084621): Unchained Link Summons", () => {
  const [syncretism] = card(93898740).effects!;
  assert.equal(syncretism.kind, "ACTIVATE");
  const [synLink] = moves(syncretism);
  assert.equal(synLink.move, "LINK_SUMMON");
  assert.deepEqual(synLink.card, { races: ["FIEND"], types: ["LINK"] });
  assert.deepEqual(synLink.to, { ref: "TARGET" });

  for (const [code, kind] of [
    [67680512, "QUICK"],
    [93084621, "IGNITION"],
  ] as const) {
    const [linkEff] = card(code).effects!;
    assert.equal(linkEff.kind, kind);
    const [linkMove] = moves(linkEff);
    assert.equal(linkMove.move, "LINK_SUMMON");
    assert.deepEqual(linkMove.card, {
      attributes: ["DARK"],
      types: ["LINK"],
      none: [{ names: [code] }],
    });
    assert.deepEqual(linkMove.to, { cards: [{ ref: "TARGET" }, { who: "THIS_CARD" }] });
  }
});

test("Firelord of Yama (94014327): GY destroyed-this-turn filter & while-you-control-either Fiend lock", () => {
  const [yamaRevive, yamaReplace] = card(94014327).effects!;
  assert.equal(yamaRevive.kind, "TRIGGER");
  assert.equal(yamaRevive.event, "PHASE_END");
  const [summon, lock] = moves(yamaRevive);
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.deepEqual(summon.count, { min: 1, max: 2 });
  assert.deepEqual(summon.card, {
    races: ["FIEND"],
    types: ["MONSTER"],
    reasons: ["DESTROY"],
    states: ["ARRIVED_THIS_TURN"],
  });
  assert.equal(lock.move, "GIVE_EFFECT");
  assert.deepEqual(lock.cards, { ref: "TARGET" });
  assert.deepEqual(lock.until, ["LEAVES_FIELD_OR_FLIPS", "RESET_CONTROL"]);
  assert.deepEqual(lock.effect?.applies, [
    { effect: "CANNOT_SPECIAL_SUMMON", to: { players: "OWN" }, cards: { none: [{ races: ["FIEND"] }] } },
  ]);
  assert.equal(yamaReplace.kind, "AUTO");
  assert.equal(yamaReplace.event, "DESTROY_REPLACE");
});

test("Unchained Soul Rage Abominator (21419436): target 1 of them + negate targeted monster + GY field-effect destroy", () => {
  const [negateEff, gyDestroy] = card(21419436).effects!;
  assert.equal(negateEff.kind, "TRIGGER");
  assert.equal(negateEff.event, "SPSUMMON_SUCCESS");
  const [desFiend, negTarget] = moves(negateEff);
  assert.equal(desFiend.move, "DESTROY");
  assert.equal(negTarget.move, "GIVE_EFFECT");
  assert.deepEqual(negTarget.cards, { ref: "TARGET" });
  assert.deepEqual(negTarget.from, {});
  assert.deepEqual(negTarget.card, { among: [{ who: "EVENT_CARDS" }] });
  assert.deepEqual(negTarget.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(negTarget.effect?.applies, [
    { effect: "DISABLE", to: "THIS_CARD" },
    { effect: "DISABLE_EFFECT", to: "THIS_CARD" },
  ]);

  assert.equal(gyDestroy.kind, "QUICK");
  assert.equal(gyDestroy.event, "CHAINING");
  assert.deepEqual(gyDestroy.from, ["GRAVE"]);
  assert.deepEqual(gyDestroy.requires, [
    { chainLink: { types: ["MONSTER"], from: ["ONFIELD"] } },
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["MZONE"] },
          card: {
            numbers: { LINK: { min: 4 } },
            archetypes: [0x130],
            types: ["LINK"],
            states: ["FACEUP"],
          },
          targetable: false,
        },
      },
    },
  ]);
  assert.deepEqual(moves(gyDestroy), [
    { move: "DESTROY", cards: { who: "CHAIN_LINK_CARD" }, pick: "CHAIN_LINK", reasons: ["EFFECT", "DESTROY"] },
  ]);

  // Direct grammar unit check for "the targeted monster's effects"
  assert.ok(read("move", "negate the targeted monster's effects until the end of this turn"));
});
