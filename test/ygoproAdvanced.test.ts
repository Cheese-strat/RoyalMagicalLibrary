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
import {
  type GlobalCheckSpec,
  type ModeBranch,
  createGlobalCheckResolver,
  writeAutoEffect,
  writeGlobalCheck,
  writeGraveAlreadyCheck,
  writeMaterialCheck,
  writeMergedEvent,
  writeModesTargetAndOp,
  flagLimit,
  writeReset,
  writeTempBanish,
} from "../src/builders/scriptWriters/library/advanced.js";
import { writeEffect } from "../src/builders/scriptWriters/library/effects.js";
import { indent, Script, Unwritten } from "../src/builders/scriptWriters/library/emit.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

// Real card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Normal
const CYBER_COMMANDER = 6400512; // Lv 2 DARK Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Normal
const EFFECT_VEILER = 97268402; // Lv 1 LIGHT Effect Tuner
const CYBER_DRAGON = 70095154; // Lv 5 LIGHT Effect (official SPSUMMON_PROC)
const GACHI_GACHI = 10002346; // Rank 2 EARTH Xyz
const SALAMANGREAT_BALELYNX = 14812471; // Link-1 FIRE Cyberse Salamangreat (0x119)
const SALAMANGREAT_GAZELLE = 26889158; // Lv 3 FIRE Cyberse Salamangreat (0x119)
const CHAOS_ANGEL = 22850702; // Lv 10 DARK Synchro Effect
const ROTA = 32807846; // Normal Spell
const DARK_HOLE = 53129443; // Normal Spell
const MONSTER_REBORN = 83764718; // Normal Spell
const TENSU = 10719350; // Continuous Spell

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, SSET: 4, ACTIVATE: 5, TO_EP: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface IdleMsg {
  player: number;
  summonableCards: IdleCard[];
  spSummonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}

const makeSchema = (code: number, name: string, kind: "MONSTER" | "SPELL" = "MONSTER", subType: "NORMAL" | "CONTINUOUS" | "EQUIP" = "NORMAL"): CardSchema => ({
  code,
  name,
  printed:
    kind === "MONSTER"
      ? { kind: "MONSTER", frame: "EFFECT", attribute: "LIGHT", race: "SPELLCASTER" }
      : { kind: "SPELL", subType },
  rules: { mustBeProperlySummoned: false, cannotNormalSummon: false },
  source: { readerVersion: "test", scriptHash: "" },
});

function assertValidConstants(text: string, label: string) {
  for (const name of constantsIn(text)) {
    assert.ok(library.constants.has(name), `${label}: constant.lua missing ${name}`);
  }
}

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === SZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const fieldCards = (d: ReturnType<typeof runDuel>["duel"], location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: ReturnType<typeof library.wrapper.createDuel>) => Uint8Array | undefined,
  opts?: { deckCount?: number },
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      const deckN = opts?.deckCount ?? 10;
      for (let i = 0; i < deckN; i++) {
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) =>
        "spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++, d) : undefined;
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) {
          return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        }
        if ("chains" in msg) {
          return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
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
  const d = fn();
  return { duel: d, errors: scriptErrors };
}

// ---- Unit & Constant Verification Tests ----

test("writeReset maps all reset masks, multi-turn times, OWN_NEXT_TURN_END, and rejects unknown tokens", () => {
  assert.deepEqual(writeReset(undefined, undefined, { onCard: true }), {});
  assert.deepEqual(writeReset([], undefined, { onCard: true }), {});

  assert.equal(writeReset(["LEAVES_FIELD_OR_FLIPS"], undefined, { onCard: true }).expr, "RESET_EVENT+RESETS_STANDARD");
  assert.equal(
    writeReset(["LEAVES_FIELD"], undefined, { onCard: true }).expr,
    "RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET",
  );
  assert.equal(
    writeReset(["LEAVES_FIELD_EXCEPT_TO_FIELD"], undefined, { onCard: true }).expr,
    "RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD",
  );
  assert.equal(writeReset(["RESETS_REDIRECT"], undefined, { onCard: true }).expr, "RESET_EVENT+RESETS_REDIRECT");
  assert.equal(
    writeReset(["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE", "END_PHASE"], undefined, { onCard: true }).expr,
    "RESET_EVENT+RESETS_STANDARD+RESET_DISABLE+RESET_PHASE+PHASE_END",
  );
  assert.equal(writeReset(["CHAIN_END"], undefined, { onCard: false }).expr, "RESET_CHAIN");

  const twoTurns = writeReset(["END_PHASE", "RESET_OPPO_TURN"], 2, { onCard: false });
  assert.equal(twoTurns.expr, "RESET_PHASE+PHASE_END+RESET_OPPO_TURN");
  assert.deepEqual(twoTurns.lines?.("e1"), ["e1:SetReset(RESET_PHASE+PHASE_END+RESET_OPPO_TURN,2)"]);

  const ownNext = writeReset(["OWN_NEXT_TURN_END"], undefined, { onCard: false, tp: "tp" });
  assert.equal(ownNext.expr, undefined);
  assert.deepEqual(ownNext.lines?.("e1"), [
    "if Duel.GetTurnPlayer()==tp then",
    "\te1:SetReset(RESET_PHASE+PHASE_END+RESET_SELF_TURN,2)",
    "else",
    "\te1:SetReset(RESET_PHASE+PHASE_END+RESET_SELF_TURN,1)",
    "end",
  ]);

  assert.throws(() => writeReset(["NEXT_OWN_BATTLE_PHASE"], undefined, { onCard: false }), Unwritten);
});

