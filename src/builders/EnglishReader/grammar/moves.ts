/** Moves: what a resolution or a cost does to cards and players. */
import type {
  Applied,
  CardNumber,
  CardFilter,
  CardRef,
  Condition,
  Count,
  MoveName,
  Place,
  Places,
  Property,
  Side,
  Value,
} from "../../../lib/cardSchema.js";
import { type Grammar, NoReading, type Pattern } from "../engine.js";
import {
  allBy,
  back,
  BACK,
  BACK_MONSTER,
  BACK_ONE,
  BACK_OPPONENT_MONSTER,
  BACK_TARGET,
  backTo,
  BATTLE_PHASE,
  both,
  center,
  countOf,
  exactly,
  forPlayer,
  given,
  located,
  type MoveDraft,
  negated,
  type Noun,
  type PartDraft,
  one,
  PICKED,
  type PickDraft,
  pickOf,
  type PrintedStats,
  self,
  sides,
  SOFT,
  take,
  THIS,
  THIS_PICK,
  thisIs,
  UNTIL_END_OF_TURN,
  type Where,
  withoutMonster,
} from "../phrases.js";
import {
  where,
  FIELD,
  FIELD_MONSTERS,
  IN_DECLARED_ZONE,
  MONSTERS,
  WHILE_TARGETING,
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
  type DelayedTiming,
  delayedPlayerMove,
  either,
  bothPicks,
  copiedEffects,
  type PickTail,
} from "./shared.js";

/**
 * The monsters a Summon can use as material: every one that matches, in places, its player's own face-down ones too, as
 * the game reveals them as it uses them (ruling: own-monsters-are-revealed-as-they-are-used).
 */
const usableIn = (noun: Noun, at: Where): CardRef => {
  const { from, card } = pickOf(one, noun, at, { revealed: true });
  return { all: { from, card } };
};

/** The Summon's materials include this card, or another ("including the equipped monster"). */
const including = (card: CardRef): Condition => ({
  contains: { group: { who: "SUMMON_MATERIALS", of: THIS_PICK }, card },
});
const INCLUDING_THIS = including(THIS);
/** A Type or Attribute that is the one this card's activation declared (cardSchema's DECLARED). */
const DECLARED = "DECLARED";

