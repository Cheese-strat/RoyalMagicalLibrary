import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  SelectCardAdvancor,
  SummonPlaceAdvancor,
  type Advancor,
  type OcgcoreNewCardParams,
} from "koishipro-core.js";
import { createGlobalCheckResolver } from "../src/builders/scriptWriters/library/advanced.js";
import { conditions } from "../src/builders/scriptWriters/library/conditions.js";
import { writeEffect } from "../src/builders/scriptWriters/library/effects.js";
import { Script, Unwritten } from "../src/builders/scriptWriters/library/emit.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import type { CardSchema, Condition, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

/**
 * Task 038: what happened earlier to one card ("if this card was banished last turn", "if this card battled", "if this
 * card was activated this turn"), written as a duel-wide check that flags each card it happens to, and read back in
 * koishipro-core.js duels where the condition is false, then true after the event it remembers.
 */

const library = await openLibrary();

// Real card codes from official/ygopro-database/locales/en-US/cards.cdb; their scripts are replaced in each duel
const KOJIKOCY = 1184620; // Lv 4 EARTH Normal, 1500 ATK
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Normal, 2500 ATK
const EFFECT_VEILER = 97268402; // the monster whose effect is tested
const DARK_HOLE = 53129443; // Normal Spell: banishes the tested monster
const TENSU = 10719350; // Continuous Spell: the card activated this turn

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };
const BATTLE = { ATTACK: 1, TO_M2: 2, TO_EP: 3 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface IdleMsg {
  summonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}

const THIS_CARD = { who: "THIS_CARD" } as const;
const DRAW_1: EffectSchema["does"] = [
  { part: 1, level: "EFFECT", optional: false, moves: [{ move: "DRAW", reasons: ["EFFECT"], amount: 1, player: "OWN" }] },
];

const makeSchema = (code: number, kind: "MONSTER" | "SPELL" = "MONSTER"): CardSchema => ({
  code,
  name: "Global Check Test",
  printed:
    kind === "MONSTER"
      ? { kind: "MONSTER", frame: "EFFECT", attribute: "LIGHT", race: "SPELLCASTER" }
      : { kind: "SPELL", subType: "CONTINUOUS" },
  rules: { mustBeProperlySummoned: false, cannotNormalSummon: false },
  source: { readerVersion: "test", scriptHash: "" },
});

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === SZONE || location === REMOVED ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

/** A script of `code` with these effects, each written by the writer as it writes a card's. */
function written(code: number, effects: EffectSchema[], kind: "MONSTER" | "SPELL" = "MONSTER"): string {
  const card = makeSchema(code, kind);
  const script = new Script(code, card.name, YGOPRO_DIALECT);
  for (const effect of effects) writeEffect(script, card, effect, { constants: library.constants });
  const lua = script.render();
  for (const name of constantsIn(lua)) assert.ok(library.constants.has(name), `constant.lua has no ${name}`);
  return lua;
}

const hand = (d: ReturnType<typeof library.wrapper.createDuel>, player = 0) =>
  (d.queryFieldCard({ player, location: HAND, queryFlag: 0x1 }).cards ?? []).filter((c) => c?.code).length;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** A duel of these cards, stepped by `onIdle` at each idle command (0 Life Point damage ends nothing: both have 8000). */
function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: ReturnType<typeof library.wrapper.createDuel>) => Uint8Array | undefined,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) => ("spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++, d) : undefined);
      const fallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("chains" in msg) {
          // A mandatory trigger can't be passed on: it is chosen
          const m = msg as unknown as { chains: { forced: number }[]; prepareResponse(opt: object | null): Uint8Array };
          return m.prepareResponse(m.chains.find((c) => c.forced) ?? null);
        }
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, fallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      return d;
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  scriptErrors = [];
  let fn = exec;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = fn;
    fn = () => library.withScript(Number(code), text, inner);
  }
  const duel = fn();
  return { duel, errors: scriptErrors };
}

const happenedTo = (events: string[], turnsAgo?: number, card?: object): Condition =>
  ({ contains: { group: { happened: { events, ...(turnsAgo ? { turnsAgo } : {}), ...(card ? { card } : {}) } }, card: THIS_CARD } }) as Condition;

// ---- What is written ----