test("AUTO effects compile DESTROY_SUBSTITUTE, CHAIN_LIMIT SUMMON, and EVENT_CHAIN_SOLVING with valid constants", () => {
  // 1. EFFECT_DESTROY_SUBSTITUTE (Union equip saving battle destruction)
  const subScript = new Script(11678191, "Roll Out Substitute", YGOPRO_DIALECT);
  const subCard = makeSchema(11678191, "Roll Out Substitute", "SPELL", "EQUIP");
  const subEffect: EffectSchema = {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "DESTROY_SUBSTITUTE",
    targets: false,
    offered: { own: [], opponent: [] },
    requires: [{ reasons: ["BATTLE"] }],
  };
  writeEffect(subScript, subCard, subEffect);
  const subLua = subScript.render();
  assertValidConstants(subLua, "DESTROY_SUBSTITUTE");
  assert.match(subLua, /SetCode\(EFFECT_DESTROY_SUBSTITUTE\)/);
  assert.match(subLua, /EFFECT_FLAG_IGNORE_IMMUNE/);
  assert.match(subLua, /r&REASON_BATTLE~=0/);

  // 2. CHAIN_LIMIT until: ["SUMMON"] (Past Lull / Meteor pattern)
  const clScript = new Script(93172951, "Meteor Auto ChainLimit", YGOPRO_DIALECT);
  const clCard = makeSchema(93172951, "Meteor Auto ChainLimit");
  const clEffect: EffectSchema = {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "SUMMON_SUCCESS",
    eventOf: "ANY",
    from: ["MZONE"],
    targets: false,
    offered: { own: [], opponent: [] },
    requires: [{ eventCards: { count: 1, card: { summonedBy: ["ADVANCE"], summonedByPlayer: "OWN" } } }],
    does: [
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [{ move: "CHAIN_LIMIT", reasons: ["EFFECT"], canRespond: "YOU", until: ["SUMMON"] }],
      },
    ],
  };
  writeEffect(clScript, clCard, clEffect);
  const clLua = clScript.render();
  assertValidConstants(clLua, "CHAIN_LIMIT SUMMON");
  assert.match(clLua, /Duel\.GetCurrentChain\(\)==0/);
  assert.match(clLua, /Duel\.SetChainLimitTillChainEnd/);
  assert.match(clLua, /EVENT_CHAIN_END/);
  assert.match(clLua, /EVENT_BREAK_EFFECT/);

  // 3. EVENT_CHAIN_SOLVING negation (Nervedo pattern with previous chain link + OPT flag)
  const negScript = new Script(17473466, "Nervedo Solving Negate", YGOPRO_DIALECT);
  const negCard = makeSchema(17473466, "Nervedo Solving Negate");
  const negEffect: EffectSchema = {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "CHAIN_SOLVING",
    eventOf: "ANY",
    from: ["PZONE"],
    limit: { count: 1, per: "TURN", shared: "NAME", counter: 0, oath: false },
    targets: false,
    offered: { own: [], opponent: [] },
    requires: [
      { chainLink: { types: ["MONSTER"], activated: true } },
      { player: { which: "REASON", is: "OPPONENT" } },
      { chainLink: { link: "PREVIOUS", types: ["MONSTER"], activated: true } },
    ],
    does: [
      { part: 1, level: "EFFECT", optional: true, moves: [{ move: "NEGATE_EFFECT", reasons: ["EFFECT"], pick: "CHAIN_LINK" }] },
      {
        part: 2,
        link: "THEN",
        level: "SUBSEQUENT",
        optional: false,
        moves: [{ move: "DESTROY", reasons: ["EFFECT", "DESTROY"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }],
      },
    ],
  };
  writeEffect(negScript, negCard, negEffect);
  const negLua = negScript.render();
  assertValidConstants(negLua, "EVENT_CHAIN_SOLVING");
  assert.match(negLua, /SetCode\(EVENT_CHAIN_SOLVING\)/);
  assert.match(negLua, /Duel\.IsChainDisablable\(ev\) and not Duel\.IsChainDisabled\(ev\)/);
  assert.match(negLua, /if ev<2 then return false end/);
  assert.match(negLua, /if Duel\.NegateEffect\(ev\) then/);
  assert.match(negLua, /Duel\.BreakEffect\(\)/);
  // Outside a chain this card relates to no effect: it is destroyed as it is, as c17473466.lua does
  assert.match(negLua, /\tDuel\.Destroy\(e:GetHandler\(\),REASON_EFFECT\)/);
  assert.doesNotMatch(negLua, /IsRelateToEffect/);
});

