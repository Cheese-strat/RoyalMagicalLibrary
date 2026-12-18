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
  Side,
  Value,
} from "../../../lib/cardSchema.js";
import { holds } from "../../../lib/ruled.js";
import { type Grammar, NoReading, type Pattern } from "../engine.js";
import {
  BACK,
  BACK_ONE,
  backTo,
  BATTLE_PHASE,
  both,
  center,
  control,
  countOf,
  type Draft,
  forPlayer,
  given,
  type Noun,
  located,
  MAIN_PHASE,
  materialsInclude,
  NOT_DAMAGE_STEP,
  one,
  OPPONENT_ACTIVATED,
  type PartDraft,
  PICKED,
  type PickDraft,
  pickOf,
  placesFor,
  reveals,
  self,
  SOFT,
  summonedBy,
  take,
  THIS,
  thisIs,
  type Where,
  withoutMonster,
} from "../phrases.js";
import {
  type Fragment,
  type Rule,
  type Some,
  where,
  FIELD,
  IN_DECLARED_ZONE,
  merge,
  requires,
  continuous,
  happened,
  hasMaterial,
  listPatterns,
  commaTailPatterns,
  onCards,
  pointedTo,
  ADDS_FROM_DECK,
} from "./shared.js";

/** A side's zones on the field, each a part of it ("in your Main Monster Zone", "in your Spell & Trap Zone"). */
const FIELD_ZONES: Place[] = ["MZONE", "SZONE", "FZONE", "PZONE"];

/**
 * Checks of one chain link, as one: what an activation is ("a monster effect") and what else it must be ("in the hand")
 * are one chainLink when no check is said twice; any other condition stays as it is.
 */
function oneLink(conditions: Condition[]): Condition[] {
  const links = conditions.filter((c): c is Extract<Condition, { chainLink: unknown }> => "chainLink" in c && !c.chainLink.link);
  const keys = links.flatMap((c) => Object.keys(c.chainLink));
  if (links.length < 2 || new Set(keys).size !== keys.length) return conditions;
  return [
    { chainLink: Object.assign({}, ...links.map((c) => c.chainLink)) },
    ...conditions.filter((c) => !links.includes(c as (typeof links)[number])),
  ];
}

/**
 * "when that Spell resolves": the chain link resolving is one this card saw activated, face-up on the field (YGOPro's
 * aux.chainreg flag): its chainLink checks, or one of its own, say activatedWhileOnField.
 */
function seenActivated(requires: Condition[] = []): Condition[] {
  const at = requires.findIndex((c) => "chainLink" in c && !c.chainLink.link);
  if (at === -1) return [...requires, { chainLink: { activatedWhileOnField: true } }];
  return requires.map((c, i) => (i === at && "chainLink" in c ? { chainLink: { ...c.chainLink, activatedWhileOnField: true } } : c));
}

/** Pure `requires` fragment as one Condition, or undefined when the fragment carries anything else (such as `where`). */
const pureRequires = (f: Fragment): Condition | undefined =>
  Object.keys(f).some((key) => key !== "requires") || !f.requires?.length
    ? undefined
    : f.requires.length === 1
      ? f.requires[0]
      : { all: f.requires };

/**
 * Orthogonal control, possession, and existence `conditionClause` patterns over the five quantity forms
 * (`{s:quantifiedCardsOr}`, `{x:cardName}`, `no {x:cardPhrase}`, `{n:number} or more {x:cardPhrase}`,
 * `{n:number} or fewer {x:cardPhrase}`) for a phrase shape and place resolver.
 */
function conditionCardChecks<S extends Record<string, unknown>>(
  pattern: (qty: string) => string,
  placeOf: (slots: S) => Where | undefined,
  someCount: (s: Some) => number | undefined = (s) => (s.count === "ALL" ? undefined : s.count.min),
): Pattern[] {
  const withPlace = (slots: S, build: (at: Where) => Condition | undefined): Fragment | undefined => {
    const at = placeOf(slots);
    const cond = at && build(at);
    return cond && requires(cond);
  };
  return [
    [
      pattern("{s:quantifiedCardsOr}"),
      (slots: { s: Some } & S) =>
        withPlace(slots, (at) => {
          const k = someCount(slots.s);
          return k === undefined ? undefined : control(slots.s.noun, at, k);
        }),
    ],
    [
      pattern("{s:quantifiedCardsOr} , except {e:cardNames}"),
      (slots: { s: Some; e: number[] } & S) =>
        withPlace(slots, (at) => {
          const k = someCount(slots.s);
          return k === undefined
            ? undefined
            : control({ ...slots.s.noun, card: both(slots.s.noun.card, { none: [{ names: slots.e }] }) }, at, k);
        }),
    ],
    [
      pattern("{x:cardName}"),
      (slots: { x: number[] } & S) =>
        withPlace(slots, (at) => control({ card: { names: slots.x }, monster: false }, at)),
    ],
    [
      pattern("no {x:cardPhrase}"),
      (slots: { x: Noun } & S) =>
        withPlace(slots, (at) => ({ not: control(slots.x, at) })),
    ],
    [
      pattern("{n:number} or more {x:cardPhrase}"),
      (slots: { n: number; x: Noun } & S) =>
        withPlace(slots, (at) => control(slots.x, at, slots.n)),
    ],
    ...["fewer", "less"].map(
      (word): Pattern => [
        pattern(`{n:number} or ${word} {x:cardPhrase}`),
        (slots: { n: number; x: Noun } & S) =>
          withPlace(slots, (at) => ({ not: control(slots.x, at, slots.n + 1) })),
      ],
    ),
  ];
}

/** An activation that targets, at least one of its targets one of these. */
const targeting = (p: PickDraft): Condition[] => [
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
];

