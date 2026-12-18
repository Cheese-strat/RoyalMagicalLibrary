/** What the grammar's families share: the shapes of phrases, the printed words for frames, Types and Attributes, and helpers. */
import type {
  Applied,
  CardFilter,
  CardRef,
  Condition,
  Count,
  ExtraMaterials,
  Limit,
  MoveName,
  Place,
  Places,
  Side,
  Value,
} from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import type { Pattern } from "../engine.js";
import {
  BACK,
  BACK_TARGET,
  both,
  exactly,
  type Draft,
  type MoveDraft,
  type Noun,
  type PartDraft,
  type PickDraft,
  PICKED,
  type SummonDraft,
  pickOf,
  sides,
  THIS,
  THIS_PICK,
  type Where,
  withoutMonster,
} from "../phrases.js";

/** Some cards of a noun: how many, or all. */
export interface Some {
  count: Count | "ALL";
  noun: Noun;
  /** "up to n": alone it takes at least 1, and with another pick ("up to 1 X and up to 1 Y") it can take none. */
  upTo?: true;
  /** Indeterminate "a/an/another ... (s)": matches events, conditions, and replacements, never a move's pick. */
  pluralOptional?: true;
}
/** A phrase that adds to an effect: requires, where this card is, its kind... */
export type Fragment = Partial<Draft>;
/** A clause of a resolution: its moves, or modes of moves ("add to your hand, or Special Summon, 1 ..."). */
export interface Clause {
  moves?: MoveDraft[];
  modes?: MoveDraft[][];
  optional: boolean;
  /** Leading delayedTiming ("during the End Phase, A, then B"): fold following links into the delayed PLAYER_EFFECT. */
  delayedLeading?: true;
}
/** A mode of an effect, as a bullet holds it: its parts, and what it targets ("● You can target 1 ...; add it to your hand."). */
export interface ModeDraft {
  parts: PartDraft[];
  targets?: PickDraft[];
}

export const ATTRIBUTES = [
  "DARK",
  "LIGHT",
  "WATER",
  "FIRE",
  "EARTH",
  "WIND",
  "DIVINE",
];
/** Monster frames as printed, and their TYPE_ names. */
export const FRAMES = [
  ["Fusion", "FUSION"],
  ["Synchro", "SYNCHRO"],
  ["Xyz", "XYZ"],
  ["Link", "LINK"],
  ["Ritual", "RITUAL"],
  ["Pendulum", "PENDULUM"],
] as const;
/** Monster Types as printed, and their RACE_ names. */
export const RACES: Record<string, string> = {
  Warrior: "WARRIOR",
  Spellcaster: "SPELLCASTER",
  Fairy: "FAIRY",
  Fiend: "FIEND",
  Zombie: "ZOMBIE",
  Machine: "MACHINE",
  Aqua: "AQUA",
  Pyro: "PYRO",
  Rock: "ROCK",
  "Winged Beast": "WINDBEAST",
  Plant: "PLANT",
  Insect: "INSECT",
  Thunder: "THUNDER",
  Dragon: "DRAGON",
  Beast: "BEAST",
  "Beast-Warrior": "BEASTWARRIOR",
  Dinosaur: "DINOSAUR",
  Fish: "FISH",
  "Sea Serpent": "SEASERPENT",
  Reptile: "REPTILE",
  Psychic: "PSYCHO",
  "Divine-Beast": "DIVINE",
  "Creator God": "CREATORGOD",
  Wyrm: "WYRM",
  Cyberse: "CYBERSE",
  Illusion: "ILLUSION",
};

export const where = (
  side: Where["side"],
  places: Place[],
  faceUp: Place[] = [],
): Where => ({ side, places, faceUp });
export const FIELD = (side: Where["side"]) => where(side, ["ONFIELD"]);
/** How long what a card gives the card it keeps targeting lasts: while it targets it (Move.until). */
export const WHILE_TARGETING = "WHILE_TARGETING";
/** Either player's Monster Zones. */
export const FIELD_MONSTERS: Places = { own: ["MZONE"], opponent: ["MZONE"] };
/** What a card is in the zone this card's activation chose (DECLARE UNUSED_MZONE: "that zone"). */
export const IN_DECLARED_ZONE = "IN_DECLARED_ZONE";
/** A counter's code as a move names it ("0x1", as YGOPro's scripts write it); a number of counters names it by its number. */
export const counterName = (counter: number) => `0x${counter.toString(16)}`;
/** The cards on its player's field, for the counters on all of them ("Gains 100 ATK for each Bushido Counter on your field"). */
export const OWN_FIELD_CARDS: CardRef = { all: { from: { own: ["ONFIELD"] }, card: {} } };
/** Fragments together: their requires, and when they can be used (during), joined in order; the rest of the later one kept. */
export const merge = (...fragments: Fragment[]): Fragment =>
  fragments.reduce(
    (a, b) => ({
      ...a,
      ...b,
      requires: [...(a.requires ?? []), ...(b.requires ?? [])],
      ...(a.during || b.during
        ? { during: [...(a.during ?? []), ...(b.during ?? [])] }
        : {}),
    }),
    {},
  );