test("writeModesTargetAndOp RESOLUTION and ACTIVATION modes, writeGlobalCheck, writeMaterialCheck COUNT_OR_MASK, writeMergedEvent, writeGraveAlreadyCheck, writeMemoryMove, and handshake", () => {
  // Modes RESOLUTION and ACTIVATION
  const modeScript = new Script(97556336, "Modes Resolution", YGOPRO_DIALECT);
  const resBranches: ModeBranch[] = [
    {
      mode: 1,
      descExpr: modeScript.stringId(),
      legalExpr: "Duel.IsPlayerCanDraw(tp,1)",
      limitCounter: 0,
      tgLines: ["Duel.SetOperationInfo(0,CATEGORY_DRAW,nil,0,tp,1)"],
      opLines: ["Duel.Draw(tp,1,REASON_EFFECT)"],
    },
    {
      mode: 2,
      descExpr: modeScript.stringId(),
      legalExpr: "Duel.GetLP(tp)<8000",
      tgLines: [],
      opLines: ["Duel.Recover(tp,500,REASON_EFFECT)"],
    },
  ];
  const resPair = writeModesTargetAndOp(modeScript, "RESOLUTION", resBranches);
  const actPair = writeModesTargetAndOp(modeScript, "ACTIVATION", resBranches);
  const modeLua = modeScript.render();
  assertValidConstants(modeLua, "writeModesTargetAndOp");
  assert.doesNotMatch(modeLua, /Duel\.SelectOption/);
  assert.match(modeLua, /aux\.SelectFromOptions\(tp/);
  assert.match(modeLua, /e:SetLabel\(op\)/);
  assert.ok(resPair.targetFn && resPair.opFn && actPair.targetFn && actPair.opFn);

  // GlobalCheck variants + ACTIVITY_BATTLE_PHASE rejection
  const gcScript = new Script(93039339, "Global Checks", YGOPRO_DIALECT);
  const typhonSpec: GlobalCheckSpec = {
    kind: "happened",
    idOffset: 0,
    events: ["SPSUMMON_SUCCESS"],
    countThreshold: 2,
    turnsAgo: 1,
  };
  const typhonRead = writeGlobalCheck(gcScript, typhonSpec);
  const ctRead = writeGlobalCheck(gcScript, {
    kind: "cardTypes",
    events: ["RELEASE"],
    resetOnDraw: true,
  });
  const actRead = writeGlobalCheck(gcScript, {
    kind: "activations",
    idOffset: 2,
    types: ["MONSTER"],
    filterCardExpr: "rc:IsSetCard(0x1bf)",
  });
  const actCounterRead = writeGlobalCheck(gcScript, {
    kind: "activityCounter",
    activity: "CHAIN",
    filterFn: "aux.FALSE",
  });
  assert.throws(
    () => writeGlobalCheck(gcScript, { kind: "activityCounter", activity: "BATTLE_PHASE", filterFn: "aux.FALSE" }),
    Unwritten,
  );
  const gcLua = gcScript.render();
  assertValidConstants(gcLua, "writeGlobalCheck");
  assert.match(gcLua, /if not s\.global_check then/);
  assert.match(gcLua, /EVENT_PHASE_START\+PHASE_DRAW/);
  assert.match(gcLua, /Duel\.AddCustomActivityCounter\(id,ACTIVITY_CHAIN,aux\.FALSE\)/);
  // "Last turn": each player's count kept by turn number, read for exactly the turn before
  assert.equal(typhonRead.readExpr("tp"), "(s[0][(Duel.GetTurnCount()-1)*2+(tp)] or 0)>=2");
  assert.match(gcLua, /s\[0\]=\{\}/);
  assert.match(gcLua, /local t=Duel\.GetTurnCount\(\)/);
  assert.match(gcLua, /s\[0\]\[t\*2\+p\]=\(s\[0\]\[t\*2\+p\] or 0\)\+1/);
  assert.equal(ctRead.readExpr("tp"), "s[1]");
  assert.equal(actRead.readExpr("tp"), "Duel.GetFlagEffect(tp,id+o*2)");
  assert.equal(actCounterRead.readExpr("tp"), "Duel.GetCustomActivityCount(id,tp,ACTIVITY_CHAIN)");

  // MaterialCheck COUNT_OR_MASK + MergedEvent + GraveAlreadyCheck
  const mcScript = new Script(6547248, "Material & Merged & Grave", YGOPRO_DIALECT);
  mcScript.effect(["SetType(EFFECT_TYPE_SINGLE+EFFECT_TYPE_TRIGGER_O)", "SetCode(EVENT_SPSUMMON_SUCCESS)"]);
  const mcRes = writeMaterialCheck(mcScript, {
    targetEffectVar: "e1",
    mode: "COUNT_OR_MASK",
    filterFn: "Card.IsNotTuner",
  });
  assert.equal(mcRes.labelOwnerVar, "e1");
  const code1 = writeMergedEvent(mcScript, { events: ["SUMMON_SUCCESS", "MSET"], perCard: true });
  const code2 = writeMergedEvent(mcScript, { events: ["TO_GRAVE"], perCard: false });
  assert.equal(code1, "custom_code");
  assert.equal(code2, "EVENT_CUSTOM+id");
  const ga1 = writeGraveAlreadyCheck(mcScript);
  const ga2 = writeGraveAlreadyCheck(mcScript);
  assert.equal(ga1, ga2); // Cached per script

  const mcLua = mcScript.render();
  assertValidConstants(mcLua, "writeMaterialCheck/Merged/Grave");
  assert.match(mcLua, /e2:SetLabelObject\(e1\)/);
  assert.match(mcLua, /aux\.RegisterMergedDelayedEvent_ToSingleCard\(c,id,\{EVENT_SUMMON_SUCCESS,EVENT_MSET\}\)/);
  assert.match(mcLua, /aux\.RegisterMergedDelayedEvent\(c,id,EVENT_TO_GRAVE\)/);
  assert.match(mcLua, /aux\.AddThisCardInGraveAlreadyCheck\(c\)/);

  // aux.RegisterMergedDelayedEvent takes one event code: several events are registered one by one
  const mergedScript = new Script(96029570, "Merged Several", YGOPRO_DIALECT);
  assert.equal(writeMergedEvent(mergedScript, { events: ["SUMMON_SUCCESS", "SPSUMMON_SUCCESS"], perCard: false }), "EVENT_CUSTOM+id");
  const mergedLua = mergedScript.render();
  assert.match(mergedLua, /aux\.RegisterMergedDelayedEvent\(c,id,EVENT_SUMMON_SUCCESS\)\n\taux\.RegisterMergedDelayedEvent\(c,id,EVENT_SPSUMMON_SUCCESS\)/);
  assert.doesNotMatch(mergedLua, /RegisterMergedDelayedEvent\(c,id,\{/);
});

// ---- Mandatory 6 Live koishipro-core.js Mini-Duels ----

test("duel 1: EFFECT_DESTROY_REPLACE single-card (DETACH) and field-wide (SetValue repval BANISH) save from Dark Hole", () => {
  // Part A: Single-card DETACH replacement on Gachi Gachi Gantetsu (10002346)
  const gachiScript = new Script(GACHI_GACHI, "Gachi Test Replace", YGOPRO_DIALECT);
  gachiScript.setup.push("aux.AddXyzProcedure(c,nil,2,2)", "c:EnableReviveLimit()");
  // moves.ts doesn't write DETACH as an effect's move yet (task 040), so this part gives advanced.ts the line it would,
  // with the move's reasons: the replacement around it is what is tested here
  const detach = (move: Move) => {
    assert.deepEqual([move.move, move.reasons], ["DETACH", ["EFFECT", "REPLACE"]]);
    return ["e:GetHandler():RemoveOverlayCard(tp,1,1,REASON_EFFECT+REASON_REPLACE)"];
  };
  writeAutoEffect(gachiScript, makeSchema(GACHI_GACHI, "Gachi Test Replace"), {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "DESTROY_REPLACE",
    eventOf: "SELF",
    from: ["MZONE"],
    replaces: { card: { reasons: ["BATTLE", "EFFECT"] }, count: { min: 1, max: 1 } },
    targets: false,
    offered: { own: [], opponent: [] },
    does: [{ part: 1, level: "EFFECT", optional: false, moves: [{ move: "DETACH", amount: 1, reasons: ["EFFECT", "REPLACE"] }] }],
  }, { renderMove: detach, globalCheck: createGlobalCheckResolver(gachiScript) });
  const gachiLua = gachiScript.render();
  assertValidConstants(gachiLua, "Duel 1 Gachi");

  let ynCount = 0;
  const acceptOnceYn: Advancor = (msg) => {
    if ("desc" in msg && "code" in msg && "prepareResponse" in msg) {
      ynCount += 1;
      return (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(ynCount === 1);
    }
    return undefined;
  };

  const singleDuel = runDuel(
    { [GACHI_GACHI]: gachiLua },
    [
      makeCard(CYBER_COMMANDER, MZONE, 0, 0),
      makeCard(CYBER_COMMANDER, MZONE, 1, 0),
      makeCard(GACHI_GACHI, EXTRA, 0, 0),
      makeCard(DARK_HOLE, HAND, 0, 0),
      makeCard(DARK_HOLE, HAND, 1, 0),
    ],
    [acceptOnceYn, SelectCardAdvancor({ code: CYBER_COMMANDER }, { code: CYBER_COMMANDER }, { code: CYBER_COMMANDER })],
    (idle, step, _d) => {
      if (step === 0) return idle.prepareResponse(IDLE.SPSUMMON, at(idle.spSummonableCards, GACHI_GACHI)!);
      if (step === 1 || step === 2) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, DARK_HOLE)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(singleDuel.errors, []);
    // After 1st Dark Hole (accepted replace -> detached 1 -> survived) + 2nd Dark Hole (declined -> destroyed)
    assert.equal(ynCount, 2, "SelectEffectYesNo should prompt on both Dark Holes");
    assert.equal(fieldCards(singleDuel.duel, GRAVE, 0).some((c) => c.code === GACHI_GACHI), true);
  } finally {
    singleDuel.duel.endDuel();
  }

  // Part B: Field-wide replacement on Salamangreat Balelynx (14812471) in GY saving Salamangreat Gazelle (26889158),
  // written as a card's is: its move's reasons are RML's (EFFECT, REPLACE)
  const baleScript = new Script(SALAMANGREAT_BALELYNX, "Balelynx Test Field Replace", YGOPRO_DIALECT);
  writeEffect(baleScript, makeSchema(SALAMANGREAT_BALELYNX, "Balelynx Test Field Replace"), {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "DESTROY_REPLACE",
    eventOf: "ANY",
    from: ["GRAVE"],
    limit: { count: 1, per: "TURN", shared: "NAME", counter: 1, oath: false },
    replaces: {
      card: {
        archetypes: [0x119],
        places: ["ONFIELD"],
        controller: "OWN",
        reasons: ["BATTLE", "EFFECT"],
        states: ["FACEUP"],
      },
      count: { min: 1, max: 1 },
    },
    targets: false,
    offered: { own: [], opponent: [] },
    does: [
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [{ move: "BANISH", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", reasons: ["EFFECT", "REPLACE"] }],
      },
    ],
  });
  const baleLua = baleScript.render();
  assertValidConstants(baleLua, "Duel 1 Balelynx");
  assert.match(baleLua, /SetValue\(s\.repval\)/);
  assert.match(baleLua, /Duel\.Remove\(e:GetHandler\(\),POS_FACEUP,REASON_EFFECT\+REASON_REPLACE\)/);

  const acceptAllYn: Advancor = (msg) =>
    "desc" in msg && "code" in msg && "prepareResponse" in msg
      ? (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(true)
      : undefined;

  const fieldDuel = runDuel(
    { [SALAMANGREAT_BALELYNX]: baleLua },
    [
      makeCard(SALAMANGREAT_BALELYNX, GRAVE, 0, 0),
      makeCard(SALAMANGREAT_GAZELLE, MZONE, 0, 0),
      makeCard(DARK_HOLE, HAND, 0, 0),
    ],
    [acceptAllYn],
    (idle, step) =>
      step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, DARK_HOLE)!) : undefined,
  );
  try {
    assert.deepEqual(fieldDuel.errors, []);
    assert.equal(
      fieldCards(fieldDuel.duel, MZONE, 0).some((c) => c.code === SALAMANGREAT_GAZELLE),
      true,
      "Gazelle must survive Dark Hole via Balelynx SetValue(repval)",
    );
    assert.equal(
      fieldCards(fieldDuel.duel, REMOVED, 0).some((c) => c.code === SALAMANGREAT_BALELYNX),
      true,
      "Balelynx must be banished as replacement",
    );
  } finally {
    fieldDuel.duel.endDuel();
  }
});

test("duel 2: ACTIVATION aux.SelectFromOptions + per-mode HOPT via e:IsCostChecked() locks Mode 1 and forces Mode 2", () => {
  const modeScript = new Script(EFFECT_VEILER, "Veiler MultiMode HOPT", YGOPRO_DIALECT);
  const branches: ModeBranch[] = [
    {
      mode: 1,
      descExpr: modeScript.stringId(),
      legalExpr: "Duel.IsPlayerCanDraw(tp,1)",
      categories: ["DRAW"],
      property: "0",
      limitCounter: 0,
      tgLines: ["Duel.SetOperationInfo(0,CATEGORY_DRAW,nil,0,tp,1)"],
      opLines: ["Duel.Draw(tp,1,REASON_EFFECT)"],
    },
    {
      mode: 2,
      descExpr: modeScript.stringId(),
      legalExpr: "Duel.IsExistingTarget(aux.TRUE,tp,0,LOCATION_MZONE,1,nil)",
      categories: ["DESTROY"],
      property: "EFFECT_FLAG_CARD_TARGET",
      limitCounter: 1,
      tgLines: [
        "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_DESTROY)",
        "local g=Duel.SelectTarget(tp,aux.TRUE,tp,0,LOCATION_MZONE,1,1,nil)",
        "Duel.SetOperationInfo(0,CATEGORY_DESTROY,g,1,0,0)",
      ],
      opLines: [
        "local tc=Duel.GetFirstTarget()",
        "if tc and tc:IsRelateToChain() then Duel.Destroy(tc,REASON_EFFECT) end",
      ],
    },
  ];
  const { targetFn, opFn } = writeModesTargetAndOp(modeScript, "ACTIVATION", branches);
  modeScript.effect([
    "SetDescription(aux.Stringid(id,2))",
    "SetType(EFFECT_TYPE_IGNITION)",
    "SetRange(LOCATION_MZONE)",
    `SetTarget(${targetFn})`,
    `SetOperation(${opFn})`,
  ]);
  const modeLua = modeScript.render();
  assertValidConstants(modeLua, "Duel 2 MultiMode");
  assert.doesNotMatch(modeLua, /Duel\.SelectOption/);
  assert.match(modeLua, /e:IsCostChecked\(\)/);

  const optionCounts: number[] = [];
  const optionAdv: Advancor = (msg) => {
    if ("options" in msg) {
      const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
      optionCounts.push(m.options.length);
      return m.prepareResponse(m.options[0]);
    }
    return undefined;
  };

  let step2HadVeiler = false;
  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: modeLua },
    [
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
    ],
    [optionAdv, SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step, d) => {
      if (step === 0 || step === 1) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, EFFECT_VEILER)!);
      if (step === 2) step2HadVeiler = Boolean(at(idle.activatableCards, EFFECT_VEILER));
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    // On activation 1: 2 options offered -> picks Mode 1 (Draw 1).
    // On activation 2: only Mode 2 is legal -> SelectFromOptions presents 1 option (Mode 2).
    assert.deepEqual(optionCounts, [2, 1]);
    assert.equal(step2HadVeiler, false, "Veiler must have no legal modes left on step 2");
    assert.equal(fieldCards(duel, HAND, 0).length, 1, "Mode 1 drew 1 card");
    assert.equal(fieldCards(duel, MZONE, 1).length, 0, "Mode 2 destroyed opponent monster");
    assert.equal(fieldCards(duel, GRAVE, 1).some((c) => c.code === KOJIKOCY), true);
  } finally {
    duel.endDuel();
  }
});

test("duel 3: writeTempBanish banishes with REASON_TEMPORARY (pos 0) and returns to MZONE in End Phase with DeleteGroup()", () => {
  const tbScript = new Script(ROTA, "Temp Banish Test", YGOPRO_DIALECT);
  const banishLines = writeTempBanish(tbScript, { groupVar: "g", phase: "END", reasons: "REASON_EFFECT+REASON_TEMPORARY" });
  const tg = tbScript.fn("tbtg", "e,tp,eg,ep,ev,re,r,rp,chk,chkc", [
    "if chkc then return chkc:IsLocation(LOCATION_MZONE) and chkc:IsAbleToRemove() end",
    "if chk==0 then return Duel.IsExistingTarget(Card.IsAbleToRemove,tp,LOCATION_MZONE,0,1,nil) end",
    "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_REMOVE)",
    "local g=Duel.SelectTarget(tp,Card.IsAbleToRemove,tp,LOCATION_MZONE,0,1,1,nil)",
    "Duel.SetOperationInfo(0,CATEGORY_REMOVE,g,1,0,0)",
  ]);
  const op = tbScript.fn("tbop", "e,tp,eg,ep,ev,re,r,rp", [
    "local g=Duel.GetTargetsRelateToChain()",
    "if #g==0 then return end",
    ...banishLines,
  ]);
  tbScript.effect([
    "SetCategory(CATEGORY_REMOVE)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetProperty(EFFECT_FLAG_CARD_TARGET)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${tg})`,
    `SetOperation(${op})`,
  ]);
  const tbLua = tbScript.render();
  assertValidConstants(tbLua, "Duel 3 TempBanish");
  assert.match(tbLua, /Duel\.Remove\(g,0,REASON_EFFECT\+REASON_TEMPORARY\)/);
  assert.match(tbLua, /for p in aux\.TurnPlayers\(\) do/);
  assert.match(tbLua, /DeleteGroup\(\)/);

  let banishedMidDuel = false;
  let returnedOnTurn2 = false;
  const { duel, errors } = runDuel(
    { [ROTA]: tbLua },
    [
      makeCard(ROTA, HAND, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step, d) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!);
      if (step === 1) {
        banishedMidDuel =
          fieldCards(d, REMOVED, 0).some((c) => c.code === KOJIKOCY) &&
          !fieldCards(d, MZONE, 0).some((c) => c.code === KOJIKOCY);
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 2) {
        returnedOnTurn2 = fieldCards(d, MZONE, 0).some((c) => c.code === KOJIKOCY);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(banishedMidDuel, true, "Kojikocy must be in REMOVED before End Phase");
    assert.equal(returnedOnTurn2, true, "Kojikocy must return to MZONE during End Phase");
    assert.equal(fieldCards(duel, REMOVED, 0).length, 0);
  } finally {
    duel.endDuel();
  }
});

test("duel 4: writeMaterialCheck SPAWN_CONTINUOUS_ON_SUMMON (Chaos Angel + AdjustInstantly + CLIENT_HINT) grants immediate monster-effect immunity", () => {
  const caScript = new Script(CHAOS_ANGEL, "Chaos Angel Material Check", YGOPRO_DIALECT);
  const matfilter1 = caScript.fn("matfilter1", "c,syncard", [
    "return c:IsTuner(syncard) or c:IsAttribute(ATTRIBUTE_LIGHT+ATTRIBUTE_DARK)",
  ]);
  const matfilter2 = caScript.fn("matfilter2", "c,syncard", [
    "return c:IsNotTuner(syncard) and c:IsAttribute(ATTRIBUTE_LIGHT+ATTRIBUTE_DARK)",
  ]);
  caScript.setup.push(`aux.AddSynchroMixProcedure(c,${matfilter1},nil,nil,${matfilter2},1,99)`, "c:EnableReviveLimit()");

  const imfilter = caScript.fn("imfilter", "e,te", [
    "return te:GetOwnerPlayer()~=e:GetHandlerPlayer() and te:IsActivated() and te:IsActiveType(TYPE_MONSTER)",
  ]);
  writeMaterialCheck(caScript, {
    targetEffectVar: "e1",
    mode: "SPAWN_CONTINUOUS_ON_SUMMON",
    onSummonSuccessLines: [
      "if bit.band(val,ATTRIBUTE_LIGHT)~=0 then",
      "\tlocal e1=Effect.CreateEffect(c)",
      "\te1:SetType(EFFECT_TYPE_FIELD)",
      "\te1:SetCode(EFFECT_IMMUNE_EFFECT)",
      "\te1:SetRange(LOCATION_MZONE)",
      "\te1:SetTargetRange(LOCATION_MZONE,0)",
      "\te1:SetTarget(aux.TargetBoolFunction(Card.IsType,TYPE_SYNCHRO))",
      `\te1:SetValue(${imfilter})`,
      "\te1:SetReset(RESET_EVENT+RESETS_STANDARD)",
      "\tc:RegisterEffect(e1)",
      "\tDuel.AdjustInstantly(c)",
      `\tc:RegisterFlagEffect(0,RESET_EVENT+RESETS_STANDARD,EFFECT_FLAG_CLIENT_HINT,1,0,${caScript.stringId()})`,
      "end",
    ],
  });
  const caLua = caScript.render();
  assertValidConstants(caLua, "Duel 4 Chaos Angel");
  assert.match(caLua, /EFFECT_MATERIAL_CHECK/);
  assert.match(caLua, /Duel\.AdjustInstantly\(c\)/);
  assert.match(caLua, /EFFECT_FLAG_CLIENT_HINT/);

  // Opponent Effect Veiler overridden with a Quick Effect that tries to destroy Chaos Angel on summon window
  const oppScript = new Script(EFFECT_VEILER, "Opp Quick Destroy", YGOPRO_DIALECT);
  const qtg = oppScript.fn("qtg", "e,tp,eg,ep,ev,re,r,rp,chk,chkc", [
    "if chkc then return chkc:IsLocation(LOCATION_MZONE) end",
    "if chk==0 then return Duel.IsExistingTarget(aux.TRUE,tp,0,LOCATION_MZONE,1,nil) end",
    "Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_DESTROY)",
    "local g=Duel.SelectTarget(tp,aux.TRUE,tp,0,LOCATION_MZONE,1,1,nil)",
    "Duel.SetOperationInfo(0,CATEGORY_DESTROY,g,1,0,0)",
  ]);
  const qop = oppScript.fn("qop", "e,tp,eg,ep,ev,re,r,rp", [
    "local tc=Duel.GetFirstTarget()",
    "if tc and tc:IsRelateToChain() then Duel.Destroy(tc,REASON_EFFECT) end",
  ]);
  oppScript.effect([
    "SetCategory(CATEGORY_DESTROY)",
    "SetType(EFFECT_TYPE_QUICK_O)",
    "SetProperty(EFFECT_FLAG_CARD_TARGET)",
    "SetCode(EVENT_FREE_CHAIN)",
    "SetRange(LOCATION_MZONE)",
    "SetCountLimit(1)",
    `SetTarget(${qtg})`,
    `SetOperation(${qop})`,
  ]);
  const oppLua = oppScript.render();

  let chaosSummoning = false;
  let oppChainedDestroy = false;
  const oppChainAdv: Advancor = (msg) => {
    if (chaosSummoning && "chains" in msg && Array.isArray((msg as { chains: unknown[] }).chains)) {
      const m = msg as unknown as {
        player: number;
        chains: Array<{ code: number }>;
        prepareResponse(opt: unknown): Uint8Array;
      };
      const veiler = m.chains.find((c) => c.code === EFFECT_VEILER);
      if (m.player === 1 && veiler && !oppChainedDestroy) {
        oppChainedDestroy = true;
        return m.prepareResponse(veiler);
      }
    }
    return undefined;
  };

  const { duel, errors } = runDuel(
    { [CHAOS_ANGEL]: caLua, [EFFECT_VEILER]: oppLua },
    [
      makeCard(ALEXANDRITE_DRAGON, MZONE, 0, 0),
      makeCard(SUMMONED_SKULL, MZONE, 1, 0),
      makeCard(CHAOS_ANGEL, EXTRA, 0, 0),
      makeCard(EFFECT_VEILER, MZONE, 0, 1),
    ],
    [oppChainAdv, SelectCardAdvancor({ code: ALEXANDRITE_DRAGON }, { code: SUMMONED_SKULL }, { code: CHAOS_ANGEL })],
    (idle, step) => {
      if (step === 0) {
        chaosSummoning = true;
        return idle.prepareResponse(IDLE.SPSUMMON, at(idle.spSummonableCards, CHAOS_ANGEL)!);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(oppChainedDestroy, true, "Opponent Quick Effect must activate and target Chaos Angel right after summon");
    assert.equal(
      fieldCards(duel, MZONE, 0).some((c) => c.code === CHAOS_ANGEL),
      true,
      "Chaos Angel must survive activated monster destruction immediately via AdjustInstantly",
    );
  } finally {
    duel.endDuel();
  }
});

test("duel 5: writeGlobalCheck guarded summon counter unlocks Effect Veiler Ignition draw only after 2 summons", () => {
  const gcScript = new Script(EFFECT_VEILER, "GlobalCheck Summon Unlocker", YGOPRO_DIALECT);
  const { readExpr } = writeGlobalCheck(gcScript, {
    kind: "happened",
    idOffset: 0,
    events: ["SUMMON_SUCCESS", "SPSUMMON_SUCCESS"],
    countThreshold: 2,
  });
  const con = gcScript.fn("drcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${readExpr("tp")}`]);
  const tg = gcScript.fn("drtg", "e,tp,eg,ep,ev,re,r,rp,chk", [
    "if chk==0 then return Duel.IsPlayerCanDraw(tp,1) end",
    "Duel.SetOperationInfo(0,CATEGORY_DRAW,nil,0,tp,1)",
  ]);
  const op = gcScript.fn("drop", "e,tp,eg,ep,ev,re,r,rp", ["Duel.Draw(tp,1,REASON_EFFECT)"]);
  gcScript.effect([
    "SetCategory(CATEGORY_DRAW)",
    "SetType(EFFECT_TYPE_IGNITION)",
    "SetRange(LOCATION_MZONE)",
    "SetCountLimit(1)",
    `SetCondition(${con})`,
    `SetTarget(${tg})`,
    `SetOperation(${op})`,
  ]);
  const gcLua = gcScript.render();
  assertValidConstants(gcLua, "Duel 5 GlobalCheck");
  assert.match(gcLua, /if not s\.global_check then/);
  assert.match(gcLua, /Duel\.GetFlagEffect\(tp,id\)>=2/);

  let step0Unlocked = true;
  let step1Unlocked = true;
  let step2Unlocked = false;

  const { duel, errors } = runDuel(
    { [EFFECT_VEILER]: gcLua },
    [
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(KOJIKOCY, HAND, 0, 0),
      makeCard(MONSTER_REBORN, HAND, 1, 0),
      makeCard(KOJIKOCY, GRAVE, 0, 0),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step, d) => {
      if (step === 0) {
        step0Unlocked = Boolean(at(idle.activatableCards, EFFECT_VEILER));
        return idle.prepareResponse(IDLE.SUMMON, at(idle.summonableCards, KOJIKOCY)!);
      }
      if (step === 1) {
        step1Unlocked = Boolean(at(idle.activatableCards, EFFECT_VEILER));
        return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, MONSTER_REBORN)!);
      }
      if (step === 2) {
        step2Unlocked = Boolean(at(idle.activatableCards, EFFECT_VEILER));
        if (step2Unlocked) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, EFFECT_VEILER)!);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(step0Unlocked, false, "Must stay locked at 0 summons");
    assert.equal(step1Unlocked, false, "Must stay locked at 1 summon");
    assert.equal(step2Unlocked, true, "Must unlock after 2nd summon");
    assert.equal(fieldCards(duel, HAND, 0).length, 1, "Unlocked Ignition drew 1 card");
  } finally {
    duel.endDuel();
  }
});

test("duel 6: Mulcharmy 3-effect chain-solving deferral draws immediately at CL0 and after EVENT_CHAIN_SOLVED in-chain", () => {
  const mScript = new Script(TENSU, "Mulcharmy Three Effect Deferral", YGOPRO_DIALECT);
  writeEffect(mScript, makeSchema(TENSU, "Mulcharmy Three Effect Deferral", "SPELL", "CONTINUOUS"), {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "SPSUMMON_SUCCESS",
    eventOf: "ANY",
    from: ["SZONE"],
    limit: { count: 1, per: "TURN", shared: "NAME", counter: 1, oath: false },
    targets: false,
    offered: { own: [], opponent: [] },
    requires: [{ eventCards: { count: 1, card: { summonedByPlayer: "OPPONENT" } } }],
    does: [{ part: 1, level: "EFFECT", optional: false, moves: [{ move: "DRAW", reasons: ["EFFECT"], amount: 1, player: "OWN" }] }],
  });
  const mLua = mScript.render();
  assertValidConstants(mLua, "Duel 6 Mulcharmy");
  assert.match(mLua, /not Duel\.IsChainSolving\(\)/);
  assert.match(mLua, /Duel\.IsChainSolving\(\)/);
  assert.match(mLua, /EVENT_CHAIN_SOLVED/);
  assert.match(mLua, /RESET_CHAIN/);

  let handAfterCl0 = -1;
  let handAfterChainSolved = -1;

  const { duel, errors } = runDuel(
    { [TENSU]: mLua },
    [
      makeCard(TENSU, SZONE, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0), // Needed so P1 Cyber Dragon inherent SPSUMMON_PROC is legal
      makeCard(CYBER_DRAGON, HAND, 0, 1),
      makeCard(MONSTER_REBORN, HAND, 1, 1),
      makeCard(KOJIKOCY, GRAVE, 0, 1),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step, d) => {
      if (step === 0) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 1 && idle.player === 1) {
        return idle.prepareResponse(IDLE.SPSUMMON, at(idle.spSummonableCards, CYBER_DRAGON)!);
      }
      if (step === 2 && idle.player === 1) {
        handAfterCl0 = fieldCards(d, HAND, 0).length;
        return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, MONSTER_REBORN)!);
      }
      if (step === 3) {
        handAfterChainSolved = fieldCards(d, HAND, 0).length;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(handAfterCl0, 1, "P0 must draw 1 immediately after Cyber Dragon CL0 Special Summon");
    assert.equal(handAfterChainSolved, 2, "P0 must draw 1 more after Monster Reborn EVENT_CHAIN_SOLVED");
    assert.equal(fieldCards(duel, HAND, 0).length, 2);
  } finally {
    duel.endDuel();
  }
});

test("an optional part declares the locals its check reads before the if, in their own block", () => {
  // "Draw 1 card, then you can place 1 Continuous Spell from your Deck face-up in your Spell & Trap Zone."
  const script = new Script(53129443, "Optional Place", YGOPRO_DIALECT);
  const card = makeSchema(53129443, "Optional Place", "SPELL");
  const effect: EffectSchema = {
    kind: "ACTIVATE",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "FREE_CHAIN",
    from: ["HAND", "SZONE"],
    targets: false,
    offered: { own: [], opponent: [] },
    does: [
      { part: 1, level: "EFFECT", optional: false, moves: [{ move: "DRAW", reasons: ["EFFECT"], count: { min: 1, max: 1 } } as Move] },
      {
        part: 2,
        link: "THEN",
        level: "SUBSEQUENT",
        optional: true,
        moves: [
          {
            move: "PLACE",
            reasons: ["EFFECT"],
            pick: "CHOSEN",
            count: { min: 1, max: 1 },
            card: { types: ["SPELL", "CONTINUOUS"] },
            from: { own: ["DECK"] },
            position: ["FACEUP"],
          } as Move,
        ],
      },
    ],
  };
  writeEffect(script, card, effect);
  const lua = script.render();
  assertValidConstants(lua, "optional PLACE");
  const decl = lua.search(/local ft=/);
  const check = lua.search(/if Duel\.GetLocationCount\(tp,LOCATION_SZONE\)>ft/);
  assert.ok(decl >= 0 && check >= 0, lua);
  assert.ok(decl < check, `ft must be declared before the if that reads it:\n${lua}`);
  assert.match(lua, /\tdo\n\t*local ft=/, `the declaration is scoped to its own block:\n${lua}`);
});

test("duel 7: a delayed effect on \"your 2nd Standby Phase after activation\" applies on its player's 2nd Standby Phase, not the 1st", () => {
  // Gold Sarcophagus's timing: until STANDBY_PHASE + RESET_SELF_TURN, times 2, occurrence 2 (c75500286.lua)
  const script = new Script(DARK_HOLE, "Second Standby Draw", YGOPRO_DIALECT);
  const delayedDraw: EffectSchema = {
    kind: "AUTO",
    fromProcedure: false,
    inSummons: false,
    mandatory: true,
    event: "PHASE_STANDBY",
    eventOf: "ANY",
    limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
    targets: false,
    offered: { own: [], opponent: [] },
    requires: [{ turn: "OWN" }],
    does: [{ part: 1, level: "EFFECT", optional: false, moves: [{ move: "DRAW", reasons: ["EFFECT"], amount: 1, player: "OWN" }] }],
  };
  writeEffect(script, makeSchema(DARK_HOLE, "Second Standby Draw", "SPELL"), {
    kind: "ACTIVATE",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    speed: 1,
    event: "FREE_CHAIN",
    targets: false,
    offered: { own: [], opponent: [] },
    does: [
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [
          {
            move: "PLAYER_EFFECT",
            reasons: ["EFFECT"],
            player: "OWN",
            effect: delayedDraw,
            until: ["STANDBY_PHASE", "RESET_SELF_TURN"],
            times: 2,
            occurrence: 2,
          } as Move,
        ],
      },
    ],
  });
  const lua = script.render();
  assertValidConstants(lua, "Duel 7 occurrence");
  assert.match(lua, /e1:SetLabel\(0\)/);
  assert.match(lua, /SetReset\(RESET_PHASE\+PHASE_STANDBY\+RESET_SELF_TURN,2\)/);
  assert.match(lua, /local ct=e:GetLabel\(\)\+1/);
  assert.match(lua, /if ct<2 then return end/);

  // No normal draws (drawCount 0): the hand holds only what the delayed effect draws
  const hands: number[] = [];
  const { duel, errors } = runDuel({ [DARK_HOLE]: lua }, [makeCard(DARK_HOLE, HAND, 0, 0)], [], (idle, step, d) => {
    if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, DARK_HOLE)!);
    if (step === 3 || step === 5) hands.push(fieldCards(d, HAND, 0).length);
    if (step < 5) return idle.prepareResponse(IDLE.TO_EP);
    return undefined;
  });
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(hands, [0, 1], "nothing at your 1st Standby Phase (turn 3), 1 card drawn at your 2nd (turn 5)");
  } finally {
    duel.endDuel();
  }
});

