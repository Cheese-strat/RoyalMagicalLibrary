/** Effects, and what comes before the colon: when they can be used (events, conditions, phases). */
import type {
  Applied,
  CardFilter,
  CardRef,
  Comparison,
  Condition,
  Count,
  MoveName,
  Place,
  Replacement,
} from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import { type Grammar, NoReading, type Pattern } from "../engine.js";
import {
  backTo,
  BATTLE_PHASE,
  both,
  center,
  control,
  countOf,
  type Draft,
  type Noun,
  located,
  MAIN_PHASE,
  materialsInclude,
  NOT_DAMAGE_STEP,
  one,
  OPPONENT_ACTIVATED,
  type PartDraft,
  placesFor,
  reveals,
  self,
  SOFT,
  summonedBy,
  THIS,
  thisIs,
  withoutMonster,
} from "../phrases.js";
import {
  type Fragment,
  type Some,
  where,
  FIELD,
  merge,
  requires,
  continuous,
  happened,
  hasMaterial,
  listPatterns,
  commaTailPatterns,
} from "./shared.js";

/** What an event happened to: this card, or any card that matches. */
interface Subject {
  self: boolean;
  card: CardFilter;
  /** Its words say it is a monster ("this Fusion Summoned card"): the field it was on is a Monster Zone. */
  monster?: boolean;
  /** "you control", "an opponent's": whose field it is, or was, on. */
  side?: "OWN" | "OPPONENT";
  /** The card this card keeps targeting ("that monster", after "Activate this card by targeting"): CARD_IT_TARGETS. */
  kept?: true;
}
/** What happened, one event each: what the card is or was once it happened, and what else the event needs. */
type Happening = {
  event: string;
  card?: CardFilter;
  /** What it must not have been ("sent to the GY, except from the field"). */
  unless?: CardFilter;
  requires?: Condition[];
  /** It left where it was: "you control" is whose field it was on. */
  leaves?: boolean;
  /** Only monsters can (a Summon, an attack): "monster" says nothing. */
  monsters?: boolean;
  /** The card the event names, when not its cards: the attacker of an attack declaration. */
  actor?: "ATTACKER";
  /** Said only of this card ("destroys an opponent's monster by battle": the monster it battled). */
  ownOnly?: boolean;
  /** It happens in the Damage Step, where an effect on it can be activated. */
  damageStep?: boolean;
}[];

/** Why a card was destroyed, as what it must be once it was, and whether that can be in the Damage Step. */
interface Cause {
  card: CardFilter;
  damageStep?: true;
}

const anyCard = (noun: Noun, side?: "OWN" | "OPPONENT"): Subject => ({
  self: false,
  card: noun.card,
  monster: noun.monster,
  ...(side ? { side } : {}),
});
const summoned = (event: string, by?: string): Happening[number] => ({
  event,
  ...(by ? { card: { summonedBy: [by] } } : {}),
  monsters: true,
});
const destroyed = (
  card: CardFilter,
  damageStep = false,
): Happening[number] => ({
  event: "DESTROYED",
  card,
  leaves: true,
  ...(damageStep ? { damageStep } : {}),
});
const withCard = (happening: Happening, card: CardFilter): Happening =>
  happening.map((each) => ({ ...each, card: both(each.card ?? {}, card) }));
const withRequires = (happening: Happening, condition: Condition): Happening =>
  happening.map((each) => ({
    ...each,
    requires: [...(each.requires ?? []), condition],
  }));
const attack = (requires?: Condition[]): Happening[number] => ({
  event: "ATTACK_ANNOUNCE",
  monsters: true,
  actor: "ATTACKER",
  ...(requires ? { requires } : {}),
});
/** The monster this card battled ("destroys an opponent's monster by battle"). */
const battleTarget = (filter: CardFilter): Condition => ({
  is: { cards: { who: "BATTLE_TARGET" }, filter },
});
/** The field a monster was on is a Monster Zone. */
const fieldOf = (card: CardFilter, monster?: boolean): CardFilter =>
  monster
    ? {
        ...card,
        ...(card.wasIn ? { wasIn: placesFor(card.wasIn, true) } : {}),
        ...(card.places ? { places: placesFor(card.places, true) } : {}),
      }
    : card;
/** Two of one event joined by "or" ("Synchro or Xyz Summoned"): either's card does. */
function eitherOf(
  a: Happening[number],
  b: Happening[number],
): Happening[number] | undefined {
  const { card: x, ...restA } = a;
  const { card: y, ...restB } = b;
  if (JSON.stringify(restA) !== JSON.stringify(restB)) return undefined;
  if (!x || !y) return restA;
  const [kx, ky] = [Object.keys(x), Object.keys(y)];
  const key = kx[0] as keyof CardFilter;
  if (kx.length === 1 && ky.length === 1 && key in y && Array.isArray(x[key]))
    return {
      ...restA,
      card: { [key]: [...(x[key] as unknown[]), ...(y[key] as unknown[])] },
    };
  return { ...restA, card: { anyOf: [x, y] } };
}

/**
 * An event as an effect's: its events, and what each needs of the card it happened to, which is this card (SELF) or
 * one of the event's cards (ANY). When the events need different things, each has its own (eventRequires).
 */
function happen(subject: Subject, happening: Happening): Fragment | undefined {
  if (!subject.self && happening.some((each) => each.ownOnly)) return undefined;
  // The card this card targets: one of the event's cards, while the target relation still holds as it happens (the
  // scripts' eg:IsContains(e:GetHandler():GetFirstCardTarget())). Only what happens to it plainly reads ("is
  // destroyed", "leaves the field"): what it was as it happened isn't followed yet
  if (subject.kept)
    return happening.every(
      (each) =>
        !Object.keys(each.card ?? {}).length &&
        !each.requires &&
        !each.unless &&
        !each.actor &&
        !each.damageStep,
    )
      ? {
          events: [...new Set(happening.map((each) => each.event))],
          eventOf: "ANY",
          requires: [
            {
              contains: {
                group: { who: "EVENT_CARDS" },
                card: { who: "CARD_IT_TARGETS" },
              },
            },
          ],
        }
      : undefined;
  const tributeSetIsNormal =
    holds("tcg-a-tribute-set-is-a-normal-summon") ||
    !holds("a-tribute-set-is-not-a-normal-summon");
  const expanded =
    !subject.self &&
    tributeSetIsNormal &&
    !reveals(withoutMonster(subject.card), "MZONE")
      ? happening.flatMap((each) =>
          each.event === "SUMMON_SUCCESS" &&
          !each.card?.summonedBy?.includes("ADVANCE")
            ? [
                each,
                {
                  ...each,
                  event: "MSET",
                  card: both(each.card ?? {}, { summonedBy: ["ADVANCE"] }),
                },
              ]
            : [each],
        )
      : happening;
  const byEvent = new Map<string, Happening[number]>();
  for (const each of expanded) {
    const known = byEvent.get(each.event);
    const one = known ? eitherOf(known, each) : each;
    if (!one) return undefined;
    byEvent.set(each.event, one);
  }
  const conditions = (each: Happening[number]): Condition[] => {
    const field: CardFilter = subject.side
      ? each.leaves
        ? { wasController: subject.side, wasIn: ["ONFIELD"] }
        : { controller: subject.side }
      : {};
    const named = each.monsters ? withoutMonster(subject.card) : subject.card;
    // A monster flipped face-up was in the position its words give before it was flipped ("Each time a face-down Defense
    // Position monster is flipped face-up"): it is face-up once the event has happened
    const { positions, ...unpositioned } = named;
    const own = each.event === "FLIP" && positions ? { ...unpositioned, wasPositions: positions } : named;
    const card = fieldOf(
      both(both(own, field), each.card ?? {}),
      subject.monster,
    );
    const rest = each.requires ?? [];
    if (subject.self)
      return [
        ...(Object.keys(card).length ? [thisIs(card)] : []),
        ...(each.unless ? [{ not: thisIs(each.unless) }] : []),
        ...rest,
      ];
    const matched = each.unless
      ? { ...card, none: [...(card.none ?? []), each.unless] }
      : card;
    return [
      each.actor
        ? { is: { cards: { who: each.actor }, filter: matched } }
        : { eventCards: { count: 1, card: matched } },
      ...rest,
    ];
  };
  const events = [...byEvent.keys()];
  const each = [...byEvent.values()].map(conditions);
  const same = each.every((c) => JSON.stringify(c) === JSON.stringify(each[0]));
  return {
    events,
    eventOf: subject.self ? "SELF" : "ANY",
    ...(same
      ? each[0].length
        ? { requires: each[0] }
        : {}
      : {
          eventRequires: Object.fromEntries(
            events.map((event, i) => [event, each[i]]),
          ),
        }),
    ...([...byEvent.values()].some((e) => e.damageStep)
      ? { damageStep: true }
      : {}),
  };
}
/**
 * A player's Summon of monsters: one of the event's cards, Summoned by that player. A Tribute Summon is a Tribute Set
 * too, unless the monster must be something a face-down monster doesn't show ("If you Tribute Summon a LIGHT monster"),
 * which a Set one isn't (ruling: a-tribute-set-is-a-tribute-summon). A Set by Tributing isn't a Normal Summon, so "If a
 * monster is Normal Summoned" has no such twin (ruling: a-tribute-set-is-not-a-normal-summon).
 */
const playerSummons = (
  player: "OWN" | "OPPONENT",
  kinds: Happening,
  some: Some,
): Fragment | undefined => {
  const set = !reveals(withoutMonster(some.noun.card), "MZONE");
  const tributeSetIsTribute = holds("a-tribute-set-is-a-tribute-summon");
  return happen(
    anyCard(some.noun),
    withCard(
      kinds.flatMap((kind) =>
        set && tributeSetIsTribute && kind.card?.summonedBy?.includes("ADVANCE")
          ? [kind, { ...kind, event: "MSET" }]
          : [kind],
      ),
      { summonedByPlayer: player },
    ),
  );
};

/** The events by which a monster comes to have been Summoned, or flipped face-up, this turn. */
const SUMMONS_THIS_TURN = new Set(["SUMMON_SUCCESS", "FLIP_SUMMON_SUCCESS", "SPSUMMON_SUCCESS", "FLIP"]);
/**
 * This card is one of the cards these Summons (or flips) happened to this turn ("the turn it is Summoned", "if this card
 * was Normal or Special Summoned this turn"), as the scripts' flags, set on the event and reset when it leaves the field
 * or is flipped face-down, say. Not summonedBy with ARRIVED_THIS_TURN, as "the turn it is Link Summoned" has it: a
 * monster Flip Summoned this turn may have been Set on an earlier one, and a Normal Summon and a Set are both
 * SUMMON_TYPE_NORMAL.
 */
function summonedThisTurn(happening: Happening): Condition | undefined {
  if (happening.some((each) => !SUMMONS_THIS_TURN.has(each.event) || each.requires || each.unless))
    return undefined;
  const among = (events: string[], card?: CardFilter): Condition => ({
    contains: { group: { happened: { events, ...(card ? { card } : {}) } }, card: THIS },
  });
  return new Set(happening.map((each) => JSON.stringify(each.card))).size === 1
    ? among([...new Set(happening.map((each) => each.event))], happening[0].card)
    : { any: happening.map((each) => among([each.event], each.card)) };
}

