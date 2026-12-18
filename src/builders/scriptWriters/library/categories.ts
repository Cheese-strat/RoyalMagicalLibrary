/**
 * ocgcore's categories (SetCategory): how the engine encodes what an activated effect does, for the cards that respond
 * to what an effect includes (Ash Blossom & Joyous Spring, Ghost Belle & Haunted Mansion, Necrovalley). No words on a
 * card say them, so RML doesn't hold them: they are a bridge encoding, worked out here from what the effect's moves do
 * and the card's printed kind (the writer README's "Categories" section has each rule and why).
 */
import type { CardFilter, CardSchema, EffectKind, EffectSchema, Move, Place, Places } from "../../../lib/cardSchema.js";

/** ocgcore's categories, in the order of their bits. */
const CATEGORIES = [
  "DESTROY",
  "RELEASE",
  "REMOVE",
  "TOHAND",
  "TODECK",
  "TOGRAVE",
  "DECKDES",
  "HANDES_SELF",
  "SUMMON",
  "SPECIAL_SUMMON",
  "TOKEN",
  "GRAVE_ACTION",
  "POSITION",
  "CONTROL",
  "DISABLE",
  "DISABLE_SUMMON",
  "DRAW",
  "SEARCH",
  "EQUIP",
  "DAMAGE",
  "RECOVER",
  "ATKCHANGE",
  "DEFCHANGE",
  "COUNTER",
  "COIN",
  "DICE",
  "LEAVE_GRAVE",
  "GRAVE_SPSUMMON",
  "NEGATE",
  "ANNOUNCE",
  "FUSION_SUMMON",
  "TOEXTRA",
  "MSET",
  "SSET",
  "HANDES_OPPO",
];

/** The kinds that are never activated, so have no chain link and no categories. */
const NEVER_ACTIVATED = new Set<EffectKind>(["CONTINUOUS", "AUTO", "UNCLASSIFIED", "CONDITION"]);

/** What the categories need to know of the card: its kind, and where it goes when it leaves the field. */
interface Context {
  kind: "MONSTER" | "SPELL" | "TRAP";
  /** A Fusion, Synchro, Xyz or Link Monster: returned to the Extra Deck, not the Deck. */
  extraDeck: boolean;
  /** A Pendulum Monster: destroyed, it goes face-up to the Extra Deck, not the GY. */
  pendulumMonster: boolean;
}

const EXTRA_DECK_FRAMES = new Set(["FUSION", "SYNCHRO", "XYZ", "LINK"]);

function contextOf(card: Pick<CardSchema, "printed">): Context {
  const printed = card.printed;
  if (printed.kind !== "MONSTER") return { kind: printed.kind, extraDeck: false, pendulumMonster: false };
  return {
    kind: "MONSTER",
    extraDeck: EXTRA_DECK_FRAMES.has(printed.frame),
    pendulumMonster: printed.abilities?.includes("PENDULUM") ?? false,
  };
}

/** Where its own event leaves this card: sent to the GY, banished, added to the hand, or destroyed (to the GY, or face-up to the Extra Deck for a Pendulum Monster). */
function after(event: string | undefined, context: Context): Place[] | undefined {
  if (event === "DESTROYED" || event === "BATTLE_DESTROYED") return context.pendulumMonster ? ["EXTRA"] : ["GRAVE"];
  const places: Record<string, Place[]> = { TO_GRAVE: ["GRAVE"], REMOVE: ["REMOVED"], TO_HAND: ["HAND"] };
  return event ? places[event] : undefined;
}

/** Whether a CardFilter describes Spells/Traps (including exactTypes/allTypes/anyOf/named S/T) rather than monsters. */
function isSpellTrapSetFilter(card: CardFilter | undefined): boolean {
  if (!card) return false;
  const hasST = (list?: string[]) => list?.some((t) => t === "SPELL" || t === "TRAP") ?? false;
  const hasMonster = (list?: string[]) => list?.includes("MONSTER") ?? false;
  if (hasST(card.types) || hasST(card.allTypes) || hasST(card.exactTypes)) return !hasMonster(card.types);
  if (card.anyOf?.length) {
    return (
      !card.anyOf.some((b) => hasMonster(b.types) || hasMonster(b.allTypes) || hasMonster(b.exactTypes)) &&
      card.anyOf.some((b) => isSpellTrapSetFilter(b))
    );
  }
  return Boolean(card.names?.length && !hasMonster(card.types) && !hasMonster(card.allTypes) && !hasMonster(card.exactTypes));
}
/** Cards that can only be Fusion, Synchro, Xyz or Link Monsters, which go back to the Extra Deck, not the Deck. */
const extraDeckOnly = (card: CardFilter | undefined): boolean =>
  !!card?.types?.length && card.types.every((type) => EXTRA_DECK_FRAMES.has(type));

