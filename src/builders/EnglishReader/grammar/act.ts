/** What comes after the colon: what an effect costs, targets and does, its modes, and its resolution's parts. */
import type {
  CardFilter,
  CardNumber,
  CardRef,
  Condition,
  Value,
} from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import type { Grammar, Pattern } from "../../EnglishReader/engine.js";
import {
  allBy,
  back,
  BACK,
  BACK_MONSTER,
  BACK_ONE,
  BACK_TARGET,
  backTo,
  both,
  control,
  countOf,
  type Draft,
  exactly,
  forPlayer,
  given,
  materialsInclude,
  type MoveDraft,
  type PartDraft,
  type PickDraft,
  PICKED,
  HIDDEN,
  one,
  pickOf,
  summonedBy,
  take,
  THIS,
  THIS_PICK,
  type Where,
  withoutMonster,
} from "../../EnglishReader/phrases.js";
import {
  type Fragment,
  type Clause,
  type ModeDraft,
  FIELD,
  needing,
  partsOf,
  modesOf,
  tributesOf,
  happened,
  either,
  CARDS,
  MONSTERS,
  pointedTo,
  hard,
  keptActivation,
  twins,
} from "./shared.js";

/** What the words before a list of modes give them. */
interface ModeChoice {
  /** Each mode's own limit ("but you can only use each effect of X once per turn"). */
  limit?: ReturnType<typeof hard>;
  /** What is done after whichever mode is chosen ("also ..."). */
  also?: MoveDraft[];
}
/** The modes a choice's words are followed by, with what those words give them. */
function chosen(choice: ModeChoice, modes: ModeDraft[]): Fragment {
  const fragment = modesOf(modes, choice.limit);
  return choice.also
    ? {
        ...fragment,
        does: [
          ...fragment.does!,
          { link: "AND", moves: choice.also, optional: false },
        ],
      }
    : fragment;
}

/**
 * Moves made later, at this turn's End Phase ("add 1 ... to your hand during the End Phase of this turn", "destroy it
 * during the End Phase"): an effect on its player that makes them once then, as the scripts' EVENT_PHASE+PHASE_END
 * effect with a count limit of 1, reset at that End Phase. Its moves finish with the outer effect's References
 * inherited so pronouns inside them resolve to the outer effect's picks without re-describing them.
 */
