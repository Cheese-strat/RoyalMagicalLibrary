/** Cards: how many, of what, from where. */
import type { CardFilter, CardRef, Count, Value } from "../../../lib/cardSchema.js";
import type { Codes, Grammar, Pattern } from "../engine.js";
import {
  BACK,
  BACK_MONSTER,
  BACK_ONE,
  BACK_TARGET,
  backTo,
  both,
  center,
  exactly,
  type Noun,
  one,
  type PickDraft,
  pickOf,
  THIS,
  THIS_PICK,
  type Where,
} from "../phrases.js";
import {
  type Some,
  ATTRIBUTES,
  FRAMES,
  RACES,
  where,
  FIELD,
  modified,
  tribute,
  picks,
  EXTRA_MONSTER_ZONE,
  MAIN_MONSTER_ZONE,
  places,
  listPatterns,
  commaTailPatterns,
  pointedTo,
  type PickTail,
} from "./shared.js";

/** The numbers a card is compared by, in words and as CardNumbers. */
/** The card a filter checks, for its own numbers. */
const CHECKED: CardRef = { who: "CHECKED_CARD" };
const STATS = [
  ["ATK", "ATTACK"],
  ["DEF", "DEFENSE"],
  ["original ATK", "BASE_ATTACK"],
  ["original DEF", "BASE_DEFENSE"],
] as const;
/** The Continuous cards a monster placed in a Spell & Trap Zone can be treated as, with their CHANGE_TYPE values. */
const CONTINUOUS = [
  ["Spell", "TYPE_SPELL+TYPE_CONTINUOUS"],
  ["Trap", "TYPE_TRAP+TYPE_CONTINUOUS"],
] as const;
/** A PLACE in a Spell & Trap Zone, face-up, and what a monster placed there becomes (szoneAsCardMod). */
const placedInSzone = (becomes?: string) => ({
  position: ["FACEUP"],
  zones: ["SZONE"],
  ...(becomes ? { becomes } : {}),
});

/** Prefix modifiers for a card's Level, Rank, or Link Rating ("Level 4 or lower", "Rank 4 or 8", "Link-2"). */
const numberPrefixMods = (
  prefix: string,
  key: "LEVEL" | "RANK" | "LINK",
  extra: CardFilter = {},
): Pattern[] => {
  const mod = (range: object): Partial<Noun> => ({
    card: { ...extra, numbers: { [key]: range } },
    monster: true,
  });
  return [
    [`${prefix} {n:number}`, ({ n }) => mod({ is: [n] })],
    [`${prefix} {n:number} or lower`, ({ n }) => mod({ max: n })],
    [`${prefix} {n:number} or higher`, ({ n }) => mod({ min: n })],
    [`${prefix} {a:number} or {b:number}`, ({ a, b }) => (a !== b ? mod({ is: [a, b] }) : undefined)],
    [
      `${prefix} {a:number} , {b:number} , or {c:number}`,
      ({ a, b, c }) => (a !== b && b !== c && a !== c ? mod({ is: [a, b, c] }) : undefined),
    ],
  ];
};

/** Prefix-modified noun check: "face-down" before a battle position is that position's own word ("face-down Defense Position"). */
const prefixModified = ({ m, x }: { m: Partial<Noun>; x: Noun }): Noun | undefined =>
  m.card?.states?.includes("FACEDOWN") && x.card.positions ? undefined : modified(m, x);

/** Inside `equipped`, bare TYPE_EQUIP from "Equip Card" says nothing more; "Equip Spell" keeps SPELL + EQUIP. */
const equippedNoun = (noun: Noun): CardFilter => {
  const { types, ...rest } = noun.card;
  const card = !noun.card.allTypes && types?.length === 1 && types[0] === "EQUIP" ? rest : noun.card;
  return { equipped: card };
};

/** Base card nouns: [singular, plural, meaning, allowOptionalPlural?]. */
const BASE_NOUNS: [string, string, (slots: any) => Noun | undefined, boolean?][] = [
  ["card", "cards", () => ({ card: {}, monster: false })],
  ["monster", "monsters", () => ({ card: { types: ["MONSTER"] }, monster: true })],
  ["Spell / Trap", "Spells / Traps", () => ({ card: { types: ["SPELL", "TRAP"] }, monster: false })],
  ["Trap", "Traps", () => ({ card: { types: ["TRAP"] }, monster: false })],
  // A Trap Monster: a Trap Card Special Summoned as a monster that is still a Trap ("NOT treated as a Trap" isn't one)
  [
    "Trap Card that is a monster",
    "Trap Cards that are monsters",
    () => ({ card: { allTypes: ["TRAP", "MONSTER"] }, monster: true }),
    false,
  ],
  ["Spell", "Spells", () => ({ card: { types: ["SPELL"] }, monster: false })],
  // Spell/Trap subtypes ("Field Spell(s)", "Normal Trap(s)", etc.); Continuous Spell/Trap composes via cardPrefixMod
  ...(
    [
      ["Field Spell", { types: ["FIELD"], allTypes: ["SPELL"] }],
      ["Equip Spell", { types: ["EQUIP"], allTypes: ["SPELL"] }],
      ["Quick-Play Spell", { types: ["QUICKPLAY"], allTypes: ["SPELL"] }],
      ["Ritual Spell", { types: ["RITUAL"], allTypes: ["SPELL"] }],
      ["Counter Trap", { types: ["COUNTER"], allTypes: ["TRAP"] }],
      ["Normal Spell", { exactTypes: ["SPELL"] }],
      ["Normal Trap", { exactTypes: ["TRAP"] }],
    ] as [string, CardFilter][]
  ).map(([base, card]): [string, string, () => Noun] => [base, `${base}s`, () => ({ card, monster: false })]),
  [
    "Quick-Play Spell or Trap",
    "Quick-Play Spells or Traps",
    () => ({ card: { anyOf: [{ types: ["QUICKPLAY"], allTypes: ["SPELL"] }, { types: ["TRAP"] }] }, monster: false }),
  ],
  [
    "Trap or Quick-Play Spell",
    "Traps or Quick-Play Spells",
    () => ({ card: { anyOf: [{ types: ["TRAP"] }, { types: ["QUICKPLAY"], allTypes: ["SPELL"] }] }, monster: false }),
  ],
  // Spells of either of two kinds (Barricadeborg Blocker's "1 Continuous or Field Spell")
  [
    "{a:spellKind} or {b:spellKind} Spell",
    "{a:spellKind} or {b:spellKind} Spells",
    ({ a, b }): Noun | undefined =>
      a === b ? undefined : { card: { types: [a, b], allTypes: ["SPELL"] }, monster: false },
  ],
  // Normal or another Spell kind ("Normal or Quick-Play Spell": Witchcrafter Pupils)
  [
    "Normal or {b:spellKind} Spell",
    "Normal or {b:spellKind} Spells",
    ({ b }): Noun => ({
      card: { anyOf: [{ exactTypes: ["SPELL"] }, { types: [b], allTypes: ["SPELL"] }] },
      monster: false,
    }),
  ],
  // An Equip Card on the field (Equip Spell, or monster/Trap equipped as an Equip Card: TYPE_EQUIP)
  ["Equip Card", "Equip Cards", () => ({ card: { types: ["EQUIP"] }, monster: false })],
  // What it is as printed, wherever it is and whatever it is treated as ("a Level 7 or higher "Endymion" Monster Card")
  [
    "Monster Card",
    "Monster Cards",
    () => ({ card: { originalTypes: ["MONSTER"] }, monster: false, asPrinted: true }),
  ],
  [
    "{f:frames} Monster Card",
    "{f:frames} Monster Cards",
    ({ f }) => ({ card: { originalTypes: f }, monster: false, asPrinted: true }),
  ],
  [
    "{f:frames} Monster",
    "{f:frames} Monsters",
    ({ f }) => ({
      card: { types: f, ...(f.includes("RITUAL") ? { allTypes: ["MONSTER"] } : {}) },
      monster: true,
    }),
  ],
  ["Normal Monster", "Normal Monsters", () => ({ card: { types: ["NORMAL"] }, monster: true })],
  ["Effect Monster", "Effect Monsters", () => ({ card: { types: ["EFFECT"] }, monster: true })],
  ...FRAMES.map(([fw, frame]): [string, string, () => Noun] => [
    `Effect non-${fw} Monster`,
    `Effect non-${fw} Monsters`,
    () => ({ card: { types: ["EFFECT"], none: [{ types: [frame] }] }, monster: true }),
  ]),
  ["Tuner", "Tuners", () => ({ card: { types: ["TUNER"] }, monster: true })],
  ["non-Tuner", "non-Tuners", () => ({ card: {}, monster: true })],
];

const namedOrMentioning = ({ n, x, m, y }: { n: number; x: number[]; m: number; y: Noun }): Some | undefined =>
  n === m
    ? {
        count: exactly(n),
        noun: { card: { anyOf: [{ names: x }, both(y.card, { mentions: x })] }, monster: false },
      }
    : undefined;

