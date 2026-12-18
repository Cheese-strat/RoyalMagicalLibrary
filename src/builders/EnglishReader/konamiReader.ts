/**
 * A card's text read into RML (README.md): its stages are names, then sentences, and the first part a stage can't
 * read ends the reading with a TextStop (parts.ts). A grammar reads whole effects, and what follows from them is
 * worked out once the text is read (finish.ts).
 */
import type {
  Applied,
  CardFilter,
  Declaration,
  CardRules,
  CardSchema,
  CardSource,
  Condition,
  EffectSchema,
  ExtraMaterials,
  Limit,
  LinkMarker,
  Listed,
  Material,
  MonsterAbility,
  MonsterFrame,
  Move,
  Printed,
  SpellType,
  SummonMethod,
  TrapType,
} from "../../lib/cardSchema.js";
import type { Library } from "../../lib/library.js";
import {
  given,
  holds,
  lifted,
  readingWith,
  tagsOf,
  Unsaid,
  withRulings,
} from "../../lib/ruled.js";
import type { Rulings } from "../../lib/rulings.js";
import { Reader } from "./engine.js";
import {
  type Context,
  finishEffect,
  finishSummon,
  isActivation,
  prune,
  Unresolved,
} from "./finish.js";
import { GRAMMAR, twins } from "./grammar.js";
import { CONDITIONS, continuous, FIELD, IN_DECLARED_ZONE } from "./grammar/shared.js";
import {
  type AboveDraft,
  aboveMaterials,
  GEMINI_STATUS,
  type TextSentence,
} from "./grammar/text.js";
import { type Part, replaceCounters, replaceNames, TextStop } from "./parts.js";
import { withReasons } from "./reasons.js";
import {
  BACK_ONE,
  both,
  type Draft,
  type EquipTo,
  type MoveDraft,
  one,
  pickOf,
  type Sentence,
  type SummonDraft,
  type PrintedStats,
  THIS,
  withoutMonster,
} from "./phrases.js";

const reader = new Reader(GRAMMAR);

// The ADDITION ruling whose effect is built dynamically from the card's parsed equipTo clause
const EQUIP = "equip-spells-are-activated-on-a-monster";

const FRAMES: MonsterFrame[] = [
  "TOKEN",
  "LINK",
  "XYZ",
  "SYNCHRO",
  "FUSION",
  "RITUAL",
  "EFFECT",
  "NORMAL",
];
const ABILITIES: MonsterAbility[] = [
  "TUNER",
  "PENDULUM",
  "FLIP",
  "GEMINI",
  "UNION",
  "SPIRIT",
  "TOON",
  "SPECIAL_SUMMON_ONLY",
];
/** The ability's TYPE_ flag, where its name isn't the flag's. */
const ABILITY_FLAGS: Partial<Record<MonsterAbility, string>> = {
  GEMINI: "DUAL",
  SPECIAL_SUMMON_ONLY: "SPSUMMON",
};
const EXTRA_DECK: MonsterFrame[] = ["FUSION", "SYNCHRO", "XYZ", "LINK"];
/** MyCard's Pendulum layout: "Pendulum Scale = N" (or "L/R"), an optional "[ Pendulum Effect ]", 40 dashes, then "[ Monster Effect ]". */
const PENDULUM_LAYOUT =
  /^Pendulum Scale = (\d+)(?:\/(\d+))?\r\n(?:\[ Pendulum Effect \]\r\n([\s\S]*?)\r\n)?-{40}\r\n\[ Monster Effect \]\r\n([\s\S]*)$/;

/**
 * Something reading found for a person to decide, which doesn't stop the reading (Cheesestrat, 2026-11-14): RML says what
 * the text says, and a warning says what else holds that the text doesn't say, or where the database disagrees with it.
 */
export interface TextWarning {
  /** The part of the text it is about (its label), when it is about one. */
  part?: string;
  reason: string;
}

/**
 * The card its text describes, with what the rulings that hold give it (the TCG's, unless others are given), each such
 * value tagged with its rulings (ruled); what it warns of is added to warnings. The text is read for what it says, then
 * the rulings are applied as their files say (gives); those that can't be written that way yet are given as it is read.
 */
export function konamiReader(
  library: Library,
  code: number,
  readerVersion: string,
  warnings: TextWarning[] = [],
  rulings: Rulings = library.rulings,
): CardSchema {
  return readingWith(rulings, () =>
    readText(library, code, readerVersion, warnings, rulings),
  );
}