/**
 * An activation that includes an effect that adds a card from the Deck to the hand, any of these: drawing is one too
 * (Ash Blossom & Joyous Spring's list; the Enneacraft monsters' "includes an effect that adds a card(s) from the Deck to
 * the hand").
 */
export const ADDS_FROM_DECK: Condition[] = [
  { chainLink: { declaredFrom: { category: ["TOHAND"], places: ["DECK"] } } },
  { chainLink: { declares: ["DRAW"] } },
];
export const requires = (...conditions: Condition[]): Fragment => ({
  requires: conditions,
});
/** An effect that also needs these, before its own conditions (a granted effect's). */
export const needing = (effect: Draft, conditions: Condition[]): Draft => ({
  ...effect,
  requires: [...conditions, ...(effect.requires ?? [])],
});
/** A noun's cards with a modifier's checks: types stacked ("Tuner Synchro Monster") must all hold, in printed order. */
export function modified(mod: Partial<Noun>, noun: Noun): Noun {
  const card = mod.card ?? {};
  let filter: CardFilter;
  if (card.types && noun.card.types) {
    const { types, ...rest } = noun.card;
    const withoutTypes = (({ types: _, ...r }) => r)(card);
    filter =
      card.types.length === types.length && card.types.every((t, i) => t === types[i])
        ? both(withoutTypes, noun.card)
        : both({ ...rest, allTypes: [...new Set([...card.types, ...types])] }, withoutTypes);
  } else if (card.numbers?.RANK) {
    // Keep noun keys before RANK so altXyzSummonOne's Rank rule and quantifiedCards deduplicate identically
    filter = both(noun.card, card);
  } else filter = both(card, noun.card);
  return {
    card: filter,
    monster: noun.asPrinted ? false : noun.monster || !!mod.monster,
    faceUp: noun.faceUp || mod.faceUp || undefined,
    ...(noun.asPrinted ? { asPrinted: true as const } : {}),
  };
}
export const except = (pick: PickDraft, names: number[]): PickDraft => ({
  ...pick,
  card: both(pick.card, { none: [{ names }] }),
});
/** The parts of a resolution's first clause: one, or one for each mode, chosen on resolution. */
export const partsOf = (clause: Clause): PartDraft[] =>
  clause.modes
    ? clause.modes.map((moves, i) => ({
        moves,
        optional: false,
        mode: i + 1,
        chosenOn: "RESOLUTION",
      }))
    : [{ moves: clause.moves!, optional: clause.optional }];
export const continuous = (
  applies: Applied[],
  { requires, ...rest }: Fragment = {},
): Draft => ({
  kind: "CONTINUOUS",
  applies,
  ...(requires?.length ? { requires } : {}),
  ...rest,
});
export const IMMUNE = (
  to: Applied["to"],
  effect: object,
  rest: Partial<Applied> = {},
): Applied => ({
  effect: "IMMUNE_EFFECT",
  to,
  ...rest,
  requires: [{ effect }],
});
/**
 * "you can Normal Summon 1 X ... in addition to your Normal Summon/Set": one Normal Summon more, of those cards, which
 * can be a face-up Gemini monster's Gemini Summon (ruling: an-extra-normal-summon-can-be-a-gemini-summon).
 */
export const extraNormalSummon = (some: Some): Applied[] | undefined =>
  some.count !== "ALL" && some.count.min === 1 && some.count.max === 1
    ? [
        {
          effect: "EXTRA_SUMMON_COUNT",
          to: { players: "OWN" },
          cards: withoutMonster(some.noun.card),
        },
      ]
    : undefined;
/** "You cannot Special Summon monsters from the Extra Deck": an effect on its player, the cards it can't Special Summon (of a kind, from places). */
export const specialSummonLock = (cards: CardFilter): Applied[] => [
  {
    effect: "CANNOT_SPECIAL_SUMMON",
    to: { players: "OWN" },
    ...(Object.keys(cards).length ? { cards } : {}),
  },
];
/**
 * "you cannot declare attacks ..., except with "Power Patron" monsters": an effect on players, which a monster unaffected
 * by it doesn't escape (ruling: a-lock-on-players-binds-unaffected-monsters). One on monsters ("your monsters cannot attack directly")
 * doesn't reach a monster unaffected by it.
 */
export const attackLock = (
  players: "OWN" | "BOTH",
  except?: CardFilter,
): Applied[] => [
  {
    effect: "CANNOT_ATTACK_ANNOUNCE",
    to: holds("a-lock-on-players-binds-unaffected-monsters")
      ? { players }
      : { places: sides(players, ["MZONE"]) },
    ...(except ? { cards: { none: [except] } } : {}),
  },
];
/**
 * What a lock on players still lets them do, after "except": with cards that match, or, for an attack lock, attack with
 * them ("except with"); or, for a Special Summon lock, Summon in these positions ("except in face-down Defense Position").
 */
