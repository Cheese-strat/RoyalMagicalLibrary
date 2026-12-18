import type {
  CardFilter,
  CardSchema,
  Condition,
  EffectSchema,
  Limit,
  Move,
  Part,
} from "../../../lib/cardSchema.js";
import { Bindings } from "./bindings.js";
import {
  conditions,
  counterRemoval,
  detachedFrom,
  type ConditionContext,
  type GlobalCheckRequest,
  player,
  valueExpr,
} from "./conditions.js";
import { and, atomic, indent, mask, Script, unwritten } from "./emit.js";
import { expression, filterFunction, filterWithArgs, isAny } from "./filters.js";
import { constant, eventConstant, locations, phaseConstant, reasonMask } from "./tables.js";

/**
 * A limit kept as a flag, as scripts keep a limit they check by hand: on the player for a hard (NAME) limit, or on this
 * card for "Once while face-up on the field".
 */
export interface FlagLimit {
  /** PLAYER: every copy of the card reads the same player's flag. CARD: the flag is on this copy (e:GetHandler()). */
  holder: "PLAYER" | "CARD";
  flag: string;
  count: number;
  /** The flag's reset: to the End Phase for a turn, the end of the chain for a chain, never for a Duel; RESETS_STANDARD on the card. */
  reset: string;
  /** EFFECT_FLAG_OATH when negating the activation gives the count back. */
  property: string;
}

/**
 * A limit as a flag:
 * - a hard (NAME) limit per turn, per Duel or per chain, on the player: an effect's second limit, as its first is its
 *   count limit. A per-chain one ends with the chain (RESET_CHAIN), as MyCard's Vanquish Soul scripts keep it.
 * - "Once while face-up on the field" (a COPY limit WHILE_FACE_UP), on this card, until it leaves the field or is turned
 *   face-down (RESET_EVENT+RESETS_STANDARD): Konami's Q&A 16839 (2026-04-09) says such an effect can be used again once
 *   the card is flipped face-up again. MyCard's count limit with EFFECT_FLAG_NO_TURN_RESET does the same in a duel
 *   (test/ygoproLimits.test.ts), but an effect has one count limit, and most of these effects have a second limit
 *   (Baronne de Fleur, Firewall Dragon, Ars Magna - "Citrinitas"), so the flag is the one way it is written.
 * An oath limit on the card, or any other limit, isn't written.
 */
export function flagLimit(script: Script, limit: Limit, what: string, turnReset = "RESET_PHASE+PHASE_END"): FlagLimit {
  if (!Number.isInteger(limit.count) || limit.count < 1) unwritten(`${what}: a limit of ${limit.count}`);
  const property = limit.oath ? "EFFECT_FLAG_OATH" : "0";
  if (limit.per === "WHILE_FACE_UP") {
    if (limit.shared !== "COPY") unwritten(`${what}: a limit while face-up shared by ${limit.shared}`);
    if (limit.oath) unwritten(`${what}: an oath limit kept as a flag on the card`);
    return { holder: "CARD", flag: script.dialect.flagCode(limit.counter), count: limit.count, reset: "RESET_EVENT+RESETS_STANDARD", property };
  }
  if (limit.shared !== "NAME") unwritten(`${what}: a limit shared by ${limit.shared} kept as a player flag`);
  const reset = { TURN: turnReset, DUEL: "0", CHAIN: "RESET_CHAIN" }[limit.per as string];
  if (reset === undefined) unwritten(`${what}: a limit per ${limit.per} kept as a player flag`);
  return { holder: "PLAYER", flag: script.dialect.flagCode(limit.counter), count: limit.count, reset, property };
}

/** Whether what a flag limit counts can still be used (by player tp, or this card). */
export function flagAvailable(limit: FlagLimit, tp: string): string {
  const count = limit.holder === "PLAYER" ? `Duel.GetFlagEffect(${tp},${limit.flag})` : `e:GetHandler():GetFlagEffect(${limit.flag})`;
  return limit.count === 1 ? `${count}==0` : `${count}<${limit.count}`;
}

/** Counts one use against a flag limit. */
export function flagUse(limit: FlagLimit, tp: string): string {
  return limit.holder === "PLAYER"
    ? `Duel.RegisterFlagEffect(${tp},${limit.flag},${limit.reset},${limit.property},1)`
    : `e:GetHandler():RegisterFlagEffect(${limit.flag},${limit.reset},${limit.property},1)`;
}

/**
 * The YGOPro idioms that need more than one effect or a duel-wide listener: reset masks, AUTO effects that start no
 * Chain (destruction replacements, EVENT_CHAIN_SOLVING negations, chain limits until a Summon, chain-solving
 * deferrals), modal effects (aux.SelectFromOptions), global checks, material checks, temporary banishes, merged
 * delayed events and memory moves. Moves inside them are written by moves.ts, through the renderMove its caller passes.
 */

function baseCondContext(script: Script, tp = "tp", withEventVars = false, bindings?: Bindings): ConditionContext {
  return {
    script,
    tp,
    e: "e",
    ...(withEventVars ? { eg: "eg", ep: "ep", ev: "ev", re: "re", r: "r", rp: "rp" } : {}),
    ...(bindings ? { bindings } : {}),
  };
}

// ---- 1. Reset Masks & OWN_NEXT_TURN_END ----

const STANDARD_EVENT_BASES: Record<string, string> = {
  LEAVES_FIELD_OR_FLIPS: "RESET_EVENT+RESETS_STANDARD",
  LEAVES_FIELD: "RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET",
  LEAVES_FIELD_EXCEPT_TO_FIELD: "RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD",
  RESETS_REDIRECT: "RESET_EVENT+RESETS_REDIRECT",
};

const EXPLICIT_EVENT_RESETS = new Set([
  "RESET_TOGRAVE",
  "RESET_REMOVE",
  "RESET_TEMP_REMOVE",
  "RESET_TOHAND",
  "RESET_TODECK",
  "RESET_LEAVE",
  "RESET_TOFIELD",
  "RESET_CONTROL",
  "RESET_MSCHANGE",
  "RESET_TURN_SET",
  "RESET_OVERLAY",
  "RESET_DESTROY",
]);

const PHASE_RESET_TOKENS = new Set([
  "END_PHASE",
  "STANDBY_PHASE",
  "DRAW_PHASE",
  "MAIN1_PHASE",
  "MAIN2_PHASE",
  "BATTLE_PHASE",
  "MAIN1",
  "MAIN2",
  "BATTLE",
  "BATTLE_START",
  "BATTLE_STEP",
  "DAMAGE",
  "DAMAGE_CAL",
]);

const TURN_RESET_TOKENS = new Set(["RESET_SELF_TURN", "RESET_OPPO_TURN"]);

/**
 * A reset as a script writes it: `expr`, its SetReset mask; `lines`, when the call needs more (a count, or a count
 * worked out as it is made); `count`, how many times its phase must end, when more than once; `notThisTurn`, for an
 * AUTO effect that must not happen in the turn it is made (NEXT_TURN_END_PHASE).
 */
export interface Reset {
  expr?: string;
  lines?: (effectVar: string) => string[];
  count?: number;
  notThisTurn?: boolean;
}

/**
 * Compiles `Move.until` + `Move.times` to a YGOPro `SetReset` bitmask expression and, when runtime branching
 * (`OWN_NEXT_TURN_END`) or a multi-turn count (`times > 1`) is required, a statement builder `(effectVar) => string[]`.
 */
export function writeReset(
  until: string[] | undefined,
  times: number | undefined,
  opts: { onCard: boolean; tp?: string },
): Reset {
  if (!until?.length) return {};

  let eventBase: string | undefined;
  const explicitEventFlags: string[] = [];
  let hasDisable = false;
  let hasChain = false;
  let hasOwnNextTurnEnd = false;
  let hasOwnNextStandby = false;
  let nextTurn = false;
  const phases: string[] = [];
  const turns: string[] = [];

  for (const token of until) {
    if (token === "OWN_NEXT_TURN_END") {
      hasOwnNextTurnEnd = true;
    } else if (token === "OWN_NEXT_STANDBY_PHASE") {
      hasOwnNextStandby = true;
    } else if (STANDARD_EVENT_BASES[token]) {
      eventBase = STANDARD_EVENT_BASES[token];
    } else if (token === "RESET_DISABLE") {
      hasDisable = true;
    } else if (token === "CHAIN_END") {
      hasChain = true;
    } else if (EXPLICIT_EVENT_RESETS.has(token)) {
      explicitEventFlags.push(token);
    } else if (TURN_RESET_TOKENS.has(token)) {
      turns.push(token);
    } else if (PHASE_RESET_TOKENS.has(token) || token.startsWith("PHASE_")) {
      phases.push(`RESET_PHASE+${phaseConstant(token)}`);
    } else if (token === "WHILE_TARGETING") {
      // MyCard's Shattered Axe writes it as no reset: an EFFECT_TYPE_TARGET effect of the card's own, whose value counts
      // flags its AUTO effect puts on it, which a move giving an effect can't write
      unwritten("reset: until WHILE_TARGETING (MyCard's is an EFFECT_TYPE_TARGET effect of the card, not a reset)");
    } else if (token.startsWith("NEXT_TURN_")) {
      nextTurn = true;
      phases.push(`RESET_PHASE+${phaseConstant(token.slice("NEXT_TURN_".length))}`);
    } else {
      unwritten(`reset: unsupported until token ${token}`);
    }
  }

  const orderedParts: string[] = [];
  if (eventBase) {
    orderedParts.push(eventBase, ...explicitEventFlags);
  } else if (explicitEventFlags.length) {
    orderedParts.push("RESET_EVENT", ...explicitEventFlags);
  } else if (hasDisable) {
    orderedParts.push("RESET_EVENT+RESETS_STANDARD");
  }
  if (hasDisable) orderedParts.push("RESET_DISABLE");

  // The player's next Standby Phase: the end of their Standby Phase, counted on their own turns only; during their
  // Standby Phase that is their next turn's (MyCard's Revival Jam waits for it with tp==Duel.GetTurnPlayer())
  if (hasOwnNextStandby) {
    if (hasOwnNextTurnEnd || nextTurn || phases.length || (times !== undefined && times > 1)) unwritten(`reset: until ${until.join(",")}`);
    const maskExpr = [
      ...orderedParts,
      "RESET_PHASE+PHASE_STANDBY",
      ...(turns.includes("RESET_SELF_TURN") ? turns : ["RESET_SELF_TURN", ...turns]),
      ...(hasChain ? ["RESET_CHAIN"] : []),
    ].join("+");
    const tp = opts.tp ?? "tp";
    return {
      lines: (effectVar: string) => [
        `if Duel.GetTurnPlayer()==${tp} and Duel.GetCurrentPhase()==PHASE_STANDBY then`,
        `\t${effectVar}:SetReset(${maskExpr},2)`,
        "else",
        `\t${effectVar}:SetReset(${maskExpr},1)`,
        "end",
      ],
    };
  }

  if (hasOwnNextTurnEnd) {
    const maskParts = [
      ...orderedParts,
      "RESET_PHASE+PHASE_END",
      ...(turns.includes("RESET_SELF_TURN") ? turns : ["RESET_SELF_TURN", ...turns]),
      ...(hasChain ? ["RESET_CHAIN"] : []),
    ];
    const maskExpr = maskParts.join("+");
    const tp = opts.tp ?? "tp";
    return {
      lines: (effectVar: string) => [
        `if Duel.GetTurnPlayer()==${tp} then`,
        `\t${effectVar}:SetReset(${maskExpr},2)`,
        "else",
        `\t${effectVar}:SetReset(${maskExpr},1)`,
        "end",
      ],
    };
  }

  orderedParts.push(...phases, ...turns);
  if (hasChain) orderedParts.push("RESET_CHAIN");

  const expr = orderedParts.join("+");
  // The phase of the next turn: the second time it ends from now, which isn't this turn's, as MyCard's World Reassembly
  // and Sloppy Stasher Squirrel write it (SetReset(RESET_PHASE+PHASE_END,2)); an AUTO effect made then also checks the
  // turn isn't the one it was made in, which happens only during that phase
  if (nextTurn) {
    if (hasOwnNextTurnEnd || (times !== undefined && times > 1)) unwritten(`reset: until ${until.join(",")} more than once`);
    return { expr, count: 2, notThisTurn: true, lines: (effectVar: string) => [`${effectVar}:SetReset(${expr},2)`] };
  }
  if (times !== undefined && times > 1) {
    return {
      expr,
      lines: (effectVar: string) => [`${effectVar}:SetReset(${expr},${times})`],
    };
  }
  return { expr };
}

// ---- 2. AUTO Non-Chain Effects ----

function flattenParts(effect: EffectSchema): Part[] {
  return effect.does ?? [];
}

function flattenMoves(effect: EffectSchema): Move[] {
  return flattenParts(effect).flatMap((p) => p.moves ?? []);
}

/**
 * Writes one move of an effect's operation, as moves.ts writes every move (writeCoreMove). Its caller passes it in,
 * because moves.ts imports this file.
 */
export type RenderMove = (move: Move, bindings?: Bindings) => string[];