function readText(
  library: Library,
  code: number,
  readerVersion: string,
  warnings: TextWarning[],
  rulings: Rulings,
): CardSchema {
  const [, name, text] =
    library.db.exec(`SELECT * FROM texts WHERE id = ${code}`)[0]?.values[0] ??
    [];
  if (typeof text !== "string" || typeof name !== "string")
    throw new Error(`card ${code} has no text row`);
  const [, , , , type, atk, def, stars, race, attribute] = (library.db.exec(
    `SELECT * FROM datas WHERE id = ${code}`,
  )[0]?.values[0] ?? []) as number[];
  if (typeof type !== "number") throw new Error(`card ${code} has no data row`);
  const types = library.constants.flags("TYPE_", type);

  // ---- the parts of the text, and what is printed ----
  const parts: Part[] = [];
  let printed: Printed;
  let context: Omit<Context, "pendulum">;
  let frame: MonsterFrame | undefined;
  if (types.includes("MONSTER")) {
    frame = FRAMES.find((f) => types.includes(f));
    if (!frame) throw new Error(`monster ${code} has no frame`);
    // Its Pendulum Scale as its text gives it, else as the database does, which a person checks where they disagree
    const database = types.includes("PENDULUM")
      ? { left: (stars >> 24) & 0xff, right: (stars >> 16) & 0xff }
      : undefined;
    const layout = text.match(PENDULUM_LAYOUT);
    const textScales = layout
      ? { left: Number(layout[1]), right: Number(layout[2] ?? layout[1]) }
      : undefined;
    const scales = textScales ?? database;
    if (
      textScales?.left !== database?.left ||
      textScales?.right !== database?.right
    )
      warnings.push({
        reason: `its text's Pendulum Scale is ${textScales ? (textScales.left === textScales.right ? textScales.left : `${textScales.left}/${textScales.right}`) : "none"}, the database's ${database ? `${database.left}/${database.right}` : "none"}`,
      });
    let monsterText = layout ? layout[4] : text;
    // An Extra Deck monster's first line is its materials, unless it starts with "(" or ends with "."
    const first = monsterText.match(/^[^\t\r\n]*/)![0];
    if (
      EXTRA_DECK.includes(frame) &&
      !first.startsWith("(") &&
      !first.endsWith(".")
    ) {
      parts.push({ label: "materials", text: first });
      monsterText = monsterText.slice(first.length).trimStart();
    }
    if (layout?.[3] !== undefined)
      parts.push({ label: "pendulum effect", text: layout[3] });
    const flavor =
      frame === "TOKEN" || frame === "NORMAL" ? monsterText : undefined;
    // A Fusion, Synchro, Xyz or Link Monster without effects can have nothing after its materials (Gem-Knight Pearl):
    // no part, rather than a part with no sentence
    const nothing = !types.includes("EFFECT") && monsterText.trim() === "";
    if (flavor !== undefined)
      parts.push({ label: "flavor text", text: flavor, flavor: true });
    else if (!nothing)
      parts.push({ label: "monster effect", text: monsterText });
    const level = stars & 0xff;
    printed = {
      kind: "MONSTER",
      frame,
      abilities: ABILITIES.filter((ability) =>
        types.includes(ABILITY_FLAGS[ability] ?? ability),
      ),
      attribute: library.constants.name("ATTRIBUTE_", attribute),
      race: library.constants.name("RACE_", race),
      level: frame !== "XYZ" && frame !== "LINK" ? level : undefined,
      rank: frame === "XYZ" ? level : undefined,
      link: frame === "LINK" ? level : undefined,
      atk: atk === -2 ? undefined : atk,
      def: frame === "LINK" || def === -2 ? undefined : def,
      linkMarkers:
        frame === "LINK"
          ? (library.constants.flags("LINK_MARKER_", def) as LinkMarker[])
          : undefined,
      scales,
      flavor,
    };
    context = { kind: "MONSTER" };
  } else if (types.includes("SPELL") || types.includes("TRAP")) {
    parts.push({ label: "effect", text });
    const spell = types.includes("SPELL");
    const subType = spell
      ? ((
          ["QUICKPLAY", "CONTINUOUS", "EQUIP", "FIELD", "RITUAL"] as SpellType[]
        ).find((t) => types.includes(t)) ?? "NORMAL")
      : ((["CONTINUOUS", "COUNTER"] as TrapType[]).find((t) =>
          types.includes(t),
        ) ?? "NORMAL");
    printed = spell
      ? { kind: "SPELL", subType: subType as SpellType }
      : { kind: "TRAP", subType: subType as TrapType };
    context = { kind: spell ? "SPELL" : "TRAP", subType };
  } else
    throw new Error(`card ${code} is neither a monster, a Spell nor a Trap`);

  // ---- names, then sentences ----
  for (const [i, part] of parts.entries()) {
    if (part.flavor) continue;
    const replaced = replaceNames(library, part.text);
    if (!("text" in replaced))
      throw new TextStop(
        parts,
        i,
        "names",
        replaced.at,
        replaced.length,
        replaced.reason,
      );
    part.replaced = replaceCounters(library, code, replaced.text);
  }
  const read = parts.map((part, i): Sentence[] => {
    if (part.flavor) return [];
    const materials = part.label === "materials";
    const reading = reader.read<unknown>(
      materials ? "materialsLine" : "text",
      part.replaced!,
    );
    if (!("value" in reading))
      throw new TextStop(
        parts,
        i,
        "sentences",
        reading.at,
        reading.length,
        reading.reason,
        reading.expected,
      );
    // Drafts are finished in place, and the grammar shares what it read between readings
    const value = structuredClone(reading.value);
    for (const reason of printedStatsDifferences(library, code, value))
      warnings.push({ part: part.label, reason });
    return materials ? [value as Sentence] : (value as Sentence[]);
  });

  // ---- what the sentences say, together ----
  const card = assemble(parts, read, context);
  // "Summoned this way" is by this card's own effect only on a card whose effect Special Summons it as a monster: on
  // another (Gladiator Beast Andabata's Contact Fusion), it is the way its text Summons it, which isn't read yet
  const summonsItself = card.effects.some(({ draft }) =>
    finds(draft, (value) => "move" in value && value.move === "SPECIAL_SUMMON" && "monster" in value),
  );
  for (const { draft, part } of card.effects) {
    if (stillTrapTypes(draft))
      throw stopAt(
        parts,
        part,
        "this card Special Summoned as a monster, without saying whether it is still a Trap",
      );
    if (
      !summonsItself &&
      finds(draft, (value) => "summonedBy" in value && (value.summonedBy as string[]).includes("SELF"))
    )
      throw stopAt(parts, part, "Summoned \"this way\" on a card that doesn't Special Summon itself as a monster");
  }
  // What a card says of the card it targets is of the one its activation keeps targeting: a card that keeps none says
  // it of nothing
  const keeps = card.effects.some(({ draft }) => keepsTarget(draft));
  if (!keeps) {
    const about = card.effects.find(({ draft }) =>
      JSON.stringify(draft).includes('"CARD_IT_TARGETS"'),
    );
    if (about)
      throw stopAt(
        parts,
        about.part,
        "words about the card this card targets, on a card whose activation keeps no target",
      );
  }
  // What a card says of what its activation declared ("that Type", "depending on the choice") is of what was declared: a
  // card whose activation declares no such thing says it of nothing
  const declares = card.effects.flatMap(({ draft }) =>
    (draft.onActivation ?? []).flatMap((move) => move.declare ?? []),
  );
  for (const { draft, part } of card.effects) {
    const missing = undeclared(draft, declares);
    if (missing)
      throw stopAt(
        parts,
        part,
        `words about the ${missing} this card's activation declares, on a card whose activation declares none`,
      );
  }
  context = { ...context, keepsTarget: keeps };
  const contextOf = (part: number): Context => ({
    ...context,
    pendulum: parts[part].label === "pendulum effect",
  });
  /** Finishes what a part says, stopping at the part where its words turn out to mean nothing (finish.ts's Unresolved). */
  const finish = <T>(part: number, finishing: (context: Context) => T): T => {
    try {
      return finishing(contextOf(part));
    } catch (error) {
      if (error instanceof Unresolved) throw stopAt(parts, part, error.message);
      throw error;
    }
  };
  const summons: SummonMethod[] = [];
  // Rules from the card's text alone; Extra Deck, Ritual, Pendulum and Normal/Tribute Summons are applied from JSON
  // rulings (gives) once the text is read.
  const rules: CardRules = {
    mustBeProperlySummoned: false,
    cannotNormalSummon: false,
    ...card.rules,
  };
  // Only one of this card, or of the cards that match: a text that names another card this way would be a rule of that
  // card
  if (card.only) {
    const { side, card: filter } = card.only;
    const names = filter.names;
    if (names && Object.keys(filter).length === 1) {
      if (names.length !== 1 || names[0] !== code)
        throw stopAt(
          parts,
          0,
          "only one of a card that isn't this one on the field",
        );
      rules.onlyOne = { side };
    } else rules.onlyOne = { side, card: filter };
  }
  // A procedure made of "the above cards" (a Contact Fusion) takes the materials line's materials, and then the line is a
  // Summon of its own only when the text says the card can be Summoned that way as well
  const aboves = card.summons.flatMap(
    ({ summon }) => (summon as AboveDraft).above ?? [],
  );
  const lineSummons = !!card.materials && !!frame && aboves.every((a) => a.lineSummons);
  if (card.substitutes === false && !(lineSummons && frame === "FUSION"))
    throw stopAt(
      parts,
      0,
      "a Fusion Summon only with the above materials, of a card its materials line doesn't Fusion Summon",
    );
  if (lineSummons) {
    const summon = materialSummon(
      frame!,
      card.materials!,
      card.tuner,
      card.materialsRequire,
    );
    // Only with the above materials: no Fusion Substitute, and no Fusion Summon with no materials (text.ts's materialRestrictionAbove)
    summons.push(card.substitutes === false ? { ...summon, substitutes: false, withoutMaterials: false } : summon);
  }
  for (const { summon, part } of card.summons) {
    const { above, ...rest } = summon as AboveDraft;
    if (above && !card.materials)
      throw stopAt(parts, part, '"the above cards", with no materials line above');
    const made: SummonDraft = above
      ? {
          ...rest,
          materials: aboveMaterials(card.materials!, above),
          ...(card.materialsRequire ? { materialsRequire: card.materialsRequire } : {}),
        }
      : rest;
    summons.push(finish(part, (context) => finishSummon(made, context)));
  }
  // Extra Tributes from the text belong to the Normal/Tribute Summon that monsters-are-normal-summoned-by-level gives
  if (printed.kind === "MONSTER" && card.tributes.length)
    summons.push({ extraMaterials: card.tributes } as SummonMethod);

  const effects: EffectSchema[] = [];
  /** Adds an effect a ruling gives the card: without the ruling, only what its text says of the effect (its limit), if anything. */
  const addGivenEffect = (effect: EffectSchema | undefined) => {
    if (effect) effects.push(effect);
  };
  // A Continuous Spell or Trap, or a Field Spell, gets its activation from continuous-and-field-cards-are-activated-first
  // (JSON gives) unless its text says what activating it does. A limit on that activation stays as text-only here.
  // What an Equip Spell's words say activating it does (declaring something, "Activate this card by declaring 1
  // Attribute") is done by the activation the rules give it, not by a second one
  const activationWords =
    context.subType === "EQUIP"
      ? card.effects.filter(({ draft }) => onlyOnActivation(draft))
      : [];
  card.effects = card.effects.filter((effect) => !activationWords.includes(effect));
  const stays = context.subType === "CONTINUOUS" || context.subType === "FIELD";
  // Its text says what the activation does: in words ("When this card is activated"), or by Special Summoning it as a
  // monster (finish.ts)
  const activated = card.effects.some(({ draft, part }) => isActivation(draft, contextOf(part)));
  if (stays && !activated && card.activationLimit)
    effects.push({ limit: card.activationLimit } as EffectSchema);
  if (card.equipTo && context.subType !== "EQUIP")
    throw stopAt(parts, 0, "what a card that isn't an Equip Spell can equip");
  if (context.subType === "EQUIP")
    finish(0, (context) =>
      equipSpell(
        card.equipTo,
        card.activationLimit,
        activationWords.flatMap(({ draft }) => draft.onActivation ?? []),
        activationWords.flatMap(({ draft }) => draft.requires ?? []),
        context,
      ),
    ).forEach(addGivenEffect);
  const counters = countersOf(library, parts);
  // A card has one activation, and these cards' is the rules', unless the text says what it does
  let activations =
    (stays && !activated) || context.subType === "EQUIP" ? 1 : 0;
  for (const { draft, part, sameSentence } of card.effects) {
    const start = effects.length;
    const finished = twins(draft).map((twin) =>
      finish(part, (context) => finishEffect(twin, context)),
    );
    // Its text says it cannot be negated: it applies, or resolves, even while this card's effects are negated (ocgcore's
    // EFFECT_FLAG_CANNOT_DISABLE, for a continuous effect and an activated one alike)
    if (card.unnegatable.has(draft))
      for (const effect of finished)
        effect.flags = [...new Set([...(effect.flags ?? []), "CANNOT_DISABLE"])];
    // Card-wide response lock ("Your opponent cannot activate cards or effects in response to this card's effect
    // activations"): attached to every activated effect's onActivation (Duel.SetChainLimit in each target function)
    if (card.effectsChainLimit) {
      const limit: Move = {
        move: "CHAIN_LIMIT",
        canRespond: card.effectsChainLimit,
        until: ["THIS_CHAIN_LINK"],
      };
      for (const effect of finished)
        if (
          effect.kind === "ACTIVATE" ||
          effect.kind === "IGNITION" ||
          effect.kind === "QUICK" ||
          effect.kind === "TRIGGER" ||
          effect.kind === "FLIP"
        )
          effect.onActivation = [...(effect.onActivation ?? []), limit];
    }
    // A card has one activation: what a second sentence of it does is part of the first, joined in a way this reader
    // doesn't read. Old texts do this ("Tribute 1 "Cyber Dragon". Special Summon 1 "Cyber Barrier Dragon" ..."), and
    // RML doesn't include old texts (Cheesestrat, 2026-11-16)
    if (!sameSentence && finished.some((effect) => effect.kind === "ACTIVATE") && activations++)
      throw stopAt(
        parts,
        part,
        "a second sentence that is the card's activation: how it joins the first isn't read",
      );
    effects.push(...finished);
    // Conditional unnegatability ("(while ..., this effect and its activation cannot be negated)"): a non-effect CONDITION
    // applying CANNOT_INACTIVATE / CANNOT_DISEFFECT to the finished effect(s) via their 1-based EffectRef
    if (draft.unnegatableWhile) {
      const { requires, activation } = draft.unnegatableWhile;
      const refs = finished.map((_, k) => start + k + 1);
      const same = (n: number): Condition => ({ sameEffect: ["CHAIN_LINK", n] });
      const match: Condition = refs.length === 1 ? same(refs[0]) : { any: refs.map(same) };
      const applies: Applied[] = [
        ...(activation ? [{ effect: "CANNOT_INACTIVATE", to: "DUEL" as const, requires: [match] }] : []),
        { effect: "CANNOT_DISEFFECT", to: "DUEL" as const, requires: [match] },
      ];
      effects.push(
        finish(part, (context) =>
          finishEffect({ kind: "CONDITION", where: [], requires, applies }, context),
        ),
      );
    }
    counters.read(finished, part);
    const shortcut = nonTunerShortcut(draft, summons[0]);
    if (shortcut) warnings.push({ part: parts[part].label, reason: shortcut });
  }

  const counterRules = counters.rules();
  const textListed = listedOf(library, code, parts, printed, card.ritualMentions, summons, effects, warnings);
  const mergedListed: Listed = { ...counterRules.listed, ...textListed };
  Object.assign(rules, counterRules, Object.keys(mergedListed).length ? { listed: mergedListed } : {});
  printed.archetypes = archetypesOf(library, name, card.treatedAs);
  const setcodes = setcodeDifference(library, code, printed.archetypes);
  if (setcodes) warnings.push({ reason: setcodes });
  const custom = library.customCard?.(code);
  const source: CardSource = {
    readerVersion,
    scriptHash: "",
    ...(custom
      ? {
          origin: custom.origin,
          customFile: custom.file,
          customHash: custom.hash,
        }
      : {}),
  };
  // What rulings gave was marked where it was given: the marks come out as the card's tags
  const { value, ruled } = lifted({
    code,
    name,
    printed,
    rules,
    summons,
    effects,
    source,
  });
  const described = prune(value);
  const asRead = prune({ ...described, ruled: tagsOf(described, ruled) });
  // What the rulings' files give it; where one gives what RML can't say, the reading stops, as at words it can't read.
  // Then every move's reasons, from where it is (withReasons)
  try {
    return withReasons(withRulings(asRead, rulings, (reason) => warnings.push({ reason })));
  } catch (error) {
    if (!(error instanceof Unsaid)) throw error;
    const part = parts.findIndex((part) => part.replaced !== undefined);
    throw stopAt(parts, part, error.message);
  }
}