/** The cards a pick takes are all different by this ("with different names"; "each from your hand, Deck, and GY"). */
const allDifferent = (by: Property): Condition => ({
  compare: {
    value: { countOf: { different: { cards: THIS_PICK, by } } },
    is: "EQUAL",
    to: { countOf: { cards: THIS_PICK } },
  },
});
/** The cards a pick takes all share this property ("with the same Level"). */
const allSame = (by: Property): Condition => ({
  compare: {
    value: { countOf: { different: { cards: THIS_PICK, by } } },
    is: "EQUAL",
    to: 1,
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
 * that gives it resolves (fixed), where a continuous effect's is worked out as it applies; computed matching counts
 * convert to fixed countOf expressions.
 */
function giving(moved: Moved, rules: Rule[], until: string[], times?: number): MoveDraft[] {
  const once = (rule: Rule): Rule => {
    const { value } = rule;
    if (typeof value !== "object" || value === null) return rule;
    if ("computed" in value) {
      const { times: n, per } = value.computed;
      if (!("matching" in per)) throw new NoReading();
      const { from, card } = per.matching;
      const countVal: Value = { countOf: { matching: { count: 1, from, card, targetable: false } } };
      return { ...rule, value: { fixed: n === 1 ? countVal : { multiply: [n, countVal] } } };
    }
    return "value" in value ? { ...rule, value: { fixed: value.value } } : rule;
  };
  return [
    moving("GIVE_EFFECT", moved, {
      effect: given(onCards({ to: "THIS_CARD" }, rules.map(once))),
      until,
      ...(times && times > 1 ? { times } : {}),
    }),
  ];
}

/** Shared turn-based durations for player effects and lingering card effects. */
const TURN_DURATIONS: readonly {
  words: string;
  until: string[];
  times: number;
  cardDuration?: boolean;
  resolvesSuffix?: boolean;
  bracketed?: boolean;
}[] = [
  { words: "this turn", until: ["END_PHASE"], times: 1, cardDuration: true },
  { words: "for the rest of this turn", until: ["END_PHASE"], times: 1, cardDuration: true, resolvesSuffix: true },
  { words: "until the end of this turn", until: ["END_PHASE"], times: 1, cardDuration: true, resolvesSuffix: true, bracketed: true },
  { words: "until the end of the turn", until: ["END_PHASE"], times: 1, cardDuration: true, resolvesSuffix: true, bracketed: true },
  { words: "until the end of the next turn", until: ["END_PHASE"], times: 2, resolvesSuffix: true },
  { words: "until the end of your next turn", until: ["OWN_NEXT_TURN_END"], times: 1, cardDuration: true, resolvesSuffix: true },
  { words: "until the end of your opponent's turn", until: ["END_PHASE", "RESET_OPPO_TURN"], times: 1, cardDuration: true, resolvesSuffix: true, bracketed: true },
  { words: "until the End Phase", until: ["END_PHASE"], times: 1, cardDuration: true, bracketed: true },
  { words: "until the End Phase of your next turn", until: ["OWN_NEXT_TURN_END"], times: 1, cardDuration: true, resolvesSuffix: true },
  { words: "for the rest of this Duel", until: [], times: 1, resolvesSuffix: true },
];

/** Patterns pairing a duration kind with a rule or a lock + exception, shared by lingeringPlayerMove and afterCardResolves. */
const playerRulePatterns = (durationKind: string): Pattern[] => [
  [`{d:${durationKind}} , {r:rule}`, ({ d, r }) => [forPlayer(r, d.times, d.until)]],
  [`{r:ruleTrailing} {d:${durationKind}}`, ({ d, r }) => [forPlayer(r, d.times, d.until)]],
  [
    `{l:lock} {d:${durationKind}} , {x:lockExcept}`,
    ({ l, d, x }) => {
      const locked = excepting(l, x);
      return locked && [forPlayer(locked, d.times, d.until)];
    },
  ],
  [
    `{l:lock} , {x:lockExcept} , {d:${durationKind}}`,
    ({ l, d, x }) => {
      const locked = excepting(l, x);
      return locked && [forPlayer(locked, d.times, d.until)];
    },
  ],
];

/** A card's name, and what comes with it, copied from another card's (copiedName, copiedRules). */
interface CopiedName {
  cards: CardRef;
  rules: Rule[];
}

/**
 * A card's name copied from another card's, with what comes with it ("this card's name becomes that monster's original
 * name, and replace this effect with that monster's original effects"), for a while: one effect given to the card, as
 * Phantom of Chaos's script registers them together. Only an effect of this card can replace "this effect".
 */
const copying = ({ cards, rules }: CopiedName, more: Rule[], until: string[]): MoveDraft[] | undefined =>
  more.some((rule) => rule.replacing) && !("who" in cards && cards.who === "THIS_CARD")
    ? undefined
    : giving({ cards }, [...rules, ...more], until);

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

/**
 * A card's ATK halved until the end of the turn, rounded up as a halving is (ruling: fractions-round-up). Halving sets
 * the ATK to half its current value, over every earlier change, which stay wiped (SET_ATTACK_FINAL; ruling:
 * a-halved-atk-is-set-or-final).
 */
const halvedAttack = (cards: CardRef): MoveDraft =>
  back(
    "GIVE_EFFECT",
    {
      effect: given([
        {
          effect: "SET_ATTACK_FINAL",
          to: "THIS_CARD",
          value: { fixed: { divide: [{ number: "ATTACK", of: { who: "AFFECTED_CARD" } }, 2], round: "UP" } },
        },
      ]),
      until: UNTIL_END_OF_TURN,
    },
    cards,
  );
/** The monsters of a battle, which are those cards only while it lasts. */
const BATTLERS = new Set(["ATTACKER", "ATTACK_TARGET", "BATTLE_TARGET", "OWN_BATTLING_MONSTER", "OPPONENT_BATTLING_MONSTER"]);
/**
 * Propagates the preceding move's target to a `butClause` move when that move did not make its own pick.
 * A `PLAYER_EFFECT` wrapper never takes `cards`; instead, any inner `?back*` pronoun receives `last.cards`, or, for a
 * monster of a battle, which a later phase has no battle to name, the cards that move moved (Borreload Dragon's "take
 * control of it, but send it to the GY during the End Phase of the next turn").
 */
export function withButTarget(move: MoveDraft, last: MoveDraft): MoveDraft {
  if (last.picked || !last.cards) return move;
  if (move.move !== "PLAYER_EFFECT") return { ...move, cards: last.cards };
  const who = (last.cards as { who?: string }).who;
  const later: CardRef = who && BATTLERS.has(who) ? { moved: last.move } : last.cards;
  return {
    ...move,
    effect: move.effect && {
      ...move.effect,
      does: move.effect.does?.map((part) => ({
        ...part,
        moves: part.moves.map((inner) =>
          String((inner.cards as { ref?: string } | undefined)?.ref).startsWith("?back")
            ? { ...inner, cards: later }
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
    ["{a:move} , {b:move}", ({ a, b }) => [...a, ...b]],
    ["{a:move} , {b:move} , and {c:move}", ({ a, b, c }) => [...a, ...b, ...c]],
    // Three printed with commas alone ("reveal 3 …, your opponent randomly picks 1 for you to add to your hand, shuffle
    // the rest into the Deck")
    ["{a:move} , {b:move} , {c:move}", ({ a, b, c }) => [...a, ...b, ...c]],
    // Effect replacement ("make the activated effect become "Destroy 1 "Sky Striker Ace" Link Monster your opponent controls"":
    // Prototype Sky Striker Ace - Amatsu; Duel.ChangeChainOperation)
    ...["make the activated effect become", "make that effect become"].map(
      (lead): Pattern => [
        `${lead} " {r:resolution} "`,
        ({ r }): MoveDraft[] => [{ move: "CHANGE_EFFECT", parts: r }],
      ],
    ),
    // Lingering response lock on activations ("your opponent cannot activate cards or effects in response to your Spell
    // Card activations for the rest of this turn": Sky Striker Mecha Modules - Multirole)
    ...(
      [
        ["your opponent cannot", "YOU"],
        ["neither player can", "NONE"],
      ] as const
    ).flatMap(([who, canRespond]): Pattern[] =>
      (
        [
          [
            "your Spell Card activations",
            [{ player: { which: "REASON", is: "OWN" } }, { chainLink: { effectTypes: ["ACTIVATE"], types: ["SPELL"] } }],
          ],
          [
            "your Trap Card activations",
            [{ player: { which: "REASON", is: "OWN" } }, { chainLink: { effectTypes: ["ACTIVATE"], types: ["TRAP"] } }],
          ],
          [
            "your Spell / Trap Card activations",
            [
              { player: { which: "REASON", is: "OWN" } },
              { chainLink: { effectTypes: ["ACTIVATE"], types: ["SPELL", "TRAP"] } },
            ],
          ],
          [
            "the activation of your Spell Cards",
            [{ player: { which: "REASON", is: "OWN" } }, { chainLink: { effectTypes: ["ACTIVATE"], types: ["SPELL"] } }],
          ],
        ] as [string, Condition[]][]
      ).map(([activations, reqs]): Pattern => [
        `${who} activate cards or effects in response to ${activations} {d:playerDuration}`,
        ({ d }): MoveDraft[] => [
          {
            move: "PLAYER_EFFECT",
            player: "OWN",
            until: d.until,
            ...(d.times > 1 ? { times: d.times } : {}),
            effect: {
              kind: "AUTO",
              events: ["CHAINING"],
              eventOf: "ANY",
              requires: reqs,
              does: [
                {
                  moves: [{ move: "CHAIN_LIMIT", canRespond, until: ["THIS_CHAIN_LINK"] }],
                  optional: false,
                },
              ],
            },
          },
        ],
      ]),
    ),
    // What the cards it moved get ("Special Summon it, but negate its effects"): the move's own cards, or its pick, which
    // the pronoun refers back to once the pick has its id (finish.ts). A move of this card isn't a mention there, as a
    // cost that discards this card isn't what a later "that card" means
    ...["{m:move} , but {b:butClause}", "{m:move} but {b:butClause}", "{m:move} ( but {b:butClause} )"].map(
      (words): Pattern => [
        words,
        ({ m, b }): MoveDraft[] => {
          const last: MoveDraft = m[m.length - 1];
          return [...m, ...(b as MoveDraft[]).map((move) => withButTarget(move, last))];
        },
      ],
    ),
    // Relative restriction on the card(s) just moved/Summoned (", which cannot be Tributed": Hornet Drones)
    [
      "{m:move} , which {p:predicates}",
      ({ m, p }): MoveDraft[] => {
        const last: MoveDraft = m[m.length - 1];
        const target =
          last.cards && "token" in last.cards
            ? { cards: { moved: last.move } }
            : { cards: BACK_ONE };
        return [
          ...m,
          ...giving(target, p, ["LEAVES_FIELD_OR_FLIPS"]).map((move) =>
            last.cards && "token" in last.cards ? move : withButTarget(move, last),
          ),
        ];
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
      [
        `${during} {m:moved} {p:predicate} , also other monsters you control cannot attack`,
        ({ m, p }) =>
          m.picked || m.tokenStats
            ? undefined
            : [
                ...giving(m, p, UNTIL_END_OF_TURN),
                forPlayer([
                  {
                    effect: "CANNOT_ATTACK",
                    to: { places: { own: ["MZONE"] } },
                    cards: { except: [m.cards] },
                  },
                ]),
              ],
      ],
    ]),
    // Battle-scoped protection ("for that battle, neither monster can be destroyed by battle(, also you take no battle damage)")
    [
      "for that battle , neither monster can be destroyed by battle",
      (): MoveDraft[] =>
        giving(
          { cards: { cards: [{ who: "OWN_BATTLING_MONSTER" }, { who: "OPPONENT_BATTLING_MONSTER" }] } },
          [{ effect: "INDESTRUCTABLE_BATTLE", value: 1 }],
          ["DAMAGE"],
        ),
    ],
    [
      "for that battle , neither monster can be destroyed by battle , also you take no battle damage",
      (): MoveDraft[] => [
        ...giving(
          { cards: { cards: [{ who: "OWN_BATTLING_MONSTER" }, { who: "OPPONENT_BATTLING_MONSTER" }] } },
          [{ effect: "INDESTRUCTABLE_BATTLE", value: 1 }],
          ["DAMAGE"],
        ),
        forPlayer([{ effect: "AVOID_BATTLE_DAMAGE", to: { players: "OWN" }, value: 1 }], 1, ["DAMAGE"]),
      ],
    ],
    ["{t:lingeringPlayerMove}", ({ t }) => t],
  ],
  /**
   * A rule given to a card and one given to its player, both for the rest of this turn, which leads ("For the rest of this
   * turn, this card cannot attack, also you cannot Special Summon from the Extra Deck, except Fusion Monsters"). A sentence
   * of its own after an effect, it is still that effect's (a rider, text.ts: Lubellion the Searing Dragon's script applies
   * both as the Fusion Summon resolves), or a clause after a link (act.ts); never the start of an effect, as
   * afterCardResolves isn't, or the sentence would read as a Spell's activation too.
   */
  restOfTurnMoves: [
    [
      "{d:playerDuration} , {m:moved} {p:predicate} , also {r:rule}",
      ({ d, m, p, r }) => {
        if (m.picked || m.tokenStats || !d.until.length) return undefined;
        // Guard against overlapping with moves's `other monsters you control cannot attack` (which excludes m.cards, not THIS_CARD)
        const isOtherMonstersCannotAttack =
          r.length === 1 &&
          r[0].effect === "CANNOT_ATTACK" &&
          typeof r[0].to === "object" &&
          "places" in r[0].to &&
          r[0].to.places.own?.length === 1 &&
          r[0].to.places.own[0] === "MZONE" &&
          !r[0].to.places.opponent &&
          r[0].cards?.states?.length === 1 &&
          r[0].cards.states[0] === "NOT_SELF" &&
          Object.keys(r[0].cards).length === 1;
        if (isOtherMonstersCannotAttack && d.until.length === 1 && d.until[0] === "END_PHASE" && d.times === 1)
          return undefined;
        return [...giving(m, p, ["LEAVES_FIELD_OR_FLIPS", ...d.until], d.times), forPlayer(r, d.times, d.until)];
      },
    ],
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
    // Spell activation effect applied or copied (Witchcrafter Genni, Witchcrafter Pupils)
    ...[
      "this effect becomes that Spell's effect when that card is activated",
      "apply that Spell's activation effect",
      "apply that card's activation effect",
    ].map(
      (words): Pattern => [
        words,
        (): MoveDraft[] => [
          { move: "APPLY_EFFECT", cards: BACK_ONE, appliedEffect: { event: "ACTIVATE" } },
        ],
      ],
    ),
    // to the hand (cards taken from the opponent go to the effect player's hand, not their owner's)
    [
      "add {m:moved} to your hand",
      ({ m }) => [moving("TO_HAND", m, m.picked?.from.opponent ? { player: "OWN" } : {})],
    ],
    ["add {m:moved} to the hand", ({ m }) => [moving("TO_HAND", m)]],
    // to its owner's Extra Deck face-up, a Pendulum Monster's place there (Pendulum Treasure)
    ...["your Extra Deck", "the Extra Deck"].map(
      (deck): Pattern => [
        `add {m:moved} to ${deck} face-up`,
        ({ m }) => [moving("TO_EXTRA_FACEUP", m)],
      ],
    ),
    // Inverted object order with comma ("add to your hand, 1 of your "Thunder Dragon" cards...": Thunder Dragonroar)
    [
      "add to your hand , {p:pick}",
      ({ p }) => [take("TO_HAND", p, p.from.opponent ? { player: "OWN" } : {})],
    ],
    // Post-destination modifiers (pickTail) and "up to the number of ..." for destination verbs
    ...(
      [
        ["add", "to your hand", "TO_HAND", {}],
        ["send", "to the GY", "TO_GRAVE", {}],
        ["return", "to the hand", "TO_HAND", {}],
        ["shuffle", "into the Deck", "TO_DECK", { deckPlace: ["DECKSHUFFLE"] }],
      ] as [string, string, MoveName, Partial<MoveDraft>][]
    ).flatMap(([verb, dest, move, baseRest]): Pattern[] => {
      const rest = (p: PickDraft): Partial<MoveDraft> =>
        verb === "add" && p.from.opponent ? { ...baseRest, player: "OWN" } : baseRest;
      const withTail = (p: PickDraft, t: PickTail): PickDraft => {
        const mod = t.mod ? { ...p, card: both(p.card, t.mod) } : p;
        return t.exceptNames ? except(mod, t.exceptNames) : mod;
      };
      return [
        [
          `${verb} {p:pick} ${dest} {t:pickTail}`,
          ({ p, t }) => [take(move, withTail(p, t), rest(p))],
        ],
        [
          `${verb} {p:pick} ${dest} , {m:atkCompareMod}`,
          ({ p, m }) => [take(move, { ...p, card: both(p.card, m) }, rest(p))],
        ],
        ...[" ,", ""].map(
          (comma): Pattern => [
            `${verb} {x:cardPhrase} {at:fromOrInPlaces} ${dest}${comma} up to the number of {c:counted}`,
            ({ x, at, c }) => {
              const p = pickOf({ min: 1, max: c }, x, at);
              return [take(move, p, rest(p))];
            },
          ],
        ),
        ...[" ,", ""].map(
          (comma): Pattern => [
            `${verb} {x:cardPhrase} {at:fromOrInPlaces} ${dest}${comma} equal to the number {m:movedCountWord}`,
            ({ x, at, m }) => {
              const count: Value = { countOf: { moved: m } };
              const p = pickOf({ min: count, max: count }, x, at);
              return [take(move, p, rest(p))];
            },
          ],
        ),
      ];
    }),
    // Artmage Power Patron: "add 1 "Artmage" Spell/Trap from your Deck to your hand, with a different name from the cards in your GY"
    // Sky Striker Ace - Shizuku: "add 1 "Sky Striker" Spell from your Deck to your hand, with a name different from the cards in your GY"
    ...[
      "add {p:pick} to your hand , with a different name from the cards {at:fromOrInPlaces}",
      "add {p:pick} to your hand , with a name different from the cards {at:fromOrInPlaces}",
    ].map(
      (words): Pattern => [
        words,
        ({ p, at }) => [
          take(
            "TO_HAND",
            {
              ...p,
              card: both(p.card, {
                none: [
                  {
                    needs: [
                      {
                        count: 1,
                        from: sides(at.side, at.places),
                        card: { names: [{ code: { who: "CHECKED_CARD" } }] },
                        targetable: false,
                      },
                    ],
                  },
                ],
              }),
            },
            p.from.opponent ? { player: "OWN" } : {},
          ),
        ],
      ],
    ),
    // Where from before what ("add from your Deck to your hand, 1 "Fallen of Albaz", or 1 monster that mentions it, except
    // "Tri-Brigade Mercourier"")
    [
      "add from your {l:placeList} to your hand , {s:quantifiedCardsOr}",
      ({ l, s }) => [take("TO_HAND", pickOf(s.count, s.noun, where("OWN", l.places, l.faceUp)))],
    ],
    [
      "add from your {l:placeList} to your hand , {s:quantifiedCardsOr} , except {x:cardName}",
      ({ l, s, x }) => [take("TO_HAND", except(pickOf(s.count, s.noun, where("OWN", l.places, l.faceUp)), x))],
    ],
    ["return {m:moved} to the hand", ({ m }) => [moving("TO_HAND", m)]],
    ["return {m:moved} to the hand / Extra Deck", ({ m }) => [moving("TO_HAND", m)]],
    ["return {m:moved} to the hand or Extra Deck", ({ m }) => [moving("TO_HAND", m)]],
    ...["to the GY", "to your GY"].map(
      (gy): Pattern => [`return {m:moved} ${gy}`, ({ m }) => [moving("TO_GRAVE", m)]],
    ),
    // Acropolis: add the monster whose name was declared on activation (guarded by konamiReader's undeclared check)
    [
      "add that monster from your {l:placeList} to your hand",
      ({ l }) => [
        take(
          "TO_HAND",
          pickOf(one, { card: { types: ["MONSTER"], names: [{ declared: "CODE" }] }, monster: true }, where("OWN", l.places, l.faceUp)),
        ),
      ],
    ],
    // Ars Magna Acropolis: Special Summon the monster whose name was declared on activation (guarded by konamiReader's undeclared check)
    [
      "Special Summon that monster from your {l:placeList}",
      ({ l }) => [
        take(
          "SPECIAL_SUMMON",
          pickOf(one, { card: { types: ["MONSTER"], names: [{ declared: "CODE" }] }, monster: true }, where("OWN", l.places, l.faceUp)),
        ),
      ],
    ],
    // Return the highest/lowest ATK/DEF monster(s) on the field to the hand (Vanquish Soul Dr. Mad Love)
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
        `return the {n:number} {x:cardPhrase} with the ${ext} ${stat} {at:fromOrInPlaces} to the hand ( your choice , if tied )`,
        ({ n, x, at }) => {
          const base = pickOf(exactly(n), x, at);
          const allCard = both(base.card, { states: ["FACEUP"] });
          return [
            take("TO_HAND", {
              ...base,
              card: both(allCard, {
                among: [{ who, of: { all: { from: base.from, card: allCard } }, by }],
              }),
            }),
          ];
        },
      ]),
    ),
    // Special Summons
    ["Special Summon {m:moved}", ({ m }) => [moving("SPECIAL_SUMMON", m)]],
    // Summoned as a Tuner (White Aura Whale): Special Summon, then add TYPE_TUNER while face-up on the field
    [
      "Special Summon {m:moved} as a Tuner",
      ({ m }) => {
        const summon = moving("SPECIAL_SUMMON", m);
        const tuner: MoveDraft = withButTarget(
          {
            move: "GIVE_EFFECT",
            cards: BACK_ONE,
            effect: given([{ effect: "ADD_TYPE", to: "THIS_CARD", value: "TYPE_TUNER" }]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
          summon,
        );
        return [summon, tuner];
      },
    ],
    // Summoned as a monster: only this card, a Spell or Trap that becomes one
    [
      "Special Summon {p:pick} , with a different name than the returned monster {z:specialSummonMods}",
      ({ p, z }) => [
        take(
          "SPECIAL_SUMMON",
          { ...p, card: both(p.card, { relations: [{ property: "NAME", differsFrom: backTo("TO_HAND") }] }) },
          z,
        ),
      ],
    ],
    [
      "Special Summon {p:pick} {x:specialSummonMods} {t:pickTail}",
      ({ p, x, t }) => {
        const mod = t.mod ? { ...p, card: both(p.card, t.mod) } : p;
        return [take("SPECIAL_SUMMON", t.exceptNames ? except(mod, t.exceptNames) : mod, x)];
      },
    ],
    [
      "Special Summon {m:moved} {x:specialSummonMods}",
      ({ m, x }) =>
        x.monster && (m.cards as { who?: string } | undefined)?.who !== "THIS_CARD" ? undefined : [moving("SPECIAL_SUMMON", m, x)],
    ],
    // Will of the Salamangreat: "Special Summon "Salamangreat" monster(s) from your hand and/or GY in Defense Position, up to the number of that monster's Link Rating"
    ...["", " ( s )"].flatMap((plural) =>
      [
        `Special Summon {x:cardPhrase}${plural} {at:fromOrInPlaces} {m:specialSummonMods} , up to {c:numberedCard} {s:cardStat}`,
        `Special Summon {x:cardPhrase}${plural} {at:fromOrInPlaces} {m:specialSummonMods} , up to the number of {c:numberedCard} {s:cardStat}`,
      ].map(
        (words): Pattern => [
          words,
          ({ x, at, m, c, s }) =>
            m.monster
              ? undefined
              : [take("SPECIAL_SUMMON", pickOf({ min: 1, max: { number: s, of: c } }, x, at), m)],
        ],
      ),
    ),
    [
      "Special Summon both {a:moved} and {b:moved}",
      ({ a, b }: { a: Moved; b: Moved }): MoveDraft[] | undefined =>
        !a.picked && !b.picked ? undefined : [moving("SPECIAL_SUMMON", a), moving("SPECIAL_SUMMON", b)],
    ],
    [
      "Special Summon both {a:moved} and {b:moved} {x:specialSummonMods}",
      ({ a, b, x }: { a: Moved; b: Moved; x: Partial<MoveDraft> }): MoveDraft[] | undefined =>
        x.monster || (!a.picked && !b.picked)
          ? undefined
          : [moving("SPECIAL_SUMMON", a, x), moving("SPECIAL_SUMMON", b, x)],
    ],
    [
      "Special Summon {x:specialSummonMods} , both {a:moved} and {b:moved}",
      ({ a, b, x }: { a: Moved; b: Moved; x: Partial<MoveDraft> }): MoveDraft[] | undefined =>
        x.monster || (!a.picked && !b.picked)
          ? undefined
          : [moving("SPECIAL_SUMMON", a, x), moving("SPECIAL_SUMMON", b, x)],
    ],
    // Choosing 1 card on resolution without moving it (Necromancer of Dragon Magic: "choose 1 non-Fusion Monster in your GY ...";
    // restricted to 1 card so it never overlaps Kewl Tune Remix's "choose 2 ..., add 1 of them ..., Special Summon the other")
    [
      "choose {p:pick}",
      ({ p }) => (p.count !== "ALL" && p.count.min === 1 && p.count.max === 1 ? [take("CHOOSE", p)] : undefined),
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
    // Synchro / Xyz / Link Summons
    ...(
      [
        ["Synchro", "SYNCHRO"],
        ["Xyz", "XYZ"],
        ["Link", "LINK"],
      ] as const
    ).flatMap(([word, type]): Pattern[] => {
      const move = `${type}_SUMMON` as MoveName;
      const pickedExtra = (s?: { count: Count | "ALL"; noun: Noun }) =>
        s
          ? pickOf(s.count, s.noun, where("OWN", ["EXTRA"]))
          : pickOf(one, { card: { types: [type] }, monster: true }, where("OWN", ["EXTRA"]));
      return [
        [`${word} Summon {s:quantifiedCardsOr}`, ({ s }) => [take(move, pickedExtra(s))]],
        ...["", " {s:quantifiedCardsOr}"].flatMap((target): Pattern[] => [
          [
            `${word} Summon${target} using this card you control`,
            ({ s }) => [take(move, pickedExtra(s), { to: THIS })],
          ],
          [
            `${word} Summon${target} using only this card you control and that target`,
            ({ s }) => [take(move, pickedExtra(s), { to: { cards: [THIS, BACK_TARGET] } })],
          ],
          ...["those {n:number} monsters", "those monsters"].map(
            (mats): Pattern => [
              `${word} Summon${target} using only ${mats}`,
              ({ s }) => [take(move, pickedExtra(s), { to: BACK })],
            ],
          ),
          ...["", " , except {x:cardNames}"].flatMap((exc) =>
            ["", "by "].flatMap((by) =>
              ["", " as material"].map(
                (asMat): Pattern => [
                  `${word} Summon${target}${exc}${exc ? " ," : ""} ${by}using only that opponent's monster and this card you control${asMat}`,
                  ({ s, x }) => {
                    const base = pickedExtra(s);
                    const pick = x ? { ...base, card: both(base.card, { none: [{ names: x }] }) } : base;
                    return [take(move, pick, { to: { cards: [BACK_MONSTER, THIS] } })];
                  },
                ],
              ),
            ),
          ),
          ...(
            [
              ["monsters", { types: ["MONSTER"] }],
              ["materials", {}],
            ] as [string, CardFilter][]
          ).flatMap(([noun, card]) =>
            ["", " as material"].flatMap((asMat) =>
              ["", " , including this card"].map(
                (incl): Pattern => [
                  `${word} Summon${target} using ${noun} you control${asMat}${incl}`,
                  ({ s }) => [
                    take(move, pickedExtra(s), {
                      to: { all: { from: { own: ["MZONE"] }, card } },
                      ...(incl ? { requires: [INCLUDING_THIS] } : {}),
                    }),
                  ],
                ],
              ),
            ),
          ),
        ]),
      ];
    }),
    // K9-X Forced Release: Rank-Up Xyz Summon from Extra Deck using a targeted monster you control
    [
      "Special Summon from your Extra Deck , {s:quantifiedCards} with a different name , by using that monster you control ( this is treated as an Xyz Summon , transfer its materials to the Summoned monster )",
      ({ s }) => [
        take(
          "SPECIAL_SUMMON",
          pickOf(
            s.count,
            {
              ...s.noun,
              card: both(s.noun.card, {
                relations: [{ property: "NAME", differsFrom: BACK_MONSTER }],
              }),
            },
            where("OWN", ["EXTRA"]),
          ),
          { summonType: ["XYZ"], to: BACK_MONSTER },
        ),
      ],
    ],
    // CXyz N.As.Ch. Knight: Rank-Up Xyz Summon from Extra Deck using this (face-up) card you control
    ...[
      "using this face-up card you control",
      "using this card you control",
      "by using this face-up card you control",
      "by using this card you control",
    ].map(
      (usingThis): Pattern => [
        `Special Summon from your Extra Deck , {s:quantifiedCards} , ${usingThis} ( this is treated as an Xyz Summon , transfer its materials to the Summoned monster )`,
        ({ s }) => [
          take(
            "SPECIAL_SUMMON",
            pickOf(s.count, s.noun, where("OWN", ["EXTRA"])),
            {
              summonType: ["XYZ"],
              to: THIS,
              ...(usingThis.includes("face-up")
                ? { requires: [thisIs({ places: ["MZONE"], states: ["FACEUP"] })] }
                : {}),
            },
          ),
        ],
      ],
    ),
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
    // Ritual Summon with Tributing and/or an additional material move (Reinzwurm Amurusa/Carcasas/Luvian:
    // "by Tributing monsters from your hand or field, and/or shuffling Insect and/or Dragon monsters from your GY into the Deck, whose total Levels equal or exceed its Level")
    ...(
      [
        ["shuffling {y:cardNoun} {yat:fromOrInPlaces} into the Deck", "TO_DECK"],
        ["banishing {y:cardNoun} {yat:fromOrInPlaces}", "BANISH"],
      ] as const
    ).map(
      ([altWords, materialMove]): Pattern => [
        `Ritual Summon {p:pick} , by Tributing {x:cardNoun} {at:fromOrInPlaces} , and / or ${altWords} , whose total Levels equal or exceed its Level`,
        ({ p, x, at, y, yat }) => {
          const tributes = tribute(one, x, at);
          const extra = pickOf(one, y, yat);
          return [
            take("RITUAL_SUMMON", p, {
              to: { all: { from: tributes.from, card: tributes.card } },
              extraMaterials: [
                { to: { all: { from: extra.from, card: extra.card } }, materialMove },
              ],
              levels: "AT_LEAST",
            }),
          ];
        },
      ],
    ),
    // Tributes are monsters, from the field unless it says the hand too
    ["Tribute this card", () => [self("TRIBUTE")]],
    [
      "Tribute this card from your {l:placeList}",
      ({ l }) => [self("TRIBUTE", { where: l.places })],
    ],
    // Only while it is what its words say (Laevatein, Generaider Boss of Shadows's "Tribute this Xyz Summoned card")
    [
      "Tribute this {f:frame} Summoned card",
      ({ f }) => [self("TRIBUTE", { requires: [thisIs({ summonedBy: [f] })] })],
    ],
    ["Tribute {p:tributes}", ({ p }) => [take("TRIBUTE", p)]],
    [
      "Tribute {s:quantifiedCards}",
      ({ s }) => [take("TRIBUTE", tribute(s.count, s.noun, FIELD("OWN")))],
    ],
    // Tribute a previously referenced card/target (Teardrop the Rikka Queen: "Tribute it")
    [
      "Tribute {m:moved}",
      ({ m }: { m: Moved }): MoveDraft[] | undefined =>
        m.picked || (m.cards as { who?: string } | undefined)?.who === "THIS_CARD"
          ? undefined
          : [moving("TRIBUTE", m)],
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
    // At most 1 material from each place (Splendor of the Winter Raven Witch: "using up to 1 "Winter Raven" monster each from your hand, Extra Deck, and/or field")
    [
      "Fusion Summon {p:pick} , using up to 1 {x:cardNoun} each {at:fromOrInPlaces}",
      ({ p, x, at }) => [
        take("FUSION_SUMMON", p, {
          to: usableIn(x, at),
          requires: [
            {
              compare: {
                value: {
                  countOf: { different: { cards: { who: "SUMMON_MATERIALS", of: THIS_PICK }, by: "PLACE" } },
                },
                is: "EQUAL",
                to: { countOf: { cards: { who: "SUMMON_MATERIALS", of: THIS_PICK } } },
              },
            },
          ],
        }),
      ],
    ],
    // Exact material count ("using 2 monsters from your hand, Deck, or field": Branded Fusion)
    [
      "Fusion Summon {p:pick} , using {n:number} {u:usable}",
      ({ p, n, u }) => [
        take("FUSION_SUMMON", p, {
          to: u,
          requires: [
            {
              compare: {
                value: { countOf: { cards: { who: "SUMMON_MATERIALS", of: THIS_PICK } } },
                is: "EQUAL",
                to: n,
              },
            },
          ],
        }),
      ],
    ],
    // Fallen of Albaz: using monsters on either field, including this card, but no other monsters you control
    ...[" ,", ""].map((comma): Pattern => [
      `Fusion Summon {p:pick}${comma} using {u:usable} , including this card , but you cannot use other monsters you control as material`,
      ({ p, u }) => [
        take("FUSION_SUMMON", p, {
          to: u,
          requires: [
            INCLUDING_THIS,
            {
              not: {
                atLeast: 1,
                of: {
                  among: {
                    cards: { who: "SUMMON_MATERIALS", of: THIS_PICK },
                    card: { controller: "OWN", places: ["MZONE"], states: ["NOT_SELF"] },
                  },
                },
              },
            },
          ],
        }),
      ],
    ]),
    [
      "Fusion Summon {p:pick} , using this card you control and {u:usable}",
      ({ p, u }) => [take("FUSION_SUMMON", p, { to: u, requires: [INCLUDING_THIS] })],
    ],
    [
      "Fusion Summon {p:pick} , using {u:usable} as {w:fusionMaterial}",
      ({ p, u }) => [take("FUSION_SUMMON", p, { to: u })],
    ],
    // Conditional extra Fusion material pool when Summoning a matching Fusion Monster (Invocation, Invocation - "Sword")
    ...[
      "Fusion Summon {p:pick} , using {u:usable} as {w:fusionMaterial} . If Summoning {s:quantifiedCards} this way , you can also {g:extraFusionMaterials}",
      "Fusion Summon {p:pick} , using {u:usable} . If Summoning {s:quantifiedCards} this way , you can also {g:extraFusionMaterials}",
    ].map(
      (words): Pattern => [
        words,
        ({ p, u, s, g }): MoveDraft[] | undefined =>
          s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
            ? undefined
            : [
                take("FUSION_SUMMON", p, {
                  to: u,
                  extraMaterials: [{ for: withoutMonster(s.noun.card), ...g }],
                }),
              ],
      ],
    ),
    ...(
      [
        ["this card", INCLUDING_THIS],
        ["the equipped monster", including({ who: "EQUIPPED_MONSTER" })],
      ] as const
    ).map(
      ([words, includes]): Pattern => [
        `Fusion Summon {p:pick} , using {u:usable} as {w:fusionMaterial} , including ${words}`,
        ({ p, u }) => [take("FUSION_SUMMON", p, { to: u, requires: [includes] })],
      ],
    ),
    // Its materials banished, or shuffled into the Deck, instead of sent to the GY (materialMove), including this card or not
    ...["", " , including this card"].map(
      (including): Pattern => [
        `Fusion Summon {p:pick} , by {g:fusionMaterialMove}${including}`,
        ({ p, g }) => [take("FUSION_SUMMON", p, { ...g, ...(including ? { requires: [INCLUDING_THIS] } : {}) })],
      ],
    ),
    // Necromancer of Dragon Magic: "Fusion Summon the revealed Fusion Monster, by banishing its materials from your hand, field, and/or GY"
    [
      "Fusion Summon the revealed Fusion Monster , by {g:fusionMaterialMove}",
      ({ g }) => [{ move: "FUSION_SUMMON", cards: backTo("REVEAL"), ...g }],
    ],
    // W:P Fancy Ball: Link Summon, optionally using 1 Link-2 or lower opponent's monster if this card is used
    [
      "Link Summon {s:quantifiedCards} , and if this card you control would be used as material for that Link Summon , you can also use {t:quantifiedCards} {at:fromOrInPlaces}",
      ({ s, t, at }) => [
        take("LINK_SUMMON", pickOf(s.count, s.noun, where("OWN", ["EXTRA"])), {
          extraMaterials: [
            {
              to: usableIn(t.noun, at),
              ...(t.count !== "ALL" ? { count: t.count } : {}),
            },
          ],
        }),
      ],
    ],
    // to the GY
    ["send {m:moved} to the GY", ({ m }) => [moving("TO_GRAVE", m)]],
    // Including this card or a matching card after "to the GY" (Reinzwurm Gigalovendra, Reinzwurm Butterfly)
    [
      "send {p:pick} to the GY , including this card",
      ({ p }) => [
        moving("TO_GRAVE", {
          cards: PICKED,
          picked: {
            ...p,
            pickRequires: [...(p.pickRequires ?? []), { contains: { group: THIS_PICK, card: THIS } }],
          },
          ...(p.from.own?.length && !p.from.opponent ? { where: p.from.own } : {}),
        }),
      ],
    ],
    [
      "send {p:pick} to the GY , including {s:quantifiedCards}",
      ({ p, s }) =>
        s.count === "ALL" || s.pluralOptional
          ? undefined
          : [
              take("TO_GRAVE", {
                ...p,
                pickRequires: [
                  ...(p.pickRequires ?? []),
                  { atLeast: s.count.min, of: { among: { cards: THIS_PICK, card: s.noun.card } } },
                ],
              }),
            ],
    ],
    // Each to its owner's GY, as every card goes (Ningirsu the World Chalice Warrior's "send 1 card from each player's
    // field to the GYs")
    ["send {m:moved} to the GYs", ({ m }) => [moving("TO_GRAVE", m)]],
    // Opponent forced to send a card from zones adjacent to a target (Maple Maiden)
    [
      "your opponent must send {n:number} card from among its adjacent Monster Zones or Spell & Trap Zones to the GY",
      ({ n }) => [
        take(
          "TO_GRAVE",
          {
            pick: "CHOSEN",
            count: exactly(n),
            from: { own: ["ONFIELD"], opponent: ["ONFIELD"] },
            card: { adjacentTo: BACK_TARGET },
          },
          { by: "OPPONENT", doneBy: "OPPONENT" },
        ),
      ],
    ],
    // Sun God of Darkness: opponent must send monsters in the declared opponent Main Monster Zones to the GY (REASON_RULE)
    [
      "your opponent must send monsters in those zones to the GY",
      () => [
        take(
          "TO_GRAVE",
          {
            pick: "ALL",
            count: "ALL",
            from: { opponent: ["MZONE"] },
            card: { states: ["IN_CHOSEN_ZONES"] },
          },
          { by: "OPPONENT", doneBy: "OPPONENT", reasons: ["RULE"] },
        ),
      ],
    ],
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
    // W:P Fancy Ball cost: banish this card that was Special Summoned this turn until the End Phase
    [
      "banish this card that was Special Summoned this turn until the End Phase",
      (): MoveDraft[] => [
        self("BANISH", {
          until: ["END_PHASE"],
          requires: [thisIs({ summonedBy: ["SPECIAL"], states: ["ARRIVED_THIS_TURN"] })],
        }),
      ],
    ],
    // banished: face-up, as "( face-up )" says too; for a while, until it comes back at the End Phase, in brackets or not
    ...["", "( face-up ) "].flatMap((faceUp) =>
      (
        [
          ["", {}],
          [" , face-up", { position: ["FACEUP"] }],
          [" until the End Phase", { until: ["END_PHASE"] }],
          [" , until the End Phase", { until: ["END_PHASE"] }],
          [" ( until the End Phase )", { until: ["END_PHASE"] }],
          [" face-up , until the End Phase", { position: ["FACEUP"], until: ["END_PHASE"] }],
          [" until your opponent's next End Phase", { until: ["OPPONENT_NEXT_END_PHASE"] }],
          [" , until your opponent's next End Phase", { until: ["OPPONENT_NEXT_END_PHASE"] }],
        ] as [string, Partial<MoveDraft>][]
      ).map(
        ([lasting, rest]): Pattern => [
          `banish ${faceUp}{m:moved}${lasting}`,
          ({ m }) => [moving("BANISH", m, { ...(faceUp ? { position: ["FACEUP"] } : {}), ...rest })],
        ],
      ),
    ),
    // banished face-down, which only its player sees (Pot of Desires's "Banish 10 cards from the top of your Deck, face-down")
    ["banish {m:moved} , face-down", ({ m }) => [moving("BANISH", m, { position: ["FACEDOWN"] })]],
    ["banish {m:moved} ( face-down )", ({ m }) => [moving("BANISH", m, { position: ["FACEDOWN"] })]],
    ["banish {m:moved} face-down", ({ m }) => [moving("BANISH", m, { position: ["FACEDOWN"] })]],
    ["you banish {m:moved}", ({ m }) => [moving("BANISH", m)]],
    // Redirecting a card on the field (Snopios: "target 1 face-up card on the field; banish it when it leaves the field")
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
    // K9-X "Werewolf": banish up to N cards each from opponent's places (at most N per place)
    [
      "banish up to {n:number} {x:cardNoun} each from your opponent's {a:place} and {b:place}",
      ({ n, x, a, b }) => {
        const places = [...a.places, ...b.places];
        const pick: PickDraft = {
          ...pickOf({ min: 1, max: n * places.length }, x, where("OPPONENT", places)),
          pickRequires: [allDifferent("PLACE")],
        };
        return [take("BANISH", pick)];
      },
    ],
    // Swordsoul Supreme Sovereign - Chengying: banish 1 card each from both opponent's field and GY
    [
      "banish {n:number} {x:cardNoun} each from both your opponent's {a:place} and {b:place}",
      ({ n, x, a, b }) => {
        if (n !== 1) return undefined;
        const places = [...a.places, ...b.places];
        const pick: PickDraft = {
          ...pickOf(exactly(places.length), x, where("OPPONENT", places)),
          pickRequires: [allDifferent("PLACE")],
        };
        return [take("BANISH", pick)];
      },
    ],
    [
      "banish both until the End Phase",
      () => [back("BANISH", { until: ["END_PHASE"] }, BACK)],
    ],
    [
      "banish ( face-down ) {m:moved}",
      ({ m }) =>
        m.cards === BACK_MONSTER ? undefined : [moving("BANISH", m, { position: ["FACEDOWN"] })],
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
    // An attack right after the one it made, at the same or another monster (Duel.ChainAttack: Fossil Warrior Skull
    // Knight's "this card can make a second attack in a row")
    ...["this card can make a second attack in a row", "this card can attack again in a row"].map(
      (words): Pattern => [words, (): MoveDraft[] => [self("ATTACK_AGAIN")]],
    ),
    // Control of the cards, for the effect's player or opponent: for good, or until the End Phase of this turn
    ["take control of {m:moved}", ({ m }) => [moving("TAKE_CONTROL", m)]],
    // The monster this card battles, moved to a zone this card points to (Borreload Dragon's script: GetControl with its
    // linked zones)
    [
      "place that opponent's monster in a zone this card points to and take control of it",
      (): MoveDraft[] => [
        { move: "TAKE_CONTROL", cards: { who: "OPPONENT_BATTLING_MONSTER" }, zones: ["LINKED_BY_THIS"] },
      ],
    ],
    [
      "take control of {m:moved} until the End Phase",
      ({ m }) => [moving("TAKE_CONTROL", m, { until: ["END_PHASE"] })],
    ],
    [
      "give control of {m:moved} to your opponent",
      ({ m }) => [moving("TAKE_CONTROL", m, { player: "OPPONENT" })],
    ],
    ...[
      "give control of {m:moved} to your opponent ( until the End Phase )",
      "give control of {m:moved} to your opponent until the End Phase",
    ].map(
      (words): Pattern => [
        words,
        ({ m }) => [moving("TAKE_CONTROL", m, { player: "OPPONENT", until: ["END_PHASE"] })],
      ],
    ),
    [
      "change control of this card by moving it to one of your opponent's Main Monster Zones in this card's adjacent columns",
      () => [self("TAKE_CONTROL", { player: "OPPONENT", zones: ["ADJACENT_COLUMNS"] })],
    ],
    [
      "the owner of this card Special Summons {s:quantifiedCardsOr} from their {l:placeList}",
      ({ s, l }) => [
        take("SPECIAL_SUMMON", pickOf(s.count, s.noun, where("OWN", l.places)), { ofOwner: true }),
      ],
    ],
    // Worldsea Dragon Zealantis: Special Summon as many monsters as possible banished by this effect, to their owners' fields
    [
      "Special Summon as many monsters as possible that were banished by this effect , to their owners' fields , face-up , or in face-down Defense Position",
      (): MoveDraft[] => [
        {
          move: "SPECIAL_SUMMON",
          cards: { moved: "BANISH" },
          pick: "ALL",
          ofOwner: true,
          position: ["FACEUP", "FACEDOWN_DEFENSE"],
        },
      ],
    ],
    // destroyed
    // Azalea, Tiki Curse: "destroy that opponent's monster" (kept out of `moved` so it doesn't overlap `banish (face-down) that opponent's monster`)
    ["destroy that opponent's monster", () => [back("DESTROY", {}, BACK_OPPONENT_MONSTER)]],
    ["destroy {m:moved}", ({ m }) => [moving("DESTROY", m)]],
    // equipped: a card, to a monster mentioned before, or to a monster chosen as it resolves (Tails of the Fairy Tails)
    ...["", " as an Equip Spell", " as an Equip Card"].map(
      (asEquip): Pattern => [
        `equip {m:moved} to {t:moved}${asEquip}`,
        ({ m, t }): MoveDraft[] | undefined =>
          t.picked
            ? m.picked
              ? undefined
              : [take("CHOOSE", t.picked), moving("EQUIP", m, { to: BACK_ONE })]
            : [moving("EQUIP", m, { to: t.cards })],
      ],
    ),
    ...["as an Equip Spell", "as an Equip Card"].map(
      (asEquip): Pattern => [
        `equip {m:moved} to {t:moved} ${asEquip} that gives it {n:number} {s:stats}`,
        ({ m, t, n, s }): MoveDraft[] | undefined => {
          if (m.picked && t.picked) return undefined;
          const equip = t.picked
            ? [take("CHOOSE", t.picked), moving("EQUIP", m, { to: BACK_ONE })]
            : [moving("EQUIP", m, { to: t.cards })];
          return [
            ...equip,
            moving("GIVE_EFFECT", m, {
              effect: given(
                (s as string[]).map((stat) => ({
                  effect: `UPDATE_${stat}`,
                  to: "EQUIPPED_MONSTER",
                  value: n,
                })),
              ),
              until: ["LEAVES_FIELD_OR_FLIPS"],
            }),
          ];
        },
      ],
    ),
    ...["", " as an Equip Spell", " as an Equip Card"].map(
      (asEquip): Pattern => [
        `equip {t:moved} with {m:moved}${asEquip}`,
        ({ t, m }): MoveDraft[] | undefined =>
          t.picked ? undefined : [moving("EQUIP", m, { to: t.cards })],
      ],
    ),
    [
      "equip {m:moved} to {t:moved} that can equip to it",
      ({ m, t }): MoveDraft[] | undefined =>
        t.picked ? undefined : [moving("EQUIP", m, { to: t.cards })],
    ],
    // Relinquished Anima: equip with a max limit on cards equipped by this card's own effect
    [
      "equip {m:moved} to {t:moved} ( max . {n:number} )",
      ({ m, t, n }): MoveDraft[] | undefined =>
        t.picked
          ? undefined
          : [
              moving("EQUIP", m, {
                to: t.cards,
                requires: [
                  { not: { atLeast: n, of: { cards: { who: "EQUIPPED_BY_THIS", of: t.cards } } } },
                ],
              }),
            ],
    ],
    // attached as material, to an Xyz Monster mentioned before or chosen as it resolves ("as material" or not: attaching makes it one)
    ...["attach {m:moved} to {t:moved}", "attach {m:moved} to {t:moved} as {w:xyzMaterial}"].map(
      (words): Pattern => [
        words,
        ({ m, t }): MoveDraft[] | undefined =>
          t.picked
            ? [take("CHOOSE", t.picked), moving("ATTACH", m, { to: BACK_ONE })]
            : [moving("ATTACH", m, { to: t.cards })],
      ],
    ),
    // Trailing cardPostMod after "to this card" (N.As.H. Knight: "attach 1 "Number" Xyz Monster from your Extra Deck to this card that has a number between "101" and "107" in its name")
    ...[
      "attach {p:pick} to {t:moved} {c:cardPostMod}",
      "attach {p:pick} to {t:moved} as {w:xyzMaterial} {c:cardPostMod}",
    ].map(
      (words): Pattern => [
        words,
        ({ p, t, c }): MoveDraft[] | undefined =>
          t.picked ? undefined : [take("ATTACH", { ...p, card: both(p.card, c) }, { to: t.cards })],
      ],
    ),
    // Laevatein, Generaider Boss of Shadows: attach cards from any field and/or GYs up to the number of materials this card had
    [
      "attach {x:cardPhrase} from any field and / or GYs to that Special Summoned monster , up to the number of materials this card had",
      ({ x }): MoveDraft[] => [
        take(
          "ATTACH",
          pickOf(
            { min: 1, max: { number: "PREVIOUS_MATERIALS", of: THIS } },
            x,
            where("BOTH", ["ONFIELD", "GRAVE"]),
          ),
          { to: { moved: "SPECIAL_SUMMON" } },
        ),
      ],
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
    // Equal to a counted amount ("Place Spell Counters on this card, equal to the number of Spells on the field and in the GYs": Selene)
    ...["", " ,"].map((comma): Pattern => [
      `place {c:counter} on {m:moved}${comma} equal to {v:amount}`,
      ({ c, m, v }) => [moving("ADD_COUNTER", m, { amount: v, counter: counterName(c) })],
    ]),
    // Count matching cards and distribute that many counters among eligible cards you control (Spell Power Mastery)
    [
      "count the number of {x:cardNamesAnd} you control and / or have in your {l:placeList} , and place that many {c:counter} among card ( s ) you control that you can place a {c2:counter} on",
      ({ x, l, c, c2 }): MoveDraft[] | undefined =>
        c === c2
          ? [
              {
                move: "REPEAT",
                amount: countOf(
                  { card: { names: x }, monster: false },
                  where("OWN", ["ONFIELD", ...l.places], ["ONFIELD", ...l.faceUp]),
                ),
                parts: [
                  {
                    optional: false,
                    moves: [
                      take(
                        "ADD_COUNTER",
                        pickOf(
                          one,
                          { card: { canPlaceCounters: [{ counter: c, count: 1 }] }, monster: false },
                          FIELD("OWN"),
                        ),
                        { amount: 1, counter: counterName(c) },
                      ),
                    ],
                  },
                ],
              },
            ]
          : undefined,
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
      "remove {n:number} {c:counter} from your field for each of those {x:cardNoun}",
      ({ n, c }) => [
        {
          move: "REMOVE_COUNTER",
          from: { own: ["ONFIELD"] },
          amount:
            n === 1
              ? { countOf: { cards: { who: "REPLACED_CARDS" } } }
              : { multiply: [n, { countOf: { cards: { who: "REPLACED_CARDS" } } }] },
          counter: counterName(c),
        },
      ],
    ],
    // As many as its player chooses (Spell Power Attainment: Duel.AnnounceNumber, then Duel.RemoveCounter)
    [
      "remove any number of {c:counter} from your field",
      ({ c }) => [{ move: "REMOVE_COUNTER", from: { own: ["ONFIELD"] }, amount: { chosen: { min: 1 } }, counter: counterName(c) }],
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
    // Both players, each drawing for themselves (Jormungandr, Generaider Boss of Eternity)
    ...["card", "cards"].map(
      (cards): Pattern => [
        `each player draws {n:number} ${cards}`,
        ({ n }): MoveDraft[] => (["OWN", "OPPONENT"] as const).map((player) => ({ move: "DRAW", amount: n, player })),
      ],
    ),
    // Each player that drew, as the draw before it did, attaches a card of their own, which they choose (Jormungandr's
    // script: each player selects from their own hand and field, if they drew)
    [
      "each player that drew attaches {n:number} card from their hand or field to this card",
      ({ n }): MoveDraft[] =>
        (["own", "opponent"] as const).map((side) => ({
          move: "ATTACH",
          cards: PICKED,
          picked: { pick: "CHOSEN", count: exactly(n), from: { [side]: ["HAND", "ONFIELD"] }, card: { states: ["NOT_SELF"] } },
          to: THIS,
          ...(side === "opponent" ? { by: "OPPONENT" as const } : {}),
          requires: [
            {
              atLeast: 1,
              of: { among: { cards: { moved: "DRAW" }, card: { controller: side === "own" ? "OWN" : "OPPONENT" } } },
            },
          ],
        })),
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
    // So many for every so many cards the effect banished (Pot of Extravagance: "draw 1 card for every 3 cards banished")
    ...["card", "cards"].map(
      (cards): Pattern => [
        `draw {n:number} ${cards} for every {k:number} cards banished`,
        ({ n, k }): MoveDraft[] => {
          const per: Value = { divide: [{ countOf: { moved: "BANISH" } }, k], round: "DOWN" };
          return [{ move: "DRAW", amount: n === 1 ? per : { multiply: [n, per] }, player: "OWN" }];
        },
      ],
    ),
    // Runick Fountain / Reload: draw as many cards as were just placed/added into the Deck
    ...["draw the same number of cards", "draw the same number of cards that you added to your Deck"].map(
      (words): Pattern => [
        words,
        () => [{ move: "DRAW", amount: { countOf: { moved: "TO_DECK" } }, player: "OWN" }],
      ],
    ),
    ["discard this card", () => [self("DISCARD", { where: ["HAND"] })]],
    ...["the revealed monster", "the revealed card"].map(
      (words): Pattern => [`discard ${words}`, () => [{ move: "DISCARD", cards: backTo("REVEAL") }]],
    ),
    [
      "discard {s:quantifiedCards}",
      ({ s }) => [
        take("DISCARD", pickOf(s.count, s.noun, where("OWN", ["HAND"]))),
      ],
    ],
    // Opponent random hand discard (Runick Dispelling: "discard 1 random card from their hand")
    ...["their", "your opponent's"].flatMap((whose) =>
      ["card", "cards"].map((noun): Pattern => [
        `discard {n:number} random ${noun} from ${whose} hand`,
        ({ n }) => [take("DISCARD", { pick: "RANDOM", count: exactly(n), from: { opponent: ["HAND"] }, card: {} })],
      ]),
    ),
    // to the Deck
    // "into the Deck/Extra Deck": an Extra Deck monster goes to the Extra Deck anyway, which the words only say
    ...[
      "shuffle {m:moved} into the Deck",
      "shuffle {m:moved} into your Deck",
      "shuffle {m:moved} into the Deck / Extra Deck",
      "add {m:moved} to your Deck and shuffle it",
      "add {m:moved} to the Deck and shuffle it",
    ].map(
      (words): Pattern => [words, ({ m }) => [moving("TO_DECK", m, { deckPlace: ["DECKSHUFFLE"] })]],
    ),
    // Places after "into the Deck" (Angelechy Opposition: "shuffle up to 5 ... cards into the Deck from your GY and/or banishment, except ...")
    [
      "shuffle {s:quantifiedCardsOr} into the Deck {at:fromOrInPlaces}",
      ({ s, at }) =>
        s.pluralOptional
          ? undefined
          : [take("TO_DECK", pickOf(s.count, s.noun, at), { deckPlace: ["DECKSHUFFLE"] })],
    ],
    [
      "shuffle {s:quantifiedCardsOr} into the Deck {at:fromOrInPlaces} {t:pickTail}",
      ({ s, at, t }) => {
        if (s.pluralOptional) return undefined;
        const card = both(
          s.noun.card,
          both(t.mod ?? {}, t.exceptNames ? { none: [{ names: t.exceptNames }] } : {}),
        );
        return [take("TO_DECK", pickOf(s.count, { ...s.noun, card }, at), { deckPlace: ["DECKSHUFFLE"] })];
      },
    ],
    // Shuffle 1 card each from opponent's two places into the Deck (Reinzwurm Giriakarma)
    [
      "shuffle {n:number} {x:cardNoun} each from your opponent's {a:place} and {b:place} into the Deck",
      ({ n, x, a, b }) => {
        if (n !== 1) return undefined;
        const places = [...a.places, ...b.places];
        const pick: PickDraft = {
          ...pickOf(exactly(places.length), x, where("OPPONENT", places)),
          pickRequires: [allDifferent("PLACE")],
        };
        return [take("TO_DECK", pick, { deckPlace: ["DECKSHUFFLE"] })];
      },
    ],
    // As many cards, at random, as its hand has over a number
    [
      "shuffle {x:cardPhrase} {at:fromOrInPlaces} into the Deck equal to {v:amount}",
      ({ x, at, v }) => [take("TO_DECK", pickOf({ min: v, max: v }, x, at), { deckPlace: ["DECKSHUFFLE"] })],
    ],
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
    // The monster in the zone this card's activation chose, and this card: neither, unless that monster is there (Boompoline!!'s
    // FAQ: "if the monster Special Summoned to the chosen zone isn't in that zone as it resolves, neither is returned")
    [
      "return both the monster in that zone and this card to the hand",
      (): MoveDraft[] => {
        const inZone: CardRef = { all: { from: FIELD_MONSTERS, card: { states: [IN_DECLARED_ZONE] } } };
        return [{ move: "TO_HAND", cards: { cards: [inZone, THIS] }, requires: [{ exists: inZone }] }];
      },
    ],
    // Spatial Trunade / Hey, Space Trunade!: each player places cards from their hand on the bottom of the/their Deck equal to the number returned to their hand
    ...[
      "each player places cards from their hand on the bottom of the Deck in any order equal to the number returned to their hand",
      "each player places cards from their hand on the bottom of their Deck , in any order , equal to the number returned to their hand",
    ].map((words): Pattern => [
      words,
      () =>
        (["OWN", "OPPONENT"] as const).map((player): MoveDraft => {
          const count: Value = {
            countOf: {
              among: {
                cards: { moved: "TO_HAND" },
                card: { places: ["HAND"], controller: player },
              },
            },
          };
          return take(
            "TO_DECK",
            {
              pick: "CHOSEN",
              count: { min: count, max: count },
              from: sides(player, ["HAND"]),
              card: {},
            },
            { by: player, deckPlace: ["DECKBOT"] },
          );
        }),
    ]),
    // Griffoh: one-shot battle or effect damage reduction to 0 for the rest of this turn
    [
      "The next battle or effect damage you take this turn will become 0",
      (): MoveDraft[] => [
        {
          move: "PLAYER_EFFECT",
          until: ["END_PHASE"],
          effect: {
            kind: "AUTO",
            events: ["DAMAGE_REPLACE"],
            eventOf: "ANY",
            limit: SOFT,
            replaces: { damage: { player: "OWN", reasons: ["BATTLE", "EFFECT"] } },
            does: [],
          },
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
    // Chosen count from a range (Sylvan Dancepione: "choose a number from 1 to 3 and excavate that many cards from the top of your Deck")
    [
      "choose a number from {a:number} to {b:number} and excavate that many cards from the top of your Deck",
      ({ a, b }) => {
        const chosen: Value = { chosen: { min: a, max: b } };
        return [take("REVEAL", { ...deckTop(1, "own"), count: { min: chosen, max: chosen } }, { player: "BOTH" })];
      },
    ],
    // As many as a number the effect works out (Pot of Prosperity, Akashic Magician)
    ...[
      "excavate cards from the top of your Deck equal to {v:amount}",
      "excavate cards from the top of your Deck , equal to {v:amount}",
    ].map(
      (words): Pattern => [
        words,
        ({ v }) => [take("REVEAL", { ...deckTop(1, "own"), count: { min: v, max: v } }, { player: "BOTH" })],
      ],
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
        ["", " in any order"].flatMap((order) =>
          ["", " , except {x:cardNames}"].map((exc): Pattern => [
            `${words} ${deck}${order}${exc}`,
            ({ m, x }) => {
              if (x && !m.picked) return undefined;
              const moved =
                x && m.picked
                  ? { ...m, picked: { ...m.picked, card: both(m.picked.card, { none: [{ names: x }] }) } }
                  : m;
              return [moving("TO_DECK", moved, { deckPlace: [...deckPlace] })];
            },
          ]),
        ),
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
    // A Field Spell placed, not activated ("Place 1 "Enneapolis" from your Deck or GY, face-up in your Field Zone")
    ...["place {m:moved} face-up in your Field Zone", "place {m:moved} , face-up in your Field Zone"].map(
      (words): Pattern => [words, ({ m }) => [moving("PLACE", m, { position: ["FACEUP"], zones: ["FZONE"] })]],
    ),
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
    ["Set {m:moved} to your field", ({ m }) => [moving("SET", m)]],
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
    ...["negate that effect", "negate that activated effect"].map(
      (words): Pattern => [words, () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }]],
    ),
    [
      "negate that monster's effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
    ],
    [
      "negate that card's effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
    ],
    [
      "negate that opponent's effect",
      () => [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
    ],
    ...["negate the activation", "negate that activation"].map(
      (words): Pattern => [words, () => [{ move: "NEGATE_ACTIVATION", cards: { who: "CHAIN_LINK" } }]],
    ),
    // Negating all opponent's chain links activated earlier in this Chain (Enneacraft - Atil.SPIA)
    [
      "negate the activation of your opponent's cards and effects activated before this card in this Chain",
      (): MoveDraft[] => [
        { move: "NEGATE_ACTIVATION", cards: { who: "PRECEDING_CHAIN_LINKS" }, player: "OPPONENT" },
      ],
    ],
    ...["negate the attack", "negate that attack"].map(
      (words): Pattern => [words, () => [{ move: "NEGATE_ATTACK" }]],
    ),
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
    // The card mentioned last, said by what it was ("negate that target's effects"): as "negate its effects" is. "That
    // face-up monster's" only while it still is face-up, as "that face-up monster your opponent controls" below is
    ...(
      [
        ["that card's", BACK_ONE, false],
        ["that monster's", BACK_MONSTER, false],
        ["that target's", BACK_TARGET, false],
        ["that targeted card's", BACK_TARGET, false],
        ["that targeted monster's", BACK_TARGET, false],
        ["the targeted card's", BACK_TARGET, false],
        ["the targeted monster's", BACK_TARGET, false],
        ["that face-up monster's", BACK_MONSTER, true],
      ] as const
    ).flatMap(([whose, cards, faceUp]): Pattern[] => {
      const negating = (until: string[]): MoveDraft => ({
        move: "GIVE_EFFECT",
        cards,
        effect: negated(),
        until,
        ...(faceUp ? { requires: [{ is: { cards, filter: { states: ["FACEUP"] } } }] } : {}),
      });
      return [
        [`negate ${whose} effects`, () => [negating(["LEAVES_FIELD_OR_FLIPS"])]],
        [`negate ${whose} effects {u:cardEffectDuration}`, ({ u }) => [negating(u)]],
      ];
    }),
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
    ).flatMap(([words, position]): Pattern[] => [
      [`change {m:moved} to ${words}`, ({ m }) => [moving("CHANGE_POSITION", m, { position: [position] })]],
      // As many as a number, at most, the count after where they go (Enneacraft Reset's "change "Enneacraft" monsters you
      // control to face-down Defense Position, up to the number of cards in your Pendulum Zones")
      [
        `change {x:cardPhrase} {at:fromOrInPlaces} to ${words} , up to the number of {c:counted}`,
        ({ x, at, c }) => [take("CHANGE_POSITION", pickOf({ min: 1, max: c }, x, at), { position: [position] })],
      ],
    ]),
    // Flipped by its own effect, which it can only be while face-down (the Enneacraft monsters' cost)
    [
      "change this face-down card to face-up Defense Position",
      () => [self("CHANGE_POSITION", { position: ["FACEUP_DEFENSE"], requires: [thisIs({ states: ["FACEDOWN"] })] })],
    ],
    ["change its battle position", () => [back("CHANGE_POSITION")]],
    ["change the battle position of {m:moved}", ({ m }) => [moving("CHANGE_POSITION", m)]],
    [
      "change {n:number} monster's battle position",
      ({ n }) => [take("CHANGE_POSITION", pickOf(exactly(n), MONSTERS, FIELD("BOTH")))],
    ],
    [
      "change that monster's battle position",
      () => [{ move: "CHANGE_POSITION", cards: BACK_MONSTER }],
    ],
    // revealed
    ["reveal {r:revealed}", ({ r }) => r],
    // One of the revealed cards, which the opponent picks at random (RandomSelect(1-tp,1)), added to its player's hand;
    // the rest stay where they were revealed
    [
      "your opponent randomly picks {n:number} for you to add to your hand",
      ({ n }) => [
        take(
          "TO_HAND",
          { pick: "RANDOM", count: exactly(n), from: {}, card: { among: [backTo("REVEAL")] } },
          { by: "OPPONENT" },
        ),
      ],
    ],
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
    // Forbidden Droplet: choose as many opponent's Effect Monsters as sent for cost, halve ATK and negate effects until end of turn
    [
      "choose that many {x:cardPhrase} {at:fromOrInPlaces} , and until the end of this turn , their ATK is halved , also their effects are negated",
      ({ x, at }): MoveDraft[] => {
        const many: Value = { countOf: { moved: "TO_GRAVE" } };
        return [
          take("CHOOSE", pickOf({ min: many, max: many }, x, at)),
          halvedAttack(BACK),
          back("GIVE_EFFECT", { effect: negated(), until: UNTIL_END_OF_TURN }, BACK),
        ];
      },
    ],
    // Called by the Grave: lingering negation of the banished monster and same-original-name monsters until end of next turn
    [
      "until the end of the next turn , its effects are negated , as well as the activated effects and effects on the field of monsters with the same original name",
      (): MoveDraft[] => {
        const sameOrig: CardFilter = {
          types: ["MONSTER"],
          originalNames: [{ code: BACK_TARGET, original: true }],
        };
        return [
          forPlayer(
            [{ effect: "DISABLE", to: { places: { own: ["MZONE"], opponent: ["MZONE"] } }, cards: sameOrig }],
            2,
          ),
          {
            move: "PLAYER_EFFECT",
            until: ["END_PHASE"],
            times: 2,
            effect: {
              kind: "AUTO",
              events: ["CHAIN_SOLVING"],
              eventOf: "ANY",
              requires: [{ chainLink: { types: ["MONSTER"], activated: true, card: sameOrig } }],
              does: [{ moves: [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }], optional: false }],
            },
          },
        ];
      },
    ],
    // Ghost Mourner & Moonlit Chill: delayed leave-field damage equal to original ATK to the target's controller
    [
      "if that face-up monster leaves the field this turn , its controller takes damage equal to its original ATK",
      (): MoveDraft[] => [
        {
          move: "PLAYER_EFFECT",
          until: ["END_PHASE"],
          effect: {
            kind: "AUTO",
            events: ["LEAVE_FIELD"],
            eventOf: "ANY",
            requires: [{ contains: { group: { who: "EVENT_CARDS" }, card: BACK_TARGET } }],
            does: [
              {
                moves: [
                  {
                    move: "DAMAGE",
                    amount: { number: "BASE_ATTACK", of: BACK_TARGET },
                    ofController: BACK_TARGET,
                  },
                ],
                optional: false,
              },
            ],
          },
        },
      ],
    ],
    // Infinite Impermanence: if Set before activation and on field at resolution, negate all other Spell/Trap effects in this column
    [
      "if this card was Set before activation and is on the field at resolution , for the rest of this turn all other Spell / Trap effects in this column are negated",
      (): MoveDraft[] => {
        const cond: Condition[] = [
          { not: thisIs({ statuses: ["ACT_FROM_HAND"] }) },
          thisIs({ places: ["ONFIELD"] }),
        ];
        const colST: CardFilter = {
          types: ["SPELL", "TRAP"],
          sameColumnAs: THIS,
          states: ["NOT_SELF"],
        };
        return [
          {
            ...forPlayer([
              { effect: "DISABLE", to: { places: { own: ["ONFIELD"], opponent: ["ONFIELD"] } }, cards: colST },
              { effect: "DISABLE_TRAPMONSTER", to: { places: { own: ["MZONE"], opponent: ["MZONE"] } }, cards: colST },
            ]),
            requires: cond,
          },
          {
            move: "PLAYER_EFFECT",
            until: ["END_PHASE"],
            requires: cond,
            effect: {
              kind: "AUTO",
              events: ["CHAIN_SOLVING"],
              eventOf: "ANY",
              requires: [{ chainLink: { types: ["SPELL", "TRAP"], card: colST } }],
              does: [{ moves: [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }], optional: false }],
            },
          },
        ];
      },
    ],
    // Sorcerer of the Swamp: banish 1 material whose name is mentioned on the revealed Fusion Monster from your Deck
    [
      "banish 1 material whose name is mentioned on it from your {l:placeList}",
      ({ l }): MoveDraft[] => [
        take(
          "BANISH",
          pickOf(one, { card: { types: ["MONSTER"], materialOf: [BACK_ONE] }, monster: true }, where("OWN", l.places)),
        ),
      ],
    ],
    // Sorcerer of the Swamp: this card's name can be treated as the banished monster's, if used as Fusion Material this turn
    [
      "this card's name can be treated as the banished monster's , if used as Fusion Material this turn",
      (): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards: THIS,
          effect: given([{ effect: "ADD_FUSION_CODE", to: "THIS_CARD", value: { fixed: { code: { moved: "BANISH" } } } }]),
          until: UNTIL_END_OF_TURN,
        },
      ],
    ],
    // Kuriboh - Multiply! / Trirealm Rift Verdict: change opponent's battling monster's ATK to 0 (unstated duration -> LEAVES_FIELD_OR_FLIPS)
    ...["change that opponent's monster's ATK to {n:number}", "change the ATK of that opponent's monster to {n:number}"].map(
      (words): Pattern => [
        words,
        ({ n }): MoveDraft[] => [
          {
            move: "GIVE_EFFECT",
            cards: { who: "OPPONENT_BATTLING_MONSTER" },
            effect: given([{ effect: "SET_ATTACK_FINAL", to: "THIS_CARD", value: n }]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ],
    ),
    // Chosen among what was shown, then shuffled (Triple Tactics Talent's "Look at your opponent's hand, and choose 1 card
    // from it to shuffle into the Deck")
    ["choose {m:moved} to shuffle into the Deck", ({ m }) => [moving("TO_DECK", m, { deckPlace: ["DECKSHUFFLE"] })]],
    [
      "look at the top card of your opponent's Deck",
      () => [take("REVEAL", deckTop(1, "opponent"), { player: "OWN" })],
    ],
    [
      "look at {p:pick}",
      ({ p }) => (p.pick === "RANDOM" ? [take("REVEAL", p, { player: "OWN" })] : undefined),
    ],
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
    [
      "send your entire hand to the GY",
      () => [take("TO_GRAVE", { pick: "ALL", count: "ALL", from: { own: ["HAND"] }, card: {} })],
    ],
    // Levels, ATK
    // A card's Level, for a while or for as long as it stays face-up on the field ("increase that target's Level by 1",
    // "Increase this card's Level by the Level of the sent monster")
    ...(
      [
        ["increase", 1],
        ["reduce", -1],
        ["decrease", -1],
      ] as const
    ).flatMap(([verb, sign]) =>
      ["Level", "Levels", "Level ( s )"].flatMap((lv) =>
        ["", " {u:cardEffectDuration}"].flatMap((duration): Pattern[] => [
          [
            `${verb} {r:numberedCard} ${lv} by {n:number}${duration}`,
            ({ r, n, u }) => [
              {
                move: "GIVE_EFFECT",
                cards: (r as { who?: string }).who === "AFFECTED_CARD" ? BACK : r,
                effect: given([{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: sign * n }]),
                until: u ?? ["LEAVES_FIELD_OR_FLIPS"],
              },
            ],
          ],
          [
            `${verb} {r:numberedCard} ${lv} by {v:amount}${duration}`,
            ({ r, v, u }) => [
              {
                move: "GIVE_EFFECT",
                cards: (r as { who?: string }).who === "AFFECTED_CARD" ? BACK : r,
                effect: given([
                  {
                    effect: "UPDATE_LEVEL",
                    to: "THIS_CARD",
                    value: { fixed: sign === 1 ? v : { subtract: [0, v] } },
                  },
                ]),
                until: u ?? ["LEAVES_FIELD_OR_FLIPS"],
              },
            ],
          ],
        ]),
      ),
    ),
    // Copy a referenced monster's Level onto linked monsters (Sylvan Dancepione:
    // "the Levels of monsters this card points to become that monster's Level, until the end of this turn")
    ...[" , {u:cardEffectDuration}", " {u:cardEffectDuration}", ""].map(
      (duration): Pattern => [
        `the Levels of {x:cardPhrase} this card points to become {r:numberedCard} Level${duration}`,
        ({ x, r, u }) => [
          {
            move: "GIVE_EFFECT",
            cards: {
              all: {
                from: { own: ["MZONE"], opponent: ["MZONE"] },
                card: both(x.card, { states: ["FACEUP", "LINKED_TO_THIS"] }),
              },
            },
            effect: given([
              {
                effect: "CHANGE_LEVEL",
                to: "THIS_CARD",
                value: { fixed: { number: "LEVEL", of: r } },
              },
            ]),
            until: u ?? ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ],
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
    // Reveal up to 1 each of listed Attributes in hand (Vanquish Soul Snow Devil: 1..N distinct Attributes)
    [
      "reveal up to 1 each of {a:attributes} monsters in your hand",
      ({ a }): MoveDraft[] => [
        take(
          "REVEAL",
          pickOf(
            { min: 1, max: a.length },
            { card: { types: ["MONSTER"], attributes: a }, monster: true },
            where("OWN", ["HAND"]),
          ),
          {
            player: "OPPONENT",
            pickRequires: [
              {
                compare: {
                  value: { countOf: { different: { cards: THIS_PICK, by: "ATTRIBUTE" } } },
                  is: "EQUAL",
                  to: { countOf: { cards: THIS_PICK } },
                },
              },
            ],
          },
        ),
      ],
    ],
    // What a card is made to have, or has, for a duration or while face-up on the field (bare "it" keeps WHILE_TARGETING below)
    ...(
      [
        ["make {m:moved} {p:predicates}", false],
        ["{m:moved} {p:predicate}", true],
        ["{m:moved} {p:predicates}", true],
      ] as const
    ).flatMap(([words, withoutMake]): Pattern[] => {
      const guard = (m: Moved) =>
        Boolean(m.tokenStats) || (withoutMake && (m.picked?.count === "ALL" || m.cards === BACK_ONE));
      return [
        [words, ({ m, p }) => (guard(m) ? undefined : giving(m, p, ["LEAVES_FIELD_OR_FLIPS"]))],
        [
          `${words} {u:cardEffectDuration}`,
          ({ m, p, u }) => (m.tokenStats ? undefined : giving(m, p, u)),
        ],
      ];
    }),
    // For as long as a counter is on it, while it stays face-up on the field (the Predaplants' "it becomes Level 1 as
    // long as it has a Predator Counter": a condition on the effect it gives, c:GetCounter(0x1041)>0, RESETS_STANDARD)
    [
      "{m:moved} {p:predicate} as long as it has a {c:counter}",
      ({ m, p, c }) =>
        giving(
          m,
          (p as Rule[]).map((rule) => ({
            ...rule,
            requires: [
              ...(rule.requires ?? []),
              { compare: { value: { counters: c, on: THIS }, is: "AT_LEAST" as const, to: 1 } },
            ],
          })),
          ["LEAVES_FIELD_OR_FLIPS"],
        ),
    ],
    // Salamangreat Circle: "that Link Monster is unaffected by monster effects this turn, except its own"
    [
      "{m:moved} is unaffected by {e:effectSourceFilter} {u:cardEffectDuration} , except its own",
      ({ m, e, u }) =>
        m.tokenStats ? undefined : giving(m, [{ effect: "IMMUNE_EFFECT", requires: [{ effect: { ...e, otherCards: true } }] }], u),
    ],
    // Salamangreat Gearblade: "the equipped monster gains ATK equal to the sent monster's Level x 300"
    // Guarded to require a back-reference so it never overlaps continuous Equip Spell rules ("The equipped monster gains ...").
    [
      "the equipped monster gains ATK equal to {v:amount}",
      ({ v }) =>
        JSON.stringify(v).includes("?back")
          ? giving({ cards: { who: "EQUIPPED_MONSTER" } }, [{ effect: "UPDATE_ATTACK", value: { fixed: v } }], ["LEAVES_FIELD_OR_FLIPS"])
          : undefined,
    ],
    // Salamangreat Heatleo: "the ATK of the first target becomes equal to the other target's, until the end of this turn"
    [
      "the ATK of the first target becomes equal to the other target's , {u:cardEffectDuration}",
      ({ u }) =>
        giving(
          { cards: { ref: "?target-1" } },
          [{ effect: "SET_ATTACK_FINAL", value: { fixed: { number: "ATTACK", of: { ref: "?target-2" } } } }],
          u,
        ),
    ],
    // King of Beasts, Risen from the Valley of Flames: "make the ATK of 1 FIRE monster your opponent controls become the ATK of 1 monster in your GY"
    [
      "make the ATK of {a:pick} become the ATK of {b:pick}",
      ({ a, b }): MoveDraft[] => [
        take("CHOOSE", b),
        ...giving(
          picked(a),
          [{ effect: "SET_ATTACK_FINAL", value: { fixed: { number: "ATTACK", of: backTo("CHOOSE") } } }],
          ["LEAVES_FIELD_OR_FLIPS"],
        ),
      ],
    ],
    // Code of Soul: "once this turn, if you Link Summon a "Salamangreat" Link Monster, you can use 1 "Salamangreat" Link Monster you control with its same name as the entire material"
    [
      "once this turn , if you Link Summon {t:quantifiedCards} , you can use {n:number} {m:cardPhrase} you control with its same name as the entire material",
      ({ t, n, m }): MoveDraft[] | undefined =>
        n !== 1
          ? undefined
          : [
              {
                move: "PLAYER_EFFECT",
                player: "OWN",
                effect: {
                  kind: "CONTINUOUS",
                  limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
                  applies: [
                    {
                      effect: "EXTRA_LINK_MATERIAL",
                      to: { places: { own: ["EXTRA"] } },
                      cards: withoutMonster(t.noun.card),
                      value: {
                        ...withoutMonster(m.card),
                        names: [{ code: { who: "AFFECTED_CARD" } }],
                        places: ["MZONE"],
                        controller: "OWN",
                      },
                    },
                  ],
                },
                until: ["END_PHASE"],
              },
            ],
    ],
    // Angelechy Seneschal: "this card, and monsters Special Summoned by this effect, cannot be used as material for an Xyz or Link Summon, and return them to the Extra Deck when they leave the field"
    [
      "this card , and monsters Special Summoned by this effect , {p:predicates}",
      ({ p }): MoveDraft[] =>
        giving({ cards: { cards: [THIS, { moved: "SPECIAL_SUMMON" }] } }, p, ["LEAVES_FIELD_OR_FLIPS"]),
    ],
    [
      "this card , and monsters Special Summoned by this effect , {p:predicates} , and return them to the Extra Deck when they leave the field",
      ({ p }): MoveDraft[] => {
        const affected: CardRef = { cards: [THIS, { moved: "SPECIAL_SUMMON" }] };
        return [
          ...giving({ cards: affected }, p, ["LEAVES_FIELD_OR_FLIPS"]),
          {
            move: "GIVE_EFFECT",
            cards: affected,
            effect: given([{ effect: "LEAVE_FIELD_REDIRECT", to: "THIS_CARD", value: "LOCATION_DECK" }]),
            until: ["RESETS_REDIRECT"],
          },
        ];
      },
    ],
    // A card this Continuous Spell/Trap keeps targeting, given a predicate with no stated duration ("During each of your
    // Standby Phases: It loses 500 ATK"): lasts while this card targets it; finish() rejects WHILE_TARGETING on anything
    // other than CARD_IT_TARGETS, so other cards with an unstated duration still stop.
    ["it {p:predicate}", ({ p }) => giving({ cards: BACK_ONE }, p, [WHILE_TARGETING])],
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
    // Permanent stat/rule change to all monsters currently controlled (Reinzwurm Butterfly:
    // "all "Reinzwurm" monsters you currently control gain 800 ATK/DEF")
    [
      "all {x:cardPhrase} you currently control {p:predicates}",
      ({ x, p }) => giving(picked(pickOf("ALL", x, FIELD("OWN"))), p, ["LEAVES_FIELD_OR_FLIPS"]),
    ],
    [
      "all {x:cardPhrase} your opponent currently controls {p:predicates}",
      ({ x, p }) => giving(picked(pickOf("ALL", x, FIELD("OPPONENT"))), p, ["LEAVES_FIELD_OR_FLIPS"]),
    ],
    [
      "{x:cardPhrase} your opponent currently controls {p:predicates} {u:cardEffectDuration}",
      ({ x, p, u }) => giving(picked(pickOf("ALL", x, FIELD("OPPONENT"))), p, u),
    ],
    // Junora the Power Patron of Tuning: opponent's monsters in the same column as your matching monsters
    [
      "{x:cardPhrase} your opponent controls in the same column as the {y:cardPhrase} ( s ) you control {p:predicates} {u:cardEffectDuration}",
      ({ x, y, p, u }) => {
        const places = y.monster ? (["MZONE"] as const) : (["ONFIELD"] as const);
        const ref: CardRef = {
          all: { from: { own: [...places] }, card: located(y.card, [...places]) },
        };
        return giving(
          picked(pickOf("ALL", { ...x, card: both(x.card, { sameColumnAs: ref }) }, FIELD("OPPONENT"))),
          p,
          u,
        );
      },
    ],
    // Artmage Vandalism -Assault-: target treated as an archetype monster if used as Fusion Material this turn
    ...["a", "an"].map(
      (article): Pattern => [
        `if that face-up monster would be used as Fusion Material this turn , it can be treated as ${article} {a:archetype} monster`,
        ({ a }): MoveDraft[] | undefined =>
          a.length === 1
            ? [
                back("GIVE_EFFECT", {
                  effect: given([{ effect: "ADD_FUSION_SETCODE", to: "THIS_CARD", value: a[0] }]),
                  until: UNTIL_END_OF_TURN,
                }),
              ]
            : undefined,
      ],
    ),
    // Delayed extra attack on this card during the Battle Phase of your next turn (Black Luster Soldier - Soldier of Chaos)
    [
      "this card can make a second attack during the Battle Phase of your next turn",
      () => [
        {
          move: "GIVE_EFFECT",
          cards: THIS,
          effect: given([{ effect: "EXTRA_ATTACK", to: "THIS_CARD", value: 1 }]),
          until: ["LEAVES_FIELD_OR_FLIPS", "OWN_NEXT_TURN_END"],
        },
      ],
    ],
    // Gains ATK/DEF for each card moved by the preceding move or event (Allied Code Talker @Ignister, Teardrop the Rikka Queen)
    ...["", " , {u:cardEffectDuration}", " {u:cardEffectDuration}"].map(
      (duration): Pattern => [
        `this card gains {n:number} {s:stats} for each${duration}`,
        ({ n, s, u }) => [
          {
            move: "GIVE_EFFECT",
            cards: THIS,
            effect: given(
              (s as string[]).map((stat) => ({
                effect: `UPDATE_${stat}`,
                to: "THIS_CARD",
                value: { fixed: { multiply: [n, { countOf: { cards: BACK } }] } },
              })),
            ),
            until: u ?? ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ],
    ),
    // Doubles a card's current ATK while face-up on the field (Maliss <Q> Hearts Crypter, Reinzwurm Giriakarma):
    // sets it to twice its current ATK, over every earlier change (ruling: a-halved-atk-is-set-or-final)
    ...["double {r:numberedCard} ATK", "{r:numberedCard} ATK becomes doubled"].map(
      (words): Pattern => [
        words,
        ({ r }) => [
          {
            move: "GIVE_EFFECT",
            cards: r,
            effect: given([
              {
                effect: "SET_ATTACK_FINAL",
                to: "THIS_CARD",
                value: { fixed: { multiply: [{ number: "ATTACK", of: r }, 2] } },
              },
            ]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ],
    ),
    // Linkuriboh's "change that opponent's monster's ATK to 0, until the end of this turn" (ruling:
    // a-halved-atk-is-set-or-final)
    [
      "change that opponent's monster's ATK to {n:number} {u:cardEffectDuration}",
      ({ n, u }) => [
        back("GIVE_EFFECT", {
          effect: given([{ effect: "SET_ATTACK_FINAL", to: "THIS_CARD", value: n }]),
          until: u,
        }),
      ],
    ],
    // Despian Quaeritis: "change the ATK of all monsters currently on the field to 0 until the end of this turn, except Level 8 or higher Fusion Monsters"
    ...(
      [
        ["ATK", "SET_ATTACK_FINAL"],
        ["DEF", "SET_DEFENSE_FINAL"],
      ] as const
    ).flatMap(([stat, effect]): Pattern[] => [
      [
        `change the ${stat} of {p:pick} to {n:number} {u:cardEffectDuration}`,
        ({ p, n, u }) => [
          take("GIVE_EFFECT", p, {
            effect: given([{ effect, to: "THIS_CARD", value: n }]),
            until: u,
          }),
        ],
      ],
      [
        `change the ${stat} of {p:pick} to {n:number} {u:cardEffectDuration} {e:pickExcept}`,
        ({ p, n, u, e }: { p: PickDraft; n: number; u: string[]; e: PickTail }) => {
          const mod = e.mod ? { ...p, card: both(p.card, e.mod) } : p;
          const filtered = e.exceptNames ? except(mod, e.exceptNames) : mod;
          return [
            take("GIVE_EFFECT", filtered, {
              effect: given([{ effect, to: "THIS_CARD", value: n }]),
              until: u,
            }),
          ];
        },
      ],
    ]),
    // Stat set to a fixed number for a duration ("its ATK becomes 0 until the end of this turn": Black Rose Dragon;
    // "make that opponent's monster's ATK become 0": Trirealm Rift Judgment)
    ...(
      [
        ["ATK", "SET_ATTACK_FINAL"],
        ["DEF", "SET_DEFENSE_FINAL"],
      ] as const
    ).flatMap(([stat, effect]): Pattern[] => [
      [
        `{r:numberedCard} ${stat} becomes {n:number} {u:cardEffectDuration}`,
        ({ r, n, u }) => [
          {
            move: "GIVE_EFFECT",
            cards: r,
            effect: given([{ effect, to: "THIS_CARD", value: n }]),
            until: u,
          },
        ],
      ],
      [
        `make {r:numberedCard} ${stat} become {n:number}`,
        ({ r, n }) => [
          {
            move: "GIVE_EFFECT",
            cards: r,
            effect: given([{ effect, to: "THIS_CARD", value: n }]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ],
      [
        `make {r:numberedCard} ${stat} become {n:number} {u:cardEffectDuration}`,
        ({ r, n, u }) => [
          {
            move: "GIVE_EFFECT",
            cards: r,
            effect: given([{ effect, to: "THIS_CARD", value: n }]),
            until: u,
          },
        ],
      ],
    ]),
    // Stat(s) set permanently on resolution ("the Token's ATK/DEF become 1500 instead": Hornet Drones; "its ATK/DEF become 4000": Sphere Mode)
    ...["", " instead"].map(
      (tail): Pattern => [
        `{r:numberedCard} {s:stats} become {n:number}${tail}`,
        ({ r, s, n }) => [
          {
            move: "GIVE_EFFECT",
            cards: r,
            effect: given((s as string[]).map((stat) => ({ effect: `SET_${stat}`, to: "THIS_CARD" as const, value: n }))),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      ],
    ),
    // Stat set to an amount worked out as it resolves, for a duration (Haggard Lizardose's "make its ATK become equal to
    // the original ATK of the monster banished to activate this effect (until the end of this turn)": SET_ATTACK_FINAL)
    ...(
      [
        ["ATK", "SET_ATTACK_FINAL"],
        ["DEF", "SET_DEFENSE_FINAL"],
      ] as const
    ).flatMap(([stat, effect]): Pattern[] =>
      [`{r:numberedCard} ${stat} becomes equal to`, `make {r:numberedCard} ${stat} become equal to`].map(
        (words): Pattern => [
          `${words} {v:amount} {u:cardEffectDuration}`,
          ({ r, v, u }) => [
            {
              move: "GIVE_EFFECT",
              cards: r,
              effect: given([{ effect, to: "THIS_CARD", value: { fixed: v } }]),
              until: u,
            },
          ],
        ],
      ),
    ),
    // Name changed to a specific card name, with or without a duration ("its name becomes "Prince of Fairies"": Fairy Tail Ball;
    // "the name of 1 Effect Monster your opponent controls becomes "Prince of Fairies"": Fairy Tail - Matchgiru)
    [
      "{r:numberedCard} name becomes {x:cardName}",
      ({ r, x }) => giving({ cards: r }, [{ effect: "CHANGE_CODE", value: x[0] }], ["LEAVES_FIELD_OR_FLIPS"]),
    ],
    [
      "{r:numberedCard} name becomes {x:cardName} {u:cardEffectDuration}",
      ({ r, x, u }) => giving({ cards: r }, [{ effect: "CHANGE_CODE", value: x[0] }], u),
    ],
    [
      "the name of {p:pick} becomes {x:cardName}",
      ({ p, x }) => giving(picked(p), [{ effect: "CHANGE_CODE", value: x[0] }], ["LEAVES_FIELD_OR_FLIPS"]),
    ],
    [
      "the name of {p:pick} becomes {x:cardName} {u:cardEffectDuration}",
      ({ p, x, u }) => giving(picked(p), [{ effect: "CHANGE_CODE", value: x[0] }], u),
    ],
    // Name copied from a referenced card for a duration ("this card's name becomes that monster's until the End Phase": Batteryman Solar)
    [
      "{r:numberedCard} name becomes {t:numberedCard} {u:cardEffectDuration}",
      ({ r, t, u }) => [
        {
          move: "GIVE_EFFECT",
          cards: r,
          effect: given([{ effect: "CHANGE_CODE", to: "THIS_CARD", value: { fixed: { code: t } } }]),
          until: u,
        },
      ],
    ],
    // Name, Type, Attribute and Level copied together from a referenced monster (Cocatorium the Heavy Metal Avian)
    [
      "{r:numberedCard} name becomes {t:numberedCard} name , also it becomes the same Type , Attribute and Level as {s:numberedCard} , {u:cardEffectDuration}",
      ({ r, t, u }) => [
        {
          move: "GIVE_EFFECT",
          cards: r,
          effect: given([
            { effect: "CHANGE_CODE", to: "THIS_CARD", value: { fixed: { code: t } } },
            { effect: "CHANGE_RACE", to: "THIS_CARD", value: { fixed: { race: t } } },
            { effect: "CHANGE_ATTRIBUTE", to: "THIS_CARD", value: { fixed: { attribute: t } } },
            { effect: "CHANGE_LEVEL", to: "THIS_CARD", value: { fixed: { number: "LEVEL", of: t } } },
          ]),
          until: u,
        },
      ],
    ],
    // A name copied with what comes with it (copiedRules: the effects that replace this one), for a while that leads
    // ("until the End Phase, this card's name becomes that monster's original name, and replace this effect with that
    // monster's original effects": Phantom of Chaos and its kin), or for as long as the card stays face-up on the field
    // (Infernoid Decatron; Emperor Charles the Great's "and it gains that target's original effects")
    ...[" , and", " , also", " and"].flatMap((join): Pattern[] => [
      [
        `{u:cardEffectDuration} , {n:copiedName}${join} {r:copiedRules}`,
        ({ u, n, r }) => copying(n, r, u),
      ],
      [`{n:copiedName}${join} {r:copiedRules}`, ({ n, r }) => copying(n, r, ["LEAVES_FIELD_OR_FLIPS"])],
    ]),
    // zones, materials
    [
      "switch the battling monsters' ATK {d:cardEffectDuration}",
      ({ d }): MoveDraft[] => [
        ...giving(
          { cards: { who: "OWN_BATTLING_MONSTER" } },
          [{ effect: "SET_ATTACK_FINAL", value: { fixed: { number: "ATTACK", of: { who: "OPPONENT_BATTLING_MONSTER" } } } }],
          d,
        ),
        ...giving(
          { cards: { who: "OPPONENT_BATTLING_MONSTER" } },
          [{ effect: "SET_ATTACK_FINAL", value: { fixed: { number: "ATTACK", of: { who: "OWN_BATTLING_MONSTER" } } } }],
          d,
        ),
      ],
    ],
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
    ...lifePoints("take", "damage", "DAMAGE", "OWN"),
    // Burn per event card ("each time your opponent adds a card(s) to their hand ..., they take 900 damage for each card": Enneacraft - Aiza.LEON)
    [
      "they take {n:number} damage for each card",
      ({ n }): MoveDraft[] => [
        {
          move: "DAMAGE",
          player: "OPPONENT",
          amount: { multiply: [n, { countOf: { cards: { who: "EVENT_CARDS" } } }] },
        },
      ],
    ],
    ...lifePoints("gain", "LP", "GAIN_LP", "OWN"),
    ...lifePoints("you gain", "LP", "GAIN_LP", "OWN"),
    // Upstart Goblin's "then your opponent gains 1000 LP"
    ...lifePoints("your opponent gains", "LP", "GAIN_LP", "OPPONENT"),
    // Halving opponent's LP: remaining LP rounds up (fractions-round-up; c49456901.lua)
    [
      "halve your opponent's LP",
      (): MoveDraft[] => [
        {
          move: "SET_LP",
          player: "OPPONENT",
          amount: { divide: [{ lifePoints: "OPPONENT" }, 2], round: "UP" },
        },
      ],
    ],
    // Halving or doubling a monster's ATK for a duration (Spenta, the Magistus Sealer; Number 60: Dugares the Timeless)
    [
      "halve the ATK of {m:moved} {d:cardEffectDuration}",
      ({ m, d }): MoveDraft[] => [
        moving("GIVE_EFFECT", m, {
          effect: given([
            {
              effect: "SET_ATTACK_FINAL",
              to: "THIS_CARD",
              value: { fixed: { divide: [{ number: "ATTACK", of: { who: "AFFECTED_CARD" } }, 2], round: "UP" } },
            },
          ]),
          until: d,
        }),
      ],
    ],
    [
      "double the ATK of {m:moved} {d:cardEffectDuration}",
      ({ m, d }): MoveDraft[] => [
        moving("GIVE_EFFECT", m, {
          effect: given([
            {
              effect: "SET_ATTACK_FINAL",
              to: "THIS_CARD",
              value: { fixed: { multiply: [{ number: "ATTACK", of: { who: "AFFECTED_CARD" } }, 2] } },
            },
          ]),
          until: d,
        }),
      ],
    ],
    // Next-turn phase skips (Number 60: Dugares the Timeless)
    ...(
      [
        ["skip your next Draw Phase", "SKIP_DP"],
        ["skip your next Main Phase 1", "SKIP_M1"],
        ["skip the Battle Phase of your next turn", "SKIP_BP"],
      ] as const
    ).map(([words, effect]): Pattern => [
      words,
      (): MoveDraft[] => [forPlayer([{ effect, to: { players: "OWN" } }], 1, ["OWN_NEXT_TURN_END"])],
    ]),
    // Count-per-N-Levels send ("for every 4 Levels it has (round down), send 1 "Sinful Spoils" card from your hand and/or field to the GY (if face-down, reveal it)": The Hallowed Azamina)
    ...["", " ( if face-down , reveal it )"].map(
      (revealNote): Pattern => [
        `for every {n:number} Levels it has ( round down ) , send 1 {x:cardPhrase} {at:fromOrInPlaces} to the GY${revealNote}`,
        ({ n, x, at }): MoveDraft[] => {
          const count: Value = { divide: [{ number: "LEVEL", of: BACK_ONE }, n], round: "DOWN" };
          const pick = pickOf(one, x, at);
          return [
            take("TO_GRAVE", {
              ...pick,
              count: { min: count, max: count },
              // "(if face-down, reveal it)" explicitly permits face-down cards on your field (including S/Ts) to be revealed and sent
              ...(revealNote && pick.from.own && !pick.from.opponent && !x.faceUp && !at.faceUp.length
                ? { card: x.card }
                : {}),
            }),
          ];
        },
      ],
    ),
    // Losing LP (not paying, not taking damage: Duel.SetLP(tp, Duel.GetLP(tp) - v); Regulus, the Prince of Endymion; Deception of the Sinful Spoils)
    ...["you lose", "lose"].flatMap((verb): Pattern[] => [
      [
        `${verb} {n:number} LP`,
        ({ n }): MoveDraft[] => [
          { move: "SET_LP", player: "OWN", amount: { subtract: [{ lifePoints: "OWN" }, n] } },
        ],
      ],
      [
        `${verb} LP equal to {v:amount}`,
        ({ v }): MoveDraft[] => [
          { move: "SET_LP", player: "OWN", amount: { subtract: [{ lifePoints: "OWN" }, v] } },
        ],
      ],
    ]),
    [
      "make your opponent lose {n:number} LP",
      ({ n }): MoveDraft[] => [
        { move: "SET_LP", player: "OPPONENT", amount: { subtract: [{ lifePoints: "OPPONENT" }, n] } },
      ],
    ],
    [
      "make your opponent lose LP equal to {v:amount}",
      ({ v }): MoveDraft[] => [
        { move: "SET_LP", player: "OPPONENT", amount: { subtract: [{ lifePoints: "OPPONENT" }, v] } },
      ],
    ],
    // The Sun God Leading Down into Darkness: "Its controller takes damage equal to its original ATK"
    [
      "its controller takes damage equal to {v:amount}",
      ({ v }): MoveDraft[] => [{ move: "DAMAGE", ofController: BACK, amount: v }],
    ],
    // Makyura, Destructor of the Sun God: "if you Set a Trap or Quick-Play Spell, it can be activated this turn"
    [
      "it can be activated this turn",
      (): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards: BACK_ONE,
          effect: given([
            { effect: "TRAP_ACT_IN_SET_TURN", to: "THIS_CARD" },
            { effect: "QP_ACT_IN_SET_TURN", to: "THIS_CARD" },
          ]),
          until: UNTIL_END_OF_TURN,
        },
      ],
    ],
    ...lifePoints("pay", "LP", "PAY_LP", "OWN"),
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
    // Paying LP down to a fixed remainder ("pay LP so that you only have 100 left": Ra; "... 1 left": Sun God of Darkness)
    [
      "pay LP so that you only have {n:number} left",
      ({ n }): MoveDraft[] => [
        {
          move: "PAY_LP",
          amount: { subtract: [{ lifePoints: "OWN" }, n] },
          player: "OWN",
          requires: [{ compare: { value: { lifePoints: "OWN" }, is: "MORE", to: n } }],
        },
      ],
    ],
    ...(
      [
        ["{n:number}", ({ n }: { n: number }) => exactly(n)],
        ["up to {n:number}", ({ n }: { n: number }) => ({ min: 1, max: n })],
        ["any number of", () => ({ min: 1, max: 99 })],
      ] as [string, (slots: any) => Count][]
    ).flatMap(([qty, count]): Pattern[] => [
      [
        `detach ${qty} {w:xyzMaterial} from this card`,
        (slots) => [
          take("DETACH", {
            pick: "CHOSEN",
            count: count(slots),
            from: { own: ["OVERLAY"] },
            card: { among: [{ who: "MATERIALS_OF", of: THIS }] },
          }),
        ],
      ],
      [
        `detach ${qty} {w:xyzMaterial} of the same type ( Monster , Spell , or Trap ) from this card`,
        (slots) => [
          take("DETACH", {
            pick: "CHOSEN",
            count: count(slots),
            from: { own: ["OVERLAY"] },
            card: {
              among: [{ who: "MATERIALS_OF", of: THIS }],
              none: [{ relations: [{ property: "TYPE", differsFrom: { who: "CHAIN_LINK" } }] }],
            },
          }),
        ],
      ],
      // Detach from any monster(s) you control, your opponent controls, or on either field (Dark Ceruvim Irisfil, Goblin's Crazy Beast)
      ...(
        [
          ["a monster you control", { own: ["OVERLAY"] }],
          ["a monster ( s ) you control", { own: ["OVERLAY"] }],
          ["a monster on the field", { own: ["OVERLAY"], opponent: ["OVERLAY"] }],
          ["a monster ( s ) on the field", { own: ["OVERLAY"], opponent: ["OVERLAY"] }],
          ["a monster your opponent controls", { opponent: ["OVERLAY"] }],
          ["a monster ( s ) your opponent controls", { opponent: ["OVERLAY"] }],
        ] as [string, Places][]
      ).map(
        ([source, from]): Pattern => [
          `detach ${qty} {w:xyzMaterial} from ${source}`,
          (slots) => [
            take("DETACH", {
              pick: "CHOSEN",
              count: count(slots),
              from,
              card: {},
            }),
          ],
        ],
      ),
    ]),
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
    ["that Effect Monster", (): Moved => ({ cards: BACK_MONSTER })],
    ["that {f:frame} Monster", (): Moved => ({ cards: BACK_MONSTER })],
      ["that face-up monster on the field", (): Moved => ({ cards: BACK_MONSTER })],
    ] as const
  ).flatMap(([subject, moved]) =>
    ["first", "next"].flatMap((ordinal) =>
      ([false, true] as const).map((thisTurn): Pattern => [
        `the ${ordinal} time ${subject} would be destroyed {c:indestructableCause}${thisTurn ? " this turn" : ""} , it is not destroyed`,
        (slots) => notDestroyedOnce(moved(slots), slots.c, thisTurn),
      ]),
    ),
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
        ["in face-down Defense Position", "FACEDOWN_DEFENSE"],
        ["in Attack Position", "FACEUP_ATTACK"],
      ] as const
    ).flatMap(([words, position]): Pattern[] => [
      [words, () => ({ position: [position] })],
      [`, ${words}`, () => ({ position: [position] })],
    ]),
    [
      "to your zone a Link Monster points to",
      (): Partial<MoveDraft> => ({ zones: ["LINKED"] }),
    ],
    ...[
      "to your zone this card points to",
      ", to your zone this card points to",
      "to your zones this card points to",
      ", to your zones this card points to",
    ].map(
      (words): [string, () => Partial<MoveDraft>] => [words, () => ({ zones: ["LINKED_BY_THIS"] })],
    ),
    ...[
      "to your opponent's zone this card points to",
      ", to your opponent's zone this card points to",
      "to your opponent's zones this card points to",
      ", to your opponent's zones this card points to",
    ].map(
      (words): [string, () => Partial<MoveDraft>] => [
        words,
        () => ({ player: "OPPONENT", zones: ["LINKED_BY_THIS"] }),
      ],
    ),
    ...["to the Extra Monster Zone", "to an Extra Monster Zone"].map(
      (words): [string, () => Partial<MoveDraft>] => [
        words,
        () => ({ zones: ["EMZONE"] }),
      ],
    ),
    // To its player's own field, said where the card could be the opponent's ("Special Summon that monster to your field",
    // a monster from their GY): they control it
    ["to your field", (): Partial<MoveDraft> => ({ player: "OWN" })],
    // To the opponent's field: they control it, as a Token Summoned there (Nibiru's) does
    [
      "to your opponent's field",
      (): Partial<MoveDraft> => ({ player: "OPPONENT" }),
    ],
    // To/in a player's Main Monster Zone (Angelechy Opposition)
    ...["in your opponent's Main Monster Zone", "to your opponent's Main Monster Zone"].map(
      (words): [string, () => Partial<MoveDraft>] => [words, () => ({ player: "OPPONENT", zones: ["MZONE"] })],
    ),
    ...["in your Main Monster Zone", "to your Main Monster Zone"].map(
      (words): [string, () => Partial<MoveDraft>] => [words, () => ({ player: "OWN", zones: ["MZONE"] })],
    ),
    // A Spell or Trap Special Summoned as a monster, by its own effect (SUMMON_VALUE_SELF), with its stats as printed,
    // and whether it is still a Trap, which the move says or a sentence after it does (text.ts's rider)
    ...(
      [
        ["as an Effect Monster", "EFFECT"],
        ["as a Normal Monster", "NORMAL"],
      ] as const
    ).flatMap(([words, frame]): Pattern[] => {
      const asMonster = (s: { stats: PrintedStats; tuner: boolean }, stillTrap?: boolean): Partial<MoveDraft> => ({
        monster: { types: ["MONSTER", frame, ...(s.tuner ? ["TUNER"] : [])] },
        monsterStats: s.stats,
        summonType: ["SELF"],
        ...(stillTrap === undefined ? {} : { stillTrap }),
      });
      // With the Type and Attribute its activation declared (DECLARE), printed without them
      const declared = (n: number, k: number | null, d: number | null, stillTrap?: boolean): Partial<MoveDraft> => {
        const move = asMonster({ stats: { race: DECLARED, attribute: DECLARED, level: n, atk: k, def: d }, tuner: false }, stillTrap);
        return { ...move, monster: { ...move.monster!, races: [DECLARED], attributes: [DECLARED] } };
      };
      const levelStats = "( Level {n:number} / ATK {k:printedStat} / DEF {d:printedStat} ) with that Type and Attribute";
      return [
        [`${words} {s:monsterStats}`, ({ s }) => asMonster(s)],
        [`${words} {s:monsterStats} {t:stillTrap}`, ({ s, t }) => asMonster(s, t)],
        [`${words} ${levelStats}`, ({ n, k, d }) => declared(n, k, d)],
        [`${words} ${levelStats} {t:stillTrap}`, ({ n, k, d, t }) => declared(n, k, d, t)],
      ];
    }),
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
  /**
   * Moves done in place of others ("you can Special Summon that monster to your field instead, but it cannot attack"):
   * "instead" ends them, before what ", but" gives what they moved.
   */
  insteadMoves: [
    ["{m:moves} instead", ({ m }) => m],
    ["{m:moves} , instead", ({ m }) => m],
    // Ellipsis of "to the GY" when the first branch already stated it (Zenna's Deceiving Doll Maidens)
    ["send {m:moved} instead", ({ m }) => [moving("TO_GRAVE", m)]],
    [
      "{m:moves} instead , except {z:cardName}",
      ({ m, z }): MoveDraft[] | undefined => {
        const last: MoveDraft = m[m.length - 1];
        return last.picked
          ? [...m.slice(0, -1), { ...last, picked: except(last.picked, z) }]
          : undefined;
      },
    ],
    [
      "{m:move} instead , but {b:butClause}",
      ({ m, b }): MoveDraft[] => {
        const last: MoveDraft = m[m.length - 1];
        return [...m, ...(b as MoveDraft[]).map((move) => withButTarget(move, last))];
      },
    ],
  ],
  butClause: [
    // Witch of the Black Forest / Sangan / Flametongue: cannot activate cards, or the effects of cards, with that/its name for the rest of this turn
    ...["that", "its"].map(
      (word): Pattern => [
        `you cannot activate cards , or the effects of cards , with ${word} name for the rest of this turn`,
        (): MoveDraft[] => [
          forPlayer([
            {
              effect: "CANNOT_ACTIVATE",
              to: { players: "OWN" },
              requires: [{ effect: { card: { names: [{ code: BACK_ONE }] } } }],
            },
          ]),
        ],
      ],
    ),
    // Salamangreat Sunlight Wolf: "for the rest of this turn, you cannot Normal Summon/Set or Special Summon monsters with the added monster's name"
    ...["the added monster's", "that", "its"].map(
      (word): Pattern => [
        `for the rest of this turn , you cannot Normal Summon / Set or Special Summon monsters with ${word} name`,
        (): MoveDraft[] => [
          forPlayer(
            ["CANNOT_SUMMON", "CANNOT_MSET", "CANNOT_SPECIAL_SUMMON"].map((effect) => ({
              effect,
              to: { players: "OWN" },
              cards: { names: [{ code: BACK_ONE }] },
            })),
          ),
        ],
      ],
    ),
    // Salamangreat Charge: "for the rest of this turn, its effects are negated, also it cannot attack"
    [
      "for the rest of this turn , its effects are negated , also it {p:predicates}",
      ({ p }): MoveDraft[] => [
        { move: "GIVE_EFFECT", cards: BACK_ONE, effect: negated(), until: UNTIL_END_OF_TURN },
        ...giving({ cards: BACK_ONE }, p, UNTIL_END_OF_TURN),
      ],
    ],
    // Beyond the Pendulum: lingering lock lifted early if you Pendulum Summon after this effect resolves
    [
      "for the rest of this turn , unless you Pendulum Summon after this effect resolves , you cannot activate monster effects , and the effects of any cards in your Pendulum Zones are negated",
      (): MoveDraft[] => [
        forPlayer(
          [
            { effect: "CANNOT_ACTIVATE", to: { players: "OWN" }, requires: [{ effect: { types: ["MONSTER"] } }] },
            { effect: "DISABLE", to: { places: { own: ["PZONE"] } } },
          ],
          1,
          ["END_PHASE", "OWN_PENDULUM_SUMMON"],
        ),
      ],
    ],
    // A rule on what it moved, while it stays face-up on the field ("but it cannot attack": RESET_EVENT+RESETS_STANDARD)
    ...[...BUT_TARGETS, ["they", BACK] as const].map(([pronoun, cards]): Pattern => [
      `${pronoun} {p:predicates}`,
      ({ p }) => giving({ cards }, p, ["LEAVES_FIELD_OR_FLIPS"]),
    ]),
    // It/they are banished or placed on the bottom of the Deck instead of leaving the field any other way
    ...(
      [
        ["banish it when it leaves the field", BACK_ONE, "LOCATION_REMOVED"],
        ["banish them when they leave the field", BACK, "LOCATION_REMOVED"],
        ["place it on the bottom of the Deck when it leaves the field", BACK_ONE, "LOCATION_DECKBOT"],
        ["place them on the bottom of the Deck when they leave the field", BACK, "LOCATION_DECKBOT"],
        ["return it to the Extra Deck when it leaves the field", BACK_ONE, "LOCATION_DECK"],
        ["return them to the Extra Deck when they leave the field", BACK, "LOCATION_DECK"],
      ] as const
    ).map(([words, cards, value]): Pattern => [
      words,
      (): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards,
          effect: given([
            {
              effect: "LEAVE_FIELD_REDIRECT",
              to: "THIS_CARD",
              value,
            },
          ]),
          until: ["RESETS_REDIRECT"],
        },
      ],
    ]),
    // A player rule that applies while the moved monster stays face-up in the Monster Zone (Unchained Soul of Sharvara)
    [
      "while it is face-up in the Monster Zone , {r:rule}",
      ({ r }): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards: BACK_ONE,
          effect: { ...given(r), where: ["MZONE"] },
          until: ["LEAVES_FIELD_OR_FLIPS"],
        },
      ],
    ],
    // A player rule that applies while you control either of the moved face-up monsters (Unchained Firelord of Yama)
    ...[
      "{r:rule} , while you control either of those face-up monsters",
      "for each one , as long as it remains face-up in your Monster Zone , {r:rule}",
    ].map(
      (words): Pattern => [
        words,
        ({ r }): MoveDraft[] => [
          {
            move: "GIVE_EFFECT",
            cards: BACK,
            effect: { ...given(r), where: ["MZONE"] },
            until: ["LEAVES_FIELD_OR_FLIPS", "RESET_CONTROL"],
          },
        ],
      ],
    ),
    // A card Set this turn that can't be activated this turn, or a monster that can't activate its effects this turn (CANNOT_TRIGGER)
    ...(
      [
        ["it cannot be activated this turn", BACK_ONE],
        ["it cannot activate its effects this turn", BACK_ONE],
        ["they cannot activate their effects this turn", BACK],
      ] as const
    ).map(([words, cards]): Pattern => [
      words,
      (): MoveDraft[] => [
        {
          move: "GIVE_EFFECT",
          cards,
          effect: given([{ effect: "CANNOT_TRIGGER", to: "THIS_CARD" }]),
          until: UNTIL_END_OF_TURN,
        },
      ],
    ]),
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
    // Delayed phase moves on what the preceding move brought out ("but destroy/banish/... it during the End Phase / during your opponent's next End Phase / ...")
    ...(
      [
        ["destroy {target}", "DESTROY", {}],
        ["banish {target}", "BANISH", {}],
        ["send {target} to the GY", "TO_GRAVE", {}],
        ["return {target} to the hand", "TO_HAND", {}],
        ["shuffle {target} into the Deck", "TO_DECK", { deckPlace: ["DECKSHUFFLE"] }],
      ] as [string, MoveName, Partial<MoveDraft>][]
    ).flatMap(([action, move, rest]) =>
      BUT_TARGETS.map(([pronoun, cards]): Pattern => [
        `${action.replace("{target}", pronoun)} {t:delayedTiming}`,
        ({ t }: { t: DelayedTiming }) => [delayedPlayerMove([{ move, cards, ...rest }], t)],
      ]),
    ),
    // Delayed control return to owner ("(but shift control to its owner during the End Phase of this turn)": Sky Striker Ace - Camellia)
    [
      "shift control to its owner {t:delayedTiming}",
      ({ t }: { t: DelayedTiming }) => [delayedPlayerMove([{ move: "TAKE_CONTROL", cards: BACK_ONE, ofOwner: true }], t)],
    ],
    // Lingering player rule after ", but" ("but you cannot place another card with the same name with this effect of X this turn": The Stars of Raise Moon)
    [
      "{r:ruleTrailing} {d:playerDuration}",
      ({ d, r }) => [forPlayer(r, d.times, d.until)],
    ],
  ],
  /** How long what a move gives a card lasts, after it: with a comma, in brackets, or neither. */
  cardEffectDuration: [
    ...TURN_DURATIONS.filter((d) => d.cardDuration).flatMap(({ words, until, bracketed }): Pattern[] => {
      const full = ["LEAVES_FIELD_OR_FLIPS", ...until];
      return [
        [words, () => full],
        ...(bracketed
          ? ([
              [`, ${words}`, () => full],
              [`( ${words} )`, () => full],
            ] as Pattern[])
          : []),
      ];
    }),
    // Until it leaves the field or is flipped face-down, and not again after: what it was given is gone by then
    ["while face-up on the field", () => ["LEAVES_FIELD_OR_FLIPS"]],
    ["while it is face-up on the field", () => ["LEAVES_FIELD_OR_FLIPS"]],
    ["during that damage calculation only", () => ["DAMAGE_CAL"]],
  ],
  /**
   * What a card's name (and original ATK) become, copied from another card's: the card that has them, and their rules.
   * "that monster's" alone is its name as it is now (Dragon Knight Draco-Equiste's banished Synchro Monster).
   */
  copiedName: [
    [
      "{r:numberedCard} name becomes {t:numberedCard} original name",
      ({ r, t }): CopiedName => ({ cards: r, rules: [{ effect: "CHANGE_CODE", value: { value: { code: t, original: true } } }] }),
    ],
    [
      "{r:numberedCard} name becomes {t:numberedCard}",
      ({ r, t }): CopiedName => ({ cards: r, rules: [{ effect: "CHANGE_CODE", value: { value: { code: t } } }] }),
    ],
    // Its name and original ATK as they are now ("become that monster's": Blackwing - Aurora the Northern Lights;
    // "become that monster's name and original ATK": Phantom of Chaos)
    ...["{t:numberedCard}", "{t:numberedCard} name and original ATK"].map(
      (whose): Pattern => [
        `{r:numberedCard} name and original ATK become ${whose}`,
        ({ r, t }): CopiedName => ({
          cards: r,
          rules: [
            { effect: "CHANGE_CODE", value: { value: { code: t } } },
            { effect: "SET_BASE_ATTACK", value: { value: { number: "BASE_ATTACK", of: t } } },
          ],
        }),
      ],
    ),
  ],
  /**
   * What a card gets with a copied name: another card's effects in place of this one ("replace this effect with that
   * monster's original effects", "(if any)" saying no more: a monster without effects gives none), or a predicate of
   * "it", the card named before (Emperor Charles the Great's "it gains that target's original effects").
   */
  copiedRules: [
    ...["", " ( if any )"].map(
      (ifAny): Pattern => [
        `replace this effect with {t:numberedCard} original effects${ifAny}`,
        ({ t }): Rule[] => [copiedEffects(t, true, true)],
      ],
    ),
    ["it {p:predicate}", ({ p }): Rule[] => p],
  ],
  /** Moves that last a while: effects given to a player, or to cards. */
  lingeringPlayerMove: [
    // Artmage Pact -Awakening-: Fusion Summon activation protection + no opponent response when Fusion Summoned this way
    [
      "{d:playerDuration} , the activation of your cards and effects that include an effect that Fusion Summons a Fusion Monster cannot be negated , also your opponent cannot activate cards or effects when a monster is Fusion Summoned this way",
      ({ d }): MoveDraft[] => [
        forPlayer(
          [
            {
              effect: "CANNOT_INACTIVATE",
              to: "DUEL",
              requires: [{ chainLink: { categories: ["FUSION_SUMMON"] } }, { effect: { player: "OWN" } }],
            },
          ],
          d.times,
          d.until,
        ),
        {
          move: "PLAYER_EFFECT",
          effect: {
            kind: "AUTO",
            events: ["SPSUMMON_SUCCESS"],
            eventOf: "ANY",
            requires: [
              { eventCards: { count: 1, card: { summonedBy: ["FUSION"], summonedByPlayer: "OWN" } } },
              { chainLink: { categories: ["FUSION_SUMMON"] } },
            ],
            does: [
              {
                moves: [{ move: "CHAIN_LIMIT", cards: { who: "EVENT_CARDS" }, canRespond: "YOU", until: ["SUMMON"] }],
                optional: false,
              },
            ],
          },
          times: d.times,
          until: d.until,
        },
      ],
    ],
    ...playerRulePatterns("playerDuration"),
    // Phase-scoped lingering player rule ("during the Battle Phase of this turn, Xyz Monsters you control gain ATK equal to their Rank x 100": Dark Ceruvim Irisfil)
    [
      "during the Battle Phase of this turn , {r:rule}",
      ({ r }) => [
        forPlayer(
          (r as Applied[]).map((a) => ({
            ...a,
            requires: [...(a.requires ?? []), BATTLE_PHASE],
          })),
        ),
      ],
    ],
    [
      "{d:playerDuration} , {a:rule} , and {b:rule}",
      ({ d, a, b }) => [forPlayer([...a, ...b], d.times, d.until)],
    ],
    ["for the rest of this turn {r:rule}", ({ r }) => [forPlayer(r)]],
    // "this turn" inside the rule it lasts for: a Normal Summon more ("during your Main Phase this turn, in addition to ...")
    [
      "you can Normal Summon {s:quantifiedCards} during your Main Phase this turn , {t:extraNormalSummonTail}",
      ({ s }) => {
        const rule = extraNormalSummon(s);
        return rule && [forPlayer(rule)];
      },
    ],
    [
      "until the end of this turn , each time {d:replacedDamage} , gain that amount of LP instead",
      ({ d }: { d: { player: Side; reasons: string[]; requires: Condition[] } }) => [
        forPlayer([
          {
            effect: "REVERSE_DAMAGE",
            to: { players: d.player },
            requires: [{ reasons: d.reasons }, ...d.requires],
          },
        ]),
      ],
    ],
    // Lingering non-chain event watcher ("this turn, each time a card(s) is added to your opponent's hand, except by
    // drawing it, (immediately) draw 1 card": Squeeze, the New Moon of Raise Moon)
    [
      "{d:playerDuration} , each time {e:event} , immediately {r:resolution}",
      ({ d, e, r }): MoveDraft[] | undefined =>
        e.events?.length && !e.delay && !e.does?.length
          ? [
              {
                move: "PLAYER_EFFECT",
                effect: { ...e, kind: "AUTO", does: r },
                times: d.times,
                until: d.until,
              },
            ]
          : undefined,
    ],
    // Single-move form without "immediately" so trailing ", also ..." locks stay on the outer resolution (47605577)
    [
      "{d:playerDuration} , each time {e:event} , {m:moves}",
      ({ d, e, m }): MoveDraft[] | undefined =>
        e.events?.length && !e.delay && !e.does?.length
          ? [
              {
                move: "PLAYER_EFFECT",
                effect: { ...e, kind: "AUTO", does: [{ moves: m, optional: false }] },
                times: d.times,
                until: d.until,
              },
            ]
          : undefined,
    ],
    ["until the end of this turn , their ATK's become halved", () => [halvedAttack(BACK)]],
    ["until the end of this turn , their ATK become halved", () => [halvedAttack(BACK)]],
    // Guarded against picks so pluralSubject in lingeringPlayerMove never overlaps ("all ... monsters you control")
    [
      "{d:playerDuration} , {m:moved} {p:predicate}",
      ({ d, m, p }) =>
        m.picked || m.tokenStats || !d.until.length
          ? undefined
          : giving(m, p, ["LEAVES_FIELD_OR_FLIPS", ...d.until], d.times),
    ],
  ],
  /**
   * A duration said once before two clauses, which both last that long (Borrelsword Dragon's "until the end of this
   * turn, this card gains ATK equal to half that monster's current ATK, and if it does, that monster's current ATK is
   * halved"): the parts of a resolution (act.ts).
   */
  sharedDurationParts: [
    [
      "until the end of this turn , {m:moved} {p:predicate} , and if it does , {r:numberedCard} current ATK is halved",
      ({ m, p, r }): PartDraft[] | undefined =>
        m.picked || m.tokenStats
          ? undefined
          : [
              { moves: giving(m, p, UNTIL_END_OF_TURN), optional: false },
              { link: "AND_IF_YOU_DO", moves: [halvedAttack(r)], optional: false },
            ],
    ],
  ],
  /**
   * What applies once this card resolves, whatever else it did: a sentence of its own after the card's activation (a
   * rider, text.ts), or a clause after ", also" (act.ts), never the start of an effect.
   */
  afterCardResolves: playerRulePatterns("moveCardResolvesDuration"),
  /** Durations with "after this card resolves", kept disjoint from playerDuration so Spell activations cannot start with them. */
  moveCardResolvesDuration: TURN_DURATIONS.filter((d) => d.resolvesSuffix).map(
    ({ words, times, until }): Pattern => [`${words} after this card resolves`, () => ({ times, until })],
  ),
  /**
   * How long an effect given to its player lasts, as forPlayer counts it: until the End Phase (this turn's), the end of
   * its player's next turn, or never ("for the rest of this Duel": Dominus Impulse's lock).
   */
  playerDuration: TURN_DURATIONS.flatMap(({ words, times, until, resolvesSuffix }): Pattern[] => [
    [words, () => ({ times, until })],
    ...(resolvesSuffix ? ([[`${words} after this effect resolves`, () => ({ times, until })]] as Pattern[]) : []),
  ]),
  /** The monsters a Summon can use as material: every one that matches, in places. */
  usable: [
    ["{x:cardNoun} {at:fromOrInPlaces}", ({ x, at }): CardRef => usableIn(x, at)],
    // Own places plus a named/filtered pool elsewhere ("monsters from your hand, field, and/or "Prince of Fairies" your opponent controls": Tails of the Fairy Tails)
    [
      "{x:cardNoun} from your {a:place} , {b:place} , and / or {y:cardNoun} {at:fromOrInPlaces}",
      ({ x, a, b, y, at }): CardRef => ({
        cards: [
          usableIn(x, where("OWN", [...a.places, ...b.places], [...a.faceUp, ...b.faceUp])),
          usableIn({ ...y, monster: y.monster || x.monster }, at),
        ],
      }),
    ],
  ],
  /**
   * How a Fusion Summon moves its materials, when not to the GY, and from where it takes them: "Fusion Materials mentioned
   * on it" and "its materials" are any monsters it can use, as a Fusion Summon uses no others; "Psychic monsters ... as
   * material" are those.
   */
  fusionMaterialMove: (
    [
      ["banishing", "", "BANISH"],
      ["shuffling", " into the Deck", "TO_DECK"],
    ] as const
  ).flatMap(([gerund, into, materialMove]): Pattern[] => [
    [
      `${gerund} {u:fusionMaterials} {at:fromOrInPlaces}${into}`,
      ({ at }): Partial<MoveDraft> => ({ to: usableIn(MONSTERS, at), materialMove }),
    ],
    ...[" as material", ""].map((asMat): Pattern => [
      `${gerund} {x:cardNoun} {at:fromOrInPlaces}${into}${asMat}`,
      ({ x, at }): Partial<MoveDraft> => ({ to: usableIn(x, at), materialMove }),
    ]),
    [
      `${gerund} this card you control and {x:cardNoun} {at:fromOrInPlaces}${into} as material`,
      ({ x, at }): Partial<MoveDraft> => {
        const pool = usableIn(x, at);
        const coversSelf = at.side !== "OPPONENT" && (at.places.includes("MZONE") || at.places.includes("ONFIELD"));
        return {
          to: coversSelf ? pool : { cards: [THIS, pool] },
          materialMove,
          requires: [INCLUDING_THIS],
        };
      },
    ],
    [
      `${gerund} this card from your {l:placeList} and {x:cardNoun} {at:fromOrInPlaces}${into} as material`,
      ({ l, x, at }): Partial<MoveDraft> => {
        const pool = usableIn(x, at);
        const coversSelf = at.side !== "OPPONENT" && l.places.every((pl: string) => at.places.includes(pl));
        return {
          to: coversSelf ? pool : { cards: [THIS, pool] },
          materialMove,
          requires: [INCLUDING_THIS],
        };
      },
    ],
  ]).concat([
    // Its places after the Deck: "into the Deck, from among your cards on the field, in your GY, and/or your face-up
    // banished cards"
    [
      "shuffling {u:fusionMaterials} into the Deck , {at:fusionMaterialPlaces}",
      ({ at }): Partial<MoveDraft> => ({ to: usableIn(MONSTERS, at), materialMove: "TO_DECK" }),
    ],
  ]),
  /** Conditional extra Fusion material pool ("banish monsters from your field and/or either player's GY as material", "return monsters from any banishment to the GY as material"). */
  extraFusionMaterials: [
    [
      "banish {x:cardNoun} from your field and / or either player's GY as {w:fusionMaterial}",
      ({ x }) => ({
        to: { all: { from: { own: ["ONFIELD", "GRAVE"], opponent: ["GRAVE"] }, card: x.card } },
        materialMove: "BANISH" as const,
      }),
    ],
    [
      "banish {x:cardNoun} {at:fromOrInPlaces} as {w:fusionMaterial}",
      ({ x, at }) => ({
        to: usableIn(x, at),
        materialMove: "BANISH" as const,
      }),
    ],
    [
      "return {x:cardNoun} {at:fromOrInPlaces} to the GY as {w:fusionMaterial}",
      ({ x, at }) => ({
        to: usableIn(x, at),
      }),
    ],
    [
      "shuffle {x:cardNoun} {at:fromOrInPlaces} into the Deck as {w:fusionMaterial}",
      ({ x, at }) => ({
        to: usableIn(x, at),
        materialMove: "TO_DECK" as const,
      }),
    ],
  ],
  /** Where a Fusion Summon's materials come from, printed after the Deck it shuffles them into; banished ones face-up. */
  fusionMaterialPlaces: [
    ...[
      "from your monsters on the field , GY , and / or face-up banished cards",
      "from among your cards on the field , in your GY , and / or your face-up banished cards",
    ].map((words): Pattern => [words, (): Where => where("OWN", ["ONFIELD", "GRAVE", "REMOVED"], ["REMOVED"])]),
    [
      "from among your cards on the field and / or your face-up banished cards",
      (): Where => where("OWN", ["ONFIELD", "REMOVED"], ["REMOVED"]),
    ],
  ],
  fusionMaterials: [
    ...["Fusion Materials", "materials"].flatMap((noun) =>
      ["mentioned", "listed"].flatMap((verb) => [`${noun} ${verb} on it`, `the ${noun} ${verb} on it`]),
    ),
    "its materials",
    "its Fusion Materials",
  ].map((words): [string, () => true] => [words, () => true]),
  fusionMaterial: ["material", "Fusion Material", "Fusion Materials"].map(
    (words): [string, () => true] => [words, () => true],
  ),
  /** An Xyz Monster's materials. */
  xyzMaterial: ["material", "materials", "Xyz Material", "Xyz Materials"].map(
    (words): [string, () => true] => [words, () => true],
  ),
  /** What a move takes: cards it picks, this card, or cards mentioned before ("it", "that card": one card; "them"). */
  moved: [
    ["{p:pick}", ({ p }) => picked(p)],
    // Including this card among the picked cards ("banish 3 Spells/Traps from your GY, including this card": Like the Diabell, Play the Diabell)
    [
      "{p:pick} , including this card",
      ({ p }): Moved => ({
        cards: PICKED,
        picked: {
          ...p,
          pickRequires: [...(p.pickRequires ?? []), { contains: { group: THIS_PICK, card: THIS } }],
        },
        ...(p.from.own?.length && !p.from.opponent ? { where: p.from.own } : {}),
      }),
    ],
    // One of two picks, each from its own places ("1 "Dogmatika" monster from your Deck or 1 "Despia" monster from your
    // Extra Deck")
    [
      "{a:pick} or {b:pick}",
      ({ a, b }): Moved | undefined => {
        const p = either(a, b);
        return p && picked(p);
      },
    ],
    [
      "{a:pick} and {b:pick}",
      ({ a, b }): Moved | undefined => {
        const p = bothPicks(a, b, "CHOSEN");
        return p && picked(p);
      },
    ],
    ["{p:distinctPick}", ({ p }) => picked(p)],
    // Up to as many as the cards mentioned last (Whisker Blitzclique: "destroy up to that many cards on the field")
    [
      "up to that many {x:cardPhrase} {at:fromOrInPlaces}",
      ({ x, at }): Moved => {
        const many: Value = { countOf: { cards: BACK } };
        return picked(pickOf({ min: 1, max: many }, x, at));
      },
    ],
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
      ...[
        `{n:number} card from the top of ${whose} Deck`,
        `{n:number} cards from the top of ${whose} Deck`,
      ].map((words): Pattern => [words, ({ n }): Moved => picked(deckTop(n, side))]),
    ]),
    ["this card", (): Moved => ({ cards: THIS })],
    ["this card in the GY", (): Moved => ({ cards: THIS, where: ["GRAVE"] })],
    ["this face-up card", (): Moved => ({ cards: THIS })],
    [
      "this card from your {l:placeList}",
      ({ l }): Moved => ({ cards: THIS, where: l.places }),
    ],
    // This card's GY is its owner's, as it is its player's ("add this card from the GY to your hand")
    ["this card from the GY", (): Moved => ({ cards: THIS, where: ["GRAVE"] })],
    ["this card from the field", (): Moved => ({ cards: THIS, where: ["ONFIELD"] })],
    // Choice between this card on the field and a 1-card pick from another zone (The True Sun God: "this card from the field, or 1 X from your Deck,")
    [
      "this card from the field , or {p:pick} ,",
      ({ p }): Moved | undefined => {
        if (p.pick !== "CHOSEN" || p.count === "ALL" || p.count.min !== 1 || p.count.max !== 1) return undefined;
        const own = [...new Set(["ONFIELD" as Place, ...(p.from.own ?? [])])];
        return picked({
          pick: "CHOSEN",
          count: one,
          from: { ...p.from, own },
          card: {
            anyOf: [
              { places: ["ONFIELD"], among: [THIS] },
              both(p.card, p.from.own?.length ? { places: p.from.own } : {}),
            ],
          },
        });
      },
    ],
    ["this face-up card from the field", (): Moved => ({ cards: THIS, where: ["ONFIELD"] })],
    ["this card you control", (): Moved => ({ cards: THIS, where: ["ONFIELD"] })],
    // This card together with picked card(s) (Jupredo: "destroy this card and 1 ... monster in your hand or face-up field")
    [
      "this card and {p:pick}",
      ({ p }): Moved => ({
        cards: { ref: "?", plus: [THIS] },
        picked: { ...p, card: both(p.card, { states: ["NOT_SELF"] }) },
      }),
    ],
    [
      "this card you control or from your GY",
      (): Moved => ({ cards: THIS, where: ["ONFIELD", "GRAVE"] }),
    ],
    ["this equipped card", (): Moved => ({ cards: THIS, where: ["SZONE"] })],
    ["this banished card", (): Moved => ({ cards: THIS, where: ["REMOVED"] })],
    // The cards mentioned last and this card, together ("target 1 … and 1 card on the field; shuffle both of those cards
    // and this card into the Deck")
    ["both", (): Moved => ({ cards: BACK })],
    ["both those cards", (): Moved => ({ cards: BACK })],
    ["both of those cards and this card", (): Moved => ({ cards: { cards: [BACK, THIS] } })],
    ["this card and the Special Summoned monsters", (): Moved => ({ cards: { cards: [THIS, { moved: "SPECIAL_SUMMON" }] } })],
    ["the monsters Special Summoned by this effect", (): Moved => ({ cards: { moved: "SPECIAL_SUMMON" } })],
    ["both it and this card", (): Moved => ({ cards: { cards: [BACK_ONE, THIS] } })],
    ["both this card and that monster", (): Moved => ({ cards: { cards: [THIS, BACK_MONSTER] } })],
    // Distinct opponent's target and this card, and own target (Keaf, Murk of the Ghoti)
    ["both that opponent's monster and this card", (): Moved => ({ cards: { cards: [{ ref: "?target-opponent" }, THIS] } })],
    ["your targeted monster", (): Moved => ({ cards: { ref: "?target-own" } })],
    // This card in hand together with the monster mentioned last (Wizard @Ignister)
    ["both this card in your hand and that monster", (): Moved => ({ cards: { cards: [THIS, BACK_MONSTER] }, where: ["HAND"] })],
    ["it", (): Moved => ({ cards: BACK_ONE })],
    [
      "it and {p:pick}",
      ({ p }): Moved | undefined =>
        p.pick === "ALL" && !p.pickRequires
          ? { cards: { cards: [BACK_ONE, { all: { from: p.from, card: p.card } }] } }
          : undefined,
    ],
    ["that card", (): Moved => ({ cards: BACK_ONE })],
    ["them", (): Moved => ({ cards: BACK })],
    ["that target", (): Moved => ({ cards: BACK_TARGET })],
    ["that monster", (): Moved => ({ cards: BACK_MONSTER })],
    ["that monster you control", (): Moved => ({ cards: BACK_MONSTER })],
    ["that monster ( s )", (): Moved => ({ cards: BACK })],
    ...[
      "the monster that activated that effect",
      "the card that activated that effect",
      "the monster that activated its effect",
      "the card that activated its effect",
    ].map((words): Pattern => [words, (): Moved => ({ cards: { who: "CHAIN_LINK_CARD" } })]),
    ["that face-up monster", (): Moved => ({ cards: BACK_MONSTER })],
    ["that Effect Monster", (): Moved => ({ cards: BACK_MONSTER })],
    ["that {f:frame} Monster", (): Moved => ({ cards: BACK_MONSTER })],
    ...["that Summoned monster", "the Summoned monster"].map(
      (words): Pattern => [words, (): Moved => ({ cards: { moved: "SPECIAL_SUMMON" } })],
    ),
    ["that Special Summoned monster", (): Moved => ({ cards: { who: "EVENT_CARDS" } })],
    ["that Special Summoned monster ( s )", (): Moved => ({ cards: { who: "EVENT_CARDS" } })],
    ["those targets", (): Moved => ({ cards: BACK_TARGET })],
    ["those targeted cards", (): Moved => ({ cards: BACK_TARGET })],
    ...["the targeted card", "the targeted monster", "that targeted card", "that targeted monster"].map(
      (words): Pattern => [words, (): Moved => ({ cards: BACK_TARGET })],
    ),
    ...["the revealed card", "the revealed monster", "that revealed card", "that revealed monster"].map(
      (words): Pattern => [words, (): Moved => ({ cards: backTo("REVEAL") })],
    ),
    // "them", said to be monsters (Berserk Archfiend's "target up to 2 face-up monsters ...; Special Summon this card ...,
    // and if you do, destroy those monsters")
    ["those monsters", (): Moved => ({ cards: BACK })],
    ["those cards", (): Moved => ({ cards: BACK })],
    // Some of the cards a player was shown, from the place they looked at (Kewl Tune Crackle's "look at your opponent's
    // Extra Deck, and if you do, banish (face-up) 1 card from it"; Hyperinvoked Aeon's "banish up to 3 cards from it")
    ...["{n:number} card from it", "{n:number} cards from it"].map(
      (words): Pattern => [
        words,
        ({ n }): Moved => picked({ pick: "CHOSEN", count: exactly(n), from: {}, card: { among: [backTo("REVEAL")] } }),
      ],
    ),
    ...["up to {n:number} card from it", "up to {n:number} cards from it"].map(
      (words): Pattern => [
        words,
        ({ n }): Moved => picked({ pick: "CHOSEN", count: { min: 1, max: n }, from: {}, card: { among: [backTo("REVEAL")] } }),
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
    // A card of the same card type (Monster, Spell, or Trap) as the activated chain link (Invoked Mechaba)
    [
      "the same type of card ( Monster , Spell , or Trap ) {at:fromOrInPlaces}",
      ({ at }): Moved =>
        picked(
          pickOf(
            one,
            {
              card: { none: [{ relations: [{ property: "TYPE", differsFrom: { who: "CHAIN_LINK" } }] }] },
              monster: false,
            },
            at,
          ),
        ),
    ],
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
    ...["with different names", "with different names from each other"].flatMap((diff): Pattern[] => [
      ...[
        `{x:cardPhrase} ${diff} {at:fromOrInPlaces} , up to the number of {c:counted}`,
        `{x:cardPhrase} ${diff} {at:fromOrInPlaces} up to the number of {c:counted}`,
      ].map((words): Pattern => [
        words,
        ({ x, at, c }): PickDraft => ({
          ...pickOf({ min: 1, max: c }, x, at),
          pickRequires: [allDifferent("NAME")],
        }),
      ]),
      ...[
        `{s:quantifiedCards} ${diff} {at:fromOrInPlaces}`,
        `{s:quantifiedCards} {at:fromOrInPlaces} ${diff}`,
        `{s:quantifiedCards} {at:fromOrInPlaces} , ${diff}`,
      ].flatMap((words): Pattern[] => [
        [
          words,
          ({ s, at }): PickDraft => ({
            ...pickOf(s.count, s.noun, at),
            pickRequires: [allDifferent("NAME")],
          }),
        ],
        [
          `${words} {e:pickExcept}`,
          ({ s, at, e }): PickDraft => {
            const extra: CardFilter = e.exceptNames ? { none: [{ names: e.exceptNames }] } : e.mod ?? {};
            return {
              ...pickOf(s.count, { ...s.noun, card: both(s.noun.card, extra) }, at),
              pickRequires: [allDifferent("NAME")],
            };
          },
        ],
      ]),
      ...[
        `{s:quantifiedCards} ${diff} {at:fromOrInPlaces} , that are {f:cardPhraseOrList}`,
        `{s:quantifiedCards} {at:fromOrInPlaces} ${diff} , that are {f:cardPhraseOrList}`,
        `{s:quantifiedCards} {at:fromOrInPlaces} , ${diff} , that are {f:cardPhraseOrList}`,
      ].map((words): Pattern => [
        words,
        ({ s, at, f }): PickDraft => ({
          ...pickOf(s.count, { ...s.noun, card: both(s.noun.card, f) }, at),
          pickRequires: [allDifferent("NAME")],
        }),
      ]),
    ]),
    // Same property among the picked cards, with different names (Rikka Moonlit Waters:
    // "2 "Rikka" monsters with the same Level but different names from your Deck")
    ...(
      [
        ["Level", "LEVEL"],
        ["original Level", "ORIGINAL_LEVEL"],
        ["Attribute", "ATTRIBUTE"],
        ["Type", "RACE"],
        ["Rank", "RANK"],
      ] as const
    ).flatMap(([word, prop]): Pattern[] =>
      [
        `{s:quantifiedCards} with the same ${word} but different names {at:fromOrInPlaces}`,
        `{s:quantifiedCards} with the same ${word} , but different names , {at:fromOrInPlaces}`,
      ].map((pattern): Pattern => [
        pattern,
        ({ s, at }): PickDraft => ({
          ...pickOf(s.count, s.noun, at),
          pickRequires: [allSame(prop), allDifferent("NAME")],
        }),
      ]),
    ),
  ],
  /** A Token's stats as printed: "( Beast / EARTH / Level 1 / ATK 0 / DEF 0 )". */
  tokenStats: [
    [
      "( {r:race} / {a:attribute} / Level {n:number} / ATK {k:printedStat} / DEF {d:printedStat} )",
      ({ r, a, n, k, d }): PrintedStats => ({
        race: r,
        attribute: a,
        level: n,
        atk: k,
        def: d,
      }),
    ],
  ],
  /** A Trap Monster's stats as printed, a Token's with "Tuner" after its Type: "( Machine / Tuner / WIND / Level 1 / ATK 0 / DEF 0 )". */
  monsterStats: [
    ["{s:tokenStats}", ({ s }) => ({ stats: s, tuner: false })],
    [
      "( {r:race} / Tuner / {a:attribute} / Level {n:number} / ATK {k:printedStat} / DEF {d:printedStat} )",
      ({ r, a, n, k, d }) => ({ stats: { race: r, attribute: a, level: n, atk: k, def: d }, tuner: true }),
    ],
  ],
  /** Whether a Spell or Trap Special Summoned as a monster is still a Trap too, as the move prints it. */
  stillTrap: [
    ["( this card is also still a Trap )", () => true],
    ["( this card is NOT treated as a Trap )", () => false],
  ],
  /** An ATK or DEF as printed: a number, or "?" (null), which an effect works out. */
  printedStat: [
    ["{n:number}", ({ n }): number => n],
    ["?", (): null => null],
  ],
  /** What a reveal shows the opponent: this card from the hand, a previously mentioned card ("it"), and cards it picks. */
  revealed: [
    ["it", () => [back("REVEAL", { player: "OPPONENT" })]],
    [
      "this card",
      () => [self("REVEAL", { where: ["HAND"], player: "OPPONENT" })],
    ],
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
    // Cards it picks alone ("reveal 3 "Enneacraft" cards from your Deck"): they stay where they are
    ["{p:pick}", ({ p }) => [take("REVEAL", p, { player: "OPPONENT" })]],
  ],
};