export const CARDS: Grammar = {
  // ---- cards: how many, of what, from where ----
  pick: [
    ...picks(pickOf),
    // Dynamic counts ("that many", "as many ... as possible", "up to the number of ...")
    [
      "that many {x:cardPhrase} {at:fromOrInPlaces}",
      ({ x, at }): PickDraft => {
        const many: Value = { countOf: { cards: BACK } };
        return pickOf({ min: many, max: many }, x, at);
      },
    ],
    [
      "as many {x:cardPhrase} {at:fromOrInPlaces} as possible",
      ({ x, at }): PickDraft => pickOf("ALL", x, at),
    ],
    ...[
      "{x:cardPhrase} {at:fromOrInPlaces} up to the number of {c:counted}",
      "{x:cardPhrase} {at:fromOrInPlaces} , up to the number of {c:counted}",
    ].map(
      (words): Pattern => [
        words,
        ({ x, at, c }): PickDraft => pickOf({ min: 1, max: c }, x, at),
      ],
    ),
    ...[
      "{x:cardPhrase} {at:fromOrInPlaces} up to the number {m:movedCountWord}",
      "{x:cardPhrase} {at:fromOrInPlaces} , up to the number {m:movedCountWord}",
    ].map(
      (words): Pattern => [
        words,
        ({ x, at, m }): PickDraft => pickOf({ min: 1, max: { countOf: { moved: m } } }, x, at),
      ],
    ),
    // Bounded by a card's stat ("destroy cards your opponent controls, up to that monster's Link Rating": Salamangreat Rage)
    ...[
      "{x:cardPhrase} {at:fromOrInPlaces} up to {c:numberedCard} {s:cardStat}",
      "{x:cardPhrase} {at:fromOrInPlaces} , up to {c:numberedCard} {s:cardStat}",
      "{x:cardPhrase} {at:fromOrInPlaces} up to the number of {c:numberedCard} {s:cardStat}",
      "{x:cardPhrase} {at:fromOrInPlaces} , up to the number of {c:numberedCard} {s:cardStat}",
    ].map(
      (words): Pattern => [
        words,
        ({ x, at, c, s }): PickDraft => pickOf({ min: 1, max: { number: s, of: c } }, x, at),
      ],
    ),
    // Every card the opponent controls that is one, its place said before it ("all your opponent's monsters")
    ["all your opponent's {x:cardPhrase}", ({ x }) => pickOf("ALL", x, FIELD("OPPONENT"))],
    // Opponent's cards in a shared-side field location ("1 opponent's monster in this card's adjacent column")
    [
      "{n:number} opponent's {x:cardPhrase} {at:fromOrInPlaces}",
      ({ n, x, at }) =>
        at.side === "BOTH" ? pickOf(exactly(n), x, { ...at, side: "OPPONENT" }) : undefined,
    ],
    // Picked at random, by no one's choice ("1 random card from your opponent's hand")
    [
      "{n:number} random {x:cardPhrase} {at:fromOrInPlaces}",
      ({ n, x, at }) => pickOf(exactly(n), x, at, { pick: "RANDOM" }),
    ],
    // One of two counts and none between them, its player's choice (Pot of Extravagance's "Banish 3 or 6 random face-down
    // cards from your Extra Deck", Pot of Prosperity's "3 or 6 cards of your choice"): as many as either, which the
    // cards it takes must be
    ...(
      [
        ["{x:cardPhrase}", "CHOSEN"],
        ["{x:cardPhrase} of your choice", "CHOSEN"],
        ["random {x:cardPhrase}", "RANDOM"],
      ] as const
    ).map(
      ([words, pick]): Pattern => [
        `{a:number} or {b:number} ${words} {at:fromOrInPlaces}`,
        ({ a, b, x, at }): PickDraft | undefined =>
          a < b
            ? {
                ...pickOf({ min: a, max: b }, x, at, { pick }),
                pickRequires: [
                  {
                    any: [a, b].map((n) => ({
                      compare: { value: { countOf: { cards: THIS_PICK } }, is: "EQUAL" as const, to: n },
                    })),
                  },
                ],
              }
            : undefined,
      ],
    ),
    // Two monsters matching either same-Attribute/different-Types or same-Type/different-Attributes (Charmer Quartet in Bloom)
    [
      "2 {x:cardPhrase} {at:fromOrInPlaces} with the same Attribute but different Types , or with the same Type but different Attributes",
      ({ x, at }): PickDraft => ({
        ...pickOf(exactly(2), x, at),
        pickRequires: [
          {
            any: [
              {
                all: [
                  { compare: { value: { countOf: { different: { cards: THIS_PICK, by: "ATTRIBUTE" } } }, is: "EQUAL", to: 1 } },
                  { compare: { value: { countOf: { different: { cards: THIS_PICK, by: "RACE" } } }, is: "EQUAL", to: 2 } },
                ],
              },
              {
                all: [
                  { compare: { value: { countOf: { different: { cards: THIS_PICK, by: "RACE" } } }, is: "EQUAL", to: 1 } },
                  { compare: { value: { countOf: { different: { cards: THIS_PICK, by: "ATTRIBUTE" } } }, is: "EQUAL", to: 2 } },
                ],
              },
            ],
          },
        ],
      }),
    ],
    // One each of two Types (Secreterion Dragon's "target 1 Dragon and 1 Spellcaster monster in your GY"): a monster has
    // one Type, so 1 of each is at least 1 of each among the 2
    [
      "1 {a:race} and 1 {b:race} {x:cardPhrase} {at:fromOrInPlaces}",
      ({ a, b, x, at }): PickDraft | undefined =>
        a !== b
          ? {
              ...pickOf(exactly(2), { ...x, card: both(x.card, { races: [a, b] }) }, at),
              pickRequires: [a, b].map((race) => ({
                atLeast: 1,
                of: { among: { cards: THIS_PICK, card: { races: [race] } } },
              })),
            }
          : undefined,
    ],
    // As many on each player's field, picked together (Ningirsu the World Chalice Warrior's "send 1 card from each
    // player's field to the GYs": its script selects 1 on each side and sends both at once)
    [
      "{n:number} {x:cardPhrase} from each player's field",
      ({ n, x }): PickDraft => ({
        ...pickOf(exactly(2 * n), x, FIELD("BOTH")),
        pickRequires: (["OWN", "OPPONENT"] as const).map((controller) => ({
          compare: {
            value: { countOf: { among: { cards: THIS_PICK, card: { controller } } } },
            is: "EQUAL" as const,
            to: n,
          },
        })),
      }),
    ],
    // As many from each player's GY, picked together (Sun God Domination: "Special Summon 1 monster from each GY to your field")
    ...["from each GY", "from each player's GY"].map(
      (fromEach): Pattern => [
        `{n:number} {x:cardPhrase} ${fromEach}`,
        ({ n, x }): PickDraft => ({
          ...pickOf(exactly(2 * n), x, where("BOTH", ["GRAVE"])),
          pickRequires: (["OWN", "OPPONENT"] as const).map((controller) => ({
            compare: {
              value: { countOf: { among: { cards: THIS_PICK, card: { controller } } } },
              is: "EQUAL" as const,
              to: n,
            },
          })),
        }),
      ],
    ),
    // Chaos-style two-Attribute pick ("1 LIGHT and 1 DARK monster from your GY": Thunder Dragonduo, BLS Envoy)
    [
      "1 {a:attribute} and 1 {b:attribute} {x:cardPhrase} {at:fromOrInPlaces}",
      ({ a, b, x, at }) =>
        a !== b
          ? {
              ...pickOf(
                exactly(2),
                { ...x, card: both(x.card, { attributes: [a, b] }) },
                at,
              ),
              pickRequires: [{ oneOfEach: { in: THIS_PICK, attributes: [a, b] } }],
            }
          : undefined,
    ],
    // Picked among the highest/lowest ATK/DEF monsters in a place ("1 monster your opponent controls with the lowest ATK (your choice, if tied)")
    ...(
      [
        ["highest", "HIGHEST"],
        ["lowest", "LOWEST"],
      ] as const
    ).flatMap(([ext, who]) =>
      (
        [
          ["ATK", "ATTACK"],
          ["DEF", "DEFENSE"],
        ] as const
      ).flatMap(([stat, by]): Pattern[] => {
        const extreme = (count: Count, x: Noun, at: Where): PickDraft => {
          const base = pickOf(count, x, at);
          const allCard = both(base.card, { states: ["FACEUP"] });
          return {
            ...base,
            card: both(allCard, {
              among: [{ who, of: { all: { from: base.from, card: allCard } }, by }],
            }),
          };
        };
        return [
          [
            `{n:number} {x:cardPhrase} {at:fromOrInPlaces} with the ${ext} ${stat} ( your choice , if tied )`,
            ({ n, x, at }) => extreme(exactly(n), x, at),
          ],
          [
            `the {x:cardPhrase} {at:fromOrInPlaces} with the ${ext} ${stat} ( your choice , if tied )`,
            ({ x, at }) => extreme(one, x, at),
          ],
        ];
      }),
    ),
  ],
  tributes: [
    ...picks(tribute),
    // Unplaced Tribute defaults to your own field (Monster Zone via tribute(): Thunder Dragon Colossus)
    ["{s:quantifiedCards}", ({ s }) => (s.pluralOptional ? undefined : tribute(s.count, s.noun, FIELD("OWN")))],
    // Unplaced Tribute with distinct property requirement ("Tributing 3 monsters with different Types": Nerva the Power Patron of Creation)
    ...(
      [
        ["names", "NAME"],
        ["Types", "RACE"],
        ["Attributes", "ATTRIBUTE"],
      ] as const
    ).map(([word, by]): Pattern => [
      `{s:quantifiedCards} with different ${word}`,
      ({ s }): PickDraft | undefined =>
        s.pluralOptional
          ? undefined
          : {
              ...tribute(s.count, s.noun, FIELD("OWN")),
              pickRequires: [
                {
                  compare: {
                    value: { countOf: { different: { cards: THIS_PICK, by } } },
                    is: "EQUAL",
                    to: { countOf: { cards: THIS_PICK } },
                  },
                },
              ],
            },
    ]),
  ],
  /** Exceptions and post-modifiers said after a pick's places ("in your GY with 1500 or less ATK, except X"). */
  pickExcept: [
    [", except {x:cardNames}", ({ x }): PickTail => ({ exceptNames: x })],
    ...["a", "an"].map(
      (article): Pattern => [
        `, except ${article} {x:indeterminateCardPhrase}`,
        ({ x }): PickTail => ({ mod: { none: [x.card] } }),
      ],
    ),
    // Plural/unarticled exception ("except Level 8 or higher Fusion Monsters"); bare cardName stays on pickExcept's cardNames
    [
      ", except {x:cardPhrase}",
      ({ x }): PickTail | undefined =>
        Object.keys(x.card).some((k) => k !== "names") ? { mod: { none: [x.card] } } : undefined,
    ],
  ],
  pickTail: [
    ["{m:cardPostMods}", ({ m }): PickTail => ({ mod: m })],
    ["{e:pickExcept}", ({ e }): PickTail => e],
    [
      "{m:cardPostMods} {e:pickExcept}",
      ({ m, e }): PickTail => ({
        mod: e.mod ? both(m, e.mod) : m,
        ...(e.exceptNames ? { exceptNames: e.exceptNames } : {}),
      }),
    ],
  ],
  quantifiedCards: [
    [
      "{n:number} {x:cardPhrase}",
      ({ n, x }): Some => ({ count: exactly(n), noun: x }),
    ],
    ["a {x:cardPhrase}", ({ x }): Some => ({ count: one, noun: x })],
    ["an {x:cardPhrase}", ({ x }): Some => ({ count: one, noun: x })],
    [
      "another {x:cardPhrase}",
      ({ x }): Some => ({
        count: one,
        noun: modified({ card: { states: ["NOT_SELF"] } }, x),
      }),
    ],
    ["a {x:cardPhraseS}", ({ x }): Some => ({ count: one, noun: x, pluralOptional: true })],
    ["an {x:cardPhraseS}", ({ x }): Some => ({ count: one, noun: x, pluralOptional: true })],
    [
      "another {x:cardPhraseS}",
      ({ x }): Some => ({
        count: one,
        noun: modified({ card: { states: ["NOT_SELF"] } }, x),
        pluralOptional: true,
      }),
    ],
    ["all {x:cardPhrase}", ({ x }): Some => ({ count: "ALL", noun: x })],
    [
      "up to {n:number} {x:cardPhrase}",
      ({ n, x }): Some => ({ count: { min: 1, max: n }, noun: x, upTo: true }),
    ],
    [
      "any number of {x:cardPhrase}",
      ({ x }): Some => ({ count: { min: 1, max: 99 }, noun: x }),
    ],
  ],
  /** One of two ("1 "Elfnote" Synchro Monster or 1 "Junora the Power Patron of Tuning""). */
  quantifiedCardsOr: [
    ["{s:quantifiedCards}", ({ s }) => s],
    [
      "{a:quantifiedCards} or {b:quantifiedCards}",
      ({ a, b }): Some => ({
        count: a.count,
        noun: {
          card: { anyOf: [a.noun.card, b.noun.card] },
          monster: a.noun.monster && b.noun.monster,
        },
        ...(a.pluralOptional || b.pluralOptional ? { pluralOptional: true as const } : {}),
      }),
    ],
    [
      "{a:quantifiedCards} , or {b:quantifiedCards}",
      ({ a, b }): Some | undefined =>
        JSON.stringify(a.count) === JSON.stringify(b.count)
          ? {
              count: a.count,
              noun: {
                card: { anyOf: [a.noun.card, b.noun.card] },
                monster: a.noun.monster && b.noun.monster,
              },
              ...(a.pluralOptional || b.pluralOptional ? { pluralOptional: true as const } : {}),
            }
          : undefined,
    ],
    // A single card of a kind or another card phrase without repeating the count ("1 "Invocation" or "The Book of the Law"",
    // "1 "Polymerization" Normal Spell or "Fusion" Normal Spell"): disjoint from {b:quantifiedCards}, which starts with a count,
    // and guarded when `b` isn't a bare cardName so `1 "A" or "B" monster` stays on `archetypes`
    [
      "{a:quantifiedCards} or {b:cardPhrase}",
      ({ a, b }): Some | undefined => {
        if (
          a.count === "ALL" ||
          a.count.min !== 1 ||
          a.count.max !== 1 ||
          a.upTo ||
          !(b.card.names || !a.noun.card.names)
        )
          return undefined;
        // "Quick-Play Spell or Trap ..." belongs to the compound cardNoun so trailing post-modifiers apply to both
        if (
          Object.keys(a.noun.card).length === 2 &&
          a.noun.card.types?.length === 1 &&
          a.noun.card.types[0] === "QUICKPLAY" &&
          a.noun.card.allTypes?.length === 1 &&
          a.noun.card.allTypes[0] === "SPELL" &&
          b.card.types?.length === 1 &&
          b.card.types[0] === "TRAP"
        )
          return undefined;
        return {
          count: a.count,
          noun: {
            card: { anyOf: [a.noun.card, b.card] },
            monster: a.noun.monster && b.monster,
          },
          ...(a.pluralOptional ? { pluralOptional: true as const } : {}),
        };
      },
    ],
    // "it" is the card the phrase names: nothing else comes before it
    ["{s:namedOrMentioning}", ({ s }) => s],
    ["{s:namedOrMentioningComma}", ({ s }) => s],
  ],
  /** A card by name, or one that mentions it ("1 "Fallen of Albaz" or 1 card that mentions it"). */
  namedOrMentioning: [
    ["{n:number} {x:cardName} or {m:number} {y:cardNoun} that mentions it", (slots) => namedOrMentioning(slots)],
  ],
  /** The same set off by commas, which a place or an exception follows after another ("1 X, or 1 monster that mentions it, in your GY"). */
  namedOrMentioningComma: [
    ["{n:number} {x:cardName} , or {m:number} {y:cardNoun} that mentions it", (slots) => namedOrMentioning(slots)],
  ],
  /** A noun, and what is said of it after it ("monsters with 1700 or less original ATK"). */
  cardPhrase: [
    ["{x:cardNoun}", ({ x }) => x],
    [
      "{x:cardNoun} {m:cardPostMods}",
      ({ x, m }): Noun => ({ ...x, card: both(x.card, m) }),
    ],
  ],
  /** A singular noun with "(s)" and optional post-modifiers, allowed only after "a", "an", or "another". */
  cardPhraseS: [
    ["{x:cardNounS}", ({ x }) => x],
    [
      "{x:cardNounS} {m:cardPostMods}",
      ({ x, m }): Noun => ({ ...x, card: both(x.card, m) }),
    ],
  ],
  indeterminateCardPhrase: [
    ["{x:cardPhrase}", ({ x }) => x],
    ["{x:cardPhraseS}", ({ x }) => x],
  ],
  /** Two or more card phrases joined by "or" / "and/or" (Spirit Charmers' '"Charmer" monsters, "Familiar-Possessed" monsters, and/or "Possessed" Spells/Traps'). */
  cardPhraseOrList: listPatterns(
    "cardPhrase",
    (items: Noun[]): CardFilter => ({ anyOf: items.map((n) => n.card) }),
    {
      single: false,
      conjunctions: ["or", "and / or"],
      commaConjunctions: ["or", "and / or"],
      tailKind: "cardPhraseOrTail",
    },
  ),
  cardPhraseOrTail: commaTailPatterns("cardPhrase", "cardPhraseOrTail", ["or", "and / or"]),
  /** One or more post-modifiers stacked on a noun or after a pick's places. */
  cardPostMods: [
    ["{m:cardPostMod}", ({ m }): CardFilter => m],
    ["{a:cardPostMod} {b:cardPostMods}", ({ a, b }): CardFilter => both(a, b)],
  ],
  /** What a noun's cards are, said after it: the checks it adds to the noun's filter. */
  cardPostMod: [
    // Counters on it (Predaplant Dragostapelia's "your opponent's monsters that have a Predator Counter":
    // GetCounter(0x1041)>0)
    ...["that have {c:counter}", "that have a {c:counter}", "that has a {c:counter}"].map((words): Pattern => [
      words,
      ({ c }): CardFilter => ({ compare: [{ value: { counters: c, on: CHECKED }, is: "AT_LEAST", to: 1 }] }),
    ]),
    // A counter can be placed on it (Pitch-Black Power Stone's "1 other face-up card on the field that you can place a
    // Spell Counter on": tc:IsCanAddCounter(0x1,1))
    [
      "that you can place a {c:counter} on",
      ({ c }): CardFilter => ({ canPlaceCounters: [{ counter: c, count: 1 }] }),
    ],
    ...(
      [
        ["original Attribute", "ORIGINAL_ATTRIBUTE"],
        ["Attribute", "ATTRIBUTE"],
        ["original Type", "ORIGINAL_RACE"],
        ["Type", "RACE"],
        ["original name", "ORIGINAL_NAME"],
        ["name", "NAME"],
        ["original Level", "ORIGINAL_LEVEL"],
        ["Level", "LEVEL"],
        ["Rank", "RANK"],
        ["original Level / Rank / Link Rating", "ORIGINAL_LEVEL_RANK_LINK"],
      ] as const
    ).flatMap(([words, property]): Pattern[] => [
      [
        `with a different ${words}`,
        (): CardFilter => ({ relations: [{ property, differsFrom: BACK }] }),
      ],
      [
        `with the same ${words}`,
        (): CardFilter => ({ none: [{ relations: [{ property, differsFrom: BACK }] }] }),
      ],
      [
        `with that same ${words}`,
        (): CardFilter => ({ none: [{ relations: [{ property, differsFrom: BACK }] }] }),
      ],
      [
        `of the same ${words}`,
        (): CardFilter => ({ none: [{ relations: [{ property, differsFrom: BACK }] }] }),
      ],
    ]),
    ["you own", (): CardFilter => ({ owner: "OWN" })],
    // Same card type (Monster, Spell, or Trap) as the activated chain link (Sacred Tree Beast, Hyperyton)
    [
      "of the same type ( Monster , Spell , or Trap )",
      (): CardFilter => ({
        none: [{ relations: [{ property: "TYPE", differsFrom: { who: "CHAIN_LINK" } }] }],
      }),
    ],
    // Has a Level (excludes Xyz and Link Monsters; e.g. Sylvan Dancepione: "1 Plant monster in your GY that has a Level")
    ...["that has a Level", "that have a Level"].map(
      (words): Pattern => [words, (): CardFilter => ({ numbers: { LEVEL: { min: 1 } } })],
    ),
    // Same property as a previously referenced monster, but a different name (Rikka Glamour:
    // "1 Plant monster, with the same original Level as that "Rikka" monster but a different name, from your Deck")
    ...(
      [
        ["original Level", "ORIGINAL_LEVEL"],
        ["Level", "LEVEL"],
        ["original Attribute", "ORIGINAL_ATTRIBUTE"],
        ["Attribute", "ATTRIBUTE"],
        ["original Type", "ORIGINAL_RACE"],
        ["Type", "RACE"],
      ] as const
    ).flatMap(([word, property]): Pattern[] =>
      ["that monster", "that {a:archetypes} monster"].flatMap((refWords): Pattern[] =>
        [
          `, with the same ${word} as ${refWords} but a different name ,`,
          `with the same ${word} as ${refWords} but a different name`,
        ].map((pattern): Pattern => [
          pattern,
          (): CardFilter => ({
            none: [{ relations: [{ property, differsFrom: BACK_MONSTER }] }],
            relations: [{ property: "NAME", differsFrom: BACK_MONSTER }],
          }),
        ]),
      ),
    ),
    ...(
      [
        ["original Level", "ORIGINAL_LEVEL"],
        ["Level", "LEVEL"],
        ["original Attribute", "ORIGINAL_ATTRIBUTE"],
        ["Attribute", "ATTRIBUTE"],
        ["original Type", "ORIGINAL_RACE"],
        ["Type", "RACE"],
      ] as const
    ).flatMap(([word, property]): Pattern[] =>
      (
        [
          ["name", "NAME"],
          ["original name", "ORIGINAL_NAME"],
        ] as const
      ).flatMap(([nameWord, nameProp]): Pattern[] =>
        [
          `with the same ${word} , but a different ${nameWord}`,
          `with the same ${word} , but a different ${nameWord} ,`,
        ].map((words): Pattern => [
          words,
          (): CardFilter => ({
            none: [{ relations: [{ property, differsFrom: BACK }] }],
            relations: [{ property: nameProp, differsFrom: BACK }],
          }),
        ]),
      ),
    ),
    ...(
      [
        ["Attribute", "ATTRIBUTE"],
        ["Level", "LEVEL"],
        ["Rank", "RANK"],
        ["Type", "RACE"],
      ] as const
    ).flatMap(([word, property]): Pattern[] =>
      (
        [
          ["that monster", BACK_MONSTER],
          ["the targeted monster", BACK_TARGET],
          ["this card", THIS],
        ] as const
      ).flatMap(([refWords, differsFrom]): Pattern[] => [
        [
          `with the same ${word} as ${refWords}`,
          (): CardFilter => ({ none: [{ relations: [{ property, differsFrom }] }] }),
        ],
        [
          `with a different ${word} than ${refWords}`,
          (): CardFilter => ({ relations: [{ property, differsFrom }] }),
        ],
      ]),
    ),
    // Same Attribute/Level/Rank/Type as any matching card in places (Mercurium's "with the same Attribute as a monster in your GY")
    ...(
      [
        ["Attribute", "ATTRIBUTE"],
        ["Level", "LEVEL"],
        ["Rank", "RANK"],
        ["Type", "RACE"],
      ] as const
    ).flatMap(([word, property]): Pattern[] =>
      ["a", "an"].map((article): Pattern => [
        `with the same ${word} as ${article} {x:cardNoun} {at:fromOrInPlaces}`,
        ({ x, at }): CardFilter => {
          const { from, card } = pickOf(one, x, at);
          return {
            needs: [
              {
                count: 1,
                from,
                card: both(card, { none: [{ relations: [{ property, differsFrom: CHECKED }] }] }),
                targetable: false,
              },
            ],
          };
        },
      ]),
    ),
    // Monster that did not activate its effects in the Monster Zone this turn (Dark Ceruvim Irisfil)
    [
      "that did not activate its effects in the Monster Zone this turn",
      (): CardFilter => ({ none: [{ states: ["ACTIVATED_EFFECT_IN_MZONE_THIS_TURN"] }] }),
    ],
    [
      "treated as an Equip Spell",
      (): CardFilter => ({ types: ["EQUIP"], allTypes: ["SPELL"] }),
    ],
    [
      "treated as an Equip Card",
      (): CardFilter => ({ types: ["EQUIP"] }),
    ],
    ...[
      "with a different name than the cards in your {l:placeList}",
      "with a name different from the cards in your {l:placeList}",
      "with different names than the cards in your {l:placeList}",
      ", with different names than the cards in your {l:placeList}",
      "with names different from the cards in your {l:placeList}",
      ", with names different from the cards in your {l:placeList}",
    ].map(
      (words): Pattern => [
        words,
        ({ l }): CardFilter => ({
          relations: [{ property: "NAME", differsFrom: { all: { from: { own: l.places }, card: {} } } }],
        }),
      ],
    ),
    [
      "Special Summoned from the {l:placeList}",
      ({ l }): CardFilter => ({ summonedFrom: l.places }),
    ],
    ["{m:cardSummonOriginMod}", ({ m }) => m],
    ["{m:cardMentionMod}", ({ m }) => m],
    ["{m:atkCompareMod}", ({ m }) => m],
    // Level or Rank compared with a card mentioned before, or with a worked-out amount
    ...(
      [
        ["Level", "LEVEL"],
        ["Rank", "RANK"],
      ] as const
    ).flatMap(([word, key]): Pattern[] => [
      [
        `with an equal or lower ${word}`,
        (): CardFilter => ({ numbers: { [key]: { max: { number: key, of: BACK_ONE } } } }),
      ],
      [
        `with an equal or higher ${word}`,
        (): CardFilter => ({ numbers: { [key]: { min: { number: key, of: BACK_ONE } } } }),
      ],
      [
        `with a lower ${word}`,
        (): CardFilter => ({ numbers: { [key]: { max: { subtract: [{ number: key, of: BACK_ONE }, 1] } } } }),
      ],
      [
        `with a higher ${word}`,
        (): CardFilter => ({ numbers: { [key]: { min: { add: [{ number: key, of: BACK_ONE }, 1] } } } }),
      ],
      [
        `with a ${word} equal to {v:amount}`,
        ({ v }): CardFilter => ({ numbers: { [key]: { is: [v] } } }),
      ],
      [
        `with a ${word} equal to or lower than {v:amount}`,
        ({ v }): CardFilter => ({ numbers: { [key]: { max: v } } }),
      ],
    ]),
    // Between the two, both included ("between "101" and "107"": the seven Barians' Numbers, 101 to 107)
    ...[
      "that has a number between {a:nameNumber} and {b:nameNumber} in its name",
      "that have a number between {a:nameNumber} and {b:nameNumber} in their name",
      "with a number between {a:nameNumber} and {b:nameNumber} in its name",
      "with a number between {a:nameNumber} and {b:nameNumber} in their name",
    ].map((words): Pattern => [
      words,
      ({ a, b }): CardFilter | undefined =>
        a < b ? { numbers: { NAME_NUMBER: { min: a, max: b } } } : undefined,
    ]),
    ...["a", "an"].map((article): Pattern => [
      `that is not ${article} {x:cardNoun}`,
      ({ x }): CardFilter => ({ none: [x.card] }),
    ]),
    // Its name isn't X (not c:IsCode): "other than X", or in brackets right after the noun ("1 "Radiant Typhoon" monster
    // (except "Radiant Typhoon Eldam") or 1 ...")
    ...["other than {x:cardName}", "( except {x:cardName} )"].map(
      (words): Pattern => [words, ({ x }): CardFilter => ({ none: [{ names: x }] })],
    ),
    ["equipped with {e:equippedFilter}", ({ e }) => e],
    ["that is equipped with {e:equippedFilter}", ({ e }) => e],
    ["that are equipped with {e:equippedFilter}", ({ e }) => e],
    [
      "equipped with {n:number} or more Equip Cards",
      ({ n }): CardFilter => ({ numbers: { EQUIPS: { min: n } } }),
    ],
    // Vidolia: monster whose text mentions the revealed monster's name (OPT clause reminder is inherent to IsCodeListed)
    ...["", " ( except in its once-per-turn restriction clause )"].map(
      (note): Pattern => [
        `that mentions that revealed monster's name${note}`,
        (): CardFilter => ({ mentions: [{ code: backTo("REVEAL") }] }),
      ],
    ),
    // Skull Archfiend of Chaos: "1 Ritual Monster whose name is mentioned on that card"
    [
      "whose name is mentioned on that card",
      (): CardFilter => ({ mentionedBy: [BACK_ONE] }),
    ],
    // Necromancer of Dragon Magic: "1 non-Fusion Monster in your GY whose name is mentioned on the revealed monster"
    [
      "whose name is mentioned on the revealed monster",
      (): CardFilter => ({ mentionedBy: [backTo("REVEAL")] }),
    ],
    // Ragged Records of Rites: "add 1 monster from your Deck to your hand that mentions that Spell's name"
    [
      "that mentions that Spell's name",
      (): CardFilter => ({ mentions: [{ code: BACK_ONE }] }),
    ],
    // Dark Magical Curtain: "a monster whose original name is "Dark Magician" or "Dark Magician Girl""
    [
      "whose original name is {x:cardNames}",
      ({ x }): CardFilter => ({ originalNames: x }),
    ],
    // Original Attribute or Type ("whose original Attribute is LIGHT": Fairy Tail - Wiccat)
    [
      "whose original Attribute is {a:attributes}",
      ({ a }): CardFilter => ({ originalAttributes: a }),
    ],
    [
      "whose original Type is {r:race}",
      ({ r }): CardFilter => ({ originalRaces: [r] }),
    ],
    // Same name as a referenced monster ("1 card with that monster's name": Fairy Tail - Luna)
    [
      "with that monster's name",
      (): CardFilter => ({ names: [{ code: BACK_MONSTER }] }),
    ],
    // Declared original name ("monsters with that original name": The Black Goat Laughs)
    [
      "with that original name",
      (): CardFilter => ({ originalNames: [{ declared: "CODE" }] }),
    ],
    // Monster Type post-modifiers ("that are Fiend, Illusion, or Spellcaster": Azamina Aphes; "(Illusion or Spellcaster)": Diabellstar Vengeance)
    ["that are {r:races}", ({ r }): CardFilter => ({ races: r })],
    ["that is {r:race}", ({ r }): CardFilter => ({ races: [r] })],
    ["that is {r:races}", ({ r }): CardFilter => ({ races: r })],
    ["( {r:races} )", ({ r }): CardFilter => ({ races: r })],
    // Column-distance post-modifiers (Angelechy Castellan: "that is 2 columns away from this card's")
    ...["from this card's", "from this card"].flatMap((anchor): Pattern[] => [
      [
        `that is 1 column away ${anchor}`,
        (): CardFilter => ({ states: ["ADJACENT_COLUMN"] }),
      ],
      [
        `that is {n:number} columns away ${anchor}`,
        ({ n }): CardFilter | undefined =>
          n >= 2 ? { states: [`COLUMN_DISTANCE_${n}`] } : undefined,
      ],
    ]),
  ],
  /**
   * What a monster is equipped with ("an Equip Card", "an Equip Spell", "a "Fiendsmith" Equip Spell",
   * ""Evil Eye of Selene""). Inside `equipped`, bare TYPE_EQUIP from "Equip Card" says nothing more because every
   * card in c:GetEquipGroup() is an Equip Card; "Equip Spell" keeps `{ types: ["EQUIP"], allTypes: ["SPELL"] }`.
   */
  equippedFilter: [
    ["1 {x:cardNoun}", ({ x }) => equippedNoun(x)],
    ...["a", "an"].flatMap((article): Pattern[] => [
      [`${article} {x:cardNoun}`, ({ x }) => equippedNoun(x)],
      [`${article} {x:cardNounS}`, ({ x }) => equippedNoun(x)],
    ]),
    ["{x:cardName}", ({ x }): CardFilter => ({ equipped: { names: x } })],
  ],
  /**
   * Its ATK or DEF compared with a number: a printed one ("with 2000 or more ATK"), or one worked out as the effect
   * resolves ("with ATK less than or equal to that monster's ATK"). As they are, or as the card's own (original:
   * GetBaseAttack, which its own effects can change).
   */
  atkCompareMod: [
    // Exact ATK and DEF together ("with 300 ATK/200 DEF": Kuriboh - Multiply!)
    [
      "with {a:number} ATK / {d:number} DEF",
      ({ a, d }): CardFilter => ({ numbers: { ATTACK: { is: [a] }, DEFENSE: { is: [d] } } }),
    ],
    // Exact ATK or DEF ("that has 2500 ATK or DEF": Branded in High Spirits)
    ...["with", "that has", "that have"].map((lead): Pattern => [
      `${lead} {n:number} ATK or DEF`,
      ({ n }): CardFilter => ({
        anyOf: [
          { numbers: { ATTACK: { is: [n] } } },
          { numbers: { DEFENSE: { is: [n] } } },
        ],
      }),
    ]),
    ...STATS.flatMap(([words, number]): Pattern[] => {
      const atMost = (max: Value): CardFilter => ({ numbers: { [number]: { max } } });
      return [
        [
          `with {n:number} ${words}`,
          ({ n }): CardFilter => ({ numbers: { [number]: { is: [n] } } }),
        ],
        [
          `with {n:number} or more ${words}`,
          ({ n }): CardFilter => ({ numbers: { [number]: { min: n } } }),
        ],
        [`with {n:number} or less ${words}`, ({ n }) => atMost(n)],
        ...["with", "that has", "that have"].flatMap((lead): Pattern[] => [
          [`${lead} ${words} less than or equal to {v:amount}`, ({ v }) => atMost(v)],
          [
            `${lead} ${words} greater than or equal to {v:amount}`,
            ({ v }): CardFilter => ({ numbers: { [number]: { min: v } } }),
          ],
        ]),
        [`whose ${words} is less than or equal to {v:amount}`, ({ v }) => atMost(v)],
        [
          `whose ${words} is greater than or equal to {v:amount}`,
          ({ v }): CardFilter => ({ numbers: { [number]: { min: v } } }),
        ],
        // The same number of another card, which the words leave out ("with ATK less than or equal to that monster",
        // "... to this card's", "that has ATK less than or equal to that sent monster in the GY",
        // "with ATK greater than or equal to that Special Summoned monster's": Gokipole)
        ...["with", "that has", "that have"].flatMap((lead) =>
          (
            [
              ["it", BACK_ONE],
              ["that monster", BACK_MONSTER],
              ["this card's", THIS],
              ["that sent monster", backTo("TO_GRAVE")],
              ["that sent monster in the GY", backTo("TO_GRAVE")],
              ["that Special Summoned monster's", backTo("SPECIAL_SUMMON")],
            ] as const
          ).flatMap(([card, of]): Pattern[] => [
            [`${lead} ${words} less than or equal to ${card}`, () => atMost({ number, of })],
            [
              `${lead} ${words} greater than or equal to ${card}`,
              (): CardFilter => ({ numbers: { [number]: { min: { number, of } } } }),
            ],
          ]),
        ),
        // Less or more than another card's, strictly: ATK and DEF are whole numbers, so 1 less or more at most or least
        // ("with less ATK than this card": the scripts' IsAttackBelow(atk-1))
        ...(
          [
            ["it", BACK_ONE],
            ["that monster", BACK_MONSTER],
            ["this card", THIS],
          ] as const
        ).flatMap(([card, of]): Pattern[] => [
          [`with less ${words} than ${card}`, () => atMost({ subtract: [{ number, of }, 1] })],
          [
            `with more ${words} than ${card}`,
            (): CardFilter => ({ numbers: { [number]: { min: { add: [{ number, of }, 1] } } } }),
          ],
        ]),
      ];
    }),
    // Original/current Level or Rank compared with a number ("whose original Level is 4 or lower": Trirealm Rift Gospel)
    ...(
      [
        ["original Level", "ORIGINAL_LEVEL"],
        ["Level", "LEVEL"],
        ["Rank", "RANK"],
      ] as const
    ).flatMap(([words, number]): Pattern[] => [
      [`whose ${words} is {n:number}`, ({ n }): CardFilter => ({ numbers: { [number]: { is: [n] } } })],
      [`whose ${words} is {n:number} or lower`, ({ n }): CardFilter => ({ numbers: { [number]: { max: n } } })],
      [`whose ${words} is {n:number} or higher`, ({ n }): CardFilter => ({ numbers: { [number]: { min: n } } })],
    ]),
    // Changed from what it was printed or Summoned with (Jade Dragon Mech's "a monster whose current Level is different
    // from its original Level": not c:IsLevel(c:GetOriginalLevel()))
    ...(
      [
        ["Level", "LEVEL", "ORIGINAL_LEVEL"],
        ["ATK", "ATTACK", "BASE_ATTACK"],
        ["DEF", "DEFENSE", "BASE_DEFENSE"],
      ] as const
    ).map(([words, now, original]): Pattern => [
      `whose current ${words} is different from its original ${words}`,
      (): CardFilter => ({
        compare: [
          { value: { number: now, of: CHECKED }, is: "NOT_EQUAL", to: { number: original, of: CHECKED } },
        ],
      }),
    ]),
    // One of its own numbers equal to another ("1 Level 4 or 8 Spellcaster monster whose ATK equals its own DEF": the
    // scripts' aux.AtkEqualsDef)
    ...STATS.flatMap(([a, x]) =>
      STATS.filter(([b]) => b !== a).map(([b, y]): Pattern => [
        `whose ${a} equals its own ${b}`,
        (): CardFilter => ({
          compare: [
            { value: { number: x, of: CHECKED }, is: "EQUAL", to: { number: y, of: CHECKED } },
          ],
        }),
      ]),
    ),
  ],
  /** Past participle naming an earlier move whose moved-card count bounds a pick ("up to the number shuffled"). */
  movedCountWord: [
    ["shuffled", () => "TO_DECK"],
    ["destroyed", () => "DESTROY"],
    ["banished", () => "BANISH"],
    ["returned", () => "TO_HAND"],
    ["sent", () => "TO_GRAVE"],
    ["discarded", () => "DISCARD"],
    ["Tributed", () => "TRIBUTE"],
    ["detached", () => "DETACH"],
  ],
  /** "that was Special Summoned from the Extra Deck", "that was Tribute, Ritual, or Fusion Summoned". */
  cardSummonOriginMod: ["that was", "that were"].flatMap((words): Pattern[] => [
    [
      `${words} Special Summoned from the {l:placeList}`,
      ({ l }): CardFilter => ({ summonedFrom: l.places }),
    ],
    // Multi-kind Summon origin ("that were Normal or Special Summoned from the hand": Hideout in the Sky, Coulomb)
    [
      `${words} {k:cardSummonKinds} Summoned from the {l:placeList}`,
      ({ k, l }): CardFilter | undefined =>
        k.length === 1 && k[0] === "SPECIAL"
          ? undefined
          : { summonedBy: k, summonedFrom: l.places },
    ],
    [
      `${words} {k:cardSummonKinds} Summoned`,
      ({ k }): CardFilter => ({ summonedBy: k }),
    ],
    // Reincarnation / named-material Summon checks ("that was Link Summoned using a monster with its same name as
    // material", "that was Link Summoned using "Salamangreat Sunlight Wolf" as material")
    ...["", " as material"].flatMap((tail): Pattern[] => [
      [
        `${words} {k:cardSummonKinds} Summoned using a monster with its same name${tail}`,
        ({ k }): CardFilter => ({
          summonedBy: k,
          compare: [
            {
              value: {
                countOf: {
                  among: {
                    cards: { who: "SUMMON_MATERIALS", of: CHECKED },
                    card: { names: [{ code: CHECKED }] },
                  },
                },
              },
              is: "AT_LEAST",
              to: 1,
            },
          ],
        }),
      ],
      [
        `${words} {k:cardSummonKinds} Summoned using {x:cardName}${tail}`,
        ({ k, x }): CardFilter => ({
          summonedBy: k,
          compare: [
            {
              value: {
                countOf: {
                  among: {
                    cards: { who: "SUMMON_MATERIALS", of: CHECKED },
                    card: { names: x },
                  },
                },
              },
              is: "AT_LEAST",
              to: 1,
            },
          ],
        }),
      ],
    ]),
    [
      `${words} destroyed and sent there this turn`,
      (): CardFilter => ({ reasons: ["DESTROY"], states: ["ARRIVED_THIS_TURN"] }),
    ],
    [
      `${words} destroyed this turn`,
      (): CardFilter => ({ reasons: ["DESTROY"], states: ["ARRIVED_THIS_TURN"] }),
    ],
    [
      `${words} sent there this turn`,
      (): CardFilter => ({ states: ["ARRIVED_THIS_TURN"] }),
    ],
  ]),
  /** Kinds of Summon, as SUMMON_TYPE_ names: a Tribute Summon is a Normal Summon too, and every other kind a Special Summon. */
  cardSummonKind: [
    ["Normal", () => "NORMAL"],
    ["Tribute", () => "ADVANCE"],
    ["Special", () => "SPECIAL"],
    ["{f:frame}", ({ f }) => f],
  ],
  cardSummonKinds: listPatterns("cardSummonKind", (k: string[]) => k, {
    conjunctions: ["or"],
    tailKind: "cardSummonKindList",
  }),
  cardSummonKindList: commaTailPatterns("cardSummonKind", "cardSummonKindList", ["or"]),
  /**
   * What its text mentions: a card's name (aux.IsCodeListed), a card's name as one of its materials
   * (aux.IsMaterialListCode: Branded Fusion's "1 Fusion Monster that mentions "Fallen of Albaz" as material"), or a
   * counter's.
   */
  cardMentionMod: [
    ...["that mentions", "that mention"].flatMap((words): Pattern[] => [
      [
        `${words} {x:cardName}`,
        ({ x }): CardFilter => ({ mentions: x }),
      ],
      [
        `${words} {x:cardName} as material`,
        ({ x }): CardFilter => ({ listsAsMaterial: x }),
      ],
      // A counter, in quotes as a name is (Spell Power Attainment's "a card ... that mentions "Spell Counter" in its text / effect text")
      ...["in its text", "in its effect text"].map(
        (whereText): Pattern => [
          `${words} " {c:counter} " ${whereText}`,
          ({ c }): CardFilter => ({ mentionsCounters: [c] }),
        ],
      ),
    ]),
  ],
  cardNoun: [
    ["{h:cardBaseNoun}", ({ h }) => h],
    ["{m:cardPrefixMod} {x:cardNoun}", prefixModified],
  ],
  cardNounS: [
    ["{h:cardBaseNounS}", ({ h }) => h],
    ["{m:cardPrefixMod} {x:cardNounS}", prefixModified],
  ],
  cardBaseNoun: [
    ...BASE_NOUNS.flatMap(([singular, plural, make]): Pattern[] => [
      [singular, make],
      [plural, make],
    ]),
    ["{x:cardName}", ({ x }): Noun => ({ card: { names: x }, monster: false })],
  ],
  cardBaseNounS: BASE_NOUNS.filter(([, , , allowS = true]) => allowS).map(
    ([singular, , make]): Pattern => [`${singular} ( s )`, make],
  ),
  cardPrefixMod: [
    ["face-up", (): Partial<Noun> => ({ faceUp: true })],
    // Face-down, where it says no battle position (Kewl Tune Clip's "1 random face-down card from your opponent's Extra Deck")
    ["face-down", (): Partial<Noun> => ({ card: { states: ["FACEDOWN"] } })],
    // A Set card is a face-down one on the field ("1 Set Spell/Trap on the field", "Set monsters")
    ["Set", (): Partial<Noun> => ({ card: { states: ["FACEDOWN"] } })],
    ["other", (): Partial<Noun> => ({ card: { states: ["NOT_SELF"] } })],
    // Linked with a Link Monster, or linked both ways (co-linked): only a monster on the field is
    ["linked", (): Partial<Noun> => ({ card: { states: ["LINKED"] }, monster: true })],
    ["co-linked", (): Partial<Noun> => ({ card: { states: ["CO_LINKED"] }, monster: true })],
    ...numberPrefixMods("Link -", "LINK", { types: ["LINK"] }),
    // Battle positions: only a monster on the field has one, and a face-down monster shows it (an Attack Position monster
    // is face-up)
    ...(
      [
        ["Attack Position", ["FACEUP_ATTACK"]],
        ["Defense Position", ["FACEUP_DEFENSE", "FACEDOWN_DEFENSE"]],
        ["face-down Defense Position", ["FACEDOWN_DEFENSE"]],
      ] as const
    ).map(([words, positions]): [string, () => Partial<Noun>] => [
      words,
      () => ({ card: { positions: [...positions] }, monster: true }),
    ]),
    // A Tribute Summon is a Normal Summon too
    [
      "Normal Summoned",
      (): Partial<Noun> => ({
        card: { summonedBy: ["NORMAL"] },
        monster: true,
      }),
    ],
    [
      "Tribute Summoned",
      (): Partial<Noun> => ({
        card: { summonedBy: ["ADVANCE"] },
        monster: true,
      }),
    ],
    [
      "Special Summoned",
      (): Partial<Noun> => ({
        card: { summonedBy: ["SPECIAL"] },
        monster: true,
      }),
    ],
    ...FRAMES.map(([word, frame]): [string, () => Partial<Noun>] => [
      `non-${word}`,
      () => ({ card: { none: [{ types: [frame] }] } }),
    ]),
    ...(
      [
        ["Quick-Play", "QUICKPLAY"],
        ["Field", "FIELD"],
        ["Equip", "EQUIP"],
        ["Continuous", "CONTINUOUS"],
        ["Counter", "COUNTER"],
      ] as const
    ).map(([word, type]): [string, () => Partial<Noun>] => [
      `non-${word}`,
      () => ({ card: { none: [{ types: [type] }] } }),
    ]),
    ...numberPrefixMods("Level", "LEVEL"),
    ...numberPrefixMods("Rank", "RANK"),
    ["{a:archetypes}", ({ a }): Partial<Noun> => ({ card: { archetypes: a } })],
    // Named card used as a card-group prefix when its name has no separate setcode entry ("1 \"Dominus Purge\" card",
    // "1 \"Dominators\" or \"Dominus Purge\" Trap")
    [
      "{name}",
      ({ name }: { name: Codes }): Partial<Noun> | undefined =>
        !name.archetypes.length && name.cards.length ? { card: { names: name.cards } } : undefined,
    ],
    [
      "{a:archetypes} or {name}",
      ({ a, name }: { a: number[]; name: Codes }): Partial<Noun> | undefined =>
        !name.archetypes.length && name.cards.length
          ? { card: { anyOf: [{ archetypes: a }, { names: name.cards }] } }
          : undefined,
    ],
    ["{a:attributes}", ({ a }): Partial<Noun> => ({ card: { attributes: a } })],
    ...ATTRIBUTES.map((attribute): [string, () => Partial<Noun>] => [
      `non-${attribute}`,
      () => ({ card: { none: [{ attributes: [attribute] }] } }),
    ]),
    // Types listed ("Insect, Plant, and/or Reptile")
    ["{r:races}", ({ r }): Partial<Noun> => ({ card: { races: r } })],
    ...Object.entries(RACES).flatMap(
      ([word, race]): [string, () => Partial<Noun>][] => [
        [word, () => ({ card: { races: [race] } })],
        [`non-${word}`, () => ({ card: { none: [{ races: [race] }] } })],
      ],
    ),
    ["Tuner", (): Partial<Noun> => ({ card: { types: ["TUNER"] } })],
    // Monster abilities, by their TYPE_ names ("1 Gemini monster": TYPE_DUAL)
    ...(
      [
        ["Gemini", "DUAL"],
        ["Spirit", "SPIRIT"],
        ["Union", "UNION"],
        ["Toon", "TOON"],
      ] as const
    ).map(([word, type]): [string, () => Partial<Noun>] => [word, () => ({ card: { types: [type] }, monster: true })]),
    ["Continuous", (): Partial<Noun> => ({ card: { types: ["CONTINUOUS"] } })],
    // The second material of a Synchro Summon is a non-Tuner anyway
    ["non-Tuner", (): Partial<Noun> => ({})],
  ],
  /** A kind of Spell besides Normal, as its TYPE_ name. */
  spellKind: (
    [
      ["Quick-Play", "QUICKPLAY"],
      ["Field", "FIELD"],
      ["Equip", "EQUIP"],
      ["Continuous", "CONTINUOUS"],
      ["Ritual", "RITUAL"],
    ] as const
  ).map(([word, type]): [string, () => string] => [word, () => type]),
  attribute: ATTRIBUTES.map((attribute): [string, () => string] => [
    attribute,
    () => attribute,
  ]),
  /** Attributes listed, for cards of any of them ("LIGHT or DARK"; "LIGHT and/or DARK"; Dominus Impulse's "LIGHT, EARTH, and WIND monsters"). */
  attributes: listPatterns("attribute", (a: string[]) => a, {
    conjunctions: ["or", "and / or"],
    commaConjunctions: ["or", "and", "and / or"],
    tailKind: "attributeList",
  }),
  attributeList: commaTailPatterns("attribute", "attributeList", ["or", "and", "and / or"]),
  frame: FRAMES.map(([word, frame]): [string, () => string] => [
    word,
    () => frame,
  ]),
  /** Frames listed, for monsters of any of them ("Ritual, Fusion, Synchro, Xyz, Pendulum, or Link Monster"; "Fusion and Synchro Monsters"). */
  frames: listPatterns("frame", (f: string[]) => f, {
    conjunctions: ["or", "and", "and / or"],
    commaConjunctions: ["or", "and", "and / or"],
    tailKind: "frameList",
  }),
  frameList: commaTailPatterns("frame", "frameList", ["or", "and", "and / or"]),
  /** Frames listed with commas only ("(Ritual, Fusion, Synchro, Xyz, Pendulum, Link)"). */
  frameCommas: [
    ["{a:frame}", ({ a }) => [a]],
    ["{a:frame} , {rest:frameCommas}", ({ a, rest }) => [a, ...rest]],
  ],
  race: Object.entries(RACES).map(([word, race]): [string, () => string] => [
    word,
    () => race,
  ]),
  /** Two or more Types: "or", "and", "and / or", or commas with one of them before the last. */
  races: listPatterns("race", (r: string[]) => r, {
    single: false,
    conjunctions: ["or", "and", "and / or"],
    commaConjunctions: ["or", "and", "and / or"],
    tailKind: "raceList",
  }),
  raceList: commaTailPatterns("race", "raceList", ["or", "and", "and / or"]),
  archetype: [
    [
      "{name}",
      ({ name }: { name: Codes }) =>
        name.archetypes.length ? name.archetypes : undefined,
    ],
  ],
  cardName: [
    [
      "{name}",
      ({ name }: { name: Codes }) =>
        name.cards.length ? name.cards : undefined,
    ],
  ],
  /** Cards named one by one: "X", "X or Y". */
  cardNames: listPatterns("cardName", (x: number[][]) => x.flat(), {
    conjunctions: ["or"],
  }),
  cardNamesAnd: listPatterns("cardName", (x: number[][]) => x.flat(), {
    conjunctions: ["or", "and"],
  }),
  archetypes: listPatterns("archetype", (a: number[][]) => a.flat(), {
    conjunctions: ["or", "and"],
    tailKind: "archetypeList",
  }),
  archetypeList: commaTailPatterns("archetype", "archetypeList", ["or", "and"]),
  // ---- places ----
  sharedField: [
    ["the field", () => true],
    ["either field", () => true],
    ["any field", () => true],
  ],
  fieldGyConj: [
    ["or", () => true],
    ["and", () => true],
    ["and / or", () => true],
  ],
  sharedGy: [
    "GY",
    "GYs",
    "the GY",
    "the GYs",
    "either GY",
    "in the GY",
    "in the GYs",
    "in either GY",
  ].map((words): Pattern => [words, () => true]),
  fromOrInPlaces: [
    ...(
      [
        ["your", "OWN"],
        ["your opponent's", "OPPONENT"],
        ["either player's", "BOTH"],
      ] as const
    ).flatMap(([whose, side]) =>
      ["from", "in"].map((prep): Pattern => [
        `${prep} ${whose} {l:placeList}`,
        ({ l }): Where => ({ side, ...l }),
      ]),
    ),
    ["your opponent controls", () => FIELD("OPPONENT")],
    ["your opponent currently controls", () => ({ ...FIELD("OPPONENT"), currently: true })],
    ["you control", () => FIELD("OWN")],
    ["you currently control", () => ({ ...FIELD("OWN"), currently: true })],
    ["currently on {f:sharedField}", () => ({ ...FIELD("BOTH"), currently: true })],
    ...["on", "from"].flatMap((prep): Pattern[] => [
      [`${prep} {f:sharedField}`, () => FIELD("BOTH")],
      [`${prep} {f:sharedField} {c:fieldGyConj} {g:sharedGy}`, () => where("BOTH", ["ONFIELD", "GRAVE"])],
    ]),
    ["anywhere on {f:sharedField}", () => FIELD("BOTH")],
    // Enneacraft - Asta.PIXEA: "cards in the field or GYs"
    ["in {f:sharedField} {c:fieldGyConj} {g:sharedGy}", () => where("BOTH", ["ONFIELD", "GRAVE"])],
    ...["in", "from"].flatMap((prep) =>
      ["the GYs", "the GY ( s )", "either GY"].map((gy): Pattern => [
        `${prep} ${gy}`,
        () => where("BOTH", ["GRAVE"]),
      ]),
    ),
    ...["in", "from"].flatMap((prep) =>
      ["or", "and / or"].map((conj): Pattern => [
        `${prep} the GYs ${conj} face-up banishment`,
        () => where("BOTH", ["GRAVE", "REMOVED"], ["REMOVED"]),
      ]),
    ),
    // Any player's place(s) ("from any GY(s) and/or banishment", "from any banishment", "in any Spell & Trap Zone");
    // "from any field" stays on sharedField above
    ...["in", "from"].map((prep): Pattern => [
      `${prep} any {l:placeList}`,
      ({ l }): Where | undefined =>
        prep === "from" && l.places.length === 1 && l.places[0] === "ONFIELD"
          ? undefined
          : { side: "BOTH", ...l },
    ]),
    [
      "from the face-up Extra Decks and the field",
      () => where("BOTH", ["EXTRA", "ONFIELD"], ["EXTRA"]),
    ],
    [
      "in your center Main Monster Zone",
      (): Where => ({ ...where("OWN", ["MZONE"]), card: center() }),
    ],
    [
      "in this card's column",
      (): Where => ({ ...FIELD("BOTH"), card: { states: ["SAME_COLUMN"] } }),
    ],
    [
      "in another column",
      (): Where => ({ ...FIELD("BOTH"), card: { none: [{ states: ["SAME_COLUMN"] }] } }),
    ],
    [
      "in this card's adjacent column",
      (): Where => ({ ...FIELD("BOTH"), card: { states: ["ADJACENT_COLUMN"] } }),
    ],
    ...(
      [
        ["your", "OWN"],
        ["your opponent's", "OPPONENT"],
        ["either player's", "BOTH"],
        ["the", "BOTH"],
      ] as const
    ).flatMap(([whose, side]) =>
      ["Zone", "Zones"].map((z): Pattern => [
        `in ${whose} Main Monster ${z}`,
        (): Where => ({ ...where(side, ["MZONE"]), card: MAIN_MONSTER_ZONE }),
      ]),
    ),
    // A side's field and its other places: "you control or in your GY", "on your field or in your GY", "your opponent controls and/or in their GY"
    ...(
      [
        ["you control", "OWN", "your"],
        ["on your field", "OWN", "your"],
        ["your opponent controls", "OPPONENT", "their"],
      ] as const
    ).flatMap(([controls, side, whose]) =>
      ["or", "and", "and / or"].map((conjunction): Pattern => [
        `${controls} ${conjunction} in ${whose} {l:placeList}`,
        ({ l }): Where => ({ side, ...places({ places: ["ONFIELD"], faceUp: [] }, l) }),
      ]),
    ),
    ["{at:theyControlPlace}", ({ at }) => at],
    // Either player's Spell & Trap Zones ("in either player's Spell & Trap Zone(s)" is covered by "in either player's {l:placeList}")
    ...["in the Spell & Trap Zone", "in the Spell & Trap Zones"].map(
      (words): Pattern => [words, () => where("BOTH", ["SZONE"])],
    ),
    // The monsters in the zones this card's Link Arrows point to: Monster Zones, the only zones a Link Arrow points to
    ...(
      [
        ["this card points to", "BOTH"],
        ["that this card points to", "BOTH"],
        ["you control this card points to", "OWN"],
        ["your opponent controls this card points to", "OPPONENT"],
      ] as const
    ).map(([words, side]): Pattern => [
      words,
      (): Where => ({ ...where(side, ["MZONE"]), card: pointedTo }),
    ]),
    // Link Monsters whose Link Arrows point to this card, or that are mutually linked (co-linked) with this card
    ...["that point to this card", "that points to this card"].map(
      (words): Pattern => [
        words,
        (): Where => ({ ...where("BOTH", ["MZONE"]), card: { states: ["POINTS_TO_THIS"] } }),
      ],
    ),
    ...["co-linked to this card", "that is co-linked to this card", "that are co-linked to this card"].map(
      (words): Pattern => [
        words,
        (): Where => ({ ...where("BOTH", ["MZONE"]), card: { states: ["CO_LINKED_TO_THIS"] } }),
      ],
    ),
  ],
  /**
   * The places of the player "they" and "their" refer to, which in a place's words is the opponent the sentence named
   * before ("inflict 400 damage to your opponent for each monster they control", "1 card in their GY"). A text whose
   * "they" is another player ("Each player chooses 1 monster they control", "The turn player can send 1 ... they
   * control") would be misread here, but none of those reads yet: each stops at its player's own words first.
   */
  theyControlPlace: [
    ["they control", () => FIELD("OPPONENT")],
    ["in their {l:placeList}", ({ l }): Where => ({ side: "OPPONENT", ...l })],
    ["from their {l:placeList}", ({ l }): Where => ({ side: "OPPONENT", ...l })],
  ],
  placeList: listPatterns(
    "place",
    (l: Pick<Where, "places" | "faceUp">[]) => places(...l),
    { conjunctions: ["or", "and", "and / or", "/"], tailKind: "placeListTail" },
  ),
  placeListTail: commaTailPatterns("place", "placeListTail", [
    "or",
    "and",
    "and / or",
  ]),
  place: [
    ...(
      [
        ["hand", "HAND"],
        ["Deck", "DECK"],
        ["Main Deck", "DECK"],
        ["GY", "GRAVE"],
        ["GYs", "GRAVE"],
        ["GY ( s )", "GRAVE"],
        ["banishment", "REMOVED"],
        ["Extra Deck", "EXTRA"],
        ["field", "ONFIELD"],
        ["Pendulum Zone", "PZONE"],
        ["Pendulum Zones", "PZONE"],
        ["Spell & Trap Zone", "SZONE"],
        ["Spell & Trap Zones", "SZONE"],
        ["Monster Zone", "MZONE"],
        ["Monster Zones", "MZONE"],
      ] as const
    ).map(
      ([words, place]): [string, () => Pick<Where, "places" | "faceUp">] => [
        words,
        () => ({ places: [place], faceUp: [] }),
      ],
    ),
    ["face-up field", () => ({ places: ["ONFIELD"], faceUp: ["ONFIELD"] })],
    ["face-up Extra Deck", () => ({ places: ["EXTRA"], faceUp: ["EXTRA"] })],
    ["face-up Spell & Trap Zone", () => ({ places: ["SZONE"], faceUp: ["SZONE"] })],
    ["face-up banishment", () => ({ places: ["REMOVED"], faceUp: ["REMOVED"] })],
  ],
  /**
   * Where a placed card goes in a Spell & Trap Zone, and the card it is treated as while it stays there ("face-up in your
   * Spell & Trap Zone as a Continuous Spell"): `{ position, zones, becomes? }`, a PLACE's position and zones, and the
   * CHANGE_TYPE value a monster placed there gets (as Enigmaster Packbit's). "your", "its owner's" and "their owners'"
   * are one zone: PLACE puts a card in its owner's zone, and the cards placed in "your" zone are your own. Every wording
   * says "face-up" once, before the zone or in what it becomes; without it, "Set this card from your hand to your Spell &
   * Trap Zone as a Spell" (the Artifacts') is a Set, which isn't this.
   */
  szoneAsCardMod: (
    [
      ["your", "Zone"],
      ["its owner's", "Zone"],
      ["their owners'", "Zones"],
    ] as const
  ).flatMap(([whose, zone]): Pattern[] => {
    const zoneWords = `${whose} Spell & Trap ${zone}`;
    return [
      [`face-up in ${zoneWords}`, () => placedInSzone()],
      ...CONTINUOUS.flatMap(([card, becomes]): Pattern[] => [
        ...[`a Continuous ${card}`, `a Continuous ${card} Card`, `Continuous ${card}s`].map(
          (as): Pattern => [`face-up in ${zoneWords} as ${as}`, () => placedInSzone(becomes)],
        ),
        ...["in", "to"].flatMap((into) =>
          [`a face-up Continuous ${card}`, `face-up Continuous ${card}s`].map(
            (as): Pattern => [`${into} ${zoneWords} as ${as}`, () => placedInSzone(becomes)],
          ),
        ),
      ]),
    ];
  }),
  /** Monster Zones: the Extra ones, or the Main ones. */
  monsterZoneFilter: [
    ["in an Extra Monster Zone", () => EXTRA_MONSTER_ZONE],
    ["in the Extra Monster Zone", () => EXTRA_MONSTER_ZONE],
    ["in the Main Monster Zone", () => MAIN_MONSTER_ZONE],
  ],
};