/**
 * An Equip Spell's activation, by the rules: it targets a face-up monster it can equip, and equips to it as it resolves,
 * keeping it as its target (CONTINUOUS_TARGET, as the scripts' equip procedure, aux.AddEquipProcedure, has it). What it
 * can equip ("Equip only to ...", or any monster) is a rule of the card while it is equipped (EQUIP_LIMIT), which is no
 * effect, so negating its effects doesn't lift it (CONDITION; ruling: summoning-and-equip-conditions-are-not-effects).
 *
 * The rules give all of it but what its text says: the limit its text puts on the activation, and what "Equip only to"
 * lets it equip. Without the ruling, those are what is left.
 */
function equipSpell(
  to: EquipTo | undefined,
  activationLimit: Limit | undefined,
  onActivation: MoveDraft[],
  requires: Condition[],
  context: Context,
): (EffectSchema | undefined)[] {
  const noun = to?.noun ?? { card: {}, monster: true };
  const side = to?.side ?? "BOTH";
  const target = pickOf(
    one,
    { ...noun, monster: true, faceUp: true },
    FIELD(side),
    { pick: "TARGETED" },
  );
  const activation = finishEffect(
    {
      kind: "ACTIVATE",
      limit: activationLimit,
      targets: [target],
      onActivation,
      ...(requires.length ? { requires } : {}),
      does: [
        {
          optional: false,
          moves: [{ move: "EQUIP", cards: THIS, to: BACK_ONE }],
        },
      ],
    },
    context,
  );
  activation.flags = [...(activation.flags ?? []), "CONTINUOUS_TARGET"];
  const limit: CardFilter = {
    ...withoutMonster(noun.card),
    ...(side !== "BOTH" ? { controller: side } : {}),
  };
  const rule = finishEffect(
    {
      kind: holds(CONDITIONS) ? "CONDITION" : "CONTINUOUS",
      applies: [
        {
          effect: "EQUIP_LIMIT",
          to: "THIS_CARD",
          value: Object.keys(limit).length ? limit : 1,
        },
      ],
    },
    context,
  );
  return [given(activation, EQUIP, ["limit", "onActivation", "requires"]), to ? rule : given(rule, EQUIP)];
}

