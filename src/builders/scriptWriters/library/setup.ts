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
  if (rules.summonLimit) writeSummonLimit(script, card, rules.summonLimit);
  for (const counter of rules.counters ?? []) script.setup.push(`c:EnableCounterPermit(${hex(counter)})`);
  for (const limit of rules.counterLimits ?? []) script.setup.push(`c:SetCounterLimit(${hex(limit.counter)},${limit.max})`);
  if (rules.unread?.length) unwritten("rules: something not read (rules.unread)");

  script.listedAt = script.setup.length;
  if (rules.listed?.mentionsMonsterArchetypes?.length) {
    script.bridge("setname-monster-list", { setup: "setup only in ours: aux.AddSetNameMonsterList" });
  }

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

/**
 * Whether a Fusion + PROCEDURE monster's `summonLimit` is the "once per turn this way, no matter which method you use"
 * flag idiom (Artmage Non-Finito, `c74631897.lua`): Konami QA#24376 distinguishes it from `"You can only Special
 * Summon X(s) once per turn"` (`SetSPSummonOnce`): a Special Summon ignoring Summoning conditions neither consumes nor
 * is blocked by the flag idiom, whereas `SetSPSummonOnce` blocks all Special Summons (QA#7100).
 */
function isFusionProcedureSummonLimit(card: CardSchema): boolean {
  const hasFusion = card.summons?.some((s) => s.method === "FUSION") ?? false;
  const hasProcedure = card.summons?.some((s) => s.method === "PROCEDURE") ?? false;
  if (!hasFusion || !hasProcedure) return false;
  const byFusion = JSON.stringify([{ summonType: ["FUSION"] }]);
  return (
    card.effects?.some(
      (e) =>
        e.kind === "CONDITION" &&
        !e.from?.length &&
        e.applies?.some(
          (a) => a.effect === "SPSUMMON_CONDITION" && a.to === "THIS_CARD" && JSON.stringify(a.requires) === byFusion,
        ),
    ) ?? false
  );
}

/**
 * "You can only Special Summon X once per turn" counts every Special Summon of the card (`c:SetSPSummonOnce(id)`).
 * ocgcore gives its count back when the Summon is negated (a duel in `test/ygoproLimits.test.ts`), so it is an oath,
 * and a `summonLimit` that isn't one can't be written with it. When a Fusion + PROCEDURE monster shares a single limit
 * across its Fusion Summon and its procedure (Artmage Non-Finito), it uses the flag idiom instead: an
 * `EVENT_SPSUMMON_SUCCESS` continuous listener registers the player flag on Fusion Summon or when the procedure's
 * card flag is present, and both `SPSUMMON_CONDITION` and `EFFECT_SPSUMMON_PROC` check that player flag.
 */
function writeSummonLimit(script: Script, card: CardSchema, limit: Limit) {
  if (limit.count !== 1 || limit.per !== "TURN" || limit.shared !== "NAME") {
    unwritten(`rules: summonLimit (${limit.count}/${limit.per}/${limit.shared})`);
  }
  if (!limit.oath) unwritten("rules: a summonLimit that a negated Summon still uses (SetSPSummonOnce gives it back)");
  if (isFusionProcedureSummonLimit(card)) {
    const flag = script.dialect.flagCode(limit.counter);
    script.summonLimitFlag = flag;
    const splimcon = script.fn("splimcon", "e,tp,eg,ep,ev,re,r,rp", [
      "local c=e:GetHandler()",
      `return c:IsSummonType(SUMMON_TYPE_FUSION) or c:GetFlagEffect(${flag})>0`,
    ]);
    const splimop = script.fn("splimop", "e,tp,eg,ep,ev,re,r,rp", [
      `Duel.RegisterFlagEffect(tp,${flag},RESET_PHASE+PHASE_END,0,1)`,
    ]);
    script.effect([
      "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS)",
      "SetProperty(EFFECT_FLAG_CANNOT_DISABLE)",
      "SetCode(EVENT_SPSUMMON_SUCCESS)",
      `SetCondition(${splimcon})`,
      `SetOperation(${splimop})`,
    ]);
    return;
  }
  script.setup.push("c:SetSPSummonOnce(id)");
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
