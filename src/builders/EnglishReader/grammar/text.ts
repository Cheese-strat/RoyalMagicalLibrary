/** What a part of a card's text is: its sentences, the limitations and riders among them, how the card is Summoned, and its materials. */
import type {
  Applied,
  CardFilter,
  CardRef,
  Comparison,
  Condition,
  Count,
  Material,
  MoveName,
  Place,
  Property,
} from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import type { Codes, Grammar, Pattern } from "../engine.js";
import {
  BACK,
  BACK_ONE,
  both,
  center,
  control,
  countOf,
  type Draft,
  exactly,
  forPlayer,
  given,
  type Limitation,
  located,
  one,
  pickOf,
  placesFor,
  type EquipTo,
  type MoveDraft,
  type Noun,
  type PartDraft,
  type PickDraft,
  type Sentence,
  SOFT,
  type SummonDraft,
  self,
  summonedBy,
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
  happened,
  MULCHARMY_ACTIVATIONS,
  hard,
  keptActivation,
  type Some,
  modified,
  MONSTERS,
  conditionProcedure,
  unclassifiedProcedure,
  summonCondition,
  tribute,
  listPatterns,
  continuous,
  needing,
  onCards,
  type Reached,
  type Rule,
  FIELD,
  pointedTo,
  excepting,
  type Excepted,
  moving,
  EXTRA_MONSTER_ZONE,
  FIELD_MONSTERS,
  delayedPlayerMove,
} from "./shared.js";

/** How a Ritual Summon's Tributes' total Level compares with the Ritual Monster's Level, or with a number printed instead (total). */
interface RitualTotal {
  levels: Comparison;
  total?: number;
}

/**
 * Materials that include some that are something more: those, which are what the rest are as well, and the rest, as
 * many fewer as those are.
 */
function including(material: Material, some: Some): Material[] | undefined {
  const { count } = some;
  const all = material.count;
  if (count === "ALL" || all === "ALL" || count.min !== count.max)
    return undefined;
  const least = all.min - count.min;
  const most = all.max === 99 ? 99 : all.max - count.max;
  if (least < 0 || most < 0) return undefined;
  return [
    {
      count,
      role: material.role,
      card: both(material.card, withoutMonster(some.noun.card)),
    },
    ...(most > 0 ? [{ ...material, count: { min: least, max: most } }] : []),
  ];
}

/**
 * "You cannot Special Summon … the turn you activate this effect": a lock that activating the effect before it puts on
 * its player for the rest of the turn, lifted if the activation is negated (an oath: ruling
 * activation-turn-locks-are-oaths; the scripts' EFFECT_FLAG_OATH), and which it can
 * only be activated with if its player hasn't Special Summoned what the lock forbids this turn (the scripts' custom
 * activity counters). What the lock forbids is said of a monster being Summoned, and here of one as it was Summoned:
 * from a place, in a position, by a kind of Summon. Special Summon locks read, and a lock on drawing by card effects
 * (Pot of Prosperity, which its player can't activate after such a draw this turn: the script's flag on EVENT_DRAW);
 * other locks of a turn ("You cannot conduct your Battle Phase") aren't checked against what already happened yet.
 */
function activationTurnLock(locks: Applied[], duringDuel = false): Sentence["rider"] | undefined {
  const summoned: CardFilter[] = [];
  /** What else its player mustn't have done this turn (or duel): drawn by a card effect (Pot of Prosperity), or added from Deck to hand except by drawing (Raise Moon). */
  const done: Condition[] = [];
  const duelFlag = duringDuel ? { duringDuel: true as const } : {};
  for (const lock of locks) {
    if (JSON.stringify(lock.to) !== JSON.stringify({ players: "OWN" })) return undefined;
    if (lock.effect === "CANNOT_DRAW" && JSON.stringify(lock.requires) === JSON.stringify([{ reasons: ["EFFECT"] }])) {
      done.push({ not: { exists: { happened: { events: ["DRAW"], card: { controller: "OWN", reasons: ["EFFECT"] }, ...duelFlag } } } });
      continue;
    }
    if (
      lock.effect === "CANNOT_TO_HAND" &&
      JSON.stringify(lock.cards) === JSON.stringify({ places: ["DECK"] }) &&
      !lock.requires?.length
    ) {
      done.push({
        not: {
          exists: {
            happened: {
              events: ["TO_HAND"],
              card: { reasonPlayer: "OWN", wasIn: ["DECK"], none: [{ reasons: ["DRAW"] }] },
              ...duelFlag,
            },
          },
        },
      });
      continue;
    }
    if (lock.effect !== "CANNOT_SPECIAL_SUMMON") return undefined;
    const { places, ...rest } = lock.cards ?? {};
    // An exception of places ("except from the GY") is where a monster is Summoned from, which isn't followed here yet
    if (rest.none?.some((card) => card.places)) return undefined;
    let card: CardFilter = both(
      { summonedByPlayer: "OWN", ...(places ? { summonedFrom: places } : {}) },
      rest,
    );
    for (const c of lock.requires ?? []) {
      if ("summonType" in c) card = both(card, { summonedBy: c.summonType });
      else if ("not" in c && "summonPosition" in c.not)
        card = both(card, { none: [{ positions: c.not.summonPosition }] });
      else return undefined;
    }
    summoned.push(card);
  }
  return {
    onActivation: [
      {
        ...forPlayer(locks, 1, duringDuel ? [] : ["END_PHASE"]),
        ...(holds("activation-turn-locks-are-oaths")
          ? { oath: true as const }
          : {}),
      },
    ],
    requires: [
      ...summoned.map(
        (card): Condition => ({
          not: { exists: { happened: { events: ["SPSUMMON_SUCCESS"], card, ...duelFlag } } },
        }),
      ),
      ...done,
    ],
  };
}

/**
 * A material of a noun: used as the Tuner when the noun is a Tuner, whatever else it must be ("1 DARK Tuner" is a Tuner
 * that is DARK), and otherwise used as anything.
 */
function materialOf(count: Count, noun: Noun): Material | undefined {
  // A materials line has no prior referent; "with the same Type/name/Attribute" belongs to materialsRelation
  const hasBack = (filter: CardFilter): boolean =>
    Boolean(
      filter.relations?.some((r) => (r.differsFrom as { ref?: string })?.ref === "?back") ||
        filter.none?.some(hasBack),
    );
  if (hasBack(noun.card)) return undefined;
  const card = withoutMonster(noun.card);
  const { types, ...rest } = card;
  return types?.length === 1 && types[0] === "TUNER"
    ? { count, role: "TUNER", card: rest }
    : { count, role: "ANY", card };
}

/** The materials' own cards, as a Summon's conditions name them. */
const MATERIALS: CardRef = { who: "SUMMON_MATERIALS", of: THIS };
/** All the materials are the same in a property: they have 1 of it between them. */
const same = (by: Property): Condition => ({
  compare: {
    value: { countOf: { different: { cards: MATERIALS, by } } },
    is: "EQUAL",
    to: 1,
  },
});
/** All the materials are different in a property: as many of it as there are materials. */
const different = (by: Property): Condition => ({
  compare: {
    value: { countOf: { different: { cards: MATERIALS, by } } },
    is: "EQUAL",
    to: { countOf: { cards: MATERIALS } },
  },
});
/** A material that can't be a Token (\"2+ monsters, except Tokens\"). */
const exceptTokens = (m: Material): Material => ({
  ...m,
  card: both(m.card, { none: [{ types: ["TOKEN"] }] }),
});

/**
 * "the above cards" of a Contact Fusion ("Must first be Special Summoned (from your Extra Deck) by banishing the above
 * cards you control"): the materials its materials line prints, and where they are taken from. The line is a part of
 * its own, so konamiReader gives the procedure the line's materials once the card is read (aboveMaterials).
 */
export interface Above {
  where: Where;
  /** Monsters, so on the field they are in a Monster Zone: a Tribute's (ruling: a-tribute-takes-monsters-from-the-monster-zone). */
  monster: boolean;
  /**
   * The materials line is a Summon of its own too: the text says the card can be Summoned that way as well ("Must be
   * either Fusion Summoned, or Special Summoned by ..."). Otherwise its materials are only this procedure's: a monster
   * that "must first be Special Summoned by shuffling the above cards into the Deck" can't be Fusion Summoned (Konami's
   * FAQ: how the monster is Special Summoned from the Extra Deck; "(You do not use "Polymerization".)").
   */
  lineSummons: boolean;
}
/** A Summon procedure as read, made of the above cards when it is (konamiReader replaces them with the materials). */
export interface AboveDraft extends SummonDraft {
  above?: Above;
}
/**
 * A sentence of words konamiReader puts together with the sentences around it: what the materials line's own Summon is
 * (substitutes: false, a Fusion Summon only with the above materials, which has neither substitutes nor
 * withoutMaterials); that an effect cannot be negated, its own or the one before it (cannotBeNegated); a Gemini
 * monster's reminder, which ends its Normal Monster treatment once it is an Effect Monster (geminiReminder); and what
 * replaces "it"'s destruction, a replacement whose card is the one the sentence before it was about, said with the
 * cause it replaces (itReplaced: its replaces.card is only the cause).
 */
export interface TextSentence extends Sentence {
  substitutes?: false;
  cannotBeNegated?: true;
  geminiReminder?: true;
  itReplaced?: Draft & { replaces: { card: CardFilter; count: Count } };
  effectsChainLimit?: "NONE" | "YOU";
  /** What a Ritual Monster's "You can Ritual Summon this card with ..." names (a Ritual Spell, or an archetype). */
  ritualMentions?: { names?: number[]; archetypes?: number[] };
}
/** The reminder, alone: the Gemini effects after it are sentences of their own. */
const GEMINI_REMINDER: TextSentence = { geminiReminder: true };
/** An Effect Monster by a Gemini monster's Normal Summon on the field (aux.IsDualState). */
export const GEMINI_STATUS: Condition = thisIs({ states: ["GEMINI_STATUS"] });
/**
 * The materials of a procedure made of the above cards: the line's, in the places it takes them from. Its player
 * reveals its own monsters as it uses them, so those can be face-down; the opponent's show nothing face-down (located,
 * as a Tribute's: ruling own-monsters-are-revealed-as-they-are-used).
 */
export function aboveMaterials(
  materials: Material[],
  { where, monster }: Above,
): Material[] {
  const places = placesFor(where.places, monster);
  const side: CardFilter =
    where.side === "BOTH" ? {} : { controller: where.side };
  return materials.map((m) => ({
    ...m,
    card: both(
      { places, ...side },
      located(m.card, places, placesFor(where.faceUp, monster), true),
    ),
  }));
}
/** What a procedure is made by: what it costs, and the above cards when it moves them. */
interface MadeBy {
  cost: MoveDraft[];
  above?: Omit<Above, "lineSummons">;
}
/** Moving the above cards: the move takes the materials as they are used. */
const aboveMove = (
  move: MoveName,
  at: Where,
  rest: Partial<MoveDraft> = {},
): MadeBy => ({
  cost: [{ move, cards: MATERIALS, ...rest }],
  above: {
    where: at,
    monster:
      move === "TRIBUTE" &&
      holds("a-tribute-takes-monsters-from-the-monster-zone"),
  },
});
/** A Summoning condition's procedure (no effect: conditionProcedure), with the above cards it is made of, if any. */
function procedureBy(
  from: Place[],
  made: MadeBy,
  lineSummons: boolean,
  positions?: string[],
): AboveDraft {
  const summon: AboveDraft = conditionProcedure({
    method: "PROCEDURE",
    from,
    cost: made.cost,
    ...(positions ? { positions } : {}),
  });
  return made.above
    ? { ...summon, above: { ...made.above, lineSummons } }
    : summon;
}
/**
 * The two ways a "Must ... be Special Summoned ... by" procedure is made, each with how its sentence ends: by gerunds
 * (its cost), or by moving the above cards, after which a reminder that it is no Fusion Summon can follow.
 */
const MADE_BY: [by: string, end: string, made: (slots: any) => MadeBy][] = [
  ["{c:gerunds}", ".", ({ c }) => ({ cost: c })],
  ["{c:contactFusionCost}", "{r:contactFusionCostEnd}", ({ c }) => c],
];
/** "(from your Extra Deck)", in brackets or not. */
const FROM_PLACES = ["( from your {l:placeList} )", "from your {l:placeList}"];
/** The card the reminder of a Contact Fusion names: "(You do not use "Polymerization".)". */
const POLYMERIZATION = 24094653;

/** The one monster an Xyz Summon of the card's own uses ("1 Rank 4 or lower Xyz Monster"), as a material's filter. */
const oneMaterial = (s: Some): CardFilter | undefined =>
  s.count !== "ALL" && s.count.min === 1 && s.count.max === 1 && !s.upTo
    ? withoutMonster(s.noun.card)
    : undefined;
/** What an Xyz Summon of the card's own is made by: its one material, and what it costs besides ("by discarding 1 Spell"). */
interface AltXyz {
  card: CardFilter;
  cost?: MoveDraft[];
}
/**
 * An Xyz Summon of the card's own by using 1 monster (Rank-Up): no effect, how the card is Xyz Summoned (Konami's FAQ
 * of 57 such cards: 効果として扱いません。このカードをエクシーズ召喚する方法です; ruling:
 * summoning-and-equip-conditions-are-not-effects). "Once per turn" with its name is by name and an oath, as "You can only
 * Special Summon X once per turn this way" (the scripts register a flag on its player, by id, with EFFECT_FLAG_OATH).
 */