function writeDestroySubstituteEffect(script: Script, card: CardSchema, effect: EffectSchema): void {
  const h = script.handle();
  const isEquip =
    (card.printed.kind === "SPELL" && card.printed.subType === "EQUIP") ||
    Boolean(effect.applies?.some((a) => a.to === "EQUIPPED_MONSTER"));
  const effectType = isEquip ? "EFFECT_TYPE_EQUIP" : "EFFECT_TYPE_SINGLE";

  const propFlags = [
    ...new Set([
      "EFFECT_FLAG_IGNORE_IMMUNE",
      ...(effect.flags ?? []).map((f) => constant("EFFECT_FLAG_", f)),
    ]),
  ];

  // Collect reason bitmask from either replaces.damage.reasons, requires[reasons], or applies.requires[reasons].
  const reasonNames: string[] = [];
  if (effect.replaces && "damage" in effect.replaces) {
    reasonNames.push(...effect.replaces.damage.reasons);
  }
  const collectReasons = (conds?: Condition[]) => {
    for (const c of conds ?? []) {
      if ("reasons" in c) reasonNames.push(...c.reasons);
    }
  };
  collectReasons(effect.requires);
  for (const app of effect.applies ?? []) collectReasons(app.requires);

  let valArg = "1";
  if (reasonNames.length) {
    const rMask = mask([...new Set(reasonNames)].map((r) => constant("REASON_", r)));
    valArg = script.fn("repval", "e,re,r,rp", [`return r&${rMask}~=0`]);
  }

  const nonReasonConds = (effect.requires ?? []).filter((c) => !("reasons" in c));
  const condFn = nonReasonConds.length
    ? script.fn("subcon", "e", [`return ${conditions(nonReasonConds, baseCondContext(script, "e:GetHandlerPlayer()"))}`])
    : undefined;

  const lines = [
    `local ${h}=Effect.CreateEffect(c)`,
    `${h}:SetType(${effectType})`,
    `${h}:SetProperty(${mask(propFlags)})`,
    `${h}:SetCode(EFFECT_DESTROY_SUBSTITUTE)`,
    ...(condFn ? [`${h}:SetCondition(${condFn})`] : []),
    `${h}:SetValue(${valArg})`,
    `c:RegisterEffect(${h})`,
  ];
  script.setup.push(...lines);
}

function buildReplacementMoveCheckAndOp(
  script: Script,
  move: Move,
  isField: boolean,
  renderMove: RenderMove,
  repBindings?: Bindings,
): { checkExpr: string; repopLines: string[] } {
  const condCtx = baseCondContext(script, "tp", true, repBindings);
  // RML gives what a replacement does instead its reasons (EFFECT, REPLACE): the rules don't let a destruction made
  // instead be replaced in its turn, which the protected cards' not c:IsReason(REASON_REPLACE) checks
  const repopLines = renderMove(move, repBindings);

  switch (move.move) {
    case "DETACH": {
      const count = move.count && move.count !== "ALL" ? move.count.min : 1;
      const min = typeof count === "number" ? String(count) : valueExpr(count, condCtx);
      return {
        checkExpr: `${detachedFrom(move, condCtx)}:CheckRemoveOverlayCard(tp,${min},${reasonMask(move)})`,
        repopLines,
      };
    }
    case "REMOVE_COUNTER":
      return { checkExpr: counterRemoval(move, condCtx).check, repopLines };
    case "BANISH":
    case "DESTROY":
    case "DISCARD":
    case "TO_GRAVE":
    case "TRIBUTE": {
      const ableMethod =
        move.move === "BANISH"
          ? "IsAbleToRemove"
          : move.move === "DISCARD"
            ? "IsDiscardable"
            : move.move === "TO_GRAVE"
              ? "IsAbleToGrave"
              : move.move === "TRIBUTE"
                ? "IsReleasableByEffect"
                : "IsDestructable";
      const ableArgs = move.move === "DESTROY" ? "e" : "";
      if (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD") {
        const selfChecks = [`e:GetHandler():${ableMethod}(${ableArgs})`];
        if (isField) selfChecks.push("not e:GetHandler():IsStatus(STATUS_DESTROY_CONFIRMED)");
        return { checkExpr: and(selfChecks), repopLines };
      }
      if (move.card && move.from) {
        const filterFn = filterWithArgs(
          script,
          move.card,
          { dialect: script.dialect, script, tp: "tp", self: "e:GetHandler()", effect: "e" },
          "subfilter",
        );
        const f = filterFn.fn === "nil" ? "aux.TRUE" : filterFn.fn;
        const own = locations(move.from.own);
        const opp = locations(move.from.opponent);
        const tailArgs = filterFn.args.length ? `,${filterFn.args.join(",")}` : "";
        return {
          checkExpr: `Duel.IsExistingMatchingCard(${f},tp,${own},${opp},1,e:GetHandler()${tailArgs})`,
          repopLines,
        };
      }
      return {
        checkExpr: `e:GetHandler():${ableMethod}(${ableArgs})`,
        repopLines,
      };
    }
    default:
      return { checkExpr: "true", repopLines };
  }
}

function writeDestroyReplaceEffect(script: Script, effect: EffectSchema, renderMove: RenderMove): void {
  const h = script.handle();
  const isField = effect.eventOf === "ANY";
  const moves = flattenMoves(effect);
  if (!moves.length) unwritten("destroyReplace: effect has no replacement move");

  const protectedFilter: CardFilter | undefined =
    effect.replaces && "card" in effect.replaces ? effect.replaces.card : undefined;

  const extraFlags = (effect.flags ?? []).map((f) => constant("EFFECT_FLAG_", f));
  const propFlags = [
    ...new Set([
      ...(!isField && effect.from?.length ? ["EFFECT_FLAG_SINGLE_RANGE"] : []),
      ...extraFlags,
    ]),
  ];

  let repFilterFn: string | undefined;
  let repValFn: string | undefined;
  let protectedExpr: string;

  if (isField) {
    const baseExpr = protectedFilter
      ? expression(protectedFilter, { card: "c", tp: "tp", self: "nil", dialect: script.dialect, script, effect: "e" })
      : "c:IsOnField() and c:IsControler(tp)";
    const filterBody = [
      `return ${and([...(baseExpr === "true" ? [] : [baseExpr]), "not c:IsReason(REASON_REPLACE)"])}`,
    ];
    repFilterFn = script.fn("repfilter", "c,tp", filterBody);
    repValFn = script.fn("repval", "e,c", [`return ${repFilterFn}(c,e:GetHandlerPlayer())`]);
    protectedExpr = `eg:IsExists(${repFilterFn},1,nil,tp)`;
  } else {
    const singleExpr = protectedFilter
      ? expression(protectedFilter, { card: "c", tp: "tp", self: "c", dialect: script.dialect, script, effect: "e" })
      : "true";
    protectedExpr = and([...(singleExpr === "true" ? [] : [singleExpr]), "not c:IsReason(REASON_REPLACE)"]);
  }

  const repBindings = new Bindings();
  repBindings.bindGroup(
    "REPLACED_CARDS",
    isField ? `eg:Filter(${repFilterFn},nil,tp)` : "Group.FromCards(e:GetHandler())",
    "event",
  );
  const moveChecksAndOps = moves.map((m) => buildReplacementMoveCheckAndOp(script, m, isField, renderMove, repBindings));
  const repCostCheck = and(moveChecksAndOps.map((x) => x.checkExpr));
  const legalExpr = effect.legal?.length ? conditions(effect.legal, baseCondContext(script, "tp", true, repBindings)) : undefined;

  const tgCondExpr = and([
    ...(legalExpr && legalExpr !== "true" ? [legalExpr] : []),
    ...(repCostCheck !== "true" ? [repCostCheck] : []),
    protectedExpr,
  ]);

  const reptg = script.fn("reptg", "e,tp,eg,ep,ev,re,r,rp,chk", [
    ...(!isField || /(?<![.\w])c(?!\w)/.test(tgCondExpr) ? ["local c=e:GetHandler()"] : []),
    `if chk==0 then return ${tgCondExpr} end`,
    effect.mandatory ? "return true" : "return Duel.SelectEffectYesNo(tp,e:GetHandler(),96)",
  ]);

  const repop = script.fn("repop", "e,tp,eg,ep,ev,re,r,rp", moveChecksAndOps.flatMap((x) => x.repopLines));

  const condFn = effect.requires?.length
    ? script.fn("repcon", "e,tp,eg,ep,ev,re,r,rp", [
        `return ${conditions(effect.requires, baseCondContext(script, "tp", true))}`,
      ])
    : undefined;

  const lines = [
    `local ${h}=Effect.CreateEffect(c)`,
    `${h}:SetType(${isField ? "EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_FIELD" : "EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_SINGLE"})`,
    ...(propFlags.length ? [`${h}:SetProperty(${mask(propFlags)})`] : []),
    `${h}:SetCode(EFFECT_DESTROY_REPLACE)`,
    ...(effect.from?.length ? [`${h}:SetRange(${locations(effect.from)})`] : []),
    // "Once while face-up on the field" is kept as a flag in an activated effect's cost (flagLimit); a replacement has no
    // cost, and no card read yet has such a replacement, so the dialect stops it
    ...(effect.limit ? [`${h}:${script.dialect.countLimit(effect.limit)}`] : []),
    ...(condFn ? [`${h}:SetCondition(${condFn})`] : []),
    `${h}:SetTarget(${reptg})`,
    ...(repValFn ? [`${h}:SetValue(${repValFn})`] : []),
    `${h}:SetOperation(${repop})`,
    `c:RegisterEffect(${h})`,
  ];
  script.setup.push(...lines);
}

/**
 * Compiles an `AUTO` `SEND_REPLACE` effect (e.g. Madolche Chateau `c14001430.lua`): registers an
 * `EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS` `EFFECT_SEND_REPLACE` whose `reptg` checks `effect.requires`, the send
 * reason `r`, and `eg:IsExists(repfilter,1,nil,tp)`, then installs the corresponding `EFFECT_*_REDIRECT` on the
 * selected cards (and a one-shot `EVENT_TO_HAND` confirm/shuffle when redirecting to hand) with `repval` returning
 * `false` so ocgcore still performs the redirected move and populates `Duel.GetOperatedGroup()`.
 */
