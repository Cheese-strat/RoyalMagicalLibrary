// Wave 2's effects (src/builders/EnglishReader/grammar/effects.ts, finish.ts): Gemini places, rules for the turn a monster
// is Summoned, rules while a monster battles or attacks, detach and "Tribute itself" cost replacements, and "while this
// card is equipped to a monster:". Whole cards where they read, single sentences where the rest of their card doesn't.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { type Context, finishEffect, prune, Unresolved } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { Draft } from "../src/builders/EnglishReader/phrases.js";
import type { Condition, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);
const MONSTER: Context = { kind: "MONSTER", pendulum: false };
const EQUIP_SPELL: Context = { kind: "SPELL", subType: "EQUIP", pendulum: false };

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
/** A sentence read as one effect of a card of this context, and finished; undefined when it doesn't read. */
const effect = (text: string, context: Context = MONSTER): EffectSchema | undefined =>
  readingWith(library.rulings, () => {
    const reading = reader.read<Draft>("effect", text);
    return "value" in reading ? untagged(prune(finishEffect(reading.value, context))) : undefined;
  });
const card = (code: number) => konamiReader(library, code, "test");
/** This card is one of the cards these events happened to this turn. */
const happenedToThis = (...events: string[]): Condition => ({
  contains: { group: { happened: { events } }, card: { who: "THIS_CARD" } },
});
const opponentCannotActivate = (...requires: Condition[]) => [
  { effect: "CANNOT_ACTIVATE", to: { players: "OPPONENT" }, ...(requires.length ? { requires } : {}) },
];

test('a Gemini monster is a Normal Monster "while on the field or in the GY": unclassified, from both', () => {
  const gemini = effect("This card is treated as a Normal Monster while on the field or in the GY.")!;
  assert.deepEqual(
    [gemini.kind, gemini.from, gemini.applies],
    [
      "UNCLASSIFIED",
      ["MZONE", "GRAVE"],
      [
        { effect: "ADD_TYPE", to: "THIS_CARD", value: "TYPE_NORMAL" },
        { effect: "REMOVE_TYPE", to: "THIS_CARD", value: "TYPE_EFFECT" },
      ],
    ],
  );
});

test('"cannot attack the turn it is (Normal/Special) Summoned" is a rule while it was Summoned this turn', () => {
  // Tardy Orc: "This card cannot attack the turn it is Normal Summoned."
  const [orc] = card(64892035).effects!;
  assert.deepEqual(
    [orc!.kind, orc!.from, orc!.applies, orc!.requires],
    ["CONTINUOUS", ["MZONE"], [{ effect: "CANNOT_ATTACK", to: "THIS_CARD" }], [happenedToThis("SUMMON_SUCCESS")]],
  );
  // Fairy Archer Ingunar: "Cannot attack the turn this card is Special Summoned."
  assert.deepEqual(card(44451698).effects![0]!.requires, [happenedToThis("SPSUMMON_SUCCESS")]);
  // A Toon's: any Summon, a Flip Summon included (a monster Set on an earlier turn hasn't arrived this turn)
  assert.deepEqual(effect("Cannot attack the turn it is Summoned.")!.requires, [
    happenedToThis("SUMMON_SUCCESS", "FLIP_SUMMON_SUCCESS", "SPSUMMON_SUCCESS"),
  ]);
  // Opera: flipped face-up is no Summon, but is said the same way
  assert.deepEqual(effect("Cannot attack the turn it is Normal Summoned or flipped face-up.")!.requires, [
    happenedToThis("SUMMON_SUCCESS", "FLIP"),
  ]);
  // "it" is this card: a rule of another card's doesn't read
  assert.equal(effect("The equipped monster cannot attack the turn it is Summoned."), undefined);
});