function altXyz(
  by: AltXyz,
  requires: Condition[] | undefined,
  once: boolean,
): Sentence {
  return {
    summon: conditionProcedure({
      method: "XYZ",
      from: ["EXTRA"],
      materials: [{ count: one, role: "ANY", card: by.card }],
      ...(by.cost ? { cost: by.cost } : {}),
      ...(requires ? { requires } : {}),
    }),
    ...(once
      ? {
          limitation: {
            of: "SUMMON",
            together: false,
            limit: hard(true),
          } satisfies Limitation,
        }
      : {}),
  };
}
/** During its player's Main Phase 2. */
const MAIN_PHASE_2: Condition[] = [{ turn: "OWN" }, { phase: ["MAIN2"] }];
/** The condition clause's requires, when it says nothing else (its places, when it can be used...). */
const onlyRequires = (c: {
  requires?: Condition[];
}): Condition[] | undefined =>
  c.requires && Object.keys(c).every((key) => key === "requires")
    ? c.requires
    : undefined;

const summonMods = (z: Partial<MoveDraft>): Partial<SummonDraft> | undefined =>
  z.monster || z.player || z.summonType || z.ignoring
    ? undefined
    : {
        ...(z.zones ? { zones: z.zones } : {}),
        ...(z.position ? { positions: z.position } : {}),
      };

/**
 * The MEANING ruling that what a monster's text says it can't be material for ("Cannot be used as Synchro Material,
 * except for the Synchro Summon of a Dragon monster") is no effect (CONDITION).
 */
const MATERIAL_RESTRICTIONS = "material-restrictions-are-not-effects";
/** A material restriction of this card: what it can't be material for (value: those monsters, or every one). */
const materialRestriction = (frame: string, value: CardFilter | 1): Draft => ({
  kind: holds(MATERIAL_RESTRICTIONS) ? "CONDITION" : "CONTINUOUS",
  where: [],
  applies: [{ effect: `CANNOT_BE_${frame}_MATERIAL`, to: "THIS_CARD", value }],
});

/**
 * Links an adjacent self-Special-Summoning monster effect ("When you draw this card: You can reveal it; Special Summon
 * it.") with an immediately following "If Summoned this way:" effect: tags the first effect's self-Special-Summon move
 * with `summonType: ["SELF"]` (YGOPro's SUMMON_VALUE_SELF) and marks the follower's `summonedBy` with the internal
 * `"?self"` placeholder (resolved to `"SELF"` in `finish.ts`) so verified monster self-Summon pairs pass `konamiReader`'s
 * Trap Monster guard without letting unlinked Contact Fusion "Summoned this way" texts through.
 */
function linkSelfSummon(sentences: Sentence[]): Sentence[] {
  const isSelfSummonMove = (m: MoveDraft, selfEvent: boolean): boolean => {
    if (m.move !== "SPECIAL_SUMMON" || m.monster) return false;
    const c = m.cards as { who?: string; ref?: string } | undefined;
    return c?.who === "THIS_CARD" || (selfEvent && c?.ref === "?back-one");
  };
  const hasSummonedBySelf = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some(hasSummonedBySelf);
    const rec = value as Record<string, unknown>;
    if (Array.isArray(rec.summonedBy) && rec.summonedBy.includes("SELF")) return true;
    return Object.values(rec).some(hasSummonedBySelf);
  };
  const markSelf = <T>(value: T): T => {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(markSelf) as T;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === "summonedBy" && Array.isArray(v)
          ? v.map((x) => (x === "SELF" ? "?self" : x))
          : markSelf(v),
      ]),
    ) as T;
  };
  const out = sentences.slice();
  for (let i = 0; i + 1 < out.length; i++) {
    const prev = out[i].effects;
    const next = out[i + 1].effects;
    if (!prev?.length || !next?.length || !next.some(hasSummonedBySelf)) continue;
    const last = prev.at(-1)!;
    const selfEvent = last.eventOf === "SELF";
    if (!last.does?.some((p) => p.moves.some((m) => isSelfSummonMove(m, selfEvent)))) continue;
    out[i] = {
      ...out[i],
      effects: prev.map((e, idx) =>
        idx === prev.length - 1
          ? {
              ...e,
              does: e.does?.map((p) => ({
                ...p,
                moves: p.moves.map((m) =>
                  isSelfSummonMove(m, selfEvent) && !m.summonType
                    ? { ...m, summonType: ["SELF"] }
                    : m,
                ),
              })),
            }
          : e,
      ),
    };
    out[i + 1] = { ...out[i + 1], effects: next.map(markSelf) };
  }
  return out;
}