/** The Summons, which take a card from where it is to the field. */
const SUMMONS = new Set(["SPECIAL_SUMMON", "FUSION_SUMMON", "SYNCHRO_SUMMON", "XYZ_SUMMON", "LINK_SUMMON", "RITUAL_SUMMON"]);
/** The moves out of the GY Ghost Belle names, besides a Special Summon: to the hand, Deck or Extra Deck, and banished. */
const GRAVE_ACTIONS = new Set(["TO_HAND", "TO_DECK", "TO_EXTRA_FACEUP", "BANISH"]);
/** The other moves out of the GY, which Necrovalley negates with the rest. */
const LEAVES_GRAVE = new Set(["ACTIVATE_CARD", "ATTACH", "EQUIP", "PLACE", "SET", "RETURN_TO_FIELD"]);

/** Where a move's cards are: where they can be, and whether that is known as the effect is activated. */
interface Taken {
  places: Place[];
  known: boolean;
}

/**
 * The categories an activated effect's chain link declares (SetCategory): none for an effect that is never activated.
 * They come from what it does on resolution, and where it takes cards from; this card is where the effect works from
 * (its range), or where its own event left it.
 */
export function effectCategories(card: Pick<CardSchema, "printed">, effect: EffectSchema): string[] {
  if (NEVER_ACTIVATED.has(effect.kind)) return [];
  const context = contextOf(card);
  const range = effect.from ?? (effect.eventOf === "SELF" ? after(effect.event, context) : undefined);
  const found = new Set<string>();
  // constant.lua: CATEGORY_ANNOUNCE is an effect that declares a card name on activation (Engraver of the Mark, Slip of the Tongue)
  if (effect.onActivation?.some((m) => m.move === "DECLARE" && m.declare?.includes("CODE"))) found.add("ANNOUNCE");
  return categoriesOf(
    (effect.does ?? []).flatMap((part) => part.moves ?? []),
    context,
    range,
    found,
  );
}

/**
 * What moves declare: each kind of move, what the effects they give do and apply (Mulcharmy Fuwalos draws, as Maxx "C"'s
 * script says it does), and where they take cards from. A pick made as it resolves can still take them from any of its
 * places; a target, or this card, is where it is, so the effect takes cards from a place only when they can be nowhere
 * else (S:P Little Knight's "1 card on the field or in either GY" doesn't move a card out of the GY when it targets one
 * on the field). A pick's places are on the first move that takes it.
 */