test('"if this card was Normal or Special Summoned this turn" is a condition, and the card its pronoun means in a phase trigger', () => {
  // Raidraptor - Vanishing Lanius
  const [lanius] = card(53251824).effects!;
  assert.deepEqual([lanius!.kind, lanius!.requires], ["IGNITION", [happenedToThis("SUMMON_SUCCESS", "SPSUMMON_SUCCESS")]]);
  // Yosenju Magat: "During the End Phase, if this card was Special Summoned this turn: Return it to the hand."
  const magat = card(49249907).effects!.find((e) => e.event === "PHASE_END")!;
  assert.deepEqual(magat.requires, [happenedToThis("SPSUMMON_SUCCESS")]);
  assert.deepEqual(magat.does![0]!.moves![0], { move: "TO_HAND", reasons: ["EFFECT"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD" });
  // A phase happens to no cards: with nothing else mentioned, "it" means nothing
  assert.throws(() => effect("During the End Phase: Return it to the hand."), Unresolved);
});

test("a rule while a monster battles lasts from its attack's declaration to the end of the Damage Step", () => {
  // Armades, Keeper of Boundaries: "If this card battles, your opponent cannot activate cards or effects until the end of
  // the Damage Step."
  const [armades] = card(88033975).effects!;
  assert.deepEqual(
    [armades!.kind, armades!.from, armades!.applies, armades!.requires],
    [
      "CONTINUOUS",
      ["MZONE"],
      opponentCannotActivate(),
      [
        {
          any: [
            { same: [{ who: "ATTACKER" }, { who: "THIS_CARD" }] },
            { same: [{ who: "ATTACK_TARGET" }, { who: "THIS_CARD" }] },
          ],
        },
      ],
    ],
  );
  // A monster of its player's is the battling one (Field Spell)
  const powerload = effect(
    "If a {a#0xd8} monster you control battles, your opponent cannot activate cards or effects until the end of the Damage Step.",
    { kind: "SPELL", subType: "FIELD", pendulum: false },
  )!;
  assert.deepEqual(
    [powerload.from, powerload.requires],
    [["FZONE"], [{ is: { cards: { who: "OWN_BATTLING_MONSTER" }, filter: { archetypes: [0xd8], states: ["FACEUP"] } } }]],
  );
  // "Spell/Trap Cards" are their activations as cards; "Spell Cards" a Spell's
  assert.deepEqual(
    effect("If this card battles, your opponent cannot activate Spell/Trap Cards until the end of the Damage Step.")!.applies,
    opponentCannotActivate({ effect: { effectTypes: ["ACTIVATE"] } }),
  );
  assert.deepEqual(
    effect("If a Pendulum Monster you control battles, your opponent cannot activate Spell Cards until the end of the Damage Step.")!
      .applies,
    opponentCannotActivate({ effect: { effectTypes: ["ACTIVATE"], types: ["SPELL"] } }),
  );
  // White Veil: the equipped monster's battles, from the Equip Spell's zone
  const veil = effect(
    "While the equipped monster battles, your opponent cannot activate any Spell/Trap Cards until the end of the Damage Step.",
    EQUIP_SPELL,
  )!;
  assert.deepEqual(veil.from, ["SZONE"]);
  assert.deepEqual(veil.requires, [
    {
      any: [
        { same: [{ who: "ATTACKER" }, { who: "EQUIPPED_MONSTER" }] },
        { same: [{ who: "ATTACK_TARGET" }, { who: "EQUIPPED_MONSTER" }] },
      ],
    },
  ]);
});

test('"If this card attacks, your opponent cannot activate ..." is a rule while it is the attacker (Ancient Gear Golem)', () => {
  const golem = card(83104731).effects!.find((e) => e.applies?.[0]?.effect === "CANNOT_ACTIVATE")!;
  assert.deepEqual(
    [golem.kind, golem.applies, golem.requires],
    [
      "CONTINUOUS",
      opponentCannotActivate({ effect: { effectTypes: ["ACTIVATE"] } }),
      [{ same: [{ who: "ATTACKER" }, { who: "THIS_CARD" }] }],
    ],
  );
  assert.deepEqual(
    effect(
      "If your {a#0x120} monster attacks, your opponent cannot activate Spell/Trap Cards and monster effects until the end of the Damage Step.",
    )!.requires,
    [{ is: { cards: { who: "ATTACKER" }, filter: { archetypes: [0x120], controller: "OWN", states: ["FACEUP"] } } }],
  );
});

test("a detach cost replaced: 1 of the materials an Xyz Monster you control would detach (Daruma Dropper)", () => {
  const detachReplace = effect(
    "Once per turn, if an Xyz Monster you control would activate an effect by detaching material(s), you can detach 1 material from this card instead of 1 of those materials.",
  )!;
  assert.deepEqual(
    [detachReplace.kind, detachReplace.event, detachReplace.from, detachReplace.limit?.shared],
    ["AUTO", "COST_REPLACE", ["MZONE"], "COPY"],
  );
  assert.deepEqual(detachReplace.replaces, {
    cost: "DETACH",
    forEffect: { player: "OWN", card: { types: ["XYZ"], controller: "OWN", states: ["FACEUP"], places: ["MZONE"] } },
    count: { min: 1, max: 1 },
  });
  assert.equal(detachReplace.does![0]!.optional, true);
  // Daruma Dropper's, from the GY from the turn after it was sent there
  const daruma = effect(
    "If an Xyz Monster you control would activate an effect by detaching material(s), except the turn this card was sent to the GY, you can banish this card from your GY instead of 1 of those materials.",
  )!;
  assert.deepEqual(
    [daruma.kind, daruma.from, (daruma.replaces as { count: unknown } | undefined)?.count, (daruma.replaces as { cost: string }).cost],
    ["UNCLASSIFIED", ["GRAVE"], { min: 1, max: 1 }, "DETACH"],
  );
});

test('"would Tribute itself to activate its effect": the monster whose effect it is moves itself (Cosmic Flare)', () => {
  const flare = effect(
    "If a {a#0xa3} Synchro Monster you control would Tribute itself to activate its effect, you can banish this card from your GY instead.",
    { kind: "TRAP", subType: "NORMAL", pendulum: false },
  )!;
  assert.deepEqual(flare.replaces, {
    cost: "TRIBUTE",
    itself: true,
    forEffect: {
      player: "OWN",
      card: { archetypes: [0xa3], types: ["SYNCHRO"], controller: "OWN", states: ["FACEUP"], places: ["MZONE"] },
    },
    count: "ALL",
  });
  assert.deepEqual(flare.from, ["GRAVE"]);
});

test('"while this card is equipped to a monster:" works from its Spell & Trap Zone while it equips one', () => {
  // Rilliona, the Wondrous Magistus Witch Wardrobe, an Xyz Monster equipped as an Equip Card
  const equipped = card(74689476).effects!.find((e) => e.from?.includes("SZONE"))!;
  assert.deepEqual(
    [equipped.kind, equipped.from, equipped.requires],
    ["IGNITION", ["SZONE"], [{ exists: { who: "EQUIPPED_MONSTER" } }]],
  );
});