function writeSendReplaceEffect(script: Script, effect: EffectSchema): void {
  if (!effect.replaces || !("card" in effect.replaces) || !("to" in effect.replaces) || !effect.replaces.to?.length) {
    unwritten("effects: SEND_REPLACE without card or destination");
  }
  const toPlaces = effect.replaces.to;
  if (toPlaces.length !== 1) unwritten(`effects: SEND_REPLACE with multiple destinations ${toPlaces.join(",")}`);
  const redirectCode =
    toPlaces[0] === "DECK"
      ? "EFFECT_TO_DECK_REDIRECT"
      : toPlaces[0] === "GRAVE"
        ? "EFFECT_TO_GRAVE_REDIRECT"
        : toPlaces[0] === "REMOVED"
          ? "EFFECT_REMOVE_REDIRECT"
          : unwritten(`effects: SEND_REPLACE from destination ${toPlaces[0]}`);
  const origDestLoc = locations(toPlaces);

  const moves = flattenMoves(effect);
  if (moves.length !== 1) unwritten("effects: SEND_REPLACE with multiple replacement moves");
  const move = moves[0];
  if (!(move.cards && "who" in move.cards && move.cards.who === "REPLACED_CARDS")) {
    unwritten("effects: SEND_REPLACE move not on REPLACED_CARDS");
  }
  const destInfo =
    move.move === "TO_HAND"
      ? { loc: "LOCATION_HAND", able: "IsAbleToHand", hint: "HINTMSG_RTOHAND", toHand: true }
      : move.move === "BANISH"
        ? { loc: "LOCATION_REMOVED", able: "IsAbleToRemove", hint: "HINTMSG_REMOVE", toHand: false }
        : move.move === "TO_DECK"
          ? { loc: "LOCATION_DECK", able: "IsAbleToDeck", hint: "HINTMSG_TODECK", toHand: false }
          : move.move === "TO_GRAVE"
            ? { loc: "LOCATION_GRAVE", able: "IsAbleToGrave", hint: "HINTMSG_TOGRAVE", toHand: false }
            : unwritten(`effects: SEND_REPLACE with move ${move.move}`);

  const { reasons: cardReasons, ...restCardFilter } = effect.replaces.card;
  const filterExpr = expression(restCardFilter, {
    card: "c",
    tp: "tp",
    self: "nil",
    dialect: script.dialect,
    script,
    effect: "e",
  });
  const repFilterParts = [
    ...(filterExpr === "true" ? [] : [filterExpr]),
    `c:GetDestination()==${origDestLoc}`,
    `c:${destInfo.able}()`,
  ];
  const repFilterFn = script.fn("repfilter", "c,tp", [`return ${and(repFilterParts)}`]);

  const chk0Parts: string[] = [];
  if (cardReasons?.length) {
    const rMask = mask(cardReasons.map((r) => constant("REASON_", r)));
    chk0Parts.push(`bit.band(r,${rMask})~=0`);
  }
  if (effect.requires?.length) {
    const reqExpr = conditions(effect.requires, baseCondContext(script, "tp", true));
    if (/\bre:/.test(reqExpr)) chk0Parts.push("re");
    chk0Parts.push(reqExpr);
  }
  chk0Parts.push(`eg:IsExists(${repFilterFn},1,nil,tp)`);

  const isOptional = !effect.mandatory || Boolean(effect.does?.[0]?.optional);
  const perCard = effect.replaces.count === "EACH";
  const applyLines: string[] = [`local g=eg:Filter(${repFilterFn},nil,tp)`];
  if (perCard) {
    applyLines.push(
      "local ct=g:GetCount()",
      "if ct>1 then",
      `\tDuel.Hint(HINT_SELECTMSG,tp,${destInfo.hint})`,
      "\tg=g:Select(tp,1,ct,nil)",
      "end",
    );
  }
  let confirmFlag: string | undefined;
  let thconFn: string | undefined;
  let thopFn: string | undefined;
  if (destInfo.toHand) {
    confirmFlag = script.autoFlag();
    const thfilter = script.fn("thfilter", "c", [`return c:GetFlagEffect(${confirmFlag})~=0`]);
    thconFn = script.fn("thcon", "e,tp,eg,ep,ev,re,r,rp", [`return eg:IsExists(${thfilter},1,nil)`]);
    thopFn = script.fn("thop", "e,tp,eg,ep,ev,re,r,rp", [
      `local g=eg:Filter(${thfilter},nil)`,
      "Duel.ConfirmCards(1-tp,g)",
      "Duel.ShuffleHand(tp)",
    ]);
  }
  applyLines.push(
    "for tc in aux.Next(g) do",
    "\tlocal e1=Effect.CreateEffect(e:GetHandler())",
    "\te1:SetType(EFFECT_TYPE_SINGLE)",
    `\te1:SetCode(${redirectCode})`,
    "\te1:SetProperty(EFFECT_FLAG_CANNOT_DISABLE)",
    `\te1:SetValue(${destInfo.loc})`,
    "\te1:SetReset(RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END)",
    "\ttc:RegisterEffect(e1)",
    ...(confirmFlag
      ? [`\ttc:RegisterFlagEffect(${confirmFlag},RESET_EVENT+RESETS_STANDARD-RESET_TOHAND+RESET_PHASE+PHASE_END,0,1)`]
      : []),
    "end",
  );
  if (destInfo.toHand && thconFn && thopFn) {
    applyLines.push(
      "local e1=Effect.CreateEffect(e:GetHandler())",
      "e1:SetType(EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_FIELD)",
      "e1:SetCode(EVENT_TO_HAND)",
      "e1:SetCountLimit(1)",
      `e1:SetCondition(${thconFn})`,
      `e1:SetOperation(${thopFn})`,
      "e1:SetReset(RESET_PHASE+PHASE_END)",
      "Duel.RegisterEffect(e1,tp)",
    );
  }
  applyLines.push("return true");

  const reptgBody: string[] = [`if chk==0 then return ${and(chk0Parts)} end`];
  if (isOptional) {
    const desc = script.description(effect.description);
    reptgBody.push(`if Duel.SelectYesNo(tp,${desc}) then`, ...indent(applyLines), "else", "\treturn false", "end");
  } else {
    reptgBody.push(...applyLines);
  }
  const reptg = script.fn("reptg", "e,tp,eg,ep,ev,re,r,rp,chk", reptgBody);
  const repval = script.fn("repval", "e,c", ["return false"]);

  const h = script.handle();
  const extraFlags = (effect.flags ?? []).map((f) => constant("EFFECT_FLAG_", f));
  const lines = [
    `local ${h}=Effect.CreateEffect(c)`,
    `${h}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
    ...(extraFlags.length ? [`${h}:SetProperty(${mask(extraFlags)})`] : []),
    `${h}:SetCode(EFFECT_SEND_REPLACE)`,
    ...(effect.from?.length ? [`${h}:SetRange(${locations(effect.from)})`] : []),
    ...(effect.limit ? [`${h}:${script.dialect.countLimit(effect.limit)}`] : []),
    `${h}:SetTarget(${reptg})`,
    `${h}:SetValue(${repval})`,
    `c:RegisterEffect(${h})`,
  ];
  script.setup.push(...lines);
}

function hasPreviousChainRef(conds: Condition[]): boolean {
  for (const c of conds) {
    if ("chainLink" in c && c.chainLink.link === "PREVIOUS") return true;
    if ("is" in c && "who" in c.is.cards && c.is.cards.who === "PREVIOUS_CHAIN_LINK_CARD") return true;
    if ("all" in c && hasPreviousChainRef(c.all ?? [])) return true;
    if ("any" in c && hasPreviousChainRef(c.any ?? [])) return true;
    if ("not" in c && hasPreviousChainRef([c.not])) return true;
  }
  return false;
}

function writeChainSolvingNegation(
  script: Script,
  card: CardSchema,
  effect: EffectSchema,
  renderMove: RenderMove,
): void {
  const h = script.handle();
  const limit = effect.limit
    ? flagLimit(script, effect.limit, "chain-solving negation", "RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END")
    : undefined;
  const reqs = effect.requires ?? [];

  const condChecks: string[] = [];
  if (reqs.length) condChecks.push(conditions(reqs, baseCondContext(script, "tp", true)));
  if (limit) condChecks.push(flagAvailable(limit, "tp"));
  condChecks.push("Duel.IsChainDisablable(ev)", "not Duel.IsChainDisabled(ev)");

  const negconBody: string[] = [];
  if (hasPreviousChainRef(reqs)) negconBody.push("if ev<2 then return false end");
  negconBody.push(`return ${and(condChecks)}`);
  const negcon = script.fn("negcon", "e,tp,eg,ep,ev,re,r,rp", negconBody);

  const parts = flattenParts(effect);
  const firstPart = parts[0];
  const isOptional = !effect.mandatory || Boolean(firstPart?.optional);

  const opInner: string[] = ["Duel.Hint(HINT_CARD,0,id)"];
  if (limit) opInner.push(flagUse(limit, "tp"));

  const followParts = parts.slice(1);
  if (firstPart?.moves?.length) {
    const firstNegateIdx = firstPart.moves.findIndex((m) => m.move === "NEGATE_EFFECT");
    if (firstNegateIdx >= 0 && followParts.length > 0 && (followParts[0].link === "AND_IF_YOU_DO" || followParts[0].link === "THEN")) {
      const preMoves = firstPart.moves.slice(0, firstNegateIdx);
      const postFirstMoves = firstPart.moves.slice(firstNegateIdx + 1);
      if (preMoves.length) opInner.push(...preMoves.flatMap((m) => renderMove(m)));
      if (postFirstMoves.length) opInner.push(...postFirstMoves.flatMap((m) => renderMove(m)));

      const thenBody: string[] = [];
      for (const part of followParts) {
        if (part.link === "THEN" || part.link === "ALSO_AFTER_THAT") thenBody.push("Duel.BreakEffect()");
        if (part.moves?.length) thenBody.push(...part.moves.flatMap((m) => renderMove(m)));
      }
      opInner.push("if Duel.NegateEffect(ev) then", ...indent(thenBody), "end");
    } else {
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (i > 0 && (part.link === "THEN" || part.link === "ALSO_AFTER_THAT")) opInner.push("Duel.BreakEffect()");
        if (part.moves?.length) opInner.push(...part.moves.flatMap((m) => renderMove(m)));
      }
    }
  }

  let negopBody = opInner;
  if (isOptional) {
    const desc = script.description(effect.description);
    const guard = limit ? `${flagAvailable(limit, "tp")} and Duel.SelectYesNo(tp,${desc})` : `Duel.SelectYesNo(tp,${desc})`;
    negopBody = [`if ${guard} then`, ...indent(opInner), "end"];
  }
  const negop = script.fn("negop", "e,tp,eg,ep,ev,re,r,rp", negopBody);

  const lines = [
    `local ${h}=Effect.CreateEffect(c)`,
    `${h}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
    `${h}:SetCode(EVENT_CHAIN_SOLVING)`,
    ...(effect.from?.length ? [`${h}:SetRange(${locations(effect.from)})`] : []),
    `${h}:SetCondition(${negcon})`,
    `${h}:SetOperation(${negop})`,
    `c:RegisterEffect(${h})`,
  ];
  script.setup.push(...lines);
}

function writeSummonChainLimitAuto(script: Script, effect: EffectSchema, clMove: Move): void {
  const h1 = script.handle();
  const h2 = script.handle();
  const flag = script.autoFlag(effect.limit?.counter);
  const eventCode = eventConstant(effect.event ?? "SUMMON_SUCCESS");

  let chainlm: string;
  if (clMove.canRespond === "NONE") {
    chainlm = "aux.FALSE";
  } else if (clMove.canRespond === "YOU") {
    chainlm = script.fn("chainlm", "e,rp,tp", ["return tp==rp"]);
  } else {
    unwritten("chainLimit: missing canRespond");
  }

  const reqConds = [...(effect.requires ?? [])];
  const reqExpr = reqConds.length ? conditions(reqConds, baseCondContext(script, "tp", true)) : "true";

  const resetop = script.fn("resetop", "e,tp,eg,ep,ev,re,r,rp", [
    `Duel.ResetFlagEffect(tp,${flag})`,
    "e:Reset()",
  ]);

  const sucopBody: string[] = [
    ...(reqExpr !== "true" ? [`if not (${reqExpr}) then return end`] : []),
    "if Duel.GetCurrentChain()==0 then",
    `\tDuel.SetChainLimitTillChainEnd(${chainlm})`,
    "elseif Duel.GetCurrentChain()==1 then",
    `\tDuel.RegisterFlagEffect(tp,${flag},RESET_EVENT+RESETS_STANDARD,0,1)`,
    "\tlocal e1=Effect.CreateEffect(e:GetHandler())",
    "\te1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
    "\te1:SetCode(EVENT_CHAINING)",
    `\te1:SetOperation(${resetop})`,
    "\te1:SetReset(RESET_CHAIN)",
    "\tDuel.RegisterEffect(e1,tp)",
    "\tlocal e2=e1:Clone()",
    "\te2:SetCode(EVENT_BREAK_EFFECT)",
    "\te2:SetReset(RESET_CHAIN)",
    "\tDuel.RegisterEffect(e2,tp)",
    "end",
  ];
  const sucop = script.fn("sucop", "e,tp,eg,ep,ev,re,r,rp", sucopBody);

  const cedop = script.fn("cedop", "e,tp,eg,ep,ev,re,r,rp", [
    `if Duel.GetFlagEffect(tp,${flag})~=0 then`,
    `\tDuel.SetChainLimitTillChainEnd(${chainlm})`,
    "end",
    `Duel.ResetFlagEffect(tp,${flag})`,
  ]);

  const rangeLine = effect.from?.length ? [`${h1}:SetRange(${locations(effect.from)})`] : [];
  const rangeLine2 = effect.from?.length ? [`${h2}:SetRange(${locations(effect.from)})`] : [];
  script.setup.push(
    `local ${h1}=Effect.CreateEffect(c)`,
    `${h1}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
    ...rangeLine,
    `${h1}:SetCode(${eventCode})`,
    `${h1}:SetOperation(${sucop})`,
    `c:RegisterEffect(${h1})`,
    `local ${h2}=Effect.CreateEffect(c)`,
    `${h2}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
    ...rangeLine2,
    `${h2}:SetCode(EVENT_CHAIN_END)`,
    `${h2}:SetOperation(${cedop})`,
    `c:RegisterEffect(${h2})`,
  );
}

/**
 * Builds the 3-effect chain-solving deferral lines (`SPSUMMON_SUCCESS` immediate + mid-chain flag + `EVENT_CHAIN_SOLVED`)
 * shared by `writeAutoEffect` and delayed `PLAYER_EFFECT` `AUTO` grants (`Mulcharmy`).
 */