test("what happened to one card is a flag a duel-wide check puts on each card it happens to, read for that card", () => {
  const script = new Script(EFFECT_VEILER, "Written", YGOPRO_DIALECT);
  const ctx = { script, tp: "tp", globalCheck: createGlobalCheckResolver(script) };

  // This turn: one flag that lasts until the End Phase
  assert.equal(conditions([happenedTo(["SUMMON_SUCCESS", "FLIP"])], ctx), "e:GetHandler():GetFlagEffect(id)>0");
  // Last turn: more of the flag that lasts two End Phases than of the one that lasts one
  assert.equal(
    conditions([happenedTo(["REMOVE"], 1, { wasIn: ["SZONE"] })], ctx),
    "e:GetHandler():GetFlagEffect(id+o)>e:GetHandler():GetFlagEffect(id+o*2)",
  );
  // The same check twice is written once
  assert.equal(conditions([happenedTo(["SUMMON_SUCCESS", "FLIP"])], ctx), "e:GetHandler():GetFlagEffect(id)>0");
  // Battled this turn: flagged like any other event, from the attacker and the attack target
  assert.equal(conditions([happenedTo(["BATTLED", "SUMMON_SUCCESS"])], ctx), "e:GetHandler():GetFlagEffect(id+o*3)>0");

  const lua = script.render();
  assert.match(lua, /tc:RegisterFlagEffect\(id,RESET_EVENT\+RESETS_STANDARD\+RESET_OVERLAY\+RESET_MSCHANGE\+RESET_PHASE\+PHASE_END,0,1\)/);
  assert.match(lua, /if s\.chkfilter\(tc\) then/);
  assert.match(lua, /tc:RegisterFlagEffect\(id\+o,RESET_EVENT\+RESETS_STANDARD\+RESET_OVERLAY\+RESET_MSCHANGE\+RESET_PHASE\+PHASE_END,0,2\)/);
  assert.match(lua, /tc:RegisterFlagEffect\(id\+o\*2,RESET_EVENT\+RESETS_STANDARD\+RESET_OVERLAY\+RESET_MSCHANGE\+RESET_PHASE\+PHASE_END,0,1\)/);
  assert.match(lua, /return c:IsPreviousLocation\(LOCATION_SZONE\)/);
  assert.equal(lua.match(/EVENT_FLIP/g)?.length, 1, "one listener for each event");
  // EVENT_BATTLED gives no eg: its listener hands the check the monsters that battled
  assert.match(lua, /SetCode\(EVENT_BATTLED\)\n\t*e\d+:SetOperation\(s\.battledchk\)/);
  assert.match(lua, /local g=Group\.FromCards\(Duel\.GetAttacker\(\)\)\n\tlocal at=Duel\.GetAttackTarget\(\)\n\tif at then g:AddCard\(at\) end\n\ts\.chk\d*\(e,tp,g,ep,ev,re,r,rp\)/);
  for (const name of constantsIn(lua)) assert.ok(library.constants.has(name), `constant.lua has no ${name}`);
});

test("what can't be read from a card as it happens stops the card", () => {
  const script = new Script(EFFECT_VEILER, "Unwritten", YGOPRO_DIALECT);
  const ctx = { script, tp: "tp", globalCheck: createGlobalCheckResolver(script) };
  // Whose a card is can't be told when it is flagged for no one player
  assert.throws(() => conditions([happenedTo(["REMOVE"], 0, { controller: "OWN" })], ctx), Unwritten);
});

// ---- Duels ----

test("duel: 'if this card was Normal Summoned this turn' holds only for the copy Summoned, and only that turn", () => {
  const lua = written(EFFECT_VEILER, [
    {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      speed: 1,
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      requires: [happenedTo(["SUMMON_SUCCESS"])],
      does: DRAW_1,
    },
  ]);
  const seen: { placed: boolean; summoned: boolean }[] = [];
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: lua },
    [makeCard(EFFECT_VEILER, MZONE, 0), makeCard(EFFECT_VEILER, HAND, 0)],
    [],
    (idle, step) => {
      const can = (seq: number) => idle.activatableCards.some((c) => c.code === EFFECT_VEILER && c.location === MZONE && c.sequence === seq);
      if (step === 0) {
        seen.push({ placed: can(0), summoned: false });
        const veiler = idle.summonableCards.find((c) => c.code === EFFECT_VEILER)!;
        return idle.prepareResponse(IDLE.SUMMON, veiler);
      }
      if (step === 1) {
        const summoned = idle.activatableCards.find((c) => c.code === EFFECT_VEILER && c.sequence !== 0);
        seen.push({ placed: can(0), summoned: Boolean(summoned) });
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 2) return idle.prepareResponse(IDLE.TO_EP); // the opponent's turn
      if (step === 3) {
        seen.push({ placed: can(0), summoned: idle.activatableCards.some((c) => c.code === EFFECT_VEILER) });
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(seen, [
      { placed: false, summoned: false }, // nothing Summoned yet
      { placed: false, summoned: true }, // only the copy Normal Summoned
      { placed: false, summoned: false }, // the turn after, neither
    ]);
  } finally {
    duel.endDuel();
  }
});

