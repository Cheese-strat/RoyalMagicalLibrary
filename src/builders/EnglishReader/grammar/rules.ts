/**
 * Rules: what a continuous effect, or an effect on a player, applies, and the cards it reaches. A rule about cards is a
 * subject and a predicate: the subject names the cards ("this card", "the equipped monster", "monsters you control"),
 * the predicate what applies to each of them ("gains 500 ATK", "cannot be destroyed by battle"). A predicate is written
 * once, in the singular, and read in the plural too.
 */
import type { Applied, CardFilter, CardRef, Condition, Per, Place, Side } from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import { type Grammar, NoReading, type Pattern } from "../engine.js";
import {
  affected,
  BACK,
  both,
  center,
  type Noun,
  one,
  pickOf,
  THIS,
  type Where,
  withoutMonster,
} from "../phrases.js";
import {
  ATTRIBUTES,
  FIELD,
  attackLock,
  specialSummonLock,
  extraNormalSummon,
  cannotActivate,
  commaTailPatterns,
  copiedEffects,
  type Excepted,
  excepting,
  listPatterns,
  MONSTERS,
  onCards,
  OWN_FIELD_CARDS,
  pointedTo,
  type Reached,
  type Rule,
  where,
} from "./shared.js";

/** A change of ATK, DEF, or both. */
const stats = (which: string[], value: Rule["value"]): Rule[] =>
  which.map((stat) => ({ effect: `UPDATE_${stat}`, value }));

/** Rules that reach cards on the field as a continuous or player effect exclude snapshot-only "currently control(s)" places. */
const fieldAffected = (noun: Noun, at: Where & { currently?: true }) =>
  at.currently ? undefined : affected(noun, at);

/** As many as the cards that match, counted from the effect's player's side ("for each card in your hand"). */
function perCard(noun: Noun, at: Where): Per {
  const { from, card } = pickOf(one, noun, at);
  return { matching: { from, card, ofAffectedController: false } };
}

/** Where the counters a rule counts are: on the card it applies to, on this card, or on its player's field. */
const COUNTERS_ON: [string, CardRef][] = [
  ["on it", { who: "AFFECTED_CARD" }],
  ["on this card", THIS],
  ["on your field", OWN_FIELD_CARDS],
];

/** Protection from effects: from every one, or from those the filter describes (the opponent's, monster effects). */
const proofAgainst = (effect: string, effects: object): Rule =>
  Object.keys(effects).length
    ? { effect, value: 1, requires: [{ effect: effects }] }
    : { effect, value: 1 };
const BATTLE_PROOF: Rule = { effect: "INDESTRUCTABLE_BATTLE", value: 1 };
/** "your opponent cannot target ... with card effects": the same as "cannot be targeted by your opponent's card effects". */
const OPPONENT_TARGET_PROOF = proofAgainst("CANNOT_BE_EFFECT_TARGET", { player: "OPPONENT" });
const immune = (effects: object): Rule => ({
  effect: "IMMUNE_EFFECT",
  requires: [{ effect: effects }],
});
/** An effect that stops attacks on a card stops the attacking monster, so not one unaffected by it. */
const NOT_ATTACKED: Rule = {
  effect: "CANNOT_BE_BATTLE_TARGET",
  value: { none: [{ states: ["IMMUNE_TO_THIS"] }] },
};

/**
 * What "the first time X would be destroyed by battle each turn, it is not destroyed" reaches: the cards, and whether it
 * is one card that bears the rule ("this card": a continuous effect of its own, `applied`) or cards in places it reaches
 * ("each "Witchcrafter" monster you control": a rule, which an effect on a player can apply for a while too).
 */
interface FirstTimeSubject {
  reached: Reached;
  single: boolean;
}
/**
 * Not destroyed the first times it would be (EFFECT_INDESTRUCTABLE_COUNT), for these reasons (its value function's r and
 * rp). "each turn" gives the count back at the start of each turn, as the scripts do unless they set NO_TURN_RESET;
 * without it, the count is never given back (Empty Machine's "The first time this face-up card on the field would be
 * destroyed by an opponent's card effect, it is not destroyed": its script sets EFFECT_FLAG_NO_TURN_RESET).
 */
const firstTimeRule = (times: number, cause: Condition[], eachTurn: boolean): Rule => ({
  effect: "INDESTRUCTABLE_COUNT",
  value: times,
  requires: cause,
  ...(eachTurn ? {} : { noTurnReset: true as const }),
});
/**
 * The ways "the first time(s) ... would be destroyed ..., it is not destroyed" is written, with "each turn" after the
 * cause, between "destroyed" and the cause (Witchcrafter Bystreet's "would be destroyed each turn, by battle or card
 * effect"), before it all, or not at all.
 */
const firstTimePatterns = (
  subject: string,
  build: (slots: any, times: number, eachTurn: boolean) => unknown,
): Pattern[] =>
  (
    [
      ["the first time", () => 1],
      ["the first two times", () => 2],
      ["the first three times", () => 3],
      ["the first {n:number} times", ({ n }: { n: number }) => n],
    ] as const
  ).flatMap(([first, times]) =>
    (
      [
        [`${first} ${subject} would be destroyed {c:indestructableCause} each turn`, true],
        [`${first} ${subject} would be destroyed each turn , {c:indestructableCause}`, true],
        [`each turn , ${first} ${subject} would be destroyed {c:indestructableCause}`, true],
        [`${first} ${subject} would be destroyed {c:indestructableCause}`, false],
      ] as const
    ).map(([words, eachTurn]): Pattern => [
      `${words} , it is not destroyed`,
      (slots) => build(slots, times(slots), eachTurn),
    ]),
  );
const notDestroyed = (
  s: FirstTimeSubject,
  times: number,
  cause: Condition[],
  eachTurn: boolean,
): Applied[] => onCards(s.reached, [firstTimeRule(times, cause, eachTurn)]);
const firstTimes = (take: (s: FirstTimeSubject) => boolean): Pattern[] =>
  firstTimePatterns("{s:firstTimeSubject}", (slots, times, eachTurn) =>
    take(slots.s) ? notDestroyed(slots.s, times, slots.c, eachTurn) : undefined,
  );

/** What its player takes no battle damage from: AVOID_BATTLE_DAMAGE for the controller, NO_BATTLE_DAMAGE for the opponent. */
const AVOID_BATTLE_DAMAGE: Rule = { effect: "AVOID_BATTLE_DAMAGE", value: 1 };
const NO_BATTLE_DAMAGE: Rule = { effect: "NO_BATTLE_DAMAGE", value: 1 };
/** "you take no (battle) damage from attacks involving {cards}" ("battles" is the same): the rules for its subject. */
const battleDamage = (subject: string): Pattern[] =>
  ["battle damage", "damage"].flatMap((dmg) =>
    ["attacks", "battles"].map(
      (fights): Pattern => [
        `{d:battleDamageSide} ${dmg} from ${fights} involving ${subject}`,
        ({ d, a }) => onCards(a, d),
      ],
    ),
  );

const LOCKED_PLAYERS = [
  ["you cannot", "OWN"],
  ["your opponent cannot", "OPPONENT"],
  ["neither player can", "BOTH"],
] as const;
/**
 * "you cannot Special Summon monsters from the Extra Deck" (specialSummonLock), said of its player, the opponent, or
 * both ("Neither player can Special Summon monsters"), and of Pendulum Summons only ("You cannot Pendulum Summon
 * monsters"), as the scripts' target functions check SUMMON_TYPE_PENDULUM. What it spares is `lockExcept`'s.
 */
function summonLocks(): Pattern[] {
  return LOCKED_PLAYERS.flatMap(([who, players]) =>
    ["Special", "Pendulum"].flatMap((summon): Pattern[] => {
      const locked = (cards: CardFilter): Applied[] =>
        specialSummonLock(cards).map((applied) => ({
          ...applied,
          to: { players },
          ...(summon === "Pendulum" ? { requires: [{ summonType: ["PENDULUM"] }] } : {}),
        }));
      const words = `${who} ${summon} Summon`;
      return [
        [words, () => locked({})],
        [`${words} {w:lockedSpecialSummons}`, ({ w }) => locked(w)],
      ];
    }),
  );
}
/** What a player can't activate: a Spell's or Trap's activation as a card, or a monster's effect. */
const CARD_ACTIVATION: Condition = { effect: { effectTypes: ["ACTIVATE"] } };
const MONSTER_EFFECT: Condition = { effect: { types: ["MONSTER"] } };
/** Damage changed by a factor, as YGOPro's constants name it (HALF_DAMAGE, DOUBLE_DAMAGE). */
const DAMAGE_FACTORS = [
  ["halved", "HALF_DAMAGE"],
  ["doubled", "DOUBLE_DAMAGE"],
] as const;
/** Who takes the damage, from the effect's player's side. */
const DAMAGE_TAKERS = [
  ["your opponent takes", "OPPONENT"],
  ["you take", "OWN"],
] as const;
/** The cards this card's Link Arrows point to: in the Monster Zones, the only zones a Link Arrow points to. */
const POINTED_TO = { ...where("BOTH", ["MZONE"]), card: pointedTo };

/**
 * Why a card would be destroyed (destructionCause's filter of the destroyed card), as its value function checks it: one
 * of these reasons (r), by this player (rp), or any of several.
 */
function causeOf(card: CardFilter): Condition[] {
  const { reasons, reasonPlayer, anyOf, ...rest } = card;
  if (Object.keys(rest).length) throw new NoReading();
  return [
    ...(reasons ? [{ reasons }] : []),
    ...(reasonPlayer ? [{ player: { which: "REASON" as const, is: reasonPlayer } }] : []),
    ...(anyOf
      ? [
          {
            any: anyOf.map((one) => {
              const all = causeOf(one);
              return all.length === 1 ? all[0] : { all };
            }),
          },
        ]
      : []),
  ];
}
/**
 * "card effects" or "your opponent's card effects" (effectSourceFilter) as the cause of a destruction, as
 * destructionCause writes it; what kind of effect it is isn't a reason a destruction has.
 */
function destroyedBy({ player, ...rest }: { player?: Side }): CardFilter {
  if (Object.keys(rest).length) throw new NoReading();
  return { reasons: ["EFFECT"], ...(player ? { reasonPlayer: player } : {}) };
}
/** "battle or card effects": one reason or the other, as destructionCause's "battle or card effect" is. */
function battleOr(effects: { player?: Side }): CardFilter {
  const effect = destroyedBy(effects);
  return effect.reasonPlayer
    ? { anyOf: [{ reasons: ["BATTLE"] }, effect] }
    : { reasons: ["BATTLE", "EFFECT"] };
}

/** EFFECT_ADD_ATTRIBUTE: an Attribute this card has as well as its own. */
const alsoAttribute = (attribute: string): Rule => ({
  effect: "ADD_ATTRIBUTE",
  value: `ATTRIBUTE_${attribute}`,
});

/**
 * Cards of an archetype its player can activate from the hand: Traps (EFFECT_TRAP_ACT_IN_HAND), and Quick-Play Spells
 * during the opponent's turn (EFFECT_QP_ACT_IN_NTPHAND). Every other Spell is activated from the hand anyway.
 */