export function buildDeferredThreeEffectAutoLines(
  script: Script,
  effect: EffectSchema,
  opts: {
    ownerVar: string;
    targetTp?: string;
    reset?: { expr?: string; lines?: (eVar: string) => string[] };
    renderMove: RenderMove;
    /** Names the three effects it declares: Script.handle in s.initial_effect, e1, e2, e3 inside a function. */
    handle: () => string;
    globalCheck?: ConditionContext["globalCheck"];
  },
): string[] {
  const [h1, h2, h3] = [opts.handle(), opts.handle(), opts.handle()];
  const eventCode = eventConstant(effect.event ?? "SPSUMMON_SUCCESS");
  const flag = script.autoFlag(effect.limit?.counter);

  const condCtx = opts.globalCheck
    ? { ...baseCondContext(script, "tp", true), globalCheck: opts.globalCheck }
    : baseCondContext(script, "tp", true);
  const baseConExpr = effect.requires?.length ? conditions(effect.requires, condCtx) : "true";
  const prefix = baseConExpr === "true" ? "" : `${baseConExpr} and `;

  const con1 = script.fn("dfcon1", "e,tp,eg,ep,ev,re,r,rp", [`return ${prefix}not Duel.IsChainSolving()`]);
  const con2 = script.fn("dfregcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${prefix}Duel.IsChainSolving()`]);
  const con3 = script.fn("dfcon2", "e,tp,eg,ep,ev,re,r,rp", [`return Duel.GetFlagEffect(tp,${flag})>0`]);

  const moves = flattenMoves(effect);
  if (!moves.length) unwritten("advanced: deferred AUTO effect has no moves");

  const op1Lines = moves.flatMap((m) => opts.renderMove(m));
  const op1 = script.fn("dfop1", "e,tp,eg,ep,ev,re,r,rp", op1Lines);
  const op2 = script.fn("dfregop", "e,tp,eg,ep,ev,re,r,rp", [
    `Duel.RegisterFlagEffect(tp,${flag},RESET_CHAIN,0,1)`,
  ]);

  let op3Lines: string[];
  const singleDraw =
    moves.length === 1 &&
    moves[0].move === "DRAW" &&
    (moves[0].amount === undefined || typeof moves[0].amount === "number") &&
    !moves[0].requires?.length &&
    !moves[0].pick &&
    !moves[0].cards;
  if (singleDraw) {
    const drawPlayer = moves[0].player ? player(moves[0].player, "tp") : "tp";
    const factor = typeof moves[0].amount === "number" ? moves[0].amount : 1;
    op3Lines = [
      `local n=Duel.GetFlagEffect(tp,${flag})`,
      `Duel.ResetFlagEffect(tp,${flag})`,
      `Duel.Draw(${drawPlayer},${factor === 1 ? "n" : `n*${factor}`},${reasonMask(moves[0])})`,
    ];
  } else {
    op3Lines = [
      `local n=Duel.GetFlagEffect(tp,${flag})`,
      `Duel.ResetFlagEffect(tp,${flag})`,
      "for _=1,n do",
      ...indent(moves.flatMap((m) => opts.renderMove(m))),
      "end",
    ];
  }
  const op3 = script.fn("dfop2", "e,tp,eg,ep,ev,re,r,rp", op3Lines);

  const extraProps = (effect.flags ?? []).map((f) => constant("EFFECT_FLAG_", f));
  const props1 = mask([...new Set(["EFFECT_FLAG_DELAY", ...extraProps])]);
  const propsRest = mask(extraProps);
  const rangeLine = (v: string) => (effect.from?.length ? [`${v}:SetRange(${locations(effect.from)})`] : []);
  const resetLines = (v: string) =>
    opts.reset?.lines ? opts.reset.lines(v) : opts.reset?.expr ? [`${v}:SetReset(${opts.reset.expr})`] : [];
  const regLine = (v: string) =>
    opts.targetTp
      ? `Duel.RegisterEffect(${v},${opts.targetTp})`
      : effect.global
        ? `Duel.RegisterEffect(${v},${effect.global.seat})`
        : `c:RegisterEffect(${v})`;

  return [
    `local ${h1}=Effect.CreateEffect(${opts.ownerVar})`,
    `${h1}:SetType(EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_FIELD)`,
    `${h1}:SetProperty(${props1})`,
    ...rangeLine(h1),
    `${h1}:SetCode(${eventCode})`,
    `${h1}:SetCondition(${con1})`,
    `${h1}:SetOperation(${op1})`,
    ...resetLines(h1),
    regLine(h1),
    `local ${h2}=Effect.CreateEffect(${opts.ownerVar})`,
    `${h2}:SetType(EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_FIELD)`,
    ...(propsRest !== "0" ? [`${h2}:SetProperty(${propsRest})`] : []),
    ...rangeLine(h2),
    `${h2}:SetCode(${eventCode})`,
    `${h2}:SetCondition(${con2})`,
    `${h2}:SetOperation(${op2})`,
    ...resetLines(h2),
    regLine(h2),
    `local ${h3}=Effect.CreateEffect(${opts.ownerVar})`,
    `${h3}:SetType(EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_FIELD)`,
    ...rangeLine(h3),
    `${h3}:SetCode(EVENT_CHAIN_SOLVED)`,
    `${h3}:SetCondition(${con3})`,
    `${h3}:SetOperation(${op3})`,
    ...resetLines(h3),
    regLine(h3),
  ];
}

function writeDeferredThreeEffectAuto(
  script: Script,
  effect: EffectSchema,
  renderMove: RenderMove,
  globalCheck: NonNullable<ConditionContext["globalCheck"]>,
): void {
  const regLines = buildDeferredThreeEffectAutoLines(script, effect, {
    ownerVar: "c",
    renderMove,
    handle: () => script.handle(),
    globalCheck,
  });
  if (effect.global?.once) pushGlobalCheckBlock(script, regLines);
  else script.setup.push(...regLines);
}

/**
 * Compiles an `AUTO` non-chain effect (`EFFECT_DESTROY_SUBSTITUTE`, `EFFECT_DESTROY_REPLACE`, `EVENT_CHAIN_SOLVING`
 * negation, `CHAIN_LIMIT` with `until: ["SUMMON"]`, or Mulcharmy 3-effect chain-solving deferral).
 */
export function writeAutoEffect(
  script: Script,
  card: CardSchema,
  effect: EffectSchema,
  opts: { renderMove: RenderMove; globalCheck: NonNullable<ConditionContext["globalCheck"]> },
): void {
  if (script.dialect.engine === "edopro") unwritten("edopro: AUTO effect");
  if (effect.unread?.length) unwritten("effects: something not read in an AUTO effect");
  if (effect.held) unwritten("effects: an AUTO effect held by another effect");
  if (effect.event === "COST_REPLACE" || (effect.replaces && "cost" in effect.replaces)) {
    if (writeTributeCostReplace(script, effect)) return;
    if (writeGenericCostReplace(script, effect, opts.globalCheck)) return;
    unwritten(
      "effects: COST_REPLACE isn't written for YGOPro (ocgcore has no generic cost-replacement hook; MyCard's workaround couples every card in the archetype)",
    );
  }
  if (effect.replaces && !("card" in effect.replaces) && !("damage" in effect.replaces)) {
    unwritten("effects: unsupported replaces in AUTO effect");
  }

  if (
    effect.event === "DESTROY_SUBSTITUTE" ||
    effect.flags?.includes("DESTROY_SUBSTITUTE") ||
    effect.applies?.some((a) => a.effect === "DESTROY_SUBSTITUTE")
  ) {
    writeDestroySubstituteEffect(script, card, effect);
    return;
  }

  if (effect.event === "DESTROY_REPLACE") {
    writeDestroyReplaceEffect(script, effect, opts.renderMove);
    return;
  }

  if (effect.event === "SEND_REPLACE") {
    writeSendReplaceEffect(script, effect);
    return;
  }

  if (effect.event === "CHAIN_SOLVING") {
    writeChainSolvingNegation(script, card, effect, opts.renderMove);
    return;
  }

  const chainLimitSummon = flattenMoves(effect).find((m) => m.move === "CHAIN_LIMIT" && m.until?.includes("SUMMON"));
  if (chainLimitSummon) {
    writeSummonChainLimitAuto(script, effect, chainLimitSummon);
    return;
  }

  // Mulcharmy-style chain-solving summon draw/counter deferral (preserves Test Duel 6 and Fuwalos/Purulia)
  const moves = flattenMoves(effect);
  if (
    effect.event === "SPSUMMON_SUCCESS" &&
    effect.does?.length === 1 &&
    !effect.does[0].optional &&
    moves.length > 0 &&
    moves.some((m) => m.move === "DRAW" || m.move === "ADD_COUNTER")
  ) {
    writeDeferredThreeEffectAuto(script, effect, opts.renderMove, opts.globalCheck);
    return;
  }

  // General non-chain continuous trigger (`PHASE_STANDBY`, `PHASE_END`, `DESTROYED`, etc.)
  if (effect.event && effect.does?.length) {
    writeSimpleContinuousAuto(script, effect, opts);
    return;
  }

  unwritten(`advanced: unsupported AUTO effect (event=${effect.event ?? "none"})`);
}

/**
 * Tribute-cost replacement using ocgcore's native `EFFECT_EXTRA_RELEASE_NONSUM` (e.g. Rikka Konkon).
 * Supports `AUTO` `COST_REPLACE` where `replaces.cost === "TRIBUTE"` and `does` is a single `TRIBUTE`
 * move from the opponent's Monster Zone. Sets `Label(1)` when the replacement overrides the original
 * Tribute card filter (e.g. Plant -> any face-up opponent monster), and clones with `SetCode(id)` for
 * compatibility with MyCard scripts that check `c:IsHasEffect(id, tp)`.
 */
function writeTributeCostReplace(script: Script, effect: EffectSchema): boolean {
  const rep = effect.replaces;
  if (!rep || !("cost" in rep) || rep.cost !== "TRIBUTE") return false;
  if (!effect.from?.length) return false;
  if (!effect.does || effect.does.length !== 1 || effect.does[0].moves.length !== 1) return false;
  const move = effect.does[0].moves[0];
  if (move.move !== "TRIBUTE") return false;
  if (move.from?.own?.length || !move.from?.opponent?.length) return false;
  if (!move.from.opponent.every((p) => p === "MZONE")) return false;
  if (effect.requires?.length) return false;

  const valParts: string[] = ["re:IsActivated()"];
  if (rep.forEffect?.card) {
    const cardExpr = expression(rep.forEffect.card, {
      card: "re:GetHandler()",
      self: "e:GetHandler()",
      tp: "e:GetHandlerPlayer()",
      dialect: script.dialect,
      script,
      effect: "e",
    });
    if (cardExpr !== "true") valParts.push(cardExpr);
  }
  valParts.push("bit.band(r,REASON_COST)~=0");
  const relval = script.fn("relval", "e,re,r,rp", [`return ${and(valParts)}`]);

  const overridesFilter = Boolean(
    rep.card &&
      ((rep.card.races?.length && !move.card?.races?.length) ||
        (rep.card.attributes?.length && !move.card?.attributes?.length) ||
        (rep.card.archetypes?.length && !move.card?.archetypes?.length) ||
        (rep.card.types?.length && !move.card?.types?.length)),
  );

  let tgExpr = "aux.TRUE";
  if (move.card) {
    const cardCond = expression(move.card, {
      card: "c",
      self: "e:GetHandler()",
      tp: "e:GetHandlerPlayer()",
      dialect: script.dialect,
      script,
      effect: "e",
    });
    if (cardCond !== "true") {
      tgExpr = cardCond === "c:IsFaceup()" ? "aux.TargetBoolFunction(Card.IsFaceup)" : script.fn("reltg", "e,c", [`return ${cardCond}`]);
    }
  }

  const e3 = script.handle();
  const sets = [
    `local ${e3}=Effect.CreateEffect(c)`,
    `${e3}:SetType(EFFECT_TYPE_FIELD)`,
    `${e3}:SetCode(EFFECT_EXTRA_RELEASE_NONSUM)`,
    `${e3}:SetRange(${locations(effect.from)})`,
    `${e3}:SetTargetRange(0,LOCATION_MZONE)`,
    `${e3}:SetTarget(${tgExpr})`,
    ...(effect.limit ? [`${e3}:SetCountLimit(${effect.limit.count})`] : []),
    ...(overridesFilter ? [`${e3}:SetLabel(1)`] : []),
    `${e3}:SetValue(${relval})`,
    `c:RegisterEffect(${e3})`,
  ];
  const e4 = script.handle();
  sets.push(`local ${e4}=${e3}:Clone()`, `${e4}:SetCode(id)`, `c:RegisterEffect(${e4})`);
  script.setup.push(...sets);
  return true;
}

/**
 * Generic `EFFECT_COST_REPLACE` (`84012625`, matching EDOPro's constant) emitter for `AUTO` and `UNCLASSIFIED`
 * `COST_REPLACE` effects (Witchcrafter Walpurgis / Bystreet / Scroll, Prank-Kids Meow-Meow-Mu, Naturia Camellia, etc.).
 * Emits both:
 *   1. `EFFECT_TYPE_FIELD` + `EFFECT_FLAG_PLAYER_TARGET` under `84012625` with `SetCondition` / `SetValue` / `SetOperation`
 *      for uncoupled RML-generated (and custom) cards.
 *   2. A lightweight `SetCode(id)` compatibility marker matching MyCard's convention so dropping the card alone into stock
 *      YGOPro still works with MyCard's existing archetype scripts.
 */
function writeGenericCostReplace(
  script: Script,
  effect: EffectSchema,
  globalCheck: NonNullable<ConditionContext["globalCheck"]>,
): boolean {
  const rep = effect.replaces;
  if (!rep || !("cost" in rep)) return false;
  if (!effect.from?.length) return false;
  if (!effect.does || effect.does.length !== 1 || effect.does[0].moves.length !== 1) return false;
  const move = effect.does[0].moves[0];

  const costKind =
    rep.cost === "TRIBUTE" && rep.itself
      ? "tribute_self"
      : rep.cost === "TRIBUTE" || rep.cost === "DISCARD" || rep.cost === "BANISH" || rep.cost === "TO_GRAVE"
        ? rep.cost.toLowerCase()
        : undefined;
  if (!costKind) return false;

  const rsn = reasonMask(move);
  let payCheck: string;
  let payExec: string[];
  let isSelfMove = false;

  if (move.pick === "THIS_CARD" || (move.cards && "who" in move.cards && move.cards.who === "THIS_CARD")) {
    isSelfMove = true;
    if (move.move === "TO_GRAVE") {
      payCheck = "e:GetHandler():IsAbleToGraveAsCost()";
      payExec = [`Duel.SendtoGrave(e:GetHandler(),${rsn})`];
    } else if (move.move === "BANISH") {
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      payCheck = pos === "POS_FACEDOWN" ? "e:GetHandler():IsAbleToRemoveAsCost(tp,POS_FACEDOWN)" : "e:GetHandler():IsAbleToRemoveAsCost()";
      payExec = [`Duel.Remove(e:GetHandler(),${pos},${rsn})`];
    } else if (move.move === "TO_DECK") {
      payCheck = "e:GetHandler():IsAbleToDeckAsCost()";
      payExec = [`Duel.SendtoDeck(e:GetHandler(),nil,SEQ_DECKSHUFFLE,${rsn})`];
    } else if (move.move === "TO_HAND") {
      payCheck = "e:GetHandler():IsAbleToHandAsCost()";
      payExec = [`Duel.SendtoHand(e:GetHandler(),nil,${rsn})`];
    } else {
      return false;
    }
  } else if (move.move === "TO_GRAVE" && move.pick === "DECK_TOP" && move.count && move.count !== "ALL" && typeof move.count.min === "number") {
    const ct = String(move.count.min);
    payCheck = `Duel.IsPlayerCanDiscardDeckAsCost(tp,${ct})`;
    payExec = [`Duel.DiscardDeck(tp,${ct},${rsn})`];
  } else if (move.pick === "CHOSEN" && move.from && move.count && move.count !== "ALL" && typeof move.count.min === "number" && typeof move.count.max === "number") {
    const own = locations(move.from.own);
    const oppo = locations(move.from.opponent);
    const min = String(move.count.min);
    const max = String(move.count.max);
    let costMethod: string;
    let hint: string;
    let execLine: string;
    if (move.move === "TO_GRAVE") {
      costMethod = "c:IsAbleToGraveAsCost()";
      hint = "HINTMSG_TOGRAVE";
      execLine = `Duel.SendtoGrave(g,${rsn})`;
    } else if (move.move === "BANISH") {
      const pos = move.position?.[0] ? constant("POS_", move.position[0]) : "POS_FACEUP";
      costMethod = pos === "POS_FACEDOWN" ? "c:IsAbleToRemoveAsCost(tp,POS_FACEDOWN)" : "c:IsAbleToRemoveAsCost()";
      hint = "HINTMSG_REMOVE";
      execLine = `Duel.Remove(g,${pos},${rsn})`;
    } else if (move.move === "DISCARD") {
      costMethod = "c:IsDiscardable()";
      hint = "HINTMSG_DISCARD";
      execLine = `Duel.SendtoGrave(g,${rsn})`;
    } else {
      return false;
    }
    const baseExpr = move.card
      ? expression(move.card, { card: "c", self: "e:GetHandler()", tp: "tp", dialect: script.dialect, script, effect: "e" })
      : "true";
    const fullFilter = baseExpr === "true" ? costMethod : and([baseExpr, costMethod]);
    const needsTp = /\btp\b/.test(fullFilter);
    const needsE = /\be:/.test(fullFilter);
    const fParams = ["c", ...(needsE ? ["e"] : []), ...(needsTp ? ["tp"] : [])];
    const fArgs = [...(needsE ? ["e"] : []), ...(needsTp ? ["tp"] : [])];
    const fTrail = fArgs.length ? `,${fArgs.join(",")}` : "";
    const filterFn = script.fn("repcostfilter", fParams.join(","), [`return ${fullFilter}`]);
    payCheck = `Duel.IsExistingMatchingCard(${filterFn},tp,${own},${oppo},${min},nil${fTrail})`;
    payExec = [
      `Duel.Hint(HINT_SELECTMSG,tp,${hint})`,
      `local g=Duel.SelectMatchingCard(tp,${filterFn},tp,${own},${oppo},${min},${max},nil${fTrail})`,
      "if #g>0 then",
      `\t${execLine}`,
      "end",
    ];
  } else {
    return false;
  }

  const reqCond = effect.requires?.length
    ? conditions(effect.requires, { script, tp: "tp", globalCheck })
    : undefined;
  const repconBody = [
    "local tp=e:GetHandlerPlayer()",
    `return ${reqCond ? and([reqCond, payCheck]) : payCheck}`,
  ];
  const repcon = script.fn("repcon", "e", repconBody);

  // Value function: (e, re, tp, kind, chk) -> whether this replacement applies to activating effect `re`
  const valParts: string[] = [`kind==${JSON.stringify(costKind)}`];
  if (rep.forEffect?.card) {
    const fc = rep.forEffect.card;
    // Strip field-presence checks (places/controller/states) into a chk-aware check so multi-step costs
    // that Tribute the monster before discarding (e.g. Witchcrafter Schmietta) still match when chk~=0.
    const hasFieldCheck = Boolean(fc.places?.length || fc.controller || fc.states?.includes("FACEUP"));
    const staticFilter: CardFilter = { ...fc };
    delete staticFilter.places;
    delete staticFilter.controller;
    if (staticFilter.states) {
      const rem = staticFilter.states.filter((s) => s !== "FACEUP");
      if (rem.length) staticFilter.states = rem;
      else delete staticFilter.states;
    }
    const staticExpr = expression(staticFilter, {
      card: "rc",
      self: "e:GetHandler()",
      tp: "tp",
      dialect: script.dialect,
      script,
      effect: "e",
    });
    if (staticExpr !== "true") valParts.push(staticExpr);
    if (hasFieldCheck) {
      const locMask = fc.places?.length ? locations(fc.places) : "LOCATION_MZONE";
      const ctrlNow = fc.controller === "OPPONENT" ? "rc:IsControler(1-tp)" : fc.controller === "OWN" ? "rc:IsControler(tp)" : undefined;
      const ctrlPrev = fc.controller === "OPPONENT" ? "rc:IsPreviousControler(1-tp)" : fc.controller === "OWN" ? "rc:IsPreviousControler(tp)" : undefined;
      const fuNow = fc.states?.includes("FACEUP") ? "rc:IsFaceup()" : undefined;
      const fuPrev = fc.states?.includes("FACEUP") ? "rc:IsPreviousPosition(POS_FACEUP)" : undefined;
      const nowExpr = and([`rc:IsLocation(${locMask})`, ...(ctrlNow ? [ctrlNow] : []), ...(fuNow ? [fuNow] : [])]);
      const prevExpr = and([`chk~=0`, `rc:IsPreviousLocation(${locMask})`, ...(ctrlPrev ? [ctrlPrev] : []), ...(fuPrev ? [fuPrev] : [])]);
      valParts.push(`((${nowExpr}) or (${prevExpr}))`);
    }
  }
  const repval = script.fn("repval", "e,re,tp,kind,chk", [
    "local rc=re:GetHandler()",
    `return ${and(valParts)}`,
  ]);
  const repop = script.fn("repop", "e,tp,eg,ep,ev,re,r,rp", payExec);

  const rangeExpr = locations(effect.from);
  const limitLine = effect.limit ? script.dialect.countLimit(effect.limit) : undefined;

  // 1. Generic EFFECT_COST_REPLACE (84012625) for uncoupled RML / custom cards
  const eRep = script.handle();
  const sets = [
    `local ${eRep}=Effect.CreateEffect(c)`,
    `${eRep}:SetDescription(${script.description(effect.description)})`,
    `${eRep}:SetType(EFFECT_TYPE_FIELD)`,
    `${eRep}:SetProperty(EFFECT_FLAG_PLAYER_TARGET)`,
    `${eRep}:SetCode(84012625)`,
    `${eRep}:SetRange(${rangeExpr})`,
    `${eRep}:SetTargetRange(1,0)`,
    ...(limitLine ? [`${eRep}:${limitLine}`] : []),
    `${eRep}:SetCondition(${repcon})`,
    `${eRep}:SetValue(${repval})`,
    `${eRep}:SetOperation(${repop})`,
    `c:RegisterEffect(${eRep})`,
  ];

  // 2. Drop-in compatibility marker under `SetCode(id)` for stock MyCard scripts
  const compatCon = reqCond ? script.fn("compatcon", "e", ["local tp=e:GetHandlerPlayer()", `return ${reqCond}`]) : undefined;
  const eCompat = script.handle();
  if (isSelfMove) {
    sets.push(
      `local ${eCompat}=Effect.CreateEffect(c)`,
      `${eCompat}:SetType(EFFECT_TYPE_SINGLE)`,
      `${eCompat}:SetProperty(EFFECT_FLAG_SINGLE_RANGE)`,
      `${eCompat}:SetCode(id)`,
      `${eCompat}:SetRange(${rangeExpr})`,
      ...(limitLine ? [`${eCompat}:${limitLine}`] : []),
      ...(compatCon ? [`${eCompat}:SetCondition(${compatCon})`] : []),
      `c:RegisterEffect(${eCompat})`,
    );
  } else {
    sets.push(
      `local ${eCompat}=Effect.CreateEffect(c)`,
      `${eCompat}:SetType(EFFECT_TYPE_FIELD)`,
      `${eCompat}:SetProperty(EFFECT_FLAG_PLAYER_TARGET)`,
      `${eCompat}:SetCode(id)`,
      `${eCompat}:SetRange(${rangeExpr})`,
      `${eCompat}:SetTargetRange(1,0)`,
      ...(limitLine ? [`${eCompat}:${limitLine}`] : []),
      ...(compatCon ? [`${eCompat}:SetCondition(${compatCon})`] : []),
      `c:RegisterEffect(${eCompat})`,
    );
  }
  script.setup.push(...sets);
  return true;
}

function writeSimpleContinuousAuto(
  script: Script,
  effect: EffectSchema,
  opts: { renderMove: RenderMove; globalCheck: NonNullable<ConditionContext["globalCheck"]> },
): void {
  const parts = flattenParts(effect);
  if (!parts.length || parts.some((p) => p.optional || p.link === "OTHERWISE" || p.link === "THEN" || p.link === "AND_IF_YOU_DO")) {
    unwritten(`effects: AUTO continuous trigger with complex parts on ${effect.event}`);
  }
  if (effect.limit && effect.limit.per !== "TURN") {
    unwritten(`effects: AUTO effect limit per ${effect.limit.per}`);
  }
  const isSingle = effect.eventOf === "SELF";
  const scope = isSingle ? "EFFECT_TYPE_SINGLE" : "EFFECT_TYPE_FIELD";
  const evCode = eventConstant(effect.event!);
  // "Each time a Spell Card is activated, place 1 Spell Counter on this card when that Spell Card resolves":
  // requires this card to have already been face-up on the field when the chain link was activated (`aux.chainreg`).
  const needsChainReg =
    !isSingle &&
    Boolean(effect.from?.length) &&
    JSON.stringify(effect.requires ?? []).includes('"activatedWhileOnField":true');
  if (needsChainReg) {
    const rangeStr = locations(effect.from!);
    script.once(`aux.chainreg:${rangeStr}`, () => {
      const sets = [
        "SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
        "SetProperty(EFFECT_FLAG_CANNOT_DISABLE)",
        "SetCode(EVENT_CHAINING)",
        `SetRange(${rangeStr})`,
        "SetOperation(aux.chainreg)",
      ];
      script.bridge("chainreg-helper", { sets, atoms: ["Operation s.function / aux.chainreg"] });
      script.effect(sets);
    });
  }
  const h = script.handle();
  const condCtx = { ...baseCondContext(script, "tp", true), globalCheck: opts.globalCheck };
  let autoMatCheck: { atLeast: number; matFilter: CardFilter; remaining: Condition[] } | undefined;
  if (isSingle && effect.event === "SPSUMMON_SUCCESS" && effect.requires?.length) {
    let found: { atLeast: number; matFilter: CardFilter } | undefined;
    const remaining: Condition[] = [];
    for (const cond of effect.requires) {
      if (
        !found &&
        "atLeast" in cond &&
        "among" in cond.of &&
        "who" in cond.of.among.cards &&
        cond.of.among.cards.who === "SUMMON_MATERIALS" &&
        cond.of.among.cards.of &&
        "who" in cond.of.among.cards.of &&
        cond.of.among.cards.of.who === "THIS_CARD"
      ) {
        found = { atLeast: cond.atLeast, matFilter: cond.of.among.card };
        continue;
      }
      remaining.push(cond);
    }
    if (found) autoMatCheck = { ...found, remaining };
  }
  const condFn = autoMatCheck
    ? script.fn("autcon", "e,tp,eg,ep,ev,re,r,rp", [
        `return ${and([
          ...(autoMatCheck.remaining.length ? [conditions(autoMatCheck.remaining, condCtx)] : []),
          autoMatCheck.atLeast === 1 ? "e:GetLabel()>0" : `e:GetLabel()>=${autoMatCheck.atLeast}`,
        ])}`,
      ])
    : effect.requires?.length
      ? script.fn("autcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${conditions(effect.requires, condCtx)}`])
      : undefined;

  const opBody: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (i > 0 && p.link === "ALSO_AFTER_THAT") opBody.push("Duel.BreakEffect()");
    const moveLines: string[] = [];
    for (const m of p.moves ?? []) moveLines.push(...opts.renderMove(m));
    if (p.requires?.length) {
      opBody.push(`if ${conditions(p.requires, condCtx)} then`, ...indent(moveLines), "end");
    } else {
      opBody.push(...moveLines);
    }
  }
  if (!opBody.length) unwritten("effects: empty AUTO operation");
  const opFn = script.fn("autop", "e,tp,eg,ep,ev,re,r,rp", opBody);
  const propFlags = [
    ...new Set([
      ...(isSingle && effect.event === "SPSUMMON_SUCCESS" ? ["EFFECT_FLAG_CANNOT_DISABLE"] : []),
      ...(effect.flags ?? []).map((f) => constant("EFFECT_FLAG_", f)),
    ]),
  ];

  const lines = [
    `local ${h}=Effect.CreateEffect(c)`,
    ...(effect.description !== undefined ? [`${h}:SetDescription(${script.description(effect.description)})`] : []),
    `${h}:SetType(${scope}+EFFECT_TYPE_CONTINUOUS)`,
    ...(propFlags.length ? [`${h}:SetProperty(${mask(propFlags)})`] : []),
    `${h}:SetCode(${evCode})`,
    ...(!isSingle && effect.from?.length ? [`${h}:SetRange(${locations(effect.from)})`] : []),
    ...(effect.limit ? [`${h}:${script.dialect.countLimit(effect.limit)}`] : []),
    ...(condFn ? [`${h}:SetCondition(${condFn})`] : []),
    `${h}:SetOperation(${opFn})`,
    ...(effect.global ? [`Duel.RegisterEffect(${h},${effect.global.seat})`] : [`c:RegisterEffect(${h})`]),
  ];
  script.setup.push(...lines);
  if (autoMatCheck) {
    const matExpr = expression(autoMatCheck.matFilter, {
      card: "c",
      self: "sc",
      tp: "sc:GetControler()",
      dialect: script.dialect,
      script,
    });
    const filterFn = script.fn("valfilter", "c,sc", [`return ${matExpr}`]);
    writeMaterialCheck(script, {
      targetEffectVar: h,
      mode: "COUNT_OR_MASK",
      filterFn,
    });
  }
}

// ---- 3. Multi-Mode Effects (`aux.SelectFromOptions`) ----

export interface ModeBranch {
  mode: number;
  descExpr: string;
  legalExpr: string;
  categories?: string[];
  property?: string;
  /** The mode's own limit, as a player flag (flagLimit). */
  limit?: FlagLimit;
  /** The mode's own limit's counter, kept once per turn (a shorthand for `limit`). */
  limitCounter?: number;
  /** ACTIVATION: whether the mode's own cost can be paid, and paying it. */
  costCheck?: string;
  costLines?: string[];
  chkcExpr?: string;
  tgLines: string[];
  opLines: string[];
}

function branchLimit(script: Script, branch: ModeBranch): FlagLimit | undefined {
  if (branch.limit) return branch.limit;
  if (branch.limitCounter === undefined) return undefined;
  return flagLimit(script, { count: 1, per: "TURN", shared: "NAME", counter: branch.limitCounter, oath: false }, "modes");
}

function branchAvailabilityExpr(script: Script, branch: ModeBranch, checkCostFlag: boolean): string {
  const limit = branchLimit(script, branch);
  // What is paid on activation (the limit, the mode's own cost) is checked only where the cost is
  const costChecks = [...(limit ? [flagAvailable(limit, "tp")] : []), ...(branch.costCheck ? [branch.costCheck] : [])];
  if (!costChecks.length) return branch.legalExpr;
  const costCheck = and(costChecks);
  const check = checkCostFlag ? `(not e:IsCostChecked() or ${atomic(costCheck)})` : costCheck;
  return branch.legalExpr === "true" ? check : `${atomic(branch.legalExpr)} and ${check}`;
}

/**
 * Generates target and operation callbacks for multi-mode effects using `aux.SelectFromOptions`
 * (`chosenOn: "ACTIVATION"` with dynamic `SetCategory`/`SetProperty`/`SetLabel` & per-mode HOPT via `e:IsCostChecked()`,
 * or `chosenOn: "RESOLUTION"` deferring selection to `opFn`).
 */
export function writeModesTargetAndOp(
  script: Script,
  chosenOn: "ACTIVATION" | "RESOLUTION",
  branches: ModeBranch[],
  opts?: { hasTargetsElsewhere?: boolean },
): { targetFn: string; opFn: string } {
  if (script.dialect.engine === "edopro") unwritten("edopro: modal effects");
  if (!branches.length) unwritten("modes: empty branches");

  const hasTargets = Boolean(
    opts?.hasTargetsElsewhere || branches.some((b) => b.property?.includes("EFFECT_FLAG_CARD_TARGET")),
  );
  const tgParams = hasTargets ? "e,tp,eg,ep,ev,re,r,rp,chk,chkc" : "e,tp,eg,ep,ev,re,r,rp,chk";
  const optionsArg = branches.map((b, i) => `{b${i + 1},${b.descExpr},${b.mode}}`).join(",");
  const anyLegalExpr = branches.map((_, i) => `b${i + 1}`).join(" or ");
  const chkcBranches = branches.filter((b) => b.chkcExpr);
  const chkcLine = hasTargets
    ? chkcBranches.length === 1
      ? `if chkc then return ${chkcBranches[0].chkcExpr} end`
      : chkcBranches.length > 1
        ? chosenOn === "ACTIVATION"
          ? `if chkc then return ${chkcBranches.map((b) => `(e:GetLabel()==${b.mode} and (${b.chkcExpr}))`).join(" or ")} end`
          : `if chkc then return ${chkcBranches.map((b) => `(${b.chkcExpr})`).join(" or ")} end`
        : "if chkc then return false end"
    : undefined;

  if (chosenOn === "ACTIVATION") {
    const bDecls = branches.map((b, i) => `local b${i + 1}=${branchAvailabilityExpr(script, b, true)}`);

    const tgBody: string[] = [
      ...(chkcLine ? [chkcLine] : []),
      ...bDecls,
      `if chk==0 then return ${anyLegalExpr} end`,
      `local op=aux.SelectFromOptions(tp,${optionsArg})`,
      "e:SetLabel(op)",
    ];

    branches.forEach((b, i) => {
      const head = i === 0 ? `if op==${b.mode} then` : `elseif op==${b.mode} then`;
      tgBody.push(head);

      const costLines: string[] = [];
      // Every mode sets its own category, so none keeps the one registered or the last activation's
      const catExpr = b.categories?.length ? mask(b.categories.map((c) => constant("CATEGORY_", c))) : "0";
      costLines.push(`e:SetCategory(${catExpr})`);
      if (b.property !== undefined) {
        costLines.push(`e:SetProperty(${b.property || "0"})`);
      }
      const limit = branchLimit(script, b);
      if (limit) costLines.push(flagUse(limit, "tp"));
      if (b.costLines?.length) costLines.push(...b.costLines);
      if (costLines.length) {
        tgBody.push(...indent(["if e:IsCostChecked() then", ...indent(costLines), "end"]));
      }
      if (b.tgLines.length) tgBody.push(...indent(b.tgLines));
    });
    tgBody.push("end");

    const opBody: string[] = ["local op=e:GetLabel()"];
    branches.forEach((b, i) => {
      opBody.push(i === 0 ? `if op==${b.mode} then` : `elseif op==${b.mode} then`);
      if (b.opLines.length) opBody.push(...indent(b.opLines));
    });
    opBody.push("end");

    return {
      targetFn: script.fn("tg", tgParams, tgBody),
      opFn: script.fn("op", "e,tp,eg,ep,ev,re,r,rp", opBody),
    };
  }

  // chosenOn === "RESOLUTION"
  const tgBody: string[] = [
    ...(chkcLine ? [chkcLine] : []),
    ...branches.map((b, i) => `local b${i + 1}=${branchAvailabilityExpr(script, b, false)}`),
    `if chk==0 then return ${anyLegalExpr} end`,
  ];
  const seenTgLine = new Set<string>();
  for (const b of branches) {
    for (const line of b.tgLines) {
      if (!seenTgLine.has(line)) {
        seenTgLine.add(line);
        tgBody.push(line);
      }
    }
  }

  const opBody: string[] = [
    ...branches.map((b, i) => `local b${i + 1}=${branchAvailabilityExpr(script, b, false)}`),
    `if not (${anyLegalExpr}) then return end`,
    `local op=aux.SelectFromOptions(tp,${optionsArg})`,
  ];
  if (branches.some((b) => b.costCheck || b.costLines?.length)) unwritten("modes: a mode's own cost, chosen on resolution");
  branches.forEach((b, i) => {
    opBody.push(i === 0 ? `if op==${b.mode} then` : `elseif op==${b.mode} then`);
    const limit = branchLimit(script, b);
    if (limit) opBody.push(`\t${flagUse(limit, "tp")}`);
    if (b.opLines.length) opBody.push(...indent(b.opLines));
  });
  opBody.push("end");

  return {
    targetFn: script.fn("tg", tgParams, tgBody),
    opFn: script.fn("op", "e,tp,eg,ep,ev,re,r,rp", opBody),
  };
}

// ---- 4. Global Checks (`s.global_check`) & Activity Counters ----

export type GlobalCheckSpec =
  | { kind: "happened"; idOffset: number; events: string[]; filterFn?: string; countThreshold?: number; turnsAgo?: number }
  | { kind: "cardTypes"; arrayKey?: number; events: string[]; resetOnDraw?: boolean; filterFn?: string }
  | {
      kind: "activations";
      idOffset: number;
      types?: string[];
      filterFn?: string;
      filterCardExpr?: string;
      /** Where the effect was activated from, as a LOCATION_ mask (CHAININFO_TRIGGERING_LOCATION). */
      from?: string;
      /** The phases it was activated in, as a PHASE_ mask. */
      phases?: string;
    }
  | { kind: "activityCounter"; activity: string; filterFn: string }
  /** Each card the events happen to (that matches filterFn) is flagged: did they happen to one card turnsAgo turns ago. */
  | { kind: "happenedTo"; idOffset: number; events: string[]; filterFn?: string; filterTakesSelf?: boolean; turnsAgo?: number }
  /** Each card activated (its EFFECT_TYPE_ACTIVATE effect) is flagged: was one card activated this turn. */
  | { kind: "activated"; idOffset: number }
  /** Condition evaluated at EVENT_CHAINING for each chain link, read back at resolution via Duel.GetCurrentChain(). */
  | { kind: "whenActivated"; arrayKey: number; condExpr: string };

/**
 * The flags a global check puts on a card last only while it is that card: they go when it moves anywhere (becoming Xyz
 * material, or moving between a Monster and a Spell & Trap Zone, included) or is turned face-down, as a card that has moved
 * is a new card.
 */
const SAME_CARD_RESET = "RESET_EVENT+RESETS_STANDARD+RESET_OVERLAY+RESET_MSCHANGE";

/** The events a global check listens to, at least one. */
function eventCardEvents(events: string[]): string[] {
  if (!events.length) unwritten("globalCheck: happened requires at least one event");
  return events;
}

const VALID_CUSTOM_ACTIVITIES = new Set([
  "SUMMON",
  "NORMALSUMMON",
  "SPSUMMON",
  "FLIPSUMMON",
  "ATTACK",
  "CHAIN",
]);

/** Lines s.initial_effect runs once in a duel however many copies of the card there are (if not s.global_check). */
function pushGlobalCheckBlock(script: Script, blockLines: string[]): void {
  const guard = script.numbered("global_check");
  script.setup.push(`if not s.${guard} then`, `\ts.${guard}=true`, ...indent(blockLines), "end");
}

/**
 * A duel-wide listener of each event, each running opFn with the cards it happened to as eg. ocgcore raises EVENT_BATTLED
 * with eg nil (test/ygoproGlobalChecks.test.ts), so for BATTLED opFn is given the monsters that battled: the attacker and
 * the attack target, if there is one, as MyCard's scripts read them (Vanquish Soul Rocks, c77894049).
 */
function registerGlobalEventEffects(script: Script, events: string[], opFn: string): string[] {
  for (const event of events) {
    const code = eventConstant(event).replace(/^EVENT_/, "");
    script.bridge("global-check-listener", { setup: `effect only in ours: Type=FIELD|CONTINUOUS Code=${code}` });
  }
  const opOf = (event: string) =>
    event === "BATTLED"
      ? script.fn("battledchk", "e,tp,eg,ep,ev,re,r,rp", [
          "local g=Group.FromCards(Duel.GetAttacker())",
          "local at=Duel.GetAttackTarget()",
          "if at then g:AddCard(at) end",
          `${opFn}(e,tp,g,ep,ev,re,r,rp)`,
        ])
      : opFn;
  const h1 = script.handle();
  const lines = [
    `local ${h1}=Effect.CreateEffect(c)`,
    `${h1}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
    `${h1}:SetCode(${eventConstant(events[0])})`,
    `${h1}:SetOperation(${opOf(events[0])})`,
    `Duel.RegisterEffect(${h1},0)`,
  ];
  for (const event of events.slice(1)) {
    const clone = script.handle();
    lines.push(
      `local ${clone}=${h1}:Clone()`,
      `${clone}:SetCode(${eventConstant(event)})`,
      ...(opOf(event) !== opOf(events[0]) ? [`${clone}:SetOperation(${opOf(event)})`] : []),
      `Duel.RegisterEffect(${clone},0)`,
    );
  }
  return lines;
}

/**
 * Registers a guarded duel-wide global check (`if not s.global_check`) or custom activity counter,
 * returning `{ readExpr(tp) }` for conditions/targets to read the accumulated counter, bitmask, or flag: for a player,
 * or for `happenedTo` and `activated`, Lua for the card asked about.
 */
export function writeGlobalCheck(
  script: Script,
  spec: GlobalCheckSpec,
): { readExpr: (tp: string) => string } {
  switch (spec.kind) {
    case "happened": {
      eventCardEvents(spec.events);
      const flag = script.dialect.flagCode(spec.idOffset);

      if (spec.turnsAgo && spec.turnsAgo > 0 && spec.countThreshold !== undefined) {
        // Each player's count for each turn, by the turn's number: "last turn" reads exactly the turn before this one
        const key = script.count("s[k]");
        const matchCond = spec.filterFn ? `${spec.filterFn}(tc,p)` : undefined;
        const add = `s[${key}][t*2+p]=(s[${key}][t*2+p] or 0)+1`;
        const checkop = script.fn("chk", "e,tp,eg,ep,ev,re,r,rp", [
          "local t=Duel.GetTurnCount()",
          "for p=0,1 do",
          "\tfor tc in aux.Next(eg) do",
          ...(matchCond ? [`\t\tif ${matchCond} then`, `\t\t\t${add}`, "\t\tend"] : [`\t\t${add}`]),
          "\tend",
          "end",
        ]);
        pushGlobalCheckBlock(script, [`s[${key}]={}`, ...registerGlobalEventEffects(script, spec.events, checkop)]);
        return {
          readExpr: (tp: string) =>
            `(s[${key}][(Duel.GetTurnCount()-${spec.turnsAgo})*2+(${tp})] or 0)>=${spec.countThreshold}`,
        };
      }

      const resetTurns = (spec.turnsAgo ?? 0) + 1;
      // A card that matches for a player counts for that player; with no filter, every card counts for both
      const opBody = spec.filterFn
        ? [
            "for p=0,1 do",
            "\tfor tc in aux.Next(eg) do",
            `\t\tif ${spec.filterFn}(tc,p) then`,
            `\t\t\tDuel.RegisterFlagEffect(p,${flag},RESET_PHASE+PHASE_END,0,${resetTurns})`,
            "\t\tend",
            "\tend",
            "end",
          ]
        : [
            "for p=0,1 do",
            "\tfor tc in aux.Next(eg) do",
            `\t\tDuel.RegisterFlagEffect(p,${flag},RESET_PHASE+PHASE_END,0,${resetTurns})`,
            "\tend",
            "end",
          ];
      const checkop = script.fn("chk", "e,tp,eg,ep,ev,re,r,rp", opBody);
      pushGlobalCheckBlock(script, registerGlobalEventEffects(script, spec.events, checkop));
      return {
        readExpr: (tp: string) =>
          spec.countThreshold !== undefined
            ? `Duel.GetFlagEffect(${tp},${flag})>=${spec.countThreshold}`
            : `Duel.GetFlagEffect(${tp},${flag})`,
      };
    }

    case "cardTypes": {
      eventCardEvents(spec.events);
      const key = spec.arrayKey ?? script.count("s[k]");
      const body = spec.filterFn
        ? [
            "for tc in aux.Next(eg) do",
            `\tif ${spec.filterFn}(tc) then`,
            `\t\ts[${key}]=bit.bor(s[${key}],tc:GetType())`,
            "\tend",
            "end",
          ]
        : [
            "for tc in aux.Next(eg) do",
            `\ts[${key}]=bit.bor(s[${key}],tc:GetType())`,
            "end",
          ];
      const checkop = script.fn("checkop", "e,tp,eg,ep,ev,re,r,rp", body);
      const block = [`s[${key}]=0`, ...registerGlobalEventEffects(script, spec.events, checkop)];
      if (spec.resetOnDraw !== false) {
        const clearop = script.fn("clearop", "e,tp,eg,ep,ev,re,r,rp", [`s[${key}]=0`]);
        const clear = script.handle();
        block.push(
          `local ${clear}=Effect.CreateEffect(c)`,
          `${clear}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
          `${clear}:SetCode(EVENT_PHASE_START+PHASE_DRAW)`,
          `${clear}:SetOperation(${clearop})`,
          `Duel.RegisterEffect(${clear},0)`,
        );
      }
      pushGlobalCheckBlock(script, block);
      return { readExpr: (_tp: string) => `s[${key}]` };
    }

    case "activations": {
      const flag = script.dialect.flagCode(spec.idOffset);
      const checks: string[] = [];
      if (spec.types?.length) {
        checks.push(`re:IsActiveType(${mask(spec.types.map((t) => constant("TYPE_", t)))})`);
      }
      if (spec.filterFn) checks.push(`${spec.filterFn}(re:GetHandler(),rp)`);
      if (spec.filterCardExpr) checks.push(spec.filterCardExpr);
      if (spec.from) checks.push(`Duel.GetChainInfo(ev,CHAININFO_TRIGGERING_LOCATION)&(${spec.from})~=0`);
      if (spec.phases) checks.push(`Duel.GetCurrentPhase()&(${spec.phases})~=0`);

      const opBody: string[] = [];
      if (spec.filterCardExpr) opBody.push("local rc=re:GetHandler()");
      if (checks.length) {
        opBody.push(`if ${and(checks)} then`, `\tDuel.RegisterFlagEffect(rp,${flag},RESET_PHASE+PHASE_END,0,1)`, "end");
      } else {
        opBody.push(`Duel.RegisterFlagEffect(rp,${flag},RESET_PHASE+PHASE_END,0,1)`);
      }
      const actchk = script.fn("actchk", "e,tp,eg,ep,ev,re,r,rp", opBody);
      pushGlobalCheckBlock(script, registerGlobalEventEffects(script, ["CHAINING"], actchk));
      return { readExpr: (tp: string) => `Duel.GetFlagEffect(${tp},${flag})` };
    }

    case "happenedTo": {
      // A flag until the end of the turnsAgo-th turn after this one, and (turnsAgo>0) one until the end of the turn
      // before that: a card that has more of the first than of the second had them happen exactly turnsAgo turns ago
      const turnsAgo = spec.turnsAgo ?? 0;
      const [kept, recent] = [spec.idOffset, spec.idOffset + 1].map((k) => script.dialect.flagCode(k));
      const register = [
        `tc:RegisterFlagEffect(${kept},${SAME_CARD_RESET}+RESET_PHASE+PHASE_END,0,${turnsAgo + 1})`,
        ...(turnsAgo ? [`tc:RegisterFlagEffect(${recent},${SAME_CARD_RESET}+RESET_PHASE+PHASE_END,0,${turnsAgo})`] : []),
      ];
      const filterCall = spec.filterFn ? (spec.filterTakesSelf ? `${spec.filterFn}(tc,tc)` : `${spec.filterFn}(tc)`) : undefined;
      const body = filterCall
        ? ["for tc in aux.Next(eg) do", `	if ${filterCall} then`, ...indent(indent(register)), "	end", "end"]
        : ["for tc in aux.Next(eg) do", ...indent(register), "end"];
      const checkop = script.fn("chk", "e,tp,eg,ep,ev,re,r,rp", body);
      pushGlobalCheckBlock(script, registerGlobalEventEffects(script, eventCardEvents(spec.events), checkop));
      return {
        readExpr: (card: string) =>
          turnsAgo ? `${card}:GetFlagEffect(${kept})>${card}:GetFlagEffect(${recent})` : `${card}:GetFlagEffect(${kept})>0`,
      };
    }

    case "activated": {
      const flag = script.dialect.flagCode(spec.idOffset);
      const actreg = script.fn("actreg", "e,tp,eg,ep,ev,re,r,rp", [
        "if re:IsHasType(EFFECT_TYPE_ACTIVATE) then",
        `	re:GetHandler():RegisterFlagEffect(${flag},${SAME_CARD_RESET}+RESET_PHASE+PHASE_END,0,1)`,
        "end",
      ]);
      pushGlobalCheckBlock(script, registerGlobalEventEffects(script, ["CHAINING"], actreg));
      return { readExpr: (card: string) => `${card}:GetFlagEffect(${flag})>0` };
    }

    case "whenActivated": {
      const key = spec.arrayKey;
      const actchk = script.fn("wactchk", "e,tp,eg,ep,ev,re,r,rp", [`s[${key}][ev]=(${spec.condExpr})`]);
      const clearop = script.fn("wactclr", "e,tp,eg,ep,ev,re,r,rp", [`s[${key}]={}`]);
      const clear = script.handle();
      pushGlobalCheckBlock(script, [
        `s[${key}]={}`,
        ...registerGlobalEventEffects(script, ["CHAINING"], actchk),
        `local ${clear}=Effect.CreateEffect(c)`,
        `${clear}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)`,
        `${clear}:SetCode(EVENT_CHAIN_END)`,
        `${clear}:SetOperation(${clearop})`,
        `Duel.RegisterEffect(${clear},0)`,
      ]);
      return { readExpr: (_tp: string) => `s[${key}][Duel.GetCurrentChain()]` };
    }

    case "activityCounter": {
      if (!VALID_CUSTOM_ACTIVITIES.has(spec.activity)) {
        unwritten(`globalCheck: unsupported custom activity ${spec.activity}`);
      }
      const actConst = constant("ACTIVITY_", spec.activity);
      script.setup.push(`Duel.AddCustomActivityCounter(id,${actConst},${spec.filterFn})`);
      return { readExpr: (tp: string) => `Duel.GetCustomActivityCount(id,${tp},${actConst})` };
    }
  }
}