/** What a replacement keeps from destruction: this card, or any card that matches, as it is now. */
interface Replaced {
  self: boolean;
  card: CardFilter;
}
/**
 * Cards that match a noun, as they are now: on a player's field, when its words say whose ("you control", "your
 * monster"), or where its words say ("in your Spell & Trap Zone", "on the field"), and face-up where its words say, or
 * where a face-down card wouldn't show what they are (located's rulings).
 */
const nowOn = (
  noun: Noun,
  side?: "OWN" | "OPPONENT",
  at?: Place[],
): Replaced | undefined => {
  if (!side && !at) return noun.faceUp ? undefined : { self: false, card: noun.card };
  const places = placesFor(at ?? ["ONFIELD"], noun.monster);
  return {
    self: false,
    card: {
      ...located(noun.card, places, noun.faceUp ? places : []),
      places,
      ...(side ? { controller: side } : {}),
    },
  };
};
/**
 * The cards a replacement names: "a "Dinomist" card(s)", any one that matches, which the ruling makes every one about to
 * be destroyed. A number of them ("2 or more", "all", "up to 2") would be a count the replacement checks, which isn't read.
 */
const anyOne = (
  some: Some,
  side?: "OWN" | "OPPONENT",
  at?: Place[],
): Replaced | undefined => {
  const noun = oneOf(some);
  return noun && nowOn(noun, side, at);
};
/**
 * A destruction a replacement replaces: this card's own (SELF), or that of the cards that match about to be destroyed
 * with it, every one of them (ruling: a-replacement-replaces-every-destruction-it-names).
 */
const replacement = (subject: Replaced, cause: CardFilter): Fragment => ({
  events: ["DESTROY_REPLACE"],
  eventOf: subject.self ? "SELF" : "ANY",
  replaces: {
    card: both(subject.card, cause),
    count:
      subject.self || holds("a-replacement-replaces-every-destruction-it-names")
        ? "ALL"
        : one,
  },
});

/**
 * What a battle trigger needs of the battle: that this card is in it (its own battle events, SELF), or a monster of its
 * player's that matches (OWN_BATTLING_MONSTER, ANY), and what the other monster must be.
 */
interface Battle {
  self: boolean;
  requires: Condition[];
}
/** The moments of a battle that trigger an effect, each its event: the Damage Step's start and end, and damage calculation. */
const BATTLE_MOMENTS = [
  ["at the start of the Damage Step", "BATTLE_START"],
  ["before damage calculation", "BATTLE_CONFIRM"],
  ["during damage calculation", "PRE_DAMAGE_CALCULATE"],
  ["after damage calculation", "BATTLED"],
  ["at the end of the Damage Step", "DAMAGE_STEP_END"],
] as const;
/**
 * A monster in a battle: this card, which a battle finds wherever it is (but not as it was: "this card in your hand"
 * can't battle), or one of its player's that matches, in a Monster Zone. Another's ("an opponent's monster battles")
 * doesn't read yet.
 */
function battling(subject: Subject, other: Condition[] = []): Battle | undefined {
  if (subject.kept) return undefined;
  if (subject.self)
    return Object.keys(subject.card).some((key) => key.startsWith("was"))
      ? undefined
      : {
          self: true,
          requires: [
            ...(Object.keys(subject.card).length ? [thisIs(subject.card)] : []),
            ...other,
          ],
        };
  if (subject.side !== "OWN") return undefined;
  return {
    self: false,
    requires: [
      {
        is: {
          cards: { who: "OWN_BATTLING_MONSTER" },
          filter: located(subject.card, ["MZONE"]),
        },
      },
      ...other,
    ],
  };
}
/** A battle trigger at one of its moments. */
const inBattle = (battle: Battle, event: string): Fragment => ({
  events: [event],
  eventOf: battle.self ? "SELF" : "ANY",
  ...(battle.requires.length ? { requires: battle.requires } : {}),
});
/** A monster in an attack: this card, or one of a player's that matches, in a Monster Zone. */
type Battler = { ref: CardRef } | { filter: CardFilter };
const inBattleAs = (s: Subject): Battler | undefined =>
  s.self
    ? Object.keys(s.card).length
      ? undefined
      : { ref: THIS }
    : s.kept || !s.side
      ? undefined
      : { filter: located(both(withoutMonster(s.card), { controller: s.side }), ["MZONE"]) };
/** A monster is the attacker, or the monster attacked. */
const isBattler = (who: "ATTACKER" | "ATTACK_TARGET", monster: Battler): Condition =>
  "ref" in monster ? { same: [{ who }, monster.ref] } : { is: { cards: { who }, filter: monster.filter } };
/** An attack declared involving a monster: as the attacker, or as the monster attacked. */
const involving = (monster: Battler): Condition => ({
  any: (["ATTACKER", "ATTACK_TARGET"] as const).map((who) => isBattler(who, monster)),
});
/** A monster of its player's is attacking ("If this card attacks", "If your "Prank-Kids" monster attacks"). */
const attacking = (s: Subject): Condition | undefined => {
  const monster = s.side === "OPPONENT" ? undefined : inBattleAs(s);
  return monster && isBattler("ATTACKER", monster);
};

/** A replaced cost (EffectSchema.replaces of a COST_REPLACE), before how much of it is replaced. */
type CostReplaced = Omit<Extract<Replacement, { cost: unknown }>, "count">;
/**
 * The costs a replacement replaces, as printed after "would", with what they pay: "discard" (a card from the hand,
 * which says nothing more), "discard, or send a card(s) from your hand to the GY" (Revealer of the Ice Barrier),
 * "Tribute a monster(s)", "banish a card(s) from your hand".
 */
const COST_MOVES: readonly [string, MoveName | MoveName[], boolean?][] = [
  ["discard", "DISCARD"],
  ["discard , or send {p:quantifiedCards} ( s ) from your hand to the GY ,", ["DISCARD", "TO_GRAVE"], true],
  ["discard , or send {p:quantifiedCards} ( s ) from your hand to the GY", ["DISCARD", "TO_GRAVE"], true],
  ["Tribute {p:quantifiedCards}", "TRIBUTE"],
  ["Tribute {p:quantifiedCards} ( s )", "TRIBUTE"],
  ["banish {p:quantifiedCards} ( s ) from your hand", "BANISH", true],
];
/** A replaced cost, of the cards it would pay ("a monster(s)": any one or more of them), for an activation. */
function costOf(
  cost: MoveName | MoveName[],
  { p }: { p?: Some },
  forEffect: CostReplaced["forEffect"],
  fromHand = false,
): CostReplaced | undefined {
  const paid = p && oneOf(p);
  if (p && !paid) return undefined;
  const card =
    paid &&
    (cost === "TRIBUTE"
      ? withoutMonster(paid.card)
      : fromHand
        ? { ...paid.card, places: ["HAND" as const] }
        : paid.card);
  return { cost, ...(card && Object.keys(card).length ? { card } : {}), forEffect };
}
/** The monsters whose effect a cost is paid for, as printed before "would" ("an Xyz Monster you control"). */
const COST_PAYERS = ["{s:quantifiedCards} you control", "{s:quantifiedCards} ( s ) you control", "your {x:cardNoun}"];
/** The monster a cost is paid for, of its player's ("a "Witchcrafter" monster you control"), as it is now. */
const payer = ({ s, x }: { s?: Some; x?: Noun }): CostReplaced["forEffect"] | undefined => {
  const noun = x ?? (s && oneOf(s));
  return noun && { player: "OWN", card: yourMonster(noun.card) };
};
/** A monster its player controls ("a "Witchcrafter" monster you control"), as it is now: in a Monster Zone, face-up where it must be. */
const yourMonster = (card: CardFilter): CardFilter => ({
  ...located(both(withoutMonster(card), { controller: "OWN" }), ["MZONE"]),
  places: ["MZONE"],
});
/** "a monster", "a card(s)": any one that matches, not a number of them. */
const oneOf = (some: Some): Noun | undefined =>
  some.count !== "ALL" && some.count.min === 1 && some.count.max === 1 && !some.upTo
    ? some.noun
    : undefined;
/** The first move's pick, but not these cards ("..., except "Witchcrafter Walpurgis""). */
function except(part: PartDraft, names: number[] | undefined): PartDraft {
  const [first, ...rest] = part.moves;
  if (!names) return part;
  if (!first?.picked) throw new NoReading();
  return {
    ...part,
    moves: [
      {
        ...first,
        picked: {
          ...first.picked,
          card: { ...first.picked.card, none: [...(first.picked.card.none ?? []), { names }] },
        },
      },
      ...rest,
    ],
  };
}

/** This card's move redirected: from the field (LEAVE_FIELD_REDIRECT) or to the GY (TO_GRAVE_REDIRECT), while it is as its words say. */
interface Redirect {
  effect: "LEAVE_FIELD_REDIRECT" | "TO_GRAVE_REDIRECT";
  while: Condition;
}
/** Where a redirect sends this card instead, as ocgcore's redirect values say it: the top of the Deck is LOCATION_DECK. */
const REDIRECTS = [
  ["banish it", "LOCATION_REMOVED"],
  ["place it on top of the Deck", "LOCATION_DECK"],
] as const;

/** In the GY, but not since this turn: "except the turn this card was sent to the GY". */
const EXCEPT_THE_TURN = [
  "except the turn this card was sent to the GY",
  "except the turn this card was sent to your GY",
];
const notArrivedInGy: Fragment = {
  where: ["GRAVE"],
  requires: [{ not: thisIs({ states: ["ARRIVED_THIS_TURN"] }) }],
};
/** In the GY, sent there this turn, and from where (what it was before it arrived). */
const arrivedInGy = (was: CardFilter): Fragment => ({
  where: ["GRAVE"],
  requires: [thisIs({ ...was, states: ["ARRIVED_THIS_TURN"] })],
});
/** Its player's LP compared with their opponent's. */
const lifePoints = (is: Comparison): Fragment =>
  requires({ compare: { value: { lifePoints: "OWN" }, is, to: { lifePoints: "OPPONENT" } } });

/** Its first move takes cards a pronoun names ("it", "them", "that card"), before it has cost, targeted or done anything. */
const opensWithPronoun = (act: Fragment): boolean =>
  !act.cost?.length &&
  !act.targets?.length &&
  String(
    (act.does?.[0]?.moves?.[0]?.cards as { ref?: string } | undefined)?.ref,
  ).startsWith("?back");

/**
 * The end of the Battle Phase, if this card battled in it: it reached damage calculation this turn, as attacker or
 * attacked, a direct attack included (Cheesestrat, 2026-11-24: a direct attack has damage calculation), which is
 * EVENT_BATTLED's, raised after damage calculation. Not the scripts' GetBattledGroupCount, which counts only the
 * monsters it battled. Only after "At the end of the Battle Phase": "If this card battled, at the end of the Damage
 * Step" is that battle's (BATTLE_MOMENTS).
 */