function atEndPhase(moves: MoveDraft[]): Clause {
  return {
    moves: [
      {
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
      },
    ],
    optional: false,
  };
}
const END_PHASE_CLAUSES: Pattern[] = [
  "{m:moves} during the End Phase of this turn",
  "during the End Phase of this turn , {m:moves}",
  "{m:moves} during the End Phase",
  "during the End Phase , {m:moves}",
].map((words): Pattern => [words, ({ m }) => atEndPhase(m)]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Bullets applied in sequence: each after the one before, whatever that one did. */
const inSequence = (steps: PartDraft[][]): PartDraft[] =>
  steps.flatMap((parts, i) =>
    parts.map((part, j): PartDraft => (i > 0 && j === 0 ? { ...part, link: "ALSO_AFTER_THAT" } : part)),
  );

export const ACT: Grammar = {
  // ---- after the colon: what it costs, targets and does ----
  act: [
    [
      "You can {c:moves} ; {r:resolution} .",
      ({ c, r }): Fragment => ({ optional: true, cost: c, does: r }),
    ],
    [
      "You can {c:moves} , then target {t:target} ; {r:resolution} .",
      ({ c, t, r }): Fragment => ({
        optional: true,
        cost: c,
        targets: [t],
        does: r,
      }),
    ],
    // A Spell's or Trap's activation: what it costs, without "You can"
    [
      "{c:moves} ; {r:resolution} .",
      ({ c, r }): Fragment => ({ cost: c, does: r }),
    ],
    [
      "{c:moves} , then target {t:target} ; {r:resolution} .",
      ({ c, t, r }): Fragment => ({ cost: c, targets: [t], does: r }),
    ],
    [
      "You can target {t:target} ; {r:resolution} .",
      ({ t, r }): Fragment => ({ optional: true, targets: [t], does: r }),
    ],
    [
      "Target {t:target} ; {r:resolution} .",
      ({ t, r }): Fragment => ({ targets: [t], does: r }),
    ],
    [
      "Activate this card by targeting {t:target} ; {r:resolution} .",
      ({ t, r }) => keptActivation(t, r),
    ],
    [
      "Activate this card by targeting {t:target} .",
      ({ t }) => keptActivation(t),
    ],
    // What activating it costs, said as how it is activated ("Activate this card by paying 1000 LP."): the card's
    // activation, which a Continuous or Field card's rules would give it with no cost otherwise
    [
      "Activate this card by {c:gerunds} .",
      ({ c }): Fragment => ({ kind: "ACTIVATE", cost: c }),
    ],
    [
      "Activate this card by {c:gerunds} ; {r:resolution} .",
      ({ c, r }): Fragment => ({ kind: "ACTIVATE", cost: c, does: r }),
    ],
    [
      "Activate this card by {c:gerunds} , then target {t:target} ; {r:resolution} .",
      ({ c, t, r }): Fragment | undefined => {
        const kept = keptActivation(t, r);
        return kept && { ...kept, cost: c };
      },
    ],
    [
      "You can {r:resolution} .",
      ({ r }): Fragment => ({ optional: true, does: r }),
    ],
    // Activated for nothing, where what it does isn't its player's to do ("...; your opponent banishes 1 of them")
    [
      "You can activate this effect ; {r:resolution} .",
      ({ r }): Fragment => ({ optional: true, does: r }),
    ],
    ["{r:resolution} .", ({ r }): Fragment => ({ does: r })],
    // Modes chosen as it is activated, after a cost or not ("You can discard 1 card, then activate 1 of these effects;")
    [
      "You can {x:modeChoice} ; {m:●mode}",
      ({ x, m }): Fragment => ({ optional: true, ...chosen(x, m) }),
    ],
    ["{x:modeChoice} ; {m:●mode}", ({ x, m }): Fragment => chosen(x, m)],
    [
      "You can {c:moves} , then {x:modeChoice} ; {m:●mode}",
      ({ c, x, m }): Fragment => ({ optional: true, cost: c, ...chosen(x, m) }),
    ],
    [
      "{c:moves} , then {x:modeChoice} ; {m:●mode}",
      ({ c, x, m }): Fragment => ({ cost: c, ...chosen(x, m) }),
    ],
    // After a target the modes are about ("target 1 face-up monster, then activate 1 of these effects; ● Increase that
    // target's Level by 1."): the target first, then any of the modes' own
    ...(
      [
        ["You can target", true],
        ["Target", false],
      ] as const
    ).map(([words, optional]): Pattern => [
      `${words} {t:target} , then {x:modeChoice} ; {m:●mode}`,
      ({ t, x, m }): Fragment => {
        const modes = chosen(x, m);
        return {
          ...(optional ? { optional } : {}),
          ...modes,
          targets: [t, ...(modes.targets ?? [])],
        };
      },
    ]),
    // Parts that need the number revealed to be at least, or exactly, a number, each after the one before
    [
      "You can {c:moves} ; apply all of these effects in sequence , based on {v:amount} , also {t:lingeringPlayerMove} . {l:●threshold}",
      ({ c, v, t, l }): Fragment => ({
        optional: true,
        cost: c,
        does: [
          ...(
            l as { is: "AT_LEAST" | "EQUAL"; n: number; parts: PartDraft[] }[]
          ).flatMap(({ is, n, parts }, i) =>
            parts.map(
              (part, j): PartDraft =>
                j > 0
                  ? part
                  : {
                      ...part,
                      ...(i > 0 ? { link: "ALSO_AFTER_THAT" } : {}),
                      requires: [
                        { compare: { value: v, is, to: n } },
                        ...(part.requires ?? []),
                      ],
                    },
            ),
          ),
          { link: "AND", moves: t, optional: false },
        ],
      }),
    ],
    // Effects its player has for the rest of the turn
    [
      "You can {c:move} ; apply these effects this turn . {l:●effect}",
      ({ c, l }): Fragment => ({
        optional: true,
        cost: c,
        does: [
          {
            moves: (l as Draft[]).flatMap(twins).map(
              (effect): MoveDraft => ({
                move: "PLAYER_EFFECT",
                player: "OWN",
                effect,
                until: ["END_PHASE"],
              }),
            ),
            optional: false,
          },
        ],
      }),
    ],
  ],
  /** The words that say modes follow, with what they give the modes: a limit each, and what is done after whichever is chosen. */
  modeChoice: [
    ["activate 1 of these effects", (): ModeChoice => ({})],
    [
      "activate 1 of these effects ( but you can only use each effect of {name} once per turn )",
      (): ModeChoice => ({ limit: hard() }),
    ],
    [
      "activate 1 of these effects ( but you can only use each of these effects of {name} once per turn )",
      (): ModeChoice => ({ limit: hard() }),
    ],
    [
      "activate 1 of these effects ( but you can only use each of these effects of {name} once per turn , also {t:lingeringPlayerMove} )",
      ({ t }): ModeChoice => ({ limit: hard(), also: t }),
    ],
    // Battle Phase skip resolves as part of effect resolution (not onActivation): negating the effect prevents the skip,
    // and multiple skips collapse onto the player's next Battle Phase they can enter (Konami FAQ, c20618850.lua / c31562086.lua)
    [
      "activate 1 of these effects , but skip your next Battle Phase after activation",
      (): ModeChoice => ({
        also: [
          forPlayer(
            [{ effect: "SKIP_BP", to: { players: "OWN" } }],
            1,
            ["NEXT_OWN_BATTLE_PHASE"],
          ),
        ],
      }),
    ],
  ],
  target: [
    // A card picked at random isn't targeted
    ["{p:pick}", ({ p }): PickDraft | undefined => (p.pick === "RANDOM" ? undefined : { ...p, pick: "TARGETED" })],
    ...[
      "{x:cardPhrase} {at:fromOrInPlaces} up to the number of {c:counted}",
      "{x:cardPhrase} {at:fromOrInPlaces} , up to the number of {c:counted}",
    ].map((words): [string, (slots: any) => PickDraft] => [
      words,
      ({ x, at, c }) => pickOf({ min: 1, max: c }, x, at, { pick: "TARGETED" }),
    ]),
    ["{p:distinctPick}", ({ p }): PickDraft => ({ ...p, pick: "TARGETED" })],
    ["{p:multiTarget}", ({ p }): PickDraft => p],
    // As many as the cards mentioned last ("Discard any number of cards, then target that many")
    [
      "that many {x:cardPhrase} {at:fromOrInPlaces}",
      ({ x, at }): PickDraft => {
        const many: Value = { countOf: { cards: BACK } };
        return pickOf({ min: many, max: many }, x, at, { pick: "TARGETED" });
      },
    ],
    [
      "{a:pick} , or {b:pick}",
      ({ a, b }): PickDraft | undefined => {
        const pick = either(a, b);
        return pick && { ...pick, pick: "TARGETED" };
      },
    ],
    [
      "{p:pick} , including {s:quantifiedCards} {at:fromOrInPlaces}",
      ({ p, s, at }): PickDraft => ({
        ...p,
        pick: "TARGETED",
        pickRequires: [
          {
            atLeast: 1,
            of: {
              among: {
                cards: THIS_PICK,
                card: { ...withoutMonster(s.noun.card), controller: at.side },
              },
            },
          },
        ],
      }),
    ],
  ],
  /**
   * Targets in two groups, from places of their own ("1 other "Graydle" card you control and 1 card your opponent
   * controls"): one pick of both groups' cards, each group's count of its own cards among them, and each card in its own
   * places on its own side.
   */
  multiTarget: [
    [
      "{a:pick} and {b:pick}",
      ({ a, b }): PickDraft | undefined => {
        const counts = [a.count, b.count].map((count: PickDraft["count"]) =>
          typeof count === "object" &&
          typeof count.min === "number" &&
          count.min === count.max
            ? count.min
            : undefined,
        );
        if (counts.includes(undefined)) return undefined;
        const [m, n] = counts as number[];
        const own = (pick: PickDraft): CardFilter[] =>
          (["own", "opponent"] as const)
            .filter((side) => pick.from[side])
            .map((side) =>
              both(pick.card, {
                places: pick.from[side],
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
          pick: "TARGETED",
          count: { min: m + n, max: m + n },
          from,
          card: { anyOf: [...cardsA, ...cardsB] },
          pickRequires: [among(cardsA, m), among(cardsB, n)],
          monster: (a.monster && b.monster) || undefined,
        };
      },
    ],
  ],
  counted: [
    ["{x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => countOf(x, at)],
    // Counters: those the effect removed ("loses 700 ATK for each Black Feather Counter removed"), or those on a card
    ["{c:counter} removed", (): Value => ({ countOf: { moved: "REMOVE_COUNTER" } })],
    ["{c:counter} on {m:moved}", ({ c, m }): Value | undefined => (m.picked ? undefined : { counters: c, on: m.cards })],
    // How many names those cards have between them ("monsters you control with different names")
    ...[
      "{x:cardPhrase} {at:fromOrInPlaces} with different names",
      "{x:cardPhrase} with different names {at:fromOrInPlaces}",
    ].map((words): [string, (slots: any) => Value] => [
      words,
      ({ x, at }) => {
        const { from, card } = pickOf(one, x, at);
        return {
          countOf: { different: { cards: { all: { from, card } }, by: "NAME" } },
        };
      },
    ]),
    [
      "excavated {x:cardPhrase}",
      ({ x }): Value => ({
        countOf: { among: { cards: backTo("REVEAL"), card: x.card } },
      }),
    ],
    // The monsters a Tribute Summon Tributed are its materials: the Summon its event is ("If this card is Tribute Summoned")
    ["monsters Tributed", () => tributesOf(BACK)],
    ["monsters Tributed for its Tribute Summon", () => tributesOf(BACK)],
    // The materials used as non-Tuners, whatever their types (Zalen treated as a non-Tuner is one)
    [
      "non-Tuners used for its Synchro Summon",
      (): Value => ({
        countOf: {
          cards: { who: "SUMMON_MATERIALS", of: BACK, role: "NON_TUNER" },
        },
      }),
    ],
  ],
  /** A number an effect works out as it resolves. */
  amount: [
    ["the number of {c:counted}", ({ c }) => c],
    [
      "the number revealed",
      (): Value => ({ countOf: { cards: allBy("REVEAL") } }),
    ],
    [
      "the number banished",
      (): Value => ({ countOf: { cards: backTo("BANISH") } }),
    ],
    [
      "the number of {c:counted} + {n:number}",
      ({ c, n }): Value => ({ add: [c, n] }),
    ],
    // Those of its materials that match, their numbers added up
    [
      "the total original ATK of the {x:cardNoun} used as material",
      ({ x }): Value => ({
        sum: {
          cards: { who: "SUMMON_MATERIALS", of: BACK },
          number: "BASE_ATTACK",
          card: withoutMonster(x.card),
        },
      }),
    ],
    // One of a card's numbers ("its original ATK", "that target's Level x 200"), or half of an amount, rounded up as the
    // rules halve ("half the destroyed monster's original ATK"; ruling: fractions-round-up)
    ["{r:numberedCard} {k:cardStat}", ({ r, k }): Value => ({ number: k, of: r })],
    [
      "{r:numberedCard} {k:cardStat} x {n:number}",
      ({ r, k, n }): Value => ({ multiply: [{ number: k, of: r }, n] }),
    ],
    ["half {v:amount}", ({ v }): Value => ({ divide: [v, 2], round: "UP" })],
    [
      "the number of different card types of {x:cardNoun} Tributed this turn ( {l:frameCommas} )",
      ({ x, l }): Value => ({
        countOf: {
          cardTypes: { cards: happened(["RELEASE"], x.card), among: l },
        },
      }),
    ],
    // The monsters there, told apart by Type: face-up ones where a monster can be face-down, which doesn't show its Type
    [
      "the number of different Monster Types {at:fromOrInPlaces}",
      ({ at }): Value => {
        const { from, card } = pickOf(one, MONSTERS, {
          ...at,
          faceUp: (at as Where).places.filter((place) => HIDDEN.has(place)),
        });
        return {
          countOf: { different: { cards: { all: { from, card } }, by: "RACE" } },
        };
      },
    ],
    // How many cards the effect's draw drew, before it
    ["the number of cards you drew", (): Value => ({ countOf: { moved: "DRAW" } })],
  ],
  /** Whose number an amount is: the card mentioned last ("its"), the monster or target mentioned last, this card, or the monster a trigger on a destruction is about (its event's card). */
  numberedCard: [
    ["its", (): CardRef => BACK_ONE],
    ["that monster's", (): CardRef => BACK_MONSTER],
    ["that target's", (): CardRef => BACK_TARGET],
    ["this card's", (): CardRef => THIS],
    ["the destroyed monster's", (): CardRef => ({ who: "EVENT_CARDS" })],
  ],
  /** Which of a card's numbers: as it is now, or as printed ("original"). */
  cardStat: (
    [
      ["ATK", "ATTACK"],
      ["DEF", "DEFENSE"],
      ["original ATK", "BASE_ATTACK"],
      ["original DEF", "BASE_DEFENSE"],
      ["Level", "LEVEL"],
      ["original Level", "ORIGINAL_LEVEL"],
      ["Rank", "RANK"],
      ["Link Rating", "LINK"],
    ] as const
  ).map(([words, number]): [string, () => CardNumber] => [words, () => number]),
  /** A number of cards, after words that said cards ("shuffle cards ... so the number in your hand equals the number your opponent controls + 6"). */
  cardsAmount: [
    ["the number {at:fromOrInPlaces}", ({ at }) => countOf(CARDS, at)],
    [
      "the number {at:fromOrInPlaces} + {n:number}",
      ({ at, n }): Value => ({ add: [countOf(CARDS, at), n] }),
    ],
  ],
  // ---- what a list's bullets hold: the words before the list say which ({m:●mode}) ----
  /** A mode of an effect, chosen as it is activated. */
  mode: [
    ["{r:resolution} .", ({ r }): ModeDraft => ({ parts: r })],
    [
      "You can target {t:target} ; {r:resolution} .",
      ({ t, r }): ModeDraft => ({ parts: r, targets: [t] }),
    ],
    [
      "Target {t:target} ; {r:resolution} .",
      ({ t, r }): ModeDraft => ({ parts: r, targets: [t] }),
    ],
  ],
  /** A part of a resolution as a bullet of its own, before the last ("apply these effects in sequence"). */
  step: [["{r:resolution} .", ({ r }): PartDraft[] => r]],
  /** The last such bullet, whose period ends the sentence the bullets are part of. */
  lastStep: [["{r:resolution}", ({ r }): PartDraft[] => r]],
  /** Parts that need a number to be at least, or exactly, the number before the colon. */
  threshold: [
    [
      "{n:number} + : {r:resolution} .",
      ({ n, r }) => ({ is: "AT_LEAST", n, parts: r }),
    ],
    [
      "{n:number} : {r:resolution} .",
      ({ n, r }) => ({ is: "EQUAL", n, parts: r }),
    ],
  ],
  /** What the effect a chain link is can include, for "any of these effects". */
  declared: [
    // Drawing adds cards from the Deck to the hand too
    [
      "Add a card from the Deck to the hand .",
      (): Condition[] => [
        {
          chainLink: {
            declaredFrom: { category: ["TOHAND"], places: ["DECK"] },
          },
        },
        { chainLink: { declares: ["DRAW"] } },
      ],
    ],
    [
      "Special Summon from the Deck .",
      (): Condition[] => [
        {
          chainLink: {
            declaredFrom: { category: ["SPECIAL_SUMMON"], places: ["DECK"] },
          },
        },
      ],
    ],
    [
      "Send a card from the Deck to the GY .",
      (): Condition[] => [
        {
          chainLink: {
            declaredFrom: { category: ["TOGRAVE"], places: ["DECK"] },
          },
        },
      ],
    ],
  ],
  /** An effect this card has when its Synchro Materials included the Attribute before the colon. */
  attributeGrant: [
    [
      "{a:attribute} : {e:effect}",
      ({ a, e }): Draft =>
        needing(e, [
          summonedBy("SYNCHRO"),
          materialsInclude({ originalAttributes: [a] }),
        ]),
    ],
  ],
  /** An effect this card has when it points to at least, or exactly, the number of monsters before the colon. */
  countGrant: [
    [
      "{n:number} + : {e:effect}",
      ({ n, e }): Draft =>
        needing(e, [
          control({ card: pointedTo, monster: true }, FIELD("BOTH"), n),
        ]),
    ],
    [
      "{n:number} : {e:effect}",
      ({ n, e }): Draft =>
        needing(e, [
          {
            compare: {
              value: countOf({ card: pointedTo, monster: true }, FIELD("BOTH")),
              is: "EQUAL",
              to: n,
            },
          },
        ]),
    ],
  ],

  // ---- resolutions: parts, joined ----
  resolution: [
    ["{c:firstClause}", ({ c }) => partsOf(c)],
    ["{c:firstClause} {l:links}", ({ c, l }) => [...partsOf(c), ...l]],
    // Cards chosen, some of them added to the hand and the rest Special Summoned: the chosen cards still where they were
    // (Kewl Tune Remix). "The other" is the rest of what was chosen only here; elsewhere it is excavated cards (moves.ts)
    ...["", " {l:links}"].map(
      (rest): Pattern => [
        `choose {p:pick} , add {n:number} of them to your hand , and if you do , Special Summon the other${rest}`,
        ({ p, n, l }): PartDraft[] => {
          const among: CardFilter = { among: [backTo("CHOOSE")] };
          return [
            {
              moves: [
                { move: "CHOOSE", cards: PICKED, picked: p },
                { move: "TO_HAND", cards: PICKED, picked: { pick: "CHOSEN", count: exactly(n), from: p.from, card: among } },
              ],
              optional: false,
            },
            {
              link: "AND_IF_YOU_DO",
              moves: [
                { move: "SPECIAL_SUMMON", cards: PICKED, picked: { pick: "ALL", count: "ALL", from: p.from, card: among } },
              ],
              optional: false,
            },
            ...(l ?? []),
          ];
        },
      ],
    ),
    // As many times as counters were removed ("Remove all E.C. Counters from your field, and if you do, your opponent takes
    // 900 damage for each"): "each" is each of the counters the move before it removed
    [
      "{m:moves} , and if you do , your opponent takes {n:number} damage for each",
      ({ m, n }): PartDraft[] | undefined =>
        m.at(-1)?.move === "REMOVE_COUNTER"
          ? [
              { moves: m, optional: false },
              {
                link: "AND_IF_YOU_DO",
                moves: [
                  { move: "DAMAGE", amount: { multiply: [n, { countOf: { moved: "REMOVE_COUNTER" } }] }, player: "OPPONENT" },
                ],
                optional: false,
              },
            ]
          : undefined,
    ],
    // Its parts as bullets, each after the one before whatever it did (Kewl Tune Playlist: its script breaks between
    // them), and then what applies once the card has resolved. The last bullet's period is the sentence's own
    [
      "apply these effects in sequence . {s:●step} {l:●lastStep}",
      ({ s, l }) => inSequence([...s, ...l]),
    ],
    [
      "apply these effects in sequence , also {m:afterCardResolves} . {s:●step} {l:●lastStep}",
      ({ s, l, m }) => [...inSequence([...s, ...l]), { link: "AND", moves: m, optional: false }],
    ],
  ],
  links: [
    // A last part of its own, a bullet, which its player can apply once the part before it has been done (Kewl Tune
    // Crackle's "Special Summon this card, then you can apply this effect. ● Look at ..."). What comes after its first
    // part must depend on it, or declining it wouldn't decline all of it
    [
      ", then you can apply this effect . {l:●lastStep}",
      ({ l }): PartDraft[] | undefined => {
        const [[first, ...rest]] = l as PartDraft[][];
        return rest.every((part) => part.link === "AND_IF_YOU_DO" || part.link === "THEN")
          ? [{ ...first, link: "THEN", optional: true }, ...rest]
          : undefined;
      },
    ],
    [
      "{k:link} {c:clause}",
      ({ k, c }): PartDraft[] => [
        { ...k, moves: c.moves, optional: c.optional },
      ],
    ],
    [
      "{k:link} {c:clause} {rest:links}",
      ({ k, c, rest }): PartDraft[] => [
        { ...k, moves: c.moves, optional: c.optional },
        ...rest,
      ],
    ],
  ],
  link: [
    [", and if you do ,", () => ({ link: "AND_IF_YOU_DO" })],
    [", but if you do ,", () => ({ link: "AND_IF_YOU_DO" })],
    // A sentence of its own, still of the resolution before it (Tyrant Dino Fusion's "Fusion Summon 1 ... . If you do, ...")
    [". If you do ,", () => ({ link: "AND_IF_YOU_DO" })],
    [", then", () => ({ link: "THEN" })],
    [", then ,", () => ({ link: "THEN" })],
    [
      ", then if {c:conditionClause} ,",
      ({ c }) => ({ link: "THEN", requires: c.requires }),
    ],
    [", also", () => ({ link: "AND" })],
    [", also ,", () => ({ link: "AND" })],
    // "and if you do" with a condition: what follows needs what came before to have happened, as well as the condition
    // (ruling: and-if-makes-what-follows-depend; Number 90's destroy needs its negation)
    [
      ", and if {c:conditionClause} ,",
      ({ c }) => ({
        link: holds("and-if-makes-what-follows-depend")
          ? "AND_IF_YOU_DO"
          : "AND",
        requires: c.requires,
      }),
    ],
  ],
  firstClause: [
    ["{c:firstClauseBody}", ({ c }) => c],
    // Meaningless reminder that a lingering/resolved effect outlives this card leaving the field
    ["{c:firstClauseBody} ( even if this card leaves the field )", ({ c }) => c],
  ],
  firstClauseBody: [
    ["{m:moves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ["{x:modal}", ({ x }): Clause => ({ modes: x, optional: false })],
    [
      "immediately after this effect resolves , {m:moves}",
      ({ m }): Clause => ({ moves: m, optional: false }),
    ],
    ...END_PHASE_CLAUSES,
  ],
  clause: [
    ["{c:clauseBody}", ({ c }) => c],
    ["{c:clauseBody} ( even if this card leaves the field )", ({ c }) => c],
  ],
  clauseBody: [
    ["{m:moves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ...END_PHASE_CLAUSES,
    ["{m:afterCardResolves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ["you can {m:moves}", ({ m }): Clause => ({ moves: m, optional: true })],
    [
      "immediately after this effect resolves, you can {m:moves}",
      ({ m }): Clause => ({ moves: m, optional: true }),
    ],
    [
      "immediately after this effect resolves, {m:moves}",
      ({ m }): Clause => ({ moves: m, optional: false }),
    ],
  ],
  /** Moves made in one of the ways listed, chosen as it resolves: of one pick, or of the cards mentioned last. */
  modal: [
    ...["add to your hand , or Special Summon , {p:pick}", "add to your hand or Special Summon , {p:pick}"].map(
      (words): [string, (slots: any) => MoveDraft[][]] => [
        words,
        ({ p }) => [
          [take("TO_HAND", p, p.from.opponent ? { player: "OWN" } : {})],
          [take("SPECIAL_SUMMON", p)],
        ],
      ],
    ),
    // Of the card mentioned last ("target 1 Tuner in your GY; add it to your hand or Special Summon it"): the other way is
    // any move of it
    ...["add it to your hand or", "either add it to your hand or", "either add it to your hand , or"].map(
      (words): Pattern => [
        `${words} {b:move}`,
        ({ b }: { b: MoveDraft[] }) =>
          b.every((move) => same(move.cards, BACK_ONE)) ? [[{ move: "TO_HAND", cards: BACK_ONE }], b] : undefined,
      ],
    ),
    [
      "take {p:pick} , and either add it to your hand or attach it to this card as material",
      ({ p }) => [
        [take("TO_HAND", p, p.from.opponent ? { player: "OWN" } : {})],
        [take("ATTACH", p, { to: THIS })],
      ],
    ],
    // For as long as it is on the field face-up
    [
      "increase or decrease its Level by {n:number}",
      ({ n }) =>
        [n, -n].map((value) => [
          back("GIVE_EFFECT", {
            effect: given([{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value }]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          }),
        ]),
    ],
  ],
};
