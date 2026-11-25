/** Moves: what a resolution or a cost does to cards and players. */
import type {
  Applied,
  CardNumber,
  CardFilter,
  CardRef,
  Condition,
  MoveName,
  Property,
  Side,
  Value,
} from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import { type Grammar, NoReading, type Pattern } from "../engine.js";
import {
  allBy,
  back,
  BACK,
  BACK_MONSTER,
  BACK_ONE,
  BACK_TARGET,
  backTo,
  both,
  center,
  exactly,
  forPlayer,
  given,
  type MoveDraft,
  negated,
  one,
  type PickDraft,
  pickOf,
  type TokenStats,
  self,
  take,
  THIS,
  THIS_PICK,
  UNTIL_END_OF_TURN,
  withoutMonster,
} from "../phrases.js";
import {
  where,
  FIELD,
  counterName,
  OWN_FIELD_CARDS,
  except,
  excepting,
  extraNormalSummon,
  handCount,
  tribute,
  type Moved,
  onCards,
  type Rule,
  moving,
  picked,
} from "./shared.js";

/** The Summon's materials include this card. */
const INCLUDING_THIS: Condition = {
  contains: { group: { who: "SUMMON_MATERIALS", of: THIS_PICK }, card: THIS },
};

/** The cards a pick takes are all different by this ("with different names"; "each from your hand, Deck, and GY"). */
const allDifferent = (by: Property): Condition => ({
  compare: {
    value: { countOf: { different: { cards: THIS_PICK, by } } },
    is: "EQUAL",
    to: { countOf: { cards: THIS_PICK } },
  },
});

/** The top n cards of a Deck. */
const deckTop = (n: number, side: "own" | "opponent"): PickDraft => ({
  pick: "DECK_TOP",
  count: exactly(n),
  from: { [side]: ["DECK"] },
  card: {},
});

/**
 * Life points a move takes or gives, its words with the number between the verb and the noun: a number ("inflict 500
 * damage to your opponent"), a number for each card counted ("gain 300 LP for each ..."), or an amount the effect works
 * out ("inflict damage to your opponent equal to its original ATK").
 */
const lifePoints = (
  verb: string,
  noun: string,
  move: MoveName,
  player: Side,
): Pattern[] => [
  [`${verb} {n:number} ${noun}`, ({ n }) => [{ move, amount: n, player }]],
  [
    `${verb} {n:number} ${noun} for each {c:counted}`,
    ({ n, c }) => [{ move, amount: { multiply: [n, c] }, player }],
  ],
  [
    `${verb} ${noun} equal to {v:amount}`,
    ({ v }) => [{ move, amount: v, player }],
  ],
];

/**
 * A rule given to the cards a move takes, for a while. A number the rule works out is worked out once, as the effect
 * that gives it resolves (fixed), where a continuous effect's is worked out as it applies. A number for each of some
 * cards (computed) doesn't read here yet.
 */
function giving(moved: Moved, rules: Rule[], until: string[]): MoveDraft[] {
  const once = (rule: Rule): Rule => {
    const { value } = rule;
    if (typeof value !== "object" || value === null) return rule;
    if ("computed" in value) throw new NoReading();
    return "value" in value ? { ...rule, value: { fixed: value.value } } : rule;
  };
  return [
    moving("GIVE_EFFECT", moved, {
      effect: given(onCards({ to: "THIS_CARD" }, rules.map(once))),
      until,
    }),
  ];
}

/**
 * "the first time it would be destroyed by battle, it is not destroyed", given to a card mentioned before: for as long as
 * it stays face-up on the field, its count never given back (EFFECT_FLAG_NO_TURN_RESET: Tyrant Dino Fusion, Hundred
 * Dragon), or for this turn only. A pick isn't a card mentioned before.
 */
function notDestroyedOnce(moved: Moved, cause: Condition[], thisTurn: boolean): MoveDraft[] | undefined {
  if (moved.picked) return undefined;
  return [
    moving("GIVE_EFFECT", moved, {
      effect: given([
        {
          effect: "INDESTRUCTABLE_COUNT",
          to: "THIS_CARD",
          value: 1,
          requires: cause,
          ...(thisTurn ? {} : { noTurnReset: true as const }),
        },
      ]),
      until: thisTurn ? UNTIL_END_OF_TURN : ["LEAVES_FIELD_OR_FLIPS"],
    }),
  ];
}

/** A delayed move made at this turn's End Phase, matching act.ts atEndPhase. */
const endPhaseMove = (moves: MoveDraft[]): MoveDraft => ({
  move: "PLAYER_EFFECT",
  player: "OWN",
  effect: {
    kind: "AUTO",
    events: ["PHASE_END"],
    eventOf: "ANY",
    limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
    does: [{ moves, optional: false }],
  },
  until: ["END_PHASE"],
});

/**
 * Propagates the preceding move's target to a `butClause` move when that move did not make its own pick.
 * A `PLAYER_EFFECT` wrapper never takes `cards`; instead, any inner `?back*` pronoun receives `last.cards`.
 */
function withButTarget(move: MoveDraft, last: MoveDraft): MoveDraft {
  if (last.picked || !last.cards) return move;
  if (move.move !== "PLAYER_EFFECT") return { ...move, cards: last.cards };
  return {
    ...move,
    effect: move.effect && {
      ...move.effect,
      does: move.effect.does?.map((part) => ({
        ...part,
        moves: part.moves.map((inner) =>
          String((inner.cards as { ref?: string } | undefined)?.ref).startsWith("?back")
            ? { ...inner, cards: last.cards }
            : inner,
        ),
      })),
    },
  };
}

const BUT_TARGETS: readonly [string, CardRef][] = [
  ["it", BACK_ONE],
  ["them", BACK],
  ["that card", BACK_ONE],
  ["that monster", BACK_MONSTER],
  ["that target", BACK_TARGET],
  ["those monsters", BACK],
  ["those targets", BACK_TARGET],
];

/** "you take no damage": battle and effect damage to its player become 0 (Powered Inzektron, Kuriphoton). */
const NO_DAMAGE: Applied[] = [
  { effect: "CHANGE_DAMAGE", to: { players: "OWN" }, value: 0 },
  { effect: "NO_EFFECT_DAMAGE", to: { players: "OWN" }, value: 0 },
];

/** Whose effect APPLY_EFFECT applies: the card mentioned last, the target, or the card the effect banished. */
const APPLIED_OWNERS: readonly [string, CardRef][] = [
  ["its", BACK_ONE],
  ["that target's", BACK_TARGET],
  ["that monster's", BACK_MONSTER],
  ["that banished monster's", backTo("BANISH")],
];
/**
 * The effect of a card that activates when something happens to it (effects.ts `happenings`), as APPLY_EFFECT names it:
 * one event, and what the card is once it happened. One that needs more (what it wasn't, the attacker) doesn't read.
 */
