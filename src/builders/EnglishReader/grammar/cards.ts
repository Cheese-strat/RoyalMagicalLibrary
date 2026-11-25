/** Cards: how many, of what, from where. */
import type { CardFilter, Value } from "../../../lib/cardSchema.js";
import type { Codes, Grammar, Pattern } from "../engine.js";
import {
  BACK,
  BACK_MONSTER,
  BACK_ONE,
  both,
  center,
  exactly,
  type Noun,
  one,
  pickOf,
  THIS,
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
  type MakePick,
} from "./shared.js";

/** The numbers a card is compared by, in words and as CardNumbers. */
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

/**
 * What a pick says after its place, which a noun's postmodifier says before it ("1 monster in your GY that mentions X",
 * "1 Tuner in your GY or banishment, except a Level 10 Tuner"). picks has the rest.
 */
const afterPlace = (make: MakePick): Pattern[] => [
  [
    "{s:quantifiedCardsOr} {at:fromOrInPlaces} {m:cardPostMod}",
    ({ s, at, m }) => make(s.count, { ...s.noun, card: both(s.noun.card, m) }, at),
  ],
  ...["a", "an"].map(
    (article): Pattern => [
      `{s:quantifiedCardsOr} {at:fromOrInPlaces} , except ${article} {x:cardPhrase}`,
      ({ s, at, x }) =>
        make(s.count, { ...s.noun, card: both(s.noun.card, { none: [x.card] }) }, at),
    ],
  ),
  // Banished, or in places: "1 of your "Lunalight" monsters that is banished or in your GY", as "1 of your banished X"
  // is from the banishment
  ...["that is banished or", "that is banished , or", "that are banished and / or"].flatMap(
    (words): Pattern[] => [
      [
        `{n:number} of your {x:cardPhrase} ${words} in your {l:placeList}`,
        ({ n, x, l }) => make(exactly(n), x, where("OWN", ["REMOVED", ...l.places], l.faceUp)),
      ],
      [
        `{s:quantifiedCards} ${words} in either GY`,
        ({ s }) => make(s.count, s.noun, where("BOTH", ["REMOVED", "GRAVE"])),
      ],
    ],
  ),
];