/** A phase an effect was activated in, as the PHASE_ bits Duel.GetCurrentPhase() can return (the Battle Phase is all its steps). */
function activationPhaseMask(phase: string): string {
  if (phase === "BATTLE" || phase === "BATTLE_PHASE") {
    return "PHASE_BATTLE_START+PHASE_BATTLE_STEP+PHASE_DAMAGE+PHASE_DAMAGE_CAL+PHASE_BATTLE";
  }
  return phaseConstant(phase);
}

/**
 * The `ConditionContext.globalCheck` callback for `script`: each duel-wide listener (`happened`, `cardTypes`,
 * `activations`) is written once in the script (Script.once), however many conditions read it, with flag offsets no
 * other flag of the card uses.
 */
export function createGlobalCheckResolver(script: Script, tp = "tp"): (req: GlobalCheckRequest) => string {
  return (req: GlobalCheckRequest): string => {
    if (script.dialect.engine === "edopro") unwritten("edopro: global check");
    if (req.kind === "activations") {
      const act = req.activations;
      const cacheKey = JSON.stringify({ kind: "activations", activations: act });
      const entry = script.once(cacheKey, () => {
        let filterFn: string | undefined;
        if (act.card && !isAny(act.card)) {
          const cardExpr = expression(act.card, { card: "c", tp: "tp", self: "nil", dialect: script.dialect, script });
          if (/\b(e|eg|ep|ev|re|r|rp|ec)\b/.test(cardExpr)) {
            unwritten("globalCheck: activations filter with unsupported scope variable");
          }
          if (cardExpr !== "true") filterFn = script.fn("actfilter", "c,tp", [`return ${cardExpr}`]);
        }
        const idOffset = script.globalFlags(1);
        return writeGlobalCheck(script, {
          kind: "activations",
          idOffset,
          types: act.types,
          filterFn,
          from: act.from?.length ? locations(act.from) : undefined,
          phases: act.phases?.length ? mask(act.phases.map(activationPhaseMask)) : undefined,
        });
      });
      // Each activation is counted for the player who activated it (rp): read the player meant
      if (act.player === "OPPONENT") return entry.readExpr(`1-${tp}`);
      if (act.player === "BOTH") return `(${entry.readExpr(tp)}+${entry.readExpr(`1-${tp}`)})`;
      return entry.readExpr(tp);
    }

    if (req.kind === "activated") {
      const entry = script.once("activated", () => writeGlobalCheck(script, { kind: "activated", idOffset: script.globalFlags(1) }));
      return entry.readExpr(req.card);
    }

    if (req.kind === "whenActivated") {
      const cacheKey = JSON.stringify({ kind: "whenActivated", condition: req.condition });
      const entry = script.once(cacheKey, () => {
        const condExpr = conditions([req.condition], {
          script,
          tp: "rp",
          e: "re",
          eg: "eg",
          ep: "ep",
          ev: "ev",
          re: "re",
          r: "r",
          rp: "rp",
          globalCheck: createGlobalCheckResolver(script, "rp"),
        });
        return writeGlobalCheck(script, {
          kind: "whenActivated",
          arrayKey: script.count("s[k]"),
          condExpr,
        });
      });
      return entry.readExpr(tp);
    }

    const hap = req.happened;
    if (req.kind === "happenedTo") {
      const turnsAgo = hap.turnsAgo ?? 0;
      const isSelf = Boolean(req.isSelf);
      const entry = script.once(
        JSON.stringify({ kind: "happenedTo", events: hap.events, card: hap.card ?? null, turnsAgo, isSelf }),
        () => {
          let filterFn: string | undefined;
          let filterTakesSelf = false;
          if (hap.card && !isAny(hap.card)) {
            const selfBindings = isSelf ? new Bindings() : undefined;
            if (selfBindings) selfBindings.bindCard("THIS_CARD", "sc", "local");
            const expr = expression(hap.card, {
              card: "c",
              self: isSelf ? "sc" : "nil",
              dialect: script.dialect,
              script,
              ...(selfBindings ? { bindings: selfBindings } : {}),
            });
            // Flagged as it happens, a card is no one player's: a filter of whose it is can't be checked then
            if (/\b(tp|e|eg|ep|ev|re|r|rp|ec)\b/.test(expr)) unwritten("globalCheck: a player-relative filter on what happened to a card");
            if (expr !== "true") {
              filterTakesSelf = isSelf && /\bsc\b/.test(expr);
              filterFn = script.fn("chkfilter", filterTakesSelf ? "c,sc" : "c", [`return ${expr}`]);
            }
          }
          return writeGlobalCheck(script, {
            kind: "happenedTo",
            idOffset: script.globalFlags(turnsAgo ? 2 : 1),
            events: hap.events,
            filterFn,
            filterTakesSelf,
            turnsAgo: turnsAgo || undefined,
          });
        },
      );
      return entry.readExpr(req.card);
    }
    if (req.countMode === "CARD_TYPES") {
      if (hap.turnsAgo) unwritten("globalCheck: cardTypes with turnsAgo");
      const cacheKey = JSON.stringify({ kind: "cardTypes", happened: hap });
      const entry = script.once(cacheKey, () => {
        let filterFn: string | undefined;
        if (hap.card && !isAny(hap.card)) {
          const expr = expression(hap.card, { card: "c", self: "nil", dialect: script.dialect, script });
          if (/\b(tp|e|eg|ep|ev|re|r|rp|ec)\b/.test(expr)) {
            unwritten("globalCheck: player-relative cardTypes filter");
          }
          const fn = filterFunction(script, hap.card, { self: "nil", dialect: script.dialect, script }, "ctfilter");
          if (fn !== "nil") filterFn = fn;
        }
        return writeGlobalCheck(script, {
          kind: "cardTypes",
          arrayKey: script.count("s[k]"),
          events: hap.events,
          resetOnDraw: true,
          filterFn,
        });
      });
      return entry.readExpr(tp);
    }

    const turnsAgo = hap.turnsAgo ?? 0;
    if (turnsAgo > 0 && req.countThreshold === undefined) {
      unwritten("globalCheck: turnsAgo count without threshold");
    }
    const cacheKey = JSON.stringify({
      kind: "happened",
      events: hap.events,
      card: hap.card ?? null,
      turnsAgo,
      countThreshold: turnsAgo > 0 ? req.countThreshold : undefined,
    });
    const entry = script.once(cacheKey, () => {
      let filterFn: string | undefined;
      if (hap.card && !isAny(hap.card)) {
        const expr = expression(hap.card, { card: "c", tp: "tp", self: "nil", dialect: script.dialect, script });
        if (/\b(e|eg|ep|ev|re|r|rp|ec)\b/.test(expr)) {
          unwritten("globalCheck: happened filter with unsupported scope variable");
        }
        if (expr !== "true") filterFn = script.fn("chkfilter", "c,tp", [`return ${expr}`]);
      }
      const idOffset = script.globalFlags(1);
      return writeGlobalCheck(script, {
        kind: "happened",
        idOffset,
        events: hap.events,
        filterFn,
        turnsAgo: turnsAgo || undefined,
        ...(turnsAgo > 0 ? { countThreshold: req.countThreshold } : {}),
      });
    });
    const baseRead = entry.readExpr(tp);
    if (turnsAgo === 0 && req.countThreshold !== undefined) {
      return `${baseRead}>=${req.countThreshold}`;
    }
    return baseRead;
  };
}

