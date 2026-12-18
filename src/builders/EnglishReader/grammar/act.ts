/** What comes after the colon: what an effect costs, targets and does, its modes, and its resolution's parts. */
import type {
  Applied,
  CardFilter,
  CardNumber,
  CardRef,
  Condition,
  Count,
  Declaration,
  Place,
  Value,
} from "../../../lib/cardSchema.js";
import { withButTarget } from "./moves.js";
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
  negated,
  type Noun,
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
  bothPicks,
  CARDS,
  MONSTERS,
  pointedTo,
  hard,
  keptActivation,
  twins,
  counterName,
  type DelayedTiming,
  delayedPlayerMove,
  ADDS_FROM_DECK,
  where,
  places,
  picked,
  moving,
  type Rule,
} from "./shared.js";

/**
 * A clause after a link, as parts: its moves, or its modes, each a part of its own mode that follows the parts before
 * it as the link says ("Discard 1 card, then take 1 … and either add it to your hand or Special Summon it").
 */
/**
 * "that many" after counters were removed: as many as the part before removed (countOf moved REMOVE_COUNTER), not as many
 * cards as were mentioned last (Spell Power Attainment's "remove any number of Spell Counters from your field, and if you
 * do, negate the effects of that many face-up cards your opponent controls").
 */
function countersThatMany(parts: PartDraft[]): PartDraft[] {
  const many = JSON.stringify({ countOf: { cards: BACK } });
  const removed = { countOf: { moved: "REMOVE_COUNTER" } };
  const swap = (value: unknown): unknown =>
    JSON.stringify(value) === many
      ? removed
      : Array.isArray(value)
        ? value.map(swap)
        : value && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item)]))
          : value;
  return parts.map((part, i) =>
    i > 0 && part.link === "AND_IF_YOU_DO" && parts[i - 1].moves?.at(-1)?.move === "REMOVE_COUNTER"
      ? { ...part, moves: swap(part.moves) as MoveDraft[] }
      : part,
  );
}