/** Whether a card's activation is the rules' (a Continuous, Field or Equip card's), unless its text says what it does. */
const RULES_ACTIVATE = (context: Omit<Context, "pendulum">): boolean =>
  ["CONTINUOUS", "FIELD", "EQUIP"].includes(context.subType!);

/** A stop at a whole part, which reads but doesn't make sense as a whole. */
const stopAt = (parts: Part[], part: number, reason: string) =>
  new TextStop(
    parts,
    part,
    "sentences",
    0,
    parts[part].replaced!.length,
    reason,
  );

/** Whether anything in a value passes the test. */
const finds = (value: unknown, test: (value: object) => boolean): boolean =>
  !!value &&
  typeof value === "object" &&
  (test(value) || Object.values(value).some((item) => finds(item, test)));

/**
 * What a card's text mentions, for rules.listed: card names (mentions), archetypes it names in text (mentionsArchetypes,
 * for EDOPro's s.listed_series), the database setcodes of monsters in mentions (mentionsMonsterArchetypes, for YGOPro's
 * aux.AddSetNameMonsterList / aux.IsSetNameMonsterListed), card names given as materials (materials), and a Ritual
 * Monster's Ritual Spell ("You can Ritual Summon this card with ...").
 *
 * A card mentions a name when its text writes it, Tokens' names included (QA#23344: a monster with "Adventurer Token"
 * written on it is one whose card text writes "Adventurer Token" as a Token's name): so a Token it Special Summons by
 * name, and a name in a filter that asks other cards to mention it ("that mentions "X" (as material)"), are mentions.
 *
 * - Own name (Q1): HOPT/control/Special Summon clauses use {name} and aren't in effects/summons; direct effect-body
 *   self-mentions (Shining Sarcophagus, Junoldo) are included; "except '<Self>'" (in none) is excluded to match YGOPro.
 * - "(This card is always treated as 'X'.)" (Q2): stored in treatedAs, not a mention (QA#277, FAQ cid:5387, 5239).
 * - Card-and-archetype overlap (Q4): follows the AST (archetypes -> mentionsArchetypes, names -> mentions), so
 *   "1 'Dark Magician' monster" is an archetype reference only (QA#18936, FAQ cid:12456/17050/19892/19018).
 * - Warns (TextWarning) where a Ritual Summon reminder disagrees with the database's frame or Ritual Spell type.
 */