export const CARDS: Grammar = {
  // ---- cards: how many, of what, from where ----
  pick: [
    ...picks(pickOf),
    ...afterPlace(pickOf),
    // Picked at random, by no one's choice ("1 random card from your opponent's hand")
    [
      "{n:number} random {x:cardPhrase} {at:fromOrInPlaces}",
      ({ n, x, at }) => pickOf(exactly(n), x, at, { pick: "RANDOM" }),
    ],
  ],
  tributes: [...picks(tribute), ...afterPlace(tribute)],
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
      }),
    ],
    // "it" is the card the phrase names: nothing else comes before it
    [
      "{n:number} {x:cardName} or {m:number} {y:cardNoun} that mentions it",
      ({ n, x, m, y }): Some | undefined =>
        n === m
          ? {
              count: exactly(n),
              noun: {
                card: { anyOf: [{ names: x }, both(y.card, { mentions: x })] },
                monster: false,
              },
            }
          : undefined,
    ],
  ],
  /** A noun, and what is said of it after it ("monsters with 1700 or less original ATK"). */
  cardPhrase: [
    ["{x:cardNoun}", ({ x }) => x],
    [
      "{x:cardNoun} {m:cardPostMod}",
      ({ x, m }): Noun => ({ ...x, card: both(x.card, m) }),
    ],
  ],
  /** What a noun's cards are, said after it: the checks it adds to the noun's filter. */
  cardPostMod: [
    [
      "with a different original Attribute",
      (): CardFilter => ({
        relations: [{ property: "ORIGINAL_ATTRIBUTE", differsFrom: BACK }],
      }),
    ],
    [
      "with a different original Level / Rank / Link Rating",
      (): CardFilter => ({
        relations: [{ property: "ORIGINAL_LEVEL_RANK_LINK", differsFrom: BACK }],
      }),
    ],
    [
      "Special Summoned from the {l:placeList}",
      ({ l }): CardFilter => ({ summonedFrom: l.places }),
    ],
    ["{m:cardSummonOriginMod}", ({ m }) => m],
    ["{m:cardMentionMod}", ({ m }) => m],
    ["{m:atkCompareMod}", ({ m }) => m],
    ...["a", "an"].map((article): Pattern => [
      `that is not ${article} {x:cardNoun}`,
      ({ x }): CardFilter => ({ none: [x.card] }),
    ]),
    // Its name isn't X (not c:IsCode)
    [
      "other than {x:cardName}",
      ({ x }): CardFilter => ({ none: [{ names: x }] }),
    ],
    ["equipped with {e:equippedFilter}", ({ e }) => e],
    ["that is equipped with {e:equippedFilter}", ({ e }) => e],
    ["that are equipped with {e:equippedFilter}", ({ e }) => e],
  ],
  /**
   * What a monster is equipped with ("an Equip Card", "an Equip Spell", "a "Fiendsmith" Equip Spell",
   * ""Evil Eye of Selene""). Inside `equipped`, bare TYPE_EQUIP from "Equip Card" says nothing more because every
   * card in c:GetEquipGroup() is an Equip Card; "Equip Spell" keeps `{ types: ["EQUIP"], allTypes: ["SPELL"] }`.
   */
  equippedFilter: [
    ...["{s:quantifiedCards}", "{s:quantifiedCards} ( s )"].map(
      (words): Pattern => [
        words,
        ({ s }): CardFilter | undefined => {
          if (s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1 || s.upTo)
            return undefined;
          const { types, ...rest } = s.noun.card;
          const card =
            !s.noun.card.allTypes && types?.length === 1 && types[0] === "EQUIP"
              ? rest
              : s.noun.card;
          return { equipped: card };
        },
      ],
    ),
    ["{x:cardName}", ({ x }): CardFilter => ({ equipped: { names: x } })],
  ],
  /**
   * Its ATK or DEF compared with a number: a printed one ("with 2000 or more ATK"), or one worked out as the effect
   * resolves ("with ATK less than or equal to that monster's ATK"). As they are, or as the card's own (original:
   * GetBaseAttack, which its own effects can change).
   */
  atkCompareMod: STATS.flatMap(([words, number]): Pattern[] => {
    const atMost = (max: Value): CardFilter => ({ numbers: { [number]: { max } } });
    return [
      [
        `with {n:number} or more ${words}`,
        ({ n }): CardFilter => ({ numbers: { [number]: { min: n } } }),
      ],
      [`with {n:number} or less ${words}`, ({ n }) => atMost(n)],
      [`with ${words} less than or equal to {v:amount}`, ({ v }) => atMost(v)],
      [`whose ${words} is less than or equal to {v:amount}`, ({ v }) => atMost(v)],
      // The same number of another card, which the words leave out ("with ATK less than or equal to that monster",
      // "... to this card's"): "it" and "that monster" mean what they do as a move's cards (moved), the cards mentioned
      // before this pick
      ...(
        [
          ["it", BACK_ONE],
          ["that monster", BACK_MONSTER],
          ["this card's", THIS],
        ] as const
      ).map(([card, of]): Pattern => [
        `with ${words} less than or equal to ${card}`,
        () => atMost({ number, of }),
      ]),
    ];
  }),
  /** "that was Special Summoned from the Extra Deck", "that was Tribute, Ritual, or Fusion Summoned". */
  cardSummonOriginMod: ["that was", "that were"].flatMap((words): Pattern[] => [
    [
      `${words} Special Summoned from the {l:placeList}`,
      ({ l }): CardFilter => ({ summonedFrom: l.places }),
    ],
    [
      `${words} {k:cardSummonKinds} Summoned`,
      ({ k }): CardFilter => ({ summonedBy: k }),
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
   * What its text mentions: a card's name (aux.IsCodeListed), or a card's name as one of its materials
   * (aux.IsMaterialListCode: Branded Fusion's "1 Fusion Monster that mentions "Fallen of Albaz" as material").
   */
  cardMentionMod: [
    [
      "that mentions {x:cardName}",
      ({ x }): CardFilter => ({ mentions: x }),
    ],
    [
      "that mentions {x:cardName} as material",
      ({ x }): CardFilter => ({ listsAsMaterial: x }),
    ],
  ],
  cardNoun: [
    ["{h:cardBaseNoun}", ({ h }) => h],
    // "face-down" before a battle position is that position's own word ("face-down Defense Position")
    [
      "{m:cardPrefixMod} {x:cardNoun}",
      ({ m, x }: { m: Partial<Noun>; x: Noun }) =>
        m.card?.states?.includes("FACEDOWN") && x.card.positions ? undefined : modified(m, x),
    ],
  ],
  cardBaseNoun: [
    ...["card", "cards"].map((word): [string, () => Noun] => [
      word,
      () => ({ card: {}, monster: false }),
    ]),
    ...["monster", "monsters"].map((word): [string, () => Noun] => [
      word,
      () => ({ card: { types: ["MONSTER"] }, monster: true }),
    ]),
    ...["Spell / Trap", "Spells / Traps", "Spell / Trap Card", "Spell / Trap Cards"].map(
      (words): [string, () => Noun] => [
        words,
        () => ({ card: { types: ["SPELL", "TRAP"] }, monster: false }),
      ],
    ),
    ...["Trap", "Traps", "Trap Card", "Trap Cards"].map((words): [string, () => Noun] => [
      words,
      () => ({ card: { types: ["TRAP"] }, monster: false }),
    ]),
    ...["Spell", "Spells", "Spell Card", "Spell Cards"].map((words): [string, () => Noun] => [
      words,
      () => ({ card: { types: ["SPELL"] }, monster: false }),
    ]),
    // Spell/Trap subtypes ("Field Spell(s)", "Normal Trap Card(s)", etc.); Continuous Spell/Trap composes via cardPrefixMod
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
    ).flatMap(([base, filter]): Pattern[] =>
      [base, `${base}s`, `${base} Card`, `${base} Cards`].map((words): Pattern => [
        words,
        (): Noun => ({ card: filter, monster: false }),
      ]),
    ),
    // An Equip Card on the field (Equip Spell, or monster/Trap equipped as an Equip Card: TYPE_EQUIP)
    ...["Equip Card", "Equip Cards"].map((words): [string, () => Noun] => [
      words,
      () => ({ card: { types: ["EQUIP"] }, monster: false }),
    ]),
    // What it is as printed, wherever it is and whatever it is treated as (a monster placed as a Continuous Trap)
    ...["Monster Card", "Monster Cards"].map((words): [string, () => Noun] => [
      words,
      () => ({ card: { originalTypes: ["MONSTER"] }, monster: false }),
    ]),
    ...["Monster", "Monsters"].flatMap(
      (word): [string, (slots: any) => Noun][] => [
        [
          `{f:frames} ${word}`,
          ({ f }) => ({
            card: {
              types: f,
              ...(f.includes("RITUAL") ? { allTypes: ["MONSTER"] } : {}),
            },
            monster: true,
          }),
        ],
        [
          `Normal ${word}`,
          () => ({ card: { types: ["NORMAL"] }, monster: true }),
        ],
        [
          `Effect ${word}`,
          () => ({ card: { types: ["EFFECT"] }, monster: true }),
        ],
      ],
    ),
    ...["Tuner", "Tuners"].map((word): [string, () => Noun] => [
      word,
      () => ({ card: { types: ["TUNER"] }, monster: true }),
    ]),
    ["non-Tuners", (): Noun => ({ card: {}, monster: true })],
    ["{x:cardName}", ({ x }): Noun => ({ card: { names: x }, monster: false })],
  ],
  cardPrefixMod: [
    ["face-up", (): Partial<Noun> => ({ faceUp: true })],
    // Face-down, where it says no battle position (Kewl Tune Clip's "1 random face-down card from your opponent's Extra Deck")
    ["face-down", (): Partial<Noun> => ({ card: { states: ["FACEDOWN"] } })],
    ["other", (): Partial<Noun> => ({ card: { states: ["NOT_SELF"] } })],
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
    [
      "Level {n:number} or lower",
      ({ n }): Partial<Noun> => ({
        card: { numbers: { LEVEL: { max: n } } },
        monster: true,
      }),
    ],
    [
      "Level {n:number} or higher",
      ({ n }): Partial<Noun> => ({
        card: { numbers: { LEVEL: { min: n } } },
        monster: true,
      }),
    ],
    [
      "Level {n:number}",
      ({ n }): Partial<Noun> => ({
        card: { numbers: { LEVEL: { is: [n] } } },
        monster: true,
      }),
    ],
    ["{a:archetypes}", ({ a }): Partial<Noun> => ({ card: { archetypes: a } })],
    ["{a:attributes}", ({ a }): Partial<Noun> => ({ card: { attributes: a } })],
    // Types listed ("Insect, Plant, and/or Reptile")
    ["{r:races}", ({ r }): Partial<Noun> => ({ card: { races: r } })],
    ...Object.entries(RACES).flatMap(
      ([word, race]): [string, () => Partial<Noun>][] => [
        [word, () => ({ card: { races: [race] } })],
        [`non-${word}`, () => ({ card: { none: [{ races: [race] }] } })],
      ],
    ),
    ["Tuner", (): Partial<Noun> => ({ card: { types: ["TUNER"] } })],
    ["Continuous", (): Partial<Noun> => ({ card: { types: ["CONTINUOUS"] } })],
    // The second material of a Synchro Summon is a non-Tuner anyway
    ["non-Tuner", (): Partial<Noun> => ({})],
  ],
  attribute: ATTRIBUTES.map((attribute): [string, () => string] => [
    attribute,
    () => attribute,
  ]),
  /** Attributes listed, for cards of any of them ("LIGHT or DARK"; Dominus Impulse's "LIGHT, EARTH, and WIND monsters"). */
  attributes: listPatterns("attribute", (a: string[]) => a, {
    conjunctions: ["or"],
    tailKind: "attributeList",
  }),
  attributeList: commaTailPatterns("attribute", "attributeList", ["or", "and"]),
  frame: FRAMES.map(([word, frame]): [string, () => string] => [
    word,
    () => frame,
  ]),
  /** Frames listed, for monsters of any of them ("Ritual, Fusion, Synchro, Xyz, Pendulum, or Link Monster"). */
  frames: listPatterns("frame", (f: string[]) => f, {
    conjunctions: ["or", "and / or"],
    commaConjunctions: ["or", "and / or"],
    tailKind: "frameList",
  }),
  frameList: commaTailPatterns("frame", "frameList", ["or", "and / or"]),
  /** Frames listed with commas only ("(Ritual, Fusion, Synchro, Xyz, Pendulum, Link)"). */
  frameCommas: [
    ["{a:frame}", ({ a }) => [a]],
    ["{a:frame} , {rest:frameCommas}", ({ a, rest }) => [a, ...rest]],
  ],
  race: Object.entries(RACES).map(([word, race]): [string, () => string] => [
    word,
    () => race,
  ]),
  /** Two or more Types: "or", "and / or", or commas with one of them before the last. */
  races: listPatterns("race", (r: string[]) => r, {
    single: false,
    conjunctions: ["or", "and / or"],
    tailKind: "raceList",
  }),
  raceList: commaTailPatterns("race", "raceList", ["or", "and / or"]),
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
  archetypes: listPatterns("archetype", (a: number[][]) => a.flat(), {
    conjunctions: ["or", "and"],
    tailKind: "archetypeList",
  }),
  archetypeList: commaTailPatterns("archetype", "archetypeList", ["or", "and"]),
  // ---- places ----
  fromOrInPlaces: [
    ["from your {l:placeList}", ({ l }): Where => ({ side: "OWN", ...l })],
    ["in your {l:placeList}", ({ l }): Where => ({ side: "OWN", ...l })],
    ["your opponent controls", () => FIELD("OPPONENT")],
    ["your opponent currently controls", () => ({ ...FIELD("OPPONENT"), currently: true })],
    ["you control", () => FIELD("OWN")],
    ["you currently control", () => ({ ...FIELD("OWN"), currently: true })],
    ["on the field", () => FIELD("BOTH")],
    ["on the field or in either GY", () => where("BOTH", ["ONFIELD", "GRAVE"])],
    ["from the field", () => FIELD("BOTH")],
    ["from the field and the GYs", () => where("BOTH", ["ONFIELD", "GRAVE"])],
    [
      "from the face-up Extra Decks and the field",
      () => where("BOTH", ["EXTRA", "ONFIELD"], ["EXTRA"]),
    ],
    // Your opponent's own places, as \"from your\" is for the player's (the opponent's GY, hand, banishment...)
    [
      "from your opponent's {l:placeList}",
      ({ l }): Where => ({ side: "OPPONENT", ...l }),
    ],
    [
      "in your opponent's {l:placeList}",
      ({ l }): Where => ({ side: "OPPONENT", ...l }),
    ],
    [
      "in your center Main Monster Zone",
      (): Where => ({ ...where("OWN", ["MZONE"]), card: center() }),
    ],
    ["in the GYs", () => where("BOTH", ["GRAVE"])],
    ["in either GY", () => where("BOTH", ["GRAVE"])],
    ["from either GY", () => where("BOTH", ["GRAVE"])],
    ["on the field and in the GYs", () => where("BOTH", ["ONFIELD", "GRAVE"])],
    ["on your field or in your GY", () => where("OWN", ["ONFIELD", "GRAVE"])],
    // A side's field and its other places: "you control or in your GY", "your opponent controls and/or in their GY"
    ...(
      [
        ["you control", "OWN", "your"],
        ["your opponent controls", "OPPONENT", "their"],
      ] as const
    ).flatMap(([controls, side, whose]) =>
      ["or", "and", "and / or"].map((conjunction): Pattern => [
        `${controls} ${conjunction} in ${whose} {l:placeList}`,
        ({ l }): Where => ({ side, ...places({ places: ["ONFIELD"], faceUp: [] }, l) }),
      ]),
    ),
    ["{at:theyControlPlace}", ({ at }) => at],
    // Either player's Spell & Trap Zones
    ...[
      "in the Spell & Trap Zone",
      "in the Spell & Trap Zones",
      "in either player's Spell & Trap Zone",
      "in any Spell & Trap Zone",
    ].map((words): Pattern => [words, () => where("BOTH", ["SZONE"])]),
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
    { conjunctions: ["or", "and / or", "/"], tailKind: "placeListTail" },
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
        ["banishment", "REMOVED"],
        ["Extra Deck", "EXTRA"],
        ["field", "ONFIELD"],
        ["Pendulum Zone", "PZONE"],
        ["Spell & Trap Zone", "SZONE"],
        ["Spell & Trap Zones", "SZONE"],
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