export type Excepted =
  | { card: CardFilter; with?: true }
  | { position: string[] }
  | { byDrawing: true };
/**
 * A lock on players (rules.ts `lock`) and what it spares (`lockExcept`), wherever the text puts the two: the Summons
 * of the monsters that match, the activations of effects whose card matches, or the attacks of the monsters that match.
 * A rule that isn't a lock, or an exception that isn't one of its own ("except with" is an attack lock's), doesn't read.
 */
export const excepting = (locks: Applied[], excepted: Excepted): Applied[] | undefined => {
  if ("byDrawing" in excepted)
    return locks.length === 2 &&
      locks[0].effect === "CANNOT_TO_HAND" &&
      locks[1].effect === "CANNOT_DRAW"
      ? [locks[0]]
      : undefined;
  if ("position" in excepted)
    return locks.every((lock) => lock.effect === "CANNOT_SPECIAL_SUMMON")
      ? locks.map((lock) => ({
          ...lock,
          requires: [...(lock.requires ?? []), { not: { summonPosition: excepted.position } }],
        }))
      : undefined;
  const { card, with: attacking } = excepted;
  const spared: CardFilter = { none: [card] };
  const out: Applied[] = [];
  for (const lock of locks) {
    if (lock.effect === "CANNOT_ATTACK_ANNOUNCE" ? !attacking : attacking) return undefined;
    if (lock.effect === "CANNOT_ACTIVATE") {
      // The card of the effect activated: added to what the lock already says of it, if it says something
      const requires = lock.requires ?? [];
      const at = requires.findIndex((c) => "effect" in c);
      const said = at < 0 ? undefined : (requires[at] as { effect: { card?: CardFilter } }).effect;
      out.push({
        ...lock,
        requires: said
          ? requires.map((c, i) => (i === at ? { effect: { ...said, card: both(said.card ?? {}, spared) } } : c))
          : [...requires, { effect: { card: spared } }],
      });
    } else if (LOCKS_ON_CARDS.has(lock.effect)) out.push({ ...lock, cards: both(lock.cards ?? {}, spared) });
    else return undefined;
  }
  return out;
};
/** The locks on players whose cards say what they lock: Summons, material, attacks. */
const LOCKS_ON_CARDS = new Set([
  "CANNOT_SPECIAL_SUMMON",
  "CANNOT_SUMMON",
  "CANNOT_MSET",
  "CANNOT_ATTACK_ANNOUNCE",
  "CANNOT_BE_FUSION_MATERIAL",
  "CANNOT_BE_SYNCHRO_MATERIAL",
  "CANNOT_BE_XYZ_MATERIAL",
  "CANNOT_BE_LINK_MATERIAL",
]);
/**
 * Modes chosen as it is activated, each with its parts and targets; with a limit of their own, each mode has one
 * ("but you can only use each effect of X once per turn"; ruling: each-mode-is-limited-on-its-own), given its counter
 * once the text is read (assemble).
 */
const isBackTargetRef = (cards: CardRef | undefined): boolean =>
  typeof cards === "object" && cards !== null && "ref" in cards && cards.ref.startsWith("?back");

export const modesOf = (
  modes: ModeDraft[],
  modeLimit?: Omit<Limit, "counter">,
): Fragment => {
  const multiModeTargets = modes.filter((mode) => mode.targets?.length).length > 1;
  let targetOffset = 0;
  return {
    does: modes.flatMap((mode, i) => {
      // When several modes each declare their own target, bind that mode's back-reference directly to its own PickDraft
      // so later modes' targets don't shadow earlier ones in finish.ts's flat draft.targets list
      const myTargetIndex = mode.targets?.length ? targetOffset + 1 : undefined;
      targetOffset += mode.targets?.length ?? 0;
      let ownTarget = multiModeTargets && mode.targets?.length === 1 ? mode.targets[0] : undefined;
      const modeTargetRef: CardRef | undefined =
        multiModeTargets && myTargetIndex !== undefined ? { ref: `?target-${myTargetIndex}` } : undefined;
      return mode.parts.map((part) => ({
        ...part,
        ...((ownTarget || modeTargetRef) && part.moves
          ? {
              moves: part.moves.map((move) => {
                if (ownTarget && !move.picked && isBackTargetRef(move.cards)) {
                  const picked = ownTarget;
                  ownTarget = undefined;
                  return { ...move, cards: PICKED, picked };
                }
                if (modeTargetRef && move.picked?.card.among?.some((r) => "ref" in r && r.ref === "?back-target")) {
                  ownTarget = undefined;
                  return {
                    ...move,
                    picked: {
                      ...move.picked,
                      card: {
                        ...move.picked.card,
                        among: move.picked.card.among.map((r) =>
                          "ref" in r && r.ref === "?back-target" ? modeTargetRef : r,
                        ),
                      },
                    },
                  };
                }
                return move;
              }),
            }
          : {}),
        mode: i + 1,
        chosenOn: "ACTIVATION" as const,
      }));
    }),
    ...(modes.some((mode) => mode.targets)
      ? { targets: modes.flatMap((mode) => mode.targets ?? []) }
      : {}),
    ...(modeLimit
      ? holds("each-mode-is-limited-on-its-own")
        ? { modeLimit }
        : { limit: { ...modeLimit, counter: 0 } }
      : {}),
  };
};
/** "you cannot activate the effects of monsters ...": monster effects of cards that match. */
export const cannotActivate = (
  players: Side | "BOTH",
  noun: Noun,
): Applied => ({
  effect: "CANNOT_ACTIVATE",
  to: { players },
  requires: [
    { effect: { types: ["MONSTER"], card: withoutMonster(noun.card) } },
  ],
});
/** The monsters a Summon's Tributes were, as its materials ("the number of monsters Tributed for its Tribute Summon"). */
export const tributesOf = (summoned: CardRef): Value => ({
  countOf: { cards: { who: "SUMMON_MATERIALS", of: summoned } },
});
/** The cards these events happened to, this turn or turnsAgo turns before. */
export const happened = (
  events: string[],
  card: CardFilter,
  turnsAgo = 0,
): CardRef => ({
  happened: { events, card, ...(turnsAgo ? { turnsAgo } : {}) },
});
/** What a move takes: the cards a pick takes, this card (and where it says it is), or cards mentioned before. */
export type Moved = Pick<MoveDraft, "cards" | "picked" | "where" | "count" | "tokenStats">;
/** What a rule applies to each card it reaches, without those cards: its subject says them. */
export type Rule = Omit<Applied, "to">;
/**
 * Another card's effects, copied (Applied COPY_EFFECTS): the ones printed on it, whether its words say "original" or not
 * (ruling: copied-effects-are-the-printed-ones), worked out as the effect that gives them resolves (giving's fixed).
 */