// ---- 5. Material Checks (`EFFECT_MATERIAL_CHECK`) ----

export interface MaterialCheckSpec {
  targetEffectVar: string;
  mode: "COUNT_OR_MASK" | "SPAWN_CONTINUOUS_ON_SUMMON" | "FLAG_ON_SUMMON";
  filterFn?: string;
  summonType?: string;
  onSummonSuccessLines?: string[];
  flag?: string;
  minCount?: number;
}

/**
 * Registers an `EFFECT_MATERIAL_CHECK` effect capturing material counts or an attribute bitmask,
 * either writing into `spec.targetEffectVar:SetLabel(...)` (`COUNT_OR_MASK`), paired with a continuous
 * `EVENT_SPSUMMON_SUCCESS` handler setting a card flag (`FLAG_ON_SUMMON`), or paired with a continuous
 * `EVENT_SPSUMMON_SUCCESS` handler running `onSummonSuccessLines`, then `Duel.AdjustInstantly(c)` unless they do
 * (`SPAWN_CONTINUOUS_ON_SUMMON`).
 */
export function writeMaterialCheck(
  script: Script,
  spec: MaterialCheckSpec,
): { labelOwnerVar: string } {
  script.bridge("material-check-on-summon", { setup: "effect only in ours: Type=SINGLE Code=MATERIAL_CHECK" });
  const h1 = script.handle();
  const computeLines = spec.filterFn
    ? ["local g=c:GetMaterial()", `local val=g:FilterCount(${spec.filterFn},nil,c)`]
    : [
        "local g=c:GetMaterial()",
        "local val=0",
        "for tc in aux.Next(g) do",
        "\tval=bit.bor(val,tc:GetOriginalAttribute())",
        "end",
      ];

  if (spec.mode === "COUNT_OR_MASK") {
    const valcheck = script.fn("valcheck", "e,c", [...computeLines, "e:GetLabelObject():SetLabel(val)"]);
    script.setup.push(
      `local ${h1}=Effect.CreateEffect(c)`,
      `${h1}:SetType(EFFECT_TYPE_SINGLE)`,
      `${h1}:SetCode(EFFECT_MATERIAL_CHECK)`,
      `${h1}:SetValue(${valcheck})`,
      `c:RegisterEffect(${h1})`,
      `${h1}:SetLabelObject(${spec.targetEffectVar})`,
    );
    return { labelOwnerVar: spec.targetEffectVar };
  }

  if (spec.mode === "FLAG_ON_SUMMON") {
    const h2 = script.handle();
    const min = spec.minCount ?? 1;
    const labelCheck = min === 1 ? "e:GetLabel()>0" : `e:GetLabel()>=${min}`;
    const regconExpr = spec.summonType
      ? `e:GetHandler():IsSummonType(${spec.summonType}) and ${labelCheck}`
      : labelCheck;
    const regcon = script.fn("regcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${regconExpr}`]);
    const regop = script.fn("regop", "e,tp,eg,ep,ev,re,r,rp", [
      `e:GetHandler():RegisterFlagEffect(${spec.flag},RESET_EVENT+RESETS_STANDARD,0,1)`,
    ]);
    const valcheck = script.fn("valcheck", "e,c", [...computeLines, "e:GetLabelObject():SetLabel(val)"]);
    script.setup.push(
      `local ${h2}=Effect.CreateEffect(c)`,
      `${h2}:SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS)`,
      `${h2}:SetProperty(EFFECT_FLAG_CANNOT_DISABLE)`,
      `${h2}:SetCode(EVENT_SPSUMMON_SUCCESS)`,
      `${h2}:SetCondition(${regcon})`,
      `${h2}:SetOperation(${regop})`,
      `c:RegisterEffect(${h2})`,
      `local ${h1}=Effect.CreateEffect(c)`,
      `${h1}:SetType(EFFECT_TYPE_SINGLE)`,
      `${h1}:SetCode(EFFECT_MATERIAL_CHECK)`,
      `${h1}:SetValue(${valcheck})`,
      `${h1}:SetLabelObject(${h2})`,
      `c:RegisterEffect(${h1})`,
    );
    return { labelOwnerVar: h2 };
  }

  const valcheck = script.fn("valcheck", "e,c", [...computeLines, "e:SetLabel(val)"]);
  const h2 = script.handle();
  const regconExpr = spec.summonType
    ? `e:GetHandler():IsSummonType(${spec.summonType}) and e:GetLabelObject():GetLabel()~=0`
    : "e:GetLabelObject():GetLabel()~=0";
  const regcon = script.fn("regcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${regconExpr}`]);

  const opLines = spec.onSummonSuccessLines ?? [];
  const hasAdjust = opLines.some((l) => l.includes("AdjustInstantly"));
  const regopBody: string[] = [
    "local c=e:GetHandler()",
    "local val=e:GetLabelObject():GetLabel()",
    ...opLines,
    ...(!hasAdjust ? ["Duel.AdjustInstantly(c)"] : []),
  ];
  const regop = script.fn("regop", "e,tp,eg,ep,ev,re,r,rp", regopBody);

  script.setup.push(
    `local ${h1}=Effect.CreateEffect(c)`,
    `${h1}:SetType(EFFECT_TYPE_SINGLE)`,
    `${h1}:SetCode(EFFECT_MATERIAL_CHECK)`,
    `${h1}:SetValue(${valcheck})`,
    `c:RegisterEffect(${h1})`,
    `local ${h2}=Effect.CreateEffect(c)`,
    `${h2}:SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS)`,
    `${h2}:SetCode(EVENT_SPSUMMON_SUCCESS)`,
    `${h2}:SetProperty(EFFECT_FLAG_CANNOT_DISABLE)`,
    `${h2}:SetCondition(${regcon})`,
    `${h2}:SetOperation(${regop})`,
    `c:RegisterEffect(${h2})`,
    `${h2}:SetLabelObject(${h1})`,
  );
  return { labelOwnerVar: h1 };
}

// ---- 6. Temporary Banish (`REASON_TEMPORARY`) ----

/**
 * Generates YGOPro temporary banish lines using position `0`, the move's reasons (EFFECT, TEMPORARY),
 * `GetFieldID()`, `KeepAlive()`, and a lingering `EVENT_PHASE+PHASE_*` effect whose `retop` iterates
 * `for p in aux.TurnPlayers() do` and releases the group via `DeleteGroup()`.
 */
export function writeTempBanish(
  script: Script,
  spec: {
    groupVar: string;
    phase?: string;
    tp?: string;
    flagOffset?: number;
    /** The banish's REASON_ mask (reasonMask: REASON_EFFECT+REASON_TEMPORARY). */
    reasons: string;
    resultVar?: string;
  },
): string[] {
  const phaseConst = phaseConstant(spec.phase ?? "END");
  const tp = spec.tp ?? "tp";
  const flag = script.dialect.flagCode(spec.flagOffset ?? 0);

  const retfilter = script.fn("retfilter", "c,fid", [`return c:GetFlagEffectLabel(${flag})==fid`]);
  const retcon = script.fn("retcon", "e,tp,eg,ep,ev,re,r,rp", [
    `if not e:GetLabelObject():IsExists(${retfilter},1,nil,e:GetLabel()) then`,
    "\te:GetLabelObject():DeleteGroup()",
    "\te:Reset()",
    "\treturn false",
    "end",
    "return true",
  ]);

  const retop = script.fn("retop", "e,tp,eg,ep,ev,re,r,rp", [
    "local fid=e:GetLabel()",
    `local g=e:GetLabelObject():Filter(${retfilter},nil,fid)`,
    "if #g<=0 then return end",
    "Duel.Hint(HINT_CARD,0,id)",
    "for p in aux.TurnPlayers() do",
    "\tlocal tg=g:Filter(Card.IsPreviousControler,nil,p)",
    "\tlocal ft=Duel.GetLocationCount(p,LOCATION_MZONE)",
    "\tif #tg>ft and ft>0 then",
    "\t\tDuel.Hint(HINT_SELECTMSG,p,HINTMSG_TOFIELD)",
    "\t\tlocal sg=tg:Select(p,ft,ft,nil)",
    "\t\tfor tc in aux.Next(sg) do",
    "\t\t\tDuel.ReturnToField(tc)",
    "\t\tend",
    "\t\ttg:Sub(sg)",
    "\tend",
    "\tfor tc in aux.Next(tg) do",
    "\t\tDuel.ReturnToField(tc)",
    "\tend",
    "end",
    "e:GetLabelObject():DeleteGroup()",
  ]);

  const removeCall = `Duel.Remove(${spec.groupVar},0,${spec.reasons})`;
  const head = spec.resultVar ? [`${spec.resultVar}=${removeCall}`, `if ${spec.resultVar}~=0 then`] : [`if ${removeCall}~=0 then`];
  return [
    ...head,
    "\tlocal og=Duel.GetOperatedGroup():Filter(Card.IsLocation,nil,LOCATION_REMOVED)",
    "\tif #og>0 then",
    "\t\tlocal c=e:GetHandler()",
    "\t\tlocal fid=c:GetFieldID()",
    "\t\tfor tc in aux.Next(og) do",
    `\t\t\ttc:RegisterFlagEffect(${flag},RESET_EVENT+RESETS_STANDARD+RESET_PHASE+${phaseConst},0,1,fid)`,
    "\t\tend",
    "\t\tog:KeepAlive()",
    "\t\tlocal e1=Effect.CreateEffect(c)",
    "\t\te1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
    `\t\te1:SetCode(EVENT_PHASE+${phaseConst})`,
    `\t\te1:SetReset(RESET_PHASE+${phaseConst})`,
    "\t\te1:SetLabel(fid)",
    "\t\te1:SetLabelObject(og)",
    "\t\te1:SetCountLimit(1)",
    `\t\te1:SetCondition(${retcon})`,
    `\t\te1:SetOperation(${retop})`,
    `\t\tDuel.RegisterEffect(e1,${tp})`,
    "\tend",
    "end",
  ];
}

// ---- 7. Merged Delayed Events & Grave Already Check ----

/**
 * Registers `aux.RegisterMergedDelayedEvent_ToSingleCard` (`perCard: true`) or `aux.RegisterMergedDelayedEvent`
 * (`perCard: false`) in `script.setup`, returning the custom event expression or variable name.
 */
export function writeMergedEvent(
  script: Script,
  merged: { events: string[]; perCard: boolean },
): string {
  if (!merged.events.length) unwritten("mergedEvent: empty events");
  const evConsts = merged.events.map(eventConstant);

  if (merged.perCard) {
    const evArg = evConsts.length === 1 ? evConsts[0] : `{${evConsts.join(",")}}`;
    const varName = script.numbered("custom_code");
    script.setup.push(`local ${varName}=aux.RegisterMergedDelayedEvent_ToSingleCard(c,id,${evArg})`);
    return varName;
  }

  // aux.RegisterMergedDelayedEvent takes one event code: one call per event, as the official scripts do
  for (const ev of evConsts) script.setup.push(`aux.RegisterMergedDelayedEvent(c,id,${ev})`);
  return "EVENT_CUSTOM+id";
}

/**
 * Registers `aux.AddThisCardInGraveAlreadyCheck(c)` once at the top of `script.setup` (always `<effect 1>`)
 * and returns its handle (`eN`).
 */
export function writeGraveAlreadyCheck(script: Script): string {
  return script.once("aux.AddThisCardInGraveAlreadyCheck", () => {
    const handle = script.handle();
    script.setup.unshift(`local ${handle}=aux.AddThisCardInGraveAlreadyCheck(c)`);
    script.listedAt += 1;
    script.bridge("grave-already-check", { setup: "setup only in ours: aux.AddThisCardInGraveAlreadyCheck" });
    script.bridge("grave-already-check", {
      setup: "effect only in ours: By=aux.AddThisCardInGraveAlreadyCheck Type=SINGLE|CONTINUOUS Code=TO_GRAVE",
    });
    return handle;
  });
}

/**
 * Defers a card's own `EVENT_MOVE` Continuous Spell placement trigger (Angelechy Bastion / Destrier / Shatranga):
 * ocgcore raises `EVENT_MOVE` inside `Duel.MoveToField` before a companion `EFFECT_CHANGE_TYPE(TYPE_SPELL+TYPE_CONTINUOUS)`
 * is attached, so a direct `SINGLE+TRIGGER_O` on `EVENT_MOVE` never fires. Emits a `SINGLE+CONTINUOUS` `EVENT_MOVE`
 * (`DELAY`) flagger and `FIELD+CONTINUOUS` `EVENT_CHAIN_SOLVED` raiser (`LOCATION_SZONE`) that fire `EVENT_CUSTOM+id`.
 */
export function writeDeferredSzoneMoveRaise(
  script: Script,
  condExpr: string,
): { eventExpr: string; rangeExpr: string } {
  const count = script.count("szone_move_raise");
  const flag = script.dialect.flagCode(script.globalFlags(1));
  const eventExpr = count === 0 ? "EVENT_CUSTOM+id" : `EVENT_CUSTOM+id+${count}`;
  const flagop = script.fn("mvflagop", "e,tp,eg,ep,ev,re,r,rp", [
    "local c=e:GetHandler()",
    `if not (${condExpr}) then return end`,
    "if Duel.GetCurrentChain()>0 then",
    `\tc:RegisterFlagEffect(${flag},RESET_EVENT+RESETS_STANDARD+RESET_CHAIN,0,1)`,
    "else",
    `\tDuel.RaiseSingleEvent(c,${eventExpr},e,0,tp,tp,0)`,
    "end",
  ]);
  script.effect([
    "SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS)",
    "SetCode(EVENT_MOVE)",
    "SetProperty(EFFECT_FLAG_DELAY)",
    `SetOperation(${flagop})`,
  ]);
  const raiseop = script.fn("mvraiseop", "e,tp,eg,ep,ev,re,r,rp", [
    "local c=e:GetHandler()",
    `if not (${condExpr}) then return end`,
    `if c:GetFlagEffect(${flag})~=0 then`,
    `\tc:ResetFlagEffect(${flag})`,
    `\tDuel.RaiseSingleEvent(c,${eventExpr},e,0,tp,tp,0)`,
    "end",
  ]);
  script.effect([
    "SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
    "SetCode(EVENT_CHAIN_SOLVED)",
    "SetRange(LOCATION_SZONE)",
    `SetOperation(${raiseop})`,
  ]);
  return { eventExpr, rangeExpr: "LOCATION_SZONE" };
}

/**
 * Registers a duel-wide `s.global_check` listener for card states that ocgcore tracks with flags rather than a
 * direct `Card` method (`FLIPPED_FACE_UP` on `EVENT_FLIP`, `ACTIVATED_EFFECT_IN_MZONE_THIS_TURN` on `EVENT_CHAIN_SOLVED`),
 * returning the Lua expression checking that flag on `card` (`"c"`).
 */
export function writeCardStateGlobalCheck(
  script: Script,
  state: "FLIPPED_FACE_UP" | "ACTIVATED_EFFECT_IN_MZONE_THIS_TURN",
  card = "c",
): string {
  if (script.dialect.engine === "edopro") unwritten("edopro: global check");
  if (state === "FLIPPED_FACE_UP") {
    const entry = script.once("state:FLIPPED_FACE_UP", () => {
      const flag = script.dialect.flagCode(script.globalFlags(1));
      const flipchk = script.fn("flipchk", "e,tp,eg,ep,ev,re,r,rp", [
        "for tc in aux.Next(eg) do",
        `\ttc:RegisterFlagEffect(${flag},${SAME_CARD_RESET},0,1)`,
        "end",
      ]);
      pushGlobalCheckBlock(script, registerGlobalEventEffects(script, ["FLIP"], flipchk));
      return { readExpr: (c: string) => `${c}:GetFlagEffect(${flag})>0` };
    });
    return entry.readExpr(card);
  }

  const entry = script.once("state:ACTIVATED_EFFECT_IN_MZONE_THIS_TURN", () => {
    const flag = script.dialect.flagCode(script.globalFlags(1));
    const actmzchk = script.fn("actmzchk", "e,tp,eg,ep,ev,re,r,rp", [
      "local rc=re:GetHandler()",
      `if rc:IsRelateToEffect(re) and re:IsActiveType(TYPE_MONSTER) and Duel.GetChainInfo(ev,CHAININFO_TRIGGERING_LOCATION)==LOCATION_MZONE and rc:GetFlagEffect(${flag})==0 then`,
      `\trc:RegisterFlagEffect(${flag},${SAME_CARD_RESET}+RESET_PHASE+PHASE_END,0,1)`,
      "end",
    ]);
    pushGlobalCheckBlock(script, registerGlobalEventEffects(script, ["CHAIN_SOLVED"], actmzchk));
    return { readExpr: (c: string) => `${c}:GetFlagEffect(${flag})>0` };
  });
  return entry.readExpr(card);
}