const fromHand = (effect: string, card: CardFilter): Applied => ({
  effect,
  ...affected({ card, monster: false }, where("OWN", ["HAND"])),
});
const QP_FROM_HAND = "QP_ACT_IN_NTPHAND";

/** What a rule does to each card it reaches, as a verb phrase after them, in the singular ("this card gains 500 ATK"). */
const PREDICATES: Pattern[] = [
  // ATK and DEF
  ["gains {n:number} {s:stats}", ({ n, s }): Rule[] => stats(s, n)],
  ["loses {n:number} {s:stats}", ({ n, s }): Rule[] => stats(s, -n)],
  // Another card's effects, as its own: the ones printed on it, "original" or not (ruling:
  // copied-effects-are-the-printed-ones; Raidraptor - Rising Rebellion Falcon's "this card gains that monster's effects
  // until the End Phase", Emperor Charles the Great's "it gains that target's original effects")
  ["gains {t:numberedCard} effects", ({ t }): Rule[] => [copiedEffects(t, false)]],
  ["gains {t:numberedCard} original effects", ({ t }): Rule[] => [copiedEffects(t, true)]],
  // A number worked out as the rule applies; an effect that gives it as it resolves works it out once (moves.ts)
  [
    "gains {s:stats} equal to {v:amount}",
    ({ s, v }): Rule[] => stats(s, { value: v }),
  ],
  // Relinquished Anima: "This card gains ATK equal to that equipped monster's." (stat omitted after possessive)
  [
    "gains ATK equal to {r:numberedCard}",
    ({ r }): Rule[] => stats(["ATTACK"], { value: { number: "ATTACK", of: r } }),
  ],
  [
    "loses {s:stats} equal to {v:amount}",
    ({ s, v }): Rule[] => stats(s, { value: { subtract: [0, v] } }),
  ],
  [
    "gains {n:number} {s:stats} for each {x:cardPhrase} {at:fromOrInPlaces}",
    ({ n, s, x, at }): Rule[] =>
      stats(s, { computed: { times: n, per: perCard(x, at) } }),
  ],
  [
    "loses {n:number} {s:stats} for each {x:cardPhrase} {at:fromOrInPlaces}",
    ({ n, s, x, at }): Rule[] =>
      stats(s, { computed: { times: -n, per: perCard(x, at) } }),
  ],
  // Different Attributes on the field (Charmer Quartet in Bloom's "Gains 300 ATK for each different Attribute on the field")
  ...(
    [
      ["gains", 1],
      ["loses", -1],
    ] as const
  ).map(([verb, sign]): Pattern => [
    `${verb} {n:number} {s:stats} for each different Attribute {at:fromOrInPlaces}`,
    ({ n, s, at }): Rule[] => {
      const { from, card } = pickOf(one, { card: { types: ["MONSTER"], states: ["FACEUP"] }, monster: true }, at);
      return stats(s, {
        value: { multiply: [sign * n, { countOf: { different: { cards: { all: { from, card } }, by: "ATTRIBUTE" } } }] },
      });
    },
  ]),
  // Banished cards on either side ("Monsters your opponent controls lose 100 ATK for each banished card"), or on one
  // (Secreterion Dragon's "This card loses 100 ATK for each of your banished cards")
  ...(
    [
      ["gains", 1],
      ["loses", -1],
    ] as const
  ).flatMap(([verb, sign]) =>
    (
      [
        ["", "BOTH"],
        ["of your ", "OWN"],
        ["of your opponent's ", "OPPONENT"],
      ] as const
    ).map(([whose, side]): Pattern => [
      `${verb} {n:number} {s:stats} for each ${whose}banished {x:cardPhrase}`,
      ({ n, s, x }): Rule[] =>
        stats(s, { computed: { times: sign * n, per: perCard(x, where(side, ["REMOVED"])) } }),
    ]),
  ),
  // As many as the counters on a card: the one it applies to ("Gains 500 ATK for each Spell Counter on it"), this card
  // (an Equip Spell's "The equipped monster gains 500 ATK/DEF for each Spell Counter on this card"), or every card on its
  // player's field
  ...(
    [
      ["gains", 1],
      ["loses", -1],
    ] as const
  ).flatMap(([verb, sign]) =>
    COUNTERS_ON.map(
      ([on, cards]): Pattern => [
        `${verb} {n:number} {s:stats} for each {c:counter} ${on}`,
        ({ n, s, c }): Rule[] => stats(s, { computed: { times: sign * n, per: { counters: c, on: cards } } }),
      ],
    ),
  ),
  // As many as the counters the effect removed, a number worked out once it removed them ("that target loses 700 ATK for
  // each Black Feather Counter removed"): only a move of the effect gives it (moves.ts giving)
  ...(
    [
      ["gains", 1],
      ["loses", -1],
    ] as const
  ).map(([verb, sign]): Pattern => [
    `${verb} {n:number} {s:stats} for each {c:counter} removed`,
    ({ n, s }): Rule[] => stats(s, { value: { multiply: [sign * n, { countOf: { moved: "REMOVE_COUNTER" } }] } }),
  ]),
  // destruction, targeting, effects
  ["cannot be destroyed by battle", (): Rule[] => [BATTLE_PROOF]],
  [
    "cannot be Tributed",
    (): Rule[] => [
      { effect: "UNRELEASABLE_SUM", value: 1 },
      { effect: "UNRELEASABLE_NONSUM", value: 1 },
    ],
  ],
  // Only by battle with monsters that match: its value is the monsters it battles that can't destroy it (Dogmatika
  // Ecclesia's script: c:IsSummonLocation(LOCATION_EXTRA) of the battling monster)
  [
    "cannot be destroyed by battle with {s:quantifiedCards}",
    ({ s }): Rule[] | undefined =>
      s.count !== "ALL" && s.count.min === 1 && s.count.max === 1 && !s.upTo
        ? [{ effect: "INDESTRUCTABLE_BATTLE", value: s.noun.card }]
        : undefined,
  ],
  [
    "cannot be destroyed by {e:effectSourceFilter}",
    ({ e }): Rule[] => [proofAgainst("INDESTRUCTABLE_EFFECT", e)],
  ],
  [
    "cannot be banished by {e:effectSourceFilter}",
    ({ e }): Rule[] => [proofAgainst("CANNOT_REMOVE", e)],
  ],
  [
    "cannot be destroyed , or banished , by {e:effectSourceFilter}",
    ({ e }): Rule[] => [
      proofAgainst("INDESTRUCTABLE_EFFECT", e),
      proofAgainst("CANNOT_REMOVE", e),
    ],
  ],
  [
    "cannot be destroyed by battle or {e:effectSourceFilter}",
    ({ e }): Rule[] => [BATTLE_PROOF, proofAgainst("INDESTRUCTABLE_EFFECT", e)],
  ],
  [
    "cannot be destroyed by battle or by {e:effectSourceFilter}",
    ({ e }): Rule[] => [BATTLE_PROOF, proofAgainst("INDESTRUCTABLE_EFFECT", e)],
  ],
  [
    "cannot be targeted by {e:effectSourceFilter}",
    ({ e }): Rule[] => [proofAgainst("CANNOT_BE_EFFECT_TARGET", e)],
  ],
  [
    "cannot be targeted or destroyed by {e:effectSourceFilter}",
    ({ e }): Rule[] => [
      proofAgainst("CANNOT_BE_EFFECT_TARGET", e),
      proofAgainst("INDESTRUCTABLE_EFFECT", e),
    ],
  ],
  ["is unaffected by {e:effectSourceFilter}", ({ e }): Rule[] => [immune(e)]],
  [
    "is unaffected by {e:effectSourceFilter} , unless they target this card",
    ({ e }): Rule[] => [
      {
        effect: "IMMUNE_EFFECT",
        requires: [
          { effect: e },
          { not: { contains: { group: { who: "CHAIN_LINK_TARGETS" }, card: THIS } } },
        ],
      },
    ],
  ],
  ["is also {r:alsoAttributeTypeRule}", ({ r }): Rule[] => r],
  // What it is treated as: a card type it has as well as its own
  ...["is treated as a Tuner", "is treated as a Tuner monster"].map(
    (words): Pattern => [
      words,
      (): Rule[] => [{ effect: "ADD_TYPE", value: "TYPE_TUNER" }],
    ],
  ),
  // A Gemini monster: a Normal Monster, so not an Effect Monster (aux.EnableDualAttribute's ADD_TYPE and REMOVE_TYPE)
  [
    "is treated as a Normal Monster",
    (): Rule[] => [
      { effect: "ADD_TYPE", value: "TYPE_NORMAL" },
      { effect: "REMOVE_TYPE", value: "TYPE_EFFECT" },
    ],
  ],
  // Tributes: this card counts as two, for the Tribute Summon of cards that match
  [
    "can be treated as 2 Tributes for the Tribute Summon of {s:quantifiedCards}",
    ({ s }): Rule[] | undefined =>
      s.count === "ALL"
        ? undefined
        : [
            {
              effect: "DOUBLE_TRIBUTE",
              requires: [
                {
                  is: {
                    cards: { who: "CHECKED_CARD" },
                    filter: withoutMonster(s.noun.card),
                  },
                },
              ],
            },
          ],
  ],
  // Which of ATK and DEF this card's activation chose ({ oneOf }: 7 Completed's "Activate this card by choosing ATK or DEF")
  [
    "gains {n:number} ATK or DEF , depending on the choice",
    ({ n }): Rule[] => [
      { effect: "UPDATE_ATTACK", value: n, requires: [{ declared: "ATTACK" }] },
      { effect: "UPDATE_DEFENSE", value: n, requires: [{ declared: "DEFENSE" }] },
    ],
  ],
  // A Level in place of its own (the Predaplants' "it becomes Level 1": EFFECT_CHANGE_LEVEL)
  ["becomes Level {n:number}", ({ n }): Rule[] => [{ effect: "CHANGE_LEVEL", value: n }]],
  ...["becomes that Level", "become that Level"].map(
    (words): Pattern => [words, (): Rule[] => [{ effect: "CHANGE_LEVEL", value: { value: { declared: "LEVEL" } } }]],
  ),
  // What this card's activation declared (DECLARE): the Type or Attribute it becomes, in place of its own
  ...["becomes that Type", "become that Type"].map(
    (words): Pattern => [words, (): Rule[] => [{ effect: "CHANGE_RACE", value: { value: { declared: "RACE" } } }]],
  ),
  ...["becomes that Attribute", "become that Attribute"].map(
    (words): Pattern => [words, (): Rule[] => [{ effect: "CHANGE_ATTRIBUTE", value: { value: { declared: "ATTRIBUTE" } } }]],
  ),
  // King of Beasts, Risen from the Valley of Flames: "Face-up monsters on the field become FIRE."
  ...["becomes {a:attribute}", "become {a:attribute}"].map(
    (words): Pattern => [words, ({ a }): Rule[] => [{ effect: "CHANGE_ATTRIBUTE", value: `ATTRIBUTE_${a}` }]],
  ),
  [
    "becomes that Type and Attribute",
    (): Rule[] => [
      { effect: "CHANGE_RACE", value: { value: { declared: "RACE" } } },
      { effect: "CHANGE_ATTRIBUTE", value: { value: { declared: "ATTRIBUTE" } } },
    ],
  ],
  // attacks
  ["can attack directly", (): Rule[] => [{ effect: "DIRECT_ATTACK" }]],
  // Number 28: Titanic Moth: direct attack with halved battle damage when attacking directly via this effect
  [
    "can attack directly , but when it does so using this effect , the battle damage inflicted to your opponent is halved",
    (): Rule[] => [
      { effect: "DIRECT_ATTACK" },
      {
        effect: "CHANGE_BATTLE_DAMAGE",
        value: "HALF_DAMAGE",
        requires: [
          { player: { which: "EVENT", is: "OPPONENT" } },
          { not: { exists: { who: "ATTACK_TARGET" } } },
          {
            atLeast: 1,
            of: { matching: { count: 1, from: { opponent: ["MZONE"] }, card: {}, targetable: false } },
          },
        ],
      },
    ],
  ],
  [
    "can attack while in face-up Defense Position",
    (): Rule[] => [{ effect: "DEFENSE_ATTACK", value: 1 }],
  ],
  [
    "cannot attack directly",
    (): Rule[] => [{ effect: "CANNOT_DIRECT_ATTACK", value: 1 }],
  ],
  ["cannot attack", (): Rule[] => [{ effect: "CANNOT_ATTACK" }]],
  [
    "cannot change its battle position",
    (): Rule[] => [{ effect: "CANNOT_CHANGE_POSITION" }],
  ],
  [
    "cannot attack or change its battle position",
    (): Rule[] => [
      { effect: "CANNOT_ATTACK" },
      { effect: "CANNOT_CHANGE_POSITION" },
    ],
  ],
  ...["cannot declare an attack", "cannot declare attacks"].map(
    (words): Pattern => [words, (): Rule[] => [{ effect: "CANNOT_ATTACK_ANNOUNCE" }]],
  ),
  ["must attack , if able", (): Rule[] => [{ effect: "MUST_ATTACK" }]],
  ["must attack if able", (): Rule[] => [{ effect: "MUST_ATTACK" }]],
  [
    "can make a second attack during each Battle Phase",
    (): Rule[] => [{ effect: "EXTRA_ATTACK", value: 1 }],
  ],
  // One more attack, only on monsters (EFFECT_EXTRA_ATTACK_MONSTER: not a direct attack)
  [
    "can make a second attack on monsters during each Battle Phase",
    (): Rule[] => [{ effect: "EXTRA_ATTACK_MONSTER", value: 1 }],
  ],
  // up to 3 attacks: 2 more than the one each monster has
  [
    "can make up to {n:number} attacks on monsters during each Battle Phase",
    ({ n }): Rule[] => [{ effect: "EXTRA_ATTACK_MONSTER", value: n - 1 }],
  ],
  // K9-X "Werewolf": can attack up to the number of materials attached to it (materials - 1 extra attacks)
  [
    "can attack a number of times each Battle Phase , up to the number of materials attached to it",
    (): Rule[] => [
      {
        effect: "EXTRA_ATTACK",
        value: { value: { subtract: [{ number: "MATERIALS", of: THIS }, 1] } },
      },
    ],
  ],
  // Alba-Lenatus: can attack monsters up to the number of materials used for its Summon (materials - 1 extra attacks on monsters)
  [
    "can attack monsters a number of times each Battle Phase , up to the number of materials used for it",
    (): Rule[] => [
      {
        effect: "EXTRA_ATTACK_MONSTER",
        value: { value: { subtract: [{ countOf: { cards: { who: "SUMMON_MATERIALS", of: THIS } } }, 1] } },
      },
    ],
  ],
  ...[
    "can attack all monsters your opponent controls once each",
    "can attack all monsters your opponent controls , once each",
    "can attack all your opponent's monsters , once each",
  ].map(
    (words): Pattern => [
      words,
      (): Rule[] => [{ effect: "ATTACK_ALL", value: 1 }],
    ],
  ),
  ["cannot be targeted for attacks", (): Rule[] => [NOT_ATTACKED]],
  [
    "cannot be targeted for attacks , but does not prevent your opponent from attacking you directly",
    (): Rule[] => [{ effect: "IGNORE_BATTLE_TARGET", value: 1 }],
  ],
  // They can't select any battle target but that one, and an attack directly isn't an attack on it either
  [
    "cannot attack , except to attack that monster",
    (): Rule[] => [
      {
        effect: "CANNOT_SELECT_BATTLE_TARGET",
        value: { none: [{ among: [BACK] }] },
      },
      { effect: "CANNOT_DIRECT_ATTACK", value: 1 },
    ],
  ],
  // They can only attack the monsters with the highest/lowest ATK/DEF (face-up, as face-down monsters show none),
  // and cannot attack directly (Rock of the Vanquisher: c28168628.lua)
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
    ).map(([stat, by]): Pattern => [
      `can only target {x:cardPhrase} {at:fromOrInPlaces} with the ${ext} ${stat} ( their choice , if tied ) for attacks`,
      ({ x, at }): Rule[] | undefined => {
        const target = fieldAffected(x, at);
        if (!target || typeof target.to !== "object" || !("places" in target.to)) return undefined;
        const group: CardRef = {
          who,
          of: {
            all: {
              from: target.to.places,
              card: both(target.cards ?? {}, { states: ["FACEUP"] }),
            },
          },
          by,
        };
        return [
          {
            effect: "CANNOT_SELECT_BATTLE_TARGET",
            value: { none: [{ among: [group] }] },
          },
          { effect: "CANNOT_DIRECT_ATTACK", value: 1 },
        ];
      },
    ]),
  ),
  // Cannot be used as material for the Xyz/Synchro/Fusion/Link Summon of a matching monster (K9-66a Jokul, K9-66b Lantern)
  [
    "cannot be used as material for the {f:frame} Summon of {s:quantifiedCards}",
    ({ f, s }): Rule[] | undefined =>
      s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
        ? undefined
        : [{ effect: `CANNOT_BE_${f}_MATERIAL`, value: withoutMonster(s.noun.card) }],
  ],
  // Cannot be used as material for a(n) Fusion, Synchro, Xyz, or Link Summon (Junora the Power Patron of Tuning, Angelechy Seneschal)
  ...["a", "an"].map(
    (art): Pattern => [
      `cannot be used as material for ${art} {f:frames} Summon`,
      ({ f }): Rule[] =>
        (f as string[]).map((frame) => ({ effect: `CANNOT_BE_${frame}_MATERIAL`, value: 1 })),
    ],
  ),
  // Cannot be used as Fusion/Synchro/Xyz/Link Material (Sylvan Dancepione: "but they cannot be used as Link Material")
  [
    "cannot be used as {f:frames} Material",
    ({ f }): Rule[] =>
      (f as string[]).map((frame) => ({ effect: `CANNOT_BE_${frame}_MATERIAL`, value: 1 })),
  ],
];