function listedOf(
  library: Library,
  code: number,
  parts: Part[],
  printed: Printed,
  ritualMentions: { part: number; names?: number[]; archetypes?: number[] }[],
  summons: SummonMethod[],
  effects: EffectSchema[],
  warnings: TextWarning[],
): Listed {
  const mentions = new Set<number>();
  const mentionsArchetypes = new Set<number>();
  const mentionsMonsterArchetypes = new Set<number>();
  const materials = new Set<number>();

  const visit = (value: unknown, inNone: boolean, inMaterials: boolean) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, inNone, inMaterials);
      return;
    }
    const record = value as Record<string, unknown>;
    if (
      !inMaterials &&
      (record.effect === "CHANGE_CODE" || record.effect === "ADD_FUSION_CODE") &&
      typeof record.value === "number"
    )
      mentions.add(record.value);
    if (Array.isArray(record.names)) {
      for (const n of record.names) {
        if (typeof n !== "number") continue;
        if (inMaterials) {
          if (!inNone) materials.add(n);
        } else if (!(inNone && n === code)) {
          mentions.add(n);
        }
      }
    }
    // A Token Special Summoned by name ("Special Summon 1 "Engine Token""): its name is written in the text (QA#23344)
    if (typeof record.token === "number") mentions.add(record.token);
    // Names a filter asks other cards to mention ("a card that mentions "Chimera Fusion"", "a Fusion Monster that
    // mentions "Fallen of Albaz" as material"): written in this card's text too
    if (!inMaterials) {
      for (const key of ["mentions", "listsAsMaterial"] as const) {
        if (Array.isArray(record[key])) for (const n of record[key] as unknown[]) if (typeof n === "number") mentions.add(n);
      }
    }
    if (!inMaterials) {
      for (const key of ["archetypes", "originalArchetypes"] as const) {
        if (Array.isArray(record[key])) {
          for (const a of record[key] as unknown[]) if (typeof a === "number") mentionsArchetypes.add(a);
        }
      }
    }
    for (const [k, v] of Object.entries(record)) {
      visit(v, inNone || k === "none", inMaterials || k === "materials" || k === "extraMaterials");
    }
  };

  visit(summons, false, false);
  visit(effects, false, false);

  const typeMonster = library.constants.value("TYPE_MONSTER");
  const typeSpell = library.constants.value("TYPE_SPELL");
  const typeRitual = library.constants.value("TYPE_RITUAL");

  for (const ritual of ritualMentions) {
    if (printed.kind !== "MONSTER" || printed.frame !== "RITUAL") {
      warnings.push({
        part: parts[ritual.part].label,
        reason: "its text says it can be Ritual Summoned, which the database doesn't make a Ritual Monster",
      });
    }
    for (const id of ritual.names ?? []) {
      mentions.add(id);
      const row = library.db.exec(`SELECT type FROM datas WHERE id = ${id}`)[0]?.values[0] as [number] | undefined;
      if (!row || (row[0] & typeSpell) === 0 || (row[0] & typeRitual) === 0) {
        warnings.push({
          part: parts[ritual.part].label,
          reason: `its text says it can be Ritual Summoned with "${library.cardName(id)}", which the database doesn't make a Ritual Spell`,
        });
      }
    }
    for (const a of ritual.archetypes ?? []) mentionsArchetypes.add(a);
  }

  for (const id of mentions) {
    const row = library.db.exec(`SELECT type FROM datas WHERE id = ${id}`)[0]?.values[0] as [number] | undefined;
    if (row && (row[0] & typeMonster) !== 0) {
      for (const setcode of databaseSetcodes(library, id)) mentionsMonsterArchetypes.add(setcode);
    }
  }

  const sorted = (codes: Set<number>) => [...codes].sort((a, b) => a - b);
  return {
    ...(mentions.size ? { mentions: sorted(mentions) } : {}),
    ...(mentionsArchetypes.size ? { mentionsArchetypes: sorted(mentionsArchetypes) } : {}),
    ...(mentionsMonsterArchetypes.size ? { mentionsMonsterArchetypes: sorted(mentionsMonsterArchetypes) } : {}),
    ...(materials.size ? { materials: sorted(materials) } : {}),
  };
}

function databaseSetcodes(library: Library, code: number): number[] {
  // Four 16-bit setcodes fill 64 bits, more than a JavaScript number holds exactly, so SQLite splits them
  const row = library.db.exec(
    `SELECT setcode & 65535, (setcode >> 16) & 65535, (setcode >> 32) & 65535, (setcode >> 48) & 65535 FROM datas WHERE id = ${code}`,
  )[0]?.values[0];
  return row ? (row as number[]).filter((setcode) => setcode !== 0) : [];
}

/**
 * What a card's text says of counters, for its rules: the counters it names (listed.countersMentioned, which "a card
 * that mentions "Spell Counter"" looks for) and those its effects place (listed.countersPlaced: "a card that has an
 * effect that places A-Counter(s)"); the counters it places on itself, which it can hold (counters), but for a counter
 * any card can hold (strings.conf's codes with COUNTER_WITHOUT_PERMIT, as the A-Counter's 0x100e); and the most it can
 * hold, printed after a placement on itself ("(max. 3)"), taken out of the move into counterLimits.
 */
