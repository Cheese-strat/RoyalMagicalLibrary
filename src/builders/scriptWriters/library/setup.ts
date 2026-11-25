import type { CardFilter, CardSchema, Limit, PrintedMonster } from "../../../lib/cardSchema.js";
import { Script, unwritten } from "./emit.js";
import { filterFunction } from "./filters.js";
import { EXTRA_DECK_FRAMES, locations } from "./tables.js";

/**
 * The card's own rules, as calls in s.initial_effect (and top-level metadata for dialects that use it): its revive
 * limit, uniqueness on the field, summon limits, counters, what other cards know it by (rules.listed), and that it is
 * a Pendulum Monster. What can't be written yet stops the card.
 */
export function writeRules(script: Script, card: CardSchema) {
  const { rules, printed } = card;
  const monster = printed.kind === "MONSTER" ? (printed as PrintedMonster) : undefined;
  const pendulum = monster?.abilities?.includes("PENDULUM") ?? false;
  const isExtra = monster ? EXTRA_DECK_FRAMES.includes(monster.frame) : false;

  if (rules.mustBeProperlySummoned) {
    if (pendulum && !isExtra) writePendulumReviveLimit(script, card);
    else script.setup.push("c:EnableReviveLimit()");
  }
  if (rules.cannotNormalSummon) writeCannotNormalSummon(script, card);
  if (rules.onlyOne) writeOnlyOne(script, rules.onlyOne);
  if (rules.summonLimit) writeSummonLimit(script, rules.summonLimit);
  for (const counter of rules.counters ?? []) script.setup.push(`c:EnableCounterPermit(${hex(counter)})`);
  if (rules.unread?.length) unwritten("rules: something not read (rules.unread)");

  if (rules.listed) script.dialect.writeListed(script, rules.listed);

  // A Pendulum Monster can be activated as a Spell from the hand and Pendulum Summons from its Pendulum Zone;
  // Extra Deck Pendulum Monsters or those with an ACTIVATE effect skip the default hand Spell activation.
  if (pendulum) {
    const customActivate = isExtra || (card.effects?.some((effect) => effect.kind === "ACTIVATE") ?? false);
    script.dialect.writePendulumAttribute(script, customActivate);
  }
}

const hex = (n: number) => `0x${n.toString(16)}`;

function writeOnlyOne(script: Script, onlyOne: NonNullable<CardSchema["rules"]["onlyOne"]>) {
  const [self, opponent] = { OWN: [1, 0], OPPONENT: [0, 1], BOTH: [1, 1] }[onlyOne.side];
  if (!onlyOne.card) {
    script.setup.push(`c:SetUniqueOnField(${self},${opponent},id)`);
    return;
  }
  const { places, ...rest } = onlyOne.card as CardFilter;
  const f = filterFunction(script, rest, {}, "uqfilter");
  if (f === "nil") unwritten("rules: onlyOne filter matching any card");
  script.setup.push(`c:SetUniqueOnField(${self},${opponent},${f}${places?.length ? `,${locations(places)}` : ""})`);
}

function writeSummonLimit(script: Script, limit: Limit) {
  if (limit.count === 1 && limit.per === "TURN" && limit.shared === "NAME" && !limit.oath) {
    script.setup.push("c:SetSPSummonOnce(id)");
    return;
  }
  if (limit.oath) unwritten("rules: oath summonLimit shared across Fusion and PROCEDURE (flag idiom)");
  unwritten(`rules: summonLimit (${limit.count}/${limit.per}/${limit.shared})`);
}

/**
 * A Main Deck Pendulum Monster that must first be Summoned properly may allow Pendulum Summon from where its
 * Pendulum Summon takes it from; without one, it only gets EnableReviveLimit.
 */
function writePendulumReviveLimit(script: Script, card: CardSchema) {
  const pendulum = card.summons?.find((summon) => summon.method === "PENDULUM");
  if (pendulum) {
    script.dialect.writePendulumReviveLimit(script, pendulum.from);
    return;
  }
  script.setup.push("c:EnableReviveLimit()");
}

/**
 * ocgcore doesn't let a card be Normal Summoned or Set when the database gives it TYPE_RITUAL or TYPE_SPSUMMON (a
 * Ritual Monster, a Special Summon Monster), and never Extra Deck monsters, so nothing needs writing for those. Any
 * other Monster that can't be Normal Summoned gets c:EnableUnsummonable().
 */
function writeCannotNormalSummon(script: Script, card: CardSchema) {
  const printed = card.printed;
  if (printed.kind !== "MONSTER") unwritten("rules: a card that isn't a monster can't be Normal Summoned");
  if (printed.frame === "RITUAL" || EXTRA_DECK_FRAMES.includes(printed.frame)) return;
  if (printed.abilities?.includes("SPECIAL_SUMMON_ONLY")) return;
  script.setup.push("c:EnableUnsummonable()");
}