test("duel: 'during the Standby Phase of the next turn after this card was banished' draws for the copy banished last turn", () => {
  const monster = written(EFFECT_VEILER, [
    {
      kind: "TRIGGER",
      fromProcedure: false,
      inSummons: false,
      mandatory: true,
      speed: 1,
      event: "PHASE_STANDBY",
      eventOf: "ANY",
      from: ["REMOVED"],
      targets: false,
      offered: { own: [], opponent: [] },
      requires: [happenedTo(["REMOVE"], 1)],
      does: DRAW_1,
    },
  ]);
  // Dark Hole's script here: banish 1 monster from your hand
  const s = new Script(DARK_HOLE, "Banish From Hand", YGOPRO_DIALECT);
  s.effect([
    "SetCategory(CATEGORY_REMOVE)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", ["if chk==0 then return Duel.IsExistingMatchingCard(Card.IsAbleToRemove,tp,LOCATION_HAND,0,1,e:GetHandler()) end"])})`,
    `SetOperation(${s.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local g=Duel.SelectMatchingCard(tp,Card.IsAbleToRemove,tp,LOCATION_HAND,0,1,1,nil)",
      "Duel.Remove(g,POS_FACEUP,REASON_EFFECT)",
    ])})`,
  ]);
  const hands: number[] = [];
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: monster, [DARK_HOLE]: s.render() },
    // One copy is banished from the start, by no event: it never draws
    [makeCard(EFFECT_VEILER, REMOVED, 0), makeCard(EFFECT_VEILER, HAND, 0), makeCard(DARK_HOLE, HAND, 1)],
    [SelectCardAdvancor({ code: EFFECT_VEILER })],
    (idle, step, d) => {
      if (step === 0) {
        hands.push(hand(d)); // turn 1: the Veiler and Dark Hole, after a Standby Phase with nothing banished last turn
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === DARK_HOLE)!);
      }
      if (step === 1) {
        hands.push(hand(d)); // banished this turn: no draw yet
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 2) {
        hands.push(hand(d)); // turn 2's Standby Phase: banished last turn, so it drew 1
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 3) {
        hands.push(hand(d)); // turn 3's: banished 2 turns ago, no draw
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(hands, [2, 0, 1, 1]);
  } finally {
    duel.endDuel();
  }
});

test("duel: 'at the end of the Battle Phase, if this card battled' draws for the monster that attacked directly, not the other", () => {
  const lua = written(EFFECT_VEILER, [
    {
      kind: "TRIGGER",
      fromProcedure: false,
      inSummons: false,
      mandatory: true,
      speed: 1,
      event: "PHASE_BATTLE",
      eventOf: "ANY",
      from: ["MZONE"],
      // The end of the Battle Phase comes round again after each chain: once per turn, as Aratama's End Phase return
      limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
      targets: false,
      offered: { own: [], opponent: [] },
      requires: [happenedTo(["BATTLED"])],
      does: DRAW_1,
    },
  ]);
  let attacked = 0;
  const battle: Advancor = (msg) => {
    if (!("attackableCards" in msg)) return undefined;
    const m = msg as unknown as { attackableCards: IdleCard[]; prepareResponse(t: number, opt?: IdleCard): Uint8Array };
    const veiler = m.attackableCards.find((c) => c.code === EFFECT_VEILER && c.sequence === 0);
    if (!attacked && veiler) {
      attacked++;
      return m.prepareResponse(BATTLE.ATTACK, veiler);
    }
    return m.prepareResponse(BATTLE.TO_EP);
  };
  const hands: number[] = [];
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: lua },
    [makeCard(EFFECT_VEILER, MZONE, 0), makeCard(EFFECT_VEILER, MZONE, 1)],
    [battle],
    (idle, step, d) => {
      if (step === 0) return idle.prepareResponse(IDLE.TO_EP); // turn 1 has no Battle Phase
      if (step === 1) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 2) {
        hands.push(hand(d));
        return idle.prepareResponse(IDLE.TO_BP);
      }
      hands.push(hand(d));
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(attacked, 1);
    assert.deepEqual(hands, [0, 1], "only the monster that battled drew");
  } finally {
    duel.endDuel();
  }
});

test("duel: 'if a monster battled this turn' (a count, as Vanquish Soul Rocks') holds after an attack, not before", () => {
  const lua = written(EFFECT_VEILER, [
    {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      speed: 1,
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      requires: [{ atLeast: 1, of: { cards: { happened: { events: ["BATTLED"] } } } } as Condition],
      does: DRAW_1,
    },
  ]);
  assert.match(lua, /s\.battledchk/);
  const battle: Advancor = (msg) => {
    if (!("attackableCards" in msg)) return undefined;
    const m = msg as unknown as { attackableCards: IdleCard[]; prepareResponse(t: number, opt?: IdleCard): Uint8Array };
    const koji = m.attackableCards.find((c) => c.code === KOJIKOCY);
    return koji ? m.prepareResponse(BATTLE.ATTACK, koji) : m.prepareResponse(BATTLE.TO_M2);
  };
  const seen: boolean[] = [];
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: lua },
    [makeCard(EFFECT_VEILER, MZONE, 0), makeCard(KOJIKOCY, MZONE, 1)],
    [battle],
    (idle, step) => {
      if (step < 2) return idle.prepareResponse(IDLE.TO_EP);
      seen.push(idle.activatableCards.some((c) => c.code === EFFECT_VEILER));
      return step === 2 ? idle.prepareResponse(IDLE.TO_BP) : undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(seen, [false, true], "Main Phase 1, then Main Phase 2 after Kojikocy attacked directly");
  } finally {
    duel.endDuel();
  }
});

test("duel: EVENT_BATTLED gives no event cards, which is why its listener is given the attacker and attack target", () => {
  const s = new Script(EFFECT_VEILER, "Battled Event Cards", YGOPRO_DIALECT);
  const op = s.fn("chk", "e,tp,eg,ep,ev,re,r,rp", ["Duel.Draw(0,eg and 1 or 2,REASON_EFFECT)"]);
  s.setup.push(
    "local ge=Effect.CreateEffect(c)",
    "ge:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)",
    "ge:SetCode(EVENT_BATTLED)",
    `ge:SetOperation(${op})`,
    "Duel.RegisterEffect(ge,0)",
  );
  const battle: Advancor = (msg) => {
    if (!("attackableCards" in msg)) return undefined;
    const m = msg as unknown as { attackableCards: IdleCard[]; prepareResponse(t: number, opt?: IdleCard): Uint8Array };
    const skull = m.attackableCards.find((c) => c.code === SUMMONED_SKULL);
    return skull ? m.prepareResponse(BATTLE.ATTACK, skull) : m.prepareResponse(BATTLE.TO_EP);
  };
  let drawn = -1;
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: s.render() },
    [makeCard(EFFECT_VEILER, HAND, 0), makeCard(SUMMONED_SKULL, MZONE, 0), makeCard(KOJIKOCY, MZONE, 0, 1)],
    [battle, SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step, d) => {
      if (step < 2) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 2) return idle.prepareResponse(IDLE.TO_BP);
      drawn = hand(d) - 1; // the Veiler that holds the script stays in hand
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(duel.queryFieldCard({ player: 1, location: MZONE, queryFlag: 0x1 }).cards?.filter((c) => c?.code).length, 0);
    assert.equal(drawn, 2, "eg was nil");
  } finally {
    duel.endDuel();
  }
});

test("duel: 'if this card was activated this turn' holds for the copy activated, not one already face-up", () => {
  const lua = written(
    TENSU,
    [
      {
        kind: "ACTIVATE",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        speed: 1,
        event: "FREE_CHAIN",
        targets: false,
        offered: { own: [], opponent: [] },
      },
      {
        kind: "IGNITION",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        speed: 1,
        from: ["SZONE"],
        targets: false,
        offered: { own: [], opponent: [] },
        requires: [{ is: { cards: THIS_CARD, filter: { states: ["ACTIVATED_THIS_TURN"] } } }],
        does: DRAW_1,
      },
    ] as EffectSchema[],
    "SPELL",
  );
  assert.match(lua, /EVENT_CHAINING/);
  const seen: { faceUp: boolean; activated: boolean }[] = [];
  const { duel, errors } = runDuel(
    { [TENSU]: lua },
    [makeCard(TENSU, SZONE, 0), makeCard(TENSU, HAND, 0)],
    [],
    (idle, step) => {
      const ignition = (inSzone: (c: IdleCard) => boolean) =>
        idle.activatableCards.some((c) => c.code === TENSU && c.location === SZONE && inSzone(c));
      if (step === 0) {
        seen.push({ faceUp: ignition((c) => c.sequence === 0), activated: false });
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === TENSU && c.location === HAND)!);
      }
      if (step === 1) {
        seen.push({ faceUp: ignition((c) => c.sequence === 0), activated: ignition((c) => c.sequence !== 0) });
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(seen, [
      { faceUp: false, activated: false },
      { faceUp: false, activated: true },
    ]);
  } finally {
    duel.endDuel();
  }
});

test("duel: chain-solving deferral AUTO effect with a happened global check draws only after the event", () => {
  const monster = written(EFFECT_VEILER, [
    {
      kind: "AUTO",
      fromProcedure: false,
      inSummons: false,
      mandatory: true,
      speed: 1,
      event: "SPSUMMON_SUCCESS",
      eventOf: "ANY",
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      requires: [{ atLeast: 1, of: { cards: { happened: { events: ["SUMMON_SUCCESS"] } } } } as Condition],
      does: DRAW_1,
    },
  ]);
  assert.match(monster, /s\.dfregcon/);
  assert.match(monster, /EVENT_CHAIN_SOLVED/);
  assert.match(monster, /Duel\.GetFlagEffect\(tp,id\)>=1/);

  // Dark Hole's script here: Special Summon 1 monster from your GY while a chain is solving
  const s = new Script(DARK_HOLE, "Special Summon From GY", YGOPRO_DIALECT);
  s.effect([
    "SetCategory(CATEGORY_SPECIAL_SUMMON)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and Duel.IsExistingMatchingCard(Card.IsCanBeSpecialSummoned,tp,LOCATION_GRAVE,0,1,nil,e,0,tp,false,false) end",
    ])})`,
    `SetOperation(${s.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "if Duel.GetLocationCount(tp,LOCATION_MZONE)<=0 then return end",
      "local g=Duel.SelectMatchingCard(tp,Card.IsCanBeSpecialSummoned,tp,LOCATION_GRAVE,0,1,1,nil,e,0,tp,false,false)",
      "if #g>0 then Duel.SpecialSummon(g,0,tp,tp,false,false,POS_FACEUP) end",
    ])})`,
  ]);

  const hands: number[] = [];
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: monster, [DARK_HOLE]: s.render() },
    [
      makeCard(EFFECT_VEILER, MZONE, 0),
      makeCard(KOJIKOCY, HAND, 0),
      makeCard(DARK_HOLE, HAND, 1),
      makeCard(DARK_HOLE, HAND, 2),
      makeCard(KOJIKOCY, GRAVE, 0),
      makeCard(KOJIKOCY, GRAVE, 1),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY }, { code: KOJIKOCY })],
    (idle, step, d) => {
      if (step === 0) {
        hands.push(hand(d)); // 3: Kojikocy + 2 Spells; nothing Normal Summoned yet
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === DARK_HOLE)!);
      }
      if (step === 1) {
        hands.push(hand(d)); // 2: no draw after first Special Summon during chain resolution
        return idle.prepareResponse(IDLE.SUMMON, idle.summonableCards.find((c) => c.code === KOJIKOCY)!);
      }
      if (step === 2) {
        hands.push(hand(d)); // 1: 1 Spell left, a monster has now been Normal Summoned this turn
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === DARK_HOLE)!);
      }
      if (step === 3) {
        hands.push(hand(d)); // 1: 0 Spells left + 1 card drawn on EVENT_CHAIN_SOLVED
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(hands, [3, 2, 1, 1]);
  } finally {
    duel.endDuel();
  }
});