/** The plural of a predicate, for a subject of several cards ("monsters you control gain 500 ATK"): its first word's. */
const PLURAL: Record<string, string> = {
  becomes: "become",
  gains: "gain",
  loses: "lose",
  is: "are",
};
const plural = ([pattern, meaning]: Pattern): Pattern => {
  const [first, ...rest] = pattern.split(" ");
  return [[PLURAL[first] ?? first, ...rest].join(" "), meaning];
};

/** Plural subjects without "all {x} {at}" so trailing-duration rules never overlap moved+duration in moves.ts. */
const PLURAL_SUBJECT_BASE: Pattern[] = [
  ["{x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => fieldAffected(x, at)],
  // What they are, after where they are ("monsters your opponent controls with 1700 or less original ATK")
  [
    "{x:cardPhrase} {at:fromOrInPlaces} {m:cardPostMods}",
    ({ x, at, m }) => fieldAffected({ ...x, card: both(x.card, m) }, at),
  ],
  // "All face-up monsters ..." with no explicit place: face-up monsters on either field (Maple Maiden)
  [
    "all face-up {x:cardPhrase}",
    ({ x }) =>
      x.monster ? fieldAffected({ ...x, card: both(x.card, { states: ["FACEUP"] }) }, FIELD("BOTH")) : undefined,
  ],
  // Monsters on either field except a named card ("Monsters, except "The Winged Dragon of Ra", ...": The True Sun God)
  [
    "{x:cardPhrase} , except {n:cardName} ,",
    ({ x, n }) =>
      x.monster ? affected({ ...x, card: both(x.card, { none: [{ names: n }] }) }, FIELD("BOTH")) : undefined,
  ],
  [
    "{x:cardPhrase} you control whose original Level is {n:number}",
    ({ x, n }) =>
      affected(
        {
          ...x,
          card: both(x.card, { numbers: { ORIGINAL_LEVEL: { is: [n] } } }),
        },
        FIELD("OWN"),
      ),
  ],
  [
    "{x:cardPhrase} you control with {a:archetype} in their original names",
    ({ x, a }) =>
      affected(
        { ...x, card: both(x.card, { originalArchetypes: a }) },
        FIELD("OWN"),
      ),
  ],
  ["your {x:cardPhrase}", ({ x }) => affected(x, FIELD("OWN"))],
  ["your opponent's {x:cardPhrase}", ({ x }) => affected(x, FIELD("OPPONENT"))],
  // A Link Monster's: wherever its arrows point, on either field
  ["{x:cardPhrase} this card points to", ({ x }) => affected(x, POINTED_TO)],
  [
    "the monster in your center Main Monster Zone",
    () => affected({ card: center(), monster: true }, FIELD("OWN")),
  ],
];

const RULE_BASE: Pattern[] = [
    [
      "cards cannot be added from either player's Main Deck to the hand",
      (): Applied[] => [
        {
          effect: "CANNOT_TO_HAND",
          to: { players: "BOTH" },
          cards: { places: ["DECK"] },
        },
        { effect: "CANNOT_DRAW", to: { players: "BOTH" } },
      ],
    ],
    [
      "cards cannot be added from the Main Deck to your opponent's hand except by drawing them",
      (): Applied[] => [
        {
          effect: "CANNOT_TO_HAND",
          to: { players: "OPPONENT" },
          cards: { places: ["DECK"] },
        },
      ],
    ],
    // Damage a player takes, halved or doubled: all of it (Pot of Prosperity's "any damage your opponent takes is halved"),
    // or the battle damage of this card's battles (Garura, Wings of Resonant Life). How a halving rounds is the rules'
    // (fractions-round-up), as a writer applies HALF_DAMAGE.
    ...DAMAGE_FACTORS.flatMap(([word, value]) => [
      [
        `any battle damage this card inflicts to your opponent is ${word}`,
        (): Applied[] => [
          {
            effect: "CHANGE_BATTLE_DAMAGE",
            to: "THIS_CARD",
            value,
            requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
          },
        ],
      ] as Pattern,
      ...["inflicts", "inflict"].flatMap((verb): Pattern[] => [
        [
          `any battle damage {a:pluralSubject} ${verb} to your opponent is ${word}`,
          ({ a }): Applied[] =>
            onCards(a, [
              {
                effect: "CHANGE_BATTLE_DAMAGE",
                value,
                requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
              },
            ]),
        ],
        [
          `any battle damage {a:pluralSubject} , except {n:cardNames} , ${verb} to your opponent is ${word}`,
          ({ a, n }): Applied[] =>
            onCards(
              { ...a, cards: both(a.cards ?? {}, { none: [{ names: n }] }) },
              [
                {
                  effect: "CHANGE_BATTLE_DAMAGE",
                  value,
                  requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
                },
              ],
            ),
        ],
      ]),
      ...DAMAGE_TAKERS.flatMap(([takes, players]): Pattern[] => [
        [
          `any damage ${takes} is ${word}`,
          (): Applied[] => [{ effect: "CHANGE_DAMAGE", to: { players }, value }],
        ],
        [
          `any battle damage ${takes} from battles involving this card is ${word}`,
          (): Applied[] => [
            {
              effect: "CHANGE_BATTLE_DAMAGE",
              to: "THIS_CARD",
              value,
              requires: [{ player: { which: "EVENT", is: players } }],
            },
          ],
        ],
      ]),
    ]),
    // Reflect battle damage (Saint Azamina: "Your opponent takes any battle damage you would have taken.")
    [
      "your opponent takes any battle damage you would have taken",
      (): Applied[] => [{ effect: "REFLECT_BATTLE_DAMAGE", to: { players: "OWN" } }],
    ],
    // Player takes no damage at all (Evilswarm Exciton Knight: "your opponent takes no damage")
    ...(
      [
        ["your opponent takes no damage", "OPPONENT"],
        ["you take no damage", "OWN"],
        ["neither player takes any damage", "BOTH"],
      ] as const
    ).map(([words, players]): Pattern => [
      words,
      (): Applied[] => [
        { effect: "CHANGE_DAMAGE", to: { players }, value: 0 },
        { effect: "NO_EFFECT_DAMAGE", to: { players }, value: 0 },
      ],
    ]),
    // Number 76: Harmonizer Gradielle: Attribute also treated as each attached material's Attribute
    [
      "this card's Attribute is also treated as each of its attached materials' Attributes",
      (): Applied[] => [
        {
          effect: "ADD_ATTRIBUTE",
          to: "THIS_CARD",
          value: { value: { attribute: { who: "MATERIALS_OF", of: THIS } } },
        },
      ],
    ],
    // Its player's normal draw, more cards than 1 (EFFECT_DRAW_COUNT): Knightmare Unicorn's "for your normal draw in your
    // Draw Phase, draw 1 card for each different card name among those co-linked "Knightmare" monsters, instead of drawing
    // just 1 card", those on the field the sentence named before
    [
      "for your normal draw in your Draw Phase , draw 1 card for each different card name among those {x:cardPhrase} , instead of drawing just 1 card",
      ({ x }): Applied[] => {
        const { from, card } = pickOf("ALL", x, FIELD("BOTH"));
        return [
          {
            effect: "DRAW_COUNT",
            to: { players: "OWN" },
            value: { value: { countOf: { different: { cards: { all: { from, card } }, by: "NAME" } } } },
          },
        ];
      },
    ],
    // Every card in places: the effect reaches them there, the ones that come later too
    // Negated universal protection ("no "Junk Warrior" you control can be destroyed by your opponent's card effects": Starjunk Synchron)
    [
      "no {a:pluralSubject} can be destroyed by {e:effectSourceFilter}",
      ({ a, e }) => onCards(a, [proofAgainst("INDESTRUCTABLE_EFFECT", e)]),
    ],
    // Monsters of the Type this card's activation declared (DECLARE): only monsters on the field declare attacks, so the
    // words need no place for these to be those on either field
    [
      "{x:cardNoun} of that Type cannot declare attacks",
      ({ x }): Applied[] | undefined =>
        x.monster
          ? onCards(affected({ ...x, card: both(x.card, { races: ["DECLARED"] }) }, FIELD("BOTH")), [
              { effect: "CANNOT_ATTACK_ANNOUNCE" },
            ])
          : undefined,
    ],
    // More rules on the same cards after ", also", which name them by a pronoun (Kewl Tune Loudness War's "Other Tuners you
    // control cannot be destroyed by card effects, also your opponent cannot target them with card effects")
    ["{a:pluralSubject} {p:predicates} , also {q:sameCardsRules}", ({ a, p, q }) => onCards(a, [...p, ...q])],
    [
      "your opponent cannot target {a:pluralSubject} with card effects",
      ({ a }) => onCards(a, [OPPONENT_TARGET_PROOF]),
    ],
    [
      "your opponent cannot target {a:pluralSubject} with card effects , also {q:sameCardsRules}",
      ({ a, q }) => onCards(a, [OPPONENT_TARGET_PROOF, ...q]),
    ],
    ["each {a:singularAffectedSubject} {p:predicate}", ({ a, p }) => onCards(a, p)],
    ["each {a:singularAffectedSubject} , {p:predicate}", ({ a, p }) => onCards(a, p)],
    [
      "the original ATK of {a:pluralSubject} become tripled",
      ({ a }): Applied[] => [
        {
          effect: "SET_BASE_ATTACK",
          ...a,
          value: {
            value: {
              multiply: [
                { number: "BASE_ATTACK", of: { who: "AFFECTED_CARD" } },
                3,
              ],
            },
          },
        },
      ],
    ],
    // Original ATK and DEF swapped (Maliss <Q> Red Ransom's EFFECT_SWAP_BASE_AD)
    [
      "the original ATK and DEF of {a:pluralSubject} are switched",
      ({ a }): Applied[] => onCards(a, [{ effect: "SWAP_BASE_AD" }]),
    ],
    // Attack target restriction: opponent's monsters cannot direct attack or choose any target other than matching face-up monsters (Maliss in Underground)
    [
      "your opponent's monsters can only target {x:cardPhrase} for attacks",
      ({ x }): Applied[] =>
        onCards(affected(MONSTERS, FIELD("OPPONENT")), [
          {
            effect: "CANNOT_SELECT_BATTLE_TARGET",
            value: { none: [both(withoutMonster(x.card), { states: ["FACEUP"] })] },
          },
          { effect: "CANNOT_DIRECT_ATTACK", value: 1 },
        ]),
    ],
    ...[
      "your opponent's monsters cannot target monsters for attacks , except this one",
      "your opponent's monsters cannot attack any monsters , except this one",
    ].map(
      (words): Pattern => [
        words,
        (): Applied[] =>
          onCards(affected(MONSTERS, FIELD("OPPONENT")), [
            { effect: "CANNOT_SELECT_BATTLE_TARGET", value: { states: ["NOT_SELF"] } },
          ]),
      ],
    ),
    [
      "your opponent's monsters cannot target this card for attacks",
      (): Applied[] => onCards({ to: "THIS_CARD" }, [NOT_ATTACKED]),
    ],
    [
      "your opponent cannot target this card for attacks or by card effects",
      (): Applied[] => onCards({ to: "THIS_CARD" }, [NOT_ATTACKED, OPPONENT_TARGET_PROOF]),
    ],
    // Monsters cannot attack the turn they are Special Summoned (The True Sun God: STATUS_SPSUMMON_TURN)
    [
      "{a:pluralSubject} cannot attack the turn they are Special Summoned",
      ({ a }): Applied[] => [
        {
          effect: "CANNOT_ATTACK",
          ...a,
          cards: both(a.cards ?? {}, { statuses: ["SPSUMMON_TURN"] }),
        },
      ],
    ],
    // GY redirect for any matching card sent to a player's GY (Invoked Oceanus, Masked HERO Dark Law, Dimensional Fissure)
    ...(
      [
        ["your opponent's", { opponent: ["ONFIELD", "HAND", "DECK", "EXTRA", "OVERLAY"] as Place[] }],
        ["your", { own: ["ONFIELD", "HAND", "DECK", "EXTRA", "OVERLAY"] as Place[] }],
        ["the", { own: ["ONFIELD", "HAND", "DECK", "EXTRA", "OVERLAY"] as Place[], opponent: ["ONFIELD", "HAND", "DECK", "EXTRA", "OVERLAY"] as Place[] }],
      ] as const
    ).map(
      ([whose, places]): Pattern => [
        `any {x:cardNoun} sent to ${whose} GY is banished instead`,
        ({ x }): Applied[] => [
          {
            effect: "TO_GRAVE_REDIRECT",
            to: { places },
            ...(Object.keys(x.card).length ? { cards: x.card } : {}),
            value: "LOCATION_REMOVED",
          },
        ],
      ],
    ),
    // Battle destruction redirect: monsters destroyed by battle with matching monsters are banished (Maliss <P> Chessy Cat's EFFECT_BATTLE_DESTROY_REDIRECT)
    [
      "any monster destroyed by battle with {a:singularAffectedSubject} is banished",
      ({ a }): Applied[] => onCards(a, [{ effect: "BATTLE_DESTROY_REDIRECT", value: "LOCATION_REMOVED" }]),
    ],
    // Same-Attribute cost-banish lock (Accesscode Talker: "you cannot banish monsters with that same Attribute to
    // activate this effect of {name}"): EFFECT_CANNOT_REMOVE on OWN player for monsters matching the banished monster's
    // Attribute when paying REASON_COST for an activated effect of that card name.
    [
      "you cannot banish monsters with that same Attribute to activate this effect of {c:cardName}",
      ({ c }): Applied[] => [
        {
          effect: "CANNOT_REMOVE",
          to: { players: "OWN" },
          cards: {
            types: ["MONSTER"],
            none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: { moved: "BANISH" } }] }],
          },
          requires: [
            { reasons: ["COST"] },
            { effect: { activated: true, card: { names: c } } },
          ],
        },
      ],
    ],
    // Same-Attribute choice lock (Trirealm Rift Judgment: "you cannot choose the same Attribute again with this effect
    // of {name}"): declarative CANNOT_CHOOSE on OWN player for cards matching the chosen/referenced card's Attribute
    // when using this effect of that card name.
    [
      "you cannot choose the same Attribute again with this effect of {c:cardName}",
      ({ c }): Applied[] => [
        {
          effect: "CANNOT_CHOOSE",
          to: { players: "OWN" },
          cards: {
            none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: BACK }] }],
          },
          requires: [{ effect: { activated: true, card: { names: c } } }],
        },
      ],
    ],
    // Same-name placement lock (The Stars of Raise Moon: "you cannot place another card with the same name with this
    // effect of {name}"): declarative CANNOT_PLACE on OWN player for cards matching the placed card's name when using
    // this effect of that card name.
    [
      "you cannot place another card with the same name with this effect of {c:cardName}",
      ({ c }): Applied[] => [
        {
          effect: "CANNOT_PLACE",
          to: { players: "OWN" },
          cards: {
            none: [{ relations: [{ property: "NAME", differsFrom: BACK }] }],
          },
          requires: [{ effect: { activated: true, card: { names: c } } }],
        },
      ],
    ],
    // Phase skips (Trirealm Rift Darkness: "Skip both players' Draw Phases." / "Skip the Draw Phase.")
    ...(
      [
        ["Skip both players' Draw Phases", "BOTH"],
        ["Skip the Draw Phase", "BOTH"],
        ["Skip your opponent's Draw Phase", "OPPONENT"],
        ["Skip your Draw Phase", "OWN"],
      ] as [string, Side][]
    ).map(([words, players]): Pattern => [
      words,
      (): Applied[] => [{ effect: "SKIP_DP", to: { players } }],
    ]),
    // Not destroyed the first times: cards in places (one card that bears it is `applied`)
    ...firstTimes((s) => !s.single),
    ...battleDamage("{a:pluralSubject}"),
    [
      "you take no damage",
      (): Applied[] => [
        { effect: "CHANGE_DAMAGE", to: { players: "OWN" }, value: 0 },
        { effect: "NO_EFFECT_DAMAGE", to: { players: "OWN" }, value: 0 },
      ],
    ],
    // The same as \"cannot be targeted by your opponent's card effects\", said of the opponent, or of both players with
    // the effects it names ("Neither player can target this card with monster effects": Borreload Dragon)
    ...(
      [
        ["your opponent cannot", "OPPONENT"],
        ["neither player can", undefined],
      ] as const
    ).flatMap(([who, player]) => {
      const proof = (e: { player?: string }): Rule => {
        if (player && e.player) throw new NoReading("two players whose effects can't target");
        return proofAgainst("CANNOT_BE_EFFECT_TARGET", player ? { ...e, player } : e);
      };
      return [
        [`${who} target {b:singleSubject} with {e:effectSourceFilter}`, ({ b, e }) => onCards(b, [proof(e)])],
        [`${who} target {a:pluralSubject} with {e:effectSourceFilter}`, ({ a, e }) => onCards(a, [proof(e)])],
        // This card, and other cards too (Mudragon of the Swamp's "this card, or monsters on the field with the same
        // Attribute as this card"; Saint Azamina's "cards in their field, GY, or banishment, or this card on the field")
        ...["{b:singleSubject}", "this card on the field"].flatMap((single): Pattern[] => [
          [
            `${who} target ${single} , or {a:pluralSubject} , with {e:effectSourceFilter}`,
            ({ a, b, e }) => [...onCards(b ?? { to: "THIS_CARD" }, [proof(e)]), ...onCards(a, [proof(e)])],
          ],
          [
            `${who} target {a:pluralSubject} , or ${single} , with {e:effectSourceFilter}`,
            ({ a, b, e }) => [...onCards(a, [proof(e)]), ...onCards(b ?? { to: "THIS_CARD" }, [proof(e)])],
          ],
        ]),
      ] as Pattern[];
    }),
    // A Normal Summon more: only one such effect applies a turn, which "(you can only gain this effect once per turn)"
    // reminds (Konami's FAQ of JJ "Kewl Tune"), so the reminder says nothing more
    [
      "you can Normal Summon {s:quantifiedCards} {t:extraNormalSummonTail}",
      ({ s }) => extraNormalSummon(s),
    ],
    // Levels changed, as ATK is gained or lost
    ...(
      [
        ["increased", 1],
        ["decreased", -1],
      ] as const
    ).map(
      ([words, sign]): Pattern => [
        `the Levels of {a:pluralSubject} are ${words} by {n:number}`,
        ({ a, n }): Applied[] =>
          onCards(a, [{ effect: "UPDATE_LEVEL", value: sign * n }]),
      ],
    ),
    // Cards its player can activate from the hand. "During either player's turn" says no more: a Trap from the hand can be
    // activated in either, and a Quick-Play Spell in its player's own turn anyway (the "Magical Musket" monsters' scripts
    // give the same two effects); "during your opponent's turn" is all a Quick-Play Spell needs (Runick Fountain's)
    ["you can activate {h:handActivateRule} from your hand", ({ h }) => h],
    ["during either player's turn , you can activate {h:handActivateRule} from your hand", ({ h }) => h],
    [
      "you can activate {h:handActivateRule} from your hand during your opponent's turn",
      ({ h }: { h: Applied[] }) => (h.every((applied) => applied.effect === QP_FROM_HAND) ? h : undefined),
    ],
    // Monster effect activation cap per turn (Invoked Caliga, Angelechy Shatranga)
    ...(
      [
        ["each player", ["OWN", "OPPONENT"]],
        ["your opponent", ["OPPONENT"]],
        ["you", ["OWN"]],
      ] as const
    ).flatMap(([who, players]) =>
      ["", " up to"].flatMap((upTo) =>
        ["effect", "effects"].map(
          (word): Pattern => [
            `${who} can only attempt to activate${upTo} {n:number} monster ${word} per turn`,
            ({ n }): Applied[] =>
              players.map((player) => ({
                effect: "CANNOT_ACTIVATE",
                to: { players: player },
                requires: [
                  { effect: { types: ["MONSTER"] } },
                  { compare: { value: { activations: { player, types: ["MONSTER"] } }, is: "AT_LEAST", to: n } },
                ],
              })),
          ],
        ),
      ),
    ),
    // Per-Chain activation cap (Angelechy Castellan: "each player can only activate 1 card or effect per Chain")
    ...(
      [
        ["each player", ["OWN", "OPPONENT"]],
        ["your opponent", ["OPPONENT"]],
        ["you", ["OWN"]],
      ] as const
    ).flatMap(([who, players]) =>
      ["card or effect", "cards or effects"].map(
        (what): Pattern => [
          `${who} can only activate {n:number} ${what} per Chain`,
          ({ n }): Applied[] =>
            players.map((player) => ({
              effect: "CANNOT_ACTIVATE",
              to: { players: player },
              requires: [
                { compare: { value: { activations: { player, inChain: true } }, is: "AT_LEAST", to: n } },
              ],
            })),
        ],
      ),
    ),
    // Opponent Special Summon zone selection (Angelechy Endgame Problem)
    [
      "when your opponent would Special Summon a monster ( s ) , you choose the zone ( s ) to place it",
      (): Applied[] => [{ effect: "OPPO_SELECT_SPSUMMON_ZONE", to: { players: "OPPONENT" } }],
    ],
    // Attack-type restriction ("you can only attack with "Amazoness" monsters": Amazoness War Chief)
    [
      "you can only attack with {x:cardPhrase}",
      ({ x }): Applied[] | undefined =>
        x.monster ? attackLock("OWN", withoutMonster(x.card)) : undefined,
    ],
    // Each player can only attack with 1 monster during each Battle Phase (Invoked Caliga):
    // once a player's monster has declared an attack, no other monster (ATTACKS_DECLARED == 0) of theirs can declare one
    [
      "each player can only attack with 1 monster during each Battle Phase",
      (): Applied[] =>
        (["OWN", "OPPONENT"] as const).map((side) => ({
          effect: "CANNOT_ATTACK_ANNOUNCE",
          to: { places: side === "OWN" ? { own: ["MZONE"] } : { opponent: ["MZONE"] } },
          cards: { numbers: { ATTACKS_DECLARED: { is: [0] } } },
          requires: [
            {
              atLeast: 1,
              of: {
                cards: {
                  happened: { events: ["ATTACK_ANNOUNCE"], card: { controller: side } },
                },
              },
            },
          ],
        })),
    ],
    // A lock on players, and what it spares
    ["{l:lock}", ({ l }) => l],
    ["{l:lock} , {x:lockExcept}", ({ l, x }) => excepting(l, x)],
];