export const TEXT: Grammar = {
  // ---- a part of a card's text ----
  text: [
    ["{b:textBody}", ({ b }) => linkSelfSummon(b)],
    // A lock before the body that applies to the card's activated effect ("during the Duel you activate this card's effect": Squeeze, the New Moon of Raise Moon)
    [
      "{r:leadingCardEffectRider} {b:textBody}",
      ({ r, b }): Sentence[] | undefined => {
        const linked = linkSelfSummon(b);
        const isActivated = (e: Draft) =>
          !e.applies?.length && e.kind !== "CONTINUOUS" && e.kind !== "CONDITION";
        const activated = linked.flatMap((s) => s.effects ?? []).filter(isActivated);
        if (activated.length < 1) return undefined;
        return linked.map((s) =>
          s.effects
            ? {
                ...s,
                effects: s.effects.map((e) =>
                  isActivated(e)
                    ? {
                        ...e,
                        ...(r.onActivation ? { onActivation: [...(e.onActivation ?? []), ...r.onActivation] } : {}),
                        ...(r.requires ? { requires: [...(e.requires ?? []), ...r.requires] } : {}),
                      }
                    : e,
                ),
              }
            : s,
        );
      },
    ],
    // A lock that applies to all activated effects of this card ("during the Duel you activate either of this card's effects": The Glitter of Raise Moon)
    [
      "{b:textBody} {r:allEffectsRider}",
      ({ b, r }): Sentence[] | undefined => {
        const linked = linkSelfSummon(b);
        const isActivated = (e: Draft) =>
          !e.applies?.length && e.kind !== "CONTINUOUS" && e.kind !== "CONDITION";
        const activated = linked.flatMap((s) => s.effects ?? []).filter(isActivated);
        if (activated.length < 2) return undefined;
        return linked.map((s) =>
          s.effects
            ? {
                ...s,
                effects: s.effects.map((e) =>
                  isActivated(e)
                    ? {
                        ...e,
                        ...(r.onActivation ? { onActivation: [...(e.onActivation ?? []), ...r.onActivation] } : {}),
                        ...(r.requires ? { requires: [...(e.requires ?? []), ...r.requires] } : {}),
                      }
                    : e,
                ),
              }
            : s,
        );
      },
    ],
    // Combined hard OPT + activation lock applying to all activated effects ("You can only use each effect of X once
    // per turn, also you cannot Special Summon the turn you activate either of this card's effects, except FIRE monsters": Markhor)
    [
      "{b:textBody} You can only use {w:limited} of {name} {t:limitFrequency} , also {r:allEffectsRider}",
      ({ b, w, t, r }): Sentence[] | undefined => {
        const linked = linkSelfSummon(b);
        const isActivated = (e: Draft) =>
          !e.applies?.length && e.kind !== "CONTINUOUS" && e.kind !== "CONDITION";
        const activated = linked.flatMap((s) => s.effects ?? []).filter(isActivated);
        if (activated.length < 2) return undefined;
        return [
          ...linked.map((s) =>
            s.effects
              ? {
                  ...s,
                  effects: s.effects.map((e) =>
                    isActivated(e)
                      ? {
                          ...e,
                          ...(r.onActivation ? { onActivation: [...(e.onActivation ?? []), ...r.onActivation] } : {}),
                          ...(r.requires ? { requires: [...(e.requires ?? []), ...r.requires] } : {}),
                        }
                      : e,
                  ),
                }
              : s,
          ),
          { limitation: { ...w, limit: { ...hard(), ...t } } },
        ];
      },
    ],
  ],
  textBody: [
    ["{s:sentence} {rest:textBody}", ({ s, rest }) => [s, ...rest]],
    ["{s:sentence}", ({ s }) => [s]],
    // A bulleted list holds what the words before it say. Its bullets are effects of their own only after "each of the
    // following effects", ending the part. Anywhere else they are a sentence's (its modes, or the effects it applies
    // or grants), so a bullet can't start a sentence.
    [
      "{l:limitation} {b:●effect}",
      ({ l, b }) =>
        (l as Limitation).of === "FOLLOWING"
          ? [
              { limitation: l },
              ...(b as Draft[]).map((e): Sentence => ({ effects: [e] })),
            ]
          : undefined,
    ],
    // A Gemini monster's effects as an Effect Monster: everything after its reminder, each bullet one or more sentences,
    // which only apply once it is Normal Summoned on the field (aux.IsDualState)
    [
      "{g:geminiReminder} {b:●text}",
      ({ b }): Sentence[] => [
        GEMINI_REMINDER,
        ...(b as Sentence[][]).flat().map(
          (s): Sentence =>
            s.effects
              ? {
                  ...s,
                  effects: s.effects.map((e) => ({
                    ...e,
                    requires: [GEMINI_STATUS, ...(e.requires ?? [])],
                  })),
                }
              : s,
        ),
      ],
    ],
    // Vanquish Soul dual-limit sentence ("You can only use each effect of X once per turn, and cannot activate more than 1 in the same Chain."):
    // yields two Limitation sentences: the per-turn limit on each effect, plus a shared per-Chain limit across all effects (alsoLimit).
    [
      "You can only use {w:limited} of {name} {t:limitFrequency} , and cannot activate more than {n:number} in the same Chain .",
      ({ w, t, n }): Sentence[] => {
        const byNameAndOath = holds("once-per-chain-activation-limits-are-by-name-and-oaths");
        return [
          { limitation: { ...w, limit: { ...hard(), ...t } } },
          {
            limitation: {
              ...w,
              together: true,
              limit: {
                ...hard(byNameAndOath),
                shared: byNameAndOath ? "NAME" : "COPY",
                count: n,
                per: "CHAIN",
              },
            },
          },
        ];
      },
    ],
  ],
  sentence: [
    ["{e:effect}", ({ e }): Sentence => ({ effects: [e] })],
    ["{l:limitation}", ({ l }): Sentence => ({ limitation: l })],
    ["{r:rider}", ({ r }): Sentence => ({ rider: r })],
    // Its effect applies even while this card's effects are negated (CANNOT_DISABLE): the effect before it, or this
    // sentence's own ("You cannot Pendulum Summon, except LIGHT monsters (this effect cannot be negated).")
    [
      "{r:cannotBeNegatedRider} .",
      (): TextSentence => ({ cannotBeNegated: true }),
    ],
    // Card-wide activation & effect unnegatability (Gordian Slicer, Super Polymerization, etc.): non-effect CONDITION
    [
      "This card's activation and effect cannot be negated .",
      (): Sentence => ({
        effects: [
          {
            kind: "CONDITION",
            where: [],
            applies: [
              { effect: "CANNOT_INACTIVATE", to: "DUEL", requires: [{ same: [{ who: "CHAIN_LINK_CARD" }, THIS] }] },
              { effect: "CANNOT_DISEFFECT", to: "DUEL", requires: [{ same: [{ who: "CHAIN_LINK_CARD" }, THIS] }] },
              { effect: "CANNOT_DISABLE", to: "THIS_CARD" },
            ],
          },
        ],
      }),
    ],
    [
      "{a:applied} ( {r:cannotBeNegatedRider} ) .",
      ({ a }): TextSentence => ({
        effects: [continuous(a)],
        cannotBeNegated: true,
      }),
    ],
    // "it" is the card the sentence before it was about: the monster this card equips (konamiReader). Like the other
    // replacements of a destruction (effects.ts), what it does instead happens as the destruction would, without a chain,
    // and only "you can" makes it a choice
    ...[
      ["{d:equipFollowup} , you can {r:resolution} instead .", true],
      ["{d:equipFollowup} , {r:resolution} instead .", false],
    ].map(
      ([words, optional]): Pattern => [
        words as string,
        ({ d, r }): TextSentence => ({
          itReplaced: {
            kind: "AUTO",
            events: ["DESTROY_REPLACE"],
            eventOf: "ANY",
            replaces: {
              card: d,
              count: holds("a-replacement-replaces-every-destruction-it-names")
                ? "ALL"
                : one,
            },
            does: optional ? [{ ...r[0], optional: true }, ...r.slice(1)] : r,
          },
        }),
      ],
    ),
    // Non-effect per-turn Summon method limit ("You can only Link Summon "Akashic Magician(s)" once per turn.": CONDITION)
    ...[
      "You can only {f:frame} Summon {name}(s) once per turn .",
      "You can only {f:frame} Summon {name} once per turn .",
    ].map(
      (words): Pattern => [
        words,
        ({ f, name }: { f: string; name: Codes }): Sentence => ({
          effects: [
            {
              kind: "CONDITION",
              events: ["SPSUMMON_SUCCESS"],
              eventOf: "SELF",
              requires: [summonedBy(f)],
              does: [
                {
                  optional: false,
                  moves: [
                    forPlayer([
                      {
                        effect: "CANNOT_SPECIAL_SUMMON",
                        to: { players: "OWN" },
                        cards: { names: name.cards },
                        requires: [{ summonType: [f] }],
                      },
                    ]),
                  ],
                },
              ],
            },
          ],
        }),
      ],
    ),
    // Continuous rule + non-chain negation of those monsters' activated effects (Gorgon of Zilofthonia)
    [
      "{a:pluralSubject} {p:predicates} , also their activated effects are negated .",
      ({ a, p }: { a: Reached; p: Rule[] }): Sentence => {
        const sideFilter: CardFilter =
          typeof a.to === "object" && "places" in a.to
            ? a.to.places.own && !a.to.places.opponent
              ? { controller: "OWN" }
              : !a.to.places.own && a.to.places.opponent
                ? { controller: "OPPONENT" }
                : {}
            : {};
        return {
          effects: [
            continuous(onCards(a, p)),
            {
              kind: "AUTO",
              events: ["CHAIN_SOLVING"],
              eventOf: "ANY",
              does: [{ moves: [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }], optional: false }],
              requires: [
                {
                  chainLink: {
                    types: ["MONSTER"],
                    activated: true,
                    card: both(a.cards ?? {}, sideFilter),
                  },
                },
              ],
            },
          ],
        };
      },
    ],
    // Solemn Strike: "When a monster(s) would be Special Summoned, OR a monster effect is activated: Pay 1500 LP; negate
    // the Summon or activation, and if you do, destroy that card." — two effects, one on EVENT_SPSUMMON and one on EVENT_CHAINING
    [
      "When a monster ( s ) would be Special Summoned , OR {b:chainEvent} : {c:moves} ; negate the Summon or activation , and if you do , destroy that card .",
      ({ b, c }): Sentence => ({
        effects: [
          {
            events: ["SPSUMMON"],
            eventOf: "ANY",
            cost: c,
            does: [
              { moves: [{ move: "NEGATE_SUMMON", cards: { who: "EVENT_CARDS" } }], optional: false },
              { link: "AND_IF_YOU_DO", moves: [{ move: "DESTROY", cards: { who: "EVENT_CARDS" } }], optional: false },
            ],
          },
          {
            events: ["CHAINING"],
            eventOf: "ANY",
            requires: b,
            cost: c,
            does: [
              { moves: [{ move: "NEGATE_ACTIVATION", cards: { who: "CHAIN_LINK" } }], optional: false },
              { link: "AND_IF_YOU_DO", moves: [{ move: "DESTROY", cards: { who: "CHAIN_LINK_CARD" } }], optional: false },
            ],
          },
        ],
      }),
    ],
    // Composite destruction + Extra Deck return replacement (Neos Fusion: c14088859.lua registers EFFECT_DESTROY_REPLACE
    // and EFFECT_SEND_REPLACE as two separate effects from the same sentence)
    [
      "If {s:replacedCards} would be destroyed by {c:destructionCause} , or shuffled into the Extra Deck by its own effect , you can {r:resolution} instead .",
      ({ s, c, r }): Sentence => {
        const does = [{ ...r[0], optional: true }, ...r.slice(1)];
        const eventOf = s.self ? ("SELF" as const) : ("ANY" as const);
        return {
          effects: [
            {
              kind: "AUTO",
              events: ["DESTROY_REPLACE"],
              eventOf,
              replaces: {
                card: both(s.card, c.card),
                count:
                  s.self ||
                  holds("a-replacement-replaces-every-destruction-it-names")
                    ? "ALL"
                    : one,
              },
              does,
            },
            {
              kind: "AUTO",
              events: ["SEND_REPLACE"],
              eventOf,
              replaces: {
                card: both(s.card, { reasons: ["EFFECT"] }),
                to: ["EXTRA"],
                count: "ALL",
              },
              requires: [
                {
                  same: [{ who: "CHAIN_LINK_CARD" }, { who: "REPLACED_CARDS" }],
                },
              ],
              does,
            },
          ],
        };
      },
    ],
    [
      "( This card is always treated as {a:article} {x:archetypes} card . )",
      ({ x }): Sentence => ({ treatedAs: x }),
    ],
    [
      "( This card is always treated as {name} . )",
      ({ name }: { name: Codes }): Sentence | undefined =>
        name.cards.length || name.archetypes.length
          ? { treatedAs: name.archetypes }
          : undefined,
    ],
    // Magical Meltdown: Fusion Summon activation protection + summon-window chain limit (c47679935.lua e2 + e3)
    [
      "The activation of your cards and effects that include an effect that Fusion Summons a Fusion Monster cannot be negated , also your opponent's cards and effects cannot activate when a monster is Fusion Summoned this way .",
      (): Sentence => ({
        effects: [
          continuous([
            {
              effect: "CANNOT_INACTIVATE",
              to: "DUEL",
              requires: [
                { effect: { player: "OWN" } },
                { chainLink: { categories: ["FUSION_SUMMON"] } },
              ],
            },
          ]),
          {
            kind: "AUTO",
            events: ["SPSUMMON_SUCCESS"],
            eventOf: "ANY",
            requires: [
              { eventCards: { count: 1, card: { summonedBy: ["FUSION"], summonedByPlayer: "OWN" } } },
              { chainLink: { categories: ["FUSION_SUMMON"] } },
            ],
            does: [
              {
                moves: [
                  {
                    move: "CHAIN_LIMIT",
                    cards: { who: "EVENT_CARDS" },
                    canRespond: "YOU",
                    until: ["SUMMON"],
                  },
                ],
                optional: false,
              },
            ],
          },
        ],
      }),
    ],
    // Card-wide response lock on all of this card's effect activations (Accesscode Talker, Elemental Saga Doriado):
    // Konami's FAQ classes it as non-effect text (cannot be negated); the scripts call Duel.SetChainLimit in each
    // activated effect's target function, so konamiReader attaches CHAIN_LIMIT to every activated effect's onActivation.
    ...(
      [
        ["Neither player can", "NONE"],
        ["Your opponent cannot", "YOU"],
      ] as const
    ).flatMap(([who, canRespond]) =>
      ["this card's effect activations", "the activation of this card's effects"].map(
        (activations): Pattern => [
          `${who} activate cards or effects in response to ${activations} .`,
          (): TextSentence => ({ effectsChainLimit: canRespond }),
        ],
      ),
    ),
    ["{s:summonText}", ({ s }) => s],
    // Multi-bullet activation where at least one bullet has its own trigger event (Runick Dispelling:
    // bullet 1 triggers on EVENT_TO_HAND, bullet 2 is FREE_CHAIN; each becomes its own ACTIVATE effect).
    // Returns undefined if no bullet has an event, so all-FREE_CHAIN mode lists stay on act.ts's single-effect path.
    [
      "{x:modeChoice} ; {m:●eventOrMode}",
      ({ x, m }): Sentence | undefined => {
        const items = m as {
          event?: { events: string[]; eventOf?: "SELF" | "ANY"; delay?: boolean; requires?: Condition[] };
          parts: PartDraft[];
          targets?: PickDraft[];
        }[];
        if (!items.some((item) => item.event)) return undefined;
        return {
          effects: items.map((item): Draft => ({
            kind: "ACTIVATE",
            ...(item.event
              ? {
                  events: item.event.events,
                  eventOf: item.event.eventOf,
                  delay: item.event.delay,
                  requires: item.event.requires,
                }
              : {}),
            ...(item.targets ? { targets: item.targets } : {}),
            does: [
              ...item.parts,
              ...(x.also ? [{ link: "AND" as const, moves: x.also, optional: false }] : []),
            ],
          })),
        };
      },
    ],
    ["{r:materialRestriction}", ({ r }): Sentence => r],
    ["{r:materialRestrictionAbove}", ({ r }): Sentence => r],
    [
      "This card gains these effects based on the original Attributes of materials used for its Synchro Summon . {g:●attributeGrant}",
      ({ g }): Sentence => ({ effects: g }),
    ],
    [
      "Gains the following effects , based on the Attributes of its attached materials . {g:●xyzAttributeGrant}",
      ({ g }): Sentence => ({ effects: g }),
    ],
    [
      "An Xyz Monster that has this card as material gains this effect . {g:●xmaterialGrant}",
      ({ g }): Sentence => ({ effects: g }),
    ],
    [
      "If {c:condition} , it gains this effect . {g:●effect}",
      ({ c, g }): Sentence | undefined => {
        const req = onlyRequires(c);
        return req ? { effects: (g as Draft[]).map((e) => needing(e, req)) } : undefined;
      },
    ],
    [
      "Gains these effects while in the Extra Monster Zone . {g:●effect}",
      ({ g }): Sentence => ({
        effects: (g as Draft[]).map((e) =>
          needing(e, [{ is: { cards: THIS, filter: EXTRA_MONSTER_ZONE } }]),
        ),
      }),
    ],
    // Trap Monster Summoned "with the following effects" (Egyptian God Slime, Protector of the Sun God):
    // the activation Special Summons this card as a monster, and each bullet is an effect that applies while Summoned this way.
    [
      "Special Summon this card {z:specialSummonMod} as an Effect Monster {s:monsterStats} with the following effects {t:stillTrap} . {g:●effect}",
      ({ z, s, t, g }): Sentence => ({
        effects: [
          {
            kind: "ACTIVATE",
            does: [
              {
                moves: [
                  {
                    move: "SPECIAL_SUMMON",
                    cards: THIS,
                    ...z,
                    monster: { types: ["MONSTER", "EFFECT", ...(s.tuner ? ["TUNER"] : [])] },
                    monsterStats: s.stats,
                    summonType: ["SELF"],
                    stillTrap: t,
                  },
                ],
                optional: false,
              },
            ],
          },
          ...(g as Draft[]).map((e) => needing(e, [thisIs({ summonedBy: ["SELF"] })])),
        ],
      }),
    ],
    ...(
      [
        ["the number of monsters it points to", { card: pointedTo, monster: true }, FIELD("BOTH")],
        [
          "the total number of face-down banished cards",
          { card: { states: ["FACEDOWN"] }, monster: false },
          where("BOTH", ["REMOVED"]),
        ],
        [
          "the number of face-down banished cards",
          { card: { states: ["FACEDOWN"] }, monster: false },
          where("BOTH", ["REMOVED"]),
        ],
      ] as [string, Noun, Where][]
    ).flatMap(
      ([basis, noun, at]): Pattern[] =>
        ["these", ""].map((these): Pattern => [
          `Gains ${these ? `${these} ` : ""}effects based on ${basis} . {g:●countGrant}`,
          ({ g }: { g: { atLeast?: number; exact?: number; effect: Draft }[] }): Sentence => ({
            effects: g.map(({ atLeast, exact, effect }) =>
              needing(effect, [
                atLeast !== undefined
                  ? control(noun, at, atLeast)
                  : { compare: { value: countOf(noun, at), is: "EQUAL", to: exact! } },
              ]),
            ),
          }),
        ]),
    ),
    // Effects gained based on the number of matching cards in places (Angelechy Endgame Problem)
    ...["the following effects", "these effects", "effects"].flatMap((effs) =>
      [" ,", ""].map((comma): Pattern => [
        `This card gains ${effs}${comma} based on the number of {x:cardPhrase} {at:fromOrInPlaces} . {g:●countGrant}`,
        ({ x, at, g }: { x: Noun; at: Where; g: { atLeast?: number; exact?: number; effect: Draft }[] }): Sentence => ({
          effects: g.map(({ atLeast, exact, effect }) =>
            needing(effect, [
              atLeast !== undefined
                ? control(x, at, atLeast)
                : { compare: { value: countOf(x, at), is: "EQUAL", to: exact! } },
            ]),
          ),
        }),
      ]),
    ),
    // Effects gained based on the number of materials used for its Extra Deck Summon (Saryuja Skull Dread)
    [
      "This card gains effects based on the number of materials used for its {f:frame} Summon . {g:●countGrant}",
      ({ f, g }: { f: string; g: { atLeast?: number; exact?: number; effect: Draft }[] }): Sentence => ({
        effects: g.map(({ atLeast, exact, effect }) =>
          needing(effect, [
            summonedBy(f),
            {
              compare: {
                value: { countOf: { cards: MATERIALS } },
                is: atLeast !== undefined ? "AT_LEAST" : "EQUAL",
                to: atLeast ?? exact!,
              },
            },
          ]),
        ),
      }),
    ],
    // A reminder: a card of the archetype can Ritual Summon it (one that says it Ritual Summons it), which the rules allow anyway;
    // what it names is still a mention of that Ritual Spell or archetype in the card's text (listed.mentions / mentionsArchetypes).
    [
      "You can Ritual Summon this card with {s:quantifiedCards} .",
      ({ s }): TextSentence => {
        const names = s.noun.card.names?.filter((n: unknown): n is number => typeof n === "number");
        const archetypes = s.noun.card.archetypes;
        return names?.length || archetypes?.length
          ? { ritualMentions: { ...(names?.length ? { names } : {}), ...(archetypes?.length ? { archetypes } : {}) } }
          : {};
      },
    ],
    [
      "You can Ritual Summon this card with {x:cardName} .",
      ({ x }): TextSentence => ({ ritualMentions: { names: x } }),
    ],
    // A reminder that only one effect that gives a Normal Summon more applies a turn, a rule that holds without it
    ["( You can only gain this effect once per turn . )", (): Sentence => ({})],
    ["Equip only to {e:equippable} .", ({ e }): Sentence => ({ equipTo: e })],
    // What applies to the monster it equips, in the same sentence ("Equip only to a "Shaddoll" monster, and it becomes
    // that Attribute"): "it" is that monster
    [
      "Equip only to {e:equippable} , and {r:itRules} .",
      ({ e, r }): Sentence => ({
        equipTo: e,
        effects: [
          continuous(
            (r as Rule[]).map((rule) => ({ ...rule, to: "EQUIPPED_MONSTER" })),
          ),
        ],
      }),
    ],
    // What activating an Equip Spell declares, with what it can equip (7 Completed's "Activate this card by choosing ATK
    // or DEF; equip only to a Machine monster."): the rules' activation declares it (konamiReader)
    [
      "Activate this card by {d:activationMove} ; equip only to {e:equippable} .",
      ({ d, e }): Sentence => ({
        equipTo: e,
        effects: [{ kind: "ACTIVATE", onActivation: [d] }],
      }),
    ],
    ["{r:itRules} .", ({ r }): Sentence => ({ aboutIt: r })],
    // An activation that keeps its target and only gives it rules: they are rules of this card on that card for as long
    // as this card targets it, not something done as it resolves (Spellbinding Circle's script registers them as
    // EFFECT_TYPE_TARGET effects, apart from the activation)
    [
      "Activate this card by targeting {t:target} ; {k:keptRules} .",
      ({ t, k }): Sentence => ({
        effects: [
          keptActivation(t)!,
          continuous(
            (k as Rule[]).map((rule) => ({ ...rule, to: "CARD_IT_TARGETS" })),
          ),
        ],
      }),
    ],
    // The old Ritual Spell: what it Ritual Summons, then its Tributes (with optional GY banish alternative: Light and Darkness Ritual)
    [
      "{r:ritualOf} . You must also Tribute {t:ritualTributes} .",
      ({ r, t }): Sentence => ({
        effects: [
          {
            does: [
              {
                moves: [
                  take("RITUAL_SUMMON", pickOf(r.count ?? one, r.noun, r.at), {
                    to: { all: { from: t.from, card: t.card } },
                    ...(t.extraMaterials ? { extraMaterials: t.extraMaterials } : {}),
                    levels: t.levels,
                    ...(t.total !== undefined ? { levelTotal: t.total } : {}),
                  }),
                ],
                optional: false,
              },
            ],
          },
        ],
      }),
    ],
    // Ritual Spell shuffling materials into the Deck instead of Tributing (Reinzwurm Conquest)
    [
      "{r:ritualOf} . You must also shuffle {t:ritualShuffle} .",
      ({ r, t }): Sentence => ({
        effects: [
          {
            does: [
              {
                moves: [
                  take("RITUAL_SUMMON", pickOf(r.count ?? one, r.noun, r.at), {
                    to: { all: { from: t.from, card: t.card } },
                    materialMove: "TO_DECK",
                    levels: t.levels,
                    ...(t.total !== undefined ? { levelTotal: t.total } : {}),
                  }),
                ],
                optional: false,
              },
            ],
          },
        ],
      }),
    ],
  ],
  /** What an old Ritual Spell Ritual Summons, and from where (the hand, unless it says): the Ritual Monsters it names, or any of a kind. */
  ritualOf: [
    ["{w:ritualWhich}", ({ w }) => ({ ...w, at: where("OWN", ["HAND"]) })],
    ["{w:ritualWhich} {at:fromOrInPlaces}", ({ w, at }) => ({ ...w, at })],
  ],
  ritualWhich: [
    [
      "This card is used to Ritual Summon {x:cardNames}",
      ({ x }) => ({ noun: { card: { names: x }, monster: true } }),
    ],
    [
      "This card can be used to Ritual Summon {x:cardNames}",
      ({ x }) => ({ noun: { card: { names: x }, monster: true } }),
    ],
    [
      "This card is used to Ritual Summon any {x:cardNoun}",
      ({ x }) => ({ noun: x }),
    ],
    [
      "This card can be used to Ritual Summon any {x:cardNoun}",
      ({ x }) => ({ noun: x }),
    ],
    [
      "This card is used to Ritual Summon any number of {x:cardNoun}",
      ({ x }) => ({ noun: x, count: { min: 1, max: 99 } }),
    ],
    [
      "This card can be used to Ritual Summon any number of {x:cardNoun}",
      ({ x }) => ({ noun: x, count: { min: 1, max: 99 } }),
    ],
  ],
  /**
   * An old Ritual Spell's Tributes: monsters from your hand or field, and how their total Level compares with the Ritual
   * Monster's. Older texts put the places last ("whose total Levels equal 8 or more from the field or your hand"), which
   * RML doesn't read (old texts aren't included: Cheesestrat, 2026-11-16).
   */
  ritualTributes: [
    [
      "{x:cardNoun} {at:fromOrInPlaces} whose total Levels {t:ritualTotal}",
      ({ x, at, t }) => ({ ...tribute(one, x, at), ...t }),
    ],
    [
      "{x:cardNoun} {at:fromOrInPlaces} , whose total Levels {t:ritualTotal}",
      ({ x, at, t }) => ({ ...tribute(one, x, at), ...t }),
    ],
    [
      "{x:cardNoun} {at:fromOrInPlaces} , and / or banish {y:cardNoun} {yat:fromOrInPlaces} , whose total Levels {t:ritualTotal}",
      ({ x, at, y, yat, t }) => {
        const extra = pickOf(one, y, yat);
        return {
          ...tribute(one, x, at),
          extraMaterials: [
            { to: { all: { from: extra.from, card: extra.card } }, materialMove: "BANISH" as const },
          ],
          ...t,
        };
      },
    ],
  ],
  /** Ritual Spell materials shuffled into the Deck ("Insect and/or Dragon monsters from the GY(s) into the Deck whose total Levels ..."). */
  ritualShuffle: [
    [
      "{x:cardNoun} {at:fromOrInPlaces} into the Deck whose total Levels {t:ritualTotal}",
      ({ x, at, t }) => ({ ...pickOf(one, x, at), ...t }),
    ],
    [
      "{x:cardNoun} {at:fromOrInPlaces} into the Deck , whose total Levels {t:ritualTotal}",
      ({ x, at, t }) => ({ ...pickOf(one, x, at), ...t }),
    ],
  ],
  /** How Tributes' total Level compares: with the Ritual Monster's Level, or with a number (an old Ritual Spell prints its original Level). */
  ritualTotal: [
    [
      "equal {n:number} or more",
      ({ n }): RitualTotal => ({ levels: "AT_LEAST", total: n }),
    ],
    [
      "equal exactly {n:number}",
      ({ n }): RitualTotal => ({ levels: "EQUAL", total: n }),
    ],
    [
      "exactly equal {n:number}",
      ({ n }): RitualTotal => ({ levels: "EQUAL", total: n }),
    ],
    ["equal or exceed its Level", (): RitualTotal => ({ levels: "AT_LEAST" })],
    [
      "equal or exceed the Level of the Ritual Monster",
      (): RitualTotal => ({ levels: "AT_LEAST" }),
    ],
    [
      "equal or exceed the total Levels of the Ritual Monsters",
      (): RitualTotal => ({ levels: "AT_LEAST" }),
    ],
    [
      "equal or exceed the Level of the Ritual Monster you Ritual Summon",
      (): RitualTotal => ({ levels: "AT_LEAST" }),
    ],
    [
      "equal the Level of the Ritual Monster you Ritual Summon",
      (): RitualTotal => ({ levels: "EQUAL" }),
    ],
    [
      "exactly equal the Level of the Ritual Monster you Ritual Summon",
      (): RitualTotal => ({ levels: "EQUAL" }),
    ],
  ],
  /** The monsters an Equip Spell can equip. */
  equippable: [
    [
      "{s:quantifiedCardsOr}",
      ({ s }): EquipTo => ({ noun: s.noun, side: "BOTH" }),
    ],
    ["{x:cardNoun}", ({ x }): EquipTo => ({ noun: x, side: "BOTH" })],
    [
      "{x:cardNoun} or {y:cardNoun}",
      ({ x, y }): EquipTo => ({
        noun: { card: { anyOf: [x.card, y.card] }, monster: false },
        side: "BOTH",
      }),
    ],
    [
      "{s:quantifiedCards} you control",
      ({ s }): EquipTo => ({ noun: s.noun, side: "OWN" }),
    ],
    [
      "an opponent's {x:cardNoun}",
      ({ x }): EquipTo => ({ noun: x, side: "OPPONENT" }),
    ],
  ],
  article: [
    ["a", () => true],
    ["an", () => true],
  ],

  // ---- limitations, and words that add to the effect before them ----
  limitation: [
    // "use": it counts once the effect is activated, whatever is negated after; "activate": an oath, which a negated
    // activation gives back (ruling: activate-limits-are-oaths-use-limits-are-not). "once per Chain" is read the same
    // way, by name (ruling: once-per-chain-activation-limits-are-by-name-and-oaths)
    [
      "You can only use {w:limited} of {name} {t:limitFrequency} .",
      ({ w, t }): Limitation => ({ ...w, limit: { ...hard(), ...t } }),
    ],
    [
      "You can only activate {w:limited} of {name} {t:limitFrequency} .",
      ({ w, t }): Limitation => {
        if (t.per === "CHAIN") {
          const byNameAndOath = holds(
            "once-per-chain-activation-limits-are-by-name-and-oaths",
          );
          return {
            ...w,
            limit: {
              ...hard(byNameAndOath),
              shared: byNameAndOath ? "NAME" : "COPY",
              ...t,
            },
          };
        }
        return {
          ...w,
          limit: {
            ...hard(holds("activate-limits-are-oaths-use-limits-are-not")),
            ...t,
          },
        };
      },
    ],
    [
      "You can only use {n:number} {name} effect per turn , and only once that turn .",
      ({ n }): Limitation => ({
        of: "ALL",
        together: true,
        limit: { ...hard(), count: n },
      }),
    ],
    [
      "You can only use {n:number} of {w:limitedAll} of {name} per turn , and only once that turn .",
      ({ n, w }): Limitation => ({
        of: w,
        together: true,
        limit: { ...hard(), count: n },
      }),
    ],
    // The card itself: its activation, not its effects once it is on the field ("You can activate up to 2 "Kewl Tune
    // Synchro" per turn" says the same)
    ...[
      "You can only activate {n:number} {name} {p:limitPeriod} .",
      "You can activate up to {n:number} {name} {p:limitPeriod} .",
    ].map(
      (words): Pattern => [
        words,
        ({ n, p }): Limitation => ({
          of: "ACTIVATION",
          together: true,
          limit: {
            ...hard(holds("activate-limits-are-oaths-use-limits-are-not")),
            count: n,
            per: p,
          },
        }),
      ],
    ),
    [
      "You can only activate {name} once {p:limitPeriod} .",
      ({ p }): Limitation => ({
        of: "ACTIVATION",
        together: true,
        limit: {
          ...hard(holds("activate-limits-are-oaths-use-limits-are-not")),
          per: p,
        },
      }),
    ],
    [
      "You can only Special Summon {name} once per turn this way .",
      (): Limitation => ({ of: "SUMMON", together: false, limit: hard(true) }),
    ],
    [
      "You can only Special Summon {name} once per turn this way , no matter which method you use .",
      (): Limitation => ({ of: "SUMMONS", together: false, limit: hard(true) }),
    ],
    // Every way, as "no matter which method you use" is (SetSPSummonOnce); "(s)": several Summoned at once are one Summon
    ...["You can only Special Summon {name}(s) once per turn .", "You can only Special Summon {name} once per turn ."].map(
      (words): Pattern => [
        words,
        (): Limitation => ({ of: "SUMMONS", together: false, limit: hard(true) }),
      ],
    ),
    // Mind Shuffle: "You cannot activate these effects of "Mind Shuffle" in the same Chain."
    [
      "You cannot activate these effects of {name} in the same Chain .",
      (): Limitation => {
        const byNameAndOath = holds("once-per-chain-activation-limits-are-by-name-and-oaths");
        return {
          of: "ALL",
          together: true,
          limit: {
            ...hard(byNameAndOath),
            shared: byNameAndOath ? "NAME" : "COPY",
            count: 1,
            per: "CHAIN",
          },
        };
      },
    ],
    // Parenthetical hard limit on gaining the previous effect ("(You can only gain the previous effect once per turn.)": Multirole)
    [
      "( You can only gain the previous effect {f:limitFrequency} . )",
      ({ f }): Limitation => ({
        of: "PREVIOUS",
        together: false,
        limit: { ...hard(), ...f },
      }),
    ],
  ],
  /** Which effects of the card's part a limitation names. */
  limited: [
    ...["this effect", "the effect", "the previous effect"].map(
      (words): [string, () => Pick<Limitation, "of" | "together">] => [
        words,
        () => ({ of: "PREVIOUS", together: false }),
      ],
    ),
    ...[
      ["each effect", "ALL"],
      ["each of these effects", "ALL"],
      ["the following effect", "FOLLOWING"],
      ["each of the following effects", "FOLLOWING"],
      ["each of the preceding effects", "PRECEDING"],
      ["each of the previous effects", "PRECEDING"],
    ].map(
      ([words, of]): [string, () => Pick<Limitation, "of" | "together">] => [
        words,
        () => ({ of: of as Limitation["of"], together: false }),
      ],
    ),
  ],
  /** Several effects that share a count. */
  limitedAll: [
    ["these effects", (): Limitation["of"] => "ALL"],
    ["the following effects", (): Limitation["of"] => "FOLLOWING"],
  ],
  /** How often. */
  limitFrequency: [
    ["once {p:limitPeriod}", ({ p }) => ({ count: 1, per: p })],
    ["twice {p:limitPeriod}", ({ p }) => ({ count: 2, per: p })],
    ["thrice {p:limitPeriod}", ({ p }) => ({ count: 3, per: p })],
    ["up to {n:number} times {p:limitPeriod}", ({ n, p }) => ({ count: n, per: p })],
  ],
  limitPeriod: [
    ["per turn", () => "TURN"],
    ["per Duel", () => "DUEL"],
    ["per Chain", () => "CHAIN"],
  ],
  rider: [
    // What applies once the card resolves, as a part of its own: whatever the parts before it did ("also")
    ["{m:afterCardResolves} .", ({ m }): Sentence["rider"] => ({ also: m })],
    // What activating it from the hand costs its player, given as it resolves (the Dominus Traps' "If you activated this
    // card from your hand, you cannot activate the effects of LIGHT, EARTH, and WIND monsters for the rest of this Duel":
    // their scripts apply it in the operation, when the card has STATUS_ACT_FROM_HAND)
    [
      "If you activated this card from your hand , {m:lingeringPlayerMove} .",
      ({ m }): Sentence["rider"] => ({
        also: (m as MoveDraft[]).map((move) => ({
          ...move,
          requires: [...(move.requires ?? []), thisIs({ statuses: ["ACT_FROM_HAND"] })],
        })),
      }),
    ],
    // Nothing, or nothing of the opponent's, can be chained to the effect before it as it is activated (the scripts'
    // Duel.SetChainLimit, in its target function): Super Polymerization, Borreload Dragon
    ...(
      [
        ["Neither player can", "NONE"],
        ["Your opponent cannot", "YOU"],
      ] as const
    ).flatMap(([who, canRespond]) =>
      ["card's", "effect's"].map(
        (whose): Pattern => [
          `${who} activate cards or effects in response to this ${whose} activation .`,
          (): Sentence["rider"] => ({
            onActivation: [{ move: "CHAIN_LIMIT", canRespond, until: ["THIS_CHAIN_LINK"] }],
          }),
        ],
      ),
    ),
    // Passive response-prevention rider (Immortal Phoenix: "Cards and effects cannot be activated in response to this effect's activation.")
    ...["card's", "effect's"].map(
      (whose): Pattern => [
        `Cards and effects cannot be activated in response to this ${whose} activation .`,
        (): Sentence["rider"] => ({
          onActivation: [{ move: "CHAIN_LIMIT", canRespond: "NONE", until: ["THIS_CHAIN_LINK"] }],
        }),
      ],
    ),
    // Subspace Battle: neither player can activate effects of monsters with any of their own revealed monsters' names
    [
      "For the rest of this turn , neither player can activate the effects of monsters with any of their revealed monsters' names .",
      (): Sentence["rider"] => ({
        moves: (["OWN", "OPPONENT"] as const).map((side) =>
          forPlayer([
            {
              effect: "CANNOT_ACTIVATE",
              to: { players: side },
              requires: [
                {
                  effect: {
                    types: ["MONSTER"],
                    card: { names: [{ code: { moved: "REVEAL", by: side } }] },
                  },
                },
              ],
            },
          ]),
        ),
      }),
    ],
    // Forbidden Droplet: opponent cannot respond with cards/effects of the same original type as the cards sent for cost
    [
      "In response to this card's activation , your opponent cannot activate cards , or the effects of cards , with the same original type ( Monster / Spell / Trap ) as the cards sent to the GY to activate this card .",
      (): Sentence["rider"] => ({
        onActivation: [
          {
            move: "CHAIN_LIMIT",
            canRespond: "YOU",
            until: ["THIS_CHAIN_LINK"],
            card: {
              none: [{ relations: [{ property: "ORIGINAL_CARD_TYPE", differsFrom: { moved: "TO_GRAVE" } }] }],
            },
          },
        ],
      }),
    ],
    // W:P Fancy Ball: neither player can activate the effects of a kind of card in response to this effect's activation
    [
      "Neither player can activate the effects of {x:cardPhrase} in response to this effect's activation .",
      ({ x }): Sentence["rider"] => ({
        onActivation: [{ move: "CHAIN_LIMIT", canRespond: "NONE", until: ["THIS_CHAIN_LINK"], card: x.card }],
      }),
    ],
    // The card the effect before it Set can be activated the turn it was Set, whichever card it is: a Trap
    // (EFFECT_TRAP_ACT_IN_SET_TURN) or a Quick-Play Spell (EFFECT_QP_ACT_IN_SET_TURN; Griffoh's "Set 1 Quick-Play Spell
    // or Trap ... It can be activated this turn.")
    [
      "It can be activated this turn .",
      (): Sentence["rider"] => ({
        moves: [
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
      }),
    ],
    // What makes the Ignition Effect before it a Quick Effect
    [
      "This is a Quick Effect if {c:conditionClause} .",
      ({ c }): Sentence["rider"] | undefined =>
        c.requires?.length ? { quickIf: c.requires } : undefined,
    ],
    // What the effect before it gives for the rest of this turn, as it resolves (moves.ts restOfTurnMoves)
    ["{m:restOfTurnMoves} .", ({ m }): Sentence["rider"] => ({ moves: m })],
    // Delayed End Phase rider referring to cards moved by the preceding effect (The Immortal Sun God: "During the End Phase, send the monsters Special Summoned by this effect to the GY.")
    [
      "During the End Phase , {m:moves} .",
      ({ m }): Sentence["rider"] | undefined =>
        JSON.stringify(m).includes('"moved":')
          ? { also: [delayedPlayerMove(m, { event: "PHASE_END", until: ["END_PHASE"] })] }
          : undefined,
    ],
    // Conditional rest-of-turn lock on the last part of the preceding effect (Summon Sorceress)
    [
      "If you Summon from your {l:placeList} this way , {m:lingeringPlayerMove} .",
      ({ m }): Sentence["rider"] => ({ moves: m }),
    ],
    // Rest-of-turn restriction on the monster Special Summoned by any mode of the effect before it (Maliss <C> TB-11)
    [
      "For the rest of this turn , that Summoned monster {p:predicate} and neither player can activate its effects .",
      ({ p }): Sentence["rider"] => ({
        also: [
          {
            move: "GIVE_EFFECT",
            cards: { moved: "SPECIAL_SUMMON" },
            effect: given([
              ...(p as Rule[]).map((rule) => ({ ...rule, to: "THIS_CARD" as const })),
              { effect: "CANNOT_TRIGGER", to: "THIS_CARD" },
            ]),
            until: ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"],
          },
        ],
      }),
    ],
    // Rest-of-turn protection on monsters Synchro/Fusion/Xyz/Link Summoned by the effect before it (Accel Synchro Stardust Dragon)
    [
      "For the rest of this turn , the monsters {f:frame} Summoned by this effect {p:predicates} .",
      ({ f, p }): Sentence["rider"] => ({
        also: [
          {
            move: "GIVE_EFFECT",
            cards: { cards: [{ moved: "SPECIAL_SUMMON" }, { moved: `${f}_SUMMON` as MoveName }] },
            effect: given((p as Rule[]).map((rule) => ({ ...rule, to: "THIS_CARD" as const }))),
            until: ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"],
          },
        ],
      }),
    ],
    // Delayed End Phase trigger that only becomes available if the preceding effect resolved this turn (Stardust Dragon)
    [
      "During the End Phase , if this effect was activated this turn ( and was not negated ) : {a:act}",
      ({ a }): Sentence["rider"] => ({
        also: [
          {
            move: "GIVE_EFFECT",
            cards: THIS,
            effect: {
              ...a,
              kind: "TRIGGER",
              events: ["PHASE_END"],
              eventOf: "ANY",
              where: ["GRAVE"],
              limit: SOFT,
            },
            until: ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"],
          },
        ],
      }),
    ],
    // Delayed End Phase banish of the face-up monsters Special Summoned by the preceding effect (PSY-Framegear Gamma)
    [
      "During the End Phase , banish the face-up monsters Special Summoned by this effect .",
      (): Sentence["rider"] => ({
        also: [
          delayedPlayerMove(
            [
              {
                move: "BANISH",
                cards: {
                  all: {
                    from: FIELD_MONSTERS,
                    card: { among: [{ moved: "SPECIAL_SUMMON" }], positions: ["FACEUP"] },
                  },
                },
              },
            ],
            { event: "PHASE_END", until: ["END_PHASE"] },
          ),
        ],
      }),
    ],
    // What the effect before it Special Summons is Summoned as another kind of Summon
    [
      "( This is treated as {a:article} {f:frame} Summon . )",
      ({ f }): Sentence["rider"] => ({ summonType: [f] }),
    ],
    // What the effect before it Special Summons or places is treated as done by another card's effect (Mask Change II,
    // Form Change, Monster Rebirth, Dark Calling, Test Bear, Sentence of Doom): what checks for that card counts it
    // (ruling: a-summon-treated-as-with-a-card-is-with-it)
    ...["This", "This Special Summon"].flatMap((subject) =>
      ["with", "by the effect of", "with the effect of"].map((by): [string, (s: { x: number[] }) => Sentence["rider"]] => [
        `( ${subject} is treated as a Special Summon ${by} {x:cardName} . )`,
        ({ x }) => ({ asIfBy: { move: "SPECIAL_SUMMON", by: { card: { names: x } } } }),
      ]),
    ),
    [
      "( This is treated as {a:article} {f:frame} Summon with {x:cardName} . )",
      ({ f, x }): Sentence["rider"] => ({ asIfBy: { move: "SPECIAL_SUMMON", by: { card: { names: x } }, summonType: [f] } }),
    ],
    ...["by the effect of {a:article} {y:archetype} monster", "by {a:article} {y:archetype} monster's effect"].map(
      (by): [string, (s: { y: number[] }) => Sentence["rider"]] => [
        `( This is treated as a Special Summon ${by} . )`,
        ({ y }) => ({ asIfBy: { move: "SPECIAL_SUMMON", by: { card: { archetypes: y, types: ["MONSTER"] } } } }),
      ],
    ),
    [
      "( This is treated as being placed by the effect of {x:cardName} . )",
      ({ x }): Sentence["rider"] => ({ asIfBy: { move: "PLACE", by: { card: { names: x } } } }),
    ],
    // Activation/resolution requirement + optional post-Summon restriction rider (Number C101: Silent Honor DARK)
    [
      "{x:cardName} must be in your GY to activate and to resolve this effect .",
      ({ x }): Sentence["rider"] => ({
        requires: [control({ card: { names: x }, monster: false }, where("OWN", ["GRAVE"]))],
      }),
    ],
    [
      "{x:cardName} must be in your GY to activate and to resolve this effect . If this card is Special Summoned this way , it {p:predicates} {u:cardEffectDuration} .",
      ({ x, p, u }): Sentence["rider"] => ({
        requires: [control({ card: { names: x }, monster: false }, where("OWN", ["GRAVE"]))],
        also: [
          {
            move: "GIVE_EFFECT",
            cards: THIS,
            effect: given((p as Rule[]).map((rule) => ({ ...rule, to: "THIS_CARD" as const }))),
            until: u,
          },
        ],
      }),
    ],
    // Whether the Spell or Trap the effect before it Special Summons as a monster is still a Trap too
    ...["Trap", "Trap Card"].flatMap(
      (trap): [string, () => Sentence["rider"]][] => [
        [
          `( This card is also still a ${trap} . )`,
          () => ({ stillTrap: true }),
        ],
        [
          `( This card is NOT treated as a ${trap} . )`,
          () => ({ stillTrap: false }),
        ],
      ],
    ),
    [
      "Your opponent cannot activate cards or effects when that monster is Special Summoned .",
      (): Sentence["rider"] => ({
        moves: [
          {
            move: "CHAIN_LIMIT",
            cards: BACK,
            canRespond: "YOU",
            until: ["SUMMON"],
          },
        ],
      }),
    ],
    // What the cards the effect before it changed to face-down get, those it did change (a monster already face-down
    // wasn't), for as long as they stay so (Enneacraft - Atori.MAR; its script: RESETS_STANDARD)
    [
      "The monsters that were , cannot change their battle positions .",
      (): Sentence["rider"] => ({
        moves: [
          {
            move: "GIVE_EFFECT",
            cards: { moved: "CHANGE_POSITION" },
            effect: given([
              { effect: "CANNOT_CHANGE_POSITION", to: "THIS_CARD" },
            ]),
            until: ["LEAVES_FIELD_OR_FLIPS"],
          },
        ],
      }),
    ],
    // A Special Summon / draw / search lock from its activation on (activationTurnLock), with what it spares before or after the turn/Duel
    ...(
      [
        ["the turn", false],
        ["during the turn", false],
        ["during the Duel", true],
      ] as const
    ).flatMap(([turn, duringDuel]) =>
      ["effect", "card"].flatMap((activated): Pattern[] => {
        const when = `${turn} you activate this ${activated}`;
        const excepted = ({ l, x }: { l: Applied[]; x: Excepted }) => {
          const locks = excepting(l, x);
          return locks && activationTurnLock(locks, duringDuel);
        };
        return [
          [`{l:lock} ${when} .`, ({ l }) => activationTurnLock(l, duringDuel)],
          [`{l:lock} ${when} , {x:lockExcept} .`, excepted],
          [`{l:lock} , {x:lockExcept} , ${when} .`, excepted],
        ];
      }),
    ),
    // Its player can't activate another after it this turn, and can't activate it after two
    [
      "You can only activate 1 other {a:archetype} monster effect , the turn you activate this effect .",
      ({ a }): Sentence["rider"] => ({
        onActivation: [
          forPlayer([
            {
              effect: "CANNOT_ACTIVATE",
              to: { players: "OWN" },
              requires: [
                { effect: { types: ["MONSTER"], card: { archetypes: a } } },
                {
                  compare: {
                    value: MULCHARMY_ACTIVATIONS(a),
                    is: "AT_LEAST",
                    to: 2,
                  },
                },
              ],
            },
          ]),
        ],
        requires: [
          {
            compare: { value: MULCHARMY_ACTIVATIONS(a), is: "AT_MOST", to: 1 },
          },
        ],
      }),
    ],
  ],

  cannotBeNegatedRider: [["This effect cannot be negated", () => true]],
  /** Leading activation lock applying to this card's effect ("during the Duel you activate this card's effect"). */
  leadingCardEffectRider: (
    [
      ["the turn", false],
      ["during the turn", false],
      ["during the Duel", true],
    ] as const
  ).flatMap(([turn, duringDuel]): Pattern[] => {
    const when = `${turn} you activate this card's effect`;
    const excepted = ({ l, x }: { l: Applied[]; x: Excepted }) => {
      const locks = excepting(l, x);
      return locks && activationTurnLock(locks, duringDuel);
    };
    return [
      [`{l:lock} ${when} .`, ({ l }) => activationTurnLock(l, duringDuel)],
      [`{l:lock} ${when} , {x:lockExcept} .`, excepted],
      [`{l:lock} , {x:lockExcept} , ${when} .`, excepted],
    ];
  }),
  /** Activation lock applying to all activated effects of this card ("either of this card's effects"). */
  allEffectsRider: (
    [
      ["the turn", false],
      ["during the turn", false],
      ["during the Duel", true],
    ] as const
  ).flatMap(([turn, duringDuel]): Pattern[] => {
    const when = `${turn} you activate either of this card's effects`;
    const excepted = ({ l, x }: { l: Applied[]; x: Excepted }) => {
      const locks = excepting(l, x);
      return locks && activationTurnLock(locks, duringDuel);
    };
    return [
      [`{l:lock} ${when} .`, ({ l }) => activationTurnLock(l, duringDuel)],
      [`{l:lock} ${when} , {x:lockExcept} .`, excepted],
      [`{l:lock} , {x:lockExcept} , ${when} .`, excepted],
    ];
  }),
  /**
   * A Gemini monster's reminder of what the rules give every Gemini monster: once it is Normal Summoned on the field, it is
   * an Effect Monster with the effects after it.
   */
  geminiReminder: ["this effect", "these effects"].map(
    (effects): Pattern => [
      `While this card is a Normal Monster on the field , you can Normal Summon it to have it become an Effect Monster with ${effects} .`,
      () => true,
    ],
  ),
  /** "If it would be destroyed", and why: the destruction a replacement of "it"'s replaces, as a filter of its cause. */
  equipFollowup: [
    ["If it would be destroyed", (): CardFilter => ({})],
    [
      "If it would be destroyed by battle",
      (): CardFilter => ({ reasons: ["BATTLE"] }),
    ],
    [
      "If it would be destroyed by {c:destructionCause}",
      ({ c }): CardFilter => c.card,
    ],
  ],

  // ---- how the card is Summoned ----
  textSummonWhere: [
    ["( from your {l:placeList} )", ({ l }): Place[] => l.places],
    ["from your {l:placeList}", ({ l }): Place[] => l.places],
  ],
  textSummonMod: [
    ["to your center Main Monster Zone", (): Partial<SummonDraft> => ({ zones: ["CENTER"] })],
    ["{z:specialSummonMods}", ({ z }) => summonMods(z)],
  ],
  summonText: [
    // Unclassified Special Summon procedures: optional condition, place list, optional zone/position mod, optional cost
    ...(
      [
        ["", () => undefined],
        ["If {c:condition} , ", ({ c }: { c: { requires?: Condition[] } }) => onlyRequires(c)],
      ] as const
    ).flatMap(([cond, getReq]) =>
      ["", " {m:textSummonMod}"].flatMap((mod) =>
        ["", " by {g:gerunds}"].map(
          (by): Pattern => [
            `${cond}you can Special Summon this card {l:textSummonWhere}${mod}${by} .`,
            (slots): Sentence | undefined => {
              const requires = getReq(slots);
              if (cond && !requires) return undefined;
              return {
                summon: unclassifiedProcedure({
                  method: "PROCEDURE",
                  from: slots.l,
                  ...(requires ? { requires } : {}),
                  ...(mod ? slots.m : {}),
                  ...(by ? { cost: slots.g } : {}),
                }),
              };
            },
          ],
        ),
      ),
    ),
    [
      "If {c:conditionClause} , you can Tribute Summon this card face-up by Tributing monsters from your {a:place} and / or your opponent's {b:place} .",
      ({ c, a, b }): Sentence => ({
        tributes: conditionProcedure({
          from: { own: a.places, opponent: b.places.map(() => "MZONE") },
          positions: ["FACEUP"],
          requires: c.requires,
        }),
      }),
    ],
    ...["in", "from"].map(
      (prep): Pattern => [
        `You can Tribute Summon this card face-up by Tributing monsters ${prep} your {a:place} and / or your opponent's {b:place} , while {c:conditionClause} .`,
        ({ c, a, b }): Sentence => ({
          tributes: conditionProcedure({
            from: { own: a.places, opponent: b.places.map(() => "MZONE") },
            positions: ["FACEUP"],
            requires: c.requires,
          }),
        }),
      ],
    ),
    // Summon conditions: how it can be Summoned, and how not
    [
      "Cannot be Normal Summoned / Set .",
      (): Sentence => ({ rules: { cannotNormalSummon: true } }),
    ],
    [
      "Cannot be Special Summoned .",
      (): Sentence => ({ effects: [summonCondition([{ never: true }])] }),
    ],
    [
      "Cannot be Special Summoned from the {l:placeList} .",
      ({ l }): Sentence => ({
        effects: [summonCondition([{ not: thisIs({ places: l.places }) }])],
      }),
    ],
    // Summoned its own way: only that way, or that way before any other (which an Extra Deck or Ritual Monster must be anyway)
    [
      "Must be {f:frame} Summoned .",
      ({ f }): Sentence => ({
        effects: [summonCondition([{ summonType: [f] }])],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    [
      "Must first be {f:frame} Summoned .",
      (): Sentence => ({ rules: { mustBeProperlySummoned: true } }),
    ],
    // A procedure it must be Summoned by first, or that or its own kind of Summon first: its other Special Summons
    // need it to have been Summoned properly
    ...MADE_BY.flatMap(([by, end, made]) =>
      FROM_PLACES.flatMap((from) =>
        (
          [
            ["", undefined],
            [" in Defense Position", ["FACEUP_DEFENSE"]],
            [" in Attack Position", ["FACEUP_ATTACK"]],
          ] as [string, string[] | undefined][]
        ).flatMap(([pos, positions]): Pattern[] => [
          [
            `Must first be Special Summoned ${from}${pos} by ${by} ${end}`,
            (slots): Sentence => ({
              summon: procedureBy(slots.l.places, made(slots), false, positions),
              rules: { mustBeProperlySummoned: true },
            }),
          ],
          [
            `Must first be either {f:frame} Summoned , or Special Summoned ${from}${pos} by ${by} ${end}`,
            (slots): Sentence => ({
              summon: procedureBy(slots.l.places, made(slots), true, positions),
              rules: { mustBeProperlySummoned: true },
            }),
          ],
        ]),
      ),
    ),
    // By another card's effect: the effect that Special Summons it is one of that card's, or one whose Summon its own text
    // treats as a Special Summon with that card (Mask Change II's "(This is treated as a Special Summon with "Mask
    // Change".)"), so the condition names only the card (ruling: a-summon-treated-as-with-a-card-is-with-it)
    [
      "Must be Special Summoned by card effect .",
      (): Sentence => ({
        effects: [summonCondition([{ effect: { effectTypes: ["ACTIONS"] } }])],
      }),
    ],
    [
      "Must be Special Summoned by its own effect .",
      (): Sentence => ({
        effects: [summonCondition([{ effect: { otherCards: false } }])],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    // Mandatory N-Tribute Normal Summon (cannot be Normal Set): Egyptian Gods (Ra, Slifer, Obelisk) & Sphere Mode
    [
      "Requires {n:number} Tributes to Normal Summon ( cannot be Normal Set ) .",
      ({ n }): Sentence => ({
        summon: conditionProcedure({
          method: "TRIBUTE",
          from: ["HAND"],
          materials: [{ count: exactly(n), role: "ANY", card: { places: ["MZONE"], controller: "OWN" } }],
          positions: ["FACEUP"],
        }),
        effects: [{ kind: "CONDITION", applies: [{ effect: "CANNOT_MSET", to: "THIS_CARD" }] }],
      }),
    ],
    [
      "Requires {n:number} Tributes from either side of the field to Normal Summon to that side of the field ( cannot be Normal Set ) , then shift control to this card's owner during the End Phase of the next turn .",
      ({ n }): Sentence => ({
        summon: conditionProcedure({
          method: "TRIBUTE",
          from: ["HAND"],
          materials: [{ count: exactly(n), role: "ANY", card: { places: ["MZONE"] } }],
          positions: ["FACEUP"],
          player: "BOTH",
        }),
        effects: [
          { kind: "CONDITION", applies: [{ effect: "CANNOT_MSET", to: "THIS_CARD" }] },
          {
            kind: "AUTO",
            events: ["SUMMON_SUCCESS"],
            eventOf: "SELF",
            does: [
              {
                moves: [
                  delayedPlayerMove(
                    [{ move: "TAKE_CONTROL", cards: THIS, ofOwner: true }],
                    { event: "PHASE_END", until: ["NEXT_TURN_END_PHASE"] },
                  ),
                ],
                optional: false,
              },
            ],
          },
        ],
      }),
    ],
    [
      "This card's Normal Summon cannot be negated .",
      (): Sentence => ({
        effects: [{ kind: "CONDITION", applies: [{ effect: "CANNOT_DISABLE_SUMMON", to: "THIS_CARD" }] }],
      }),
    ],
    [
      "When Normal Summoned , other cards and effects cannot be activated .",
      (): Sentence => ({
        effects: [
          {
            kind: "AUTO",
            events: ["SUMMON_SUCCESS"],
            eventOf: "SELF",
            does: [
              {
                moves: [
                  {
                    move: "CHAIN_LIMIT",
                    cards: THIS,
                    card: { states: ["NOT_SELF"] },
                    canRespond: "NONE",
                    until: ["CHAIN_END"],
                  },
                ],
                optional: false,
              },
            ],
          },
        ],
      }),
    ],
    [
      "Must be Special Summoned with {x:cardName} .",
      ({ x }): Sentence => ({
        effects: [summonCondition([{ effect: { card: { names: x } } }])],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    // First by that card's effect, and any way once it has been Summoned properly (Fossil Warrior Skull Knight's "Must
    // first be Special Summoned with "Fossil Fusion"": aux.FossilFusionLimit, with its revive limit)
    [
      "Must first be Special Summoned with {x:cardName} .",
      ({ x }): Sentence => ({
        effects: [
          summonCondition([{ any: [{ effect: { card: { names: x } } }, thisIs({ statuses: ["PROC_COMPLETE"] })] }]),
        ],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    // Only one face-up: on each player's field, or on the field; of this card, or of the cards that match ("There can only
    // be 1 face-up "Malefic" monster on the field"). Only one can be face-up anyway, so "face-up" says nothing
    [
      "You can only control {n:number} {x:cardNoun} .",
      ({ n, x }): Sentence | undefined =>
        n === 1 ? { only: { side: "OWN", card: x.card } } : undefined,
    ],
    [
      "There can only be {n:number} {x:cardNoun} on the field .",
      ({ n, x }): Sentence | undefined =>
        n === 1 ? { only: { side: "BOTH", card: x.card } } : undefined,
    ],
    // A Tribute Summon of its own, with other Tributes: "face-up" only, so not a Tribute Set; otherwise a Tribute Set
    // too (ruling: a-tribute-set-is-a-tribute-summon)
    ...[
      [
        "You can Tribute Summon this card face-up by Tributing {s:quantifiedCards} .",
        true,
      ],
      [
        "You can Tribute Summon this card by Tributing {s:quantifiedCards} .",
        false,
      ],
    ].map(([words, faceUp]): [string, (slots: any) => Sentence | undefined] => [
      words as string,
      ({ s }) =>
        s.count === "ALL"
          ? undefined
          : {
              summon: conditionProcedure({
                method: "TRIBUTE",
                from: ["HAND"],
                materials: [
                  {
                    count: s.count,
                    role: "ANY",
                    card: withoutMonster(s.noun.card),
                  },
                ],
                ...(faceUp || !holds("a-tribute-set-is-a-tribute-summon")
                  ? { positions: ["FACEUP"] }
                  : {}),
              }),
            },
    ]),
    // A Normal Summon without Tributes, whatever its Level: "Normal Summon", not Set, so face-up only (as Konami's FAQ
    // of these cards says too: セットする事はできません)
    [
      "You can Normal Summon this card without Tributing .",
      (): Sentence => ({
        summon: unclassifiedProcedure({
          method: "NORMAL",
          from: ["HAND"],
          positions: ["FACEUP"],
        }),
      }),
    ],
    [
      "You can Normal Summon this card without Tributing , but its original ATK becomes {n:number} .",
      ({ n }): Sentence => ({
        summon: unclassifiedProcedure({
          method: "NORMAL",
          from: ["HAND"],
          positions: ["FACEUP"],
          cost: [
            {
              move: "GIVE_EFFECT",
              cards: THIS,
              effect: given([{ effect: "SET_BASE_ATTACK", to: "THIS_CARD", value: n }]),
              until: ["LEAVES_FIELD_OR_FLIPS"],
            },
          ],
        }),
      }),
    ],
    [
      "If {c:condition} , you can Normal Summon this card without Tributing .",
      ({ c }): Sentence | undefined =>
        c.requires && Object.keys(c).every((key) => key === "requires")
          ? {
              summon: unclassifiedProcedure({
                method: "NORMAL",
                from: ["HAND"],
                positions: ["FACEUP"],
                requires: c.requires,
              }),
            }
          : undefined,
    ],
    // Its Xyz Summon by using one monster, which can only be one with the highest ATK: comparing ATK, it is face-up (a
    // face-down monster shows none). Its materials become this card's; "If you do" is what Summoning it this way costs.
    ...["", " to this card"].map(
      (to): Pattern => [
        `During the turn , or turn after , your opponent Special Summoned {n:number} or more monsters from the {l:placeList} , you can also {f:frame} Summon this card by using 1 monster you control with the highest ATK ( your choice , if tied ) . ( Transfer its materials${to} . ) If you do , {t:lingeringPlayerMove} .`,
        ({ n, l, f, t }): Sentence => ({
          summon: conditionProcedure({
            method: f,
            from: ["EXTRA"],
            materials: [
              {
                count: one,
                role: "ANY",
                card: {
                  among: [
                    {
                      who: "HIGHEST",
                      of: {
                        all: {
                          from: { own: ["MZONE"] },
                          card: { states: ["FACEUP"] },
                        },
                      },
                      by: "ATTACK",
                    },
                  ],
                },
              },
            ],
            cost: t,
            requires: [
              {
                any: [0, 1].map(
                  (turnsAgo): Condition => ({
                    atLeast: n,
                    of: {
                      cards: happened(
                        ["SPSUMMON_SUCCESS"],
                        { summonedByPlayer: "OPPONENT", summonedFrom: l.places },
                        turnsAgo,
                      ),
                    },
                  }),
                ),
              },
            ],
          }),
        }),
      ],
    ),
    // A procedure it must be Summoned by: nothing else Summons it (a revive limit, and a condition that never holds);
    // or that or its own kind of Summon
    ...MADE_BY.flatMap(([by, end, made]) =>
      FROM_PLACES.flatMap((from): Pattern[] => [
        [
          `Must be Special Summoned ${from} by ${by} ${end}`,
          (slots): Sentence => ({
            summon: procedureBy(slots.l.places, made(slots), false),
            effects: [summonCondition([{ never: true }])],
            rules: { mustBeProperlySummoned: true },
          }),
        ],
        [
          `Must be either {f:frame} Summoned , or Special Summoned ${from} by ${by} ${end}`,
          (slots): Sentence => ({
            summon: procedureBy(slots.l.places, made(slots), true),
            effects: [summonCondition([{ summonType: [slots.f] }])],
            rules: { mustBeProperlySummoned: true },
          }),
        ],
      ]),
    ),
    // Without where from: a Contact Fusion Special Summons the monster from the Extra Deck (Konami's FAQ of these cards:
    // このモンスターをエクストラデッキから特殊召喚する方法・手順です)
    [
      "Must be either {f:frame} Summoned , or Special Summoned by {c:contactFusionCost} {r:contactFusionCostEnd}",
      ({ f, c }): Sentence => ({
        summon: procedureBy(["EXTRA"], c, true),
        effects: [summonCondition([{ summonType: [f] }])],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    // Alternate Extra Deck Special Summon procedure with explicit cost gerunds (Thunder Dragon Titan)
    [
      "Must be either {f:frame} Summoned , or Special Summoned by {c:gerunds} {r:contactFusionCostEnd}",
      ({ f, c }): Sentence => ({
        summon: procedureBy(["EXTRA"], { cost: c }, true),
        effects: [summonCondition([{ summonType: [f] }])],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    // Lava Golem, Steelcage of the Sun God: Contact Fusion to opponent's Main Monster Zone with a post-summon Special Summon limit
    ...FROM_PLACES.map(
      (from): Pattern => [
        `Must be either {f:frame} Summoned , or Special Summoned ${from} to your opponent's Main Monster Zone by {c:contactFusionCost} , but if you Special Summon this card with the second method , you can only Special Summon once for the rest of this turn .`,
        ({ f, l, c }): Sentence => {
          const base = procedureBy(l.places, c, true);
          return {
            summon: {
              ...base,
              player: "OPPONENT",
              zones: ["MZONE"],
              cost: [
                ...(base.cost ?? []),
                forPlayer([{ effect: "LEFT_SPSUMMON_COUNT", to: { players: "OWN" }, value: 1 }]),
              ],
            },
            effects: [summonCondition([{ summonType: [f] }])],
            rules: { mustBeProperlySummoned: true },
          };
        },
      ],
    ),
    // Alternate Extra Deck Special Summon procedure gated by a hand-activation this turn (Thunder Dragon Colossus)
    [
      "Must be either {f:frame} Summoned , or Special Summoned during the turn {a:article} {r:race} monster's effect was activated in the hand , by {c:gerunds} {end:contactFusionCostEnd}",
      ({ f, r, c }): Sentence => ({
        summon: {
          ...procedureBy(["EXTRA"], { cost: c }, true),
          requires: [
            {
              compare: {
                value: { activations: { player: "BOTH", types: ["MONSTER"], from: ["HAND"], card: { races: [r] } } },
                is: "AT_LEAST",
                to: 1,
              },
            },
          ],
        },
        effects: [summonCondition([{ summonType: [f] }])],
        rules: { mustBeProperlySummoned: true },
      }),
    ],
    // Alternate Extra Deck Special Summon procedure gated by a Spell activation this turn (Dark Magician of Destruction)
    ...FROM_PLACES.map(
      (from): Pattern => [
        `Must be either {f:frame} Summoned , or Special Summoned ${from} during the turn a Spell Card or effect is activated , by {c:gerunds} .`,
        ({ f, l, c }): Sentence => ({
          summon: {
            ...procedureBy(l.places, { cost: c }, true),
            requires: [
              {
                compare: {
                  value: { activations: { player: "BOTH", types: ["SPELL"] } },
                  is: "AT_LEAST",
                  to: 1,
                },
              },
            ],
          },
          effects: [summonCondition([{ summonType: [f] }])],
          rules: { mustBeProperlySummoned: true },
        }),
      ],
    ),
    // An Xyz Summon of its own by using 1 monster (Rank-Up)
    ["{s:altXyzSummon}", ({ s }) => s],
    [
      "For this card's Synchro Summon , you can treat {n:number} {x:cardNoun} you control as a Tuner .",
      ({ x }): Sentence => ({ tuner: withoutMonster(x.card) }),
    ],
    [
      "For this card's Synchro Summon , you can treat {n:number} {x:cardNoun} you control as a Level {l:number} Tuner .",
      ({ x, l }): Sentence => ({
        tuner: withoutMonster(x.card),
        effects: [
          {
            ...continuous(
              [
                {
                  effect: "SYNCHRO_LEVEL_EX",
                  to: { places: { own: ["MZONE"] } },
                  cards: withoutMonster(x.card),
                  value: l,
                },
              ],
              { where: ["EXTRA"] },
            ),
            kind: "CONDITION",
          },
        ],
      }),
    ],
    [
      "For this card's Synchro Summon , you can treat {n:number} {x:cardNoun} in your center Main Monster Zone as a Tuner .",
      ({ x }): Sentence => ({ tuner: both(withoutMonster(x.card), center()) }),
    ],
  ],
  gerunds: listPatterns("gerund", (g: MoveDraft[][]) => g.flat(), {
    conjunctions: ["and"],
  }),
  gerund: [
    [
      "discarding {s:quantifiedCards}",
      ({ s }) => [
        take("DISCARD", pickOf(s.count, s.noun, where("OWN", ["HAND"]))),
      ],
    ],
    ["discarding this card", () => [self("DISCARD", { where: ["HAND"] })]],
    ["Tributing {p:tributes}", ({ p }) => [take("TRIBUTE", p)]],
    [
      "Tributing {p:multiTarget}",
      ({ p }) => {
        const mzone = (ps?: Place[]) =>
          ps && holds("a-tribute-takes-monsters-from-the-monster-zone")
            ? ps.map((pl) => (pl === "ONFIELD" ? "MZONE" : pl))
            : ps;
        return [
          take("TRIBUTE", {
            ...p,
            pick: "CHOSEN",
            from: {
              ...(p.from.own ? { own: mzone(p.from.own) } : {}),
              ...(p.from.opponent ? { opponent: mzone(p.from.opponent) } : {}),
            },
          }),
        ];
      },
    ],
    [
      "paying {n:number} LP",
      ({ n }): MoveDraft[] => [{ move: "PAY_LP", amount: n, player: "OWN" }],
    ],
    [
      "paying half your LP",
      (): MoveDraft[] => [
        {
          move: "PAY_LP",
          amount: { divide: [{ lifePoints: "OWN" }, 2], round: "DOWN" },
          player: "OWN",
        },
      ],
    ],
    ["banishing {m:moved}", ({ m }) => [moving("BANISH", m)]],
    ["banishing {m:moved} as material", ({ m }) => [moving("BANISH", m)]],
    ["banishing ( face-down ) {m:moved}", ({ m }) => [moving("BANISH", m, { position: ["FACEDOWN"] })]],
    ["banishing {m:moved} ( face-down )", ({ m }) => [moving("BANISH", m, { position: ["FACEDOWN"] })]],
    ["banishing {p:multiTarget}", ({ p }) => [take("BANISH", { ...p, pick: "CHOSEN" })]],
    ["sending {m:moved} to the GY", ({ m }) => [moving("TO_GRAVE", m)]],
    ...["into the Deck", "into the Deck / Extra Deck"].map(
      (words): Pattern => [
        `shuffling {m:moved} ${words}`,
        ({ m }) => [moving("TO_DECK", m, { deckPlace: ["DECKSHUFFLE"] })],
      ],
    ),
    [
      "placing {m:moved} on the bottom of the Deck",
      ({ m }) => [moving("TO_DECK", m, { deckPlace: ["DECKBOT"] })],
    ],
    [
      "placing {m:moved} on the top of the Deck",
      ({ m }) => [moving("TO_DECK", m, { deckPlace: ["DECKTOP"] })],
    ],
    ...["to the hand", "to the hand / Extra Deck"].map(
      (words): Pattern => [
        `returning {m:moved} ${words}`,
        ({ m }) => [moving("TO_HAND", m)],
      ],
    ),
    // "returning 3 monsters (1 Fusion, 1 Synchro, and 1 Xyz) ...": one of each among them
    [
      "returning {s:quantifiedCards} ( 1 {a:frame} , 1 {b:frame} , and 1 {c:frame} ) {at:fromOrInPlaces} to the Extra Deck",
      ({ s, a, b, c, at }) => [
        take("TO_DECK", {
          ...pickOf(s.count, s.noun, at),
          pickRequires: [a, b, c].map(
            (type): Condition => ({
              atLeast: 1,
              of: { among: { cards: THIS_PICK, card: { types: [type] } } },
            }),
          ),
        }),
      ],
    ],
    ["revealing {r:revealed}", ({ r }) => r],
    [
      "detaching {n:number} {w:xyzMaterial} from this card",
      ({ n }) => [
        take("DETACH", {
          pick: "CHOSEN",
          count: exactly(n),
          from: { own: ["OVERLAY"] },
          card: { among: [{ who: "MATERIALS_OF", of: THIS }] },
        }),
      ],
    ],
  ],

  /** Moving the above cards, a Contact Fusion's materials ("banishing the above cards you control"), and where from. */
  contactFusionCost: [
    [
      "banishing the above cards {at:contactFusionCostPlaces}",
      ({ at }) => aboveMove("BANISH", at),
    ],
    ...["the above cards", "the correct Fusion Material Monster Cards"].map(
      (cards): Pattern => [
        `sending ${cards} {at:contactFusionCostPlaces} to the GY`,
        ({ at }) => aboveMove("TO_GRAVE", at),
      ],
    ),
    // Into the Deck: an Extra Deck monster goes to the Extra Deck, so "the Deck/Extra Deck" says the same
    ...["into the Deck", "into the Deck / Extra Deck"].map(
      (words): Pattern => [
        `shuffling the above cards {at:contactFusionCostPlaces} ${words}`,
        ({ at }) => aboveMove("TO_DECK", at, { deckPlace: ["DECKSHUFFLE"] }),
      ],
    ),
    [
      "Tributing the above cards {at:contactFusionCostPlaces}",
      ({ at }) => aboveMove("TRIBUTE", at),
    ],
  ],
  contactFusionCostPlaces: [
    ["{at:fromOrInPlaces}", ({ at }): Where => at],
    [
      "you control and / or from your GY",
      (): Where => where("OWN", ["ONFIELD", "GRAVE"]),
    ],
    ["from either field", (): Where => FIELD("BOTH")],
    ["from any Monster Zones", (): Where => where("BOTH", ["MZONE"])],
  ],
  /** The end of a Contact Fusion's sentence, and the reminder that it is no Fusion Summon, which the rules say anyway. */
  contactFusionCostEnd: [
    [".", () => true],
    ...[
      ". ( You do not use {p:cardName} . )",
      "( in which case you do not use {p:cardName} ) .",
    ].map(
      (words): Pattern => [
        words,
        ({ p }) => (p as number[]).includes(POLYMERIZATION) || undefined,
      ],
    ),
  ],

  // ---- an Xyz Summon of the card's own by using 1 monster (Rank-Up) ----
  altXyzSummon: [
    [
      "You can also Xyz Summon {t:altXyzSummonSelf} by {b:altXyzSummonBy} {e:altXyzSummonEnd}",
      ({ b }) => altXyz(b, undefined, false),
    ],
    [
      "If {c:condition} , you can also Xyz Summon {t:altXyzSummonSelf} by {b:altXyzSummonBy} {e:altXyzSummonEnd}",
      ({ c, b }) => {
        const requires = onlyRequires(c);
        return requires && altXyz(b, requires, false);
      },
    ],
    // Only during its player's Main Phase 2
    [
      "During your Main Phase 2 , you can also Xyz Summon {t:altXyzSummonSelf} by {b:altXyzSummonBy} {e:altXyzSummonEnd}",
      ({ b }) => altXyz(b, MAIN_PHASE_2, false),
    ],
    // Once per turn, by the name it gives
    [
      "Once per turn , you can also Xyz Summon {name} by {b:altXyzSummonBy} {e:altXyzSummonEnd}",
      ({ b }) => altXyz(b, undefined, true),
    ],
    [
      "Once per turn , during your Main Phase 2 , you can also Xyz Summon {name} by {b:altXyzSummonBy} {e:altXyzSummonEnd}",
      ({ b }) => altXyz(b, MAIN_PHASE_2, true),
    ],
    [
      "Once per turn , if {c:condition} , you can also Xyz Summon {name} by {b:altXyzSummonBy} {e:altXyzSummonEnd}",
      ({ c, b }) => {
        const requires = onlyRequires(c);
        return requires && altXyz(b, requires, true);
      },
    ],
  ],
  /** This card, or its name (as "You can only Special Summon {name} once per turn this way" reads it). */
  altXyzSummonSelf: [
    ["this card", () => true],
    ["{name}", () => true],
  ],
  /** By using 1 monster, after what else it costs ("by discarding 1 Spell, and using ..."). */
  altXyzSummonBy: [
    ["using {m:altXyzSummonMaterial}", ({ m }): AltXyz => ({ card: m })],
    ...["and", ", and", ", then"].map(
      (words): Pattern => [
        `{g:gerund} ${words} using {m:altXyzSummonMaterial}`,
        ({ g, m }): AltXyz => ({ card: m, cost: g }),
      ],
    ),
  ],
  /** The one monster it uses, which its player controls, and how it is named as the material. */
  altXyzSummonMaterial: ["", " as material", " as the material"].flatMap(
    (as): Pattern[] => [
      [`{s:altXyzSummonOne} you control${as}`, ({ s }): CardFilter => s],
      [
        `{s:altXyzSummonOne} you control {m:altXyzSummonPostMod}${as}`,
        ({ s, m }): CardFilter => both(s, m),
      ],
      [`{x:cardName} you control${as}`, ({ x }): CardFilter => ({ names: x })],
      ...[", except", ", other than"].map(
        (except): Pattern => [
          `{s:altXyzSummonOne} you control${as} ${except} {x:cardName}`,
          ({ s, x }): CardFilter => both(s, { none: [{ names: x }] }),
        ],
      ),
    ],
  ),
  /**
   * One monster, as a material's filter: "1 "Zoodiac" monster", or one of a Rank ("a Rank 4 or lower Xyz Monster"). The
   * Rank is read here until the card nouns read it (cards.ts), where it belongs.
   */
  altXyzSummonOne: [
    ["{s:quantifiedCards}", ({ s }) => oneMaterial(s)],
    [
      "{a:quantifiedCards} or {b:quantifiedCards}",
      ({ a, b }): CardFilter | undefined => {
        const fa = oneMaterial(a);
        const fb = oneMaterial(b);
        return fa && fb ? { anyOf: [fa, fb] } : undefined;
      },
    ],
  ],
  /** What the monster it uses is, said after "you control". */
  altXyzSummonPostMod: [
    ["{m:cardPostMods}", ({ m }): CardFilter => m],
    [
      "with {n:number} or more materials",
      ({ n }): CardFilter => ({ numbers: { MATERIALS: { min: n } } }),
    ],
    [
      "that has no material",
      (): CardFilter => ({ numbers: { MATERIALS: { max: 0 } } }),
    ],
    // Another name than this card's (Konami's FAQ of Zoodiac Drident: 同名カード以外の)
    [
      "with a different name",
      (): CardFilter => ({
        relations: [{ property: "NAME", differsFrom: THIS }],
      }),
    ],
  ],
  /**
   * The end of its sentence, and the reminder that the monster's materials become this card's, which the rules say
   * anyway: an Xyz Monster used as an Xyz Material passes its own on.
   */
  altXyzSummonEnd: [
    [".", () => true],
    [". ( Transfer its materials to this card . )", () => true],
    [". ( Transfer its materials . )", () => true],
    ["( transfer its materials ) .", () => true],
    ["( transfer its materials to this card ) .", () => true],
  ],

  // ---- what this card can't be material for (no effect: material-restrictions-are-not-effects) ----
  materialRestriction: [
    ...["Cannot be used as", "This card cannot be used as"].flatMap(
      (words): Pattern[] => [
        [
          `${words} {f:materialRestrictionOf} .`,
          ({ f }): Sentence => ({ effects: [materialRestriction(f, 1)] }),
        ],
        ...["except for the", "except the"].map(
          (except): Pattern => [
            `${words} {f:materialRestrictionOf} , ${except} {g:frame} Summon of {s:quantifiedCards} .`,
            ({ f, g, s }): Sentence | undefined =>
              f === g && s.count !== "ALL"
                ? {
                    effects: [
                      materialRestriction(f, {
                        none: [withoutMonster(s.noun.card)],
                      }),
                    ],
                  }
                : undefined,
          ],
        ),
      ],
    ),
  ],
  /** The kind of Summon it can't be material for. */
  materialRestrictionOf: [
    "{f:frame} Material",
    "a {f:frame} Material",
    "an {f:frame} Material",
    "{f:frame} Material Monster",
    "a {f:frame} Material Monster",
    "material for a {f:frame} Summon",
    "material for an {f:frame} Summon",
  ].map((words): Pattern => [words, ({ f }): string => f]),
  /**
   * "A Fusion Summon of this card can only be done with the above Fusion Materials": no Fusion Substitute stands in for
   * one (Konami's FAQ of these cards: no effect, and "King of the Swamp" and the like can't be used), and no effect
   * Fusion Summons it with no materials (Q&A 18666: "Instant Fusion" can't), so its materials line's Fusion Summon has
   * neither substitutes nor withoutMaterials (konamiReader). So does "Must (first) be Fusion Summoned with the above
   * Fusion Materials" (Q&A 14263: Gem-Knight Lady Lapis Lazuli can't be Fusion Summoned with "King of the Swamp"; Q&A
   * 18666: nor by "Instant Fusion"), which is a Summoning condition as well, as "Must (first) be Fusion Summoned" alone is.
   */
  materialRestrictionAbove: [
    ...["this card", "this monster"].flatMap((card) =>
      ["done", "conducted"].flatMap((done) =>
        ["materials", "Fusion Materials", "Fusion Material Monsters"].map(
          (words): Pattern => [
            `A Fusion Summon of ${card} can only be ${done} with the above ${words} .`,
            (): TextSentence => ({ substitutes: false }),
          ],
        ),
      ),
    ),
    [
      "Must first be Fusion Summoned with the above Fusion Materials .",
      (): TextSentence => ({
        rules: { mustBeProperlySummoned: true },
        substitutes: false,
      }),
    ],
    [
      "Must be Fusion Summoned with the above Fusion Materials .",
      (): TextSentence => ({
        effects: [summonCondition([{ summonType: ["FUSION"] }])],
        rules: { mustBeProperlySummoned: true },
        substitutes: false,
      }),
    ],
  ],

  // ---- materials ----
  /** A materials line: its materials, and what they must be together. */
  materialsLine: [
    ["{m:materials}", ({ m }): Sentence => ({ materials: m })],
    // What they must be together: the same or different Types, Attributes, Levels, Ranks or names
    [
      "{m:material} {r:materialsRelation}",
      ({ m, r }): Sentence => ({ materials: [m], materialsRequire: r }),
    ],
    // Parenthetical Monster Type list after relation ("2 monsters with different Types (Fiend, Illusion, or Spellcaster)": Nightmare-Eyes Restrict)
    [
      "{m:material} {r:materialsRelation} ( {races:races} )",
      ({ m, r, races }): Sentence => ({
        materials: [{ ...m, card: both(m.card, { races }) }],
        materialsRequire: r,
      }),
    ],
    // Parenthetical frame breakdown ("2 Level 6 or higher monsters (1 Fusion + 1 Synchro)": Saint Azamina)
    [
      "{m:material} ( {a:number} {fa:frame} + {b:number} {fb:frame} )",
      ({ m, a, fa, b, fb }): Sentence | undefined =>
        m.count !== "ALL" && m.count.min === a + b && m.count.max === a + b
          ? {
              materials: [
                { count: exactly(a), role: m.role, card: both(m.card, { types: [fa] }) },
                { count: exactly(b), role: m.role, card: both(m.card, { types: [fb] }) },
              ],
            }
          : undefined,
    ],
    ...["Tokens", "a Token"].map(
      (words): [string, (slots: any) => Sentence] => [
        `{m:material} {r:materialsRelation} , except ${words}`,
        ({ m, r }) => ({ materials: [exceptTokens(m)], materialsRequire: r }),
      ],
    ),
  ],
  /** How materials compare with each other, as the conditions on the Summon's materials. */
  materialsRelation: [
    ["with the same {p:sameProperty}", ({ p }): Condition[] => [same(p)]],
    [
      "with different {p:differentProperty}",
      ({ p }): Condition[] => [different(p)],
    ],
    [
      "with the same {a:sameProperty} but different {b:differentProperty}",
      ({ a, b }): Condition[] => [same(a), different(b)],
    ],
    [
      "with the same {a:sameProperty} and {b:sameProperty}",
      ({ a, b }): Condition[] => [same(a), same(b)],
    ],
    [
      "with the same {a:sameProperty} and {b:sameProperty} , but different {c:differentProperty}",
      ({ a, b, c }): Condition[] => [same(a), same(b), different(c)],
    ],
    [
      "with different {a:differentProperty} and {b:differentProperty}",
      ({ a, b }): Condition[] => [different(a), different(b)],
    ],
    [
      "with different {a:differentProperty} and different {b:differentProperty}",
      ({ a, b }): Condition[] => [different(a), different(b)],
    ],
    [
      "with the same {a:sameProperty} or {b:sameProperty}",
      ({ a, b }): Condition[] => [{ any: [same(a), same(b)] }],
    ],
  ],
  /** What materials are the same in, in the singular, and different in, in the plural. */
  sameProperty: [
    ["name", (): Property => "NAME"],
    ["Attribute", (): Property => "ATTRIBUTE"],
    ["Type", (): Property => "RACE"],
    ["Level", (): Property => "LEVEL"],
    ["Rank", (): Property => "RANK"],
  ],
  differentProperty: [
    ["names", (): Property => "NAME"],
    ["Attributes", (): Property => "ATTRIBUTE"],
    ["Types", (): Property => "RACE"],
    ["Levels", (): Property => "LEVEL"],
    ["Ranks", (): Property => "RANK"],
  ],
  materials: [
    ["{a:material}", ({ a }) => [a]],
    ["{a:material} + {rest:materials}", ({ a, rest }) => [a, ...rest]],
    // Some of them are something more (\"2+ monsters, including a Fiend monster\", \"2 Beast-Warrior monsters, including
    // a WIND \"Ancient Warriors\" monster\")
    [
      "{m:material} , including {s:quantifiedCards}",
      ({ m, s }) => including(m, s),
    ],
    [
      "{m:material} including {s:quantifiedCards}",
      ({ m, s }) => including(m, s),
    ],
    ...["Tokens", "a Token"].map(
      (words): [string, (slots: any) => Material[]] => [
        `{m:material} , except ${words}`,
        ({ m }) => [exceptTokens(m)],
      ],
    ),
  ],
  material: [
    // A Tuner of some kind ("1 Tuner", "1+ Tuners", "1 DARK Tuner", "1 WIND Machine Tuner") is used as the Tuner
    [
      "{n:number} {x:cardPhrase}",
      ({ n, x }): Material | undefined => materialOf(exactly(n), x),
    ],
    [
      "{n:number} {x:cardPhrase} {z:monsterZoneFilter}",
      ({ n, x, z }): Material | undefined => {
        const m = materialOf(exactly(n), x);
        return m && { ...m, card: both(m.card, z) };
      },
    ],
    [
      "{n:number} + {x:cardPhrase}",
      ({ n, x }): Material | undefined => materialOf({ min: n, max: 99 }, x),
    ],
    // Where a material must be, on whose side (Fossil Fusion's monsters: "1 Rock monster in your GY + 1 Level 4 or lower
    // monster in your opponent's GY"; Chimeratech Megafleet Dragon's "1+ monsters in the Extra Monster Zone"). A monster
    // "on the field" is one in a Monster Zone, face-up if it says so (Favorite HERO Shining Flare Wingman's "1 face-up
    // monster on the field": c:IsFaceup() and c:IsLocation(LOCATION_MZONE))
    [
      "{n:number} {x:cardPhrase} {at:fromOrInPlaces}",
      ({ n, x, at }: { n: number; x: Noun; at: Where }): Material | undefined => {
        if (at.card || at.faceUp.length) return undefined;
        const onField = at.places.length === 1 && at.places[0] === "ONFIELD";
        if (onField ? !x.monster : at.places.includes("ONFIELD") || x.faceUp) return undefined;
        const m = materialOf(exactly(n), x);
        return m && {
          ...m,
          card: both(m.card, {
            places: onField ? ["MZONE"] : at.places,
            ...(at.side === "BOTH" ? {} : { controller: at.side }),
            ...(x.faceUp ? { states: ["FACEUP"] } : {}),
          }),
        };
      },
    ],
    [
      "{n:number} + {x:cardPhrase} {z:monsterZoneFilter}",
      ({ n, x, z }): Material | undefined => {
        const m = materialOf({ min: n, max: 99 }, x);
        return m && { ...m, card: both(m.card, z) };
      },
    ],
    [
      "{x:cardNames}",
      ({ x }): Material => ({ count: one, role: "ANY", card: { names: x } }),
    ],
  ],
};