const BATTLED_THIS_BATTLE_PHASE: Fragment = {
  events: ["PHASE_BATTLE"],
  eventOf: "ANY",
  requires: [{ contains: { group: { happened: { events: ["BATTLED"] } }, card: THIS } }],
};

/**
 * A resolution that only places counters, as an effect that makes no chain link places them (ruling:
 * placing-counters-each-time-makes-no-chain-link), with the most the card can hold when the text prints it after them
 * ("(max. 3)"); undefined for any other resolution, or while the ruling waits.
 */
function placing(does: PartDraft[], max?: number): PartDraft[] | undefined {
  if (!holds("placing-counters-each-time-makes-no-chain-link")) return undefined;
  if (!does.every((part) => part.moves.every((move) => move.move === "ADD_COUNTER"))) return undefined;
  if (max === undefined) return does;
  return does.map((part) => ({ ...part, moves: part.moves.map((move) => ({ ...move, counterMax: max })) }));
}

export const EFFECTS: Grammar = {
  // ---- effects ----
  effect: [
    ["{h:header} : {a:act}", ({ h, a }): Draft => merge(h, a)],
    // With no header, an effect that starts with a pronoun ("It gains 500 ATK ...") has mentioned nothing it could mean:
    // the pronoun is the card the sentence before it did something to, which "It {predicate} ." reads (text.ts)
    ["{a:act}", ({ a }): Draft | undefined => (opensWithPronoun(a) ? undefined : a)],
    // Continuous effects: what applies while their conditions hold
    ["{a:applied} .", ({ a }): Draft => continuous(a)],
    ["While {c:conditionClause} , {a:applied} .", ({ c, a }): Draft => continuous(a, c)],
    ["{a:applied} , while {c:conditionClause} .", ({ a, c }): Draft => continuous(a, c)],
    ["{a:applied} while {c:conditionClause} .", ({ a, c }): Draft => continuous(a, c)],
    ["If {c:conditionClause} , {a:applied} .", ({ c, a }): Draft => continuous(a, c)],
    // One count shared by every card it reaches each turn (Fateful Adventure's script: a field INDESTRUCTABLE_COUNT with SetCountLimit(1))
    ["Once per turn , {a:sharedFirstTimeRule} .", ({ a }): Draft => continuous(a, { limit: SOFT })],
    [
      "Once per opponent's turn , {a:sharedFirstTimeRule} .",
      ({ a }): Draft => continuous(a, { limit: SOFT, requires: [{ turn: "OPPONENT" }] }),
    ],
    [
      "During your Main Phase , {a:applied} .",
      ({ a }): Draft =>
        continuous(a, requires({ turn: "OWN" }, MAIN_PHASE)),
    ],
    [
      "During your Battle Phase , {a:applied} .",
      ({ a }): Draft =>
        continuous(a, requires({ turn: "OWN" }, BATTLE_PHASE)),
    ],
    // While this card is used as a Fusion Material, it is treated as a card of another name too (EFFECT_ADD_FUSION_CODE)
    [
      "If this face-up card is used as Fusion Material , its name can be treated as {x:cardName} .",
      ({ x }): Draft =>
        continuous(
          [{ effect: "ADD_FUSION_CODE", to: "THIS_CARD", value: x[0] }],
          requires(thisIs({ states: ["FACEUP"] })),
        ),
    ],
    // "it": this card, what the condition is about (a sentence that starts with "It" means the card the one before it did
    // something to: "Special Summon 1 "Cyber Dragon" ... It cannot be destroyed by card effects")
    [
      "If this card has {s:quantifiedCards} as material , it cannot be destroyed by card effects .",
      ({ s }): Draft =>
        continuous(
          [{ effect: "INDESTRUCTABLE_EFFECT", to: "THIS_CARD", value: 1 }],
          requires(hasMaterial(s)),
        ),
    ],
    // A Tuner in the hand can be one of the Synchro Materials this card is used with: Konami's FAQ says these words are no
    // effect, which negating the card's effects doesn't stop (ruling: hand-synchro-material-is-not-an-effect)
    [
      "If this card on the field would be used as Synchro Material , {n:number} {x:cardPhrase} in your hand can be used as 1 of the other materials .",
      ({ n, x }): Draft => ({
        ...continuous([
          {
            effect: "HAND_SYNCHRO",
            to: "THIS_CARD",
            cards: { ...withoutMonster(x.card), places: ["HAND"] },
            value: n,
          },
        ]),
        ...(holds("hand-synchro-material-is-not-an-effect")
          ? { kind: "CONDITION" as const }
          : {}),
      }),
    ],
    [
      "If this card you control would be used as Synchro Material , you can treat it as a non-Tuner .",
      (): Draft => continuous([{ effect: "NONTUNER", to: "THIS_CARD" }]),
    ],
    // What happens when something does, without a chain: "If", or "After", with no colon. Konami's FAQ calls these
    // unclassified effects (not activated, Trigger, or Continuous): they don't activate, generally don't apply again, and
    // are negated along with the monster's effects (Cheesestrat, 2026-11-17; Assault Blackwing - Kusanagi the Gathering
    // Storm's first two). RML has no kind of their own for them yet, and writes them as AUTO.
    ...["If", "After"].map(
      (word): Pattern => [
        `${word} {e:event} , {r:resolution} .`,
        ({ e, r }): Draft => ({ ...e, kind: "AUTO", does: r }),
      ],
    ),
    // The end of the Battle Phase with no colon, as "If" with no colon: without a chain (Mythical Beast Cerberus's "At the
    // end of the Battle Phase, if this card battled, remove all Spell Counters on it")
    [
      "At the end of the Battle Phase , if this card battled , {r:resolution} .",
      ({ r }): Draft => ({ ...BATTLED_THIS_BATTLE_PHASE, kind: "AUTO", does: r }),
    ],
    // "When", with no colon: as it happens, without a chain, as Konami's texts write what a Continuous Trap that keeps a
    // target does when it or that target leaves (Call of the Haunted's "When this card leaves the field, destroy that
    // target. When that target is destroyed, destroy this card."). Old texts write a trigger this way too ("When this card
    // is Normal Summoned, ..."), so only those events read: this card leaving the field, and what happens to its target
    [
      "When {e:event} , {r:resolution} .",
      ({ e, r }): Draft | undefined =>
        (e.eventOf === "SELF" &&
          e.events.length === 1 &&
          e.events[0] === "LEAVE_FIELD" &&
          !e.requires) ||
        JSON.stringify(e.requires ?? []).includes("CARD_IT_TARGETS")
          ? { ...e, kind: "AUTO", does: r }
          : undefined,
    ],
    ...[
      "When that monster is {h:happenings} , {r:resolution} .",
      "When that monster {h:doing} , {r:resolution} .",
    ].map(
      (words): Pattern => [
        words,
        ({ h, r }): Draft | undefined => {
          const e = happen({ self: false, card: {}, kept: true }, h);
          return e && { ...e, kind: "AUTO", does: r };
        },
      ],
    ),
    // A replacement: what happens instead of a destruction, as it would happen, without a chain. Konami's FAQ calls a
    // monster's one on the field a Continuous Effect (Gravekeeper's Visionary, Naglfar), a Spell's, Trap's or Pendulum
    // Effect's one that makes no chain link (Dinomist Stegosaur, Fighting Spirit), and a monster's one from the hand or GY
    // unclassified (PSY-Frame Multi-Threader, Relinkuriboh; finish.ts classOf): AUTO, as the effects that happen on an event
    // are. "You can": its player decides as the destruction would happen; without, it always replaces it (Legendary Ebon
    // Steed's FAQ)
    ...["If", "Once per turn , if"].flatMap((opening): Pattern[] => {
      const limit = opening === "If" ? {} : { limit: SOFT };
      const replacing =
        (optional: boolean) =>
        ({ e, r, i }: { e: Fragment; r: PartDraft[]; i: Count }): Draft => ({
          ...e,
          ...limit,
          kind: "AUTO",
          replaces: { ...e.replaces!, ...(i === "ALL" ? {} : { count: i }) },
          does: optional ? [{ ...r[0], optional: true }, ...r.slice(1)] : r,
        });
      return [
        [`${opening} {e:replaced} , you can {r:resolution} {i:instead} .`, replacing(true)],
        [`${opening} {e:replaced} , {r:resolution} {i:instead} .`, replacing(false)],
        // While this card is somewhere else ("while this card is in your GY", "except the turn this card was sent to the GY")
        [
          `${opening} {e:replaced} {x:eventSuffixes} , you can {r:resolution} {i:instead} .`,
          ({ e, x, ...rest }: { e: Fragment; x: Fragment; r: PartDraft[]; i: Count }) =>
            merge(replacing(true)({ e, ...rest }), x),
        ],
      ];
    }),
    // A cost replaced: what its player pays instead, as the effect is activated. "You can": they choose to, or pay the cost
    ...(
      [
        ["If", {}],
        ["Once per turn , if", { limit: SOFT }],
        ["During your turn , if", requires({ turn: "OWN" })],
      ] as const
    ).flatMap(([opening, also]): Pattern[] => {
      const replacing = ({
        c,
        x,
        r,
        i,
        n,
      }: {
        c: CostReplaced;
        x?: Fragment;
        r: PartDraft[];
        i: Count;
        n?: number[];
      }): Draft =>
        merge(
          {
            kind: "AUTO",
            events: ["COST_REPLACE"],
            eventOf: "ANY",
            replaces: { ...c, count: i },
            does: [{ ...except(r[0], n), optional: true }, ...r.slice(1)],
          },
          also,
          x ?? {},
        );
      return [
        ...[
          `${opening} {c:replacedCost} , you can {r:resolution} {i:instead} .`,
          `${opening} {c:replacedCost} {x:eventSuffixes} , you can {r:resolution} {i:instead} .`,
          // What it pays instead isn't this card ("send 1 "Witchcrafter" Spell/Trap from your Deck to the GY instead,
          // except "Witchcrafter Walpurgis"")
          `${opening} {c:replacedCost} , you can {r:resolution} {i:instead} , except {n:cardName} .`,
        ].map((pattern): Pattern => [pattern, replacing]),
        // Only for an activation in the opponent's turn ("would Tribute itself to activate its effect during your
        // opponent's turn")
        [
          `${opening} {c:replacedCost} during your opponent's turn , you can {r:resolution} {i:instead} .`,
          (slots: Parameters<typeof replacing>[0]): Draft =>
            replacing({ ...slots, x: requires({ turn: "OPPONENT" }) }),
        ],
      ];
    }),
    // Where this card goes instead of where it would: a rule of its own, which applies as it leaves the field (ruling:
    // a-redirect-applies-as-the-card-leaves; finish.ts gives it its kind, range and flags)
    ...REDIRECTS.flatMap(([words, value]): Pattern[] =>
      [`If {r:replacedSend} , ${words} instead .`, `If {r:replacedSend} , ${words} , instead .`].map(
        (pattern): Pattern => [
          pattern,
          ({ r }: { r: Redirect }): Draft =>
            continuous([{ effect: r.effect, to: "THIS_CARD", value }], requires(r.while)),
        ],
      ),
    ),
    // Every time it does: "immediately", as it happens
    [
      "Each time {e:event} , immediately {r:resolution} .",
      ({ e, r }): Draft => ({ ...e, kind: "AUTO", does: r }),
    ],
    // Counters placed every time it does make no chain link (ruling: placing-counters-each-time-makes-no-chain-link): as it
    // happens, or as the chain link it is an activation of resolves ("Each time a Spell Card is activated, place 1 Spell
    // Counter on this card when that Spell resolves (max. 3)")
    ...["", " ( max . {k:number} )"].flatMap((max): Pattern[] => [
      [
        `Each time {e:event} , {r:resolution}${max} .`,
        ({ e, r, k }): Draft | undefined => {
          const does = placing(r, k);
          return does && { ...e, kind: "AUTO", does };
        },
      ],
      ...["Spell", "Spell Card", "effect"].map(
        (activated): Pattern => [
          `Each time {e:event} , {r:resolution} when that ${activated} resolves${max} .`,
          ({ e, r, k }): Draft | undefined => {
            const does = placing(r, k);
            return does && e.events?.join() === "CHAINING"
              ? { ...e, events: ["CHAIN_SOLVED"], kind: "AUTO", does }
              : undefined;
          },
        ],
      ),
    ]),
    // What its player must do, when the clauses before it say
    [
      "{w:headerClauses} , you must {r:resolution} .",
      ({ w, r }): Draft => ({ ...w, kind: "AUTO", does: r }),
    ],
    // Responses to it. Only while it is the last thing to happen, which a ruling's file gives it once the card is read
    // (when-is-the-last-thing-to-happen)
    [
      "Your opponent cannot activate cards or effects when {e:event} .",
      ({ e }): Draft => ({
        ...e,
        kind: "AUTO",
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
      }),
    ],
    [
      "Cannot be used as {f:frame} Material the turn it is {g:frame} Summoned .",
      ({ f, g }): Draft =>
        continuous(
          [{ effect: `CANNOT_BE_${f}_MATERIAL`, to: "THIS_CARD", value: 1 }],
          requires(summonedBy(g), thisIs({ states: ["ARRIVED_THIS_TURN"] })),
        ),
    ],
    // A rule of this card's for the turn it is Summoned ("Cannot attack the turn it is Summoned.")
    [
      "{a:applied} {t:summonedThisTurnLock} .",
      ({ a, t }): Draft | undefined =>
        (a as Applied[]).every((applied) => applied.to === "THIS_CARD")
          ? continuous(a, requires(t))
          : undefined,
    ],
    // A rule while a monster battles, from its attack's declaration to the end of the Damage Step: while it is the
    // attacker or the monster attacked (the scripts' Duel.GetAttacker()/Duel.GetAttackTarget() condition). A monster of
    // its player's is the battling one (OWN_BATTLING_MONSTER) already
    [
      "If {b:battleTriggerEvent} , {r:battleNoMomentRule} .",
      ({ b, r }: { b: Battle; r: Applied[] }): Draft =>
        continuous(r, requires(...(b.self ? [involving({ ref: THIS })] : []), ...b.requires)),
    ],
    [
      "While the equipped monster battles , {r:battleNoMomentRule} .",
      ({ r }): Draft =>
        continuous(r, requires(involving({ ref: { who: "EQUIPPED_MONSTER" } }))),
    ],
    // Only while it is the attacker (Duel.GetAttacker())
    [
      "If {s:subject} attacks , {r:battleNoMomentRule} .",
      ({ s, r }: { s: Subject; r: Applied[] }): Draft | undefined => {
        const attacker = attacking(s);
        return attacker && continuous(r, requires(attacker));
      },
    ],
    [
      "If the equipped monster attacks , {r:battleNoMomentRule} .",
      ({ r }): Draft =>
        continuous(r, requires({ same: [{ who: "ATTACKER" }, { who: "EQUIPPED_MONSTER" }] })),
    ],
    [
      "This card {z:monsterZoneFilter} cannot be destroyed by battle with a monster {y:monsterZoneFilter} .",
      ({ z, y }): Draft =>
        continuous(
          [{ effect: "INDESTRUCTABLE_BATTLE", to: "THIS_CARD", value: y }],
          requires(thisIs(z)),
        ),
    ],
    // This card and the monster it battles: only a monster it battles can destroy it by battle, so "If" is that battle
    [
      "If this card battles a monster , neither can be destroyed by that battle .",
      (): Draft =>
        continuous([
          {
            effect: "INDESTRUCTABLE_BATTLE",
            to: { places: { own: ["MZONE"], opponent: ["MZONE"] } },
            cards: { among: [THIS, { who: "BATTLE_TARGET" }] },
            value: 1,
          },
        ]),
    ],
    // "You can negate" an effect as it resolves, without a chain
    [
      "You can negate a monster effect activated by your opponent in response to the activation of {x:article} {a:archetypes} monster effect , then destroy this card .",
      ({ a }): Draft => ({
        kind: "AUTO",
        events: ["CHAIN_SOLVING"],
        eventOf: "ANY",
        does: [
          {
            moves: [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }],
            optional: true,
          },
          { link: "THEN", moves: [self("DESTROY")], optional: false },
        ],
        requires: [
          { chainLink: { types: ["MONSTER"], activated: true } },
          OPPONENT_ACTIVATED,
          {
            chainLink: {
              link: "PREVIOUS",
              types: ["MONSTER"],
              activated: true,
            },
          },
          {
            is: {
              cards: { who: "PREVIOUS_CHAIN_LINK_CARD" },
              filter: { archetypes: a },
            },
          },
        ],
      }),
    ],
    // A negation of an effect that includes any of the listed (Ash Blossom & Joyous Spring)
    [
      "When a card or effect is activated that includes any of these effects ( Quick Effect ) : {a:act} {l:●declared}",
      ({ a, l }): Draft =>
        merge(
          { kind: "QUICK", events: ["CHAINING"] },
          a,
          requires({ any: (l as Condition[][]).flat() }),
        ),
    ],
  ],

  // ---- before the colon: when it can be used ----
  /** Clauses joined by commas, as printed (its event, conditions, phase and limit), then "(Quick Effect)". */
  header: [
    ["{c:headerClauses}", ({ c }): Fragment => c],
    [
      "{c:headerClauses} ( Quick Effect )",
      ({ c }): Fragment => ({ ...c, kind: "QUICK" }),
    ],
    // An effect that Summons as it resolves puts "you can" before it ("During your opponent's Main Phase, you can (Quick
    // Effect): Immediately after this effect resolves, Normal Summon 1 …")
    [
      "{c:headerClauses} , you can ( Quick Effect )",
      ({ c }): Fragment => ({ ...c, kind: "QUICK", optional: true }),
    ],
    [
      "{c:headerClauses} ( except during the Damage Step )",
      ({ c }): Fragment => merge(c, requires(NOT_DAMAGE_STEP)),
    ],
    ["( Quick Effect )", (): Fragment => ({ kind: "QUICK" })],
    // A Flip Effect doesn't miss its timing
    ["FLIP", (): Fragment => ({ kind: "FLIP", delay: true })],
  ],
  /** Before the colon, the clauses joined by commas. */
  headerClauses: [
    ["{c:headerClause}", ({ c }) => c],
    ["{c:headerClause} , {rest:headerClauses}", ({ c, rest }) => merge(c, rest)],
  ],
  headerClause: [
    // "If": a trigger that doesn't miss its timing; "When": one that can
    ["If {e:event}", ({ e }): Fragment => ({ ...e, delay: true })],
    [
      "If {e:event} {x:eventSuffixes}",
      ({ e, x }): Fragment => ({ ...merge(e, x), delay: true }),
    ],
    // What the card's activation does: a Continuous Spell or Trap's, instead of nothing
    ["When this card is activated", (): Fragment => ({ kind: "ACTIVATE" })],
    ["When {e:event}", ({ e }): Fragment => e],
    ["When {e:event} {x:eventSuffixes}", ({ e, x }): Fragment => merge(e, x)],
    // A battle, and the moment of it the effect is used at ("If this card battles an opponent's monster, after damage
    // calculation", "At the start of the Damage Step, if this card battles"): that moment is its event
    ...BATTLE_MOMENTS.flatMap(([moment, event]): Pattern[] =>
      ["If", "When"].flatMap((word): Pattern[] => [
        [`${word} {b:battleTriggerEvent} , ${moment}`, ({ b }): Fragment => inBattle(b, event)],
        [`${moment} , ${word.toLowerCase()} {b:battleTriggerEvent}`, ({ b }): Fragment => inBattle(b, event)],
      ]),
    ),
    ["If {c:condition}", ({ c }): Fragment => c],
    // Where this card is, after a condition ("If you control a "Gouki" Link Monster, while this card is in your GY")
    [
      "If {c:condition} , while {w:conditionClause}",
      ({ c, w }): Fragment => merge(c, w),
    ],
    ...EXCEPT_THE_TURN.map(
      (words): Pattern => [words, (): Fragment => notArrivedInGy],
    ),
    ["while {e:equippedHeader}", ({ e }): Fragment => e],
    ["During {t:phaseOrTurn}", ({ t }): Fragment => t],
    ["At {m:battleStepPoint}", ({ m }): Fragment => m],
    ["At the end of the Battle Phase , if this card battled", (): Fragment => BATTLED_THIS_BATTLE_PHASE],
    ["Once per turn", (): Fragment => ({ limit: SOFT })],
    // Of an effect applied for a turn: once in that turn
    ["Once", (): Fragment => ({ limit: SOFT })],
    [
      "Once per opponent's turn",
      (): Fragment => ({ limit: SOFT, requires: [{ turn: "OPPONENT" }] }),
    ],
    [
      "Once while face-up on the field",
      (): Fragment => ({ limit: { ...SOFT, per: "WHILE_FACE_UP" } }),
    ],
    [
      "except during the Draw Phase",
      () => requires({ not: { phase: ["DRAW"] } }),
    ],
  ],
  /**
   * After "During": the turn and phase it can be used in (conditions an Ignition Effect meets anyway in its player's Main
   * Phase, which finish.ts leaves out for one), or a phase whose start is its event.
   */
  phaseOrTurn: [
    [
      "your Main Phase",
      (): Fragment => ({ during: [{ turn: "OWN" }, MAIN_PHASE] }),
    ],
    ["the Main Phase", (): Fragment => ({ during: [MAIN_PHASE] })],
    [
      "your opponent's Main Phase",
      (): Fragment => ({ during: [{ turn: "OPPONENT" }, MAIN_PHASE] }),
    ],
    ["the Battle Phase", (): Fragment => ({ during: [BATTLE_PHASE] })],
    [
      "your Battle Phase",
      (): Fragment => ({ during: [{ turn: "OWN" }, BATTLE_PHASE] }),
    ],
    [
      "your opponent's Battle Phase",
      (): Fragment => ({ during: [{ turn: "OPPONENT" }, BATTLE_PHASE] }),
    ],
    [
      "the Main or Battle Phase",
      (): Fragment => ({
        during: [
          {
            phase: [
              "MAIN1",
              "MAIN2",
              "BATTLE_START",
              "BATTLE_STEP",
              "DAMAGE",
              "DAMAGE_CAL",
              "BATTLE",
            ],
          },
        ],
      }),
    ],
    ["your turn", (): Fragment => ({ during: [{ turn: "OWN" }] })],
    [
      "your opponent's turn",
      (): Fragment => ({ during: [{ turn: "OPPONENT" }] }),
    ],
    // Either player's turn: whenever it can be used, so a Quick Effect
    ["either player's turn", (): Fragment => ({ kind: "QUICK" })],
    [
      "the Damage Step",
      (): Fragment => ({ during: [{ phase: ["DAMAGE", "DAMAGE_CAL"] }] }),
    ],
    // Damage calculation is about to happen: an event, which a Quick Effect can be activated on too
    [
      "damage calculation",
      (): Fragment => ({ events: ["PRE_DAMAGE_CALCULATE"], eventOf: "ANY" }),
    ],
    // A phase's start: a trigger on it, for whichever player's turn it is, unless it says whose
    ...(
      [
        ["Draw", "PHASE_DRAW"],
        ["Standby", "PHASE_STANDBY"],
        ["End", "PHASE_END"],
      ] as const
    ).flatMap(([word, event]): Pattern[] => [
      [
        `the ${word} Phase`,
        (): Fragment => ({ events: [event], eventOf: "ANY" }),
      ],
      // The phase of the turn an effect is applied for
      [
        `this ${word} Phase`,
        (): Fragment => ({ events: [event], eventOf: "ANY" }),
      ],
      ...(
        [
          [`your ${word} Phase`, "OWN"],
          [`each of your ${word} Phases`, "OWN"],
          [`your opponent's ${word} Phase`, "OPPONENT"],
        ] as const
      ).map(
        ([words, turn]): Pattern => [
          words,
          (): Fragment => ({
            events: [event],
            eventOf: "ANY",
            requires: [{ turn }],
          }),
        ],
      ),
    ]),
  ],
  /** After "At": a moment of the Battle Phase, its event. */
  battleStepPoint: [
    [
      "the start of the Battle Phase",
      (): Fragment => ({ events: ["PHASE_BATTLE_START"], eventOf: "ANY" }),
    ],
    [
      "the end of the Battle Phase",
      (): Fragment => ({ events: ["PHASE_BATTLE"], eventOf: "ANY" }),
    ],
    [
      "the end of the Damage Step",
      (): Fragment => ({ events: ["DAMAGE_STEP_END"], eventOf: "ANY" }),
    ],
    [
      "the start of the Damage Step",
      (): Fragment => ({ events: ["BATTLE_START"], eventOf: "ANY" }),
    ],
  ],
  /**
   * A monster in a battle ("this card battles an opponent's monster", "your Zombie monster battles"), which happens at a
   * moment of the battle: "battles" alone is a direct attack too. A monster of its player's battles the opponent's.
   */
  battleTriggerEvent: ["battles", "battled"].flatMap((verb): Pattern[] => [
    [`{s:subject} ${verb}`, ({ s }) => battling(s)],
    [
      `{s:subject} ${verb} a monster`,
      ({ s }) =>
        battling(s, [
          { exists: { who: s.self ? "BATTLE_TARGET" : "OPPONENT_BATTLING_MONSTER" } },
        ]),
    ],
    [
      `{s:subject} ${verb} an opponent's monster`,
      ({ s }) => battling(s, [{ exists: { who: "OPPONENT_BATTLING_MONSTER" } }]),
    ],
    [
      `{s:subject} ${verb} an opponent's monster {z:monsterZoneFilter}`,
      ({ s, z }) =>
        battling(s, [{ is: { cards: { who: "OPPONENT_BATTLING_MONSTER" }, filter: z } }]),
    ],
  ]),
  /**
   * This card equips a monster (c:GetEquipTarget()), so is in a Spell & Trap Zone: an Equip Spell, or a monster or Trap
   * equipped as an Equip Card ("While this card is equipped to a monster: You can Special Summon this equipped card").
   */
  equippedHeader: [
    [
      "this card is equipped to a monster",
      (): Fragment => ({ where: ["SZONE"], requires: [{ exists: { who: "EQUIPPED_MONSTER" } }] }),
    ],
  ],
  /** The turn this card is Summoned, or flipped face-up ("the turn it is Normal Summoned or flipped face-up"). */
  summonedThisTurnLock: ["the turn it is {h:happenings}", "the turn this card is {h:happenings}"].map(
    (words): Pattern => [words, ({ h }) => summonedThisTurn(h)],
  ),
  /** What the opponent can't activate while a monster battles (rules.ts `lockedActivations`). */
  battleNoMomentRule: [
    [
      "your opponent cannot activate {a:lockedActivations} until the end of the Damage Step",
      ({ a }: { a: Condition[] }): Applied[] => [
        { effect: "CANNOT_ACTIVATE", to: { players: "OPPONENT" }, ...(a.length ? { requires: a } : {}) },
      ],
    ],
  ],
  /** What an event needs as well, written right after it. */
  eventSuffixes: [
    ["{x:eventSuffix}", ({ x }) => x],
    ["{x:eventSuffix} {rest:eventSuffixes}", ({ x, rest }) => merge(x, rest)],
  ],
  eventSuffix: [
    [", while {c:conditionClause}", ({ c }) => c],
    ["while {c:conditionClause}", ({ c }) => c],
    // "If this card is banished" is its banishment, an event; "while" it is, where it is
    ["while this card is banished", (): Fragment => ({ where: ["REMOVED"] })],
    [", and {c:conditionClause}", ({ c }) => c],
    ...EXCEPT_THE_TURN.map(
      (words): Pattern => [`, ${words}`, (): Fragment => notArrivedInGy],
    ),
    // Its event can happen in the Damage Step, and it can be activated there
    [", even during the Damage Step", (): Fragment => ({ damageStep: true })],
  ],

  // ---- what happens to cards, as an event ----
  /**
   * What happened, and to what: this card's own event (SELF), or one that happened to any card, which the event's cards
   * must match (ANY). Joined by "or", what happened is one event each, each with what its cards must be.
   */
  event: [
    ["{s:subject} is {h:happenings}", ({ s, h }) => happen(s, h)],
    ["{s:subject} {h:doing}", ({ s, h }) => happen(s, h)],
    // A player's Summon of monsters ("your opponent Special Summons a monster(s)"): a Tribute Summon is a Tribute Set
    // too, unless it says face-up (the scripts of Soul Exchange, Escalation of the Monarchs and others allow one, and
    // those that say "face-up" don't)
    [
      "you {k:summonKinds} Summon {s:quantifiedCards}",
      ({ k, s }) => playerSummons("OWN", k, s),
    ],
    [
      "your opponent {k:summonKinds} Summons {s:quantifiedCards}",
      ({ k, s }) => playerSummons("OPPONENT", k, s),
    ],
    [
      "your opponent {k:summonKinds} Summons {s:quantifiedCards} ( s )",
      ({ k, s }) => playerSummons("OPPONENT", k, s),
    ],
    [
      "your opponent {k:summonKinds} Summons {s:quantifiedCards} ( s ) from the {l:placeList}",
      ({ k, s, l }) =>
        playerSummons("OPPONENT", withCard(k, { summonedFrom: l.places }), s),
    ],
    // Drawn: this card's own event, which finds it in the hand
    [
      "you draw this card",
      (): Fragment => ({ events: ["DRAW"], eventOf: "SELF" }),
    ],
    // Any monster's attack, or one that involves a monster: the attacker, or the monster it attacks
    [
      "an attack is declared",
      (): Fragment => ({ events: ["ATTACK_ANNOUNCE"], eventOf: "ANY" }),
    ],
    [
      "an attack is declared involving {s:subject}",
      ({ s }): Fragment | undefined => {
        const monster = inBattleAs(s);
        return (
          monster && {
            events: ["ATTACK_ANNOUNCE"],
            eventOf: "ANY",
            requires: [involving(monster)],
          }
        );
      },
    ],
    [
      "an attack is declared involving the equipped monster",
      (): Fragment => ({
        events: ["ATTACK_ANNOUNCE"],
        eventOf: "ANY",
        requires: [involving({ ref: { who: "EQUIPPED_MONSTER" } })],
      }),
    ],
    // An activation: the chain link it makes is what it must be
    [
      "{c:chainEvent}",
      ({ c }): Fragment => ({
        events: ["CHAINING"],
        eventOf: "ANY",
        requires: c,
      }),
    ],
    [
      "this card's effect destroys a monster",
      (): Fragment => ({
        events: ["DESTROYED"],
        eventOf: "ANY",
        requires: [
          { same: [{ who: "CHAIN_LINK_CARD" }, THIS] },
          { eventCards: { count: 1, card: { types: ["MONSTER"] } } },
        ],
      }),
    ],
  ],
  /** What an event happened to. */
  subject: [
    ["this card", (): Subject => ({ self: true, card: {} })],
    // Where it was, and what it was, as it happened
    [
      "this face-up card",
      (): Subject => ({ self: true, card: { wasPositions: ["FACEUP"] } }),
    ],
    [
      "this Set card",
      (): Subject => ({ self: true, card: { wasPositions: ["FACEDOWN"] } }),
    ],
    [
      "this card in your possession",
      (): Subject => ({ self: true, card: { wasController: "OWN" } }),
    ],
    [
      "this card in the Monster Zone",
      (): Subject => ({ self: true, card: { wasIn: ["MZONE"] } }),
    ],
    [
      "this card on the field",
      (): Subject => ({ self: true, card: { wasIn: ["ONFIELD"] } }),
    ],
    [
      "this face-up card on the field",
      (): Subject => ({ self: true, card: { wasPositions: ["FACEUP"], wasIn: ["ONFIELD"] } }),
    ],
    [
      "this card in your hand",
      (): Subject => ({ self: true, card: { wasIn: ["HAND"] } }),
    ],
    [
      "this {f:frame} Summoned card",
      ({ f }): Subject => ({
        self: true,
        card: { summonedBy: [f] },
        monster: true,
      }),
    ],
    // The card this card keeps targeting (konamiReader stops a card that keeps none). "that monster" is read as it only in
    // "When that monster ...," below: elsewhere it is the monster an effect's own words mentioned (Theorealize Past Lull's
    // "when that monster is Special Summoned")
    ...["that target", "the targeted monster", "it"].map(
      (words): Pattern => [
        words,
        (): Subject => ({ self: false, card: {}, kept: true }),
      ],
    ),
    ["{s:quantifiedCards}", ({ s }) => anyCard(s.noun)],
    ["{s:quantifiedCards} ( s )", ({ s }) => anyCard(s.noun)],
    // "you control": on its controller's field when it happened
    ["{s:quantifiedCards} you control", ({ s }) => anyCard(s.noun, "OWN")],
    ["{s:quantifiedCards} ( s ) you control", ({ s }) => anyCard(s.noun, "OWN")],
    ["{s:quantifiedCards} your opponent controls", ({ s }) => anyCard(s.noun, "OPPONENT")],
    [
      "{s:quantifiedCards} ( s ) your opponent controls",
      ({ s }) => anyCard(s.noun, "OPPONENT"),
    ],
    ["your {x:cardNoun}", ({ x }) => anyCard(x, "OWN")],
    ["an opponent's {x:cardNoun}", ({ x }) => anyCard(x, "OPPONENT")],
    ["your opponent's {x:cardNoun}", ({ x }) => anyCard(x, "OPPONENT")],
  ],
  /** What happened to it, one event or several joined by "or". */
  happenings: listPatterns("happening", (h: Happening[]) => h.flat(), {
    conjunctions: ["or"],
    commaConjunctions: ["or"],
  }),
  happening: [
    // Summons: only monsters are Summoned, so "monster" says nothing; "Summoned" alone is any Summon
    ["{k:summonKinds} Summoned", ({ k }) => k],
    [
      "Summoned",
      (): Happening => [
        summoned("SUMMON_SUCCESS"),
        summoned("FLIP_SUMMON_SUCCESS"),
        summoned("SPSUMMON_SUCCESS"),
      ],
    ],
    [
      "{k:summonKinds} Summoned from the {l:placeList}",
      ({ k, l }) => withCard(k, { summonedFrom: l.places }),
    ],
    [
      "{k:summonKinds} Summoned from your {l:placeList}",
      ({ k, l }) => withCard(k, { summonedFrom: l.places }),
    ],
    [
      "{k:summonKinds} Summoned to the center Main Monster Zone",
      ({ k }) => withCard(k, center()),
    ],
    [
      "{k:summonKinds} Summoned to your field",
      ({ k }) => withCard(k, { controller: "OWN" }),
    ],
    // By an effect whose card is one of these: the effect that caused the event (re), whatever its card does after
    [
      "{k:summonKinds} Summoned by the effect of {x:article} {c:cardNoun}",
      ({ k, c }) => withRequires(k, { chainLink: { card: c.card } }),
    ],
    [
      "{k:summonKinds} Summoned using {s:quantifiedCards}",
      ({ k, s }) =>
        withRequires(k, materialsInclude(withoutMonster(s.noun.card))),
    ],
    [
      "{k:summonKinds} Summoned using {s:quantifiedCards} as material",
      ({ k, s }) =>
        withRequires(k, materialsInclude(withoutMonster(s.noun.card))),
    ],
    // To the GY, banished, to the hand or Deck
    [
      "sent {g:sentToGyTail}",
      ({ g }): Happening => [{ event: "TO_GRAVE", ...g, leaves: true }],
    ],
    // Sent by a cause: the reasons it was sent for, as a destruction's ("by card effect", "by your opponent's card effect")
    [
      "sent {g:sentToGyTail} by {c:destructionCause}",
      ({ g, c }): Happening => [
        {
          event: "TO_GRAVE",
          card: both(g.card ?? {}, c.card),
          leaves: true,
          ...(c.damageStep ? { damageStep: true } : {}),
        },
      ],
    ],
    [
      "sent from the field to the GY",
      (): Happening => [
        { event: "TO_GRAVE", card: { wasIn: ["ONFIELD"] }, leaves: true },
      ],
    ],
    [
      "sent from the {l:placeList} to the GY",
      ({ l }): Happening => [
        { event: "TO_GRAVE", card: { wasIn: l.places }, leaves: true },
      ],
    ],
    [
      "sent from your {l:placeList} to the GY",
      ({ l }): Happening => [
        { event: "TO_GRAVE", card: { wasIn: l.places }, leaves: true },
      ],
    ],
    [
      "sent to the GY , except from the field",
      (): Happening => [
        { event: "TO_GRAVE", unless: { wasIn: ["ONFIELD"] }, leaves: true },
      ],
    ],
    [
      "sent to the GY as {f:frame} Material",
      ({ f }): Happening => [
        { event: "BE_MATERIAL", card: { places: ["GRAVE"], reasons: [f] } },
      ],
    ],
    [
      "sent to the GY as material for a {f:frame} Summon",
      ({ f }): Happening => [
        { event: "BE_MATERIAL", card: { places: ["GRAVE"], reasons: [f] } },
      ],
    ],
    [
      "used as {f:frame} Material",
      ({ f }): Happening => [{ event: "BE_MATERIAL", card: { reasons: [f] } }],
    ],
    [
      "used as material for a {f:frame} Summon",
      ({ f }): Happening => [{ event: "BE_MATERIAL", card: { reasons: [f] } }],
    ],
    [
      "discarded",
      (): Happening => [{ event: "TO_GRAVE", card: { reasons: ["DISCARD"] } }],
    ],
    // Discarded, and for this reason too (IsReason(REASON_DISCARD) and IsReason(REASON_EFFECT))
    ...["discarded by {c:destructionCause}", "discarded to the GY by {c:destructionCause}"].map(
      (words): Pattern => [
        words,
        ({ c }: { c: Cause }): Happening => [
          { event: "TO_GRAVE", card: { reasons: ["DISCARD"], allOf: [c.card] } },
        ],
      ],
    ),
    ["banished", (): Happening => [{ event: "REMOVE", leaves: true }]],
    [
      "banished face-up",
      (): Happening => [
        { event: "REMOVE", card: { states: ["FACEUP"] }, leaves: true },
      ],
    ],
    [
      "added to your hand",
      (): Happening => [{ event: "TO_HAND", leaves: true }],
    ],
    [
      "added to your hand , except by drawing it",
      (): Happening => [
        { event: "TO_HAND", unless: { reasons: ["DRAW"] }, leaves: true },
      ],
    ],
    [
      "added from the {l:placeList} to your hand",
      ({ l }): Happening => [
        { event: "TO_HAND", card: { wasIn: l.places }, leaves: true },
      ],
    ],
    [
      "added from your {l:placeList} to your hand",
      ({ l }): Happening => [
        { event: "TO_HAND", card: { wasIn: l.places }, leaves: true },
      ],
    ],
    [
      "added from the {l:placeList} to your opponent's hand",
      ({ l }): Happening => [
        {
          event: "TO_HAND",
          card: { wasIn: l.places, controller: "OPPONENT" },
          leaves: true,
        },
      ],
    ],
    [
      "returned to the hand",
      (): Happening => [
        { event: "TO_HAND", card: { wasIn: ["ONFIELD"] }, leaves: true },
      ],
    ],
    [
      "added to your Extra Deck face-up",
      (): Happening => [
        {
          event: "TO_DECK",
          card: { places: ["EXTRA"], states: ["FACEUP"] },
          leaves: true,
        },
      ],
    ],
    [
      "shuffled into the Deck",
      (): Happening => [{ event: "TO_DECK", leaves: true }],
    ],
    // Destroyed: by battle in the Damage Step, where an effect on it can be activated
    ["destroyed", (): Happening => [{ event: "DESTROYED", leaves: true }]],
    // Destroyed by battle is an event of the battle's, which happens in the Damage Step
    [
      "destroyed by battle",
      (): Happening => [{ event: "BATTLE_DESTROYED", leaves: true }],
    ],
    [
      "destroyed by {c:destructionCause}",
      ({ c }): Happening => [destroyed(c.card, c.damageStep)],
    ],
    [
      "destroyed and sent {g:sentToGyTail}",
      ({ g }): Happening => [
        {
          event: "TO_GRAVE",
          card: both({ reasons: ["DESTROY"] }, g.card ?? {}),
          leaves: true,
        },
      ],
    ],
    // Destroyed, and for one of these reasons too (IsReason(REASON_DESTROY) and IsReason(REASON_BATTLE+REASON_EFFECT))
    [
      "destroyed by {c:destructionCause} and sent {g:sentToGyTail}",
      ({ c, g }): Happening => [
        {
          event: "TO_GRAVE",
          card: both({ reasons: ["DESTROY"], allOf: [c.card] }, g.card ?? {}),
          leaves: true,
          ...(c.damageStep ? { damageStep: true } : {}),
        },
      ],
    ],
    [
      "destroyed by battle and sent to the GY",
      (): Happening => [
        {
          event: "BATTLE_DESTROYED",
          card: { places: ["GRAVE"] },
          leaves: true,
        },
      ],
    ],
    // Tributed
    ["Tributed", (): Happening => [{ event: "RELEASE", leaves: true }]],
    [
      "Tributed and added to the Extra Deck face-up",
      (): Happening => [
        {
          event: "TO_DECK",
          card: { reasons: ["RELEASE"], places: ["EXTRA"], states: ["FACEUP"] },
          leaves: true,
        },
      ],
    ],
    ["flipped face-up", (): Happening => [{ event: "FLIP" }]],
    [
      "targeted for an attack",
      (): Happening => [{ event: "BE_BATTLE_TARGET" }],
    ],
    ["attacked", (): Happening => [{ event: "BE_BATTLE_TARGET" }]],
  ],
  /** Why a card was destroyed, when an effect may be why: by battle alone is an event of its own (BATTLE_DESTROYED). */
  destructionCause: [
    ...["card effect", "a card effect"].map(
      (words): Pattern => [words, (): Cause => ({ card: { reasons: ["EFFECT"] } })],
    ),
    ...["your opponent's card effect", "an opponent's card effect"].map(
      (words): Pattern => [
        words,
        (): Cause => ({ card: { reasons: ["EFFECT"], reasonPlayer: "OPPONENT" } }),
      ],
    ),
    // By battle too: it happens in the Damage Step, where an effect on it can be activated
    [
      "battle or card effect",
      (): Cause => ({ card: { reasons: ["BATTLE", "EFFECT"] }, damageStep: true }),
    ],
    ...[
      "battle or an opponent's card effect",
      "battle or your opponent's card effect",
    ].map(
      (words): Pattern => [
        words,
        (): Cause => ({
          card: {
            anyOf: [
              { reasons: ["BATTLE"] },
              { reasons: ["EFFECT"], reasonPlayer: "OPPONENT" },
            ],
          },
          damageStep: true,
        }),
      ],
    ),
  ],
  /** A destruction about to happen, which a replacement replaces: of what, and why ("by battle", "by card effect"). */
  replaced: [
    ["{s:replacedCards} would be destroyed", ({ s }) => replacement(s, {})],
    [
      "{s:replacedCards} would be destroyed by battle",
      ({ s }) => replacement(s, { reasons: ["BATTLE"] }),
    ],
    [
      "{s:replacedCards} would be destroyed by {c:destructionCause}",
      ({ s, c }) => replacement(s, c.card),
    ],
  ],
  /**
   * What a replacement keeps from destruction, as it is now, still where it is: this card, the monster it equips, or
   * cards that match ("you control": on its controller's field now).
   */
  replacedCards: [
    ["this card", (): Replaced => ({ self: true, card: {} })],
    ["this face-up card", (): Replaced => ({ self: true, card: { states: ["FACEUP"] } })],
    ["this card on the field", (): Replaced => ({ self: true, card: { places: ["ONFIELD"] } })],
    [
      "this face-up card on the field",
      (): Replaced => ({ self: true, card: { states: ["FACEUP"], places: ["ONFIELD"] } }),
    ],
    [
      "the equipped monster",
      (): Replaced => ({ self: false, card: { among: [{ who: "EQUIPPED_MONSTER" }] } }),
    ],
    ["{s:quantifiedCards}", ({ s }) => anyOne(s)],
    ["{s:quantifiedCards} ( s )", ({ s }) => anyOne(s)],
    ["{s:quantifiedCards} you control", ({ s }) => anyOne(s, "OWN")],
    ["{s:quantifiedCards} ( s ) you control", ({ s }) => anyOne(s, "OWN")],
    ["{s:quantifiedCards} your opponent controls", ({ s }) => anyOne(s, "OPPONENT")],
    [
      "{s:quantifiedCards} ( s ) your opponent controls",
      ({ s }) => anyOne(s, "OPPONENT"),
    ],
    ["your {x:cardNoun}", ({ x }) => nowOn(x, "OWN")],
    // Where they are: a player's places, or the field
    ...["{s:quantifiedCards}", "{s:quantifiedCards} ( s )"].flatMap((cards): Pattern[] => [
      [`${cards} in your {l:placeList}`, ({ s, l }) => anyOne(s, "OWN", l.places)],
      [`${cards} on the field`, ({ s }) => anyOne(s, undefined, ["ONFIELD"])],
    ]),
  ],
  /**
   * A cost its player would pay to activate an effect, which a replacement pays another way: what the cost is
   * (`replacedCostMove`'s words), and whose activation it is for (`replacedEffectOwner`), "you" activating one, or a
   * monster of theirs that matches activating its own ("If an "S-Force" monster you control would banish a card(s) from
   * your hand to activate its effect").
   */
  replacedCost: [
    ...COST_MOVES.flatMap(([words, cost, fromHand]): Pattern[] => [
      [
        `you would ${words} to activate {e:replacedEffectOwner}`,
        ({ e, ...slots }) => costOf(cost, slots, { player: "OWN", ...e }, fromHand),
      ],
      ...COST_PAYERS.flatMap((subject): Pattern[] =>
        ["its effect", "an effect"].map((effect): Pattern => [
          `${subject} would ${words} to activate ${effect}`,
          ({ s, x, ...slots }) => {
            const forEffect = payer({ s, x });
            return forEffect && costOf(cost, slots, forEffect, fromHand);
          },
        ]),
      ),
    ]),
    // The monster whose effect it is ("would Tribute itself to activate its effect")
    ...COST_PAYERS.map(
      (subject): Pattern => [
        `${subject} would Tribute itself to activate its effect`,
        (slots): CostReplaced | undefined => {
          const forEffect = payer(slots);
          return forEffect && { cost: "TRIBUTE", itself: true, forEffect };
        },
      ],
    ),
    ["{d:detachReplacedCost}", ({ d }) => d],
  ],
  /**
   * Xyz Materials detached to activate an effect of an Xyz Monster of its player's ("If an Xyz Monster you control would
   * activate an effect by detaching an Xyz Material(s)", "would detach its Xyz Material(s) to activate an effect"): the
   * monster's own, which "detach" says.
   */
  detachReplacedCost: COST_PAYERS.flatMap((subject): Pattern[] =>
    ["its effect", "an effect"].flatMap((effect): Pattern[] =>
      ["an Xyz Material ( s )", "its Xyz Material ( s )", "material ( s )"].flatMap((materials): Pattern[] =>
        [
          `${subject} would activate ${effect} by detaching ${materials}`,
          `${subject} would detach ${materials} to activate ${effect}`,
        ].map((words): Pattern => [
          words,
          (slots): CostReplaced | undefined => {
            const forEffect = payer(slots);
            return forEffect && { cost: "DETACH", forEffect };
          },
        ]),
      ),
    ),
  ),
  /** Whose effect a replaced cost is paid to activate: a monster you control, or one of an archetype wherever it is. */
  replacedEffectOwner: [
    [
      "the effect of {x:article} {c:cardNoun} you control",
      ({ c }): Omit<CostReplaced["forEffect"], "player"> => ({
        card: yourMonster(c.card),
      }),
    ],
    [
      "{x:article} {a:archetypes} monster's effect",
      ({ a }): Omit<CostReplaced["forEffect"], "player"> => ({
        card: { archetypes: a, types: ["MONSTER"] },
      }),
    ],
  ],
  /** This card about to move, which a redirect sends elsewhere: off the field ("leave the field"), or from it to the GY. */
  replacedSend: [
    [
      "this face-up card would leave the field",
      (): Redirect => ({ effect: "LEAVE_FIELD_REDIRECT", while: thisIs({ states: ["FACEUP"] }) }),
    ],
    [
      "this face-up card would be sent from the field to the GY",
      (): Redirect => ({
        effect: "TO_GRAVE_REDIRECT",
        while: thisIs({ states: ["FACEUP"], places: ["ONFIELD"] }),
      }),
    ],
  ],
  /** How many of the cards it names a replacement keeps: all of them, or one ("instead of 1 of those cards"). */
  instead: [
    ["instead", (): Count => "ALL"],
    [", instead", (): Count => "ALL"],
    ["instead of 1 of those {x:cardNoun}", (): Count => one],
    ["instead of destroying 1 of those {x:cardNoun}", (): Count => one],
    // Of the materials a detach would take, which aren't cards a card noun names
    ...["Xyz Materials", "materials"].map((words): Pattern => [`instead of 1 of those ${words}`, (): Count => one]),
  ],
  /** Whose GY a card was sent to: its owner's, so "your opponent's GY" is the opponent's cards. */
  sentToGyTail: [
    ["to the GY", () => ({})],
    ["to your GY", () => ({ card: { controller: "OWN" } })],
    ["to your opponent's GY", () => ({ card: { controller: "OPPONENT" } })],
  ],
  /** What a card did, as an event. */
  doing: [
    [
      "leaves the field",
      (): Happening => [{ event: "LEAVE_FIELD", leaves: true }],
    ],
    // An attack declaration names its attacker, a monster
    ["declares an attack", (): Happening => [attack()]],
    ["attacks", (): Happening => [attack()]],
    [
      "declares a direct attack",
      (): Happening => [
        attack([{ not: { exists: { who: "ATTACK_TARGET" } } }]),
      ],
    ],
    [
      "destroys a monster by battle",
      (): Happening => [{ event: "BATTLE_DESTROYING" }],
    ],
    [
      "destroys an opponent's monster by battle",
      (): Happening => [
        {
          event: "BATTLE_DESTROYING",
          ownOnly: true,
          requires: [battleTarget({ wasController: "OPPONENT" })],
        },
      ],
    ],
    [
      "destroys a monster by battle and sends it to the GY",
      (): Happening => [
        {
          event: "BATTLE_DESTROYING",
          ownOnly: true,
          requires: [battleTarget({ places: ["GRAVE"] })],
        },
      ],
    ],
    [
      "destroys an opponent's monster by battle and sends it to the GY",
      (): Happening => [
        {
          event: "BATTLE_DESTROYING",
          ownOnly: true,
          requires: [
            battleTarget({ wasController: "OPPONENT", places: ["GRAVE"] }),
          ],
        },
      ],
    ],
    [
      "inflicts battle damage to your opponent",
      (): Happening => [
        {
          event: "BATTLE_DAMAGE",
          requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
        },
      ],
    ],
  ],
  /** The kinds of Summon an event says, each its event and what the Summoned monster must be. */
  summonKinds: listPatterns("summonKind", (k: Happening[]) => k.flat(), {
    conjunctions: ["or"],
    tailKind: "summonKindList",
  }),
  summonKindList: commaTailPatterns("summonKind", "summonKindList", ["or"]),
  summonKind: [
    ["Normal", (): Happening => [summoned("SUMMON_SUCCESS")]],
    ["Flip", (): Happening => [summoned("FLIP_SUMMON_SUCCESS")]],
    ["Special", (): Happening => [summoned("SPSUMMON_SUCCESS")]],
    // A Tribute Summon is a Normal Summon, Summoned face-up (a Tribute Set isn't "Summoned")
    ["Tribute", (): Happening => [summoned("SUMMON_SUCCESS", "ADVANCE")]],
    ["{f:frame}", ({ f }): Happening => [summoned("SPSUMMON_SUCCESS", f)]],
  ],
  /** An activation, for "When ... (Quick Effect)": what it must be. */
  chainEvent: [
    ["{a:activatedKind} is activated", ({ a }): Condition[] => a],
    // At least one of its targets is one of these
    [
      "{a:activatedKind} is activated that targets {p:pick}",
      ({ a, p }): Condition[] => [
        ...a,
        { chainLink: { flags: ["CARD_TARGET"] } },
        {
          atLeast: 1,
          of: {
            among: {
              cards: { who: "CHAIN_LINK_TARGETS" },
              card: { places: [...new Set(Object.values(p.from).flat())], ...p.card },
            },
          },
        },
      ],
    ],
    [
      "your opponent activates a card or effect",
      (): Condition[] => [OPPONENT_ACTIVATED],
    ],
    [
      "your opponent activates a monster effect",
      (): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { types: ["MONSTER"] } },
      ],
    ],
    [
      "your opponent activates a monster effect on the {l:placeList}",
      ({ l }): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { types: ["MONSTER"], from: l.places } },
      ],
    ],
    [
      "your opponent activates a card effect in the {l:placeList}",
      ({ l }): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { from: l.places } },
      ],
    ],
    [
      "your opponent activates a Spell / Trap Card or effect",
      (): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { types: ["SPELL", "TRAP"] } },
      ],
    ],
    [
      "your opponent activates a card or effect on the field",
      (): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { from: ["ONFIELD"] } },
      ],
    ],
    [
      "an opponent's monster activates its effect",
      (): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { types: ["MONSTER"] } },
      ],
    ],
    [
      "a monster your opponent controls activates its effect",
      (): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { types: ["MONSTER"], from: ["MZONE"] } },
      ],
    ],
    [
      "a monster on the field activates its effect , or when a Spell / Trap that is already face-up on the field activates its effect",
      (): Condition[] => [
        {
          any: [
            { chainLink: { types: ["MONSTER"], from: ["MZONE"] } },
            {
              all: [
                { chainLink: { types: ["SPELL", "TRAP"], from: ["ONFIELD"] } },
                { not: { chainLink: { effectTypes: ["ACTIVATE"] } } },
              ],
            },
          ],
        },
      ],
    ],
    [
      "{s:quantifiedCards} activates its effect on the field",
      ({ s }): Condition[] => [
        { chainLink: { types: ["MONSTER"], from: ["MZONE"] } },
        {
          is: {
            cards: { who: "CHAIN_LINK_CARD" },
            filter: withoutMonster(s.noun.card),
          },
        },
      ],
    ],
    [
      "a monster effect is activated that targets {p:pick} ( and no other cards )",
      ({ p }): Condition[] => [
        { chainLink: { types: ["MONSTER"], flags: ["CARD_TARGET"] } },
        {
          compare: {
            value: { countOf: { cards: { who: "CHAIN_LINK_TARGETS" } } },
            is: "EQUAL",
            to: p.count.max,
          },
        },
        {
          is: {
            cards: { who: "CHAIN_LINK_TARGETS" },
            filter: {
              places: [...new Set(Object.values(p.from).flat())],
              ...p.card,
            },
          },
        },
      ],
    ],
    [
      "a card or effect is activated in response to another card or effect activation",
      (): Condition[] => [{ chainLink: { link: "PREVIOUS", exists: true } }],
    ],
  ],

  /**
   * What kind of activation: a Spell/Trap Card is a card's own activation (EFFECT_TYPE_ACTIVATE), which only Spells and
   * Traps have; a "Spell/Trap Card or effect" is any of theirs; a monster effect is any monster's.
   */
  activatedKind: [
    ["a card or effect", (): Condition[] => []],
    ...[
      "a Spell / Trap Card , or monster effect ,",
      "a Spell / Trap Card , or monster effect",
      "a Spell Card , Trap Card , or monster effect",
    ].map(
      (words): Pattern => [
        words,
        (): Condition[] => [
          {
            any: [
              { chainLink: { effectTypes: ["ACTIVATE"] } },
              { chainLink: { types: ["MONSTER"] } },
            ],
          },
        ],
      ],
    ),
    [
      "a Spell / Trap Card",
      (): Condition[] => [{ chainLink: { effectTypes: ["ACTIVATE"] } }],
    ],
    [
      "a Spell / Trap Card or effect",
      (): Condition[] => [{ chainLink: { types: ["SPELL", "TRAP"] } }],
    ],
    ...(
      [
        ["Spell", "SPELL"],
        ["Trap", "TRAP"],
      ] as const
    ).map(
      ([word, type]): Pattern => [
        `a ${word} Card`,
        (): Condition[] => [
          { chainLink: { effectTypes: ["ACTIVATE"], types: [type] } },
        ],
      ],
    ),
    ...["a monster effect", "a monster's effect"].map(
      (words): Pattern => [
        words,
        (): Condition[] => [{ chainLink: { types: ["MONSTER"] } }],
      ],
    ),
  ],

  // ---- conditions ----
  /** One condition, or two joined by \"and\" (\"your opponent controls a monster and you control no monsters\"). */
  condition: [
    ["{c:conditionClause}", ({ c }) => c],
    ["{a:conditionClause} and {b:conditionClause}", ({ a, b }) => merge(a, b)],
  ],
  conditionClause: [
    [
      "you control {s:quantifiedCards}",
      ({ s }): Fragment => requires(control(s.noun, FIELD("OWN"))),
    ],
    [
      "you control {p:pick}",
      ({ p }): Fragment =>
        requires({
          atLeast: 1,
          of: {
            matching: {
              count: 1,
              from: p.from,
              card: p.card,
              targetable: false,
            },
          },
        }),
    ],
    [
      "you control no {x:cardNoun}",
      ({ x }): Fragment => requires({ not: control(x, FIELD("OWN")) }),
    ],
    [
      "you control {n:number} or more {x:cardPhrase}",
      ({ n, x }): Fragment => requires(control(x, FIELD("OWN"), n)),
    ],
    // The opponent's side, as \"you control\" is for the player's own
    [
      "your opponent controls {s:quantifiedCards}",
      ({ s }): Fragment | undefined =>
        s.count === "ALL"
          ? undefined
          : requires(control(s.noun, FIELD("OPPONENT"), s.count.min)),
    ],
    [
      "your opponent controls {n:number} or more {x:cardPhrase}",
      ({ n, x }): Fragment => requires(control(x, FIELD("OPPONENT"), n)),
    ],
    [
      "your opponent controls no {x:cardNoun}",
      ({ x }): Fragment => requires({ not: control(x, FIELD("OPPONENT")) }),
    ],
    // Only one side has them
    [
      "only your opponent controls {s:quantifiedCards}",
      ({ s }): Fragment | undefined =>
        s.count === "ALL"
          ? undefined
          : requires(control(s.noun, FIELD("OPPONENT"), s.count.min), {
              not: control(s.noun, FIELD("OWN")),
            }),
    ],
    [
      "your opponent controls more {x:cardNoun} than you do",
      ({ x }): Fragment =>
        requires({
          compare: {
            value: countOf(x, FIELD("OPPONENT")),
            is: "MORE",
            to: countOf(x, FIELD("OWN")),
          },
        }),
    ],
    [
      "this card is in the center Main Monster Zone",
      (): Fragment => requires(thisIs(center())),
    ],
    [
      "in the center Main Monster Zone",
      (): Fragment => requires(thisIs(center())),
    ],
    [
      "this card is in your {l:placeList}",
      ({ l }): Fragment => ({ where: l.places }),
    ],
    [
      "this card is in your {l:placeList} , except the turn it was sent there",
      ({ l }): Fragment => ({
        where: l.places,
        requires: [{ not: thisIs({ states: ["ARRIVED_THIS_TURN"] }) }],
      }),
    ],
    [
      "this card is on the field or in the GY",
      (): Fragment => ({ where: ["ONFIELD", "GRAVE"] }),
    ],
    ["{g:gyTurnCondition}", ({ g }) => g],
    // Life Points: "is" or "are", as texts write both
    ...(
      [
        ["lower than", "LESS"],
        ["higher than", "MORE"],
        ["less than or equal to", "AT_MOST"],
      ] as const
    ).flatMap(([words, is]): Pattern[] =>
      ["are", "is"].map((verb): Pattern => [
        `your LP ${verb} ${words} your opponent's`,
        (): Fragment => lifePoints(is),
      ]),
    ),
    // Where this card is, without it: "This card's name becomes "Dark Magician" while on the field or in the GY"
    ["{h:selfPlaces}", ({ h }): Fragment => ({ where: h })],
    ["it is {h:selfPlaces}", ({ h }): Fragment => ({ where: h })],
    // A Continuous Trap is in a Spell & Trap Zone
    [
      "this card is a Continuous Trap",
      (): Fragment => ({
        where: ["SZONE"],
        requires: [thisIs({ allTypes: ["CONTINUOUS", "TRAP"] })],
      }),
    ],
    [
      "this {f:frame} Summoned monster is on the field",
      ({ f }): Fragment => requires(summonedBy(f)),
    ],
    [
      "you have no card in your other Pendulum Zone",
      (): Fragment =>
        requires({
          not: control(
            { card: { states: ["NOT_SELF"] }, monster: false },
            where("OWN", ["PZONE"]),
          ),
        }),
    ],
    // Each time, once: a monster Summoned twice is two
    [
      "your opponent Normal or Special Summoned {n:number} or more monsters this turn",
      ({ n }): Fragment =>
        requires({
          atLeast: n,
          of: {
            cards: happened(["SUMMON_SUCCESS", "SPSUMMON_SUCCESS"], {
              summonedByPlayer: "OPPONENT",
            }),
          },
        }),
    ],
    [
      "{a:amount} is more than {b:amount}",
      ({ a, b }): Fragment =>
        requires({ compare: { value: a, is: "MORE", to: b } }),
    ],
    [
      "{s:quantifiedCards} is on the field",
      ({ s }): Fragment => requires(control(s.noun, FIELD("BOTH"))),
    ],
    [
      "{s:quantifiedCards} is in your GY",
      ({ s }): Fragment => requires(control(s.noun, where("OWN", ["GRAVE"]))),
    ],
    // In the opponent's places (pickOf makes a property seen on the field mean face-up)
    [
      "your opponent has {s:quantifiedCards} in their {l:placeList}",
      ({ s, l }): Fragment =>
        requires(control(s.noun, where("OPPONENT", l.places))),
    ],
    [
      "you have {s:quantifiedCards} in your GY",
      ({ s }): Fragment => requires(control(s.noun, where("OWN", ["GRAVE"]))),
    ],
    // A face-down monster doesn't show its Type
    [
      "you have {n:number} or more different Monster Types on your field",
      ({ n }): Fragment =>
        requires({
          atLeast: n,
          of: {
            different: {
              cards: {
                all: { from: { own: ["MZONE"] }, card: { states: ["FACEUP"] } },
              },
              by: "RACE",
            },
          },
        }),
    ],
    [
      "this card has {s:quantifiedCards} as material",
      ({ s }): Fragment => requires(hasMaterial(s)),
    ],
    [
      "the detached material was {s:quantifiedCards}",
      ({ s }): Fragment =>
        requires({
          is: { cards: backTo("DETACH"), filter: withoutMonster(s.noun.card) },
        }),
    ],
    [
      "you control this Normal Summoned / Set card",
      (): Fragment => requires(summonedBy("NORMAL")),
    ],
    [
      "this card was {h:happenings} this turn",
      ({ h }): Fragment | undefined => {
        const summoned = summonedThisTurn(h);
        return summoned && requires(summoned);
      },
    ],
    [
      "this card was activated this turn",
      (): Fragment => requires(thisIs({ states: ["ACTIVATED_THIS_TURN"] })),
    ],
    [
      "this card is equipped with {e:equippedFilter}",
      ({ e }): Fragment => requires(thisIs(e)),
    ],
    [
      "this card is not equipped with {e:equippedFilter}",
      ({ e }): Fragment => requires({ not: thisIs(e) }),
    ],
    [
      "equipped with {e:equippedFilter}",
      ({ e }): Fragment => requires(thisIs(e)),
    ],
  ],
  /**
   * In the GY since this turn ("this card is in the GY because it was sent there this turn"), and where it was sent
   * from ("from the hand or field", "from your field": it was on its player's field).
   */
  gyTurnCondition: [
    ...["the GY", "your GY"].flatMap((gy): Pattern[] => [
      [
        `this card is in ${gy} because it was sent there this turn`,
        (): Fragment => arrivedInGy({}),
      ],
      [
        `this card is in ${gy} because it was sent there from the {l:placeList} this turn`,
        ({ l }): Fragment => arrivedInGy({ wasIn: l.places }),
      ],
      [
        `this card is in ${gy} because it was sent there from your {l:placeList} this turn`,
        ({ l }): Fragment => arrivedInGy({ wasIn: l.places, wasController: "OWN" }),
      ],
    ]),
  ],
  /** Where this card is, said without it. */
  selfPlaces: [
    ["on the field", (): Place[] => ["ONFIELD"]],
    ["in the {l:placeList}", ({ l }): Place[] => l.places],
    ["in the Monster Zone", (): Place[] => ["MZONE"]],
    ["in the Field Zone", (): Place[] => ["FZONE"]],
    ["on the field or in the GY", (): Place[] => ["ONFIELD", "GRAVE"]],
    // An effect of a card on the field applies only while it is face-up there, so "face-up" says no more (a Gemini
    // monster's "treated as a Normal Monster while face-up on the field or in the GY")
    ["face-up on the field or in the GY", (): Place[] => ["ONFIELD", "GRAVE"]],
    ["in the hand or on the field", (): Place[] => ["HAND", "ONFIELD"]],
  ],
};