const appliedEffect = (
  cards: CardRef,
  happening: { event: string; card?: CardFilter; unless?: unknown; requires?: unknown; actor?: unknown }[],
): MoveDraft[] | undefined => {
  if (happening.length !== 1) return undefined;
  const [{ event, card, unless, requires, actor }] = happening;
  if (unless || requires || actor) return undefined;
  return [{ move: "APPLY_EFFECT", cards, appliedEffect: { event, ...(card && Object.keys(card).length ? { card } : {}) } }];
};

export const MOVES: Grammar = {
  moves: [
    ["{m:move}", ({ m }) => m],
    // Done together, as one part
    ["{a:move} and {b:move}", ({ a, b }) => [...a, ...b]],
    ["{a:move} , and {b:move}", ({ a, b }) => [...a, ...b]],
    ["{a:move} , {b:move} , and {c:move}", ({ a, b, c }) => [...a, ...b, ...c]],
    // What the cards it moved get ("Special Summon it, but negate its effects"): the move's own cards, or its pick, which
    // the pronoun refers back to once the pick has its id (finish.ts). A move of this card isn't a mention there, as a
    // cost that discards this card isn't what a later "that card" means
    [
      "{m:move} , but {b:butClause}",
      ({ m, b }): MoveDraft[] => {
        const last: MoveDraft = m[m.length - 1];
        return [...m, ...(b as MoveDraft[]).map((move) => withButTarget(move, last))];
      },
    ],
    // Leading duration shared across ", also you take no (battle) damage ..." (Kikinagashi Fucho, Barrier Resonator, Powered Inzektron)
    ...["this turn ,", "for the rest of this turn ,"].flatMap((during): Pattern[] => [
      ...["attacks", "battles"].flatMap((fights) =>
        ["battle damage", "damage"].map((dmg): Pattern => [
          `${during} {m:moved} {p:predicate} , also {d:battleDamageSide} ${dmg} from ${fights} involving {t:moved}`,
          ({ m, p, d, t }) =>
            m.picked || m.tokenStats || t.picked || t.tokenStats
              ? undefined
              : [...giving(m, p, UNTIL_END_OF_TURN), ...giving(t, d, UNTIL_END_OF_TURN)],
        ]),
      ),
      [
        `${during} {m:moved} {p:predicate} , also you take no damage`,
        ({ m, p }) =>
          m.picked || m.tokenStats
            ? undefined
            : [...giving(m, p, UNTIL_END_OF_TURN), forPlayer(NO_DAMAGE)],
      ],
    ]),
    ["{t:lingeringPlayerMove}", ({ t }) => t],
  ],
  move: [
    // Another effect of a card applied as part of this one, named by when it activates (Kewl Tune Playlist's "Apply that
    // target's effect that activates when it is sent to the GY as Synchro Material"), not by the script's own name for it
    ...APPLIED_OWNERS.map(
      ([whose, cards]): Pattern => [
        `apply ${whose} effect that activates when it is {h:happenings}`,
        ({ h }) => appliedEffect(cards, h),
      ],
    ),
    // to the hand (cards taken from the opponent go to the effect player's hand, not their owner's)
    [
      "add {m:moved} to your hand",
      ({ m }) => [moving("TO_HAND", m, m.picked?.from.opponent ? { player: "OWN" } : {})],
    ],
    [
      "add {p:pick} to your hand , except {x:cardName}",
      ({ p, x }) => [take("TO_HAND", except(p, x), p.from.opponent ? { player: "OWN" } : {})],
    ],
    [
      "add {p:pick} to your hand , except {s:quantifiedCards}",
      ({ p, s }) => [
        take(
          "TO_HAND",
          { ...p, card: both(p.card, { none: [s.noun.card] }) },
          p.from.opponent ? { player: "OWN" } : {},
        ),
      ],
    ],
    ["return {m:moved} to the hand", ({ m }) => [moving("TO_HAND", m)]],
    [
      "return {x:cardPhrase} {at:fromOrInPlaces} to the hand , up to the number of {c:counted}",
      ({ x, at, c }) => [
        take("TO_HAND", pickOf({ min: 1, max: c } as never, x, at)),
      ],
    ],
    // Special Summons
    ["Special Summon {m:moved}", ({ m }) => [moving("SPECIAL_SUMMON", m)]],
    [
      "Special Summon {m:moved} {x:specialSummonMods}",
      ({ m, x }) => [moving("SPECIAL_SUMMON", m, x)],
    ],
    [
      "choose {p:pick} , and Special Summon both monsters , 1 to each field",
      ({ p }) => [moving("SPECIAL_SUMMON", picked(p), { player: "BOTH" })],
    ],
    // A Token that gets the Tributed monsters' ATK and DEF together
    [
      "Special Summon {m:moved} to your opponent's field ( this Token's ATK / DEF become the combined original ATK / DEF of the Tributed monsters )",
      ({ m }) => {
        if (!m.tokenStats || m.count) return undefined;
        const token = m.cards;
        const sum = (number: CardNumber): Applied["value"] => ({
          fixed: { sum: { cards: backTo("TRIBUTE"), number } },
        });
        return [
          moving("SPECIAL_SUMMON", m, { player: "OPPONENT" }),
          {
            move: "GIVE_EFFECT",
            cards: token,
            effect: given([
              {
                effect: "SET_ATTACK",
                to: "THIS_CARD",
                value: sum("BASE_ATTACK"),
              },
              {
                effect: "SET_DEFENSE",
                to: "THIS_CARD",
                value: sum("BASE_DEFENSE"),
              },
            ]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ];
      },
    ],
    // "up to 1 ... each from your hand, Deck, and GY": at most one from each place
    [
      "Special Summon up to {n:number} {x:cardNoun} each from your {l:placeList}",
      ({ n, x, l }) => {
        const pick: PickDraft = {
          ...pickOf(
            { min: 1, max: n * l.places.length },
            x,
            where("OWN", l.places),
          ),
          pickRequires: [allDifferent("PLACE")],
        };
        return [take("SPECIAL_SUMMON", pick)];
      },
    ],
    [
      "Synchro Summon {s:quantifiedCardsOr}",
      ({ s }) => [
        take(
          "SYNCHRO_SUMMON",
          pickOf(s.count, s.noun, where("OWN", ["EXTRA"])),
        ),
      ],
    ],
    [
      "Ritual Summon {p:pick} , by Tributing {x:cardNoun} {at:fromOrInPlaces} whose total Levels equal or exceed its Level",
      ({ p, x, at }) => {
        const tributes = tribute(one, x, at);
        return [
          take("RITUAL_SUMMON", p, {
            to: { all: { from: tributes.from, card: tributes.card } },
            levels: "AT_LEAST",
          }),
        ];
      },
    ],
    // Tributes are monsters, from the field unless it says the hand too
    ["Tribute this card", () => [self("TRIBUTE")]],
    ["Tribute {p:tributes}", ({ p }) => [take("TRIBUTE", p)]],
    [
      "Tribute {s:quantifiedCards}",
      ({ s }) => [take("TRIBUTE", tribute(s.count, s.noun, FIELD("OWN")))],
    ],
    [
      "Tribute as many {x:cardNoun} {at:fromOrInPlaces} as possible",
      ({ x, at }) => [take("TRIBUTE", tribute("ALL", x, at))],
    ],
    // A Normal Summon from the hand, now (of a monster whose name another card's text mentions): a Summon, not a Set,
    // which its text would say ("Normal Summon/Set")
    [
      "Normal Summon {s:quantifiedCards}",
      ({ s }) => [
        take("NORMAL_SUMMON", pickOf(s.count, s.noun, where("OWN", ["HAND"])), {
          position: ["FACEUP"],
        }),
      ],
    ],
    [
      "Normal Summon {s:quantifiedCards} mentioned on that monster",
      ({ s }) => [
        take(
          "NORMAL_SUMMON",
          pickOf(
            s.count,
            {
              ...s.noun,
              card: both(s.noun.card, { mentionedBy: [BACK_MONSTER] }),
            },
            where("OWN", ["HAND"]),
          ),
          { position: ["FACEUP"] },
        ),
      ],
    ],
    // The opponent picks among the cards mentioned last, and it is they who banish
    [
      "your opponent banishes {n:number} of them",
      ({ n }) => [
        take(
          "BANISH",
          {
            pick: "CHOSEN",
            count: exactly(n),
            from: {},
            card: { among: [BACK] },
          },
          { by: "OPPONENT", doneBy: "OPPONENT" },
        ),
      ],
    ],
    // A Tribute Summon from the hand, now: a Tribute Set too, unless face-up
    [
      "Tribute Summon {s:quantifiedCards}",
      ({ s }) => [
        take("NORMAL_SUMMON", pickOf(s.count, s.noun, where("OWN", ["HAND"])), {
          summonType: ["ADVANCE"],
        }),
      ],
    ],
    [
      "Tribute Summon {s:quantifiedCards} face-up",
      ({ s }) => [
        take("NORMAL_SUMMON", pickOf(s.count, s.noun, where("OWN", ["HAND"])), {
          summonType: ["ADVANCE"],
          position: ["FACEUP"],
        }),
      ],
    ],
    // Its materials: the monsters it can use, and one it must ("including this card")
    [
      "Fusion Summon {p:pick} , using {u:usable}",
      ({ p, u }) => [take("FUSION_SUMMON", p, { to: u })],
    ],
    [
      "Fusion Summon {p:pick} , using {u:usable} as {w:fusionMaterial}",
      ({ p, u }) => [take("FUSION_SUMMON", p, { to: u })],
    ],
    [
      "Fusion Summon {p:pick} , using {u:usable} as {w:fusionMaterial} , including this card",
      ({ p, u }) => [
        take("FUSION_SUMMON", p, { to: u, requires: [INCLUDING_THIS] }),
      ],
    ],
    [
      "Link Summon {s:quantifiedCards} using materials you control , including this card",
      ({ s }) => [
        take("LINK_SUMMON", pickOf(s.count, s.noun, where("OWN", ["EXTRA"])), {
          to: { all: { from: { own: ["MZONE"] }, card: {} } },
          requires: [INCLUDING_THIS],
        }),
      ],
    ],
    // to the GY
    ["send {m:moved} to the GY", ({ m }) => [moving("TO_GRAVE", m)]],
    // Revealed cards are in hidden places, and a monster of an Extra Deck frame can only be hidden in the Extra Deck
    [
      "send {n:number} revealed {f:frame} Monster to the GY",
      ({ n, f }) =>
        f === "RITUAL"
          ? undefined
          : [
              take("TO_GRAVE", {
                pick: "CHOSEN",
                count: exactly(n),
                from: { own: ["EXTRA"] },
                card: { types: [f], among: [allBy("REVEAL")] },
                monster: true,
              }),
            ],
    ],
    // banished: face-up, as "( face-up )" says too; for a while, until it comes back at the End Phase, in brackets or not
    ...["", "( face-up ) "].flatMap((faceUp) =>
      (
        [
          ["", {}],
          [" until the End Phase", { until: ["END_PHASE"] }],
          [" ( until the End Phase )", { until: ["END_PHASE"] }],
        ] as [string, Partial<MoveDraft>][]
      ).map(
        ([lasting, rest]): Pattern => [
          `banish ${faceUp}{m:moved}${lasting}`,
          ({ m }) => [moving("BANISH", m, { ...(faceUp ? { position: ["FACEUP"] } : {}), ...rest })],
        ],
      ),
    ),
    ["you banish {m:moved}", ({ m }) => [moving("BANISH", m)]],
    [
      "banish both until the End Phase",
      () => [back("BANISH", { until: ["END_PHASE"] }, BACK)],
    ],
    [
      "banish ( face-down ) {m:moved}",
      ({ m }) => [moving("BANISH", m, { position: ["FACEDOWN"] })],
    ],
    [
      "banish ( face-down ) that opponent's monster",
      () => [
        {
          move: "BANISH",
          cards: { who: "OPPONENT_BATTLING_MONSTER" },
          position: ["FACEDOWN"],
        },
      ],
    ],
    [
      "banish the top {n:number} cards of your Deck , face-down",
      ({ n }) => [take("BANISH", deckTop(n, "own"), { position: ["FACEDOWN"] })],
    ],
    [
      "banish cards from the top of your opponent's Deck , up to the number of {c:counted}",
      ({ c }) => [
        take("BANISH", {
          pick: "DECK_TOP",
          count: { min: 1, max: c },
          from: { opponent: ["DECK"] },
          card: {},
        }),
      ],
    ],
    // destroyed
    ["destroy {m:moved}", ({ m }) => [moving("DESTROY", m)]],
    // equipped: a card, to a monster mentioned before (a pick is a move's cards, so not where they go)
    [
      "equip {m:moved} to {t:moved}",
      ({ m, t }): MoveDraft[] | undefined =>
        t.picked ? undefined : [moving("EQUIP", m, { to: t.cards })],
    ],
    // attached as material, to an Xyz Monster mentioned before, as equipped is ("as material" or not: attaching makes it one)
    ...["attach {m:moved} to {t:moved}", "attach {m:moved} to {t:moved} as {w:xyzMaterial}"].map(
      (words): Pattern => [
        words,
        ({ m, t }): MoveDraft[] | undefined =>
          t.picked ? undefined : [moving("ATTACH", m, { to: t.cards })],
      ],
    ),
    [
      "destroy {x:cardPhrase} {at:fromOrInPlaces} , up to the number of {c:counted}",
      ({ x, at, c }) => [take("DESTROY", pickOf({ min: 1, max: c }, x, at))],
    ],
    [
      "destroy that card on the field",
      () => [back("DESTROY", { card: { places: ["ONFIELD"] } })],
    ],
    // Not destroyed the first time, while it stays face-up on the field: NO_TURN_RESET unless the count lasts only this turn
    ["{r:firstTimeMoveRule}", ({ r }) => r],
    // Counters, which the names stage names ({counter#0x1}): placed on cards, and removed from them or from anywhere on
    // its player's field (as many as there are, for "all": RemoveCounter's own count)
    [
      "place {n:number} {c:counter} on {m:moved}",
      ({ n, c, m }) => [moving("ADD_COUNTER", m, { amount: n, counter: counterName(c) })],
    ],
    [
      "place {n:number} {c:counter} on {m:moved} ( max . {k:number} )",
      ({ n, c, m, k }) => [moving("ADD_COUNTER", m, { amount: n, counter: counterName(c), counterMax: k })],
    ],
    [
      "remove {n:number} {c:counter} from {m:moved}",
      ({ n, c, m }) => [moving("REMOVE_COUNTER", m, { amount: n, counter: counterName(c) })],
    ],
    ...["remove all {c:counter} from {m:moved}", "remove all {c:counter} on {m:moved}"].map(
      (words): Pattern => [
        words,
        ({ c, m }) =>
          m.picked
            ? undefined
            : [moving("REMOVE_COUNTER", m, { amount: { counters: c, on: m.cards }, counter: counterName(c) })],
      ],
    ),
    [
      "remove {n:number} {c:counter} from your field",
      ({ n, c }) => [{ move: "REMOVE_COUNTER", from: { own: ["ONFIELD"] }, amount: n, counter: counterName(c) }],
    ],
    [
      "remove all {c:counter} from your field",
      ({ c }) => [
        {
          move: "REMOVE_COUNTER",
          from: { own: ["ONFIELD"] },
          amount: { counters: c, on: OWN_FIELD_CARDS },
          counter: counterName(c),
        },
      ],
    ],
    // drawn, discarded
    [
      "draw {n:number} card",
      ({ n }) => [{ move: "DRAW", amount: n, player: "OWN" }],
    ],
    [
      "draw {n:number} cards",
      ({ n }) => [{ move: "DRAW", amount: n, player: "OWN" }],
    ],
    [
      "your opponent draws {n:number} card",
      ({ n }) => [{ move: "DRAW", amount: n, player: "OPPONENT" }],
    ],
    [
      "your opponent draws {n:number} cards",
      ({ n }) => [{ move: "DRAW", amount: n, player: "OPPONENT" }],
    ],
    [
      "draw cards equal to {v:amount}",
      ({ v }) => [{ move: "DRAW", amount: v, player: "OWN" }],
    ],
    ["discard this card", () => [self("DISCARD", { where: ["HAND"] })]],
    [
      "discard {s:quantifiedCards}",
      ({ s }) => [
        take("DISCARD", pickOf(s.count, s.noun, where("OWN", ["HAND"]))),
      ],
    ],
    // to the Deck
    [
      "shuffle {m:moved} into the Deck",
      ({ m }) => [moving("TO_DECK", m, { deckPlace: ["DECKSHUFFLE"] })],
    ],
    // As many cards, at random, as its hand has over a number
    [
      "randomly shuffle cards from your hand into the Deck so the number in your hand equals {v:cardsAmount}",
      ({ v }) => {
        const over: Value = { subtract: [handCount, v] };
        return [
          take(
            "TO_DECK",
            {
              pick: "RANDOM",
              count: { min: over, max: over },
              from: { own: ["HAND"] },
              card: {},
            },
            { deckPlace: ["DECKSHUFFLE"] },
          ),
        ];
      },
    ],
    ["return {m:moved} to the Extra Deck", ({ m }) => [moving("TO_DECK", m)]],
    [
      "return both that opponent's monster and this card to the Deck",
      () => [
        {
          move: "TO_DECK",
          cards: { cards: [{ who: "OPPONENT_BATTLING_MONSTER" }, THIS] },
        },
      ],
    ],
    // Each player's whole hand, then as many cards as each shuffled in: those that went to their Deck
    [
      "each player with a hand shuffles their entire hand into the Deck",
      () => [
        take(
          "TO_DECK",
          {
            pick: "ALL",
            count: "ALL",
            from: { own: ["HAND"], opponent: ["HAND"] },
            card: {},
          },
          { deckPlace: ["DECKSHUFFLE"] },
        ),
      ],
    ],
    [
      "draws the same number of cards they shuffled into the Deck",
      () =>
        (["OWN", "OPPONENT"] as const).map(
          (player): MoveDraft => ({
            move: "DRAW",
            amount: {
              countOf: {
                among: {
                  cards: BACK,
                  card: { places: ["DECK"], wasController: player },
                },
              },
            },
            player,
          }),
        ),
    ],
    ...(
      [
        ["your", "own"],
        ["your opponent's", "opponent"],
      ] as const
    ).flatMap(([whose, side]) =>
      [
        `excavate the top {n:number} cards of ${whose} Deck`,
        `excavate {n:number} cards from the top of ${whose} Deck`,
      ].map((words): Pattern => [
        words,
        ({ n }) => [take("REVEAL", deckTop(n, side), { player: "BOTH" })],
      ]),
    ),
    // As many as a number, its player choosing which and their order
    [
      "place {x:cardPhrase} {at:fromOrInPlaces} on the bottom of the Deck in any order , equal to {v:amount}",
      ({ x, at, v }) => [
        take("TO_DECK", pickOf({ min: v, max: v }, x, at), {
          deckPlace: ["DECKBOT"],
        }),
      ],
    ],
    // On top of, or on the bottom of, its owner's Deck ("their Deck": the opponent's cards'), in an order its player
    // chooses when there are several; or on whichever of the two its player chooses as it resolves
    ...(
      [
        ["place {m:moved} on the bottom of", ["DECKBOT"]],
        ["place {m:moved} on top of", ["DECKTOP"]],
        ...[
          "place {m:moved} on the top or bottom of",
          "place {m:moved} on either the top or bottom of",
          "return {m:moved} to the top or bottom of",
          "return {m:moved} to either the top or bottom of",
        ].map((words) => [words, ["DECKTOP", "DECKBOT"]] as const),
      ] as const
    ).flatMap(([words, deckPlace]) =>
      ["the Deck", "your Deck", "their Deck"].flatMap((deck) =>
        ["", " in any order"].map((order): Pattern => [
          `${words} ${deck}${order}`,
          ({ m }) => [moving("TO_DECK", m, { deckPlace: [...deckPlace] })],
        ]),
      ),
    ),
    // placed, Set
    [
      "place {m:moved} , face-up on your field",
      ({ m }) => [moving("PLACE", m, { position: ["FACEUP"] })],
    ],
    [
      "place {m:moved} face-up on your field",
      ({ m }) => [moving("PLACE", m, { position: ["FACEUP"] })],
    ],
    [
      "place {m:moved} in your Pendulum Zone",
      ({ m }) => [moving("PLACE", m, { zones: ["PZONE"] })],
    ],
    // Placed face-up in a Spell & Trap Zone (szoneAsCardMod); a monster placed as a Continuous Spell/Trap is one while it
    // stays where it was placed
    [
      "place {m:moved} {z:szoneAsCardMod}",
      ({ m, z: { becomes, ...place } }) => [
        moving("PLACE", m, place),
        ...(becomes
          ? [
              moving("GIVE_EFFECT", m, {
                effect: given([{ effect: "CHANGE_TYPE", to: "THIS_CARD", value: becomes }]),
                until: ["LEAVES_FIELD"],
              }),
            ]
          : []),
      ],
    ],
    ["Set {m:moved}", ({ m }) => [moving("SET", m)]],
    // "directly" from the Deck: Set from there, not added to the hand first
    [
      "Set {s:quantifiedCardsOr} directly from your {l:placeList}",
      ({ s, l }) => [take("SET", pickOf(s.count, s.noun, where("OWN", l.places)))],
    ],
    [
      "Set {s:quantifiedCardsOr} directly from your {l:placeList} to your Spell & Trap Zone",
      ({ s, l }) => [take("SET", pickOf(s.count, s.noun, where("OWN", l.places)), { zones: ["SZONE"] })],
    ],
    // Activated from where it is, "directly" or not: put in its zone as its activation, which PLACE isn't
    ...["activate {s:quantifiedCardsOr} from your {l:placeList}", "activate {s:quantifiedCardsOr} directly from your {l:placeList}"].map(
      (words): Pattern => [
        words,
        ({ s, l }) => [take("ACTIVATE_CARD", pickOf(s.count, s.noun, where("OWN", l.places)))],
      ],
    ),
    // negated
    [
      "negate that effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
    ],
    [
      "negate that monster's effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
    ],
    [
      "negate the activation",
      () => [{ move: "NEGATE_ACTIVATION", cards: { who: "CHAIN_LINK" } }],
    ],
    [
      "negate the first effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "PREVIOUS_CHAIN_LINK" } }],
    ],
    [
      "negate the second effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
    ],
    // Its effects: the card mentioned last, as long as it stays face-up on the field, or for a while
    [
      "negate its effects",
      () => [
        back("GIVE_EFFECT", {
          effect: negated(),
          until: ["LEAVES_FIELD_OR_FLIPS"],
        }),
      ],
    ],
    [
      "negate its effects {u:cardEffectDuration}",
      ({ u }) => [back("GIVE_EFFECT", { effect: negated(), until: u })],
    ],
    [
      "negate the effects of {p:pick}",
      ({ p }) => [
        take("GIVE_EFFECT", p, {
          effect: negated(),
          until: ["LEAVES_FIELD_OR_FLIPS"],
        }),
      ],
    ],
    [
      "negate the effects of {p:pick} {u:cardEffectDuration}",
      ({ p, u }) => [take("GIVE_EFFECT", p, { effect: negated(), until: u })],
    ],
    [
      "negate the effects of {x:cardPhrase} {at:fromOrInPlaces} , equal to {v:amount}",
      ({ x, at, v }) => [
        take("GIVE_EFFECT", pickOf({ min: v, max: v }, x, at), {
          effect: negated(),
          until: ["LEAVES_FIELD_OR_FLIPS"],
        }),
      ],
    ],
    // "that face-up monster your opponent controls": only while it still is one
    [
      "negate the effects of that {x:cardNoun} your opponent controls {u:cardEffectDuration}",
      ({ x, u }) => [
        {
          move: "GIVE_EFFECT",
          cards: BACK_MONSTER,
          effect: negated(),
          until: u,
          requires: [
            {
              is: {
                cards: BACK_MONSTER,
                filter: {
                  ...withoutMonster(x.card),
                  ...(x.faceUp ? { states: ["FACEUP"] } : {}),
                  controller: "OPPONENT",
                },
              },
            },
          ],
        },
      ],
    ],
    // positions
    ...(
      [
        ["Defense Position", "FACEUP_DEFENSE"],
        ["face-up Defense Position", "FACEUP_DEFENSE"],
        ["face-down Defense Position", "FACEDOWN_DEFENSE"],
        ["Attack Position", "FACEUP_ATTACK"],
        ["face-up Attack Position", "FACEUP_ATTACK"],
      ] as const
    ).map(([words, position]): Pattern => [
      `change {m:moved} to ${words}`,
      ({ m }) => [moving("CHANGE_POSITION", m, { position: [position] })],
    ]),
    ["change its battle position", () => [back("CHANGE_POSITION")]],
    [
      "change that monster's battle position",
      () => [{ move: "CHANGE_POSITION", cards: BACK_MONSTER }],
    ],
    // revealed
    ["reveal {r:revealed}", ({ r }) => r],
    // Shown to its player (Duel.ConfirmCards(tp, ...)), as revealing shows the opponent
    ...(
      [
        ["hand", "HAND"],
        ["Extra Deck", "EXTRA"],
      ] as const
    ).map(
      ([words, place]): Pattern => [
        `look at your opponent's ${words}`,
        () => [take("REVEAL", { pick: "ALL", count: "ALL", from: { opponent: [place] }, card: {} }, { player: "OWN" })],
      ],
    ),
    [
      "reveal your entire hand",
      () => [
        take(
          "REVEAL",
          { pick: "ALL", count: "ALL", from: { own: ["HAND"] }, card: {} },
          { player: "OPPONENT" },
        ),
      ],
    ],
    // Levels, ATK
    // A card's Level, for a while or for as long as it stays face-up on the field ("increase that target's Level by 1")
    ...(
      [
        ["increase", 1],
        ["reduce", -1],
      ] as const
    ).flatMap(([verb, sign]) =>
      ["", " {u:cardEffectDuration}"].map((duration): Pattern => [
        `${verb} {r:numberedCard} Level by {n:number}${duration}`,
        ({ r, n, u }) => [
          {
            move: "GIVE_EFFECT",
            cards: r,
            effect: given([{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: sign * n }]),
            until: u ?? ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ]),
    ),
    [
      "reduce the Levels of {p:pick} by {n:number} {u:cardEffectDuration}",
      ({ p, n, u }) => [
        take("GIVE_EFFECT", p, {
          effect: given([
            { effect: "UPDATE_LEVEL", to: "THIS_CARD", value: -n },
          ]),
          until: u,
        }),
      ],
    ],
    // What a card is made to have: for a while, or for as long as it stays face-up on the field ("make this card gain ATK
    // equal to that monster's ATK")
    ["make {m:moved} {p:predicates}", ({ m, p }) => giving(m, p, ["LEAVES_FIELD_OR_FLIPS"])],
    ["make {m:moved} {p:predicates} {u:cardEffectDuration}", ({ m, p, u }) => giving(m, p, u)],
    // What a card has for a while: a rule's predicate, after the card and before how long ("this card gains ATK equal
    // to the destroyed monster's original ATK until the end of this turn")
    ["{m:moved} {p:predicate} {u:cardEffectDuration}", ({ m, p, u }) => giving(m, p, u)],
    ["{m:moved} {p:predicates} {u:cardEffectDuration}", ({ m, p, u }) => giving(m, p, u)],
    // Guarded against picks so pluralSubject in lingeringPlayerMove never overlaps ("all ... monsters you control")
    [
      "this turn , {m:moved} {p:predicate}",
      ({ m, p }) => (m.picked || m.tokenStats ? undefined : giving(m, p, UNTIL_END_OF_TURN)),
    ],
    [
      "for the rest of this turn , {m:moved} {p:predicate}",
      ({ m, p }) => (m.picked || m.tokenStats ? undefined : giving(m, p, UNTIL_END_OF_TURN)),
    ],
    ...["attacks", "battles"].flatMap((fights) =>
      ["battle damage", "damage"].map((dmg): Pattern => [
        `{d:battleDamageSide} ${dmg} from ${fights} involving {m:moved} {u:cardEffectDuration}`,
        ({ d, m, u }) => (m.picked || m.tokenStats ? undefined : giving(m, d, u)),
      ]),
    ),
    [
      "{x:cardPhrase} you currently control {p:predicates} {u:cardEffectDuration}",
      ({ x, p, u }) => giving(picked(pickOf("ALL", x, FIELD("OWN"))), p, u),
    ],
    [
      "it gains {n:number} ATK for each {c:counted}",
      ({ n, c }) => [
        back("GIVE_EFFECT", {
          effect: given([
            {
              effect: "UPDATE_ATTACK",
              to: "THIS_CARD",
              value: { fixed: { multiply: [n, c] } },
            },
          ]),
          until: ["LEAVES_FIELD_OR_FLIPS"],
        }),
      ],
    ],
    [
      "change that opponent's monster's ATK to {n:number} {u:cardEffectDuration}",
      ({ n, u }) => [
        back("GIVE_EFFECT", {
          effect: given([{ effect: "SET_ATTACK", to: "THIS_CARD", value: n }]),
          until: u,
        }),
      ],
    ],
    // zones, materials
    [
      "switch the locations of this card in your Main Monster Zone and the monster in your center Main Monster Zone",
      () => [
        self("SWAP_ZONES", {
          card: { places: ["MZONE"], numbers: { SEQUENCE: { max: 4 } } },
          to: { all: { from: { own: ["MZONE"] }, card: center() } },
        }),
      ],
    ],
    ...lifePoints("inflict", "damage to your opponent", "DAMAGE", "OPPONENT"),
    ...lifePoints("your opponent takes", "damage", "DAMAGE", "OPPONENT"),
    ...lifePoints("gain", "LP", "GAIN_LP", "OWN"),
    ...lifePoints("pay", "LP", "PAY_LP", "OWN"),
    [
      "pay {n:number} Life Points",
      ({ n }) => [{ move: "PAY_LP", amount: n, player: "OWN" }],
    ],
    // What is halved is the LP its player keeps, rounded up as a halving is, so the half paid is rounded down: from 125,
    // 62 is paid and 63 kept (ruling: fractions-round-up)
    [
      "pay half your LP",
      () => [
        {
          move: "PAY_LP",
          amount: { divide: [{ lifePoints: "OWN" }, 2], round: "DOWN" },
          player: "OWN",
        },
      ],
    ],
    [
      "detach {n:number} {w:xyzMaterial} from this card",
      ({ n }) => [
        take("DETACH", {
          pick: "CHOSEN",
          count: exactly(n),
          from: { own: ["OVERLAY"] },
          card: { among: [{ who: "MATERIALS_OF", of: THIS }] },
        }),
      ],
    ],
    // Zoodiac Gathering: excludes the activating Xyz Monster (CHAIN_LINK_CARD) rather than this Trap
    ...["another Xyz Monster you control", "another Xyz Monster ( s ) you control"].flatMap((from) =>
      ["{w:xyzMaterial} ( s )", "{w:xyzMaterial}"].map((mat): Pattern => [
        `detach ${mat} from ${from}`,
        () => [
          take("DETACH", {
            pick: "CHOSEN",
            count: { min: 1, max: 99 },
            from: { own: ["OVERLAY"] },
            card: {
              among: [
                {
                  who: "MATERIALS_OF",
                  of: {
                    all: {
                      from: { own: ["MZONE"] },
                      card: {
                        types: ["XYZ"],
                        states: ["FACEUP"],
                        except: [{ who: "CHAIN_LINK_CARD" }],
                      },
                    },
                  },
                },
              ],
            },
          }),
        ],
      ]),
    ),
  ],
  /**
   * Not destroyed the first time, a card mentioned before: "that face-up monster (on the field)" says no more than "that
   * monster", as what it is given ends once it leaves the field or is flipped face-down.
   */
  firstTimeMoveRule: (
    [
      ["{m:moved}", ({ m }: { m: Moved }) => m],
      ["that face-up monster", (): Moved => ({ cards: BACK_MONSTER })],
      ["that face-up monster on the field", (): Moved => ({ cards: BACK_MONSTER })],
    ] as const
  ).flatMap(([subject, moved]) =>
    ([false, true] as const).map((thisTurn): Pattern => [
      `the first time ${subject} would be destroyed {c:indestructableCause}${thisTurn ? " this turn" : ""} , it is not destroyed`,
      (slots) => notDestroyedOnce(moved(slots), slots.c, thisTurn),
    ]),
  ),
  /** How a Special Summon is made, after what it Summons, one way after another ("to your opponent's field in Attack Position"). */
  specialSummonMods: [
    ["{a:specialSummonMod}", ({ a }) => a],
    [
      "{a:specialSummonMod} {rest:specialSummonMods}",
      ({ a, rest }): Partial<MoveDraft> => {
        if (Object.keys(a).some((key) => key in rest))
          throw new NoReading("two of one way of Special Summoning");
        return { ...a, ...rest };
      },
    ],
  ],
  specialSummonMod: [
    ...(
      [
        ["in Defense Position", "FACEUP_DEFENSE"],
        ["in face-up Defense Position", "FACEUP_DEFENSE"],
        ["in face-down Defense Position", "FACEDOWN_DEFENSE"],
        ["in Attack Position", "FACEUP_ATTACK"],
        ["in face-up Attack Position", "FACEUP_ATTACK"],
      ] as const
    ).flatMap(([words, position]): Pattern[] => [
      [words, () => ({ position: [position] })],
      [`, ${words}`, () => ({ position: [position] })],
    ]),
    [
      "to your zone a Link Monster points to",
      (): Partial<MoveDraft> => ({ zones: ["LINKED"] }),
    ],
    ...["to the Extra Monster Zone", "to an Extra Monster Zone"].map(
      (words): [string, () => Partial<MoveDraft>] => [
        words,
        () => ({ zones: ["EMZONE"] }),
      ],
    ),
    // To the opponent's field: they control it, as a Token Summoned there (Nibiru's) does
    [
      "to your opponent's field",
      (): Partial<MoveDraft> => ({ player: "OPPONENT" }),
    ],
    [
      "( this is treated as {a:article} {f:frame} Summon )",
      ({ f }): Partial<MoveDraft> => ({ summonType: [f] }),
    ],
    ...[", ignoring its Summoning conditions", ", ignoring their Summoning conditions"].map(
      (words): [string, () => Partial<MoveDraft>] => [
        words,
        () => ({ ignoring: ["SUMMON_CONDITIONS"] }),
      ],
    ),
  ],
  /**
   * What the cards the move before it took get, after ", but": "it" and "its" are one card, "them" and "their" all of
   * them, as pronouns are (finish.ts).
   */
  butClause: [
    // It is banished instead of leaving the field any other way
    [
      "banish it when it leaves the field",
      (): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards: BACK_ONE,
          effect: given([
            {
              effect: "LEAVE_FIELD_REDIRECT",
              to: "THIS_CARD",
              value: "LOCATION_REMOVED",
            },
          ]),
          until: ["RESETS_REDIRECT"],
        },
      ],
    ],
    // A card Set this turn that can't be activated this turn, or for as long as it is there that turn (CANNOT_TRIGGER)
    [
      "it cannot be activated this turn",
      (): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards: BACK_ONE,
          effect: given([{ effect: "CANNOT_TRIGGER", to: "THIS_CARD" }]),
          until: UNTIL_END_OF_TURN,
        },
      ],
    ],
    // Negated while it stays face-up on the field (RESET_EVENT+RESETS_STANDARD)
    ...(
      [
        ["negate its effects", BACK_ONE],
        ["its effects are negated", BACK_ONE],
        ["negate their effects", BACK],
        ["their effects are negated", BACK],
      ] as const
    ).map(([words, cards]): [string, () => MoveDraft[]] => [
      words,
      () => [
        {
          move: "GIVE_EFFECT",
          cards,
          effect: negated(),
          until: ["LEAVES_FIELD_OR_FLIPS"],
        },
      ],
    ]),
    // Delayed End Phase moves on what the preceding move brought out ("but destroy/banish/... it during the End Phase")
    ...(
      [
        ["destroy {target}", "DESTROY", {}],
        ["banish {target}", "BANISH", {}],
        ["send {target} to the GY", "TO_GRAVE", {}],
        ["return {target} to the hand", "TO_HAND", {}],
        ["shuffle {target} into the Deck", "TO_DECK", { deckPlace: ["DECKSHUFFLE"] }],
      ] as [string, MoveName, Partial<MoveDraft>][]
    ).flatMap(([action, move, rest]) =>
      BUT_TARGETS.flatMap(([pronoun, cards]) =>
        ["during the End Phase", "during the End Phase of this turn"].map(
          (when): Pattern => [
            `${action.replace("{target}", pronoun)} ${when}`,
            () => [endPhaseMove([{ move, cards, ...rest }])],
          ],
        ),
      ),
    ),
  ],
  /** How long what a move gives a card lasts, after it: with a comma, in brackets, or neither. */
  cardEffectDuration: [
    ["until the end of this turn", () => UNTIL_END_OF_TURN],
    [", until the end of this turn", () => UNTIL_END_OF_TURN],
    ["( until the end of this turn )", () => UNTIL_END_OF_TURN],
    ["this turn", () => UNTIL_END_OF_TURN],
    // Until it leaves the field or is flipped face-down, and not again after: what it was given is gone by then
    ["while face-up on the field", () => ["LEAVES_FIELD_OR_FLIPS"]],
    ["while it is face-up on the field", () => ["LEAVES_FIELD_OR_FLIPS"]],
  ],
  /** Moves that last a while: effects given to a player, or to cards. */
  lingeringPlayerMove: [
    ["{d:playerDuration} , {r:rule}", ({ d, r }) => [forPlayer(r, d.times, d.until)]],
    ["for the rest of this turn {r:rule}", ({ r }) => [forPlayer(r)]],
    ["{r:rule} {d:playerDuration}", ({ d, r }) => [forPlayer(r, d.times, d.until)]],
    // A lock with how long it lasts between what it locks and what it spares
    [
      "{l:lock} {d:playerDuration} , {x:lockExcept}",
      ({ l, d, x }) => {
        const locked = excepting(l, x);
        return locked && [forPlayer(locked, d.times, d.until)];
      },
    ],
    ["{r:rule} this turn", ({ r }) => [forPlayer(r)]],
    ["until the end of the next turn , {r:rule}", ({ r }) => [forPlayer(r, 2)]],
    [
      "until the end of the next turn after this effect resolves , {r:rule}",
      ({ r }) => [forPlayer(r, 2)],
    ],
    [
      "until the end of the next turn after this card resolves , {r:rule}",
      ({ r }) => [forPlayer(r, 2)],
    ],
    ["this turn , {r:rule}", ({ r }) => [forPlayer(r)]],
    // "this turn" inside the rule it lasts for: a Normal Summon more ("during your Main Phase this turn, in addition to ...")
    [
      "you can Normal Summon {s:quantifiedCards} during your Main Phase this turn , {t:extraNormalSummonTail}",
      ({ s }) => {
        const rule = extraNormalSummon(s);
        return rule && [forPlayer(rule)];
      },
    ],
    [
      "until the end of this turn , their ATK's become halved",
      () => [
        back(
          "GIVE_EFFECT",
          {
            effect: given([
              {
                effect: holds("a-halved-atk-is-set-or-final")
                  ? "SET_ATTACK"
                  : "SET_ATTACK_FINAL",
                to: "THIS_CARD",
                value: {
                  fixed: {
                    divide: [
                      { number: "ATTACK", of: { who: "AFFECTED_CARD" } },
                      2,
                    ],
                    round: "UP",
                  },
                },
              },
            ]),
            until: UNTIL_END_OF_TURN,
          },
          BACK,
        ),
      ],
    ],
  ],
  /**
   * What applies once this card resolves, whatever else it did: a sentence of its own after the card's activation (a
   * rider, text.ts), or a clause after ", also" (act.ts), never the start of an effect.
   */
  afterCardResolves: [
    [
      "for the rest of this turn after this card resolves , {r:rule}",
      ({ r }) => [forPlayer(r)],
    ],
    [
      "{r:rule} for the rest of this turn after this card resolves",
      ({ r }) => [forPlayer(r)],
    ],
    // Between what a lock locks and what it spares (Kewl Tune Synchro's "You cannot Special Summon for the rest of this
    // turn after this card resolves, except Tuners"; A.I. Meet You's "You cannot activate monster effects ..., except
    // Cyberse monsters")
    [
      "{l:lock} for the rest of this turn after this card resolves , {x:lockExcept}",
      ({ l, x }) => {
        const locked = excepting(l, x);
        return locked && [forPlayer(locked)];
      },
    ],
  ],
  /**
   * How long an effect given to its player lasts, as forPlayer counts it: until the End Phase (this turn's), the end of
   * its player's next turn, or never ("for the rest of this Duel": Dominus Impulse's lock).
   */
  playerDuration: [
    ...["for the rest of this turn", "for the rest of this turn after this effect resolves"].map(
      (words): Pattern => [words, () => ({ times: 1, until: ["END_PHASE"] })],
    ),
    [
      "until the end of your next turn after this effect resolves",
      () => ({ times: 1, until: ["OWN_NEXT_TURN_END"] }),
    ],
    ["for the rest of this Duel", () => ({ times: 1, until: [] })],
  ],
  /** The monsters a Summon can use as material: every one that matches, in places. */
  usable: [
    [
      "{x:cardNoun} {at:fromOrInPlaces}",
      ({ x, at }): CardRef => {
        const { from, card } = pickOf(one, x, at);
        return { all: { from, card } };
      },
    ],
  ],
  fusionMaterial: ["material", "Fusion Material", "Fusion Materials"].map(
    (words): [string, () => true] => [words, () => true],
  ),
  /** An Xyz Monster's materials, in the old words and the new. */
  xyzMaterial: ["material", "materials", "Xyz Material", "Xyz Materials"].map(
    (words): [string, () => true] => [words, () => true],
  ),
  /** What a move takes: cards it picks, this card, or cards mentioned before ("it", "that card": one card; "them"). */
  moved: [
    ["{p:pick}", ({ p }) => picked(p)],
    ["{p:distinctPick}", ({ p }) => picked(p)],
    // The top cards of a Deck, which nobody chooses
    ...(
      [
        ["your", "own"],
        ["your opponent's", "opponent"],
        ["their", "opponent"],
      ] as const
    ).flatMap(([whose, side]): Pattern[] => [
      [
        `the top card of ${whose} Deck`,
        (): Moved => picked(deckTop(1, side)),
      ],
      [
        `the top {n:number} cards of ${whose} Deck`,
        ({ n }): Moved => picked(deckTop(n, side)),
      ],
    ]),
    ["this card", (): Moved => ({ cards: THIS })],
    [
      "this card from your {l:placeList}",
      ({ l }): Moved => ({ cards: THIS, where: l.places }),
    ],
    [
      "this card you control or from your GY",
      (): Moved => ({ cards: THIS, where: ["ONFIELD", "GRAVE"] }),
    ],
    ["this equipped card", (): Moved => ({ cards: THIS, where: ["SZONE"] })],
    ["it", (): Moved => ({ cards: BACK_ONE })],
    ["that card", (): Moved => ({ cards: BACK_ONE })],
    ["them", (): Moved => ({ cards: BACK })],
    ["that target", (): Moved => ({ cards: BACK_TARGET })],
    ["that monster", (): Moved => ({ cards: BACK_MONSTER })],
    ["that Special Summoned monster", (): Moved => ({ cards: { who: "EVENT_CARDS" } })],
    ["that Special Summoned monster ( s )", (): Moved => ({ cards: { who: "EVENT_CARDS" } })],
    ["those targets", (): Moved => ({ cards: BACK_TARGET })],
    // "them", said to be monsters (Berserk Archfiend's "target up to 2 face-up monsters ...; Special Summon this card ...,
    // and if you do, destroy those monsters")
    ["those monsters", (): Moved => ({ cards: BACK })],
    // Some of the cards a player was shown, from the place they looked at (Kewl Tune Crackle's "look at your opponent's
    // Extra Deck, and if you do, banish (face-up) 1 card from it"): its player choosing which
    ...["{n:number} card from it", "{n:number} cards from it"].map(
      (words): Pattern => [
        words,
        ({ n }): Moved => picked({ pick: "CHOSEN", count: exactly(n), from: {}, card: { among: [backTo("REVEAL")] } }),
      ],
    ),
    // Some of the cards mentioned last, its player choosing which ("excavate 2 cards ..., banish 1 of them")
    [
      "{n:number} of them",
      ({ n }): Moved =>
        picked({ pick: "CHOSEN", count: exactly(n), from: {}, card: { among: [BACK] } }),
    ],
    // What the effect excavated: all of it, cards picked among it, or the rest, which are the excavated cards still in
    // the Deck once the others have gone ("add 1 excavated card to your hand, also shuffle the rest into the Deck")
    ["the excavated cards", (): Moved => ({ cards: backTo("REVEAL") })],
    ...["{n:number} excavated {x:cardPhrase}", "up to {n:number} excavated {x:cardPhrase}"].map(
      (words, upTo): Pattern => [
        words,
        ({ n, x }): Moved => {
          const pick = pickOf(upTo ? { min: 1, max: n } : exactly(n), x, where("OWN", ["DECK"]));
          return picked({ ...pick, card: both(pick.card, { among: [backTo("REVEAL")] }) });
        },
      ],
    ),
    ...["the rest", "the remaining cards", "the other cards", "the other"].map((words): Pattern => [
      words,
      (): Moved =>
        picked({
          pick: "ALL",
          count: "ALL",
          from: { own: ["DECK"], opponent: ["DECK"] },
          card: { among: [backTo("REVEAL")] },
        }),
    ]),
    // A Token, by its name and its stats as printed: they say what its database row does, which konamiReader checks
    [
      "{n:number} {x:cardName} {s:tokenStats}",
      ({ n, x, s }): Moved | undefined =>
        x.length === 1
          ? {
              cards: { token: x[0] },
              ...(n > 1 ? { count: exactly(n) } : {}),
              tokenStats: s,
            }
          : undefined,
    ],
  ],
  /** A pick of cards that all have different names, the words after the cards or after their places. */
  distinctPick: [
    "{s:quantifiedCards} with different names {at:fromOrInPlaces}",
    "{s:quantifiedCards} {at:fromOrInPlaces} with different names",
    "{s:quantifiedCards} {at:fromOrInPlaces} , with different names",
  ].map((words): Pattern => [
    words,
    ({ s, at }): PickDraft => ({
      ...pickOf(s.count, s.noun, at),
      pickRequires: [allDifferent("NAME")],
    }),
  ]),
  /** A Token's stats as printed: "( Beast / EARTH / Level 1 / ATK 0 / DEF 0 )". */
  tokenStats: [
    [
      "( {r:race} / {a:attribute} / Level {n:number} / ATK {k:printedStat} / DEF {d:printedStat} )",
      ({ r, a, n, k, d }): TokenStats => ({
        race: r,
        attribute: a,
        level: n,
        atk: k,
        def: d,
      }),
    ],
  ],
  /** An ATK or DEF as printed: a number, or "?" (null), which an effect works out. */
  printedStat: [
    ["{n:number}", ({ n }): number => n],
    ["?", (): null => null],
  ],
  /** What a reveal shows the opponent: this card from the hand, and cards it picks. */
  revealed: [
    [
      "this card in your hand",
      () => [self("REVEAL", { where: ["HAND"], player: "OPPONENT" })],
    ],
    // "this card and 1 Tuner": another card than this one, which can be a Tuner too (Kewl Tune Rotary)
    [
      "this card and {s:quantifiedCards} in your hand",
      ({ s }) => [
        self("REVEAL", { where: ["HAND"], player: "OPPONENT" }),
        take(
          "REVEAL",
          pickOf(
            s.count,
            { ...s.noun, card: both(s.noun.card, { states: ["NOT_SELF"] }) },
            where("OWN", ["HAND"]),
          ),
          { player: "OPPONENT" },
        ),
      ],
    ],
    [
      "this card in your hand and {p:pick}",
      ({ p }) => [
        self("REVEAL", { where: ["HAND"], player: "OPPONENT" }),
        take("REVEAL", p, { player: "OPPONENT" }),
      ],
    ],
  ],
};