/** What an event happened to: this card, or any card that matches. */
interface Subject {
  self: boolean;
  card: CardFilter;
  /** Its words say it is a monster ("this Fusion Summoned card"): the field it was on is a Monster Zone. */
  monster?: boolean;
  /** "you control", "an opponent's": whose field it is, or was, on. */
  side?: "OWN" | "OPPONENT";
  /** "on the field": on either field when it happened (wasIn ONFIELD when leaving). */
  onField?: boolean;
  /** The card this card keeps targeting ("that monster", after "Activate this card by targeting"): CARD_IT_TARGETS. */
  kept?: true;
  /** The monster this card equips ("If the equipped monster ..."): EQUIPPED_MONSTER, as the kept target is. */
  equipped?: true;
  /**
   * Which Monster Zones ("an opponent's monster in the Extra Monster Zone"): where it is, or where it was for an event
   * that takes it from there (PREVIOUS_SEQUENCE).
   */
  zone?: CardFilter;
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
  /** The monster destroyed by battle when a monster destroys another by battle (SELF: BATTLE_DESTROYING; ANY: BATTLE_DESTROYED with reasonCard). */
  battleVictim?: CardFilter;
  /** It happens in the Damage Step, where an effect on it can be activated. */
  damageStep?: boolean;
  /** Its card did it as the attacker ("destroys a monster by its attack"): said of one card, not of any that match. */
  byItsAttack?: boolean;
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
  if (!subject.self && !subject.kept && !subject.equipped && happening.some((each) => each.byItsAttack)) return undefined;
  if (
    !subject.self &&
    !subject.kept &&
    !subject.equipped &&
    happening.length === 1 &&
    happening[0].battleVictim
  ) {
    const reasonCard = fieldOf(
      both(
        both(subject.card, subject.side ? { controller: subject.side, places: ["ONFIELD"] } : { places: ["ONFIELD"] }),
        subject.zone ?? {},
      ),
      true,
    );
    return {
      events: ["BATTLE_DESTROYED"],
      eventOf: "ANY",
      requires: [
        {
          eventCards: {
            count: 1,
            card: { ...happening[0].battleVictim, reasonCard },
          },
        },
      ],
    };
  }
  if ((subject.kept || subject.equipped) && happening.some((each) => each.battleVictim)) return undefined;
  // The card this card targets, or the monster it equips: one of the event's cards, while the relation still holds as it
  // happens (the scripts' eg:IsContains(e:GetHandler():GetFirstCardTarget()), eg:GetFirst()==e:GetHandler():GetEquipTarget()).
  // Only what happens to it plainly reads ("is destroyed", "leaves the field", "destroys a monster by its attack": it was
  // the attacker): what it was as it happened isn't followed yet
  if (subject.kept || subject.equipped) {
    const held: CardRef = { who: subject.equipped ? "EQUIPPED_MONSTER" : "CARD_IT_TARGETS" };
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
            { contains: { group: { who: "EVENT_CARDS" }, card: held } },
            ...(happening.some((each) => each.byItsAttack) ? [{ same: [{ who: "ATTACKER" }, held] } as Condition] : []),
          ],
        }
      : undefined;
  }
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
      : subject.onField
        ? each.leaves
          ? { wasIn: ["ONFIELD"] }
          : { places: ["ONFIELD"] }
        : {};
    const named = each.monsters ? withoutMonster(subject.card) : subject.card;
    // A monster flipped face-up was in the position its words give before it was flipped ("Each time a face-down Defense
    // Position monster is flipped face-up"): it is face-up once the event has happened
    const { positions, ...unpositioned } = named;
    const own = each.event === "FLIP" && positions ? { ...unpositioned, wasPositions: positions } : named;
    // A side's field it left is already where it was (fieldOf: its Monster Zone)
    const zone: CardFilter = !subject.zone
      ? {}
      : each.leaves
        ? {
            ...(subject.side ? {} : { wasIn: subject.zone.places }),
            numbers: { PREVIOUS_SEQUENCE: subject.zone.numbers!.SEQUENCE },
          }
        : subject.zone;
    const card = fieldOf(
      both(both(both(own, field), zone), each.card ?? {}),
      subject.monster,
    );
    const rest = each.requires ?? [];
    if (subject.self)
      return [
        ...(Object.keys(card).length ? [thisIs(card)] : []),
        ...(each.unless ? [{ not: thisIs(each.unless) }] : []),
        ...(each.byItsAttack ? [{ same: [{ who: "ATTACKER" }, THIS] } as Condition] : []),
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
function battling(subject: Subject, other: Condition[] = [], vsOpponent = false): Battle | undefined {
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
  // A monster battling an opponent's monster is necessarily its player's own (Tiki Curse: "if another Trap Card that is
  // a monster battles an opponent's monster")
  if (subject.side !== "OWN" && !(vsOpponent && subject.side === undefined)) return undefined;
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

/**
 * Instead of its player's normal draw: a trigger in their Draw Phase before it (PREDRAW), whose activation gives that
 * draw up (Konami's FAQ of Sylvan Waterslide: "a chain link made before the draw in your Draw Phase; activating it, you
 * can no longer conduct that turn's normal draw").
 */
const NORMAL_DRAW_REPLACED: Fragment = {
  events: ["PREDRAW"],
  eventOf: "ANY",
  requires: [{ turn: "OWN" }],
  replaces: { normalDraw: true },
};
/** Damage a player would take, which a replacement or a rule replaces: whose, why, and what else must hold (the battle it is from). */
interface DamageReplaced {
  player: Side;
  reasons: string[];
  requires: Condition[];
}

/** A replaced destruction (EffectSchema.replaces of a DESTROY_REPLACE). */
type DestroyReplaced = Extract<Replacement, { card: CardFilter; count: Count }>;
/** A replaced cost (EffectSchema.replaces of a COST_REPLACE), before how much of it is replaced. */
type CostReplaced = Omit<Extract<Replacement, { cost: unknown }>, "count">;
/**
 * The costs a replacement replaces, as printed after "would", with what they pay: "discard" (a card from the hand,
 * which says nothing more), "discard, or send a card(s) from your hand to the GY" (Revealer of the Ice Barrier),
 * "Tribute a monster(s)", "banish a card(s) from your hand".
 */
const COST_MOVES: readonly [string, MoveName | MoveName[], ("HAND" | "MZONE")?][] = [
  ["discard", "DISCARD"],
  ["discard , or send {p:quantifiedCards} from your hand to the GY ,", ["DISCARD", "TO_GRAVE"], "HAND"],
  ["discard , or send {p:quantifiedCards} from your hand to the GY", ["DISCARD", "TO_GRAVE"], "HAND"],
  ["Tribute {p:quantifiedCards} you control", "TRIBUTE", "MZONE"],
  ["Tribute {p:quantifiedCards}", "TRIBUTE"],
  ["banish {p:quantifiedCards} from your hand", "BANISH", "HAND"],
];
/** A replaced cost, of the cards it would pay ("a monster(s)": any one or more of them), for an activation. */
function costOf(
  cost: MoveName | MoveName[],
  { p }: { p?: Some },
  forEffect: CostReplaced["forEffect"],
  fromPlace?: "HAND" | "MZONE",
): CostReplaced | undefined {
  const paid = p && oneOf(p);
  if (p && !paid) return undefined;
  const card =
    paid &&
    (fromPlace === "MZONE"
      ? yourMonster(paid.card)
      : cost === "TRIBUTE"
        ? withoutMonster(paid.card)
        : fromPlace === "HAND"
          ? { ...paid.card, places: ["HAND" as const] }
          : paid.card);
  return { cost, ...(card && Object.keys(card).length ? { card } : {}), forEffect };
}
/** The monsters whose effect a cost is paid for, as printed before "would" ("an Xyz Monster you control"). */
const COST_PAYERS = ["{s:quantifiedCards} you control", "your {x:cardNoun}"];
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
/** Its player's LP compared with their opponent's or a number. */
const lifePoints = (is: Comparison, to: Value = { lifePoints: "OPPONENT" }): Fragment =>
  requires({ compare: { value: { lifePoints: "OWN" }, is, to } });

/** Its first move takes cards a pronoun names ("it", "them", "that card"), before it has cost, targeted or done anything. */
const opensWithPronoun = (act: Fragment): boolean =>
  !act.cost?.length &&
  !act.targets?.length &&
  String(
    (act.does?.[0]?.moves?.[0]?.cards as { ref?: string } | undefined)?.ref,
  ).startsWith("?back");

/** A standalone "This card gains ATK equal to ..." with no header/cost/targets is a continuous rule (applied), never an unheadered Spell activation. */
const isSelfContinuousStatGain = (act: Fragment): boolean => {
  if (act.cost?.length || act.targets?.length || act.does?.length !== 1) return false;
  const part = act.does[0];
  if (part.optional || part.mode !== undefined || part.moves.length !== 1) return false;
  const move = part.moves[0];
  return (
    move.move === "GIVE_EFFECT" &&
    move.cards === THIS &&
    move.until?.length === 1 &&
    move.until[0] === "LEAVES_FIELD_OR_FLIPS"
  );
};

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
 * This card is a monster Special Summoned by its own effect, as a Spell or Trap that Summons itself as one ("If Summoned
 * this way, this card cannot attack."; SUMMON_VALUE_SELF): in a Monster Zone, Summoned that way.
 */
const SUMMONED_THIS_WAY: Fragment = { where: ["MZONE"], requires: [thisIs({ summonedBy: ["SELF"] })] };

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
    ["{a:act}", ({ a }): Draft | undefined => (opensWithPronoun(a) || isSelfContinuousStatGain(a) ? undefined : a)],
    // Continuous effects: what applies while their conditions hold
    ["{a:applied} .", ({ a }): Draft => continuous(a)],
    ["While {c:condition} , {a:applied} .", ({ c, a }): Draft => continuous(a, c)],
    ...(
      [
        ["during your turn", { turn: "OWN" }],
        ["during your opponent's turn", { turn: "OPPONENT" }],
      ] as [string, Condition][]
    ).flatMap(([during, cond]): Pattern[] => [
      [
        `While {c:condition} , {a:applied} ${during} .`,
        ({ c, a }): Draft => continuous(a, merge(c, requires(cond))),
      ],
      [
        `${during} , while {c:condition} , {a:applied} .`,
        ({ c, a }): Draft => continuous(a, merge(c, requires(cond))),
      ],
    ]),
    ["{a:applied} , while {c:conditionClause} .", ({ a, c }): Draft => continuous(a, c)],
    ["{a:applied} while {c:conditionClause} .", ({ a, c }): Draft => continuous(a, c)],
    ["If {c:conditionClause} , {a:applied} .", ({ c, a }): Draft => continuous(a, c)],
    // A condition, where "If Summoned this way:" alone is a trigger (header)
    ["If Summoned this way , {a:applied} .", ({ a }): Draft => continuous(a, SUMMONED_THIS_WAY)],
    // One count shared by every card it reaches each turn (Fateful Adventure's script: a field INDESTRUCTABLE_COUNT with SetCountLimit(1))
    ["Once per turn , {a:sharedFirstTimeRule} .", ({ a }): Draft => continuous(a, { limit: SOFT })],
    [
      "Once per opponent's turn , {a:sharedFirstTimeRule} .",
      ({ a }): Draft => continuous(a, { limit: SOFT, requires: [{ turn: "OPPONENT" }] }),
    ],
    // Continuous once-while-face-up no-Tribute Normal Summon (Rahamu, Envoy of the Sacred Tome: EFFECT_SUMMON_PROC from MZONE)
    ...(
      [
        ["Once , while this card is face-up on the field ,", false],
        ["Once , while this {f:frame} Summoned card is face-up on the field ,", true],
      ] as const
    ).map(([lead, framed]): Pattern => [
      `${lead} you can Normal Summon 1 {x:cardPhrase} without Tributing .`,
      ({ f, x }: { f?: string; x: Noun }): Draft | undefined =>
        x.monster
          ? continuous(
              [
                {
                  effect: "SUMMON_PROC",
                  to: { places: { own: ["HAND"] } },
                  cards: withoutMonster(x.card),
                  noTurnReset: true,
                },
              ],
              {
                limit: { ...SOFT, per: "WHILE_FACE_UP" },
                where: ["MZONE"],
                ...(framed && f ? { requires: [summonedBy(f)] } : {}),
              },
            )
          : undefined,
    ]),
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
    // Galaxy-Eyes Antimatter Dragon: "Any battle damage this card inflicts to your opponent while it has material is halved."
    ...(
      [
        ["halved", "HALF_DAMAGE"],
        ["doubled", "DOUBLE_DAMAGE"],
      ] as const
    ).map(([word, value]): Pattern => [
      `Any battle damage this card inflicts to your opponent while it has material is ${word} .`,
      (): Draft =>
        continuous(
          [
            {
              effect: "CHANGE_BATTLE_DAMAGE",
              to: "THIS_CARD",
              value,
              requires: [{ player: { which: "EVENT", is: "OPPONENT" } }],
            },
          ],
          requires({ atLeast: 1, of: { cards: { who: "MATERIALS_OF", of: THIS } } }),
        ),
    ]),
    // Applies during any turn in which the opponent has activated a monster effect (from given places): "A Case for K9"
    [
      "{a:applied} during any turn in which your opponent has activated a monster effect .",
      ({ a }): Draft =>
        continuous(
          a,
          requires({
            compare: {
              value: { activations: { player: "OPPONENT", types: ["MONSTER"] } },
              is: "AT_LEAST",
              to: 1,
            },
          }),
        ),
    ],
    [
      "{a:applied} during any turn in which your opponent has activated a monster effect in the {l:placeList} .",
      ({ a, l }): Draft =>
        continuous(
          a,
          requires({
            compare: {
              value: { activations: { player: "OPPONENT", types: ["MONSTER"], from: l.places } },
              is: "AT_LEAST",
              to: 1,
            },
          }),
        ),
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
    // While condition holds, a predicate on this card ("While this card has material, it can attack ...": K9-X "Werewolf")
    [
      "While {c:condition} , it {p:predicates} .",
      ({ c, p }): Draft =>
        continuous(
          (p as Rule[]).map((rule) => ({ ...rule, to: "THIS_CARD" })),
          c,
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
    // Extra Link Material from hand or opponent's field (Zenna's Deceiving Doll Maidens, Underworld Goddess: CONDITION)
    [
      "You can also use {n:number} {x:cardPhrase} in your {l:placeList} as material to Link Summon this card .",
      ({ n, x, l }): Draft => ({
        ...continuous(
          [
            {
              effect: "EXTRA_LINK_MATERIAL",
              to: { places: { own: l.places } },
              cards: withoutMonster(x.card),
              value: n,
            },
          ],
          { where: ["EXTRA"] },
        ),
        kind: "CONDITION",
      }),
    ],
    [
      "You can also use {n:number} {x:cardPhrase} your opponent controls as material to Link Summon this card .",
      ({ n, x }): Draft => ({
        ...continuous(
          [
            {
              effect: "EXTRA_LINK_MATERIAL",
              to: { places: { opponent: ["MZONE"] } },
              cards: withoutMonster(x.card),
              value: n,
            },
          ],
          { where: ["EXTRA"] },
        ),
        kind: "CONDITION",
      }),
    ],
    // Reincarnation Link Summon (Salamangreat Sanctuary, Salamangreat Shrine)
    [
      "If you Link Summon {t:quantifiedCards} , you can use {n:number} {m:cardPhrase} you control with its same name as the entire material .",
      ({ t, n, m }): Draft | undefined =>
        n !== 1
          ? undefined
          : continuous([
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
            ]),
    ],
    // Link Arrow zone locks (Topologic Zeroboros, Gorgon of Zilofthonia: non-effect CONDITION, EFFECT_MUST_USE_MZONE)
    ...(
      [
        ["any Extra Monster Zone this card points to", "NOT_LINKED_EMZONE"],
        ["a zone ( s ) this card points to", "NOT_LINKED"],
        ["a zone this card points to", "NOT_LINKED"],
      ] as const
    ).map(([zoneWords, value]): Pattern => [
      `You cannot Summon / Set monsters to ${zoneWords} .`,
      (): Draft => ({
        ...continuous(
          [{ effect: "MUST_USE_MZONE", to: { players: "OWN" }, value }],
          { where: ["MZONE"] },
        ),
        kind: "CONDITION",
      }),
    ]),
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
          replaces: { ...(e.replaces as DestroyReplaced), ...(i === "ALL" ? {} : { count: i }) },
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
    // Damage replaced: what happens instead, as it would be taken, without a chain (AUTO, as a destruction replacement is)
    ...[", you can", ","].map((can): Pattern => [
      `If {d:replacedDamage} ${can} {r:resolution} instead .`,
      ({ d, r }: { d: DamageReplaced; r: PartDraft[] }): Draft => ({
        kind: "AUTO",
        events: ["DAMAGE_REPLACE"],
        eventOf: "ANY",
        replaces: { damage: { player: d.player, reasons: d.reasons } },
        ...(d.requires.length ? { requires: d.requires } : {}),
        does: can === "," ? r : [{ ...r[0], optional: true }, ...r.slice(1)],
      }),
    ]),
    // Damage made a gain of as much LP: a rule on how it is taken (REVERSE_DAMAGE), with nothing done in its place
    ...["they gain that much LP , instead", "they gain that much LP instead", "gain that much LP , instead", "gain that much LP instead"].map(
      (words): Pattern => [
        `If {d:replacedDamage} , ${words} .`,
        ({ d }: { d: DamageReplaced }): Draft =>
          continuous([
            {
              effect: "REVERSE_DAMAGE",
              to: { players: d.player },
              requires: [{ reasons: d.reasons }, ...d.requires],
            },
          ]),
      ],
    ),
    // A send replaced: cards about to go to the Deck by an effect, which its player can each send elsewhere instead
    // (Madolche Chateau's FAQ: they decide for each of them). What sends them is the effect that caused the event (re)
    ...["returned to the Deck", "shuffled into the Deck"].map((words): Pattern => [
      `If {s:replacedCards} would be ${words} by the effect of {a:article} {c:cardNoun} , you can {r:resolution} instead .`,
      ({ s, c, r }: { s: Replaced; c: { card: CardFilter }; r: PartDraft[] }): Draft => ({
        kind: "AUTO",
        events: ["SEND_REPLACE"],
        eventOf: s.self ? "SELF" : "ANY",
        replaces: { card: both(s.card, { reasons: ["EFFECT"] }), to: ["DECK"], count: "EACH" },
        requires: [{ chainLink: { card: c.card } }],
        does: [{ ...r[0], optional: true }, ...r.slice(1)],
      }),
    ]),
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
        // Replacing a Tribute with an opponent's monster (Rikka Konkon:
        // "Once per turn, if you would Tribute a Plant monster you control to activate a "Rikka" card or effect,
        //  you can Tribute any 1 face-up monster your opponent controls, even though you do not control it.")
        [
          `${opening} {c:replacedCost} , you can Tribute any {p:pick} , even though you do not control it .`,
          ({ c, p }: { c: CostReplaced; p: PickDraft }): Draft | undefined =>
            c.cost === "TRIBUTE" && p.count !== "ALL" && p.count.min === 1 && p.count.max === 1
              ? replacing({
                  c,
                  r: [{ moves: [take("TRIBUTE", p)], optional: false }],
                  i: one,
                })
              : undefined,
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
    // Counter on this card when that Spell resolves (max. 3)"), one activated while this card was on the field
    // (activatedWhileOnField, Cheesestrat 2026-12-09: a schema field)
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
              ? { ...e, events: ["CHAIN_SOLVED"], kind: "AUTO", does, requires: seenActivated(e.requires) }
              : undefined;
          },
        ],
      ),
    ]),
    // Non-chain effect resolving immediately after an activated card or effect resolves (Sky Striker Ace - Kaina; Azamina)
    [
      "Each time {e:event} , {r:resolution} immediately after the card or effect resolves .",
      ({ e, r }): Draft | undefined =>
        e.events?.join() === "CHAINING"
          ? { ...e, events: ["CHAIN_SOLVED"], kind: "AUTO", does: r, requires: seenActivated(e.requires) }
          : undefined,
    ],
    [
      "Each time {e:event} , {r:resolution} when it resolves .",
      ({ e, r }): Draft | undefined =>
        e.events?.join() === "CHAINING"
          ? { ...e, events: ["CHAIN_SOLVED"], kind: "AUTO", does: r, requires: seenActivated(e.requires) }
          : undefined,
    ],
    // Permanent stat/rule change applied to all matching cards when an activated card/effect resolves (Azamina; no overlap with resolution because moves.ts guards ALL without duration)
    [
      "Each time {e:event} , all {x:cardPhrase} {at:fromOrInPlaces} {p:predicates} when it resolves .",
      ({ e, x, at, p }): Draft | undefined => {
        if (e.events?.join() !== "CHAINING") return undefined;
        return {
          ...e,
          events: ["CHAIN_SOLVED"],
          kind: "AUTO",
          does: [
            {
              moves: [
                {
                  move: "GIVE_EFFECT",
                  cards: PICKED,
                  picked: pickOf("ALL", x, at),
                  effect: given(onCards({ to: "THIS_CARD" }, p as Rule[])),
                  until: ["LEAVES_FIELD_OR_FLIPS"],
                },
              ],
              optional: false,
            },
          ],
          requires: seenActivated(e.requires),
        };
      },
    ],
    // Non-chain "when it resolves" after a condition (Angelechy Destrier)
    [
      "While {c:conditionClause} , each time {e:event} , {r:resolution} when it resolves .",
      ({ c, e, r }): Draft | undefined =>
        e.events?.join() === "CHAINING"
          ? (({ requires, ...merged }) => ({ ...merged, events: ["CHAIN_SOLVED"], kind: "AUTO", does: r, requires: seenActivated(requires) }))(
              merge(c, e),
            )
          : undefined,
    ],
    // Brotherhood of the Fire Fist - Horse Prince: post-Summon rest-of-turn lock (AUTO on SPSUMMON_SUCCESS)
    [
      "After you {f:frame} Summon this card , {l:lock} for the rest of the turn .",
      ({ f, l }): Draft => ({
        kind: "AUTO",
        events: ["SPSUMMON_SUCCESS"],
        eventOf: "SELF",
        requires: [summonedBy(f)],
        does: [{ moves: [forPlayer(l)], optional: false }],
      }),
    ],
    // Enneacraft flip-up continuous and non-chain effects ("After this card was flipped face-up, while it is in the Monster Zone, ...")
    [
      "After this card was flipped face-up , while it is in the Monster Zone , {a:applied} .",
      ({ a }): Draft =>
        continuous(a, { where: ["MZONE"], requires: [thisIs({ states: ["FLIPPED_FACE_UP"] })] }),
    ],
    [
      "After this card was flipped face-up , while it is in the Monster Zone , each time {e:event} , {r:resolution} .",
      ({ e, r }): Draft => ({
        ...merge({ where: ["MZONE"], requires: [thisIs({ states: ["FLIPPED_FACE_UP"] })] }, e),
        kind: "AUTO",
        does: r,
      }),
    ],
    [
      "After this card was flipped face-up , while it is in the Monster Zone , your opponent cannot activate cards or effects in response to their card or effect activation .",
      (): Draft => ({
        kind: "AUTO",
        where: ["MZONE"],
        events: ["CHAINING"],
        eventOf: "ANY",
        requires: [thisIs({ states: ["FLIPPED_FACE_UP"] }), OPPONENT_ACTIVATED],
        does: [
          {
            moves: [{ move: "CHAIN_LIMIT", canRespond: "YOU", until: ["THIS_CHAIN_LINK"] }],
            optional: false,
          },
        ],
      }),
    ],
    // Pitch-Black Power Stone: self-destroys continuously once its last counter is removed (c34029630.lua EFFECT_SELF_DESTROY)
    [
      "When the last {c:counter} is removed from this card , destroy it .",
      ({ c }): Draft =>
        continuous([
          {
            effect: "SELF_DESTROY",
            to: "THIS_CARD",
            requires: [{ compare: { value: { counters: c, on: THIS }, is: "EQUAL", to: 0 } }],
          },
        ]),
    ],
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
      ({ f, g }): Draft => ({
        kind: holds("material-restrictions-are-not-effects") ? "CONDITION" : "CONTINUOUS",
        where: [],
        requires: [summonedBy(g), thisIs({ states: ["ARRIVED_THIS_TURN"] })],
        applies: [{ effect: `CANNOT_BE_${f}_MATERIAL`, to: "THIS_CARD", value: 1 }],
      }),
    ],
    // A rule of this card's for the turn it is Summoned ("Cannot attack the turn it is Summoned.")
    [
      "{a:applied} {t:summonedThisTurnLock} .",
      ({ a, t }): Draft | undefined =>
        (a as Applied[]).every((applied) => applied.to === "THIS_CARD")
          ? continuous(a, requires(t))
          : undefined,
    ],
    // A rule of this card's while it was Summoned by a frame ("This Link Summoned card cannot be destroyed by battle or card effects.")
    [
      "This {f:frame} Summoned card {p:predicate} .",
      ({ f, p }): Draft => continuous(onCards({ to: "THIS_CARD" }, p), requires(summonedBy(f))),
    ],
    // Face-up frame-Summoned rule (Diabellze, Heiress of the Winter Raven's Forest: "This face-up Fusion Summoned card cannot be used as Fusion Material.")
    [
      "This face-up {f:frame} Summoned card {p:predicate} .",
      ({ f, p }): Draft =>
        continuous(onCards({ to: "THIS_CARD" }, p), requires(summonedBy(f), thisIs({ states: ["FACEUP"] }))),
    ],
    // Conditional rule on this frame-Summoned card ("While your LP are less than or equal to your opponent's, this Synchro Summoned card is unaffected...": Psychic End Punisher)
    [
      "While {c:condition} , this {f:frame} Summoned card {p:predicate} .",
      ({ c, f, p }): Draft =>
        continuous(onCards({ to: "THIS_CARD" }, p), merge(c, requires(summonedBy(f)))),
    ],
    // Material-checked continuous rules on this card (Black Luster Soldier - Soldier of Chaos, Amazoness Augusta):
    // "If this card was Link Summoned using a Level 7 or higher monster(s) as material, your opponent cannot target it..."
    // "If this card was Fusion Summoned using "Amazoness Empress" or "Amazoness Queen" as material, it can make a second attack..."
    ...["", " ( s )"].map(
      (plural): Pattern => [
        `If this card was {f:frame} Summoned using {s:quantifiedCards}${plural} as material , {r:itRules} .`,
        ({ f, s, r }): Draft =>
          continuous(
            onCards({ to: "THIS_CARD" }, r),
            requires(summonedBy(f), materialsInclude(withoutMonster(s.noun.card))),
          ),
      ],
    ),
    [
      "If this card was {f:frame} Summoned using {x:cardNames} as material , {r:itRules} .",
      ({ f, x, r }): Draft =>
        continuous(
          onCards({ to: "THIS_CARD" }, r),
          requires(summonedBy(f), materialsInclude({ names: x })),
        ),
    ],
    // Field continuous permission to activate 1 Trap/Quick-Play Spell the turn it was Set (Angelechy Endgame Problem)
    ...["", " Card"].map((cardWord): Pattern => [
      `Once per turn , you can activate 1 {x:cardPhrase}${cardWord} the turn it was Set .`,
      ({ x }: { x: Noun }): Draft | undefined => {
        const isTrap = x.card.types?.includes("TRAP");
        const isQp = x.card.allTypes?.includes("QUICKPLAY") || x.card.types?.includes("QUICKPLAY");
        if (!isTrap && !isQp) return undefined;
        return continuous(
          [
            {
              effect: isTrap ? "TRAP_ACT_IN_SET_TURN" : "QP_ACT_IN_SET_TURN",
              to: { places: { own: ["SZONE"] } },
              cards: x.card,
            },
          ],
          { limit: SOFT },
        );
      },
    ]),
    // Trap activation-the-turn-it-was-Set condition with a cost (Maliss <C> MTP-07 / TB-11): non-effect text (CONDITION)
    [
      "You can activate this card the turn it was Set , by {c:gerunds} .",
      ({ c }): Draft => ({
        kind: "CONDITION",
        where: [],
        applies: [{ effect: "TRAP_ACT_IN_SET_TURN", to: "THIS_CARD" }],
        cost: c,
      }),
    ],
    // Trap activation-the-turn-it-was-Set condition with a condition (Artmage Impasto -Recapture-): non-effect text (CONDITION)
    [
      "If {c:conditionClause} , you can activate this card the turn it was Set .",
      ({ c }): Draft | undefined =>
        c.requires?.length
          ? {
              kind: "CONDITION",
              where: [],
              applies: [{ effect: "TRAP_ACT_IN_SET_TURN", to: "THIS_CARD" }],
              requires: c.requires,
            }
          : undefined,
    ],
    // Synchro material substitute ("For a Synchro Summon, you can substitute this card for any 1 "Synchron" Tuner."): non-effect text (CONDITION)
    [
      "For a Synchro Summon , you can substitute this card for any {n:number} {x:cardPhrase} .",
      ({ n, x }): Draft | undefined =>
        n === 1
          ? {
              kind: "CONDITION",
              where: [],
              applies: [{ effect: "SYNCHRO_SUBSTITUTE", to: "THIS_CARD", cards: withoutMonster(x.card) }],
            }
          : undefined,
    ],
    // The turn the opponent activated monster effects from places (Dominus Spark's "During the turn in which your opponent
    // has activated a monster effect in the hand or GY, you can activate this card from your hand")
    [
      "During the turn in which your opponent has activated a monster effect in the {l:placeList} , you can activate this card from your hand .",
      ({ l }): Draft => ({
        kind: "CONDITION",
        where: [],
        applies: [{ effect: "TRAP_ACT_IN_HAND", to: "THIS_CARD" }],
        requires: [
          {
            compare: {
              value: { activations: { player: "OPPONENT", types: ["MONSTER"], from: l.places } },
              is: "AT_LEAST",
              to: 1,
            },
          },
        ],
      }),
    ],
    // Trap activation-from-hand condition (Synchro Emergency, Typhoon): non-effect text (CONDITION)
    [
      "If {c:condition} , you can activate this card from your hand .",
      ({ c }): Draft | undefined =>
        c.requires?.length
          ? {
              kind: "CONDITION",
              where: [],
              applies: [{ effect: "TRAP_ACT_IN_HAND", to: "THIS_CARD" }],
              requires: c.requires,
            }
          : undefined,
    ],
    // Trap activation-from-hand during opponent's Turn 1 Standby Phase (Angelechy Opening to e4)
    [
      "If your opponent goes first , you can also activate this card from your hand during the Standby Phase of their first turn .",
      (): Draft => ({
        kind: "CONDITION",
        where: [],
        applies: [{ effect: "TRAP_ACT_IN_HAND", to: "THIS_CARD" }],
        requires: [
          { compare: { value: { turn: true }, is: "EQUAL", to: 1 } },
          { turn: "OPPONENT" },
          { phase: ["STANDBY"] },
        ],
      }),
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
    // The activated effects of some monsters negated as they resolve, by no chain link (Predaplant Dragostapelia's
    // "Negate the activated effects of your opponent's monsters that have a Predator Counter": EVENT_CHAIN_SOLVING,
    // Duel.NegateEffect(ev), when re:GetHandler() has one)
    ...(
      [
        ["{x:cardPhrase}", undefined],
        ["your opponent's {x:cardPhrase}", "OPPONENT"],
      ] as const
    ).map(([words, side]): Pattern => [
      `Negate the activated effects of ${words} .`,
      ({ x }: { x: Noun }): Draft | undefined =>
        x.monster
          ? {
              kind: "AUTO",
              events: ["CHAIN_SOLVING"],
              eventOf: "ANY",
              does: [{ moves: [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" } }], optional: false }],
              requires: [
                {
                  chainLink: {
                    types: ["MONSTER"],
                    activated: true,
                    card: both(withoutMonster(x.card), side ? { places: ["MZONE"], controller: side } : {}),
                  },
                },
              ],
            }
          : undefined,
    ]),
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
    // Non-chain effect replacement as an opponent's chain link resolves (Cielo, the Night Sky of Raise Moon - No More Bets!)
    ...[
      'When a card or effect activated by your opponent resolves {m:activationMod} , you can make that effect become " {r:resolution} " .',
      'When your opponent\'s activated card or effect {m:activationMod} resolves , you can make that effect become " {r:resolution} " .',
    ].map(
      (words): Pattern => [
        words,
        ({ m, r }): Draft => ({
          kind: "AUTO",
          events: ["CHAIN_SOLVING"],
          eventOf: "ANY",
          requires: [OPPONENT_ACTIVATED, ...m],
          does: [
            {
              moves: [{ move: "CHANGE_EFFECT", parts: r }],
              optional: true,
            },
          ],
        }),
      ],
    ),
    // A monster that used this card as material gains a continuous rule (I:P Masquerena's "A Link Monster that used this
    // card as material cannot be destroyed by your opponent's card effects": EVENT_BE_MATERIAL, GIVE_EFFECT to REASON_CARD)
    [
      "A {f:frame} Monster that used this card as material {p:predicate} .",
      ({ f, p }): Draft => ({
        kind: "AUTO",
        events: ["BE_MATERIAL"],
        eventOf: "SELF",
        requires: [{ is: { cards: THIS, filter: { reasons: [f] } } }],
        does: [
          {
            moves: [
              {
                move: "GIVE_EFFECT",
                cards: { who: "REASON_CARD" },
                effect: continuous(onCards({ to: "THIS_CARD" }, p)),
                until: ["LEAVES_FIELD_OR_FLIPS"],
              },
            ],
            optional: false,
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
  /** Clauses joined by commas, as printed (its event, conditions, phase and limit), then header modifiers. */
  header: [
    ["{c:headerClauses}", ({ c }): Fragment => c],
    [
      "{c:headerClauses} {m:hdrMods}",
      ({ c, m }: { c: Fragment; m: Fragment }): Fragment =>
        m.requires?.length ? merge(c, m) : { ...c, ...m },
    ],
    [
      "{m:hdrMods}",
      ({ m }: { m: Fragment }): Fragment | undefined =>
        m.kind === "QUICK" ? m : undefined,
    ],
    // Its Summon by its own effect, when nothing comes between it and the colon: a trigger, as "If" an event is ("If
    // Summoned this way: You can discard 1 card", or "If you do: You can target ..." after a self-Special-Summon).
    // Before other clauses it is a condition (headerClauses)
    ...["If Summoned this way", "If you do"].map(
      (words): Pattern => [
        words,
        (): Fragment | undefined => {
          const event = happen({ self: true, card: {} }, [summoned("SPSUMMON_SUCCESS", "SELF")]);
          return event && { ...event, delay: true };
        },
      ],
    ),
    // A Flip Effect doesn't miss its timing
    ["FLIP", (): Fragment => ({ kind: "FLIP", delay: true })],
  ],
  /** Stackable header modifiers ("(Quick Effect)", "(except during the Damage Step)", "(even during the Damage Step)", ", you can"). */
  hdrMods: [
    ["{m:hdrMod}", ({ m }): Fragment => m],
    [
      "{a:hdrMod} {b:hdrMods}",
      ({ a, b }: { a: Fragment; b: Fragment }): Fragment => {
        if (
          (a.kind && b.kind) ||
          (a.optional && b.optional) ||
          ((a.damageStep || a.requires?.length) && (b.damageStep || b.requires?.length))
        )
          throw new NoReading("duplicate or conflicting header modifier");
        return {
          ...a,
          ...b,
          ...(a.requires || b.requires
            ? { requires: [...(a.requires ?? []), ...(b.requires ?? [])] }
            : {}),
        };
      },
    ],
  ],
  hdrMod: [
    ["( Quick Effect )", (): Fragment => ({ kind: "QUICK" })],
    ["( except during the Damage Step )", (): Fragment => requires(NOT_DAMAGE_STEP)],
    ["( even during the Damage Step )", (): Fragment => ({ damageStep: true })],
    [", you can", (): Fragment => ({ optional: true })],
  ],
  /** Before the colon, the clauses joined by commas. */
  headerClauses: [
    ["{c:headerClause}", ({ c }) => c],
    ["{c:headerClause} , {rest:headerClauses}", ({ c, rest }) => merge(c, rest)],
    ["If Summoned this way , {rest:headerClauses}", ({ rest }) => merge(SUMMONED_THIS_WAY, rest)],
    // Where this card is, before what happens ("While this card is in your GY, if a ... Link Monster you control is
    // destroyed by battle"), as "..., while this card is in your GY" after it is
    ["While {w:conditionClause} , {rest:headerClauses}", ({ w, rest }) => merge(w, rest)],
  ],
  headerClause: [
    // "If": a trigger that doesn't miss its timing; "When": one that can
    ["If {e:event}", ({ e }): Fragment => ({ ...e, delay: true })],
    // "Each time ...:" with a colon is a Trigger Effect (F.A. Dawn Dragster), distinct from non-chain "Each time ..., place"
    ["Each time {e:event}", ({ e }): Fragment => ({ ...e, delay: true })],
    // Same single event on this card (SELF) or on any matching card (ANY), e.g. Invoked Augoeides:
    // "If this card is Special Summoned, or a monster(s) is Special Summoned to your opponent's field"
    [
      "If {a:event} , or {b:event}",
      ({ a, b }: { a: Fragment; b: Fragment }): Fragment | undefined => {
        if (
          a.events?.length === 1 &&
          b.events?.length === 1 &&
          a.events[0] === b.events[0] &&
          a.eventOf === "SELF" &&
          b.eventOf === "ANY" &&
          !a.eventRequires &&
          !b.eventRequires &&
          b.requires?.length
        ) {
          const selfCond: Condition = a.requires?.length
            ? { all: [{ eventCards: { count: 1, card: { among: [THIS] } } }, ...a.requires] }
            : { eventCards: { count: 1, card: { among: [THIS] } } };
          const anyCond: Condition = b.requires.length === 1 ? b.requires[0] : { all: b.requires };
          return {
            events: a.events,
            eventOf: "ANY",
            requires: [{ any: [selfCond, anyCond] }],
            delay: true,
          };
        }
        return undefined;
      },
    ],
    // Two different events of any cards, each with what it needs: an effect on each, sharing their limit (twins; Kuriboh -
    // Multiply!'s "When your opponent activates a monster effect, or an opponent's monster declares an attack (Quick
    // Effect)": its script registers one effect on EVENT_CHAINING and one on EVENT_ATTACK_ANNOUNCE)
    ...["If", "When"].map(
      (word): Pattern => [
        `${word} {a:event} , or {b:event}`,
        ({ a, b }: { a: Fragment; b: Fragment }): Fragment | undefined => {
          if (
            a.events?.length !== 1 ||
            b.events?.length !== 1 ||
            a.events[0] === b.events[0] ||
            a.eventOf !== "ANY" ||
            b.eventOf !== "ANY" ||
            a.eventRequires ||
            b.eventRequires ||
            Object.keys(a).some((key) => !["events", "eventOf", "requires"].includes(key)) ||
            Object.keys(b).some((key) => !["events", "eventOf", "requires"].includes(key))
          )
            return undefined;
          return {
            events: [a.events[0], b.events[0]],
            eventOf: "ANY",
            eventRequires: { [a.events[0]]: a.requires ?? [], [b.events[0]]: b.requires ?? [] },
            ...(word === "If" ? { delay: true } : {}),
          };
        },
      ],
    ),
    // Two SELF events joined by ", or if " ("If this card is destroyed by battle, or if this card in its owner's
    // possession is destroyed by an opponent's card effect": Aloof Lupine)
    [
      "If {a:event} , or if {b:event}",
      ({ a, b }: { a: Fragment; b: Fragment }): Fragment | undefined => {
        if (a.eventOf !== "SELF" || b.eventOf !== "SELF" || !a.events?.length || !b.events?.length)
          return undefined;
        const setA = new Set(a.events);
        if (b.events.some((ev) => setA.has(ev))) return undefined;
        const eventRequires: Record<string, Condition[]> = {
          ...(a.eventRequires ?? {}),
          ...(b.eventRequires ?? {}),
        };
        if (a.requires?.length) for (const ev of a.events) eventRequires[ev] = [...(eventRequires[ev] ?? []), ...a.requires];
        if (b.requires?.length) for (const ev of b.events) eventRequires[ev] = [...(eventRequires[ev] ?? []), ...b.requires];
        return {
          events: [...a.events, ...b.events],
          eventOf: "SELF",
          ...(Object.keys(eventRequires).length ? { eventRequires } : {}),
          ...(a.damageStep || b.damageStep ? { damageStep: true } : {}),
          delay: true,
        };
      },
    ],
    // SELF event or end of Battle Phase if this card battled (Nightmare-Eyes Restrict; twins() sets eventOf: "ANY" for PHASE_BATTLE)
    [
      "If {a:event} , or at the end of the Battle Phase , if this card battled",
      ({ a }: { a: Fragment }): Fragment | undefined => {
        if (a.eventOf !== "SELF" || !a.events?.length || a.events.includes("PHASE_BATTLE"))
          return undefined;
        const eventRequires: Record<string, Condition[]> = {
          ...(a.eventRequires ?? {}),
          PHASE_BATTLE: BATTLED_THIS_BATTLE_PHASE.requires!,
        };
        if (a.requires?.length)
          for (const ev of a.events) eventRequires[ev] = [...(eventRequires[ev] ?? []), ...a.requires];
        return {
          events: [...a.events, "PHASE_BATTLE"],
          eventOf: "SELF",
          eventRequires,
          ...(a.damageStep ? { damageStep: true } : {}),
          delay: true,
        };
      },
    ],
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
        [
          `${word} {b:battleTriggerEvent} and {c:condition} , ${moment}`,
          ({ b, c }): Fragment => merge(inBattle(b, event), c),
        ],
        [
          `${moment} , ${word.toLowerCase()} {b:battleTriggerEvent} and {c:condition}`,
          ({ b, c }): Fragment => merge(inBattle(b, event), c),
        ],
      ]),
    ),
    ["If {c:condition}", ({ c }): Fragment => c],
    [
      "unless {c:condition}",
      ({ c }): Fragment | undefined => {
        const cond = pureRequires(c);
        return cond && requires({ not: cond });
      },
    ],
    ["only if {c:condition}", ({ c }): Fragment => c],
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
    // Phase/turn followed by where this card is ("During your opponent's turn, while this card is in your GY": Rindbrumm)
    [
      "During {t:phaseOrTurn} , while {w:conditionClause}",
      ({ t, w }): Fragment => merge(t, w),
    ],
    // Instead of the normal draw: only after "During your Draw Phase", so the two are one clause
    ["During your Draw Phase , instead of conducting your normal draw", (): Fragment => NORMAL_DRAW_REPLACED],
    [
      "During your Draw Phase , if {c:condition} , instead of conducting your normal draw",
      ({ c }): Fragment => merge(NORMAL_DRAW_REPLACED, c),
    ],
    ["At {m:battleStepPoint}", ({ m }): Fragment => m],
    // Before anything else is done in the phase (the scripts' not Duel.CheckPhaseActivity()): Pot of Extravagance, Amabie, Gordian Slicer
    [
      "At the start of your Main Phase 1",
      (): Fragment => ({ during: [{ turn: "OWN" }, { phase: ["MAIN1"] }, { phaseStart: true }] }),
    ],
    [
      "At the start of your Main Phase 1 or 2",
      (): Fragment => ({ during: [{ turn: "OWN" }, { phase: ["MAIN1", "MAIN2"] }, { phaseStart: true }] }),
    ],
    ["At the end of the Battle Phase , if this card battled", (): Fragment => BATTLED_THIS_BATTLE_PHASE],
    [
      "At the end of the Battle Phase , if {c:condition}",
      ({ c }): Fragment => ({
        events: ["PHASE_BATTLE"],
        eventOf: "ANY",
        ...c,
      }),
    ],
    ["Once per turn", (): Fragment => ({ limit: SOFT })],
    ["Once per Chain", (): Fragment => ({ limit: { ...SOFT, per: "CHAIN" } })],
    ["Once per battle", (): Fragment => ({ limit: { ...SOFT, per: "BATTLE" } })],
    // Of an effect applied for a turn: once in that turn
    ["Once", (): Fragment => ({ limit: SOFT })],
    [
      "Once per opponent's turn",
      (): Fragment => ({ limit: SOFT, requires: [{ turn: "OPPONENT" }] }),
    ],
    ...[
      "Once while face-up on the field",
      "Once , while this card is face-up on the field",
    ].map(
      (words): Pattern => [words, (): Fragment => ({ limit: { ...SOFT, per: "WHILE_FACE_UP" } })],
    ),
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
    ["either player's Main Phase", (): Fragment => ({ during: [MAIN_PHASE] })],
    // One Main Phase, either player's (Infernal Strike Fighter's "During Main Phase 2 (Quick Effect)")
    ...(
      [
        ["Main Phase 1", "MAIN1"],
        ["Main Phase 2", "MAIN2"],
      ] as const
    ).map(([words, phase]): Pattern => [words, (): Fragment => ({ during: [{ phase: [phase] }] })]),
    [
      "your opponent's Main Phase",
      (): Fragment => ({ during: [{ turn: "OPPONENT" }, MAIN_PHASE] }),
    ],
    ["the Battle Phase", (): Fragment => ({ during: [BATTLE_PHASE] })],
    ["either player's Battle Phase", (): Fragment => ({ during: [BATTLE_PHASE] })],
    [
      "your Battle Phase",
      (): Fragment => ({ during: [{ turn: "OWN" }, BATTLE_PHASE] }),
    ],
    [
      "your opponent's Battle Phase",
      (): Fragment => ({ during: [{ turn: "OPPONENT" }, BATTLE_PHASE] }),
    ],
    // Evilswarm Exciton Knight: "during your Main Phase or your opponent's Battle Phase"
    [
      "your Main Phase or your opponent's Battle Phase",
      (): Fragment => ({
        during: [
          {
            any: [
              { all: [{ turn: "OWN" }, MAIN_PHASE] },
              { all: [{ turn: "OPPONENT" }, BATTLE_PHASE] },
            ],
          },
        ],
      }),
    ],
    ...["the Main or Battle Phase", "the Main Phase or Battle Phase"].map(
      (words): Pattern => [
        words,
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
    ),
    ...(
      [
        ["your", "OWN"],
        ["your opponent's", "OPPONENT"],
      ] as const
    ).flatMap(([whose, turn]) =>
      ["Main or Battle Phase", "Main Phase or Battle Phase"].map(
        (phases): Pattern => [
          `${whose} ${phases}`,
          (): Fragment => ({
            during: [
              { turn },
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
      ),
    ),
    ["your turn", (): Fragment => ({ during: [{ turn: "OWN" }] })],
    [
      "your opponent's turn",
      (): Fragment => ({ during: [{ turn: "OPPONENT" }] }),
    ],
    ["either player's turn", (): Fragment => ({ kind: "QUICK" })],
    // During the turn a card(s) was destroyed by a matching card effect (Whisker Blitzclique)
    ...["your", "your opponent's"].flatMap((whose): Pattern[] =>
      ["card's effect", "card effect"].map((suffix): Pattern => [
        `the turn a card ( s ) was destroyed by ${whose} {x:archetypes} ${suffix}`,
        ({ x }): Fragment => ({
          requires: [
            {
              atLeast: 1,
              of: {
                cards: {
                  happened: {
                    events: ["DESTROYED"],
                    card: {
                      reasons: ["EFFECT"],
                      reasonPlayer: whose === "your" ? "OWN" : "OPPONENT",
                      reasonCard: { archetypes: x },
                    },
                  },
                },
              },
            },
          ],
        }),
      ]),
    ),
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
      // During the Standby/End Phase of the next turn after this card was banished (Paces, Shif, Keaf, Deep Beyond, Topologic Zeroboros)
      ...(
        [
          ["", undefined],
          [" from the Monster Zone", () => ({ wasIn: ["MZONE"] as Place[] })],
          [" from the {l:placeList}", ({ l }: { l: Pick<Where, "places" | "faceUp"> }) => ({ wasIn: l.places })],
          [" by its own effect", () => ({ reasons: ["EFFECT"], reasonCard: { among: [THIS] } })],
        ] as const
      ).map(([fromWords, cardFilter]): Pattern => [
        `the ${word} Phase of the next turn after this card was banished${fromWords}`,
        (slots): Fragment => ({
          events: [event],
          eventOf: "ANY",
          where: ["REMOVED"],
          requires: [
            {
              contains: {
                group: {
                  happened: {
                    events: ["REMOVE"],
                    turnsAgo: 1,
                    ...(cardFilter ? { card: cardFilter(slots as never) } : {}),
                  },
                },
                card: THIS,
              },
            },
          ],
        }),
      ]),
      // During your next Standby/End/Draw Phase after this card was sent from the field to the GY (Zenna's Deceiving Doll Maidens)
      [
        `your next ${word} Phase after this card was sent from the {l:placeList} to the GY`,
        ({ l }): Fragment => ({
          events: [event],
          eventOf: "ANY",
          where: ["GRAVE"],
          requires: [
            { turn: "OWN" },
            {
              any: [1, 2].map((turnsAgo) => ({
                contains: {
                  group: { happened: { events: ["TO_GRAVE"], turnsAgo, card: { wasIn: l.places } } },
                  card: THIS,
                },
              })),
            },
          ],
        }),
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
  battleTriggerEvent: [
    // Attacking a monster of the opponent's, not attacked by one (Borreload Dragon's "At the start of the Damage Step, if
    // this card attacks an opponent's monster"; Topologic Bomber Dragon's "if this card attacked an opponent's monster")
    ...["attacks", "attacked"].map(
      (verb): Pattern => [
        `{s:subject} ${verb} an opponent's monster`,
        ({ s }) => {
          const attacks = attacking(s);
          return attacks && battling(s, [attacks, { exists: { who: "ATTACK_TARGET" } }]);
        },
      ],
    ),
    ...["battles", "battled"].flatMap((verb): Pattern[] => [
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
      ({ s }) => battling(s, [{ exists: { who: "OPPONENT_BATTLING_MONSTER" } }], true),
    ],
    [
      `{s:subject} ${verb} an opponent's {x:cardPhrase}`,
      ({ s, x }) =>
        x.monster && Object.keys(x.card).some((k) => k !== "types")
          ? battling(s, [{ is: { cards: { who: "OPPONENT_BATTLING_MONSTER" }, filter: withoutMonster(x.card) } }], true)
          : undefined,
    ],
    [
      `{s:subject} ${verb} an opponent's monster {z:monsterZoneFilter}`,
      ({ s, z }) =>
        battling(s, [{ is: { cards: { who: "OPPONENT_BATTLING_MONSTER" }, filter: z } }], true),
    ],
  ]),
  ],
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
    [", while this card is banished", (): Fragment => ({ where: ["REMOVED"] })],
    [", and {c:conditionClause}", ({ c }) => c],
    ["and {c:conditionClause}", ({ c }) => c],
    ...EXCEPT_THE_TURN.map(
      (words): Pattern => [`, ${words}`, (): Fragment => notArrivedInGy],
    ),
    // Its event can happen in the Damage Step, and it can be activated there
    [", even during the Damage Step", (): Fragment => ({ damageStep: true })],
    // When it happened, which is when it is activated too, as an "If" trigger is activated at once (Enneapolis's "is
    // flipped face-up during the Main Phase"; its script checks Duel.IsMainPhase())
    ["during the Main Phase", (): Fragment => requires(MAIN_PHASE)],
    ["during your opponent's turn", (): Fragment => requires({ turn: "OPPONENT" })],
    ["during your turn", (): Fragment => requires({ turn: "OWN" })],
    ["only if {c:condition}", ({ c }): Fragment => c],
  ],

  // ---- what happens to cards, as an event ----
  /**
   * What happened, and to what: this card's own event (SELF), or one that happened to any card, which the event's cards
   * must match (ANY). Joined by "or", what happened is one event each, each with what its cards must be.
   */
  event: [
    ["{s:subject} is {h:happenings}", ({ s, h }) => happen(s, h)],
    // Opponent adding card(s) to their hand by their own card effect (Enneacraft - Aiza.LEON)
    [
      "your opponent adds a card ( s ) to their hand by their card effect",
      (): Fragment => ({
        events: ["TO_HAND"],
        eventOf: "ANY",
        requires: [
          { eventCards: { count: 1, card: { controller: "OPPONENT", reasons: ["EFFECT"] } } },
          { player: { which: "REASON", is: "OPPONENT" } },
        ],
      }),
    ],
    // This card as the attacker (Fossil Warrior Skull Knight's "When this attacking card destroys a monster by battle")
    [
      "this attacking card {h:doing}",
      ({ h }) => {
        const happened = happen({ self: true, card: {} }, h);
        return happened && merge(happened, requires({ same: [{ who: "ATTACKER" }, THIS] }));
      },
    ],
    ["{s:subject} {h:doing}", ({ s, h }) => happen(s, h)],
    // Any card that matches but one of this name ("If a "Sky Striker Ace" monster(s) is Normal or Special Summoned, except
    // "Sky Striker Ace - Roze"")
    [
      "{s:subject} is {h:happenings} , except {x:cardName}",
      ({ s, h, x }: { s: Subject; h: Happening; x: number[] }) =>
        s.self || s.kept || s.equipped ? undefined : happen({ ...s, card: both(s.card, { none: [{ names: x }] }) }, h),
    ],
    // Moved as a cost to activate an effect ("If this card is Tributed, or banished, to activate a Spellcaster monster's effect": Genia of the Ring)
    ...[" , to activate", " to activate"].map(
      (sep): Pattern => [
        `{s:subject} is {h:happenings}${sep} {a:activatedKind}`,
        ({ s, h, a }: { s: Subject; h: Happening; a: Condition[] }) => {
          const costHappening: Happening = h.map((each) => ({
            ...each,
            card: both(each.card ?? {}, { reasons: ["COST"] }),
          }));
          const activatedReqs: Condition[] = a.map((cond) =>
            "chainLink" in cond
              ? { chainLink: { ...cond.chainLink, activated: true as const } }
              : cond,
          );
          const base = happen(s, costHappening);
          return base && merge(base, requires(...activatedReqs));
        },
      ],
    ),
    // Moved from places by any of several leaving events ("If this card is sent to the GY, or banished, from the hand or Deck": Curse of Diabell)
    ...["the", "your"].map(
      (whose): Pattern => [
        `{s:subject} is {h:happenings} , from ${whose} {l:placeList}`,
        ({ s, h, l }: { s: Subject; h: Happening; l: Pick<Where, "places" | "faceUp"> }) =>
          h.length > 1 && h.every((each) => each.leaves)
            ? happen(
                s,
                h.map((each) => ({
                  ...each,
                  card: both(each.card ?? {}, { wasIn: l.places }),
                })),
              )
            : undefined,
      ],
    ),
    // Both kinds of words, joined by "or" ("is destroyed by battle, or leaves the field by an opponent's card effect")
    [
      "{s:subject} is {h:happenings} , or {d:doing}",
      ({ s, h, d }: { s: Subject; h: Happening; d: Happening }) => happen(s, [...h, ...d]),
    ],
    // The second only where it was, on its owner's side (Hiita the Fire Charmer, Ablaze's "is destroyed by battle, or is
    // destroyed by an opponent's card effect while in its owner's Monster Zone")
    [
      "{s:subject} is {h:happenings} , or is {g:happenings} while in its owner's Monster Zone",
      ({ s, h, g }: { s: Subject; h: Happening; g: Happening }) =>
        s.self
          ? happen(s, [
              ...h,
              ...g.map((each) => ({ ...each, card: both(each.card ?? {}, { wasIn: ["MZONE"], wasController: "OWN" }) })),
            ])
          : undefined,
    ],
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
      "your opponent {k:summonKinds} Summons {s:quantifiedCards} ( s ) face-up",
      ({ k, s }) => playerSummons("OPPONENT", withCard(k, { states: ["FACEUP"] }), s),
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
    // A player makes a card(s) leave their Deck (Squeeze, the Full Moon of Raise Moon - JACKPOT!)
    ...(
      [
        ["your opponent makes", "their", "OPPONENT"],
        ["you make", "your", "OWN"],
      ] as [string, string, Side][]
    ).flatMap(([actor, whose, side]) =>
      (
        [
          ["", false],
          [" , except by drawing them", true],
        ] as const
      ).map(([exc, noDraw]): Pattern => [
        `${actor} a card ( s ) leave ${whose} Deck${exc}`,
        (): Fragment => ({
          events: ["LEAVE_DECK"],
          eventOf: "ANY",
          requires: [
            {
              eventCards: {
                count: 1,
                card: {
                  wasIn: ["DECK"],
                  wasController: side,
                  ...(noDraw ? { none: [{ reasons: ["DRAW"] }] } : {}),
                },
              },
            },
            { player: { which: "REASON", is: side } },
          ],
        }),
      ]),
    ),
    // Moving cards out of the Main Deck by a player's card (Squeeze, the Full Moon of Raise Moon - JACKPOT!)
    ...(
      [
        ["an opponent's", "an opponent's", "OPPONENT"],
        ["your", "your", "OWN"],
      ] as [string, string, Side][]
    ).flatMap(([owner, byWhose, side]) =>
      ["", " , except by drawing it", " , except by drawing them"].map((exc): Pattern => [
        `${owner} card ( s ) is moved out of the Main Deck by ${byWhose} card${exc}`,
        (): Fragment => ({
          events: ["LEAVE_DECK"],
          eventOf: "ANY",
          requires: [
            {
              eventCards: {
                count: 1,
                card: {
                  wasIn: ["DECK"],
                  wasController: side,
                  ...(exc ? { none: [{ reasons: ["DRAW"] }] } : {}),
                },
              },
            },
            { player: { which: "REASON", is: side } },
          ],
        }),
      ]),
    ),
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
    // Both battlers named as subjects ("When an attack is declared involving this card and an opponent's monster")
    [
      "an attack is declared involving {a:subject} and {b:subject}",
      ({ a, b }): Fragment | undefined => {
        const first = inBattleAs(a);
        const second = inBattleAs(b);
        if (!first || !second) return undefined;
        return {
          events: ["ATTACK_ANNOUNCE"],
          eventOf: "ANY",
          requires: [
            {
              any: [
                { all: [isBattler("ATTACKER", first), isBattler("ATTACK_TARGET", second)] },
                { all: [isBattler("ATTACKER", second), isBattler("ATTACK_TARGET", first)] },
              ],
            },
          ],
        };
      },
    ],
    // Both battlers named ("When an attack is declared involving this card and a monster with 2200 or more ATK")
    ...["a", "an"].map(
      (article): Pattern => [
        `an attack is declared involving {a:subject} and ${article} {x:cardPhrase}`,
        ({ a, x }): Fragment | undefined => {
          const first = inBattleAs(a);
          if (!first) return undefined;
          const second: Battler = { filter: located(withoutMonster(x.card), ["MZONE"]) };
          return {
            events: ["ATTACK_ANNOUNCE"],
            eventOf: "ANY",
            requires: [
              {
                any: [
                  { all: [isBattler("ATTACKER", first), isBattler("ATTACK_TARGET", second)] },
                  { all: [isBattler("ATTACKER", second), isBattler("ATTACK_TARGET", first)] },
                ],
              },
            ],
          };
        },
      ],
    ),
    [
      "an attack is declared involving the equipped monster",
      (): Fragment => ({
        events: ["ATTACK_ANNOUNCE"],
        eventOf: "ANY",
        requires: [involving({ ref: { who: "EQUIPPED_MONSTER" } })],
      }),
    ],
    // Opponent's monster attacking during damage calculation (Kuriboh - Multiply!)
    [
      "during damage calculation when an opponent's monster attacks",
      (): Fragment => ({
        events: ["PRE_DAMAGE_CALCULATE"],
        eventOf: "ANY",
        requires: [{ is: { cards: { who: "ATTACKER" }, filter: { controller: "OPPONENT" } } }],
      }),
    ],
    // Beyond the Pendulum: "2 monsters with different original Levels are Pendulum Summoned at the same time to the zones this card points to"
    [
      "2 monsters with different original Levels are Pendulum Summoned at the same time to the zones this card points to",
      (): Fragment => {
        const filter: CardFilter = { types: ["MONSTER"], summonedBy: ["PENDULUM"], states: ["LINKED_TO_THIS"] };
        return {
          events: ["SPSUMMON_SUCCESS"],
          eventOf: "ANY",
          requires: [
            { atLeast: 2, of: { among: { cards: { who: "EVENT_CARDS" }, card: filter } } },
            {
              compare: {
                value: { countOf: { different: { cards: { who: "EVENT_CARDS" }, by: "ORIGINAL_LEVEL" } } },
                is: "AT_LEAST",
                to: 2,
              },
            },
          ],
        };
      },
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
    // Angelechy Enlisted: control of this face-up card changes
    [
      "the control of this face-up card changes",
      (): Fragment => ({
        events: ["CONTROL_CHANGED"],
        eventOf: "SELF",
        where: ["MZONE"],
        requires: [thisIs({ states: ["FACEUP"] })],
      }),
    ],
    // Vanquish Soul Jiaolong: revealing a card(s) in hand as cost to activate a matching card or effect
    [
      "you reveal a card ( s ) in your hand to activate {a:article} {x:archetypes} card or effect",
      ({ x }): Fragment => ({
        events: ["REVEAL"],
        eventOf: "ANY",
        requires: [
          { eventCards: { count: 1, card: { places: ["HAND"], reasons: ["COST"] } } },
          { player: { which: "REASON", is: "OWN" } },
          { chainLink: { activated: true, card: { archetypes: x } } },
        ],
      }),
    ],
    // Negated card activation sent to GY (Illusion of the Winter Raven Witch, Cyber Emergency)
    ...["an opponent's", "your opponent's"].map(
      (whose): Pattern => [
        `the activation of this card in its owner's possession was negated by ${whose} card effect and sent to your GY`,
        (): Fragment => ({
          events: ["CHAIN_NEGATED"],
          eventOf: "ANY",
          where: ["GRAVE"],
          requires: [
            { same: [{ who: "CHAIN_LINK_CARD" }, THIS] },
            { chainLink: { effectTypes: ["ACTIVATE"] } },
            { player: { which: "EVENT", is: "OWN" } },
            { player: { which: "REASON", is: "OPPONENT" } },
            thisIs({ places: ["GRAVE"] }),
          ],
        }),
      ],
    ),
  ],
  /** What an event happened to. */
  subject: [
    ["this card", (): Subject => ({ self: true, card: {} })],
    // Xyz Monster with attached material before leaving the field (Rikka Queen Strenna: "If this card with Xyz Material is Tributed:")
    ...["this card with Xyz Material", "this card with material"].map(
      (words): Pattern => [
        words,
        (): Subject => ({
          self: true,
          card: { wasIn: ["MZONE"], numbers: { PREVIOUS_MATERIALS: { min: 1 } } },
        }),
      ],
    ),
    // A named card on its own (Immortal Phoenix: "If "The Winged Dragon of Ra" is sent from the field to your GY")
    ["{x:cardName}", ({ x }): Subject => ({ self: false, card: { names: x } })],
    // Where it was, and what it was, as it happened
    [
      "this face-up card",
      (): Subject => ({ self: true, card: { wasPositions: ["FACEUP"] } }),
    ],
    [
      "this Set card",
      (): Subject => ({ self: true, card: { wasPositions: ["FACEDOWN"] } }),
    ],
    ...["this card in your possession", "this card in its owner's possession"].map(
      (words): Pattern => [
        words,
        (): Subject => ({ self: true, card: { wasController: "OWN" } }),
      ],
    ),
    [
      "this card in the Monster Zone",
      (): Subject => ({ self: true, card: { wasIn: ["MZONE"] } }),
    ],
    [
      "this card in the Field Zone",
      (): Subject => ({ self: true, card: { wasIn: ["FZONE"] } }),
    ],
    [
      "this card in the Spell & Trap Zone",
      (): Subject => ({ self: true, card: { wasIn: ["SZONE"] } }),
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
    // On its owner's field as it happened ("If this face-up card in its owner's control leaves the field"): the scripts'
    // c:IsPreviousControler(tp), as its owner is the player of its effect once it has left
    ...["this face-up card in its owner's control", "this face-up card you control"].map(
      (words): Pattern => [
        words,
        (): Subject => ({ self: true, card: { wasPositions: ["FACEUP"], wasController: "OWN" } }),
      ],
    ),
    [
      "this {f:frame} Summoned card in its owner's control",
      ({ f }): Subject => ({ self: true, card: { summonedBy: [f], wasController: "OWN" }, monster: true }),
    ],
    [
      "this card Summoned this way",
      (): Subject => ({ self: true, card: { summonedBy: ["SELF"] }, monster: true }),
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
    ["the equipped monster", (): Subject => ({ self: false, card: {}, equipped: true })],
    ...["that target", "the targeted monster", "it"].map(
      (words): Pattern => [
        words,
        (): Subject => ({ self: false, card: {}, kept: true }),
      ],
    ),
    ["{s:quantifiedCards}", ({ s }) => anyCard(s.noun)],
    ["{s:quantifiedCards} on the field", ({ s }): Subject => ({ ...anyCard(s.noun), onField: true })],
    // "you control" / "your opponent controls": on its controller's field when it happened, with optional post-modifiers
    ...(
      [
        ["you control", "OWN"],
        ["your opponent controls", "OPPONENT"],
      ] as const
    ).flatMap(([words, side]): Pattern[] => [
      [`{s:quantifiedCards} ${words}`, ({ s }) => anyCard(s.noun, side)],
      [
        `{s:quantifiedCards} ${words} {m:cardPostMods}`,
        ({ s, m }) => anyCard({ ...s.noun, card: both(s.noun.card, m) }, side),
      ],
    ]),
    // In some of the Monster Zones ("an opponent's monster in the Extra Monster Zone")
    ...(
      [
        ["{s:quantifiedCards} {z:monsterZoneFilter}", undefined],
        ["your {x:cardNoun} {z:monsterZoneFilter}", "OWN"],
        ["an opponent's {x:cardNoun} {z:monsterZoneFilter}", "OPPONENT"],
      ] as const
    ).map(
      ([words, side]): Pattern => [
        words,
        ({ s, x, z }: { s?: Some; x?: Noun; z: CardFilter }): Subject => ({
          ...anyCard((s?.noun ?? x)!, side),
          monster: true,
          zone: z,
        }),
      ],
    ),
    ["your {x:cardNoun}", ({ x }) => anyCard(x, "OWN")],
    ["an opponent's {x:cardNoun}", ({ x }) => anyCard(x, "OPPONENT")],
    ["your opponent's {x:cardNoun}", ({ x }) => anyCard(x, "OPPONENT")],
    // A monster this card's Link Arrows point to ("If a monster this card points to is destroyed by battle or sent to the GY")
    ["{s:quantifiedCards} this card points to", ({ s }) => anyCard({ ...s.noun, card: both(s.noun.card, pointedTo) })],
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
    // By its own effect, as a Spell or Trap Summons itself as a monster
    ["Summoned this way", (): Happening => [summoned("SPSUMMON_SUCCESS", "SELF")]],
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
    [
      "{k:summonKinds} Summoned to your opponent's field",
      ({ k }) => withCard(k, { controller: "OPPONENT" }),
    ],
    // The zone this card's activation chose (DECLARE: Boompoline!!'s "1 unused Monster Zone")
    [
      "{k:summonKinds} Summoned to that zone",
      ({ k }) => withCard(k, { states: [IN_DECLARED_ZONE] }),
    ],
    // A zone this card's Link Arrows point to (Cyberse Wicckid, Puzzlomino, Salamangreat Sunlight Wolf), or any Link Monster's (Topologic Bomber Dragon)
    ...[
      "to a zone this card points to",
      "to a zone ( s ) this card points to",
      "to the zone this card points to",
      "to the zone ( s ) this card points to",
    ].flatMap(
      (words): Pattern[] => [
        [`{k:summonKinds} Summoned ${words}`, ({ k }) => withCard(k, pointedTo)],
        [
          `{k:summonKinds} Summoned face-up ${words}`,
          ({ k }) => withCard(k, both(pointedTo, { positions: ["FACEUP"] })),
        ],
      ],
    ),
    // Summoned in the Extra Monster Zone (Beyond the Pendulum's "If this card is Link Summoned in the Extra Monster Zone")
    [
      "{k:summonKinds} Summoned in the Extra Monster Zone",
      ({ k }) => withCard(k, { numbers: { SEQUENCE: { min: 5 } } }),
    ],
    [
      "{k:summonKinds} Summoned to a zone a Link Monster points to",
      ({ k }) => withCard(k, { states: ["POINTED_TO"] }),
    ],
    // By an effect whose card is one of these: the effect that caused the event (re), whatever its card does after
    [
      "{k:summonKinds} Summoned by the effect of {x:article} {c:cardNoun}",
      ({ k, c }) => withRequires(k, { chainLink: { card: c.card } }),
    ],
    // By a monster effect that was activated (not only applied), of the opponent's: the effect that caused the event
    // (Granguignol the Dusk Dragon's script: the Summon's reason effect, activated, of a monster, by the opponent)
    [
      "{k:summonKinds} Summoned by your opponent's activated monster effect",
      ({ k }) =>
        withRequires(withRequires(k, { chainLink: { types: ["MONSTER"], activated: true } }), OPPONENT_ACTIVATED),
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
    [
      "{k:summonKinds} Summoned using {x:cardName}",
      ({ k, x }) => withRequires(k, materialsInclude({ names: x })),
    ],
    [
      "{k:summonKinds} Summoned using {x:cardName} as material",
      ({ k, x }) => withRequires(k, materialsInclude({ names: x })),
    ],
    // Reincarnation Link Summon trigger ("if a "Salamangreat" Link Monster is Link Summoned to your field using a
    // monster with its same name as material": Salamangreat Roar)
    ...["", " as material"].flatMap((tail): Pattern[] => {
      const sameName: CardFilter = {
        compare: [
          {
            value: {
              countOf: {
                among: {
                  cards: { who: "SUMMON_MATERIALS", of: { who: "CHECKED_CARD" } },
                  card: { names: [{ code: { who: "CHECKED_CARD" } }] },
                },
              },
            },
            is: "AT_LEAST",
            to: 1,
          },
        ],
      };
      return [
        [
          `{k:summonKinds} Summoned using a monster with its same name${tail}`,
          ({ k }) => withCard(k, sameName),
        ],
        [
          `{k:summonKinds} Summoned to your field using a monster with its same name${tail}`,
          ({ k }) => withCard(k, both({ controller: "OWN" }, sameName)),
        ],
      ];
    }),
    // To the GY, banished, to the hand or Deck
    [
      "sent {g:sentToGyTail}",
      ({ g }): Happening => [{ event: "TO_GRAVE", ...g, leaves: true }],
    ],
    [
      "sent {g:sentToGyTail} , except by battle",
      ({ g }): Happening => [
        { event: "TO_GRAVE", card: both(g.card ?? {}, { none: [{ reasons: ["BATTLE"] }] }), leaves: true },
      ],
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
    // Sent by an opponent's card, whether by battle or card effect (Cielo, the Night Sky of Raise Moon - No More Bets!)
    [
      "sent {g:sentToGyTail} by an opponent's card",
      ({ g }): Happening => [
        {
          event: "TO_GRAVE",
          card: both(g.card ?? {}, { reasonPlayer: "OPPONENT" }),
          leaves: true,
        },
      ],
    ],
    ...["the", "your"].flatMap((whose): Pattern[] => [
      [
        `sent from ${whose} {l:placeList} to the GY`,
        ({ l }): Happening => [
          { event: "TO_GRAVE", card: { wasIn: l.places }, leaves: true },
        ],
      ],
      [
        `sent from ${whose} {l:placeList} to the GY by {c:destructionCause}`,
        ({ l, c }): Happening => [
          {
            event: "TO_GRAVE",
            card: both({ wasIn: l.places }, c.card),
            leaves: true,
            ...(c.damageStep ? { damageStep: true } : {}),
          },
        ],
      ],
    ]),
    // Sent from its owner's hand or field to the GY (Diabellstar the Black Witch)
    [
      "sent from its owner's {l:placeList} to the GY",
      ({ l }): Happening => [
        { event: "TO_GRAVE", card: { wasIn: l.places, wasController: "OWN" }, leaves: true },
      ],
    ],
    [
      "sent from its owner's {l:placeList} to the GY by {c:destructionCause}",
      ({ l, c }): Happening => [
        {
          event: "TO_GRAVE",
          card: both({ wasIn: l.places, wasController: "OWN" }, c.card),
          leaves: true,
          ...(c.damageStep ? { damageStep: true } : {}),
        },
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
    // Sent to the GY as material for a specific monster's Extra Deck Summon (Salamangreat Miragestallio)
    [
      "sent to the GY as material for the {f:frame} Summon of {s:quantifiedCards}",
      ({ f, s }): Happening => [
        {
          event: "BE_MATERIAL",
          card: { places: ["GRAVE"], reasons: [f] },
          requires: [{ is: { cards: { who: "REASON_CARD" }, filter: withoutMonster(s.noun.card) } }],
        },
      ],
    ],
    // Sent to the GY as material for a matching Extra Deck monster (Salamangreat Markhor: "for a Link-3 or higher FIRE Link Monster")
    [
      "sent to the GY as material for {s:quantifiedCards}",
      ({ s }): Happening | undefined => {
        const frames = ["FUSION", "SYNCHRO", "XYZ", "LINK"];
        const frame = s.noun.card.types?.find((t: string) => frames.includes(t));
        if (!frame) return undefined;
        return [
          {
            event: "BE_MATERIAL",
            card: { places: ["GRAVE"], reasons: [frame] },
            requires: [{ is: { cards: { who: "REASON_CARD" }, filter: withoutMonster(s.noun.card) } }],
          },
        ];
      },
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
      "banished by {c:destructionCause}",
      ({ c }): Happening => [
        { event: "REMOVE", card: c.card, leaves: true, ...(c.damageStep ? { damageStep: true } : {}) },
      ],
    ],
    [
      "banished face-up",
      (): Happening => [
        { event: "REMOVE", card: { states: ["FACEUP"] }, leaves: true },
      ],
    ],
    ...(["", "from the {l:placeList} ", "from your {l:placeList} "] as const).flatMap((from) =>
      (
        [
          ["your", undefined],
          ["your opponent's", "OPPONENT"],
        ] as const
      ).flatMap(([whose, controller]) =>
        (
          [
            ["", false],
            [" , except by drawing it", true],
          ] as const
        ).map(([exceptDraw, noDraw]): Pattern => [
          `added ${from}to ${whose} hand${exceptDraw}`,
          ({ l }: { l?: Pick<Where, "places" | "faceUp"> }): Happening => {
            const card: CardFilter = {
              ...(l ? { wasIn: l.places } : {}),
              ...(controller ? { controller } : {}),
            };
            return [
              {
                event: "TO_HAND",
                ...(Object.keys(card).length ? { card } : {}),
                ...(noDraw ? { unless: { reasons: ["DRAW"] } } : {}),
                leaves: true,
              },
            ];
          },
        ]),
      ),
    ),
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
    // Destroyed by card effect except a named card's effect, optionally or by battle (Unchained Twins / Ogre / Abomination)
    ...["except by", "except by the effect of"].map(
      (exc): Pattern => [
        `destroyed by card effect , ${exc} {x:cardName}`,
        ({ x }): Happening => [destroyed({ reasons: ["EFFECT"], reasonCard: { none: [{ names: x }] } })],
      ],
    ),
    ...["except", "except by", "except the effect of", "except by the effect of"].flatMap((exc): Pattern[] => [
      [
        `destroyed by card effect , ${exc} {x:cardName} , or by battle`,
        ({ x }): Happening => [
          destroyed(
            {
              anyOf: [
                { reasons: ["BATTLE"] },
                { reasons: ["EFFECT"], reasonCard: { none: [{ names: x }] } },
              ],
            },
            true,
          ),
        ],
      ],
      [
        `destroyed by card effect ( ${exc} {x:cardName} ) or by battle`,
        ({ x }): Happening => [
          destroyed(
            {
              anyOf: [
                { reasons: ["BATTLE"] },
                { reasons: ["EFFECT"], reasonCard: { none: [{ names: x }] } },
              ],
            },
            true,
          ),
        ],
      ],
    ]),
    // By an effect whose card is one of these: the effect that caused the event (re), as a Summon "by the effect of" is
    // ("If this card is destroyed by the effect of "Mystical Space Typhoon"")
    [
      "destroyed by the effect of {x:cardName}",
      ({ x }): Happening => withRequires([destroyed({ reasons: ["EFFECT"] })], { chainLink: { card: { names: x } } }),
    ],
    [
      "destroyed by the effect of {a:article} {c:cardNoun}",
      ({ c }): Happening => withRequires([destroyed({ reasons: ["EFFECT"] })], { chainLink: { card: c.card } }),
    ],
    // Destroyed by an archetype card's effect controlled by a player (Blitzclique - Steppleader / Breakaway)
    ...["your", "your opponent's"].flatMap((whose): Pattern[] =>
      ["card's effect", "card effect"].map((suffix): Pattern => [
        `destroyed by ${whose} {x:archetypes} ${suffix}`,
        ({ x }): Happening =>
          withRequires(
            [destroyed({ reasons: ["EFFECT"], reasonPlayer: whose === "your" ? "OWN" : "OPPONENT" })],
            { chainLink: { card: { archetypes: x } } },
          ),
      ]),
    ),
    // Placed in the Spell & Trap Zone as a Continuous Spell/Trap (Angelechy Bastion / Destrier / Shatranga)
    ...(
      [
        ["Spell", "SPELL"],
        ["Trap", "TRAP"],
      ] as const
    ).map(
      ([word, type]): Pattern => [
        `placed in the Spell & Trap Zone as a Continuous ${word}`,
        (): Happening => [
          {
            event: "MOVE",
            card: { places: ["SZONE"], allTypes: ["CONTINUOUS", type] },
          },
        ],
      ],
    ),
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
    // By an opponent's card, whether battle or card effect (White Aura Whale: rp==1-tp and REASON_DESTROY and REASON_BATTLE+REASON_EFFECT)
    [
      "destroyed by an opponent's card",
      (): Happening => [
        {
          event: "DESTROYED",
          card: { reasons: ["BATTLE", "EFFECT"], reasonPlayer: "OPPONENT" },
          leaves: true,
          damageStep: true,
        },
      ],
    ],
    [
      "destroyed by an opponent's card and sent {g:sentToGyTail}",
      ({ g }): Happening => [
        {
          event: "TO_GRAVE",
          card: both({ reasons: ["DESTROY"], allOf: [{ reasons: ["BATTLE", "EFFECT"], reasonPlayer: "OPPONENT" }] }, g.card ?? {}),
          leaves: true,
          damageStep: true,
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
    ["your card effect", (): Cause => ({ card: { reasons: ["EFFECT"], reasonPlayer: "OWN" } })],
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
    ["{x:cardName} you control", ({ x }) => nowOn({ card: { names: x }, monster: false }, "OWN")],
    ["your {x:cardNoun}", ({ x }) => nowOn(x, "OWN")],
    // Where they are: a player's field or places, with optional post-modifiers
    ...(
      [
        ["you control", "OWN", undefined],
        ["your opponent controls", "OPPONENT", undefined],
        ["in your {l:placeList}", "OWN", (l: Pick<Where, "places" | "faceUp">) => l.places],
        ["on the field", undefined, () => ["ONFIELD"] as Place[]],
      ] as const
    ).flatMap(([whereWords, side, at]): Pattern[] =>
      ["{s:quantifiedCards}", "{s:quantifiedCards} ( s )"].flatMap((cards): Pattern[] => [
        [
          `${cards} ${whereWords}`,
          ({ s, l }: { s: Some; l?: Pick<Where, "places" | "faceUp"> }) =>
            anyOne(s, side, at?.(l!)),
        ],
        [
          `${cards} ${whereWords} {m:cardPostMods}`,
          ({ s, l, m }: { s: Some; l?: Pick<Where, "places" | "faceUp">; m: CardFilter }) =>
            anyOne({ ...s, noun: { ...s.noun, card: both(s.noun.card, m) } }, side, at?.(l!)),
        ],
      ]),
    ),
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
      ["its material ( s )", "material ( s )", "its Xyz Material ( s )", "Xyz Material ( s )", "an Xyz Material ( s )"].flatMap((materials): Pattern[] =>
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
    [
      "{x:article} {a:archetypes} card or effect",
      ({ a }): Omit<CostReplaced["forEffect"], "player"> => ({
        card: { archetypes: a },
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
  /** Damage a player would take, which a replacement replaces: whose, and from what ("from a card effect"). */
  replacedDamage: (
    [
      ["you", "OWN"],
      ["your opponent", "OPPONENT"],
      ["a player", "BOTH"],
    ] as const
  ).flatMap(([who, player]): Pattern[] => {
    const damage = (reasons: string[], requires: Condition[] = []) => (): DamageReplaced => ({ player, reasons, requires });
    return [
      [`${who} would take damage`, damage(["BATTLE", "EFFECT"])],
      [`${who} would take battle damage`, damage(["BATTLE"])],
      [`${who} would take damage from a card effect`, damage(["EFFECT"])],
      [`${who} would take effect damage`, damage(["EFFECT"])],
      ...["damage", "battle damage"].map((dmg): Pattern => [
        `${who} would take ${dmg} from a battle involving this card`,
        damage(["BATTLE"], [involving({ ref: THIS })]),
      ]),
    ];
  }),
  /** How many of the cards it names a replacement keeps: all of them, or one ("instead of 1 of those cards"). */
  instead: [
    ["instead", (): Count => "ALL"],
    [", instead", (): Count => "ALL"],
    ["instead of 1 of those {x:cardNoun}", (): Count => one],
    ["instead of destroying 1 of those {x:cardNoun}", (): Count => one],
    // Of the materials a detach would take, which aren't cards a card noun names
    ["instead of 1 of those materials", (): Count => one],
  ],
  /** Whose GY a card was sent to: its owner's, so "your opponent's GY" is the opponent's cards. */
  sentToGyTail: [
    ["to the GY", () => ({})],
    ["to your GY", () => ({ card: { controller: "OWN" } })],
    ["to your opponent's GY", () => ({ card: { controller: "OPPONENT" } })],
    ["from the field to your GY", () => ({ card: { wasIn: ["ONFIELD"], controller: "OWN" } })],
    ["from the field to your opponent's GY", () => ({ card: { wasIn: ["ONFIELD"], controller: "OPPONENT" } })],
  ],
  /** What a card did, as an event. */
  doing: [
    [
      "leaves the field",
      (): Happening => [{ event: "LEAVE_FIELD", leaves: true }],
    ],
    // Left by a cause ("because of an opponent's card effect"), or by an opponent's card whichever way (battle or effect:
    // Mirrorjade the Iceblade Dragon's script checks only c:GetReasonPlayer()==1-tp)
    ...["because of", "by"].flatMap((cause): Pattern[] => [
      [
        `leaves the field ${cause} {c:destructionCause}`,
        ({ c }): Happening => [
          { event: "LEAVE_FIELD", leaves: true, card: c.card, ...(c.damageStep ? { damageStep: true } : {}) },
        ],
      ],
      [
        `leaves the field ${cause} an opponent's card`,
        (): Happening => [{ event: "LEAVE_FIELD", leaves: true, card: { reasonPlayer: "OPPONENT" } }],
      ],
    ]),
    // Out of the Extra Deck, however (Summoned, sent to the GY, banished...): EVENT_LEAVE_DECK, of cards that were there
    // (Guiding Quem's script)
    [
      "leaves the Extra Deck",
      (): Happening => [{ event: "LEAVE_DECK", card: { wasIn: ["EXTRA"] } }],
    ],
    // An attack declaration names its attacker, a monster
    ["declares an attack", (): Happening => [attack()]],
    // On a monster that is something (Borrelsword Dragon's "declares an attack on a face-up monster")
    [
      "declares an attack on {s:quantifiedCards}",
      ({ s }): Happening | undefined =>
        s.count === "ALL" || !s.noun.monster
          ? undefined
          : [attack([{ is: { cards: { who: "ATTACK_TARGET" }, filter: pickOf(one, s.noun, where("BOTH", ["MZONE"])).card } }])],
    ],
    ["attacks", (): Happening => [attack()]],
    [
      "targets this card for an attack",
      (): Happening => [attack([{ same: [{ who: "ATTACK_TARGET" }, THIS] }])],
    ],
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
    // As the attacker (Duel.GetAttacker()), not when it was attacked
    [
      "destroys a monster by its attack",
      (): Happening => [{ event: "BATTLE_DESTROYING", byItsAttack: true }],
    ],
    [
      "destroys an opponent's monster by battle",
      (): Happening => [
        {
          event: "BATTLE_DESTROYING",
          battleVictim: { wasController: "OPPONENT" },
          requires: [battleTarget({ wasController: "OPPONENT" })],
        },
      ],
    ],
    [
      "destroys a monster by battle and sends it to the GY",
      (): Happening => [
        {
          event: "BATTLE_DESTROYING",
          battleVictim: { places: ["GRAVE"] },
          requires: [battleTarget({ places: ["GRAVE"] })],
        },
      ],
    ],
    [
      "destroys an opponent's monster by battle and sends it to the GY",
      (): Happening => [
        {
          event: "BATTLE_DESTROYING",
          battleVictim: { wasController: "OPPONENT", places: ["GRAVE"] },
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
    [
      "{a:activatedKind} is activated , except {x:cardNames}",
      ({ a, x }): Condition[] => oneLink([...a, { chainLink: { card: { none: [{ names: x }] } } }]),
    ],
    [
      "{a:activatedKind} is activated , except in the {l:placeList}",
      ({ a, l }): Condition[] => [...a, { not: { chainLink: { from: l.places } } }],
    ],
    // At least one of its targets is one of these
    [
      "{a:activatedKind} is activated that targets {p:pick}",
      ({ a, p }): Condition[] => [...a, ...targeting(p)],
    ],
    // An effect that would destroy a card(s) on the field (Stardust Dragon)
    [
      "{a:activatedKind} is activated that would destroy a card ( s ) on the field",
      ({ a }): Condition[] => [
        ...oneLink([
          ...a,
          { chainLink: { declaredCards: { category: ["DESTROY"], count: 1, card: { places: ["ONFIELD"] } } } },
        ]),
      ],
    ],
    [
      "{a:activatedKind} is activated on your opponent's field",
      ({ a }): Condition[] => [
        OPPONENT_ACTIVATED,
        ...oneLink([...a, { chainLink: { from: ["ONFIELD"] } }]),
      ],
    ],
    [
      "{a:activatedKind} is activated on the field",
      ({ a }): Condition[] => oneLink([...a, { chainLink: { from: ["ONFIELD"] } }]),
    ],
    [
      "{a:activatedKind} is activated in the {l:placeList}",
      ({ a, l }): Condition[] => oneLink([...a, { chainLink: { from: l.places } }]),
    ],
    // What it includes, whoever activates it (Dominus Impulse's "When a card or effect is activated that includes an
    // effect that Special Summons a monster(s)")
    [
      "{a:activatedKind} is activated {m:activationMod}",
      ({ a, m }): Condition[] => oneLink([...a, ...m]),
    ],
    // What the opponent activates, and what it must be besides ("a monster effect in the hand", "a card or effect that
    // includes an effect that Special Summons a monster(s)")
    [
      "your opponent activates {a:activatedKind}",
      ({ a }): Condition[] => [OPPONENT_ACTIVATED, ...a],
    ],
    [
      "your opponent activates {a:activatedKind} {m:activationMod}",
      ({ a, m }): Condition[] => [OPPONENT_ACTIVATED, ...oneLink([...a, ...m])],
    ],
    [
      "you activate {a:activatedKind}",
      ({ a }): Condition[] => [{ player: { which: "REASON", is: "OWN" } }, ...a],
    ],
    [
      "you activate {a:activatedKind} {m:activationMod}",
      ({ a, m }): Condition[] => [{ player: { which: "REASON", is: "OWN" } }, ...oneLink([...a, ...m])],
    ],
    [
      "your opponent activates a card effect in the {l:placeList}",
      ({ l }): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { from: l.places } },
      ],
    ],
    // Passive-voice card effect activation in a place ("When a card effect is activated in your opponent's GY": Skull Meister)
    ...(
      [
        ["your opponent's", [OPPONENT_ACTIVATED]],
        ["your", [{ player: { which: "REASON", is: "OWN" } }]],
        ["the", []],
      ] as [string, Condition[]][]
    ).map(
      ([whose, whoCond]): Pattern => [
        `a card effect is activated in ${whose} {l:placeList}`,
        ({ l }): Condition[] => [...whoCond, { chainLink: { from: l.places } }],
      ],
    ),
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
      "a monster your opponent controls {m:cardPostMods} activates its effect",
      ({ m }): Condition[] => [
        OPPONENT_ACTIVATED,
        { chainLink: { types: ["MONSTER"], from: ["MZONE"], card: m } },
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
    [
      "{a:article} {x:archetypes} card or effect",
      ({ x }): Condition[] => [{ chainLink: { card: { archetypes: x } } }],
    ],
    [
      "{a:article} {x:archetypes} Spell / Trap Card or effect",
      ({ x }): Condition[] => [{ chainLink: { types: ["SPELL", "TRAP"], card: { archetypes: x } } }],
    ],
    ...(
      [
        ["Spell", "SPELL"],
        ["Trap", "TRAP"],
      ] as const
    ).map(
      ([word, type]): Pattern => [
        `{a:article} {x:archetypes} ${word} Card or effect`,
        ({ x }): Condition[] => [{ chainLink: { types: [type], card: { archetypes: x } } }],
      ],
    ),
    ...(
      [
        ["Spell", "SPELL"],
        ["Trap", "TRAP"],
      ] as const
    ).flatMap(([word, type]): Pattern[] => [
      [
        `a ${word} Card`,
        (): Condition[] => [
          { chainLink: { effectTypes: ["ACTIVATE"], types: [type] } },
        ],
      ],
      [
        `a ${word} Card or effect`,
        (): Condition[] => [{ chainLink: { types: [type] } }],
      ],
    ]),
    // Archetype-filtered Spell/Trap Card activations (Runick Fountain: "a "Runick" Quick-Play Spell Card")
    ...(
      [
        ["Quick-Play Spell Card", ["SPELL"], { types: ["QUICKPLAY"] }],
        ["Field Spell Card", ["SPELL"], { types: ["FIELD"] }],
        ["Continuous Spell Card", ["SPELL"], { types: ["CONTINUOUS"] }],
        ["Normal Spell Card", ["SPELL"], { exactTypes: ["SPELL"] }],
        ["Spell Card", ["SPELL"], {}],
        ["Trap Card", ["TRAP"], {}],
        ["Spell / Trap Card", ["SPELL", "TRAP"], {}],
      ] as [string, string[], CardFilter][]
    ).map(
      ([words, types, extra]): Pattern => [
        `{art:article} {x:archetypes} ${words}`,
        ({ x }): Condition[] => [
          {
            chainLink: {
              effectTypes: ["ACTIVATE"],
              types,
              card: both({ archetypes: x }, extra),
            },
          },
        ],
      ],
    ),
    ...["a monster effect", "a monster's effect"].map(
      (words): Pattern => [
        words,
        (): Condition[] => [{ chainLink: { types: ["MONSTER"] } }],
      ],
    ),
    [
      "{art:article} {r:race} monster's effect",
      ({ r }): Condition[] => [{ chainLink: { types: ["MONSTER"], card: { races: [r] } } }],
    ],
    [
      "{art:article} {f:frames} Monster's effect",
      ({ f }): Condition[] => [{ chainLink: { types: ["MONSTER"], card: { types: f } } }],
    ],
    // Archetype monster's possessive effect ("when you activate an "Artmage" monster's effect": Nerva the Power Patron of Creation)
    [
      "{art:article} {a:archetypes} monster's effect",
      ({ a }): Condition[] => [{ chainLink: { types: ["MONSTER"], card: { archetypes: a } } }],
    ],
    ...["another monster's effect", "another monster effect"].map(
      (words): Pattern => [
        words,
        (): Condition[] => [
          { chainLink: { types: ["MONSTER"] } },
          { not: { same: [{ who: "CHAIN_LINK_CARD" }, THIS] } },
        ],
      ],
    ),
    // Filtered monster effect ("a non-Fusion Spellcaster monster effect") and Spell + filtered monster effect disjunction (Witchcrafter Vice-Madame)
    [
      "{art:article} {x:cardPhrase} effect",
      ({ x }): Condition[] | undefined => {
        if (!x.monster) return undefined;
        const card = withoutMonster(x.card);
        return Object.keys(card).length ? [{ chainLink: { types: ["MONSTER"], card } }] : undefined;
      },
    ],
    ...(
      [
        ["a Spell Card or effect", ["SPELL"]],
        ["a Trap Card or effect", ["TRAP"]],
        ["a Spell / Trap Card or effect", ["SPELL", "TRAP"]],
      ] as const
    ).map(([first, types]): Pattern => [
      `${first} , or {art:article} {x:cardPhrase} effect ,`,
      ({ x }): Condition[] | undefined => {
        if (!x.monster) return undefined;
        const card = withoutMonster(x.card);
        return [
          {
            any: [
              { chainLink: { types: [...types] } },
              { chainLink: { types: ["MONSTER"], ...(Object.keys(card).length ? { card } : {}) } },
            ],
          },
        ];
      },
    ]),
  ],

  /**
   * What an activation must be besides its kind: where its card was ("on the field", "in the hand"), what its effect
   * includes (what it declares, as Ash Blossom & Joyous Spring's list does), or what it targets.
   */
  activationMod: [
    ...["on the {l:placeList}", "in the {l:placeList}"].map(
      (words): Pattern => [words, ({ l }): Condition[] => [{ chainLink: { from: l.places } }]],
    ),
    [
      "that includes an effect that adds a card ( s ) from the Deck to the hand",
      (): Condition[] => [{ any: structuredClone(ADDS_FROM_DECK) }],
    ],
    [
      "that includes an effect that Special Summons a monster ( s )",
      (): Condition[] => [{ chainLink: { declares: ["SPECIAL_SUMMON"] } }],
    ],
    ...[
      "that Special Summons a monster ( s ) from the {l:placeList}",
      "that includes an effect that Special Summons a monster ( s ) from the {l:placeList}",
    ].map(
      (words): Pattern => [
        words,
        ({ l }): Condition[] => [
          { chainLink: { declaredFrom: { category: ["SPECIAL_SUMMON"], places: l.places } } },
        ],
      ],
    ),
    [
      "that includes an effect that Sets a card ( s )",
      (): Condition[] => [{ chainLink: { declares: ["MSET", "SSET"] } }],
    ],
    ["that targets {p:pick}", ({ p }): Condition[] => targeting(p)],
    // Pluralised "(s)" target ("that targets a monster(s) you control": Fantastical Dragon Phantazmay, Escapegoat)
    ...["a", "an"].map(
      (article): Pattern => [
        `that targets ${article} {x:cardPhrase} ( s ) {at:fromOrInPlaces}`,
        ({ x, at }): Condition[] => targeting(pickOf(one, x, at)),
      ],
    ),
    // Virakam, the Divine Spirit of Artifice: responding to own Fusion Monster's effect activation
    [
      "in response to your {f:frame} Monster's effect activation",
      ({ f }): Condition[] => [
        {
          chainLink: {
            link: "PREVIOUS",
            exists: true,
            types: [f],
            card: { controller: "OWN" },
          },
        },
      ],
    ],
    // Responding to own card or effect activation (Enneacraft - Aiza.LEON)
    [
      "in response to your card or effect activation",
      (): Condition[] => [
        {
          chainLink: {
            link: "PREVIOUS",
            exists: true,
            card: { controller: "OWN" },
          },
        },
      ],
    ],
    // Activation at Chain Link N or higher (Enneacraft - Atil.SPIA)
    [
      "as Chain Link {n:number} or higher",
      ({ n }): Condition[] => [
        { compare: { value: { chainLinks: true }, is: "AT_LEAST", to: n } },
      ],
    ],
  ],

  // ---- conditions ----
  /** One condition, or several joined by "and" or ", or". */
  condition: [
    ...listPatterns(
      "conditionClause",
      (cs: Fragment[]) => (cs.length === 1 ? cs[0] : merge(...cs)),
      {
        conjunctions: ["and"],
        commaConjunctions: ["and"],
        tailKind: "condAndTail",
      },
    ),
    [
      "{a:conditionClause} and have no {x:cardPhrase} in your {l:placeList}",
      ({ a, x, l }): Fragment =>
        merge(a, requires({ not: control(x, where("OWN", l.places, l.faceUp)) })),
    ],
    // Either one ("If you have X in your GY, or your opponent controls no Spells/Traps"): only of pure requirements
    ...listPatterns(
      "conditionClause",
      (cs: Fragment[]) => {
        const conds = cs.map(pureRequires);
        return conds.every((c): c is Condition => c !== undefined)
          ? requires({ any: conds })
          : undefined;
      },
      {
        single: false,
        conjunctions: ["or"],
        commaConjunctions: ["or"],
        tailKind: "condOrTail",
      },
    ),
  ],
  condAndTail: commaTailPatterns("conditionClause", "condAndTail", ["and"]),
  condOrTail: commaTailPatterns("conditionClause", "condOrTail", ["or"]),
  conditionClause: [
    // Co-linked now, or as the effect was activated (Knightmare Phoenix's "if this card was co-linked when this effect was
    // activated": its script keeps whether it was in the effect's label)
    ["this card is co-linked", (): Fragment => requires(thisIs({ states: ["CO_LINKED"] }))],
    // At least one on either field (Knightmare Unicorn's "While any co-linked "Knightmare" monsters are on the field"; Diabellstar Vengeance's "another "Diabell" Monster Card is on the field")
    ["any {x:cardPhrase} are on the field", ({ x }): Fragment => requires(control(x, FIELD("BOTH")))],
    [
      "{s:quantifiedCards} is on the field",
      ({ s }): Fragment | undefined =>
        s.count !== "ALL" && !s.upTo && s.count.min === 1 && s.count.max === 1
          ? requires(control(s.noun, FIELD("BOTH")))
          : undefined,
    ],
    // Card in either Field Zone ("While a card is in the Field Zone": Nerva the Power Patron of Creation)
    [
      "{a:article} {x:cardPhrase} is in the Field Zone",
      ({ x }): Fragment => requires(control(x, where("BOTH", ["FZONE"]))),
    ],
    [
      "this card was co-linked when this effect was activated",
      (): Fragment => requires({ whenActivated: thisIs({ states: ["CO_LINKED"] }) }),
    ],
    [
      "you placed this card from your {l:placeList}",
      ({ l }): Fragment => requires(thisIs({ wasIn: l.places })),
    ],
    ["you control {p:pick}", ({ p }): Fragment => requires({ atLeast: 1, of: { matching: { count: 1, from: p.from, card: p.card, targetable: false } } })],
    [
      "you control {a:cardName} , {b:cardName} , and {c:cardName}",
      ({ a, b, c }): Fragment =>
        requires(
          control({ card: { names: a }, monster: false }, FIELD("OWN")),
          control({ card: { names: b }, monster: false }, FIELD("OWN")),
          control({ card: { names: c }, monster: false }, FIELD("OWN")),
        ),
    ],
    // Ragged Records of Rites: "you do not control any face-up monsters, other than Ritual Monsters"
    [
      "you do not control any {x:cardPhrase} , other than {y:cardPhrase}",
      ({ x, y }): Fragment =>
        requires({
          not: control({ ...x, card: both(x.card, { none: [withoutMonster(y.card)] }) }, FIELD("OWN")),
        }),
    ],
    // Amazoness War Chief: "you control no monsters, or only "Amazoness" monsters" (no face-down or non-matching monsters)
    [
      "you control no monsters , or only {x:cardPhrase}",
      ({ x }): Fragment | undefined =>
        x.monster
          ? requires({
              not: control(
                { monster: true, card: { none: [withoutMonster(x.card)] } },
                FIELD("OWN"),
              ),
            })
          : undefined,
    ],
    // Dark Magical Curtain: "if you Special Summoned a monster whose original name is ..."
    [
      "you Special Summoned {s:quantifiedCards}",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
          ? undefined
          : requires({
              atLeast: 1,
              of: {
                among: {
                  cards: { moved: "SPECIAL_SUMMON", by: "OWN" },
                  card: s.noun.card,
                },
              },
            }),
    ],
    // Optional activation-time Tribute check (Rikka Glamour, Rikka Tranquility)
    ...["when you activated this card", "at activation"].map(
      (when): Pattern => [
        `you Tributed {s:quantifiedCards} ${when}`,
        ({ s }): Fragment | undefined =>
          s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
            ? undefined
            : requires({
                atLeast: 1,
                of: {
                  among: {
                    cards: { moved: "TRIBUTE", by: "OWN" },
                    card: s.noun.card,
                  },
                },
              }),
      ],
    ),
    // All monsters a player controls match a filter (Rikka Petal, Rikka Black Princess: "all monsters you control are Plant monsters")
    ...(
      [
        ["you control", "OWN"],
        ["your opponent controls", "OPPONENT"],
      ] as const
    ).map(
      ([ctrl, side]): Pattern => [
        `all monsters ${ctrl} are {x:cardPhrase}`,
        ({ x }: { x: Noun }): Fragment =>
          requires(
            control({ card: { types: ["MONSTER"] }, monster: true }, FIELD(side)),
            {
              not: {
                atLeast: 1,
                of: {
                  matching: {
                    count: 1,
                    from: { [side === "OWN" ? "own" : "opponent"]: ["MZONE"] },
                    card: { none: [both({ states: ["FACEUP"] }, x.card)] },
                    targetable: false,
                  },
                },
              },
            },
          ),
      ],
    ),
    // The Immortal Sun God: "if you Special Summoned "The Winged Dragon of Ra" by this effect"
    [
      "you Special Summoned {x:cardName} by this effect",
      ({ x }): Fragment =>
        requires({
          atLeast: 1,
          of: {
            among: {
              cards: { moved: "SPECIAL_SUMMON", by: "OWN" },
              card: { names: x },
            },
          },
        }),
    ],
    // Gokipole: "then, if you added a Normal Monster, you can Special Summon it"
    [
      "you added {s:quantifiedCards}",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
          ? undefined
          : requires({
              atLeast: 1,
              of: {
                among: {
                  cards: { moved: "TO_HAND", by: "OWN" },
                  card: s.noun.card,
                },
              },
            }),
    ],
    // Egyptian God Slime, Protector of the Sun God: "if you added a monster by this effect during your opponent's turn"
    [
      "you added {s:quantifiedCards} by this effect during your opponent's turn",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
          ? undefined
          : requires(
              {
                atLeast: 1,
                of: {
                  among: {
                    cards: { moved: "TO_HAND", by: "OWN" },
                    card: s.noun.card,
                  },
                },
              },
              { turn: "OPPONENT" },
            ),
    ],
    // Makyura, Destructor of the Sun God: "if you Set a Trap or Quick-Play Spell"
    [
      "you Set {s:quantifiedCards}",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
          ? undefined
          : requires({
              atLeast: 1,
              of: {
                among: {
                  cards: { moved: "SET", by: "OWN" },
                  card: s.noun.card,
                },
              },
            }),
    ],
    // Reinzwurm Giriakarma: "if you chose a Dragon monster(s) for this effect"
    [
      "you chose {s:quantifiedCards} for this effect",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
          ? undefined
          : requires({
              atLeast: 1,
              of: {
                among: {
                  cards: BACK,
                  card: s.noun.card,
                },
              },
            }),
    ],
    // Control, possession, and existence checks generated orthogonally over side, quantity, and place
    ...(
      [
        ["you control", "OWN", 1],
        ["your opponent controls", "OPPONENT", undefined],
      ] as const
    ).flatMap(([ctrl, side, fixedCount]): Pattern[] => [
      ...conditionCardChecks(
        (qty) => `${ctrl} ${qty}`,
        () => FIELD(side),
        fixedCount ? (s) => (s.count === "ALL" ? undefined : fixedCount) : undefined,
      ),
      // Specific zones on the controller's field ("you control no monsters in your Main Monster Zone")
      ...(
        [
          ["no {x:cardPhrase}", (x: Noun, at: Where) => ({ not: control(x, at) })],
          ["{n:number} or more {x:cardPhrase}", (x: Noun, at: Where, n: number) => control(x, at, n)],
          [
            "{n:number} or fewer {x:cardPhrase}",
            (x: Noun, at: Where, n: number) => ({ not: control(x, at, n + 1) }),
          ],
          [
            "{n:number} or less {x:cardPhrase}",
            (x: Noun, at: Where, n: number) => ({ not: control(x, at, n + 1) }),
          ],
        ] as const
      ).map(([qty, make]): Pattern => [
        `${ctrl} ${qty} {at:fromOrInPlaces}`,
        ({ x, at, n }: { x: Noun; at: Where; n?: number }): Fragment | undefined =>
          at.side === side && at.places.every((place) => FIELD_ZONES.includes(place))
            ? requires(make(x, at, n!))
            : undefined,
      ]),
    ]),
    ...(
      [
        ["you have", "your", "OWN"],
        ["your opponent has", "their", "OPPONENT"],
      ] as const
    ).flatMap(([have, whose, side]) => [
      ...conditionCardChecks<{ l: Pick<Where, "places" | "faceUp"> }>(
        (qty) => `${have} ${qty} in ${whose} {l:placeList}`,
        ({ l }) => where(side, l.places, l.faceUp),
        (s) => (s.count === "ALL" ? undefined : 1),
      ),
      [
        `${have} {n:number} or more {x:cardPhrase} with different names in ${whose} {l:placeList}`,
        ({ n, x, l }): Fragment => {
          const { from, card } = pickOf(one, x, where(side, l.places, l.faceUp));
          return requires({
            atLeast: n,
            of: { different: { cards: { all: { from, card } }, by: "NAME" } },
          });
        },
      ] as Pattern,
    ]),
    // At least 1 of each of two Attributes across field/GY (Sky Striker Mobilize - Linkage!)
    [
      "you have at least 1 {a:attribute} and 1 {b:attribute} {x:cardPhrase} {at:fromOrInPlaces}",
      ({ a, b, x, at }): Fragment | undefined => {
        if (a === b || at.side !== "OWN") return undefined;
        const { from, card } = pickOf(one, x, at);
        return requires({ oneOfEach: { in: { all: { from, card } }, attributes: [a, b] } });
      },
    ],
    ...["there is", "there are"].flatMap((there) =>
      conditionCardChecks<{ at: Where }>(
        (qty) => `${there} ${qty} {at:fromOrInPlaces}`,
        ({ at }) => at,
      ),
    ),
    ...["is", "are"].flatMap((verb) =>
      conditionCardChecks<{ at: Where }>(
        (qty) => `${qty} ${verb} {at:fromOrInPlaces}`,
        ({ at }) => at,
      ),
    ),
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
    // Evilswarm Exciton Knight: "your opponent has more total cards in their hand and field than you do"
    [
      "your opponent has more total cards in their hand and field than you do",
      (): Fragment =>
        requires({
          compare: {
            value: countOf({ card: {}, monster: false }, where("OPPONENT", ["HAND", "ONFIELD"])),
            is: "MORE",
            to: countOf({ card: {}, monster: false }, where("OWN", ["HAND", "ONFIELD"])),
          },
        }),
    ],
    [
      "this card is in the center Main Monster Zone",
      (): Fragment => requires(thisIs(center())),
    ],
    [
      "this card is in the Main Monster Zone",
      (): Fragment => requires(thisIs({ places: ["MZONE"], numbers: { SEQUENCE: { max: 4 } } })),
    ],
    [
      "this card is in the Extra Monster Zone",
      (): Fragment => requires(thisIs({ places: ["MZONE"], numbers: { SEQUENCE: { min: 5 } } })),
    ],
    // This card and another matching card are in a place (Reinzwurm Gigalovendra, Reinzwurm Giriakarma)
    ...[
      "this card and {s:quantifiedCards} are in your {l:placeList}",
      "you have this card and {s:quantifiedCards} in your {l:placeList}",
    ].map(
      (words): Pattern => [
        words,
        ({ s, l }): Fragment | undefined => {
          if (s.count === "ALL" || s.pluralOptional) return undefined;
          const { from, card } = pickOf(one, s.noun, where("OWN", l.places, l.faceUp));
          return {
            where: l.places,
            requires: [
              {
                atLeast: s.count.min,
                of: {
                  matching: {
                    count: 1,
                    from,
                    card: both(card, { states: ["NOT_SELF"] }),
                    targetable: false,
                  },
                },
              },
            ],
          };
        },
      ],
    ),
    [
      "this card is in the Monster Zone",
      (): Fragment => ({ where: ["MZONE"] }),
    ],
    [
      "this card is in your Monster Zone",
      (): Fragment => ({ where: ["MZONE"] }),
    ],
    // All materials used for this card's Summon were monsters you controlled (Zenna's Deceiving Doll Maidens)
    [
      "all materials used for its {f:frame} Summon were monsters you controlled",
      (): Fragment =>
        requires(
          { atLeast: 1, of: { cards: { who: "SUMMON_MATERIALS", of: THIS } } },
          {
            not: {
              atLeast: 1,
              of: {
                among: {
                  cards: { who: "SUMMON_MATERIALS", of: THIS },
                  card: { none: [{ places: ["ONFIELD"], controller: "OWN" }] },
                },
              },
            },
          },
        ),
    ],
    [
      "this effect was activated on the field",
      (): Fragment => requires(thisIs({ wasIn: ["ONFIELD"] })),
    ],
    [
      "you used {n:number} or more materials",
      ({ n }): Fragment =>
        requires({ atLeast: n, of: { cards: { who: "SUMMON_MATERIALS", of: THIS } } }),
    ],
    [
      "in the center Main Monster Zone",
      (): Fragment => requires(thisIs(center())),
    ],
    ...["your", "the"].flatMap((whose): Pattern[] => [
      [
        `this card is in ${whose} {l:placeList}`,
        ({ l }): Fragment => ({ where: l.places }),
      ],
      [
        `this card is in ${whose} {l:placeList} , except the turn it was sent there`,
        ({ l }): Fragment => ({
          where: l.places,
          requires: [{ not: thisIs({ states: ["ARRIVED_THIS_TURN"] }) }],
        }),
      ],
    ]),
    [
      "this card is on the field or in the GY",
      (): Fragment => ({ where: ["ONFIELD", "GRAVE"] }),
    ],
    ["this monster is on the field", (): Fragment => ({ where: ["MZONE"] })],
    ["{g:gyTurnCondition}", ({ g }) => g],
    // Life Points: "is" or "are", as texts write both
    ...(
      [
        ["lower than", "LESS"],
        ["higher than", "MORE"],
        ["less than or equal to", "AT_MOST"],
        ["greater than or equal to", "AT_LEAST"],
      ] as const
    ).flatMap(([words, is]): Pattern[] =>
      ["are", "is"].map((verb): Pattern => [
        `your LP ${verb} ${words} your opponent's`,
        (): Fragment => lifePoints(is),
      ]),
    ),
    ...(
      [
        ["less", "AT_MOST"],
        ["more", "AT_LEAST"],
      ] as const
    ).flatMap(([word, is]): Pattern[] =>
      ["are", "is"].map((verb): Pattern => [
        `your LP ${verb} {n:number} or ${word}`,
        ({ n }): Fragment => lifePoints(is, n),
      ]),
    ),
    // LP gap check ("your opponent's LP are at least 2000 higher than yours": Helpoemer, Chanter of the Sun God)
    ...["are", "is"].map(
      (verb): Pattern => [
        `your opponent's LP ${verb} at least {n:number} higher than yours`,
        ({ n }): Fragment =>
          requires({
            compare: {
              value: { subtract: [{ lifePoints: "OPPONENT" }, { lifePoints: "OWN" }] },
              is: "AT_LEAST",
              to: n,
            },
          }),
      ],
    ),
    // Where this card is, without it: "This card's name becomes "Dark Magician" while on the field or in the GY"
    ["{h:selfPlaces}", ({ h }): Fragment => ({ where: h })],
    ["it is {h:selfPlaces}", ({ h }): Fragment => ({ where: h })],
    // A Spell or Trap that is a monster is in a Monster Zone: as what its own effect Summoned it as
    ["this card was Summoned this way", (): Fragment => SUMMONED_THIS_WAY],
    [
      "you control this card Summoned this way",
      (): Fragment => ({ where: ["MZONE"], requires: [thisIs({ summonedBy: ["SELF"], controller: "OWN" })] }),
    ],
    // This card was Fusion/Synchro/Xyz/Link Summoned using a named monster (Salamangreat Heatleo, Sunlight Wolf, King of Beasts)
    ...["", " as material"].flatMap((tail): Pattern[] => [
      [
        `this card was {f:frame} Summoned using {x:cardName}${tail}`,
        ({ f, x }): Fragment => ({
          where: ["MZONE"],
          requires: [summonedBy(f), materialsInclude({ names: x })],
        }),
      ],
      [
        `you control this card that was {f:frame} Summoned using {x:cardName}${tail}`,
        ({ f, x }): Fragment => ({
          where: ["MZONE"],
          requires: [summonedBy(f), materialsInclude({ names: x })],
        }),
      ],
    ]),
    // What the cost moved, by its printed Type (Haggard Lizardose's "then if you banished a monster that was originally
    // Reptile, draw 1 card": tc:GetOriginalRace()==RACE_REPTILE, of the card its cost banished)
    ...(
      [
        ["banished", "BANISH"],
        ["Tributed", "TRIBUTE"],
        ["discarded", "DISCARD"],
      ] as const
    ).map(([verb, move]): Pattern => [
      `you ${verb} a monster that was originally {r:race}`,
      ({ r }): Fragment =>
        requires({ atLeast: 1, of: { among: { cards: { moved: move }, card: { originalRaces: [r] } } } }),
    ]),
    // The card mentioned last, by its Level (the Predaplants' "place 1 Predator Counter on it, and if it is Level 2 or
    // higher, it becomes Level 1"; c:IsLevelAbove(2))
    ...(
      [
        ["higher", "min"],
        ["lower", "max"],
      ] as const
    ).map(([words, bound]): Pattern => [
      `it is Level {n:number} or ${words}`,
      ({ n }): Fragment => requires({ is: { cards: BACK_ONE, filter: { numbers: { LEVEL: { [bound]: n } } } } }),
    ]),
    [
      "this card is an Effect Monster",
      (): Fragment => ({ where: ["MZONE"], requires: [thisIs({ allTypes: ["EFFECT", "MONSTER"] })] }),
    ],
    ["this card is treated as a monster", (): Fragment => ({ where: ["MZONE"] })],
    // A Continuous Spell/Trap is in a Spell & Trap Zone
    ...(
      [
        ["Spell", "SPELL"],
        ["Trap", "TRAP"],
      ] as const
    ).flatMap(([word, type]): Pattern[] => [
      [
        `this card is a Continuous ${word}`,
        (): Fragment => ({
          where: ["SZONE"],
          requires: [thisIs({ allTypes: ["CONTINUOUS", type] })],
        }),
      ],
      [
        `this card is treated as a Continuous ${word}`,
        (): Fragment => ({
          where: ["SZONE"],
          requires: [thisIs({ allTypes: ["CONTINUOUS", type] })],
        }),
      ],
    ]),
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
    // The Pendulum Zone this card isn't in ("if you have an "Enneacraft" card in your other Pendulum Zone")
    [
      "you have {s:quantifiedCards} in your other Pendulum Zone",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.upTo
          ? undefined
          : requires(
              control(
                { ...s.noun, card: both(s.noun.card, { states: ["NOT_SELF"] }) },
                where("OWN", ["PZONE"]),
                s.count.min,
              ),
            ),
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
    // Sent there earlier this turn, whatever has happened to it since: the count is of the sendings ("During the End Phase,
    // if a Fusion Monster(s) was sent to your GY this turn", or a named card: "if "The Immortal Sun God" was sent to your GY this turn")
    ...["{s:quantifiedCards}", "{s:quantifiedCards} ( s )"].map(
      (cards): Pattern => [
        `${cards} was sent {t:sentToGyTail} this turn`,
        ({ s, t }): Fragment | undefined =>
          s.count === "ALL" || s.upTo
            ? undefined
            : requires({
                atLeast: s.count.min,
                of: { cards: happened(["TO_GRAVE"], both(s.noun.card, t.card ?? {})) },
              }),
      ],
    ),
    [
      "{x:cardName} was sent {t:sentToGyTail} this turn",
      ({ x, t }): Fragment =>
        requires({
          atLeast: 1,
          of: { cards: happened(["TO_GRAVE"], both({ names: x }, t.card ?? {})) },
        }),
    ],
    // Destroyed by battle earlier this turn (Favorite HERO Flame Wingman's "If a monster(s) was destroyed by battle this turn")
    ...["{s:quantifiedCards}", "{s:quantifiedCards} ( s )"].map(
      (cards): Pattern => [
        `${cards} was destroyed by battle this turn`,
        ({ s }): Fragment | undefined =>
          s.count === "ALL" || s.upTo
            ? undefined
            : requires({
                atLeast: s.count.min,
                of: { cards: happened(["DESTROYED"], both(s.noun.card, { reasons: ["BATTLE"] })) },
              }),
      ],
    ),
    [
      "{a:amount} is more than {b:amount}",
      ({ a, b }): Fragment =>
        requires({ compare: { value: a, is: "MORE", to: b } }),
    ],
    // Opponent activated a monster effect this turn (anywhere, or in specific places, or during your Main Phase): K9 / Triple Tactics Talent
    ...["", " in the {l:placeList}"].flatMap((place) =>
      ["", " during your Main Phase"].map((phase): Pattern => [
        `your opponent has activated a monster effect${place}${phase} this turn`,
        ({ l }: { l?: Pick<Where, "places" | "faceUp"> }): Fragment =>
          requires(
            ...(phase ? [{ turn: "OWN" as const }] : []),
            {
              compare: {
                value: {
                  activations: {
                    player: "OPPONENT",
                    types: ["MONSTER"],
                    ...(l ? { from: l.places } : {}),
                    ...(phase ? { phases: ["MAIN1", "MAIN2"] } : {}),
                  },
                },
                is: "AT_LEAST",
                to: 1,
              },
            },
          ),
      ]),
    ),
    // What the effect's draw drew (Pot of Sloth's "then if you drew 2 or more cards")
    [
      "you drew {n:number} or more cards",
      ({ n }): Fragment => requires({ compare: { value: { countOf: { moved: "DRAW" } }, is: "AT_LEAST", to: n } }),
    ],
    ...["this card has material", "it has material"].map(
      (words): Pattern => [
        words,
        (): Fragment =>
          requires({ atLeast: 1, of: { cards: { who: "MATERIALS_OF", of: THIS } } }),
      ],
    ),
    [
      "this card has {x:cardName} as material",
      ({ x }): Fragment =>
        requires({
          atLeast: 1,
          of: { among: { cards: { who: "MATERIALS_OF", of: THIS }, card: { names: x } } },
        }),
    ],
    [
      "your {x:cardPhrase} battled this turn",
      ({ x }): Fragment =>
        requires({
          atLeast: 1,
          of: { cards: happened(["BATTLED"], { ...x.card, controller: "OWN" }) },
        }),
    ],
    [
      "{s:quantifiedCards} battled this turn",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.upTo
          ? undefined
          : requires({
              atLeast: s.count.min,
              of: { cards: happened(["BATTLED"], s.noun.card) },
            }),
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
    // Among the cards the effect excavated ("if you excavated a "Sky Striker" card": g:IsExists over them)
    [
      "you excavated {s:quantifiedCards}",
      ({ s }): Fragment | undefined =>
        s.count === "ALL" || s.count.min !== 1 || s.count.max !== 1
          ? undefined
          : requires({ atLeast: 1, of: { among: { cards: backTo("REVEAL"), card: withoutMonster(s.noun.card) } } }),
    ],
    ...["this card", "it"].map(
      (who): Pattern => [
        `${who} has {s:quantifiedCards} as material`,
        ({ s }): Fragment => requires(hasMaterial(s)),
      ],
    ),
    [
      "the detached material was {s:quantifiedCards}",
      ({ s }): Fragment =>
        requires({
          is: { cards: backTo("DETACH"), filter: s.noun.card },
        }),
    ],
    [
      "you control this Normal Summoned / Set card",
      (): Fragment => requires(summonedBy("NORMAL")),
    ],
    // Summoned another way (Secreterion Dragon's "While you control this Fusion Summoned card")
    [
      "you control this {f:frame} Summoned card",
      ({ f }): Fragment => requires(summonedBy(f)),
    ],
    // This monster is already on its player's field ("while you control this monster")
    ["you control this monster", (): Fragment => ({ where: ["MZONE"] })],
    // This Link Monster points to at least 1 monster ("While this card points to a monster") or no monsters (Gorgon of Zilofthonia)
    [
      "this card points to a monster",
      (): Fragment => requires(control({ card: pointedTo, monster: true }, FIELD("BOTH"))),
    ],
    [
      "this card points to no monsters",
      (): Fragment => requires({ not: control({ card: pointedTo, monster: true }, FIELD("BOTH")) }),
    ],
    // At least n differently-named face-up banished cards of the player's ("While 3 or more of your "Maliss" Traps with different names are banished")
    [
      "{n:number} or more of your {x:cardPhrase} with different names are banished",
      ({ n, x }): Fragment => {
        const { from, card } = pickOf(one, x, where("OWN", ["REMOVED"], ["REMOVED"]));
        return requires({
          atLeast: n,
          of: { different: { cards: { all: { from, card } }, by: "NAME" } },
        });
      },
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
    ...(
      [
        ["a Spell Card or effect", ["SPELL"]],
        ["a Trap Card or effect", ["TRAP"]],
        ["a Spell / Trap Card or effect", ["SPELL", "TRAP"]],
      ] as const
    ).map(([words, types]): Pattern => [
      `${words} was activated this turn`,
      (): Fragment =>
        requires({
          compare: {
            value: { activations: { player: "BOTH", types: [...types] } },
            is: "AT_LEAST",
            to: 1,
          },
        }),
    ]),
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
        `this card is in ${gy} because it was sent there from the {l:placeList} this turn while face-up`,
        ({ l }): Fragment => arrivedInGy({ wasIn: l.places, wasPositions: ["FACEUP"] }),
      ],
      [
        `this card is in ${gy} because it was sent there from your {l:placeList} this turn`,
        ({ l }): Fragment => arrivedInGy({ wasIn: l.places, wasController: "OWN" }),
      ],
      [
        `this card is in ${gy} because it was destroyed on the field and sent there this turn`,
        (): Fragment => arrivedInGy({ reasons: ["DESTROY"], wasIn: ["ONFIELD"] }),
      ],
      [
        `this card is in ${gy} because it was destroyed and sent there this turn`,
        (): Fragment => arrivedInGy({ reasons: ["DESTROY"] }),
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
    ["in the hand or on the field", (): Place[] => ["HAND", "ONFIELD"]],
  ],
};