function countersOf(library: Library, parts: Part[]) {
  const withoutPermit = library.constants.value("COUNTER_WITHOUT_PERMIT");
  const mentioned = new Set<number>();
  for (const part of parts)
    for (const [, hex] of (part.replaced ?? "").matchAll(/\{counter#(0x[0-9a-f]+)\}/g)) mentioned.add(parseInt(hex, 16));
  const placed = new Set<number>();
  const held = new Set<number>();
  const limits = new Map<number, number>();
  return {
    read(effects: EffectSchema[], part: number) {
      const visit = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        const move = value as Move & { counterMax?: number };
        if (move.move === "ADD_COUNTER" && move.counter) {
          const counter = parseInt(move.counter, 16);
          placed.add(counter);
          const self = (move.cards as { who?: string } | undefined)?.who === "THIS_CARD";
          if (self && !(counter & withoutPermit)) held.add(counter);
          if (move.counterMax !== undefined) {
            if (!self) throw stopAt(parts, part, "the most counters a card other than this one can hold");
            if ((limits.get(counter) ?? move.counterMax) !== move.counterMax)
              throw stopAt(parts, part, "two different limits on the counters of one kind this card can hold");
            limits.set(counter, move.counterMax);
            delete move.counterMax;
          }
        }
        Object.values(value).forEach(visit);
      };
      visit(effects);
    },
    rules(): Partial<CardRules> {
      const sorted = (codes: Set<number>) => [...codes].sort((a, b) => a - b);
      const listed: Listed = {};
      if (placed.size) listed.countersPlaced = sorted(placed);
      if (mentioned.size) listed.countersMentioned = sorted(mentioned);
      return {
        ...(held.size ? { counters: sorted(held) } : {}),
        ...(limits.size ? { counterLimits: [...limits].sort(([a], [b]) => a - b).map(([counter, max]) => ({ counter, max })) } : {}),
        ...(Object.keys(listed).length ? { listed } : {}),
      };
    },
  };
}

/**
 * Where a Token's stats as its text prints them, or those of this card Special Summoned as a monster, aren't the database
 * row's of the Token or of this card, for a person to decide which is wrong. The printed stats only repeat the row, so
 * they are taken out of what was read: RML names the Token, or Summons this card, whose row says them.
 */
function printedStatsDifferences(library: Library, code: number, read: unknown): string[] {
  const differences: string[] = [];
  const rowOf = (id: number) => {
    const row = library.db.exec(
      `SELECT type, atk, def, level, race, attribute FROM datas WHERE id = ${id}`,
    )[0]?.values[0] as number[] | undefined;
    if (!row) return undefined;
    const [type, atk, def, level, race, attribute] = row;
    const stat = (n: number) => (n === -2 ? null : n);
    const stats: PrintedStats = {
      race: library.constants.name("RACE_", race),
      attribute: library.constants.name("ATTRIBUTE_", attribute),
      level: level & 0xff,
      atk: stat(atk),
      def: stat(def),
    };
    return { types: library.constants.flags("TYPE_", type), stats, race, attribute };
  };
  const show = (s: PrintedStats) =>
    `${s.race}/${s.attribute}/Level ${s.level}/ATK ${s.atk ?? "?"}/DEF ${s.def ?? "?"}`;
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const move = value as MoveDraft;
    if (move.tokenStats && move.cards && "token" in move.cards) {
      const token = move.cards.token;
      const printed = move.tokenStats;
      delete move.tokenStats;
      const row = rowOf(token);
      if (!row) differences.push(`the Token ${library.cardName(token)} has no database row`);
      else if (!row.types.includes("TOKEN"))
        differences.push(`${library.cardName(token)}, Special Summoned as a Token, isn't a Token in the database`);
      else if (show(printed) !== show(row.stats))
        differences.push(
          `its text prints ${library.cardName(token)} as ${show(printed)}, the database as ${show(row.stats)}`,
        );
    }
    if (move.monsterStats) {
      const printed = move.monsterStats;
      delete move.monsterStats;
      const row = rowOf(code)!;
      // A Type or Attribute its activation declares is in no database row (Quantum Cat's are 0)
      if (printed.race === "DECLARED" && row.race === 0) row.stats.race = "DECLARED";
      if (printed.attribute === "DECLARED" && row.attribute === 0) row.stats.attribute = "DECLARED";
      if (show(printed) !== show(row.stats))
        differences.push(`its text prints this card as a monster as ${show(printed)}, the database as ${show(row.stats)}`);
    }
    for (const item of Object.values(value)) visit(item);
  };
  visit(read);
  return differences;
}

/**
 * A count of the materials used as non-Tuners, when its materials line fixes how many Tuners its Synchro Summon uses: they
 * are its materials minus those Tuners, which an engine that doesn't keep the role each material was used as can count
 * instead (YGOPro's scripts count GetMaterialCount()-1). A shortcut the text doesn't say, so a warning, not RML.
 */
function nonTunerShortcut(
  draft: Draft,
  summon: SummonMethod | undefined,
): string | undefined {
  if (
    summon?.method !== "SYNCHRO" ||
    !finds(draft, (value) => "role" in value && value.role === "NON_TUNER")
  )
    return undefined;
  const tuners = summon.materials![0].count;
  if (tuners === "ALL" || tuners.min !== tuners.max) return undefined;
  return (
    `it counts the materials used as non-Tuners for its Synchro Summon, which are its materials minus the ${tuners.min} ` +
    `Tuner its materials line has: an engine that doesn't keep the role each material was used as can count that instead`
  );
}

/**
 * Where the database's setcodes aren't the archetypes its name and text give. Either can be wrong, and a person decides
 * which (the archetype names, the setcodes and the scripts are all written by people).
 */
function setcodeDifference(
  library: Library,
  code: number,
  archetypes: number[],
): string | undefined {
  const database = databaseSetcodes(library, code);
  const names = (setcodes: number[]) =>
    setcodes
      .map(
        (setcode) =>
          `"${library.archetypeName(setcode)}" (0x${setcode.toString(16)})`,
      )
      .join(", ");
  const unlisted = archetypes.filter((setcode) => !database.includes(setcode));
  const unnamed = database.filter((setcode) => !archetypes.includes(setcode));
  const differences = [
    ...(unlisted.length
      ? [
          `its name and text give ${names(unlisted)}, which the database's setcodes don't have`,
        ]
      : []),
    ...(unnamed.length
      ? [
          `the database's setcodes have ${names(unnamed)}, which its name and text don't give`,
        ]
      : []),
  ];
  return differences.length ? differences.join("; ") : undefined;
}

/** The sentences of every part together: effects (with the limits limitations give them, and riders added), Summons, rules. */
/** Whether an effect equips this card to a monster. */
const equipsThisCard = (draft: Draft): boolean =>
  !!draft.does?.some((part) =>
    part.moves.some(
      (move) =>
        move.move === "EQUIP" &&
        (move.cards as { who?: string } | undefined)?.who === "THIS_CARD",
    ),
  );

/**
 * Makes each Special Summon of this card as a monster in what was read say whether it is still a Trap (monster.types'
 * TRAP), as its words or the sentence after it did (stillTrap). Whether one of them said neither: every text says one.
 */
function stillTrapTypes(read: unknown): boolean {
  let undecided = false;
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const move = value as MoveDraft;
    if (move.move === "SPECIAL_SUMMON" && move.monster) {
      if (move.stillTrap === undefined) undecided = true;
      else if (move.stillTrap) move.monster.types.push("TRAP");
      delete move.stillTrap;
    }
    Object.values(value).forEach(visit);
  };
  visit(read);
  return undecided;
}

/**
 * Whether an effect as read is only what activating the card does besides paying ("Activate this card by declaring ..."),
 * or when it can be activated ("Activate this card only if ...").
 */
const onlyOnActivation = (draft: Draft): boolean =>
  draft.kind === "ACTIVATE" &&
  Object.keys(draft).every((key) => key === "kind" || key === "onActivation" || key === "requires");

/**
 * What an effect says of a declared value that its card's activation doesn't declare, if anything: DECLARED in a filter's
 * races or attributes, a { declared } value (RACE, ATTRIBUTE, CODE), a { declared } condition (one of a choice's words),
 * or a card in the declared zone (IN_DECLARED_ZONE).
 */
function undeclared(draft: Draft, declares: Declaration[]): string | undefined {
  const declared = (what: string) =>
    declares.some((d) => d === what || (typeof d === "object" && d.oneOf.includes(what)));
  let missing: string | undefined;
  finds(draft, (value) => {
    const { races, attributes, states, declared: what } = value as CardFilter & { declared?: unknown };
    const needs = [
      ...(Array.isArray(races) && races.includes("DECLARED") ? ["RACE"] : []),
      ...(Array.isArray(attributes) && attributes.includes("DECLARED") ? ["ATTRIBUTE"] : []),
      ...(Array.isArray(states) && states.includes(IN_DECLARED_ZONE) ? ["UNUSED_MZONE"] : []),
      ...(typeof what === "string" ? [what] : []),
    ];
    missing = needs.find((need) => !declared(need));
    return missing !== undefined;
  });
  return missing && (DECLARED_NAMES[missing] ?? `choice ${missing}`);
}
const DECLARED_NAMES: Record<string, string> = {
  RACE: "Type",
  ATTRIBUTE: "Attribute",
  CODE: "card name",
  UNUSED_MZONE: "zone",
};

/** Whether an effect as read keeps targeting its target ("Activate this card by targeting ..."). */
const keepsTarget = (draft: Draft): boolean =>
  !!draft.does?.some((part) =>
    part.moves.some((move) => move.move === "KEEP_TARGETING"),
  );

/** A continuous effect on the monster this card equips, and on nothing else ("The equipped monster gains 300 ATK"). */
const onEquipped = (draft: Draft): boolean =>
  !draft.does &&
  !!draft.applies?.length &&
  draft.applies.every(({ to }) => to === "EQUIPPED_MONSTER");

/**
 * What "it" opening a sentence is: the card the sentence before it was about, or a reason to stop the reading. After an
 * activation that keeps its target, that target, for as long as this card targets it. After an Equip Spell's "Equip only
 * to", or a sentence about the monster this card equips ("The equipped monster gains 300 ATK.", or one about "it" there:
 * Legendary Ebon Steed's "It gains 200 ATK and DEF. If it would be destroyed, ..."), that monster, for as long as this
 * card equips it, however it was equipped. After an effect that equips this card, what the equip gives the monster lasts
 * while this card stays, but whether negating this card ends it isn't known.
 */