function categoriesOf(moves: Move[], context: Context, range: Place[] | undefined, found = new Set<string>()): string[] {
  const picks = new Map<string, Taken>();
  for (const move of moves) {
    const cards = move.cards as { ref?: string; who?: string; token?: number } | undefined;
    const described = move.from && {
      places: [...(move.from.own ?? []), ...(move.from.opponent ?? [])],
      known: move.pick === "TARGETED",
    };
    if (described && cards?.ref) picks.set(cards.ref, described);
    const taken =
      described ??
      (cards?.ref
        ? picks.get(cards.ref)
        : cards?.who === "THIS_CARD" && range
          ? { places: range, known: true }
          : undefined);
    const places = taken?.places ?? [];
    const from = (place: Place) =>
      (taken?.known ? places.every((p) => p === place) : places.includes(place)) && places.length > 0;
    const of: Record<string, string[]> = {
      TO_HAND: ["TOHAND", ...(from("DECK") ? ["SEARCH"] : [])],
      TO_GRAVE: ["TOGRAVE", ...(from("DECK") ? ["DECKDES"] : [])],
      // Cards in the Deck already (excavated ones, put on its bottom) don't return to it: it is only put in another order
      TO_DECK:
        places.length && places.every((place) => place === "DECK")
          ? []
          : [(cards?.who === "THIS_CARD" && context.extraDeck) || extraDeckOnly(move.card) ? "TOEXTRA" : "TODECK"],
      // A Pendulum Monster added to the Extra Deck face-up (Pendulum Treasure's script: TOEXTRA)
      TO_EXTRA_FACEUP: ["TOEXTRA"],
      BANISH: ["REMOVE"],
      DESTROY: ["DESTROY"],
      DISCARD: [move.from?.opponent?.includes("HAND") && !move.from?.own?.length ? "HANDES_OPPO" : "HANDES_SELF"],
      // From the Deck, DECKDES too: constant.lua defines it as sending from the Deck to the GY or Special Summoning from
      // it. A Special Summon "treated as a Fusion Summon" is one; a Token's is a Token made
      SPECIAL_SUMMON: [
        "SPECIAL_SUMMON",
        ...(from("DECK") ? ["DECKDES"] : []),
        ...(move.summonType?.includes("FUSION") ? ["FUSION_SUMMON"] : []),
        ...(cards && "token" in cards ? ["TOKEN"] : []),
      ],
      SYNCHRO_SUMMON: ["SPECIAL_SUMMON"],
      XYZ_SUMMON: ["SPECIAL_SUMMON"],
      LINK_SUMMON: ["SPECIAL_SUMMON"],
      RITUAL_SUMMON: ["SPECIAL_SUMMON"],
      FUSION_SUMMON: ["SPECIAL_SUMMON", "FUSION_SUMMON"],
      // A Normal Summon whose move leaves its position open can be a Set (writeNormalSummon's Duel.MSet): a Tribute
      // Summon not said to be face-up
      NORMAL_SUMMON: ["SUMMON", ...(!move.position?.includes("FACEUP") ? ["MSET"] : [])],
      TRIBUTE: ["RELEASE"],
      // constant.lua:718 — CATEGORY_EQUIP is only for effects that equip this card itself ("请勿用于把其他卡装备的效果")
      EQUIP: move.pick === "THIS_CARD" || cards?.who === "THIS_CARD" ? ["EQUIP"] : [],
      TAKE_CONTROL: ["CONTROL"],
      NEGATE_EFFECT: ["DISABLE"],
      NEGATE_ACTIVATION: ["NEGATE"],
      NEGATE_SUMMON: ["DISABLE_SUMMON"],
      DRAW: ["DRAW"],
      DAMAGE: ["DAMAGE"],
      GAIN_LP: ["RECOVER"],
      // Placing counters, not removing them (every script with CATEGORY_COUNTER adds counters)
      ADD_COUNTER: ["COUNTER"],
      // To face-down Defense Position too: a change of battle position, which a Set isn't
      CHANGE_POSITION: ["POSITION"],
      // A Spell or Trap Set (this card when it is one, or a Spell/Trap filter including exactTypes/allTypes/anyOf) is SSET
      SET: [
        (cards?.who === "THIS_CARD" && context.kind !== "MONSTER") || isSpellTrapSetFilter(move.card)
          ? "SSET"
          : "MSET",
      ],
    };
    for (const category of of[move.move] ?? []) found.add(category);
    // A Fusion Summon that banishes its materials, or shuffles them into the Deck, moves them so as well (Albion the
    // Branded Dragon's script: REMOVE), from the places they are chosen from
    const materials = (move.to as { all?: { from: Places } } | undefined)?.all;
    if (move.move === "FUSION_SUMMON" && move.materialMove && materials)
      categoriesOf([{ move: move.materialMove, pick: "CHOSEN", from: materials.from }], context, range, found);
    if (move.move === "FUSION_SUMMON" && move.extraMaterials) {
      for (const extra of move.extraMaterials) {
        const extraFrom = (extra.to as { all?: { from: Places } } | undefined)?.all?.from;
        if (extra.materialMove && extraFrom)
          categoriesOf([{ move: extra.materialMove, pick: "CHOSEN", from: extraFrom }], context, range, found);
      }
    }
    // A card moved out of the GY: Special Summoned (GRAVE_SPSUMMON), or moved as Ghost Belle names (GRAVE_ACTION), which
    // are what Ghost Belle reads; or any other way (LEAVE_GRAVE), what Necrovalley reads besides those
    if (from("GRAVE") && SUMMONS.has(move.move)) found.add("GRAVE_SPSUMMON");
    if (from("GRAVE") && GRAVE_ACTIONS.has(move.move)) found.add("GRAVE_ACTION");
    if (from("GRAVE") && LEAVES_GRAVE.has(move.move)) found.add("LEAVE_GRAVE");
    for (const applied of move.effect?.applies ?? []) {
      if (["DISABLE", "DISABLE_EFFECT"].includes(applied.effect)) found.add("DISABLE");
      if (/^(UPDATE|SET)_(BASE_)?ATTACK/.test(applied.effect)) found.add("ATKCHANGE");
      if (/^(UPDATE|SET)_(BASE_)?DEFENSE/.test(applied.effect)) found.add("DEFCHANGE");
    }
    // What an effect it gives does is declared too: the card it is given to could be anywhere
    categoriesOf((move.effect?.does ?? []).flatMap((part) => part.moves ?? []), context, undefined, found);
  }
  return CATEGORIES.filter((category) => found.has(category));
}