export const copiedEffects = (card: CardRef, original: boolean, replacing = false): Rule => ({
  effect: "COPY_EFFECTS",
  value: {
    value: {
      code: card,
      ...(original || holds("copied-effects-are-the-printed-ones") ? { original: true as const } : {}),
    },
  },
  ...(replacing ? { replacing: true as const } : {}),
});

/** The cards a rule reaches. */
export type Reached = Pick<Applied, "to" | "cards">;
/** A rule on the cards its subject names. */
export const onCards = (cards: Reached, rules: Rule[]): Applied[] =>
  rules.map(({ effect, ...rest }) => ({ effect, ...cards, ...rest }));
export const picked = (pick: PickDraft): Moved => ({
  cards: PICKED,
  picked: pick,
});
export const moving = (
  move: MoveName,
  moved: Moved,
  rest: Partial<MoveDraft> = {},
): MoveDraft => ({ move, ...moved, ...rest });
/** One of two picks ("1 monster in your GY, or 1 face-up monster your opponent controls"): from either's places, each card as its own pick says. */
export const either = (a: PickDraft, b: PickDraft): PickDraft | undefined => {
  if (JSON.stringify(a.count) !== JSON.stringify(b.count)) return undefined;
  const from = { ...a.from };
  for (const side of ["own", "opponent"] as const)
    if (b.from[side])
      from[side] = [...new Set([...(from[side] ?? []), ...b.from[side]!])];
  const placed = (pick: PickDraft): CardFilter => ({
    ...pick.card,
    places: Object.values(pick.from).flat() as Place[],
  });
  return {
    pick: a.pick,
    count: a.count,
    from,
    card: { anyOf: [placed(a), placed(b)] },
    monster: (a.monster && b.monster) || undefined,
  };
};
/**
 * Two picks from places of their own ("1 "Witchcrafter" monster you control and 1 card your opponent controls"):
 * one pick of both groups' cards, each group's count of its own cards among them, and each card in its own places on its own side.
 */
export const bothPicks = (
  a: PickDraft,
  b: PickDraft,
  pick: PickDraft["pick"] = "CHOSEN",
): PickDraft | undefined => {
  const counts = [a.count, b.count].map((count: PickDraft["count"]) =>
    typeof count === "object" &&
    typeof count.min === "number" &&
    count.min === count.max
      ? count.min
      : undefined,
  );
  if (counts.includes(undefined)) return undefined;
  const [m, n] = counts as number[];
  const own = (p: PickDraft): CardFilter[] =>
    (["own", "opponent"] as const)
      .filter((side) => p.from[side])
      .map((side) =>
        both(p.card, {
          places: p.from[side],
          controller: side === "own" ? "OWN" : "OPPONENT",
        }),
      );
  const [cardsA, cardsB] = [own(a), own(b)];
  const from = { ...a.from };
  for (const side of ["own", "opponent"] as const)
    if (b.from[side])
      from[side] = [...new Set([...(from[side] ?? []), ...b.from[side]!])];
  const among = (cards: CardFilter[], k: number): Condition => ({
    atLeast: k,
    of: {
      among: {
        cards: THIS_PICK,
        card: cards.length === 1 ? cards[0] : { anyOf: cards },
      },
    },
  });
  return {
    pick,
    count: { min: m + n, max: m + n },
    from,
    card: { anyOf: [...cardsA, ...cardsB] },
    pickRequires: [among(cardsA, m), among(cardsB, n)],
    monster: (a.monster && b.monster) || undefined,
  };
};
/**
 * Two picks made as one ("1 X and 1 Y", "up to 1 X and up to 1 Y"): their cards together, each pick's count of its own
 * cards among them (a card that is both can be either's), and at least 1 card in all.
 */