function itAfter(
  sentences: Sentence[],
  at: number,
): "EQUIPPED_MONSTER" | "CARD_IT_TARGETS" | { stop: string } {
  const before = sentences[at - 1] as TextSentence | undefined;
  if (before?.aboutIt || before?.itReplaced) return itAfter(sentences, at - 1);
  if (before?.effects?.some(keepsTarget)) return "CARD_IT_TARGETS";
  if (before?.effects?.some(equipsThisCard))
    return holds("what-an-equip-by-effect-gives-the-monster")
      ? "EQUIPPED_MONSTER"
      : {
          stop: 'a sentence about "it" after an effect that equips this card: what the equip gives the monster, and whether negating this card ends it, waits for a ruling',
        };
  if (before?.equipTo || (before?.effects?.length && before.effects.every(onEquipped)))
    return "EQUIPPED_MONSTER";
  return {
    stop: 'a sentence about "it" after one that doesn\'t equip this card to a monster, keep targeting one, or say what applies to the monster it equips',
  };
}

function assemble(
  parts: Part[],
  read: Sentence[][],
  context: Omit<Context, "pendulum">,
) {
  const card = {
    effects: [] as { draft: Draft; part: number; sameSentence?: true }[],
    summons: [] as { summon: SummonDraft; part: number }[],
    rules: {} as Partial<CardRules>,
    treatedAs: [] as number[],
    tributes: [] as ExtraMaterials[],
    tuner: undefined as CardFilter | undefined,
    materials: undefined as Material[] | undefined,
    materialsRequire: undefined as Condition[] | undefined,
    /** false: its materials line's Fusion Summon is only with the above materials, with no Fusion Substitute and never with no materials. */
    substitutes: undefined as false | undefined,
    equipTo: undefined as EquipTo | undefined,
    only: undefined as Sentence["only"],
    /** The limit of the card's activation, when the activation is the rules' (a Continuous, Field or Equip card's). */
    activationLimit: undefined as Limit | undefined,
    /** Effects whose text says they cannot be negated (CANNOT_DISABLE, given once they are finished). */
    unnegatable: new Set<Draft>(),
    /** Card-wide CHAIN_LIMIT applied to every activated effect's onActivation (Accesscode Talker, Elemental Saga Doriado). */
    effectsChainLimit: undefined as "NONE" | "YOU" | undefined,
    ritualMentions: [] as { part: number; names?: number[]; archetypes?: number[] }[],
  };
  // Each count of a limitation is one of the card's counters, in printed order across its parts
  let counter = 0;
  for (const [i, sentences] of read.entries()) {
    const effects: { draft: Draft; at: number }[] = [];
    const summons: { summon: SummonDraft; at: number }[] = [];
    for (const [at, sentence] of sentences.entries()) {
      for (const [k, draft] of (sentence.effects ?? []).entries()) {
        effects.push({ draft, at });
        card.effects.push({ draft, part: i, ...(k > 0 ? { sameSentence: true } : {}) });
      }
      if (sentence.summon) {
        summons.push({ summon: sentence.summon, at });
        card.summons.push({ summon: sentence.summon, part: i });
      }
      Object.assign(card.rules, sentence.rules);
      card.treatedAs.push(...(sentence.treatedAs ?? []));
      if (sentence.tributes) card.tributes.push(sentence.tributes);
      card.tuner ??= sentence.tuner;
      card.materials ??= sentence.materials;
      card.materialsRequire ??= sentence.materialsRequire;
      card.substitutes ??= (sentence as TextSentence).substitutes;
      card.only ??= sentence.only;
      if (sentence.equipTo) {
        if (card.equipTo)
          throw stopAt(
            parts,
            i,
            "two sentences that say what an Equip Spell can equip",
          );
        card.equipTo = sentence.equipTo;
      }
      const { cannotBeNegated, geminiReminder, itReplaced, effectsChainLimit, ritualMentions } =
        sentence as TextSentence;
      if (effectsChainLimit) card.effectsChainLimit = effectsChainLimit;
      if (ritualMentions) card.ritualMentions.push({ part: i, ...ritualMentions });
      // "It": what applies to it, or what replaces its destruction (itAfter)
      if (sentence.aboutIt || itReplaced) {
        const to = itAfter(sentences, at);
        if (typeof to !== "string") throw stopAt(parts, i, to.stop);
        const draft = sentence.aboutIt
          ? continuous(
              sentence.aboutIt.map(({ effect, ...rest }) => ({ effect, to, ...rest })),
            )
          : {
              ...itReplaced!,
              replaces: {
                ...itReplaced!.replaces,
                card: both({ among: [{ who: to }] }, itReplaced!.replaces.card),
              },
            };
        effects.push({ draft, at });
        card.effects.push({ draft, part: i });
      }
      // "This effect cannot be negated": this sentence's own effect, or the one before it
      if (cannotBeNegated) {
        const own = sentence.effects ?? [];
        const before = effects.at(-1);
        if (!own.length && before?.at !== at - 1)
          throw stopAt(
            parts,
            i,
            "words that say the effect before them cannot be negated, with no effect before them",
          );
        for (const draft of own.length ? own : [before!.draft])
          card.unnegatable.add(draft);
      }
      // "you can Normal Summon it to have it become an Effect Monster": the sentence before it that treats this card as a
      // Normal Monster stops treating it as one then (aux.EnableDualAttribute's DualNormalCondition)
      if (geminiReminder) {
        const before = effects.at(-1);
        if (
          before?.at !== at - 1 ||
          before.draft.kind !== "CONTINUOUS" ||
          !before.draft.applies?.some(
            ({ effect, value }) => effect === "ADD_TYPE" && value === "TYPE_NORMAL",
          )
        )
          throw stopAt(
            parts,
            i,
            "a Gemini monster's reminder after a sentence that doesn't treat this card as a Normal Monster",
          );
        before.draft.requires = [
          ...(before.draft.requires ?? []),
          { not: GEMINI_STATUS },
        ];
      }
      if (sentence.rider) {
        const before = effects.at(-1);
        // The effect just before it, or before limitations of it ("You can only activate 1 X per turn. You cannot
        // Special Summon the turn you activate this card.")
        const limitationsOnly = (from: number) =>
          sentences.slice(from, at).every((s) => s.limitation && Object.values(s).filter((v) => v !== undefined).length === 1);
        if (before === undefined || before.at >= at || !limitationsOnly(before.at + 1))
          throw stopAt(
            parts,
            i,
            "words that add to the effect before them, with no effect before them",
          );
        const { moves, also, onActivation, requires, summonType, asIfBy, stillTrap, quickIf } =
          sentence.rider;
        // Only an effect that would be an Ignition Effect can be a Quick Effect instead: a monster's, with no kind or
        // event of its own
        if (quickIf) {
          if (context.kind !== "MONSTER" || before.draft.kind || before.draft.events)
            throw stopAt(parts, i, "a Quick Effect's condition after an effect that isn't an Ignition Effect");
          before.draft.quickIf = quickIf;
        }
        const last = before.draft.does?.at(-1);
        if ((moves || also) && !last)
          throw stopAt(
            parts,
            i,
            "words that add to what the effect before them does, which does nothing",
          );
        if (moves) last!.moves.push(...moves);
        if (also)
          before.draft.does!.push({ link: "AND", moves: also, optional: false });
        if (summonType) {
          const summon = (before.draft.does ?? [])
            .flatMap((part) => part.moves)
            .filter((move) => move.move === "SPECIAL_SUMMON")
            .at(-1);
          if (!summon)
            throw stopAt(
              parts,
              i,
              "a Summon treated as another kind, after an effect that Special Summons nothing",
            );
          summon.summonType = summonType;
        }
        if (asIfBy) {
          const move = (before.draft.does ?? [])
            .flatMap((part) => part.moves)
            .filter((m) => m.move === asIfBy.move)
            .at(-1);
          if (!move || move.asIfBy)
            throw stopAt(
              parts,
              i,
              move
                ? "a second card a move is treated as done by"
                : "a move treated as done by another card, after an effect that doesn't make it",
            );
          move.asIfBy = asIfBy.by;
          if (asIfBy.summonType) move.summonType = asIfBy.summonType;
        }
        if (stillTrap !== undefined) {
          const summon = (before.draft.does ?? [])
            .flatMap((part) => part.moves)
            .filter((move) => move.move === "SPECIAL_SUMMON" && move.monster)
            .at(-1);
          if (!summon || summon.stillTrap !== undefined)
            throw stopAt(
              parts,
              i,
              summon
                ? "a second word on whether this card is still a Trap"
                : "whether this card is still a Trap, after an effect that doesn't Special Summon it as a monster",
            );
          summon.stillTrap = stillTrap;
        }
        if (onActivation)
          before.draft.onActivation = [
            ...(before.draft.onActivation ?? []),
            ...onActivation,
          ];
        if (requires)
          before.draft.requires = [
            ...(before.draft.requires ?? []),
            ...requires,
          ];
      }
    }
    // A limitation names effects that are used: not what applies without being used (continuous effects, and words
    // that are no effect)
    const used = effects.filter(
      ({ draft }) => draft.kind !== "CONTINUOUS" && draft.kind !== "CONDITION",
    );
    for (const [at, { effects: drafts, limitation }] of sentences.entries()) {
      // Modes with limits of their own count where their effect is printed
      for (const draft of drafts ?? [])
        if (draft.modeLimit)
          draft.modeCounters = [
            ...new Set(
              (draft.does ?? [])
                .map((part) => part.mode)
                .filter((mode) => mode !== undefined),
            ),
          ].map(() => counter++);
      if (!limitation) continue;
      const { of, together, limit } = limitation;
      if (of === "SUMMONS") {
        card.rules.summonLimit = { ...limit, counter: counter++ };
        continue;
      }
      if (of === "SUMMON") {
        // The procedure before it, or its own sentence's ("Once per turn, you can also Xyz Summon X by ...")
        const summon = summons.filter((s) => s.at <= at).at(-1);
        if (!summon)
          throw stopAt(
            parts,
            i,
            "a limitation of a Summon procedure, with none before it",
          );
        summon.summon.limit = { ...limit, counter: counter++ };
        continue;
      }
      const named = (
        of === "ACTIVATION"
          ? used.filter((e) =>
              isActivation(e.draft, { ...context, pendulum: false }),
            )
          : of === "PREVIOUS"
            ? used.filter((e) => e.at < at).slice(-1)
            : of === "PRECEDING"
              ? used.filter((e) => e.at < at)
              : of === "FOLLOWING"
                ? used.filter((e) => e.at > at)
                : used
      ).map((e) => e.draft);
      if (!named.length && of === "ACTIVATION" && RULES_ACTIVATE(context)) {
        card.activationLimit = { ...limit, counter: counter++ };
        continue;
      }
      if (!named.length)
        throw stopAt(
          parts,
          i,
          `a limitation with no effect to limit: none ${of === "PREVIOUS" || of === "PRECEDING" ? "before it" : of === "FOLLOWING" ? "after it" : of === "ACTIVATION" ? "that is the card's activation" : "in its part"}`,
        );
      for (const draft of named) {
        // An effect its own words limit ("Once while face-up on the field") has this limit as well
        const field = draft.limit ? "alsoLimit" : "limit";
        if (draft[field]) throw stopAt(parts, i, "an effect three limits name");
        draft[field] = { ...limit, counter: together ? counter : counter++ };
      }
      if (together) counter++;
    }
  }
  return card;
}