export const RULES: Grammar = {
  /** What an effect on a player applies; a continuous effect can apply it too. */
  rule: [
    ["{a:pluralSubject} {p:predicates}", ({ a, p }) => onCards(a, p)],
    ...RULE_BASE,
  ],
  /** Rules that can precede a trailing player duration without overlapping "all ... <duration>" GIVE_EFFECT moves. */
  ruleTrailing: [
    ["{a:ruleNonAllSubject} {p:predicates}", ({ a, p }) => onCards(a, p)],
    ...RULE_BASE,
  ],
  /**
   * What a lock on players forbids, before what it spares (`lockExcept`): Summons (Special or Pendulum Summons of some
   * monsters, from some places; Tribute Summons), activations, using monsters as material, or declaring attacks. `rule`
   * reads it alone or with its exception ("you cannot Special Summon, except Tuners"), and moves.ts with how long it
   * lasts between the two ("You cannot Special Summon for the rest of this turn after this card resolves, except
   * Tuners"; "You cannot activate monster effects for the rest of this turn after this card resolves, except Cyberse
   * monsters").
   */
  lock: [
    ...summonLocks(),
    ...LOCKED_PLAYERS.flatMap(([who, players]): Pattern[] => [
      [
        `${who} activate {a:lockedActivations}`,
        ({ a }: { a: Condition[] }): Applied[] => [
          { effect: "CANNOT_ACTIVATE", to: { players }, ...(a.length ? { requires: a } : {}) },
        ],
      ],
      ...["the effect of", "the effects of"].flatMap((words): Pattern[] => [
        [`${who} activate ${words} {x:cardPhrase}`, ({ x }): Applied[] => [cannotActivate(players, x)]],
        // Those the locked player controls (Secreterion Dragon's "your opponent cannot activate the effects of Special
        // Summoned Dragon or Spellcaster monsters they control": EFFECT_CANNOT_TRIGGER on their Monster Zone)
        ...(players === "BOTH"
          ? []
          : [
              [
                `${who} activate ${words} {x:cardPhrase} ${players === "OWN" ? "you" : "they"} control`,
                ({ x }: { x: Noun }): Applied[] => [
                  cannotActivate(players, {
                    ...x,
                    card: both(x.card, { places: x.monster ? ["MZONE"] : ["ONFIELD"], controller: players }),
                  }),
                ],
              ] as Pattern,
              [
                `${who} activate ${words} {x:cardPhrase} in ${players === "OWN" ? "your" : "their"} {l:placeList}`,
                ({ x, l }: { x: Noun; l: Pick<Where, "places" | "faceUp"> }): Applied[] => [
                  {
                    effect: "CANNOT_ACTIVATE",
                    to: { players },
                    requires: [
                      {
                        effect: {
                          ...(x.monster ? { types: ["MONSTER"] } : {}),
                          card: both(withoutMonster(x.card), { places: l.places, controller: players }),
                        },
                      },
                    ],
                  },
                ],
              ] as Pattern,
              [
                `${who} activate ${words} {x:cardPhrase} in ${players === "OWN" ? "your" : "their"} {l:placeList} {m:cardPostMod}`,
                ({ x, l, m }: { x: Noun; l: Pick<Where, "places" | "faceUp">; m: CardFilter }): Applied[] => [
                  {
                    effect: "CANNOT_ACTIVATE",
                    to: { players },
                    requires: [
                      {
                        effect: {
                          ...(x.monster ? { types: ["MONSTER"] } : {}),
                          card: both(both(withoutMonster(x.card), { places: l.places, controller: players }), m),
                        },
                      },
                    ],
                  },
                ],
              ] as Pattern,
            ]),
        [
          `${who} activate ${words} {x:cardPhrase} on the field`,
          ({ x }): Applied[] => [
            {
              effect: "CANNOT_ACTIVATE",
              to: { players },
              requires: [
                {
                  effect: {
                    ...(x.monster ? { types: ["MONSTER"] } : {}),
                    card: both(withoutMonster(x.card), { places: x.monster ? ["MZONE"] : ["ONFIELD"] }),
                  },
                },
              ],
            },
          ],
        ],
        [
          `${who} activate ${words} {x:cardPhrase} on the field {m:cardPostMod}`,
          ({ x, m }): Applied[] => [
            {
              effect: "CANNOT_ACTIVATE",
              to: { players },
              requires: [
                {
                  effect: {
                    ...(x.monster ? { types: ["MONSTER"] } : {}),
                    card: both(both(withoutMonster(x.card), { places: x.monster ? ["MZONE"] : ["ONFIELD"] }), m),
                  },
                },
              ],
            },
          ],
        ],
        [
          `${who} activate ${words} {x:cardPhrase} in the {l:placeList}`,
          ({ x, l }): Applied[] => [
            {
              effect: "CANNOT_ACTIVATE",
              to: { players },
              requires: [
                {
                  effect: {
                    ...(x.monster ? { types: ["MONSTER"] } : {}),
                    card: both(withoutMonster(x.card), { places: l.places }),
                  },
                },
              ],
            },
          ],
        ],
        [
          `${who} activate ${words} {x:cardPhrase} in the {l:placeList} {m:cardPostMod}`,
          ({ x, l, m }): Applied[] => [
            {
              effect: "CANNOT_ACTIVATE",
              to: { players },
              requires: [
                {
                  effect: {
                    ...(x.monster ? { types: ["MONSTER"] } : {}),
                    card: both(both(withoutMonster(x.card), { places: l.places }), m),
                  },
                },
              ],
            },
          ],
        ],
      ]),
    ]),
    ...LOCKED_PLAYERS.map(([who, players]): Pattern => [
      `${who} declare attacks`,
      (): Applied[] =>
        players === "OPPONENT"
          ? [
              {
                effect: "CANNOT_ATTACK_ANNOUNCE",
                to: holds("a-lock-on-players-binds-unaffected-monsters")
                  ? { players: "OPPONENT" }
                  : { places: { opponent: ["MZONE"] } },
              },
            ]
          : attackLock(players),
    ]),
    // A draw by a card effect, not the normal draw (Pot of Extravagance, Pot of Prosperity)
    ...LOCKED_PLAYERS.flatMap(([who, players]) =>
      ["draw cards by card effects", "draw any cards by card effects"].map(
        (words): Pattern => [
          `${who} ${words}`,
          (): Applied[] => [{ effect: "CANNOT_DRAW", to: { players }, requires: [{ reasons: ["EFFECT"] }] }],
        ],
      ),
    ),
    // Adding cards from the Deck to the hand (with "except by drawing them" stripping CANNOT_DRAW via excepting)
    ...LOCKED_PLAYERS.flatMap(([who, players]) =>
      (players === "OWN"
        ? [
            "the Deck to the hand",
            "the Main Deck to the hand",
            "the Main Deck to your hand",
            "your Main Deck to your hand",
            "the Deck to your hand",
          ]
        : [
            "the Deck to the hand",
            "the Main Deck to the hand",
            "the Main Deck to their hand",
            "their Main Deck to their hand",
            "their Deck to their hand",
          ]
      ).map((fromTo): Pattern => [
        `${who} add cards from ${fromTo}`,
        (): Applied[] => [
          { effect: "CANNOT_TO_HAND", to: { players }, cards: { places: ["DECK"] } },
          { effect: "CANNOT_DRAW", to: { players } },
        ],
      ]),
    ),
    ...LOCKED_PLAYERS.map(([who, players]): Pattern => [
      `${who} Tribute Summon`,
      (): Applied[] => [
        { effect: "CANNOT_SUMMON", to: { players }, requires: [{ summonType: ["ADVANCE"] }] },
        ...(holds("a-tribute-set-is-a-tribute-summon")
          ? [{ effect: "CANNOT_MSET", to: { players }, requires: [{ summonType: ["ADVANCE"] }] }]
          : []),
      ],
    ]),
    ...["you cannot Normal or Special Summon monsters", "you cannot Normal or Special Summon"].map(
      (words): Pattern => [
        words,
        (): Applied[] => [
          { effect: "CANNOT_SUMMON", to: { players: "OWN" } },
          { effect: "CANNOT_SPECIAL_SUMMON", to: { players: "OWN" } },
        ],
      ],
    ),
    // What its player can't use as material (an effect given to the player, not the cards)
    [
      "you cannot use monsters as material for a {f:frames} Summon",
      ({ f }): Applied[] =>
        (f as string[]).map((frame) => ({ effect: `CANNOT_BE_${frame}_MATERIAL`, to: { players: "OWN" } })),
    ],
  ],
  /** What a lock still lets its player do, after "except": with cards that match, or attack with monsters that match. */
  lockExcept: [
    ["except {e:lockExceptions}", ({ e }): Excepted => ({ card: e })],
    ["except with {x:cardNoun}", ({ x }): Excepted => ({ card: withoutMonster(x.card), with: true })],
    ["except in face-down Defense Position", (): Excepted => ({ position: ["FACEDOWN_DEFENSE"] })],
    ["except by drawing them", (): Excepted => ({ byDrawing: true })],
  ],
  /**
   * What a lock stops its players activating: anything ("cards or effects"), or a Spell's or Trap's activation as a card
   * ("Spell/Trap Cards", the scripts' re:IsHasType(EFFECT_TYPE_ACTIVATE)), or monster effects.
   */
  lockedActivations: (
    [
      ["cards or effects", []],
      ...["Spell / Trap Cards", "any Spell / Trap Cards", "any Spell / Trap"].map(
        (words): [string, Condition[]] => [words, [CARD_ACTIVATION]],
      ),
      ["Spell Cards", [{ effect: { effectTypes: ["ACTIVATE"], types: ["SPELL"] } }]],
      ["Trap Cards", [{ effect: { effectTypes: ["ACTIVATE"], types: ["TRAP"] } }]],
      ["monster effects", [MONSTER_EFFECT]],
      ["Spell / Trap Cards and monster effects", [{ any: [CARD_ACTIVATION, MONSTER_EFFECT] }]],
    ] as [string, Condition[]][]
  )
    .map(([words, requires]): Pattern => [words, () => requires])
    .concat([
      // Monster effects activated in specific places (Illusion of the Winter Raven Witch: "monster effects in the hand or GY")
      [
        "monster effects in the {l:placeList}",
        ({ l }): Condition[] => [{ effect: { types: ["MONSTER"], card: { places: l.places } } }],
      ],
      // Non-archetype cards or effects (Trirealm Rift: "you cannot activate non-"Trirealm Rift" cards or effects")
      [
        "non - {a:archetypes} cards or effects",
        ({ a }): Condition[] => [{ effect: { card: { none: [{ archetypes: a }] } } }],
      ],
      // A card of a name, activated as a card (Pot of Sloth's "you cannot activate "Pot of Sloth"")
      ["{x:cardName}", ({ x }): Condition[] => [{ effect: { effectTypes: ["ACTIVATE"], card: { names: x } } }]],
    ]),
  /** Rules on the cards the rule before named, by a pronoun: "they" and a predicate, or the same as "cannot be targeted by your opponent's card effects". */
  sameCardsRules: [
    ["they {p:predicates}", ({ p }) => p],
    ["those cards {p:predicates}", ({ p }) => p],
    ["those monsters {p:predicates}", ({ p }) => p],
    ["your opponent cannot target them with card effects", (): Rule[] => [OPPONENT_TARGET_PROOF]],
  ],
  /** "in addition to your Normal Summon/Set", and when, and the reminder that only one such effect applies a turn. */
  extraNormalSummonTail: [
    ...["", ", ", "during your Main Phase each turn , "].flatMap(
      (when): Pattern[] =>
        ["", " ( you can only gain this effect once per turn )"].map(
          (reminder): Pattern => [
            `${when}in addition to your Normal Summon / Set${reminder}`,
            () => true,
          ],
        ),
    ),
  ],
  /** What a lock says can't be Special Summoned: monsters of a kind, from places. */
  lockedSpecialSummons: [
    ["{x:cardPhrase}", ({ x }): CardFilter => withoutMonster(x.card)],
    ["from the {l:placeList}", ({ l }): CardFilter => ({ places: l.places })],
    [
      "{x:cardPhrase} from the {l:placeList}",
      ({ x, l }): CardFilter => both(withoutMonster(x.card), { places: l.places }),
    ],
  ],
  /** One thing a lock still lets be done, after "except": with monsters (cards) of a kind, or from places. */
  lockException: [
    ["{x:cardPhrase}", ({ x }): CardFilter => withoutMonster(x.card)],
    // Possessive plural exception (Illusion of the Winter Raven Witch: "except Illusion monsters'")
    ["{x:cardPhrase} '", ({ x }): CardFilter => withoutMonster(x.card)],
    ["{a:archetypes} cards or effects", ({ a }): CardFilter => ({ archetypes: a })],
    ["from the {l:placeList}", ({ l }): CardFilter => ({ places: l.places })],
  ],
  /**
   * What a lock still lets be done: one exception, or several listed ("You cannot Pendulum Summon monsters, except
   * "Dracoslayer" monsters, "Majespecter" Pendulum Monsters, and "Magician" monsters"), any of them.
   */
  lockExceptions: [
    ...listPatterns(
      "lockException",
      (excepted: CardFilter[]): CardFilter =>
        excepted.length === 1 ? excepted[0] : { anyOf: excepted },
      { commaConjunctions: ["and", "or"], tailKind: "lockExceptionsTail" },
    ),
  ],
  lockExceptionsTail: commaTailPatterns("lockException", "lockExceptionsTail", ["and", "or"]),
  /** What a continuous effect applies, single or joined by ", also". */
  applied: [
    ...listPatterns("appliedClause", (rules: Applied[][]) => rules.flat(), {
      commaConjunctions: ["also"],
      tailKind: "appliedTail",
    }),
    [
      "{a:appliedClause} , also it {p:predicate}",
      ({ a, p }): Applied[] => [...a, ...onCards({ to: "THIS_CARD" }, p)],
    ],
  ],
  appliedTail: commaTailPatterns("appliedTailClause", "appliedTail", ["also"]),
  /** Continuation clauses after ", also" can refer back to this card as "it" without colliding with Equip Spells' standalone "It ...". */
  appliedTailClause: [
    ["{a:appliedClause}", ({ a }) => a],
    ["it {p:predicate}", ({ p }) => onCards({ to: "THIS_CARD" }, p)],
  ],
  appliedClause: [
    // What an effect on a player applies applies the same while a continuous effect's conditions hold
    ["{r:rule}", ({ r }) => r],
    [
      "{b:singleSubject} {p:predicate}",
      ({ b, p }) =>
        b.to === "THIS_CARD" &&
        p.length === 1 &&
        /^CANNOT_BE_.*_MATERIAL$/.test(p[0].effect) &&
        p[0].value === 1
          ? undefined
          : onCards(b, p),
    ],
    // A sentence about this card can leave it out: "Cannot be destroyed by battle.", "Unaffected by Trap effects."
    [
      "{p:predicate}",
      ({ p }) =>
        p.length === 1 && /^CANNOT_BE_.*_MATERIAL$/.test(p[0].effect) && p[0].value === 1
          ? undefined
          : onCards({ to: "THIS_CARD" }, p),
    ],
    [
      "unaffected by {e:effectSourceFilter}",
      ({ e }) => onCards({ to: "THIS_CARD" }, [immune(e)]),
    ],
    [
      "unaffected by {e:effectSourceFilter} , unless they target this card",
      ({ e }) =>
        onCards({ to: "THIS_CARD" }, [
          {
            effect: "IMMUNE_EFFECT",
            requires: [
              { effect: e },
              { not: { contains: { group: { who: "CHAIN_LINK_TARGETS" }, card: THIS } } },
            ],
          },
        ]),
    ],
    // Entire-Tribute Ritual Monster treatment (Griffoh, Shurit, Ritual Raven: EFFECT_RITUAL_LEVEL, UNCLASSIFIED via finish.ts)
    [
      "If you Ritual Summon exactly 1 {x:cardNoun} with a card effect that requires use of monsters , this card can be used as the entire Tribute",
      ({ x }): Applied[] => [
        {
          effect: "RITUAL_LEVEL",
          to: "THIS_CARD",
          requires: [
            {
              is: {
                cards: { who: "CHECKED_CARD" },
                filter: withoutMonster(x.card),
              },
            },
          ],
        },
      ],
    ],
    // Not destroyed the first times: one card that bears it (cards in places are a rule)
    ...firstTimes((s) => s.single),
    // A continuous effect applies only while its card is face-up on the field, so this says no more (Dark Simorgh)
    ["While face-up on the field , {a:applied}", ({ a }) => a],
    // The monster this card equips is there only while it equips one (Infernoble Knight Ogier)
    ...["While this card is equipped to a monster", "While this card is an Equip Card"].map(
      (words): Pattern => [`${words} , {r:equippedConditionRule}`, ({ r }) => r],
    ),
    ...battleDamage("{a:singleSubject}"),
    // Piercing: the damage a monster attacking a Defense Position monster inflicts, of its ATK over that DEF
    [
      "if {b:singleSubject} attacks a Defense Position monster , inflict {d:piercing} battle damage",
      ({ b, d }) => onCards(b, [d]),
    ],
    [
      "if {b:singleSubject} attacks a Defense Position monster , inflict {d:piercing} battle damage to your opponent",
      ({ b, d }) => onCards(b, [d]),
    ],
    [
      "if {a:singularAffectedSubject} attacks a Defense Position monster , inflict {d:piercing} battle damage",
      ({ a, d }) => onCards(a, [d]),
    ],
    [
      "if {a:singularAffectedSubject} attacks a Defense Position monster , inflict {d:piercing} battle damage to your opponent",
      ({ a, d }) => onCards(a, [d]),
    ],
    [
      "This card's name becomes {x:cardName}",
      ({ x }): Applied[] => [
        { effect: "CHANGE_CODE", to: "THIS_CARD", value: x[0] },
      ],
    ],
    [
      "neither player can declare attacks , except with monsters in their center Main Monster Zones",
      (): Applied[] => attackLock("BOTH", center()),
    ],
    [
      "This card's original ATK becomes {n:number}",
      ({ n }): Applied[] => [
        { effect: "SET_BASE_ATTACK", to: "THIS_CARD", value: n },
      ],
    ],
    // So much for each material it has now (Jormungandr, Generaider Boss of Eternity's "This card's original ATK/DEF
    // become 1000 x its number of materials")
    [
      "This card's original ATK / DEF become {n:number} x its number of materials",
      ({ n }): Applied[] =>
        ["SET_BASE_ATTACK", "SET_BASE_DEFENSE"].map((effect) => ({
          effect,
          to: "THIS_CARD",
          value: { computed: { times: n, per: { number: "MATERIALS", of: THIS } } },
        })),
    ],
    // So much for each material its Summon used (Chimeratech Megafleet Dragon's "The original ATK of this card becomes
    // 1200 x the number of materials used for its Special Summon")
    [
      "The original ATK of this card becomes {n:number} x the number of materials used for its Special Summon",
      ({ n }): Applied[] => [
        {
          effect: "SET_BASE_ATTACK",
          to: "THIS_CARD",
          value: { value: { multiply: [n, { countOf: { cards: { who: "SUMMON_MATERIALS", of: THIS } } }] } },
        },
      ],
    ],
    [
      "the original ATK of {b:singleSubject} becomes {n:number} x the number of banished {x:cardPhrase}",
      ({ b, n, x }): Applied[] =>
        onCards(b, [
          {
            effect: "SET_BASE_ATTACK",
            value: { computed: { times: n, per: perCard(x, where("BOTH", ["REMOVED"])) } },
          },
        ]),
    ],
    [
      "the original ATK of {b:singleSubject} becomes {n:number} x the number of {x:cardPhrase} {at:fromOrInPlaces}",
      ({ b, n, x, at }): Applied[] =>
        onCards(b, [
          {
            effect: "SET_BASE_ATTACK",
            value: { computed: { times: n, per: perCard(x, at) } },
          },
        ]),
    ],
    // Leading "For each ...," stat scaling shared across one or more subjects (Chengying)
    [
      "for each banished {x:cardPhrase} , {r:forEachStatRules}",
      ({ x, r }): Applied[] => {
        const per = perCard(x, where("BOTH", ["REMOVED"]));
        return (r as { reached: Reached; sign: number; n: number; which: string[] }[]).flatMap(
          ({ reached, sign, n, which }) =>
            onCards(reached, stats(which, { computed: { times: sign * n, per } })),
        );
      },
    ],
    [
      "for each {x:cardPhrase} {at:fromOrInPlaces} , {r:forEachStatRules}",
      ({ x, at, r }): Applied[] => {
        const per = perCard(x, at);
        return (r as { reached: Reached; sign: number; n: number; which: string[] }[]).flatMap(
          ({ reached, sign, n, which }) =>
            onCards(reached, stats(which, { computed: { times: sign * n, per } })),
        );
      },
    ],
    ...["", " ,"].map(
      (comma): Pattern => [
        `You can activate the effects of {a:pluralSubject}${comma} as Quick Effects`,
        ({ a }): Applied[] => [{ effect: "ACTIVATE_AS_QUICK", ...a }],
      ],
    ),
    // PSY-Framelord Lambda: continuous MODIFY_EFFECT removing "you control no monsters" from the reached cards' effects
    [
      "You can activate the effects of {x:cardPhrase} {at:fromOrInPlaces} even while you control a monster ( s )",
      ({ x, at }): Applied[] | undefined => {
        const reached = fieldAffected(x, at);
        return (
          reached && [
            {
              effect: "MODIFY_EFFECT",
              ...reached,
              modifies: {
                removeRequires: [
                  {
                    not: {
                      atLeast: 1,
                      of: {
                        matching: {
                          count: 1,
                          from: { own: ["MZONE"] },
                          card: { types: ["MONSTER"] },
                          targetable: false,
                        },
                      },
                    },
                  },
                ],
              },
            },
          ]
        );
      },
    ],
    // Activated effects of matching cards cannot be negated (Reinzwurm Carnation, Ars Magna Acropolis: EFFECT_CANNOT_DISEFFECT)
    ...[
      "the activated effects of your {x:cardPhrase} cannot be negated",
      "your activated {x:cardPhrase} ' effects cannot be negated",
    ].map(
      (words): Pattern => [
        words,
        ({ x }): Applied[] => [
          {
            effect: "CANNOT_DISEFFECT",
            to: "DUEL",
            requires: [
              {
                effect: {
                  player: "OWN",
                  ...(x.monster ? { types: ["MONSTER"] } : {}),
                  ...(Object.keys(withoutMonster(x.card)).length
                    ? { card: withoutMonster(x.card) }
                    : {}),
                },
              },
            ],
          },
        ],
      ],
    ),
  ],
  forEachStatRules: listPatterns(
    "forEachStatRule",
    (items: { reached: Reached; sign: number; n: number; which: string[] }[]) => items,
    { conjunctions: ["and"] },
  ),
  forEachStatRule: [
    [
      "{b:singleSubject} gains {n:number} {s:stats}",
      ({ b, n, s }) => ({ reached: b, sign: 1, n, which: s }),
    ],
    [
      "{b:singleSubject} loses {n:number} {s:stats}",
      ({ b, n, s }) => ({ reached: b, sign: -1, n, which: s }),
    ],
    [
      "{a:pluralSubject} gain {n:number} {s:stats}",
      ({ a, n, s }) => ({ reached: a, sign: 1, n, which: s }),
    ],
    [
      "{a:pluralSubject} lose {n:number} {s:stats}",
      ({ a, n, s }) => ({ reached: a, sign: -1, n, which: s }),
    ],
  ],
  /** One card a rule reaches, by what it is to this card. */
  singleSubject: [
    ["this card", (): Reached => ({ to: "THIS_CARD" })],
    ["the equipped monster", (): Reached => ({ to: "EQUIPPED_MONSTER" })],
    [
      "the monster equipped with this card",
      (): Reached => ({ to: "EQUIPPED_MONSTER" }),
    ],
    // The card this card keeps targeting (Dimension Sphinx's "the targeted monster"); konamiReader stops a card that keeps none
    ["the targeted monster", (): Reached => ({ to: "CARD_IT_TARGETS" })],
  ],
  /**
   * What "Activate this card by targeting ...;" applies to its target for as long as this card targets it (Spellbinding
   * Circle's "it cannot attack or change its battle position"): rules on that card, as its script's EFFECT_TYPE_TARGET
   * effects, joined by ", also".
   */
  keptRules: listPatterns("keptRule", (rules: Rule[][]) => rules.flat(), {
    commaConjunctions: ["also"],
  }),
  keptRule: [
    ...["it", "that monster", "that target", "that face-up monster"].map(
      (words): Pattern => [`${words} {p:predicate}`, ({ p }) => p],
    ),
  ],
  /**
   * Rules on the monster an Equip Spell equips (or kept target), in a sentence of its own about "it"
   * ("It gains 300 ATK, it is unaffected by your opponent's card effects, also the first time it would be destroyed by
   * battle each turn, it is not destroyed.").
   */
  itRules: listPatterns("itRule", (rules: Rule[][]) => rules.flat(), {
    commaConjunctions: ["also"],
    tailKind: "itRulesTail",
  }),
  itRulesTail: commaTailPatterns("itRule", "itRulesTail", ["also"]),
  itRule: [
    ["it {p:predicate}", ({ p }): Rule[] => p],
    [
      "your opponent cannot target it with card effects",
      (): Rule[] => [proofAgainst("CANNOT_BE_EFFECT_TARGET", { player: "OPPONENT" })],
    ],
    [
      "if it attacks a Defense Position monster , inflict {d:piercing} battle damage",
      ({ d }): Rule[] => [d],
    ],
    [
      "if it attacks a Defense Position monster , inflict {d:piercing} battle damage to your opponent",
      ({ d }): Rule[] => [d],
    ],
    ...firstTimePatterns("it", (slots, times, eachTurn): Rule[] => [
      firstTimeRule(times, slots.c, eachTurn),
    ]),
  ],
  /** What "the first time ... would be destroyed" is about: one card that bears it, or each card in places. */
  firstTimeSubject: [
    ["{b:singleSubject}", ({ b }): FirstTimeSubject => ({ reached: b, single: true })],
    // Its continuous effect applies only while it is face-up on the field, so these say no more than "this card"
    ...["this face-up card", "this face-up card on the field", "this card on the field"].map(
      (words): Pattern => [words, (): FirstTimeSubject => ({ reached: { to: "THIS_CARD" }, single: true })],
    ),
    [
      "each {a:singularAffectedSubject}",
      ({ a }): FirstTimeSubject => ({ reached: a, single: false }),
    ],
    [
      "each of {a:pluralSubject}",
      ({ a }): FirstTimeSubject => ({ reached: a, single: false }),
    ],
  ],
  /** Why it would be destroyed, as the value function of INDESTRUCTABLE_COUNT checks it. */
  indestructableCause: [
    ["by battle", (): Condition[] => [{ reasons: ["BATTLE"] }]],
    ["by {c:destructionCause}", ({ c }): Condition[] => causeOf(c.card)],
  ],
  /**
   * What "Once per turn," or "Once per opponent's turn," limits to one count shared by the cards it reaches: the effect's
   * limit, which the sentence gives it (EffectSchema.limit), where each card's own count of 1 comes back each turn. Gem-Knight
   * Lady Rose Diamond's "the first time a "Gem-Knight" monster(s) you control would be destroyed by card effect, it is not
   * destroyed": its script's INDESTRUCTABLE_COUNT reaches the monsters with one count limit of 1 (Witchcrafter
   * Bystreet's, with none, counts each one's).
   */
  sharedFirstTimeRule: [
    "{a:singularAffectedSubject}",
    "a {x:cardPhraseS} {at:fromOrInPlaces}",
    "an {x:cardPhraseS} {at:fromOrInPlaces}",
    "a {x:cardPhraseS} {at:fromOrInPlaces} {m:cardPostMods}",
    "an {x:cardPhraseS} {at:fromOrInPlaces} {m:cardPostMods}",
  ].map((subject): Pattern => [
    `the first time ${subject} would be destroyed {c:indestructableCause} , it is not destroyed`,
    ({ x, at, a, m, c }) => {
      const reached = a ?? fieldAffected(m ? { ...x, card: both(x.card, m) } : x, at);
      return reached && notDestroyed({ reached, single: false }, 1, c, true);
    },
  ]),
  /**
   * What applies "while this card is equipped to a monster" or "while this card is an Equip Card": a rule on that monster
   * ("the equipped monster", "that monster"). It works from wherever this card equips it (finish.ts fromOf).
   */
  equippedConditionRule: [
    [
      "{a:applied}",
      ({ a }: { a: Applied[] }) => (a.every((applied) => applied.to === "EQUIPPED_MONSTER") ? a : undefined),
    ],
    ["that monster {p:predicate}", ({ p }) => onCards({ to: "EQUIPPED_MONSTER" }, p)],
  ],
  /**
   * What "this card is also": an Attribute, or several listed ("WIND, WATER, FIRE, and EARTH-Attribute"), with
   * "-Attribute" on the last. A list of two or more has "and" before its last.
   */
  alsoAttributeTypeRule: [
    ...ATTRIBUTES.flatMap((attribute): Pattern[] => [
      [`${attribute}-Attribute`, (): Rule[] => [alsoAttribute(attribute)]],
      [`{a:attribute} , and ${attribute}-Attribute`, ({ a }): Rule[] => [alsoAttribute(a), alsoAttribute(attribute)]],
    ]),
    [
      "{a:attribute} , {rest:alsoAttributeTypeRule}",
      ({ a, rest }: { a: string; rest: Rule[] }) => (rest.length > 1 ? [alsoAttribute(a), ...rest] : undefined),
    ],
  ],
  /** What "you can activate ... from your hand": an archetype's Spells/Traps, Traps, Normal Traps or Quick-Play Spells. */
  handActivateRule: [
    [
      "{x:archetype} Spell / Trap Cards",
      ({ x }): Applied[] => [fromHand(QP_FROM_HAND, { archetypes: x }), fromHand("TRAP_ACT_IN_HAND", { archetypes: x })],
    ],
    ["{x:archetype} Trap Cards", ({ x }): Applied[] => [fromHand("TRAP_ACT_IN_HAND", { archetypes: x })]],
    // A Normal Trap is a Trap and nothing more (its script's c:GetType()==TYPE_TRAP)
    [
      "{x:archetype} Normal Trap Cards",
      ({ x }): Applied[] => [fromHand("TRAP_ACT_IN_HAND", { archetypes: x, exactTypes: ["TRAP"] })],
    ],
    ["{x:archetype} Quick-Play Spell Cards", ({ x }): Applied[] => [fromHand(QP_FROM_HAND, { archetypes: x })]],
  ],
  /** Who takes no battle damage from a battle involving the cards: its controller, the opponent, or neither. */
  battleDamageSide: [
    ["you take no", (): Rule[] => [AVOID_BATTLE_DAMAGE]],
    ["your opponent takes no", (): Rule[] => [NO_BATTLE_DAMAGE]],
    ...["neither player takes", "neither player takes any"].map(
      (words): Pattern => [words, (): Rule[] => [AVOID_BATTLE_DAMAGE, NO_BATTLE_DAMAGE]],
    ),
  ],
  /** The cards a rule reaches: every one in places that matches. */
  ruleNonAllSubject: PLURAL_SUBJECT_BASE,
  pluralSubject: [
    ...PLURAL_SUBJECT_BASE,
    ["all {x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => fieldAffected(x, at)],
  ],
  /** The same cards, one at a time ("If a monster you control attacks", "each monster you control gains"). */
  singularAffectedSubject: [
    ["a {x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => fieldAffected(x, at)],
    ["an {x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => fieldAffected(x, at)],
    ["{x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => fieldAffected(x, at)],
    ...["a", "an", ""].map(
      (article): Pattern => [
        `${article} {x:cardPhrase} {at:fromOrInPlaces} {m:cardPostMods}`.trim(),
        ({ x, at, m }) => fieldAffected({ ...x, card: both(x.card, m) }, at),
      ],
    ),
    ["your {x:cardPhrase}", ({ x }) => affected(x, FIELD("OWN"))],
    ...["a", "an", ""].map(
      (article): Pattern => [
        `${article} {x:cardPhrase} this card points to`.trim(),
        ({ x }) => affected(x, POINTED_TO),
      ],
    ),
  ],
  predicate: [
    ...PREDICATES,
    ...["a", "an"].map(
      (article): Pattern => [
        `becomes ${article} {r:race} monster`,
        ({ r }): Rule[] => [{ effect: "CHANGE_RACE", value: r }],
      ],
    ),
  ],
  predicates: [
    ...PREDICATES.map(plural),
    [
      "become {r:race} monsters",
      ({ r }): Rule[] => [{ effect: "CHANGE_RACE", value: r }],
    ],
  ],
  stats: [
    ["ATK", () => ["ATTACK"]],
    ["DEF", () => ["DEFENSE"]],
    ["ATK / DEF", () => ["ATTACK", "DEFENSE"]],
  ],
  /** Effects a card can be kept safe from: whose they are, what they are. */
  effectSourceFilter: [
    ["card effects", () => ({})],
    ["your opponent's card effects", () => ({ player: "OPPONENT" })],
    [
      "your opponent's activated effects",
      () => ({ player: "OPPONENT", activated: true }),
    ],
    // Salamangreat Shrine: "your opponent's activated FIRE monsters' effects"
    [
      "your opponent's activated {a:attribute} monsters' effects",
      ({ a }) => ({ player: "OPPONENT", types: ["MONSTER"], activated: true, card: { attributes: [a] } }),
    ],
    ["other cards' effects", () => ({ otherCards: true })],
    // Paleozoic Cambroraster's "Unaffected by other monsters' effects": te:IsActiveType(TYPE_MONSTER) and te:GetOwner()~=e:GetOwner()
    ["other monsters' effects", () => ({ otherCards: true, types: ["MONSTER"] })],
    ["monster effects", () => ({ types: ["MONSTER"] })],
    [
      "monster effects activated by your opponent",
      () => ({ player: "OPPONENT", types: ["MONSTER"], activated: true }),
    ],
    [
      "monster effects , except {x:cardNoun}",
      ({ x }) => ({
        types: ["MONSTER"],
        card: { none: [withoutMonster(x.card)] },
      }),
    ],
    ["Spell effects", () => ({ types: ["SPELL"] })],
    ["Trap effects", () => ({ types: ["TRAP"] })],
    ["Spell / Trap effects", () => ({ types: ["SPELL", "TRAP"] })],
    // Effects of cards that match ("the effects of Xyz Monsters", "the effects of "Hole" Normal Traps"), whatever kind
    ["the effects of {x:cardPhrase}", ({ x }) => ({ card: withoutMonster(x.card) })],
    // Activated effects of matching cards ("the activated effects of any other monsters Special Summoned from the Extra Deck": Titaniklad;
    // "the activated effects of your opponent's monsters with the same Attribute": Number 76: Harmonizer Gradielle)
    ...(
      [
        ["the activated effects of any {x:cardPhrase}", undefined],
        ["the activated effects of {x:cardPhrase}", undefined],
        ["the activated effects of your opponent's {x:cardPhrase}", "OPPONENT"],
      ] as const
    ).map(
      ([words, player]): Pattern => [
        words,
        ({ x }) => {
          const states = x.card.states?.filter((s: string) => s !== "NOT_SELF");
          const otherCards = x.card.states?.includes("NOT_SELF") ? true : undefined;
          const rest = { ...x.card, ...(states?.length ? { states } : { states: undefined }) };
          if (!states?.length) delete rest.states;
          const card = withoutMonster(rest);
          return {
            ...(player ? { player } : {}),
            ...(otherCards ? { otherCards } : {}),
            ...(x.monster ? { types: ["MONSTER"] } : {}),
            activated: true,
            ...(Object.keys(card).length ? { card } : {}),
          };
        },
      ],
    ),
  ],
  /** The battle damage an attack on a Defense Position monster inflicts: its ATK over that DEF, or twice that. */
  piercing: [
    ["piercing", (): Rule => ({ effect: "PIERCE" })],
    [
      "double piercing",
      (): Rule => ({ effect: "PIERCE", value: "DOUBLE_DAMAGE" }),
    ],
  ],
};