test("modes write each mode's limit, cost and category; duel-wide checks read the player, place and phase meant", () => {
  // A mode's own limit as a player flag: twice per Duel; its own cost; a category even when it has none
  const script = new Script(97556336, "Mode Limits", YGOPRO_DIALECT);
  const branches: ModeBranch[] = [
    {
      mode: 1,
      descExpr: script.stringId(),
      legalExpr: "true",
      limit: flagLimit(script, { count: 2, per: "DUEL", shared: "NAME", counter: 1, oath: false }, "test"),
      costCheck: "Duel.CheckLPCost(tp,1000)",
      costLines: ["Duel.PayLPCost(tp,1000)"],
      tgLines: [],
      opLines: ["Duel.Draw(tp,1,REASON_EFFECT)"],
    },
    { mode: 2, descExpr: script.stringId(), legalExpr: "Duel.GetLP(tp)<8000", tgLines: [], opLines: ["Duel.Recover(tp,500,REASON_EFFECT)"] },
  ];
  writeModesTargetAndOp(script, "ACTIVATION", branches);
  const lua = script.render();
  assertValidConstants(lua, "mode limits");
  assert.match(lua, /local b1=\(not e:IsCostChecked\(\) or \(Duel\.GetFlagEffect\(tp,id\+o\)<2 and Duel\.CheckLPCost\(tp,1000\)\)\)/);
  assert.match(lua, /Duel\.RegisterFlagEffect\(tp,id\+o,0,0,1\)\n\t*Duel\.PayLPCost\(tp,1000\)/);
  assert.equal((lua.match(/e:SetCategory\(0\)/g) ?? []).length, 2, lua);
  assert.throws(() => flagLimit(script, { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false }, "test"), Unwritten);
  // A hard limit per chain is a player flag that ends with the chain (task 036)
  assert.equal(flagLimit(script, { count: 1, per: "CHAIN", shared: "NAME", counter: 0, oath: true }, "test").reset, "RESET_CHAIN");
  assert.throws(
    () => writeModesTargetAndOp(new Script(1, "x", YGOPRO_DIALECT), "RESOLUTION", [{ ...branches[0], limit: undefined }]),
    Unwritten,
  );

  // "During any turn in which your opponent activated a monster effect in the hand or GY during the Main Phase"
  const gc = new Script(80181649, "Activations", YGOPRO_DIALECT);
  const resolve = createGlobalCheckResolver(gc, "tp");
  const read = resolve({ kind: "activations", activations: { player: "OPPONENT", types: ["MONSTER"], from: ["HAND", "GRAVE"], phases: ["MAIN1", "MAIN2"] } });
  assert.match(read, /^Duel\.GetFlagEffect\(1-tp,/);
  const both = resolve({ kind: "activations", activations: { player: "BOTH", types: ["SPELL"] } });
  assert.match(both, /^\(Duel\.GetFlagEffect\(tp,(.+)\)\+Duel\.GetFlagEffect\(1-tp,\1\)\)$/);
  const gcLua = gc.render();
  assertValidConstants(gcLua, "activations");
  assert.match(gcLua, /Duel\.GetChainInfo\(ev,CHAININFO_TRIGGERING_LOCATION\)&\(LOCATION_HAND\+LOCATION_GRAVE\)~=0/);
  assert.match(gcLua, /Duel\.GetCurrentPhase\(\)&\(PHASE_MAIN1\+PHASE_MAIN2\)~=0/);

  // "If 2 or more monsters were Special Summoned this turn", anyone's: each counts for both players
  const hap = new Script(1, "Happened", YGOPRO_DIALECT);
  writeGlobalCheck(hap, { kind: "happened", idOffset: 0, events: ["SPSUMMON_SUCCESS"], countThreshold: 2 });
  assert.match(hap.render(), /for p=0,1 do\n\t*for tc in aux\.Next\(eg\) do\n\t*Duel\.RegisterFlagEffect\(p,id,/);
});

test("placing a Field Spell sends the one already in the Field Zone to the GY first", () => {
  const script = new Script(19504025, "Place Field", YGOPRO_DIALECT);
  writeEffect(script, makeSchema(19504025, "Place Field", "SPELL"), {
    kind: "ACTIVATE",
    fromProcedure: false,
    inSummons: false,
    mandatory: false,
    event: "FREE_CHAIN",
    targets: false,
    offered: { own: [], opponent: [] },
    does: [
      {
        part: 1,
        level: "EFFECT",
        optional: false,
        moves: [{ move: "PLACE", reasons: ["EFFECT"], pick: "CHOSEN", count: { min: 1, max: 1 }, card: { types: ["SPELL", "FIELD"] }, from: { own: ["DECK"] } } as Move],
      },
    ],
  });
  const lua = script.render();
  assertValidConstants(lua, "Field Zone place");
  assert.match(
    lua,
    /local fc=Duel\.GetFieldCard\(tp,LOCATION_FZONE,0\)\n\t*if fc then\n\t*Duel\.SendtoGrave\(fc,REASON_RULE\)\n\t*Duel\.BreakEffect\(\)\n\t*end\n\t*Duel\.MoveToField\(g:GetFirst\(\),tp,tp,LOCATION_FZONE,POS_FACEUP,true\)/,
  );
});