export const together = (
  a: Some,
  b: Some,
  at: Where,
  make: MakePick,
): PickDraft | undefined => {
  if (a.count === "ALL" || b.count === "ALL" || a.pluralOptional || b.pluralOptional) return undefined;
  const bothMonsters = a.noun.monster && b.noun.monster;
  const among = (card: CardFilter, k: number): Condition => ({
    atLeast: k,
    of: { among: { cards: THIS_PICK, card } },
  });
  const [one, two] = [
    { ...a, count: a.count },
    { ...b, count: b.count },
  ].map((s) => {
    const least = s.upTo ? 0 : s.count.min;
    const noun = s.noun.monster === bothMonsters ? s.noun : { ...s.noun, monster: false };
    const card = make(s.count, noun, at).card;
    const own = [
      ...(least > 0 ? [among(card, least)] : []),
      ...(s.upTo ? [{ not: among(card, s.count.max + 1) }] : []),
    ];
    return { least, most: s.count.max, card, own };
  });
  const firstNoun = a.noun.monster === bothMonsters ? a.noun : { ...a.noun, monster: false };
  return {
    pick: "CHOSEN",
    count: {
      min: Math.max(1, one.least + two.least),
      max: one.most + two.most,
    },
    from: make(a.count, firstNoun, at).from,
    card: { anyOf: [one.card, two.card] },
    pickRequires: [...one.own, ...two.own],
    monster: bothMonsters || undefined,
  };
};
/** This card has a material of a noun ("this card has a "Photon" card as material"). */
export const hasMaterial = (s: Some): Condition => ({
  atLeast: 1,
  of: {
    among: {
      cards: { who: "MATERIALS_OF", of: THIS },
      card: withoutMonster(s.noun.card),
    },
  },
});
/** How a pick's cards are taken from places, for patterns that pick ("pick", "tributes"). */
export type MakePick = (
  count: Count | "ALL",
  noun: Noun,
  at: Where,
) => PickDraft;
/**
 * The cards a Tribute takes: monsters, so on the field they are in a Monster Zone ("Tribute 1 "Cyber Dragon""; ruling:
 * a-tribute-takes-monsters-from-the-monster-zone). The game reveals them as it Tributes them, so they can be face-down
 * whatever they are checked for (ruling: own-monsters-are-revealed-as-they-are-used; Linkuriboh's "Tribute 1 Level 1
 * monster" can Tribute a Set one).
 */
export const tribute: MakePick = (count, noun, at) =>
  pickOf(
    count,
    holds("a-tribute-takes-monsters-from-the-monster-zone")
      ? { ...noun, monster: true }
      : noun,
    at,
    { revealed: true },
  );