const linked = (k: Pick<PartDraft, "link" | "requires">, c: Clause): PartDraft[] =>
  c.modes
    ? partsOf(c).map((part) => ({ ...k, ...part, optional: c.optional }))
    : [{ ...k, moves: c.moves!, optional: c.optional }];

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
 * Moves made later, at a future phase ("add 1 ... to your hand during the End Phase of this turn", "Special Summon 1 ...
 * during the Standby Phase of the next turn", "destroy this card at the end of this Battle Phase"): an effect on its
 * player that makes them once then, reset when that timing passes. Its moves finish with the outer effect's References
 * inherited so pronouns inside them resolve to the outer effect's picks without re-describing them.
 */
function delayedClause(
  moves: MoveDraft[],
  timing: DelayedTiming,
  optional = false,
  delayedLeading?: true,
): Clause {
  return {
    moves: [delayedPlayerMove(moves, timing, optional)],
    optional: false,
    ...(delayedLeading ? { delayedLeading } : {}),
  };
}
const DELAYED_CLAUSES: Pattern[] = [
  ["{m:moves} {t:delayedTiming}", ({ m, t }) => delayedClause(m, t)],
  [
    "{t:delayedTiming} , {m:moves}",
    ({ m, t }) => (JSON.stringify(m).includes('"moved":') ? undefined : delayedClause(m, t, false, true)),
  ],
  // Passive delayed destruction ("also it is destroyed during the End Phase": Instant Fusion)
  ["it is destroyed {t:delayedTiming}", ({ t }) => delayedClause([{ move: "DESTROY", cards: BACK_ONE }], t)],
  ["they are destroyed {t:delayedTiming}", ({ t }) => delayedClause([{ move: "DESTROY", cards: BACK }], t)],
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Bullets applied in sequence: each after the one before, whatever that one did. */
const inSequence = (steps: PartDraft[][]): PartDraft[] =>
  steps.flatMap((parts, i) =>
    parts.map((part, j): PartDraft => (i > 0 && j === 0 ? { ...part, link: "ALSO_AFTER_THAT" } : part)),
  );

const withModes = (pre: Fragment, x: ModeChoice, m: ModeDraft[], optional = false): Fragment => {
  const modes = chosen(x, m);
  return {
    ...(optional ? { optional: true } : {}),
    ...pre,
    ...modes,
    ...(pre.targets || modes.targets
      ? { targets: [...(pre.targets ?? []), ...(modes.targets ?? [])] }
      : {}),
  };
};

export const ACT: Grammar = {
  // ---- after the colon: what it costs, targets and does ----
  act: [
    // Subspace Battle: "Apply the following effect, N times, in sequence. ● ..."
    [
      "Apply the following effect , {n:number} times , in sequence . {l:●repeatStep}",
      ({ n, l }): Fragment => ({
        does: [
          {
            moves: [{ move: "REPEAT", amount: n, parts: (l as PartDraft[][]).flat() }],
            optional: false,
          },
        ],
      }),
    ],
    // Optional activation-time additional cost (Rikka Glamour, Rikka Tranquility, Rikka Moonlit Waters:
    // "When you activate this card, you can also Tribute 1 Plant monster; ...")
    [
      "When you activate this card , you can also {c:actCost} ; {r:resolution} .",
      ({ c, r }): Fragment => ({
        kind: "ACTIVATE",
        cost: (c as MoveDraft[]).map((m) => ({ ...m, optional: true as const })),
        does: r,
      }),
    ],
    ...["at activation", "when you activated this card"].map(
      (when): Pattern => [
        `When you activate this card , you can also {c:actCost} ; {r:resolution} . If you Tributed {s:quantifiedCards} ${when} , {u:rule} this turn .`,
        ({ c, r, s, u }: { c: MoveDraft[]; r: PartDraft[]; s: { count: Count; noun: Noun }; u: Applied[] }): Fragment | undefined =>
          s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
            ? undefined
            : {
                kind: "ACTIVATE",
                cost: c.map((m) => ({ ...m, optional: true as const })),
                does: [
                  ...r,
                  {
                    link: "AND",
                    optional: false,
                    requires: [
                      {
                        atLeast: 1,
                        of: {
                          among: {
                            cards: { moved: "TRIBUTE", by: "OWN" },
                            card: s.noun.card,
                          },
                        },
                      },
                    ],
                    moves: [forPlayer(u)],
                  },
                ],
              },
      ],
    ),
    // Composable pre-semicolon activation parts: optional "You can", cost/target/declare, then resolution or bulleted modes
    ...(
      [
        ["You can ", true],
        ["", false],
      ] as const
    ).flatMap(([can, optional]): Pattern[] => {
      const opt = optional ? { optional: true as const } : {};
      return [
        [
          `${can}{p:actPre} ; {r:resolution} .`,
          ({ p, r }): Fragment => ({ ...opt, ...p, does: r }),
        ],
        // Mirrorjade: "also this card cannot use this effect next turn" (TWO_TURNS copy limit)
        [
          `${can}{p:actPre} ; {r:resolution} , also this card cannot use this effect next turn .`,
          ({ p, r }): Fragment => ({
            ...opt,
            ...p,
            does: r,
            limit: { count: 1, per: "TWO_TURNS", shared: "COPY", counter: 0, oath: false },
          }),
        ],
        // Albion the Shrouded Dragon: "apply the following effect based on where you sent it from. ● Hand: ... ● Deck: ..."
        [
          `${can}{p:actPre} ; apply the following effect based on where you sent it from . {m:●sentFromMode}`,
          ({ p, m }): Fragment | undefined => {
            const items = m as { place: Place; mode: ModeDraft }[];
            if (!p.cost?.length || p.onActivation || items.some(({ mode }) => mode.targets)) return undefined;
            return {
              ...opt,
              ...p,
              does: items.flatMap(({ place, mode }, i) =>
                mode.parts.map(
                  (part, j): PartDraft => ({
                    ...part,
                    mode: i + 1,
                    chosenOn: "ACTIVATION",
                    ...(j === 0
                      ? {
                          modeLegal: [
                            ...(part.modeLegal ?? []),
                            {
                              is: {
                                cards: { moved: p.cost![p.cost!.length - 1].move },
                                filter: { wasIn: [place] },
                              },
                            },
                          ],
                        }
                      : {}),
                  }),
                ),
              ),
            };
          },
        ],
        // Aitvaras / Zaltys: "activate this effect based on where it was sent from; ● Field: ... ● Extra Deck: ..."
        [
          `${can}activate this effect based on where it was sent from ; {m:●sentFromMode}`,
          ({ m }): Fragment => ({
            ...opt,
            ...chosen(
              {},
              (m as { place: Place; mode: ModeDraft }[]).map(({ place, mode }) => ({
                ...mode,
                parts: mode.parts.map((part, j) =>
                  j === 0
                    ? {
                        ...part,
                        modeLegal: [
                          ...(part.modeLegal ?? []),
                          { is: { cards: THIS, filter: { wasIn: [place] } } },
                        ],
                      }
                    : part,
                ),
              })),
            ),
          }),
        ],
        // Angelechy Seneschal: "If this card is Special Summoned: Activate this effect; each player can ..."
        [
          `${can}activate this effect ; {r:resolution} .`,
          ({ r }): Fragment => ({ ...opt, does: r }),
        ],
        // Tri-Brigade Springans Kitt: "Special Summon 1 of the following monsters from your GY in Defense Position, except X. ● ..."
        ...["", " in Defense Position", " in Attack Position"].map((pos): Pattern => [
          `${can}Special Summon {n:number} of the following monsters {at:fromOrInPlaces}${pos} , except {e:cardNames} . {b:●monsterBullet}`,
          ({ n, at, e, b }): Fragment => {
            const p = pickOf(
              exactly(n),
              { card: { anyOf: b as CardFilter[], none: [{ names: e }] }, monster: true },
              at,
            );
            const position =
              pos === " in Defense Position"
                ? ["FACEUP_DEFENSE"]
                : pos === " in Attack Position"
                  ? ["FACEUP_ATTACK"]
                  : undefined;
            return {
              ...opt,
              does: [{ moves: [take("SPECIAL_SUMMON", p, position ? { position } : {})], optional: false }],
            };
          },
        ]),
        [
          `${can}{p:actPre} ; {r:resolution} ( {u:unnegatableWhile} ) .`,
          ({ p, r, u }): Fragment => ({ ...opt, ...p, does: r, unnegatableWhile: u }),
        ],
        ...[";", "."].map((sep): Pattern => [
          `${can}{x:modeChoice} ${sep} {m:●mode}`,
          ({ x, m }): Fragment => ({ ...opt, ...chosen(x, m) }),
        ]),
        ...[", then", "and"].flatMap((join) =>
          [";", "."].map((sep): Pattern => [
            `${can}{p:actPre} ${join} {x:modeChoice} ${sep} {m:●mode}`,
            ({ p, x, m }): Fragment => withModes(p, x, m, optional),
          ]),
        ),
      ];
    }),
    // Declare + this card gains a bulleted continuous effect (Maple Maiden's "You can declare 1 Attribute; this card gains the following effect. ● All face-up monsters become that Attribute.")
    [
      "You can declare {d:declaredNoun} ; this card gains the following effect . {l:●effect}",
      ({ d, l }): Fragment => ({
        optional: true,
        onActivation: [{ move: "DECLARE", declare: d }],
        does: [
          {
            moves: (l as Draft[]).map((eff) => ({
              move: "GIVE_EFFECT" as const,
              cards: THIS,
              effect: eff,
              until: ["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE"],
            })),
            optional: false,
          },
        ],
      }),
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
    // What activating it does besides paying, as Konami's FAQ has it: declaring or choosing something (DNA Surgery's "1
    // Monster Type"), or placing counters on it (Ursarctic Radiation's FAQ: "not treated as an effect; the counters are
    // placed at once as the card is activated"), which nothing stops but stopping the activation (ON_ACTIVATION)
    // When it can be activated, as its own sentence ("Activate this card only if you control no monsters in your Main
    // Monster Zone."): of the activation, the rules' one included (an Equip Spell's: konamiReader)
    [
      "Activate this card only if {c:condition} .",
      ({ c }: { c: Fragment }): Fragment | undefined =>
        Object.keys(c).every((key) => key === "requires") && c.requires?.length
          ? { kind: "ACTIVATE", requires: c.requires }
          : undefined,
    ],
    [
      "Activate this card by {d:activationMove} .",
      ({ d }): Fragment => ({ kind: "ACTIVATE", onActivation: [d] }),
    ],
    [
      "Activate this card by {d:activationMove} ; {r:resolution} .",
      ({ d, r }): Fragment => ({ kind: "ACTIVATE", onActivation: [d], does: r }),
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
    [
      "You can {r:resolution} ( {u:unnegatableWhile} ) .",
      ({ r, u }): Fragment => ({ optional: true, does: r, unnegatableWhile: u }),
    ],
    // Activated for nothing, where what it does isn't its player's to do ("...; your opponent banishes 1 of them")
    [
      "You can activate this effect ; {r:resolution} .",
      ({ r }): Fragment => ({ optional: true, does: r }),
    ],
    [
      "{r:resolution} .",
      ({ r }): Fragment | undefined => {
        const parts = r as PartDraft[];
        const only = parts.length === 1 && parts[0].moves?.length === 1 ? parts[0].moves[0] : undefined;
        // Bare "The equipped monster gains 1000 ATK." is a continuous Equip rule (rules.ts), not a Spell activation
        if (
          only?.move === "GIVE_EFFECT" &&
          typeof only.cards === "object" &&
          "who" in only.cards &&
          only.cards.who === "EQUIPPED_MONSTER" &&
          only.until?.length === 1 &&
          only.until[0] === "LEAVES_FIELD_OR_FLIPS"
        )
          return undefined;
        return { does: r };
      },
    ],
    // Parts that need the number revealed to be at least, or exactly, a number, each after the one before
    [
      "{c:moves} ; apply the following effect ( s ) in sequence , based on {v:amount} . {l:●threshold}",
      ({ c, v, l }): Fragment => ({
        cost: c,
        does: (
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
      }),
    ],
    // Vanquish Soul modal Quick Effects: each bullet has its own Attribute-reveal cost in hand
    [
      "You can activate 1 of these effects , by revealing monster ( s ) in your hand with the listed Attribute ( s ) ; {m:●vsMode}",
      ({ m }): Fragment => ({
        optional: true,
        does: (m as { cost: MoveDraft[]; parts: PartDraft[] }[]).flatMap(
          ({ cost, parts }, i) =>
            parts.map(
              (part, j): PartDraft => ({
                ...part,
                mode: i + 1,
                chosenOn: "ACTIVATION",
                ...(j === 0 ? { modeCost: cost } : {}),
              }),
            ),
        ),
      }),
    ],
    // K9-X "Werewolf": detach cost, then mode chosen by whose turn it is
    [
      "You can {c:moves} , then activate this effect depending on whose turn it is ; {m:●turnMode}",
      ({ c, m }): Fragment => ({
        optional: true,
        cost: c,
        does: (m as { legal: Condition[]; parts: PartDraft[] }[]).flatMap(
          ({ legal, parts }, i) =>
            parts.map(
              (part, j): PartDraft => ({
                ...part,
                mode: i + 1,
                chosenOn: "ACTIVATION",
                ...(j === 0 ? { modeLegal: legal } : {}),
              }),
            ),
        ),
      }),
    ],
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
  actTarget: [
    ["target {t:target}", ({ t }): PickDraft[] => [t]],
    [
      "target {a:eventTarget} and {b:pick}",
      ({ a, b }): PickDraft[] | undefined =>
        b.pick === "RANDOM" ? undefined : [a, { ...b, pick: "TARGETED" }],
    ],
  ],
  actDeclare: [
    ["declare {d:declaredNoun}", ({ d }): MoveDraft[] => [{ move: "DECLARE", declare: d }]],
    // Filtered card name declaration ("Declare 1 Monster Card name": The Black Goat Laughs); bare "1 card name" stays on declaredNoun
    [
      "declare 1 {x:cardPhrase} name",
      ({ x }): MoveDraft[] | undefined =>
        Object.keys(x.card).length ? [{ move: "DECLARE", declare: ["CODE"], card: x.card }] : undefined,
    ],
    // Theorealize Overdrive: declare a Level from 1 to 10
    [
      "declare a Level from {a:number} to {b:number}",
      ({ a, b }): MoveDraft[] => [
        { move: "DECLARE", declare: ["LEVEL"], amount: { chosen: { min: a, max: b } } },
      ],
    ],
    // Ars Magna Academic Arcane Apparition Acropolis: declare a card name not declared this turn
    [
      "declare 1 {x:cardPhrase} name that has not been declared for {name} this turn",
      ({ x }): MoveDraft[] => [
        {
          move: "DECLARE",
          declare: ["CODE"],
          card: x.card,
          uniqueThisTurn: "NAME",
        },
      ],
    ],
    // Artmage Academic Arcane Arts Acropolis: declare a card name not on your field and not declared this turn
    [
      "declare 1 {x:cardPhrase} name that is not among the monsters you control and has not been declared for {name} this turn",
      ({ x }): MoveDraft[] => [
        {
          move: "DECLARE",
          declare: ["CODE"],
          card: x.card,
          uniqueThisTurn: "NAME",
          requires: [
            {
              not: {
                atLeast: 1,
                of: {
                  matching: {
                    count: 1,
                    from: { own: ["MZONE"] },
                    card: { names: [{ declared: "CODE" }], states: ["FACEUP"] },
                    targetable: false,
                  },
                },
              },
            },
          ],
        },
      ],
    ],
    // Sun God of Darkness: "choose that number of your opponent's used Main Monster Zones"
    [
      "choose that number of your opponent's used Main Monster Zones",
      (): MoveDraft[] => [
        {
          move: "DECLARE",
          declare: ["USED_OPPONENT_MZONE"],
          amount: { countOf: { moved: "DISCARD" } },
        },
      ],
    ],
  ],
  actTargetDeclare: [
    ["{t:actTarget}", ({ t }): Fragment => ({ targets: t })],
    ["{d:actDeclare}", ({ d }): Fragment => ({ onActivation: d })],
    ...["and", ", and", ", then"].map((join): Pattern => [
      `{t:actTarget} ${join} {d:actDeclare}`,
      ({ t, d }): Fragment => ({ targets: t, onActivation: d }),
    ]),
  ],
  actCost: [
    ["{c:moves}", ({ c }): MoveDraft[] => c],
    ["{a:move} , then {b:move}", ({ a, b }): MoveDraft[] => [...a, ...b]],
  ],
  actPre: [
    ["{c:actCost}", ({ c }): Fragment => ({ cost: c })],
    ["{td:actTargetDeclare}", ({ td }): Fragment => td],
    ...[", then", "and", ", and"].map((join): Pattern => [
      `{c:actCost} ${join} {td:actTargetDeclare}`,
      ({ c, td }): Fragment => ({ cost: c, ...td }),
    ]),
  ],
  /** The words that say modes follow, with what they give the modes: a limit each, and what is done after whichever is chosen. */
  /** What activating a card does, said as how it is activated: what its player declares or chooses, or counters it places on itself. */
  unnegatableWhile: [
    ...[
      ["this effect and its activation cannot be negated", true],
      ["this effect's activation and effect cannot be negated", true],
      ["this effect cannot be negated", false],
    ].map(([words, activation]): Pattern => [
      `while {c:conditionClause} , ${words}`,
      ({ c }): Draft["unnegatableWhile"] | undefined =>
        Object.keys(c).every((key) => key === "requires") && c.requires?.length
          ? { requires: c.requires, activation: activation as boolean }
          : undefined,
    ]),
  ],
  declaredNoun: [
    ["1 Monster Type", (): Declaration[] => ["RACE"]],
    ["1 Attribute", (): Declaration[] => ["ATTRIBUTE"]],
    ["1 card name", (): Declaration[] => ["CODE"]],
    ["1 Monster Type and 1 Attribute", (): Declaration[] => ["RACE", "ATTRIBUTE"]],
  ],
  activationMove: [
    ["declaring {d:declaredNoun}", ({ d }): MoveDraft => ({ move: "DECLARE", declare: d })],
    ["choosing 1 unused Monster Zone", (): MoveDraft => ({ move: "DECLARE", declare: ["UNUSED_MZONE"] })],
    ["choosing ATK or DEF", (): MoveDraft => ({ move: "DECLARE", declare: [{ oneOf: ["ATTACK", "DEFENSE"] }] })],
    [
      "placing {n:number} {c:counter} on it",
      ({ n, c }): MoveDraft => ({ move: "ADD_COUNTER", cards: THIS, amount: n, counter: counterName(c) }),
    ],
  ],
  modeChoice: [
    ["activate 1 of these effects", (): ModeChoice => ({})],
    ["activate 1 of the following effects", (): ModeChoice => ({})],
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
    [
      "activate 1 of these effects ( but you can only use each of these effects of {name} once per turn , also {t:afterCardResolves} )",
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
    [
      "activate 1 of these effects , but {t:lingeringPlayerMove}",
      ({ t }): ModeChoice => ({ also: t }),
    ],
  ],
  target: [
    // A card picked at random isn't targeted
    ["{p:pick}", ({ p }): PickDraft | undefined => (p.pick === "RANDOM" ? undefined : { ...p, pick: "TARGETED" })],
    ["{p:distinctPick}", ({ p }): PickDraft => ({ ...p, pick: "TARGETED" })],
    // A monster with no place is one on the field, as the rules read "monster" (Borrelsword Dragon's "target 1 Attack
    // Position monster")
    [
      "{s:quantifiedCards}",
      ({ s }): PickDraft | undefined =>
        s.noun.monster && s.count !== "ALL" ? pickOf(s.count, s.noun, FIELD("BOTH"), { pick: "TARGETED" }) : undefined,
    ],
    ["{p:multiTarget}", ({ p }): PickDraft => p],
    ["{p:eventTarget}", ({ p }): PickDraft => p],
    // Material(s) used for this card's Extra Deck Summon ("1 Link Monster that was used as its Link Material")
    ...["that was", "that were"].map(
      (words): Pattern => [
        `{s:quantifiedCards} ${words} used as its {f:frame} Material`,
        ({ s }): PickDraft | undefined =>
          s.count === "ALL"
            ? undefined
            : {
                pick: "TARGETED",
                count: s.count,
                from: {},
                card: both(s.noun.card, { among: [{ who: "SUMMON_MATERIALS", of: THIS }] }),
                ...(s.noun.monster ? { monster: true } : {}),
              },
      ],
    ),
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
    [
      "{p:pick} , including {s:quantifiedCards}",
      ({ p, s }): PickDraft => ({
        ...p,
        pick: "TARGETED",
        pickRequires: [
          {
            atLeast: 1,
            of: {
              among: {
                cards: THIS_PICK,
                card: s.noun.card,
              },
            },
          },
        ],
      }),
    ],
  ],
  /**
   * Some of the cards the event happened to ("1 of those Special Summoned monsters", "1 of those monsters"),
   * targeted either alone or alongside a second distinct pick (Keaf, Murk of the Ghoti).
   */
  eventTarget: [
    ...["Special Summoned", "destroyed"].map(
      (happening): Pattern => [
        `{n:number} of those ${happening} {x:cardNoun}`,
        ({ n, x }): PickDraft => ({
          pick: "TARGETED",
          count: exactly(n),
          from: {},
          card: both(x.card, { among: [{ who: "EVENT_CARDS" }] }),
        }),
      ],
    ),
    [
      "it",
      (): PickDraft => ({
        pick: "TARGETED",
        count: one,
        from: {},
        card: { among: [BACK_ONE] },
      }),
    ],
    [
      "{n:number} of them",
      ({ n }): PickDraft => ({
        pick: "TARGETED",
        count: exactly(n),
        from: {},
        card: { among: [BACK] },
      }),
    ],
    [
      "{n:number} of those {x:cardNoun}",
      ({ n, x }): PickDraft | undefined =>
        x.card.summonedBy?.includes("SPECIAL")
          ? undefined
          : {
              pick: "TARGETED",
              count: exactly(n),
              from: {},
              card: both(x.card, { among: [BACK] }),
            },
    ],
    [
      "{n:number} of them",
      ({ n }): PickDraft => ({
        pick: "TARGETED",
        count: exactly(n),
        from: {},
        card: { among: [BACK] },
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
      ({ a, b }): PickDraft | undefined => bothPicks(a, b, "TARGETED"),
    ],
    // Two monsters with the same Level, 1 from each field (Puzzlomino, the Drop-n-Deleter)
    [
      "2 {x:cardPhrase} with the same Level ( 1 from each field )",
      ({ x }): PickDraft => ({
        ...pickOf(
          exactly(2),
          {
            ...x,
            card: both(x.card, { numbers: { LEVEL: { min: 1 } } }),
            faceUp: true,
          },
          FIELD("BOTH"),
          { pick: "TARGETED" },
        ),
        pickRequires: [
          { atLeast: 1, of: { among: { cards: THIS_PICK, card: { controller: "OWN" } } } },
          { atLeast: 1, of: { among: { cards: THIS_PICK, card: { controller: "OPPONENT" } } } },
          {
            compare: {
              value: { countOf: { different: { cards: THIS_PICK, by: "LEVEL" } } },
              is: "EQUAL",
              to: 1,
            },
          },
        ],
      }),
    ],
    // Equal number of two card groups in the same place ("Target an equal number of "Sky Striker Ace" monsters and
    // "Sky Striker" Spells in your GY": Sky Striker Special Maneuver - Lemnisgate!)
    [
      "an equal number of {a:cardPhrase} and {b:cardPhrase} {at:fromOrInPlaces}",
      ({ a, b, at }): PickDraft => {
        const pickA = pickOf(one, a, at);
        const pickB = pickOf(one, b, at);
        const from = { ...pickA.from };
        for (const side of ["own", "opponent"] as const)
          if (pickB.from[side])
            from[side] = [...new Set([...(from[side] ?? []), ...pickB.from[side]!])];
        return {
          pick: "TARGETED",
          count: { min: 2, max: 99 },
          from,
          card: { anyOf: [pickA.card, pickB.card] },
          pickRequires: [
            { atLeast: 1, of: { among: { cards: THIS_PICK, card: pickA.card } } },
            {
              compare: {
                value: { countOf: { among: { cards: THIS_PICK, card: pickA.card } } },
                is: "EQUAL",
                to: { countOf: { among: { cards: THIS_PICK, card: pickB.card } } },
              },
            },
          ],
          monster: (pickA.monster && pickB.monster) || undefined,
        };
      },
    ],
  ],
  counted: [
    ["{x:cardPhrase} {at:fromOrInPlaces}", ({ x, at }) => countOf(x, at)],
    [
      "{a:cardPhrase} and {b:cardPhrase} {at:fromOrInPlaces}",
      ({ a, b, at }) => countOf({ card: { anyOf: [a.card, b.card] }, monster: a.monster && b.monster }, at),
    ],
    [
      "{x:cardPhrase} {at:fromOrInPlaces} {m:cardPostMods}",
      ({ x, at, m }) => countOf({ ...x, card: both(x.card, m) }, at),
    ],
    // Counters: those the effect removed ("loses 700 ATK for each Black Feather Counter removed"), or those on a card
    ["{c:counter} removed", (): Value => ({ countOf: { moved: "REMOVE_COUNTER" } })],
    ["{c:counter} on {m:moved}", ({ c, m }): Value | undefined => (m.picked ? undefined : { counters: c, on: m.cards })],
    // Cards moved by an earlier step of this effect ("for each card destroyed": Teller of Fairy Tails)
    ["card {m:movedCountWord}", ({ m }): Value => ({ countOf: { moved: m } })],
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
    // The materials used for this card's Summon ("up to the number of monsters used as material")
    [
      "monsters used as material",
      (): Value => ({ countOf: { cards: { who: "SUMMON_MATERIALS", of: THIS } } }),
    ],
    // The materials used as non-Tuners, whatever their types (Zalen treated as a non-Tuner is one)
    [
      "non-Tuners used for its Synchro Summon",
      (): Value => ({
        countOf: {
          cards: { who: "SUMMON_MATERIALS", of: BACK, role: "NON_TUNER" },
        },
      }),
    ],
    // Activations this turn while this card was face-up on your field (Sky Striker Mecha Modules - Multirole)
    ...(
      [
        ["Spell Cards", ["SPELL"]],
        ["Trap Cards", ["TRAP"]],
        ["Spell / Trap Cards", ["SPELL", "TRAP"]],
      ] as const
    ).flatMap(([cards, types]): Pattern[] => [
      [
        `{a:archetypes} ${cards} you activated this turn while this card was face-up on your field`,
        ({ a }): Value => ({
          activations: {
            player: "OWN",
            types: [...types],
            effectTypes: ["ACTIVATE"],
            card: { archetypes: a },
            whileOnField: true,
          },
        }),
      ],
      [
        `${cards} you activated this turn while this card was face-up on your field`,
        (): Value => ({
          activations: {
            player: "OWN",
            types: [...types],
            effectTypes: ["ACTIVATE"],
            whileOnField: true,
          },
        }),
      ],
    ]),
  ],
  /** A number an effect works out as it resolves. */
  amount: [
    ["the number of {c:counted}", ({ c }) => c],
    [
      "the number revealed",
      (): Value => ({ countOf: { cards: allBy("REVEAL") } }),
    ],
    // Those the move before it put where it sends them, not those it picked: a card that goes elsewhere instead isn't
    // counted (Enneacraft Reverth's script counts the cards now in the Deck or Extra Deck)
    ...["the number banished", "the number of cards banished"].map(
      (words): Pattern => [words, (): Value => ({ countOf: { moved: "BANISH" } })],
    ),
    ["the number shuffled", (): Value => ({ countOf: { moved: "TO_DECK" } })],
    ["the number placed", (): Value => ({ countOf: { moved: "TO_DECK" } })],
    // Amount of LP paid by an earlier PAY_LP move (The Winged Dragon of Ra, Sun God of Darkness)
    ...["the amount of LP paid", "the LP paid"].map(
      (words): Pattern => [words, (): Value => ({ countOf: { moved: "PAY_LP" } })],
    ),
    [
      "the LP paid and {b:amount}",
      ({ b }): Value => ({ add: [{ countOf: { moved: "PAY_LP" } }, b] }),
    ],
    // Stat a card had on the field before leaving (Sun God Domination: "the ATK it had on the field")
    [
      "the {k:cardStat} it had on the field",
      ({ k }): Value => ({ number: k, of: BACK }),
    ],
    [
      "the number of {c:counted} + {n:number}",
      ({ c, n }): Value => ({ add: [c, n] }),
    ],
    // One of the numbers of the card the cost moved (Haggard Lizardose's "the original ATK of the monster banished to
    // activate this effect": the cost's Duel.Remove, tc:GetBaseAttack())
    ["the {k:cardStat} of {c:costCard}", ({ k, c }): Value => ({ number: k, of: c })],
    // Some cards' numbers added up, as they are or as printed (Infernal Strike Fighter's "the total original Levels of
    // those destroyed monsters x 200": its script sums GetOriginalLevel over the cards Duel.Destroy destroyed)
    ...["total", "combined"].flatMap((word) =>
      ["", " x {n:number}"].map((times): Pattern => [
        `the ${word} {k:summedStat} of {c:summedCards}${times}`,
        ({ k, c, n }): Value => {
          const sum: Value = { sum: { cards: c, number: k } };
          return times ? { multiply: [sum, n] } : sum;
        },
      ]),
    ),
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
    // Absolute difference between the two players' LP ("the difference in/between your LP and your opponent's": Psychic End Punisher)
    ...["in", "between"].map(
      (prep): Pattern => [
        `the difference ${prep} your LP and your opponent's`,
        (): Value => ({
          when: [
            {
              compare: {
                value: { lifePoints: "OWN" },
                is: "AT_LEAST",
                to: { lifePoints: "OPPONENT" },
              },
            },
          ],
          then: { subtract: [{ lifePoints: "OWN" }, { lifePoints: "OPPONENT" }] },
          otherwise: { subtract: [{ lifePoints: "OPPONENT" }, { lifePoints: "OWN" }] },
        }),
      ],
    ),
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
    // Fewer than it drew (Pot of Sloth's "equal to the number you drew -1")
    [
      "the number you drew - {n:number}",
      ({ n }): Value => ({ subtract: [{ countOf: { moved: "DRAW" } }, n] }),
    ],
    ["the original ATK of this card", (): Value => ({ number: "BASE_ATTACK", of: THIS })],
    ["the Level of the sent monster", (): Value => ({ number: "LEVEL", of: BACK_MONSTER })],
    [
      "the current ATK of the opponent's monster it is battling",
      (): Value => ({ number: "ATTACK", of: { who: "OPPONENT_BATTLING_MONSTER" } }),
    ],
    [
      "the Level the Tuner used as material had on the field",
      (): Value => ({ number: "LEVEL", of: { who: "SUMMON_MATERIALS", of: THIS, role: "TUNER" } }),
    ],
  ],
  /** Whose number an amount is: the card mentioned last ("its"), the monster or target mentioned last, this card, or the monster a trigger on a destruction is about (its event's card). */
  numberedCard: [
    ["its", (): CardRef => BACK_ONE],
    ["their", (): CardRef => ({ who: "AFFECTED_CARD" })],
    ["that monster's", (): CardRef => BACK_MONSTER],
    ["that banished monster's", (): CardRef => BACK_MONSTER],
    ["that target's", (): CardRef => BACK_TARGET],
    ["the targeted monster's", (): CardRef => BACK_TARGET],
    ["the revealed monster's", (): CardRef => backTo("REVEAL")],
    ["the sent monster's", (): CardRef => backTo("TO_GRAVE")],
    ["this card's", (): CardRef => THIS],
    ["the destroyed monster's", (): CardRef => ({ who: "EVENT_CARDS" })],
    // In a battle, the opponent's monster in it (Topologic Bomber Dragon, after damage calculation)
    ["that opponent's monster's", (): CardRef => ({ who: "OPPONENT_BATTLING_MONSTER" })],
    ["the new Synchro Summoned monster's", (): CardRef => ({ who: "REASON_CARD" })],
    ["that equipped monster's", (): CardRef => ({ who: "EQUIPPED_BY_THIS", of: THIS })],
    ["the Token's", (): CardRef => ({ moved: "SPECIAL_SUMMON" })],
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
      // As it is now, which "ATK" says too (Borrelsword Dragon's "half that monster's current ATK")
      ["current ATK", "ATTACK"],
      ["current DEF", "DEFENSE"],
    ] as const
  ).map(([words, number]): [string, () => CardNumber] => [words, () => number]),
  /** The card the effect's cost moved, by how ("the monster banished to activate this effect": the cost's move). */
  costCard: ["monster", "card"].flatMap((noun) =>
    (
      [
        ["banished", "BANISH"],
        ["Tributed", "TRIBUTE"],
        ["discarded", "DISCARD"],
        ["sent to the GY", "TO_GRAVE"],
        ["detached", "DETACH"],
      ] as const
    ).flatMap(([how, move]) =>
      ["effect", "card"].map(
        (target): Pattern => [`the ${noun} ${how} to activate this ${target}`, (): CardRef => ({ moved: move })],
      ),
    ),
  ),
  /** Which number of several cards an amount adds up ("the total original Levels of ..."). */
  summedStat: (
    [
      ["ATK", "ATTACK"],
      ["DEF", "DEFENSE"],
      ["original ATK", "BASE_ATTACK"],
      ["original DEF", "BASE_DEFENSE"],
      ["Levels", "LEVEL"],
      ["original Levels", "ORIGINAL_LEVEL"],
      ["Ranks", "RANK"],
      ["Link Ratings", "LINK"],
      ["Link Rating", "LINK"],
    ] as const
  ).map(([words, number]): [string, () => CardNumber] => [words, () => number]),
  /** The cards an amount adds up the numbers of: those mentioned last, those the effect destroyed, or its Summon materials. */
  summedCards: [
    ["those monsters", (): CardRef => BACK],
    ["those destroyed monsters", (): CardRef => ({ moved: "DESTROY" })],
    ["the monsters equipped to this card by its effect", (): CardRef => ({ who: "EQUIPPED_BY_THIS", of: THIS })],
    ["the monsters used for its {f:frame} Summon", (): CardRef => ({ who: "SUMMON_MATERIALS", of: THIS })],
    ["the materials used for its {f:frame} Summon", (): CardRef => ({ who: "SUMMON_MATERIALS", of: THIS })],
    ...["{x:cardPhrase} {at:fromOrInPlaces}", "the {x:cardPhrase} {at:fromOrInPlaces}"].map(
      (words): Pattern => [
        words,
        ({ x, at }): CardRef => {
          const { from, card } = pickOf(one, x, {
            ...at,
            faceUp: (at as Where).places.filter((place) => HIDDEN.has(place)),
          });
          return { all: { from, card } };
        },
      ],
    ),
  ],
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
    ["You can {r:resolution} .", ({ r }): ModeDraft => ({ parts: r })],
    ...["You can ", ""].map((can): Pattern => [
      `${can}{p:actPre} ; {r:resolution} .`,
      ({ p, r }): ModeDraft | undefined =>
        p.onActivation
          ? undefined
          : {
              parts: p.cost
                ? (r as PartDraft[]).map((part, i) => (i === 0 ? { ...part, modeCost: p.cost } : part))
                : r,
              ...(p.targets ? { targets: p.targets } : {}),
            },
    ]),
    // Conditional bullet mode ("● If you have an "Ecclesia" monster in your field or GY: Target 1 monster in either GY; Special Summon it to your field.")
    [
      "If {c:condition} : {m:mode}",
      ({ c, m }: { c: Fragment; m: ModeDraft }): ModeDraft | undefined =>
        c.requires?.length && Object.keys(c).every((k) => k === "requires")
          ? {
              ...m,
              parts: m.parts.map((part, i) =>
                i === 0 ? { ...part, modeLegal: [...(part.modeLegal ?? []), ...c.requires!] } : part,
              ),
            }
          : undefined,
    ],
    // Chain-response bullet mode ("● When your opponent activates a card or effect: Special Summon ...": Verre Magic - Lacrima of Light)
    [
      "When {e:chainEvent} : {m:mode}",
      ({ e, m }: { e: Condition[]; m: ModeDraft }): ModeDraft => ({
        ...m,
        parts: m.parts.map((part, i) =>
          i === 0
            ? {
                ...part,
                modeLegal: [
                  ...(part.modeLegal ?? []),
                  { chainLink: { link: "PREVIOUS", exists: true } },
                  ...e,
                ],
              }
            : part,
        ),
      }),
    ],
  ],
  /** Bullets keyed by where a card was sent from ("● Hand: ...", "● Field: ...", "● Extra Deck: ...": Albion, Aitvaras, Zaltys). */
  sentFromMode: (
    [
      ["Hand", "HAND"],
      ["Deck", "DECK"],
      ["Field", "ONFIELD"],
      ["GY", "GRAVE"],
      ["Extra Deck", "EXTRA"],
    ] as const
  ).map(([word, place]): Pattern => [
    `${word} : {m:mode}`,
    ({ m }): { place: Place; mode: ModeDraft } => ({ place, mode: m }),
  ]),
  /** Bulleted monster filter alternatives ("● "Tri-Brigade" monster", "● "Fallen of Albaz" or 1 monster that mentions it"). */
  monsterBullet: [
    ["{x:cardPhrase}", ({ x }): CardFilter => x.card],
    [
      "{x:cardName} or {m:number} {y:cardNoun} that mentions it",
      ({ x, m, y }): CardFilter | undefined =>
        m === 1 ? { anyOf: [{ names: x }, both(y.card, { mentions: x })] } : undefined,
    ],
  ],
  /** A bullet in a multi-effect activation that may be either a normal mode or an event-triggered activation (Runick Dispelling). */
  eventOrMode: [
    ["{m:mode}", ({ m }) => m],
    [
      "If your opponent adds a card ( s ) from their Deck to their hand , except during the Draw Phase , {r:resolution} .",
      ({ r }) => ({
        event: {
          events: ["TO_HAND"],
          eventOf: "ANY" as const,
          delay: true,
          requires: [
            { not: { phase: ["DRAW"] } },
            { eventCards: { count: 1, card: { controller: "OPPONENT", wasIn: ["DECK"] } } },
          ],
        },
        parts: r,
      }),
    ],
  ],
  /** A part of a resolution as a bullet of its own, before the last ("apply these effects in sequence"). */
  step: [
    ["{r:resolution} .", ({ r }): PartDraft[] => r],
    [
      "If {c:condition} , {r:resolution} .",
      ({ c, r }): PartDraft[] | undefined => {
        const req = c.requires && Object.keys(c).every((k) => k === "requires") ? c.requires : undefined;
        if (!req?.length || !(r as PartDraft[]).length) return undefined;
        const [first, ...rest] = r as PartDraft[];
        return [{ ...first, requires: [...req, ...(first.requires ?? [])] }, ...rest];
      },
    ],
  ],
  /** The last such bullet, whose period ends the sentence the bullets are part of. */
  lastStep: [
    ["{r:resolution}", ({ r }): PartDraft[] => r],
    [
      "If {c:condition} , {r:resolution}",
      ({ c, r }): PartDraft[] | undefined => {
        const req = c.requires && Object.keys(c).every((k) => k === "requires") ? c.requires : undefined;
        if (!req?.length || !(r as PartDraft[]).length) return undefined;
        const [first, ...rest] = r as PartDraft[];
        return [{ ...first, requires: [...req, ...(first.requires ?? [])] }, ...rest];
      },
    ],
  ],
  /** Bullets keyed by a monster frame ("● Ritual: ...", "● Fusion: ...", "● Synchro: ...", "● Xyz: ...": Cross-Sheep). */
  frameStep: [
    ["{f:frame} : {r:resolution} .", ({ f, r }) => ({ frame: f as string, parts: r as PartDraft[] })],
    [
      "{f:frame} : {p:pick} {r:predicates} .",
      ({ f, p, r }) =>
        (p as PickDraft).count === "ALL"
          ? {
              frame: f as string,
              parts: [
                {
                  moves: [
                    moving("GIVE_EFFECT", picked(p), {
                      effect: given((r as Rule[]).map((rule) => ({ ...rule, to: "THIS_CARD" as const }))),
                      until: ["LEAVES_FIELD_OR_FLIPS"],
                    }),
                  ],
                  optional: false,
                },
              ],
            }
          : undefined,
    ],
  ],
  frameLastStep: [
    ["{f:frame} : {r:resolution}", ({ f, r }) => ({ frame: f as string, parts: r as PartDraft[] })],
    [
      "{f:frame} : {p:pick} {r:predicates}",
      ({ f, p, r }) =>
        (p as PickDraft).count === "ALL"
          ? {
              frame: f as string,
              parts: [
                {
                  moves: [
                    moving("GIVE_EFFECT", picked(p), {
                      effect: given((r as Rule[]).map((rule) => ({ ...rule, to: "THIS_CARD" as const }))),
                      until: ["LEAVES_FIELD_OR_FLIPS"],
                    }),
                  ],
                  optional: false,
                },
              ],
            }
          : undefined,
    ],
  ],
  /** Bullets keyed by a card's original card type ("● Monster: ...", "● Spell: ...", "● Trap: ..."). */
  originalTypeStep: (
    [
      ["Monster", "MONSTER"],
      ["Spell", "SPELL"],
      ["Trap", "TRAP"],
    ] as const
  ).map(([word, type]): Pattern => [
    `${word} : {r:resolution} .`,
    ({ r }) => ({ type, parts: r as PartDraft[] }),
  ]),
  originalTypeLastStep: (
    [
      ["Monster", "MONSTER"],
      ["Spell", "SPELL"],
      ["Trap", "TRAP"],
    ] as const
  ).map(([word, type]): Pattern => [
    `${word} : {r:resolution}`,
    ({ r }) => ({ type, parts: r as PartDraft[] }),
  ]),
  /** Parts that need a number to be at least, or exactly, the number before the colon. */
  threshold: [
    [
      "{n:number} + : {r:resolution} .",
      ({ n, r }) => ({ is: "AT_LEAST" as const, n, parts: r }),
    ],
    [
      "{lo:number} to {hi:number} : {r:resolution} .",
      ({ lo, hi, r }) => (lo < hi ? { min: lo, max: hi, parts: r } : undefined),
    ],
    [
      "{n:number} : {r:resolution} .",
      ({ n, r }) => ({ is: "EQUAL" as const, n, parts: r }),
    ],
  ],
  thresholdLast: [
    [
      "{n:number} + : {r:resolution}",
      ({ n, r }) => ({ is: "AT_LEAST" as const, n, parts: r }),
    ],
    [
      "{lo:number} to {hi:number} : {r:resolution}",
      ({ lo, hi, r }) => (lo < hi ? { min: lo, max: hi, parts: r } : undefined),
    ],
    [
      "{n:number} : {r:resolution}",
      ({ n, r }) => ({ is: "EQUAL" as const, n, parts: r }),
    ],
  ],
  /** A repeated bulleted step ("Apply the following effect, 3 times, in sequence. ● ...": Subspace Battle). */
  repeatStep: [
    [
      "Each player reveals {n:number} {x:cardPhrase} from their {l:placeList} that does not have ? ATK . Add the monster with the higher ATK to the hand of the player that revealed it , also destroy the monster with the lower ATK and inflict {k:number} damage to the player that revealed it . If tied , shuffle those monsters into the Decks .",
      ({ n, x, l, k }): PartDraft[] => {
        const card = both(x.card, { numbers: { PRINTED_ATTACK: { min: 0 } } });
        const highest: CardRef = { who: "HIGHEST", of: { moved: "REVEAL" }, by: "ATTACK" };
        const lowest: CardRef = { who: "LOWEST", of: { moved: "REVEAL" }, by: "ATTACK" };
        return [
          {
            moves: [
              take("REVEAL", pickOf(exactly(n), { ...x, card }, where("OWN", l.places)), { by: "OWN", player: "OPPONENT" }),
              take("REVEAL", pickOf(exactly(n), { ...x, card }, where("OPPONENT", l.places)), { by: "OPPONENT", player: "OWN" }),
            ],
            optional: false,
          },
          {
            requires: [
              {
                compare: {
                  value: { number: "ATTACK", of: { moved: "REVEAL", by: "OWN" } },
                  is: "NOT_EQUAL",
                  to: { number: "ATTACK", of: { moved: "REVEAL", by: "OPPONENT" } },
                },
              },
            ],
            moves: [
              { move: "TO_HAND", cards: highest, ofOwner: true },
              { move: "DESTROY", cards: lowest },
              { move: "DAMAGE", amount: k, ofController: lowest },
            ],
            optional: false,
          },
          {
            link: "OTHERWISE",
            moves: [{ move: "TO_DECK", cards: { moved: "REVEAL" }, deckPlace: ["DECKSHUFFLE"] }],
            optional: false,
          },
        ];
      },
    ],
  ],
  /** What the effect a chain link is can include, for "any of these effects". */
  declared: [
    ["Add a card from the Deck to the hand .", (): Condition[] => structuredClone(ADDS_FROM_DECK)],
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
    // Ghost Belle & Haunted Mansion's three GY-action bullets
    [
      "Add a card ( s ) from the GY to the hand , Deck , and / or Extra Deck .",
      (): Condition[] => [
        {
          chainLink: {
            declaredFrom: { category: ["TOHAND", "TODECK", "TOEXTRA"], places: ["GRAVE"] },
          },
        },
      ],
    ],
    [
      "Special Summon a Monster Card ( s ) from the GY .",
      (): Condition[] => [
        {
          chainLink: {
            declaredFrom: { category: ["SPECIAL_SUMMON"], places: ["GRAVE"] },
          },
        },
      ],
    ],
    [
      "Banish a card ( s ) from the GY .",
      (): Condition[] => [
        {
          chainLink: {
            declaredFrom: { category: ["REMOVE"], places: ["GRAVE"] },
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
  /** An effect this card has when its attached Xyz Materials include the Attribute before the colon (Vanquish Soul Rocks). */
  xyzAttributeGrant: [
    [
      "{a:attribute} : {e:effect}",
      ({ a, e }): Draft =>
        needing(e, [
          {
            atLeast: 1,
            of: {
              among: {
                cards: { who: "MATERIALS_OF", of: THIS },
                card: { attributes: [a] },
              },
            },
          },
        ]),
    ],
  ],
  /** A Vanquish Soul bullet mode: the Attribute(s) to reveal in hand before the colon, and its resolution after. */
  vsMode: [
    [
      "{c:vsAttrCost} : {r:resolution} .",
      ({ c, r }): { cost: MoveDraft[]; parts: PartDraft[] } => ({ cost: c, parts: r }),
    ],
  ],
  /** Reveal cost of a Vanquish Soul bullet ("FIRE", "2 FIRE", "FIRE & DARK", "EARTH, FIRE, & DARK"). */
  vsAttrCost: [
    [
      "{a:attribute}",
      ({ a }): MoveDraft[] => [
        take(
          "REVEAL",
          pickOf(one, { card: { types: ["MONSTER"], attributes: [a] }, monster: true }, where("OWN", ["HAND"])),
          { player: "OPPONENT" },
        ),
      ],
    ],
    [
      "{n:number} {a:attribute}",
      ({ n, a }): MoveDraft[] => [
        take(
          "REVEAL",
          pickOf(exactly(n), { card: { types: ["MONSTER"], attributes: [a] }, monster: true }, where("OWN", ["HAND"])),
          { player: "OPPONENT" },
        ),
      ],
    ],
    [
      "{a:attribute} & {b:attribute}",
      ({ a, b }): MoveDraft[] => [
        take(
          "REVEAL",
          pickOf(exactly(2), { card: { types: ["MONSTER"], attributes: [a, b] }, monster: true }, where("OWN", ["HAND"])),
          { player: "OPPONENT", pickRequires: [{ oneOfEach: { in: THIS_PICK, attributes: [a, b] } }] },
        ),
      ],
    ],
    [
      "{a:attribute} , {b:attribute} , & {c:attribute}",
      ({ a, b, c }): MoveDraft[] => [
        take(
          "REVEAL",
          pickOf(
            exactly(3),
            { card: { types: ["MONSTER"], attributes: [a, b, c] }, monster: true },
            where("OWN", ["HAND"]),
          ),
          { player: "OPPONENT", pickRequires: [{ oneOfEach: { in: THIS_PICK, attributes: [a, b, c] } }] },
        ),
      ],
    ],
  ],
  /** A turn-dependent bullet mode ("● Yours: ...", "● Opponent's: ...": K9-X "Werewolf"). */
  turnMode: [
    [
      "Yours : {r:resolution} .",
      ({ r }): { legal: Condition[]; parts: PartDraft[] } => ({ legal: [{ turn: "OWN" }], parts: r }),
    ],
    [
      "Opponent's : {r:resolution} .",
      ({ r }): { legal: Condition[]; parts: PartDraft[] } => ({ legal: [{ turn: "OPPONENT" }], parts: r }),
    ],
  ],
  /** An effect granted to an Xyz Monster that has this card as material (EFFECT_TYPE_XMATERIAL: K9-ØØ Lupis). */
  xmaterialGrant: [
    [
      "{e:effect}",
      ({ e }): Draft => ({
        ...e,
        applies: e.applies?.map((a: Applied) => (a.to === "THIS_CARD" ? { ...a, to: "ATTACHED_TO" } : a)),
      }),
    ],
  ],
  /** An effect this card gains at a threshold ("10+: ...") or exact count ("2: ..."); its sentence supplies what is counted. */
  countGrant: [
    [
      "{n:number} + : {e:effect}",
      ({ n, e }): { atLeast: number; effect: Draft } => ({ atLeast: n, effect: e }),
    ],
    [
      "{n:number} : {e:effect}",
      ({ n, e }): { exact: number; effect: Draft } => ({ exact: n, effect: e }),
    ],
  ],

  // ---- resolutions: parts, joined ----
  resolution: [
    ["{c:firstClause}", ({ c }) => partsOf(c)],
    ["{d:sharedDurationParts}", ({ d }) => d],
    [
      "{c:firstClause} {l:links}",
      ({ c, l }) => {
        if (c.delayedLeading && c.moves?.length === 1 && c.moves[0].effect?.does) {
          const inner = c.moves[0];
          return [
            {
              moves: [
                {
                  ...inner,
                  effect: {
                    ...inner.effect!,
                    does: countersThatMany([...inner.effect!.does!, ...l]),
                  },
                },
              ],
              optional: false,
            },
          ];
        }
        return countersThatMany([...partsOf(c), ...l]);
      },
    ],
    // Mandatory maintenance/choice ("Detach 1 material from this card or take 3000 damage": Mercurium the Living Quicksilver)
    [
      "{a:move} or {b:move}",
      ({ a, b }: { a: MoveDraft[]; b: MoveDraft[] }): PartDraft[] | undefined =>
        a.length === 1 && a[0].move === "TO_HAND" && (same(a[0].cards, BACK_ONE) || same(a[0].cards, THIS))
          ? undefined
          : [
              { optional: true, moves: a },
              { link: "OTHERWISE", optional: false, moves: b },
            ],
    ],
    // Opponent negate-or-else choice ("your opponent can send 1 card ... to the GY to negate this effect, otherwise ...": Fairy Tail - Luna)
    [
      "your opponent can {a:moves} to negate this effect , otherwise {b:moves}",
      ({ a, b }): PartDraft[] => [
        {
          optional: true,
          decides: "OPPONENT",
          moves: [
            ...(a as MoveDraft[]).map((move) => ({ ...move, by: "OPPONENT" as const, doneBy: "OPPONENT" as const })),
            { move: "NEGATE_EFFECT", cards: THIS },
          ],
        },
        {
          link: "OTHERWISE",
          optional: false,
          moves: b,
        },
      ],
    ],
    // Dark Magical Curtain / Angelechy Seneschal: each player can Special Summon matching monster(s) with a parenthetical restriction
    ...(
      [
        [
          "( but neither player can activate their effects this turn )",
          {
            move: "GIVE_EFFECT",
            cards: BACK_ONE,
            effect: given([{ effect: "CANNOT_TRIGGER", to: "THIS_CARD" }]),
            until: ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"],
          } as MoveDraft,
        ],
        [
          "( but negate its effects )",
          {
            move: "GIVE_EFFECT",
            cards: BACK_ONE,
            effect: negated(),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          } as MoveDraft,
        ],
        [
          "( but negate their effects )",
          {
            move: "GIVE_EFFECT",
            cards: BACK_ONE,
            effect: negated(),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          } as MoveDraft,
        ],
      ] as const
    ).flatMap(([rider, riderMove]) =>
      (
        [
          ["", false],
          [" {l:links}", true],
        ] as const
      ).map(([tail, hasLinks]): Pattern => [
        `Each player can Special Summon {s:quantifiedCards} from their {p:placeList} ${rider}${tail}`,
        ({ s, p, l }: any): PartDraft[] | undefined => {
          if (s.count === "ALL" || s.pluralOptional) return undefined;
          const base: PartDraft[] = [
            {
              optional: true,
              moves: [
                take("SPECIAL_SUMMON", pickOf(s.count, s.noun, { side: "OWN", ...p }), { by: "OWN" }),
                riderMove,
              ],
            },
            {
              link: "AND",
              optional: true,
              decides: "OPPONENT",
              moves: [
                take("SPECIAL_SUMMON", pickOf(s.count, s.noun, { side: "OPPONENT", ...p }), {
                  by: "OPPONENT",
                  player: "OPPONENT",
                }),
                riderMove,
              ],
            },
          ];
          return hasLinks ? countersThatMany([...base, ...(l ?? [])]) : base;
        },
      ]),
    ),
    // Gordian Slicer: per-target repeated face-down banish choice ("for each targeted card, banish 1 ... or 6 ..., face-down")
    [
      "for each targeted card , banish {a:number} {x:cardNoun} from your {p:placeList} , or {b:number} {y:cardNoun} from your {q:placeList} , face-down {l:links}",
      ({ a, x, p, b, y, q, l }): PartDraft[] => [
        {
          optional: false,
          moves: [
            {
              move: "REPEAT",
              amount: { countOf: { cards: BACK_TARGET } },
              parts: [
                {
                  mode: 1,
                  optional: false,
                  moves: [
                    take("BANISH", pickOf(exactly(a), x, { side: "OWN", ...p }), {
                      position: ["FACEDOWN"],
                    }),
                  ],
                },
                {
                  mode: 2,
                  optional: false,
                  moves: [
                    take("BANISH", pickOf(exactly(b), y, { side: "OWN", ...q }), {
                      position: ["FACEDOWN"],
                    }),
                  ],
                },
              ],
            },
          ],
        },
        ...l,
      ],
    ],
    // Mediclius: "banish this card, also all cards your opponent controls"
    [
      "banish {a:moved} , also {b:moved}",
      ({ a, b }): PartDraft[] => [
        { moves: [moving("BANISH", a)], optional: false },
        { link: "AND", moves: [moving("BANISH", b)], optional: false },
      ],
    ],
    // A lock first, before what the card does ("You cannot Special Summon from the Extra Deck for the rest of this turn
    // after this card resolves, except ... monsters, also send ..."), as it is after it. Alone, it is a rider of the
    // sentence before it (text.ts)
    [
      "{m:afterCardResolves} {l:links}",
      ({ m, l }): PartDraft[] => [{ moves: m, optional: false }, ...l],
    ],
    // Two-way Level modulation chosen on resolution (Cupid Pitch: "Increase or decrease this card's Level by ...")
    [
      "increase or decrease {r:numberedCard} Level by {v:amount}",
      ({ r, v }): PartDraft[] => [
        {
          moves: [
            {
              move: "GIVE_EFFECT",
              cards: r,
              effect: given([{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: { fixed: v } }]),
              until: ["LEAVES_FIELD_OR_FLIPS"],
            },
          ],
          optional: false,
          mode: 1,
          chosenOn: "RESOLUTION",
        },
        {
          moves: [
            {
              move: "GIVE_EFFECT",
              cards: r,
              effect: given([{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: { fixed: { subtract: [0, v] } } }]),
              until: ["LEAVES_FIELD_OR_FLIPS"],
            },
          ],
          optional: false,
          mode: 2,
          chosenOn: "RESOLUTION",
        },
      ],
    ],
    // What it does, or, if a condition holds as it resolves, what its player can do instead: two ways chosen as it
    // resolves, the second only while the condition holds ("Place 1 "Enneapolis" ..., or if you control "Enneapolis", you
    // can negate the effects of ... instead"; Sky Striker Mecha - Shark Cannon's "banish that monster, or, if you have 3
    // or more Spells in your GY, you can Special Summon that monster to your field instead, but it cannot attack")
    // The second way's "it" is the card the first way picks, picked the same way, as only one way is used (Jade Dragon
    // Mech's "send 1 Machine Tuner from your Deck to the GY, or if you control ..., you can Special Summon it instead")
    ...["or if", "or , if"].flatMap((or): Pattern[] => [
      [
        `{a:moves} , ${or} {c:conditionClause} , you can {b:insteadMoves}`,
        ({ a, b, c }: { a: MoveDraft[]; b: MoveDraft[]; c: Fragment }): PartDraft[] | undefined => {
          if (!c.requires?.length) return undefined;
          const first = a.at(-1)?.picked;
          const same = b.map((move) =>
            first && (move.cards as { ref?: string } | undefined)?.ref === (BACK_ONE as { ref: string }).ref
              ? { ...move, cards: PICKED, picked: { ...first } }
              : move,
          );
          return [
            { moves: a, optional: false, mode: 1, chosenOn: "RESOLUTION" },
            { moves: same, optional: false, mode: 2, chosenOn: "RESOLUTION", requires: c.requires },
          ];
        },
      ],
      [
        `{a:moves} , ${or} {c:conditionClause} , {b:insteadMoves}`,
        ({ a, b, c }): PartDraft[] | undefined =>
          c.requires?.length
            ? [
                {
                  moves: a,
                  optional: false,
                  requires: [{ not: c.requires.length === 1 ? c.requires[0] : { all: c.requires } }],
                },
                { link: "OTHERWISE", moves: b, optional: false, requires: c.requires },
              ]
            : undefined,
      ],
    ]),
    // Kuriboh - Multiply!: "add to your hand or Special Summon, from your Deck or GY, 1 ... or 1 ..." (two modes chosen on resolution)
    [
      "add to your hand or Special Summon , from your {l:placeList} , {s:quantifiedCardsOr} , then you can {b:moves}",
      ({ l, s, b }): PartDraft[] => {
        const pick = pickOf(s.count, s.noun, where("OWN", l.places));
        return [
          { mode: 0, moves: [take("TO_HAND", pick)], optional: false },
          { mode: 1, moves: [take("SPECIAL_SUMMON", pick)], optional: false },
          { link: "THEN", moves: b, optional: true },
        ];
      },
    ],
    // One of the targets Special Summoned, its player's choice, and the other target moved (Secreterion Dragon's "target 1
    // Dragon and 1 Spellcaster monster in your GY; Special Summon 1, and if you do, place the other on the bottom of the
    // Deck"): the other is the target not Special Summoned
    [
      "Special Summon {n:number} , and if you do , place the other on the bottom of the Deck",
      ({ n }): PartDraft[] => [
        {
          moves: [
            {
              move: "SPECIAL_SUMMON",
              cards: PICKED,
              picked: { pick: "CHOSEN", count: exactly(n), from: {}, card: { among: [BACK_TARGET] } },
            },
          ],
          optional: false,
        },
        {
          link: "AND_IF_YOU_DO",
          moves: [
            {
              move: "TO_DECK",
              cards: PICKED,
              picked: {
                pick: "ALL",
                count: "ALL",
                from: {},
                card: { among: [BACK_TARGET], except: [{ moved: "SPECIAL_SUMMON" }] },
              },
              deckPlace: ["DECKBOT"],
            },
          ],
          optional: false,
        },
      ],
    ],
    // Salamangreat Charge: "shuffle 2 of the 3 into the Deck, and if you do, Special Summon the remaining monster, but ..."
    [
      "shuffle {n:number} of the {total:number} into the Deck , and if you do , Special Summon the remaining monster , but {b:butClause}",
      ({ n, total, b }: { n: number; total: number; b: MoveDraft[] }): PartDraft[] => {
        const remaining = total - n;
        const summon: MoveDraft = {
          move: "SPECIAL_SUMMON",
          cards: PICKED,
          picked: {
            pick: "ALL",
            count: remaining === 1 ? exactly(1) : "ALL",
            from: {},
            card: { among: [BACK_TARGET], except: [{ moved: "TO_DECK" }] },
            monster: true,
          },
        };
        return [
          {
            moves: [
              {
                move: "TO_DECK",
                cards: PICKED,
                picked: { pick: "CHOSEN", count: exactly(n), from: {}, card: { among: [BACK_TARGET] } },
                deckPlace: ["DECKSHUFFLE"],
              },
            ],
            optional: false,
          },
          {
            link: "AND_IF_YOU_DO",
            moves: [summon, ...b],
            optional: false,
          },
        ];
      },
    ],
    // Cards chosen or taken, some of them moved one way and the other(s) moved another way: the chosen cards still where
    // they were (Kewl Tune Remix's "choose ..., add 1 of them to your hand, and if you do, Special Summon the other";
    // Spirit Charmers' "take ..., add 1 of them to your hand, and Set the other"; Orbital 7's "take ..., add 1 of them
    // to your hand, and send the other to the GY"). "The other" is the rest of what was chosen here; elsewhere it is
    // excavated cards (moves.ts).
    ...["choose", "take"].flatMap((verb) =>
      (
        [
          [", and if you do ,", true],
          [", and", false],
          ["and", false],
        ] as const
      ).flatMap(([join, dependent]) =>
        ["", " {l:links}"].map(
          (rest): Pattern => [
            `${verb} {p:chosenPick} , {a:move} ${join} {b:move}${rest}`,
            ({ p, a, b, l }: { p: PickDraft; a: MoveDraft[]; b: MoveDraft[]; l?: PartDraft[] }): PartDraft[] | undefined => {
              const placeWithType = b.length === 2 && b[0].move === "PLACE" && b[1].move === "GIVE_EFFECT";
              if (
                a.length !== 1 ||
                (!placeWithType && b.length !== 1) ||
                a[0].picked?.pick !== "CHOSEN" ||
                !same(a[0].picked.card, { among: [BACK] }) ||
                b[0].picked?.pick !== "ALL" ||
                !same(b[0].picked.card, { among: [backTo("REVEAL")] })
              )
                return undefined;
              const among: CardFilter = { among: [backTo("CHOOSE")] };
              const first: MoveDraft = {
                ...a[0],
                picked: { ...a[0].picked, from: p.from, card: among },
                ...(a[0].move === "TO_HAND" && p.from.opponent ? { player: "OWN" as const } : {}),
              };
              const second: MoveDraft = {
                ...b[0],
                picked: { pick: "ALL", count: "ALL", from: p.from, card: among },
                ...(b[0].move === "TO_HAND" && p.from.opponent ? { player: "OWN" as const } : {}),
              };
              const secondMoves: MoveDraft[] = placeWithType
                ? [second, { ...b[1], cards: backTo("PLACE"), picked: undefined }]
                : [second];
              const choose: MoveDraft = { move: "CHOOSE", cards: PICKED, picked: p };
              return dependent
                ? [
                    { moves: [choose, first], optional: false },
                    { link: "AND_IF_YOU_DO", moves: secondMoves, optional: false },
                    ...(l ?? []),
                  ]
                : [{ moves: [choose, first, ...secondMoves], optional: false }, ...(l ?? [])];
            },
          ],
        ),
      ),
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
    // Single matching threshold branch ("Apply this effect based on the number of ... ● 1 to 4: ... ● 5+: ...": Angelechy Verdict)
    ...[
      "apply this effect based on {v:amount} . {s:●threshold} {l:●thresholdLast}",
      "apply this effect , based on {v:amount} . {s:●threshold} {l:●thresholdLast}",
    ].map(
      (words): Pattern => [
        words,
        ({
          v,
          s,
          l,
        }: {
          v: Value;
          s: { is?: "AT_LEAST" | "EQUAL"; n?: number; min?: number; max?: number; parts: PartDraft[] }[];
          l: { is?: "AT_LEAST" | "EQUAL"; n?: number; min?: number; max?: number; parts: PartDraft[] }[];
        }): PartDraft[] =>
          [...s, ...l].flatMap((entry, i) => {
            const conds: Condition[] =
              entry.min !== undefined
                ? [
                    { compare: { value: v, is: "AT_LEAST", to: entry.min } },
                    { compare: { value: v, is: "AT_MOST", to: entry.max! } },
                  ]
                : [{ compare: { value: v, is: entry.is!, to: entry.n! } }];
            return entry.parts.map(
              (part, j): PartDraft =>
                j > 0
                  ? part
                  : {
                      ...part,
                      ...(i > 0 ? { link: "AND" } : {}),
                      requires: [...conds, ...(part.requires ?? [])],
                    },
            );
          }),
      ],
    ),
    // Sequential bulleted effects keyed by the monster card types this card points to (Cross-Sheep)
    [
      "apply the following effects , in sequence , based on the card types of the monster ( s ) this card points to . {s:●frameStep} {l:●frameLastStep}",
      ({ s, l }): PartDraft[] =>
        inSequence(
          [
            ...(s as { frame: string; parts: PartDraft[] }[]),
            ...(l as { frame: string; parts: PartDraft[] }[]),
          ].map(({ frame, parts }) =>
            parts.map((part, j): PartDraft =>
              j > 0
                ? part
                : {
                    ...part,
                    requires: [
                      control(
                        { card: both(pointedTo, { types: [frame] }), monster: true, faceUp: true },
                        FIELD("BOTH"),
                      ),
                      ...(part.requires ?? []),
                    ],
                  },
            ),
          ),
        ),
    ],
  ],
  /** A pick for a "choose/take ..., <move N of them>, and [if you do,] <move the other>" resolution. */
  chosenPick: [
    ["{p:pick}", ({ p }) => p],
    ["{p:distinctPick}", ({ p }) => p],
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
      ", then if {c:conditionClause} , you can apply this effect . {l:●lastStep}",
      ({ c, l }: { c: Fragment; l: PartDraft[][] }): PartDraft[] | undefined => {
        if (!c.requires?.length || c.where || c.events || c.limit || c.damageStep || c.delay) return undefined;
        const [[first, ...rest]] = l;
        return rest.every((part) => part.link === "AND_IF_YOU_DO" || part.link === "THEN")
          ? [{ ...first, link: "THEN", optional: true, requires: [...c.requires, ...(first.requires ?? [])] }, ...rest]
          : undefined;
      },
    ],
    // Optional bulleted choice-of-1 based on an amount ("then you can apply 1 of these effects based on the number of ... ● 1+: ... ● 2+: ...")
    [
      ", then you can apply 1 of these effects based on {v:amount} . {s:●threshold} {l:●thresholdLast}",
      ({ v, s, l }): PartDraft[] =>
        [
          ...(s as { is: "AT_LEAST" | "EQUAL"; n: number; parts: PartDraft[] }[]),
          ...(l as { is: "AT_LEAST" | "EQUAL"; n: number; parts: PartDraft[] }[]),
        ].flatMap(({ is, n, parts }, i) =>
          parts.map(
            (part, j): PartDraft => ({
              ...part,
              mode: i + 1,
              chosenOn: "RESOLUTION",
              ...(j === 0
                ? {
                    link: "THEN",
                    optional: true,
                    requires: [
                      { compare: { value: v, is, to: n } },
                      ...(part.requires ?? []),
                    ],
                  }
                : {}),
            }),
          ),
        ),
    ],
    // Optional bulleted follow-ups in sequence based on the original card types of the destroyed cards (Kamura / Kamra)
    ...[
      ", then you can apply any of the following effects , in sequence , based on the original types of the destroyed cards . {s:●originalTypeStep} {l:●originalTypeLastStep}",
      ", then you can apply any of these effects in sequence ( once each ) , based on the original types of those destroyed cards . {s:●originalTypeStep} {l:●originalTypeLastStep}",
    ].map((words): Pattern => [
      words,
      ({ s, l }): PartDraft[] =>
        [
          ...(s as { type: string; parts: PartDraft[] }[]),
          ...(l as { type: string; parts: PartDraft[] }[]),
        ].flatMap(({ type, parts }, i) =>
          parts.map(
            (part, j): PartDraft =>
              j > 0
                ? part
                : {
                    ...part,
                    link: i === 0 ? "THEN" : "ALSO_AFTER_THAT",
                    optional: true,
                    requires: [
                      {
                        atLeast: 1,
                        of: { among: { cards: { moved: "DESTROY" }, card: { originalTypes: [type] } } },
                      },
                      ...(part.requires ?? []),
                    ],
                  },
          ),
        ),
    ]),
    // Conditional excavated-declared-card add (Akashic Magician: ", then if you excavated any copies of the declared card, add them to your hand")
    ...["", " {rest:links}"].map(
      (tail): Pattern => [
        `, then if you excavated any copies of the declared card , add them to your hand${tail}`,
        ({ rest }: { rest?: PartDraft[] }): PartDraft[] => [
          {
            link: "THEN",
            optional: false,
            requires: [
              {
                atLeast: 1,
                of: {
                  among: {
                    cards: backTo("REVEAL"),
                    card: { names: [{ declared: "CODE" }] },
                  },
                },
              },
            ],
            moves: [
              take("TO_HAND", {
                pick: "ALL",
                count: "ALL",
                from: { own: ["DECK"] },
                card: { names: [{ declared: "CODE" }], among: [backTo("REVEAL")] },
              }),
            ],
          },
          ...(rest ?? []),
        ],
      ],
    ),
    // Angelechy Disturbance: negate all opponent's face-up cards in adjacent Monster Zones and/or Spell & Trap Zones
    [
      ", then if your opponent controls a face-up card ( s ) in its adjacent Monster Zones and / or Spell & Trap Zones , their effects are negated",
      (): PartDraft[] => {
        const adjacent: CardFilter = { states: ["FACEUP"], adjacentTo: BACK_ONE };
        return [
          {
            link: "THEN",
            optional: false,
            requires: [
              {
                atLeast: 1,
                of: {
                  matching: {
                    count: 1,
                    from: { opponent: ["MZONE", "SZONE"] },
                    card: adjacent,
                    targetable: false,
                  },
                },
              },
            ],
            moves: [
              take(
                "GIVE_EFFECT",
                {
                  pick: "ALL",
                  count: "ALL",
                  from: { opponent: ["MZONE", "SZONE"] },
                  card: adjacent,
                },
                {
                  effect: negated(),
                  until: ["LEAVES_FIELD_OR_FLIPS"],
                },
              ),
            ],
          },
        ];
      },
    ],
    // Icejade Gymir Aegirine: follow-up sentence banishing all copies of the opponent's previous chain link's card
    [
      ". Then , if you activated this effect in response to your opponent's card or effect activation , and your opponent has a card ( s ) with that name on their field and / or GY , you can banish those cards",
      (): PartDraft[] => {
        const matching: CardFilter = { names: [{ code: { who: "PREVIOUS_CHAIN_LINK_CARD" } }] };
        return [
          {
            link: "THEN",
            optional: true,
            requires: [
              { chainLink: { link: "PREVIOUS", exists: true } },
              { player: { which: "REASON", is: "OPPONENT" } },
              {
                atLeast: 1,
                of: {
                  matching: {
                    count: 1,
                    from: { opponent: ["ONFIELD", "GRAVE"] },
                    card: matching,
                    targetable: false,
                  },
                },
              },
            ],
            moves: [
              take("BANISH", {
                pick: "ALL",
                count: "ALL",
                from: { opponent: ["ONFIELD", "GRAVE"] },
                card: matching,
              }),
            ],
          },
        ];
      },
    ],
    // Fallback when no matching card is in hand ("Draw 2 cards, then banish 1 DARK monster from your hand, or, if you do
    // not have any in your hand, send your entire hand to the GY": Allure of Darkness)
    ...["or if", "or , if"].map(
      (or): Pattern => [
        `{k:link} {a:moves} , ${or} you do not have any in your hand , {b:moves}`,
        ({ k, a, b }): PartDraft[] | undefined => {
          const picked = a.length === 1 ? a[0].picked : undefined;
          if (!picked || !picked.from?.own?.includes("HAND")) return undefined;
          const hasInHand: Condition = {
            atLeast: 1,
            of: {
              matching: {
                count: 1,
                from: { own: ["HAND"] },
                card: picked.card,
                targetable: false,
              },
            },
          };
          return [
            { ...k, moves: a, optional: false, requires: [...(k.requires ?? []), hasInHand] },
            { link: "OTHERWISE", moves: b, optional: false, requires: [{ not: hasInHand }] },
          ];
        },
      ],
    ),
    // Conditional hand discard with entire-hand fallback ("then if you have a "Radiant Typhoon" card or a Quick-Play
    // Spell in your hand, discard 1 of them, or your entire hand if you don't": Radiant Typhoon Vision)
    [
      ", then if you have {s:quantifiedCardsOr} in your hand , discard {n:number} of them , or your entire hand if you don't",
      ({ s, n }): PartDraft[] | undefined => {
        if (s.count === "ALL" || s.pluralOptional) return undefined;
        const hasInHand: Condition = control(s.noun, where("OWN", ["HAND"]), 1);
        const discardMatching = take("DISCARD", pickOf(exactly(n), s.noun, where("OWN", ["HAND"])));
        const discardHand = take("DISCARD", { pick: "ALL", count: "ALL", from: { own: ["HAND"] }, card: {} });
        return [
          { link: "THEN", moves: [discardMatching], optional: false, requires: [hasInHand] },
          { link: "OTHERWISE", moves: [discardHand], optional: false, requires: [{ not: hasInHand }] },
        ];
      },
    ],
    // Scaled follow-up per N moved cards ("then, for every 3 shuffled cards, you can return up to 1 card on the field to the hand": Lemnisgate!)
    ...(
      [
        ["shuffled", "TO_DECK"],
        ["banished", "BANISH"],
        ["destroyed", "DESTROY"],
        ["sent to the GY", "TO_GRAVE"],
        ["returned", "TO_HAND"],
      ] as [string, "TO_DECK" | "BANISH" | "DESTROY" | "TO_GRAVE" | "TO_HAND"][]
    ).map(
      ([movedWord, movedName]): Pattern => [
        `{k:link} for every {n:number} ${movedWord} cards , you can {m:moves}`,
        ({ k, n, m }): PartDraft[] | undefined => {
          if (m.length !== 1 || !m[0].picked) return undefined;
          const picked = m[0].picked;
          if (picked.count === "ALL" || typeof picked.count.max !== "number") return undefined;
          const per: Value = { divide: [{ countOf: { moved: movedName } }, n], round: "DOWN" };
          const max: Value = picked.count.max === 1 ? per : { multiply: [picked.count.max, per] };
          return [
            {
              ...k,
              optional: true,
              requires: [...(k.requires ?? []), { compare: { value: per, is: "AT_LEAST", to: 1 } }],
              moves: [{ ...m[0], picked: { ...picked, count: { min: 1, max } } }],
            },
          ];
        },
      ],
    ),
    // Continuation sentence giving next-time / first-time destruction protection ("The next time that target would be destroyed by card effect this turn, it is not destroyed(, also ...)": Genia of the Ring)
    [
      ". {r:firstTimeMoveRule}",
      ({ r }): PartDraft[] => [{ link: "AND", moves: r, optional: false }],
    ],
    [
      ". {r:firstTimeMoveRule} {rest:links}",
      ({ r, rest }): PartDraft[] => countersThatMany([{ link: "AND", moves: r, optional: false }, ...rest]),
    ],
    // Delayed follow-up sentence in the same resolution ("Banish 1 card from your Deck, face-up. During your 2nd Standby
    // Phase after this card's activation, add that card to the hand.": Gold Sarcophagus). Only its player's phases count
    // (RESET_SELF_TURN), and it applies on the 2nd of them, not the 1st (occurrence), as c75500286.lua counts them
    [
      ". During your 2nd {p:delayedPhase} after this card's activation , {m:moves}",
      ({ p, m }): PartDraft[] => [
        {
          link: "AND",
          moves: [
            delayedPlayerMove(m, { event: p.event, until: [p.base, "RESET_SELF_TURN"], turn: "OWN", times: 2, occurrence: 2 }),
          ],
          optional: false,
        },
      ],
    ],
    // What the opponent may do, as they decide (Dominus Spark's "then if you have no Traps in your GY, your opponent can
    // Special Summon 1 monster from their hand": its script asks them, and they pick and Summon it to their field)
    [
      "{k:link} your opponent can {m:moves}",
      ({ k, m }): PartDraft[] => [
        {
          ...k,
          optional: true,
          decides: "OPPONENT",
          moves: (m as MoveDraft[]).map((move) => ({
            ...move,
            by: "OPPONENT",
            ...(move.move === "SPECIAL_SUMMON" ? { player: "OPPONENT" as const } : {}),
          })),
        },
      ],
    ],
    // Parenthesized same-Attribute choice lock (Trirealm Rift Verdict)
    ...["", " {rest:links}"].map(
      (tail): Pattern => [
        `( you cannot choose monsters with that same Attribute by this effect of {c:cardName} again this turn )${tail}`,
        ({ c, rest }: { c: number[]; rest?: PartDraft[] }): PartDraft[] => [
          {
            link: "AND",
            moves: [
              forPlayer([
                {
                  effect: "CANNOT_CHOOSE",
                  to: { players: "OWN" },
                  cards: {
                    none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: BACK }] }],
                  },
                  requires: [{ effect: { activated: true, card: { names: c } } }],
                },
              ]),
            ],
            optional: false,
          },
          ...(rest ?? []),
        ],
      ],
    ),
    ["{k:link} {c:clause}", ({ k, c }): PartDraft[] => linked(k, c)],
    [
      "{k:link} {c:clause} {rest:links}",
      ({ k, c, rest }): PartDraft[] => countersThatMany([...linked(k, c), ...rest]),
    ],
  ],
  link: [
    [", and if you do ,", () => ({ link: "AND_IF_YOU_DO" })],
    [", and if you do that ,", () => ({ link: "AND_IF_YOU_DO" })],
    [", but if you do ,", () => ({ link: "AND_IF_YOU_DO" })],
    // A sentence of its own, still of the resolution before it (Tyrant Dino Fusion's "Fusion Summon 1 ... . If you do, ...")
    [". If you do ,", () => ({ link: "AND_IF_YOU_DO" })],
    [". Then", () => ({ link: "THEN" })],
    [", then", () => ({ link: "THEN" })],
    [", then ,", () => ({ link: "THEN" })],
    [", then ( after applying this effect )", () => ({ link: "THEN" })],
    ...[", then if {c:conditionClause} ,", ", then , if {c:conditionClause} ,"].map(
      (words): Pattern => [words, ({ c }) => ({ link: "THEN", requires: c.requires })],
    ),
    [", also", () => ({ link: "AND" })],
    [", also ,", () => ({ link: "AND" })],
    ...[", also if {c:conditionClause} ,", ", also , if {c:conditionClause} ,"].map(
      (words): Pattern => [words, ({ c }) => ({ link: "AND", requires: c.requires })],
    ),
    // "and if you do" with a condition: what follows needs what came before to have happened, as well as the condition
    // (ruling: and-if-makes-what-follows-depend; Number 90's destroy needs its negation)
    ...[", and if {c:conditionClause} ,", ", and if {c:conditionClause} when this effect resolves ,"].map(
      (words): Pattern => [
        words,
        ({ c }) => ({
          link: holds("and-if-makes-what-follows-depend")
            ? "AND_IF_YOU_DO"
            : "AND",
          requires: c.requires,
        }),
      ],
    ),
  ],
  firstClause: [
    ["{c:firstClauseBody}", ({ c }) => c],
    // Meaningless reminder that a lingering/resolved effect outlives this card leaving the field
    ["{c:firstClauseBody} ( even if this card leaves the field )", ({ c }) => c],
    // Per-card-name once-per-turn placement restriction (Stars of Raise Moon)
    [
      "{c:firstClauseBody} ( each unique card name can only be placed once per turn , by you , by this effect of {n:cardName} )",
      ({ c }: { c: Clause }): Clause | undefined => {
        if (c.moves?.length !== 1) return undefined;
        return { ...c, moves: [{ ...c.moves[0], uniqueThisTurn: "NAME" }] };
      },
    ],
  ],
  firstClauseBody: [
    ["{m:moves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ["{x:modal}", ({ x }): Clause => ({ modes: x, optional: false })],
    [
      "immediately after this effect resolves , {m:moves}",
      ({ m }): Clause => ({ moves: m, optional: false }),
    ],
    ...DELAYED_CLAUSES,
  ],
  clause: [
    ["{c:clauseBody}", ({ c }) => c],
    ["{c:clauseBody} ( even if this card leaves the field )", ({ c }) => c],
  ],
  clauseBody: [
    ["{m:moves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ["{x:modal}", ({ x }): Clause => ({ modes: x, optional: false })],
    ...DELAYED_CLAUSES,
    ["{t:delayedTiming} , you can {m:moves}", ({ m, t }) => delayedClause(m, t, true)],
    ["{m:afterCardResolves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ["{m:restOfTurnMoves}", ({ m }): Clause => ({ moves: m, optional: false })],
    ["you can {m:moves}", ({ m }): Clause => ({ moves: m, optional: true })],
    ["you can {x:modal}", ({ x }): Clause => ({ modes: x, optional: true })],
    [
      "immediately after this effect resolves , you can {m:moves}",
      ({ m }): Clause => ({ moves: m, optional: true }),
    ],
    [
      "immediately after this effect resolves , {m:moves}",
      ({ m }): Clause => ({ moves: m, optional: false }),
    ],
  ],
  /** Moves made in one of the ways listed, chosen as it resolves: of one pick, or of the cards mentioned last. */
  modal: [
    // Opponent's hand (at random) vs opponent's other places (Ekhajar, Descendant Dragon of the Ice Barrier)
    [
      "banish {n:number} {x:cardPhrase} from your opponent's hand ( at random ) , {l:placeListTail}",
      ({ n, x, l }): MoveDraft[][] => {
        const rest = places(...(l as Pick<Where, "places" | "faceUp">[]));
        return [
          [take("BANISH", pickOf(exactly(n), x, where("OPPONENT", ["HAND"]), { pick: "RANDOM" }))],
          [take("BANISH", pickOf(exactly(n), x, where("OPPONENT", rest.places, rest.faceUp)))],
        ];
      },
    ],
    ...[
      "add to your hand , or Special Summon , {p:pick}",
      "add to your hand or Special Summon , {p:pick}",
      "add to your hand or Special Summon {p:pick}",
    ].map(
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
    // A card taken, and moved one of two ways: each way is any one move of "it", which is the pick ("take 1 "Despia"
    // monster from your Deck, and either add it to your hand or Special Summon it in Defense Position"; Sacred Spirit
    // Sword Aiwass's "take 1 "Aleister" monster from your Deck, and either send it to the GY or banish it")
    ...["take", "choose"].flatMap((verb): Pattern[] =>
      [`${verb} {p:pick} , and either {a:move} or {b:move}`, `${verb} {p:pick} and either {a:move} or {b:move}`].map(
        (words): Pattern => [
          words,
          ({ p, a, b }: { p: PickDraft; a: MoveDraft[]; b: MoveDraft[] }) => {
            if (a.length !== 1 || !same(a[0].cards, BACK_ONE) || b.length !== 1 || !same(b[0].cards, BACK_ONE))
              return undefined;
            const withPick = (m: MoveDraft): MoveDraft => ({
              ...m,
              cards: PICKED,
              picked: p,
              ...(m.move === "TO_HAND" && p.from.opponent ? { player: "OWN" as const } : {}),
            });
            return [[withPick(a[0])], [withPick(b[0])]];
          },
        ],
      ),
    ),
    // One of the cards mentioned last, chosen, and either returned to the hand or moved some other way, as "take" is
    // (Enneapolis's "choose 1 of them and either return it to the hand or place it in your Pendulum Zone")
    [
      "choose {n:number} of them and either return it to the hand or {b:move}",
      ({ n, b }: { n: number; b: MoveDraft[] }) => {
        if (n !== 1 || b.length !== 1 || !same(b[0].cards, BACK_ONE)) return undefined;
        const p: PickDraft = { pick: "CHOSEN", count: exactly(1), from: {}, card: { among: [BACK] } };
        return [[take("TO_HAND", p)], [{ ...b[0], cards: PICKED, picked: p }]];
      },
    ],
    // Added to the hand, or Set: of one pick ("add to your hand or Set 1 "Branded" Spell/Trap from your Deck")
    [
      "add to your hand or Set {p:pick}",
      ({ p }) => [[take("TO_HAND", p)], [take("SET", p)]],
    ],
    // Self-summon with parenthesized rider, or another move of this card (Unchained Ogre Shara / Unchained Oni of Shara)
    [
      "Special Summon this card ( but {b:butClause} ) or {c:move}",
      ({ b, c }: { b: MoveDraft[]; c: MoveDraft[] }) =>
        c.every((m) => same(m.cards, BACK_ONE))
          ? [
              [
                { move: "SPECIAL_SUMMON", cards: THIS },
                ...b.map((m) => (m.move === "PLAYER_EFFECT" ? m : { ...m, cards: THIS })),
              ],
              c.map((m) => ({ ...m, cards: THIS })),
            ]
          : undefined,
    ],
    [
      "add this card to your hand or Special Summon it , but {b:butClause}",
      ({ b }: { b: MoveDraft[] }) => [
        [{ move: "TO_HAND", cards: THIS }],
        [
          { move: "SPECIAL_SUMMON", cards: THIS },
          ...b.map((m) => (m.move === "PLAYER_EFFECT" ? m : { ...m, cards: THIS })),
        ],
      ],
    ],
    // Return to the Extra Deck, 1 face-up Fusion Monster you control, or 2 Fusion Monsters in your GY, that mention "Fallen of Albaz" as material (Branded Retribution)
    [
      "return to the Extra Deck , {a:pick} , or {b:pick} , {m:cardPostMods}",
      ({ a, b, m }): MoveDraft[][] => [
        [take("TO_DECK", { ...a, card: both(a.card, m) })],
        [take("TO_DECK", { ...b, card: both(b.card, m) })],
      ],
    ],
    // Special Summon either that monster or this card, and banish the other (Rindbrumm)
    [
      "Special Summon either that monster or this card , and banish the other",
      (): MoveDraft[][] => [
        [{ move: "SPECIAL_SUMMON", cards: BACK_MONSTER }, { move: "BANISH", cards: THIS }],
        [{ move: "SPECIAL_SUMMON", cards: THIS }, { move: "BANISH", cards: BACK_MONSTER }],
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
    // Salamangreat Bastella: "increase or decrease the Level of 1 monster on the field by 1"
    [
      "increase or decrease the Level of {p:pick} by {n:number}",
      ({ p, n }) =>
        [n, -n].map((value) => [
          {
            move: "GIVE_EFFECT",
            cards: PICKED,
            picked: p,
            effect: given([{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value }]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ]),
    ],
  ],
  /** Standard one-shot phases for delayed moves (never open phase ranges like Main Phase). */
  delayedPhase: [
    ["Draw Phase", () => ({ event: "PHASE_DRAW", base: "DRAW_PHASE" })],
    ["Standby Phase", () => ({ event: "PHASE_STANDBY", base: "STANDBY_PHASE" })],
    ["End Phase", () => ({ event: "PHASE_END", base: "END_PHASE" })],
  ],
  /**
   * Composable delayed phase timings across every {Phase} x {Turn Owner} x {Turn Offset} permutation, plus Battle Phase
   * start/end endpoints. "during the next <Phase>" can fire on the current turn if not yet passed; "during the <Phase>
   * of the next turn" is strictly the next turn (NEXT_TURN_*).
   */
  delayedTiming: [
    ...["during the {p:delayedPhase}", "during the {p:delayedPhase} of this turn", "during this {p:delayedPhase}", "during the next {p:delayedPhase}", "at the start of the next {p:delayedPhase}"].map(
      (words): Pattern => [
        words,
        ({ p }: { p: { event: string; base: string } }): DelayedTiming => ({
          event: p.event,
          until: [p.base],
        }),
      ],
    ),
    [
      "during the {p:delayedPhase} of the next turn",
      ({ p }: { p: { event: string; base: string } }): DelayedTiming => ({
        event: p.event,
        until: [`NEXT_TURN_${p.base}`],
      }),
    ],
    [
      "during your {p:delayedPhase}",
      ({ p }: { p: { event: string; base: string } }): DelayedTiming => ({
        event: p.event,
        until: [p.base],
        turn: "OWN",
      }),
    ],
    ...["during your next {p:delayedPhase}", "at the start of your next {p:delayedPhase}", "during the {p:delayedPhase} of your next turn"].map(
      (words): Pattern => [
        words,
        ({ p }: { p: { event: string; base: string } }): DelayedTiming => ({
          event: p.event,
          until: [p.base === "END_PHASE" ? "OWN_NEXT_TURN_END" : `OWN_NEXT_${p.base}`],
          turn: "OWN",
        }),
      ],
    ),
    [
      "during your opponent's {p:delayedPhase}",
      ({ p }: { p: { event: string; base: string } }): DelayedTiming => ({
        event: p.event,
        until: [p.base],
        turn: "OPPONENT",
      }),
    ],
    ...["during your opponent's next {p:delayedPhase}", "at the start of your opponent's next {p:delayedPhase}", "during the {p:delayedPhase} of your opponent's next turn"].map(
      (words): Pattern => [
        words,
        ({ p }: { p: { event: string; base: string } }): DelayedTiming => ({
          event: p.event,
          until: [`OPPONENT_NEXT_${p.base}`],
          turn: "OPPONENT",
        }),
      ],
    ),
    // Battle Phase endpoints (start/end only, never open "during the Battle Phase")
    ...(
      [
        ["end", "PHASE_BATTLE", "BATTLE_PHASE"],
        ["start", "PHASE_BATTLE_START", "BATTLE_START"],
      ] as const
    ).flatMap(([point, event, until]): Pattern[] => [
      [`at the ${point} of the Battle Phase`, (): DelayedTiming => ({ event, until: [until] })],
      [`at the ${point} of this Battle Phase`, (): DelayedTiming => ({ event, until: [until] })],
      [`at the ${point} of your Battle Phase`, (): DelayedTiming => ({ event, until: [until], turn: "OWN" })],
      [`at the ${point} of your opponent's Battle Phase`, (): DelayedTiming => ({ event, until: [until], turn: "OPPONENT" })],
    ]),
  ],
};