/**
 * The Summon its materials line gives an Extra Deck monster. A Synchro Monster's other materials are non-Tuners, whether
 * or not the line says so (ruling: a-synchro-monsters-other-materials-are-non-tuners).
 */
function materialSummon(
  frame: MonsterFrame,
  materials: Material[],
  tuner: CardFilter | undefined,
  materialsRequire: Condition[] | undefined,
): SummonMethod {
  let slots =
    frame === "SYNCHRO" && holds("a-synchro-monsters-other-materials-are-non-tuners")
      ? materials.map((m, i) =>
          i === 0 || m.role !== "ANY"
            ? m
            : { ...m, role: "NON_TUNER" as const },
        )
      : materials;
  // "you can treat 1 X you control as a Tuner": its Tuner can be one
  if (tuner)
    slots = [
      {
        count: slots[0].count,
        role: "ANY",
        card: { anyOf: [{ types: ["TUNER"] }, tuner] },
      },
      ...slots.slice(1),
    ];
  return {
    method: frame as SummonMethod["method"],
    from: ["EXTRA"],
    materials: slots,
    ...(materialsRequire ? { materialsRequire } : {}),
  };
}

/**
 * Its archetypes: each archetype's name its name has, in the order they come, then the ones its text says it is always
 * treated as. A name can be fused into a word, its first letter in either case ("Linkuriboh" is a "Kuriboh" card, "Decode
 * Talker" a "Code Talker" one): read that way, the names of the database's 14,239 cards give its setcodes for 13,499 of
 * them, against 13,300 when a name must start a word (2026-11-14; strings.conf names some archetypes for this, "lswarm" for
 * Evilswarm). The rest disagree ("Exchange" isn't a "Change" card), and setcodeDifference warns of each. A name inside
 * another's is in that one's archetype already (ocgcore's IsSetCard: "Synchro Dragon" is "Synchro"), so it is left out.
 */
function archetypesOf(
  library: Library,
  name: string,
  treatedAs: number[],
): number[] {
  const found: { start: number; end: number; codes: number[] }[] = [];
  for (let start = 0; start < name.length; start++) {
    for (let end = start + 1; end <= name.length; end++) {
      const piece = name.slice(start, end);
      const codes = library.named(piece).archetypes.length
        ? library.named(piece).archetypes
        : library.named(piece[0].toUpperCase() + piece.slice(1)).archetypes;
      if (codes.length) found.push({ start, end, codes });
    }
  }
  const kept = found.filter(
    (f) => !found.some((g) => g !== f && g.start <= f.start && f.end <= g.end),
  );
  return [
    ...new Set([
      ...kept.sort((a, b) => a.start - b.start).flatMap((f) => f.codes),
      ...treatedAs,
    ]),
  ];
}