/** What follows a pick's places (`pickTail` in cards.ts): post-modifiers (before located) and/or excluded names (after located). */
export interface PickTail {
  mod?: CardFilter;
  exceptNames?: number[];
}
/** Makes a pick from `s` and `at`, folding any post-place modifiers before `make` and any `, except X` names after `make`. */
export const makePickWithTail = (
  s: Some,
  at: Where,
  make: MakePick,
  tail?: PickTail,
): PickDraft | undefined => {
  if (s.pluralOptional) return undefined;
  const noun = tail?.mod ? { ...s.noun, card: both(s.noun.card, tail.mod) } : s.noun;
  const pick = make(s.count, noun, at);
  return tail?.exceptNames ? except(pick, tail.exceptNames) : pick;
};
/** The ways a pick is written, its cards taken from places the way make takes them. */
export const picks = (make: MakePick): Pattern[] => [
  ...["", " ,"].flatMap((comma): Pattern[] => [
    [`{s:quantifiedCardsOr}${comma} {at:fromOrInPlaces}`, ({ s, at }) => makePickWithTail(s, at, make)],
    [
      `{s:quantifiedCardsOr}${comma} {at:fromOrInPlaces} {t:pickTail}`,
      ({ s, at, t }) => makePickWithTail(s, at, make, t),
    ],
  ]),
  [
    "{s:quantifiedCardsOr} , except {x:cardNames} , {at:fromOrInPlaces}",
    ({ s, x, at }) => {
      const p = makePickWithTail(s, at, make);
      return p && except(p, x);
    },
  ],
  // Cards equipped to this card (Galaxy-Eyes Full Armor Photon Dragon's "up to 2 Equip Cards equipped to this card")
  [
    "{s:quantifiedCards} equipped to this card",
    ({ s }) =>
      make(
        s.count,
        { ...s.noun, card: both(s.noun.card, { among: [{ who: "EQUIPS_OF", of: THIS }] }) },
        where("BOTH", ["SZONE"]),
      ),
  ],
  ["{a:quantifiedCards} and {b:quantifiedCards} {at:fromOrInPlaces}", ({ a, b, at }) => together(a, b, at, make)],
  [
    "{a:quantifiedCards} and {b:quantifiedCards} {at:fromOrInPlaces} , except {x:cardNames}",
    ({ a, b, at, x }) => {
      const p = together(a, b, at, make);
      return p && except(p, x);
    },
  ],
  [
    "{a:quantifiedCards} and {b:quantifiedCards} , except {x:cardNames} , {at:fromOrInPlaces}",
    ({ a, b, x, at }) =>
      together(
        a,
        {
          ...b,
          noun: {
            ...b.noun,
            card: both(b.noun.card, { none: [{ names: x }] }),
          },
        },
        at,
        make,
      ),
  ],
  // "1 of your (face-down) banished DARK monsters", "up to 2 of your face-down banished ... with different names(, except ...)"
  ...(
    [
      ["your", "OWN"],
      ["your opponent's", "OPPONENT"],
    ] as const
  ).flatMap(([whose, side]): Pattern[] =>
    (
      [
        ["banished", undefined],
        ["face-down banished", "FACEDOWN"],
      ] as const
    ).flatMap(([banishedWords, faceState]): Pattern[] =>
      (
        [
          ["{n:number}", (n: number): Count => exactly(n)],
          ["up to {n:number}", (n: number): Count => ({ min: 1, max: n })],
        ] as const
      ).flatMap(([qty, toCount]): Pattern[] => {
        const nounWith = (x: Noun): Noun =>
          faceState ? { ...x, card: both(x.card, { states: [faceState] }) } : x;
        const at = where(side, ["REMOVED"]);
        const diffNames: Condition = {
          compare: {
            value: { countOf: { different: { cards: THIS_PICK, by: "NAME" } } },
            is: "EQUAL",
            to: { countOf: { cards: THIS_PICK } },
          },
        };
        return [
          [
            `${qty} of ${whose} ${banishedWords} {x:cardPhrase}`,
            ({ n, x }) => make(toCount(n), nounWith(x), at),
          ],
          [
            `${qty} of ${whose} ${banishedWords} {x:cardPhrase} {e:pickExcept}`,
            ({ n, x, e }) => makePickWithTail({ count: toCount(n), noun: nounWith(x) }, at, make, e),
          ],
          [
            `${qty} of ${whose} ${banishedWords} {x:cardPhrase} with different names`,
            ({ n, x }) => ({
              ...make(toCount(n), nounWith(x), at),
              pickRequires: [diffNames],
            }),
          ],
          [
            `${qty} of ${whose} ${banishedWords} {x:cardPhrase} with different names {e:pickExcept}`,
            ({ n, x, e }) => {
              const p = makePickWithTail({ count: toCount(n), noun: nounWith(x) }, at, make, e);
              return p && { ...p, pickRequires: [diffNames] };
            },
          ],
        ];
      }),
    ),
  ),
  // Cards from GY and/or the top of the Deck ("5 cards from your GY and/or the top of your Deck": Trirealm Rift Gospel / Territory)
  [
    "{s:quantifiedCards} from your GY and / or the top of your Deck",
    ({ s }) =>
      s.pluralOptional
        ? undefined
        : make(
            s.count,
            {
              ...s.noun,
              card: both(s.noun.card, {
                anyOf: [{ places: ["GRAVE"] }, { places: ["DECK"], states: ["DECK_TOP"] }],
              }),
            },
            where("OWN", ["GRAVE", "DECK"]),
          ),
  ],
  // Banished, or in places ("1 of your "Lunalight" monsters that is banished or in your GY")
  ...["that is banished or", "that is banished , or", "that are banished and / or"].flatMap(
    (words): Pattern[] => [
      [
        `{n:number} of your {x:cardPhrase} ${words} in your {l:placeList}`,
        ({ n, x, l }) => make(exactly(n), x, where("OWN", ["REMOVED", ...l.places], l.faceUp)),
      ],
      [
        `{n:number} of your {x:cardPhrase} ${words} in your {l:placeList} {t:pickTail}`,
        ({ n, x, l, t }) =>
          makePickWithTail(
            { count: exactly(n), noun: x },
            where("OWN", ["REMOVED", ...l.places], l.faceUp),
            make,
            t,
          ),
      ],
      [
        `{s:quantifiedCards} ${words} in either GY`,
        ({ s }) => (s.pluralOptional ? undefined : make(s.count, s.noun, where("BOTH", ["REMOVED", "GRAVE"]))),
      ],
    ],
  ),
  // Player's own monsters this card points to ("1 of your Link Monsters this card points to")
  [
    "{n:number} of your {x:cardPhrase} this card points to",
    ({ n, x }) => make(exactly(n), x, { ...where("OWN", ["MZONE"]), card: pointedTo }),
  ],
  // Mixed own places or opponent's field ("1 Effect Monster in your GY or your opponent controls")
  ...["in", "from"].map((prep): Pattern => [
    `{s:quantifiedCards} ${prep} your {l:placeList} or your opponent controls`,
    ({ s, l }): PickDraft | undefined => {
      if (s.pluralOptional) return undefined;
      return either(
        make(s.count, s.noun, { side: "OWN", ...l }),
        make(s.count, s.noun, FIELD("OPPONENT")),
      );
    },
  ]),
];
/** The Extra Monster Zones and the Main Monster Zones, as filters of the Monster Zone's cards. */
export const EXTRA_MONSTER_ZONE: CardFilter = {
  places: ["MZONE"],
  numbers: { SEQUENCE: { min: 5 } },
};
export const MAIN_MONSTER_ZONE: CardFilter = {
  places: ["MZONE"],
  numbers: { SEQUENCE: { max: 4 } },
};
/** "cards", of any kind. */
export const CARDS: Noun = { card: {}, monster: false };
/** "monsters". */
export const MONSTERS: Noun = { card: { types: ["MONSTER"] }, monster: true };
/** How many cards its player's hand has. */
export const handCount: Value = {
  countOf: {
    matching: {
      count: 1,
      from: { own: ["HAND"] },
      card: {},
      targetable: false,
    },
  },
};
export const pointedTo: CardFilter = { states: ["LINKED_TO_THIS"] };
export const MULCHARMY_ACTIVATIONS = (archetypes: number[]): Value => ({
  activations: { types: ["MONSTER"], card: { archetypes } },
});
/** Places listed together. */
export const places = (
  ...lists: Pick<Where, "places" | "faceUp">[]
): Pick<Where, "places" | "faceUp"> => ({
  places: lists.flatMap((l) => l.places),
  faceUp: lists.flatMap((l) => l.faceUp),
});
/** How a list of one kind of phrase is written, for listPatterns. */
export interface ListShape {
  /** One item alone is a list ("DARK"). Races aren't: a lone Type is a cardPrefixMod of its own. */
  single?: boolean;
  /** Words between two items ("X or Y", "X and / or Y", "X / Y"). */
  conjunctions?: string[];
  /** Words between two items after a comma ("X , or Y"). */
  commaConjunctions?: string[];
  /** The kind that reads the rest of a list of three or more ("Y , or Z" in "X , Y , or Z"), written with commaTailPatterns. */
  tailKind?: string;
}
/**
 * The ways a list of one kind is written, so every list says "X", "X or Y" and "X, Y, or Z" the same way: what it means
 * is combine of its items' meanings, in printed order.
 */
export function listPatterns<T>(
  item: string,
  combine: (items: T[]) => unknown,
  {
    single = true,
    conjunctions = [],
    commaConjunctions = [],
    tailKind,
  }: ListShape,
): Pattern[] {
  const two = (words: string): Pattern => [
    `{a:${item}} ${words} {b:${item}}`,
    ({ a, b }) => combine([a, b]),
  ];
  return [
    ...(single ? [[`{a:${item}}`, ({ a }) => combine([a])] as Pattern] : []),
    ...conjunctions.map(two),
    ...commaConjunctions.map((words) => two(`, ${words}`)),
    ...(tailKind
      ? [
          [
            `{a:${item}} , {rest:${tailKind}}`,
            ({ a, rest }) => combine([a, ...rest]),
          ] as Pattern,
        ]
      : []),
  ];
}
/**
 * A list's tail kind: its items after the first, each after a comma, the last after one of the conjunctions ("Y , Z ,
 * or W"). Its meaning is the items' meanings, for the list to combine.
 */
export const commaTailPatterns = (
  item: string,
  tailKind: string,
  conjunctions: string[],
): Pattern[] => [
  [`{a:${item}} , {rest:${tailKind}}`, ({ a, rest }) => [a, ...rest]],
  ...conjunctions.map(
    (words): Pattern => [
      `{a:${item}} , ${words} {b:${item}}`,
      ({ a, b }) => [a, b],
    ],
  ),
];
/** Once per turn for every copy of the card (a hard once per turn); an oath when it says "activate". */
export function hard(oath = false) {
  return { count: 1, per: "TURN", shared: "NAME", oath } as const;
}
/** The MEANING ruling that a Summoning condition, and what an Equip Spell can equip, are no effect (CONDITION). */
export const CONDITIONS = "summoning-and-equip-conditions-are-not-effects";
/**
 * A Special Summon procedure of the card's own that its player can choose ("you can Special Summon this card (from your
 * hand)"), or its Normal Summon without Tributing: an unclassified effect, which negating the card's effects stops
 * (ruling: special-summon-and-no-tribute-procedures-are-unclassified).
 */
export function unclassifiedProcedure(summon: SummonDraft): SummonDraft {
  return holds("special-summon-and-no-tribute-procedures-are-unclassified")
    ? { ...summon, kind: "UNCLASSIFIED" }
    : summon;
}
/**
 * A way of Summoning the card that is no effect (ruling: summoning-and-equip-conditions-are-not-effects): a Summoning
 * condition's procedure ("Must (first) be Special Summoned ... by"), a Tribute Summon by other Tributes ("You can Tribute
 * Summon this card by Tributing ...", which Konami's text never numbers as an effect), TY-PHON's Xyz Summon by one monster.
 */
export function conditionProcedure<T extends SummonDraft | ExtraMaterials>(
  summon: T,
): T {
  return holds(CONDITIONS) ? { ...summon, kind: "CONDITION" } : summon;
}
/**
 * A condition its Special Summons must meet: SPSUMMON_CONDITION, which works wherever the card is. A Summoning condition
 * is no effect, so negating the card's effects doesn't lift it (ruling: summoning-and-equip-conditions-are-not-effects).
 */
export function summonCondition(conditions: Condition[]): Draft {
  return {
    kind: holds(CONDITIONS) ? "CONDITION" : "CONTINUOUS",
    where: [],
    applies: [
      { effect: "SPSUMMON_CONDITION", to: "THIS_CARD", requires: conditions },
    ],
  };
}
/**
 * "Normal or Special Summoned" is two effects, one on each event, that share their limit; what an event needs goes before
 * the effect's own requires, on its effect only. So is "This is a Quick Effect if ...": an Ignition Effect while the
 * condition doesn't hold, and a Quick Effect while it does.
 */
export function twins(effect: Draft): Draft[] {
  const { eventRequires, quickIf, ...rest } = effect;
  const byEvent = (effect.events ?? [undefined]).map((event) => {
    const twin = structuredClone(rest);
    if (event) {
      twin.events = [event];
      // Phase events are always FIELD ("ANY") triggers even when paired with a SELF event (Nightmare-Eyes Restrict)
      if (event.startsWith("PHASE_")) twin.eventOf = "ANY";
    }
    const needs = event ? (eventRequires?.[event] ?? []) : [];
    if (needs.length) twin.requires = [...needs, ...(twin.requires ?? [])];
    return twin;
  });
  if (!quickIf) return byEvent;
  const unless: Condition = { not: quickIf.length === 1 ? quickIf[0] : { all: quickIf } };
  return byEvent.flatMap((twin) => [
    { ...twin, requires: [unless, ...(twin.requires ?? [])] },
    { ...structuredClone(twin), kind: "QUICK", requires: [...structuredClone(quickIf), ...(twin.requires ?? [])] },
  ]);
}

/**
 * "Activate this card by targeting X; ...": the card's activation, which targets X and, once it has done what it says,
 * keeps targeting it (KEEP_TARGETING, the scripts' c:SetCardTarget(tc)), so that what the card says of "that target"
 * later is of that card for as long as this one targets it (Call of the Haunted, Spellbinding Circle). What it does
 * first can only bring its target to the field, where this card can keep targeting it: a Special Summon of it, and
 * then it keeps the target only if it did (Call of the Haunted's script: if Duel.SpecialSummonStep(tc...) then
 * c:SetCardTarget(tc)). Other moves (banishing it, Tributing it, equipping it) aren't read yet.
 */
export function keptActivation(
  target: PickDraft,
  does: PartDraft[] = [],
): Fragment | undefined {
  const keep: MoveDraft = { move: "KEEP_TARGETING", cards: THIS, to: BACK_TARGET };
  const summonsIt = (move: MoveDraft) =>
    move.move === "SPECIAL_SUMMON" &&
    !move.picked &&
    String((move.cards as { ref?: string } | undefined)?.ref).startsWith("?back");
  if (does.some((part) => part.mode !== undefined || !part.moves.every(summonsIt)))
    return undefined;
  return {
    kind: "ACTIVATE",
    targets: [target],
    does: [
      ...does,
      {
        ...(does.length ? { link: "AND_IF_YOU_DO" as const } : {}),
        moves: [keep],
        optional: false,
      },
    ],
  };
}

/** When a delayed PLAYER_EFFECT's inner AUTO effect fires and resets. */
export interface DelayedTiming {
  event: string;
  until: string[];
  turn?: "OWN" | "OPPONENT";
  times?: number;
  /** Which time the event comes it applies on, when not the first (Move.occurrence). */
  occurrence?: number;
}

/**
 * A delayed move made at a future phase ("during the End Phase", "during the Standby Phase of the next turn",
 * "at the end of this Battle Phase"): a PLAYER_EFFECT wrapping a once-per-turn AUTO effect on that phase event,
 * reset when that timing passes. finishEffect inherits the outer effect's References so pronouns resolve cleanly.
 */
export function delayedPlayerMove(
  moves: MoveDraft[],
  timing: DelayedTiming,
  optional = false,
): MoveDraft {
  return {
    move: "PLAYER_EFFECT",
    player: "OWN",
    effect: {
      kind: "AUTO",
      events: [timing.event],
      eventOf: "ANY",
      limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
      ...(timing.turn ? { requires: [{ turn: timing.turn }] } : {}),
      does: [{ moves, optional }],
    },
    until: timing.until,
    ...(timing.times ? { times: timing.times } : {}),
    ...(timing.occurrence ? { occurrence: timing.occurrence } : {}),
  };
}
