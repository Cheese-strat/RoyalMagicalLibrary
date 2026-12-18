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
import {
  condition,
  conditions,
  countOfExpr,
  effectRefExpr,
  valueExpr,
  type ConditionContext,
} from "../src/builders/scriptWriters/library/conditions.js";
import { writeEffect } from "../src/builders/scriptWriters/library/effects.js";
import { Script, Unwritten } from "../src/builders/scriptWriters/library/emit.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import type { CardSchema, Condition, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

/**
 * Task 079: writer condition & globalCheck idioms — summonPosition, phaseStart, whenActivated,
 * different by ORIGINAL_LEVEL, card number PREVIOUS_MATERIALS, effect #N, and self-relative happenedTo.
 */

const library = await openLibrary();

// Real card codes from cards.cdb; their scripts are replaced per duel.
const KOJIKOCY = 1184620; // Lv 4 EARTH Normal, 1500 ATK
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Normal, 2500 ATK
const EFFECT_VEILER = 97268402; // Effect monster slot
const DARK_HOLE = 53129443; // Normal Spell slot
const MYSTICAL_SPACE_TYPHOON = 5318639; // Quick-Play Spell slot
const UTOPIA = 84013237; // Rank 4 Xyz Monster slot

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const REMOVED = 0x20;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };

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

const makeSchema = (code: number, kind: "MONSTER" | "SPELL" = "MONSTER", subType: "NORMAL" | "QUICKPLAY" = "NORMAL"): CardSchema => ({
  code,
  name: "Missing Condition Test",
  printed:
    kind === "MONSTER"
      ? { kind: "MONSTER", frame: "EFFECT", attribute: "LIGHT", race: "SPELLCASTER" }
      : { kind: "SPELL", subType },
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

function written(
  code: number,
  effects: EffectSchema[],
  kind: "MONSTER" | "SPELL" = "MONSTER",
  subType: "NORMAL" | "QUICKPLAY" = "NORMAL",
): string {
  const card = makeSchema(code, kind, subType);
  const script = new Script(code, card.name, YGOPRO_DIALECT);
  for (const effect of effects) writeEffect(script, card, effect, { constants: library.constants });
  const lua = script.render();
  for (const name of constantsIn(lua)) assert.ok(library.constants.has(name), `constant.lua has no ${name}`);
  return lua;
}

const hand = (d: ReturnType<typeof library.wrapper.createDuel>, player = 0) =>
  (d.queryFieldCard({ player, location: HAND, queryFlag: 0x1 }).cards ?? []).filter((c) => c?.code).length;

const mzoneCount = (d: ReturnType<typeof library.wrapper.createDuel>, player = 0) =>
  (d.queryFieldCard({ player, location: MZONE, queryFlag: 0x1 }).cards ?? []).filter((c) => c?.code).length;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (msg: IdleMsg, step: number, duel: ReturnType<typeof library.wrapper.createDuel>) => Uint8Array | undefined,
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
          const m = msg as unknown as { chains: { forced: number }[]; prepareResponse(opt: object | null): Uint8Array };
          return m.prepareResponse(m.chains.find((c) => c.forced) ?? null);
        }
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, fallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      assert.deepEqual(scriptErrors, [], `ocgcore ScriptError: ${scriptErrors.join("; ")}`);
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
  return fn();
}

function chainCard(code: number): Advancor {
  return (msg) => {
    if (!("chains" in msg)) return undefined;
    const m = msg as unknown as { chains: { code: number; forced: number }[]; prepareResponse(opt: object | null): Uint8Array };
    const hit = m.chains.find((c) => c.code === code) ?? m.chains.find((c) => c.forced) ?? null;
    return m.prepareResponse(hit);
  };
}

// ---- Unit tests ----

test("conditions compile phaseStart, ORIGINAL_LEVEL, PREVIOUS_MATERIALS, and summonPosition", () => {
  const script = new Script(EFFECT_VEILER, "Unit", YGOPRO_DIALECT);
  const ctx: ConditionContext = {
    script,
    tp: "tp",
    summonType: "sumtype",
    effect: { name: "se" },
  };

  assert.equal(condition({ phaseStart: true }, ctx), "not Duel.CheckPhaseActivity()");
  assert.equal(
    countOfExpr({ different: { cards: { all: { from: { own: ["MZONE"] }, card: {} } }, by: "ORIGINAL_LEVEL" } }, ctx),
    "Duel.GetMatchingGroup(nil,tp,LOCATION_MZONE,0,nil):GetClassCount(Card.GetOriginalLevel)",
  );
  assert.equal(
    valueExpr({ number: "PREVIOUS_MATERIALS", of: THIS_CARD }, ctx),
    "e:GetHandler():GetPreviousOverlayCountOnField()",
  );
  assert.equal(
    condition({ not: { summonPosition: ["FACEDOWN_DEFENSE"] } }, ctx),
    "not (sumpos&POS_FACEDOWN_DEFENSE~=0)",
  );
  assert.throws(
    () => condition({ summonPosition: ["FACEDOWN_DEFENSE"] }, { script, tp: "tp" }),
    Unwritten,
  );
});

test("effectRefExpr resolves registered effect #1 via per-card table s[k][e:GetOwner()]", () => {
  const script = new Script(EFFECT_VEILER, "EffRef", YGOPRO_DIALECT);
  script.setup.push("local e1=Effect.CreateEffect(c)", "c:RegisterEffect(e1)");
  const ctx: ConditionContext = { script, tp: "tp" };

  const expr1 = effectRefExpr(1, ctx);
  const expr2 = effectRefExpr(1, ctx);
  assert.equal(expr1, expr2);
  assert.match(expr1, /^s\[\d+\]\[e:GetOwner\(\)\]$/);
  assert.equal(script.setup.filter((l) => l.includes("]=e1")).length, 1);

  assert.throws(() => effectRefExpr(2, ctx), Unwritten);
});

test("whenActivated registers EVENT_CHAINING + EVENT_CHAIN_END global check and reads s[k][Duel.GetCurrentChain()]", () => {
  const script = new Script(EFFECT_VEILER, "WhenAct", YGOPRO_DIALECT);
  const ctx: ConditionContext = { script, tp: "tp", globalCheck: createGlobalCheckResolver(script) };
  const expr = condition({ whenActivated: { is: { cards: THIS_CARD, filter: { states: ["FACEUP"] } } } }, ctx);
  const lua = script.render();

  assert.match(expr, /^s\[\d+\]\[Duel\.GetCurrentChain\(\)\]$/);
  assert.match(lua, /EVENT_CHAINING/);
  assert.match(lua, /EVENT_CHAIN_END/);
  assert.match(lua, /re:GetHandler\(\):IsFaceup\(\)/);
  for (const name of constantsIn(lua)) assert.ok(library.constants.has(name), `missing constant ${name}`);
});

test("happenedTo allows self-relative THIS_CARD filter (Topologic Zeroboros) while still rejecting player-relative tp", () => {
  const script = new Script(EFFECT_VEILER, "SelfHappened", YGOPRO_DIALECT);
  const ctx: ConditionContext = { script, tp: "tp", globalCheck: createGlobalCheckResolver(script) };
  const selfCond: Condition = {
    contains: {
      group: {
        happened: {
          events: ["REMOVE"],
          turnsAgo: 1,
          card: {
            reasons: ["EFFECT"],
            reasonCard: { among: [THIS_CARD] },
          },
        },
      },
      card: THIS_CARD,
    },
  };
  const expr = condition(selfCond, ctx);
  const lua = script.render();

  assert.match(expr, /e:GetHandler\(\):GetFlagEffect\(.+\)>e:GetHandler\(\):GetFlagEffect\(.+\)/);
  assert.match(lua, /c:GetReasonEffect\(\):GetHandler\(\)==sc/);
  for (const name of constantsIn(lua)) assert.ok(library.constants.has(name), `missing constant ${name}`);

  assert.throws(
    () =>
      condition(
        { contains: { group: { happened: { events: ["REMOVE"], card: { controller: "OWN" } } }, card: THIS_CARD } },
        ctx,
      ),
    Unwritten,
  );
});

// ---- Live koishipro-core.js duels ----

test("duel 1: phaseStart allows activation at start of Main Phase 1 and blocks it after a Normal Summon", () => {
  const spellLua = written(
    DARK_HOLE,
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
        requires: [{ turn: "OWN" }, { phase: ["MAIN1"] }, { phaseStart: true }],
        does: DRAW_1,
      },
    ],
    "SPELL",
  );

  // Case A: Activate immediately at start of Main Phase 1 -> succeeds and draws 1
  let sawActivatable = false;
  const d1 = runDuel({ [DARK_HOLE]: spellLua }, [makeCard(DARK_HOLE, HAND, 0, 0)], [], (msg, step) => {
    if (step === 0) {
      const act = msg.activatableCards.find((c) => c.code === DARK_HOLE);
      sawActivatable = Boolean(act);
      if (act) return msg.prepareResponse(IDLE.ACTIVATE, act);
    }
    return undefined;
  });
  assert.equal(sawActivatable, true);
  assert.equal(hand(d1, 0), 1);
  d1.endDuel();

  // Case B: Normal Summon first -> phaseStart is now false, DARK_HOLE cannot be activated
  let activatableAfterSummon = false;
  const d2 = runDuel(
    { [DARK_HOLE]: spellLua },
    [makeCard(KOJIKOCY, HAND, 0, 0), makeCard(DARK_HOLE, HAND, 1, 0)],
    [],
    (msg, step) => {
      if (step === 0) {
        const sum = msg.summonableCards.find((c) => c.code === KOJIKOCY);
        assert.ok(sum, "expected KOJIKOCY to be summonable");
        return msg.prepareResponse(IDLE.SUMMON, sum);
      }
      if (step === 1) {
        activatableAfterSummon = msg.activatableCards.some((c) => c.code === DARK_HOLE);
      }
      return undefined;
    },
  );
  assert.equal(activatableAfterSummon, false);
  assert.equal(hand(d2, 0), 1); // DARK_HOLE still in hand
  d2.endDuel();
});

test("duel 2: summonPosition lock blocks face-up Special Summon while allowing face-down Defense Position", () => {
  const lockLua = written(EFFECT_VEILER, [
    {
      kind: "CONTINUOUS",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      applies: [
        {
          effect: "CANNOT_SPECIAL_SUMMON",
          to: { players: "OWN" },
          requires: [{ not: { summonPosition: ["FACEDOWN_DEFENSE"] } }],
        },
      ],
    },
  ]);

  const spFaceupLua = written(
    DARK_HOLE,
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
        does: [
          {
            part: 1,
            level: "EFFECT",
            optional: false,
            moves: [
              {
                move: "SPECIAL_SUMMON",
                cards: { ref: "CHOSEN1" },
                pick: "CHOSEN",
                count: { min: 1, max: 1 },
                card: { types: ["MONSTER"] },
                from: { own: ["HAND"] },
                position: ["FACEUP"],
                reasons: ["EFFECT"],
              },
            ],
          },
        ],
      },
    ],
    "SPELL",
  );

  const spFacedownLua = written(
    MYSTICAL_SPACE_TYPHOON,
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
        does: [
          {
            part: 1,
            level: "EFFECT",
            optional: false,
            moves: [
              {
                move: "SPECIAL_SUMMON",
                cards: { ref: "CHOSEN1" },
                pick: "CHOSEN",
                count: { min: 1, max: 1 },
                card: { types: ["MONSTER"] },
                from: { own: ["HAND"] },
                position: ["FACEDOWN_DEFENSE"],
                reasons: ["EFFECT"],
              },
            ],
          },
        ],
      },
    ],
    "SPELL",
  );

  let faceupActivatable = true;
  let facedownActivatable = false;
  const d = runDuel(
    { [EFFECT_VEILER]: lockLua, [DARK_HOLE]: spFaceupLua, [MYSTICAL_SPACE_TYPHOON]: spFacedownLua },
    [
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(KOJIKOCY, HAND, 0, 0),
      makeCard(DARK_HOLE, HAND, 1, 0),
      makeCard(MYSTICAL_SPACE_TYPHOON, HAND, 2, 0),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    (msg, step) => {
      if (step === 0) {
        faceupActivatable = msg.activatableCards.some((c) => c.code === DARK_HOLE);
        const fd = msg.activatableCards.find((c) => c.code === MYSTICAL_SPACE_TYPHOON);
        facedownActivatable = Boolean(fd);
        if (fd) return msg.prepareResponse(IDLE.ACTIVATE, fd);
      }
      return undefined;
    },
  );
  assert.equal(faceupActivatable, false, "face-up Special Summon should be blocked by summonPosition lock");
  assert.equal(facedownActivatable, true, "face-down Defense Special Summon should be allowed");
  assert.equal(mzoneCount(d, 0), 2);
  d.endDuel();
});

test("duel 3: PREVIOUS_MATERIALS reads GetPreviousOverlayCountOnField after Tributing an Xyz Monster as cost", () => {
  const attachLua = `local s,id,o=GetID()
function s.initial_effect(c)
	local e1=Effect.CreateEffect(c)
	e1:SetType(EFFECT_TYPE_ACTIVATE)
	e1:SetCode(EVENT_FREE_CHAIN)
	e1:SetOperation(s.op)
	c:RegisterEffect(e1)
end
function s.op(e,tp,eg,ep,ev,re,r,rp)
	local xyz=Duel.GetMatchingGroup(Card.IsCode,tp,LOCATION_MZONE,0,nil,${UTOPIA}):GetFirst()
	local g=Duel.GetMatchingGroup(Card.IsLocation,tp,LOCATION_GRAVE,0,nil,LOCATION_GRAVE)
	if xyz and #g>0 then Duel.Overlay(xyz,g) end
end`;

  const xyzLua = written(UTOPIA, [
    {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      speed: 1,
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      cost: [{ move: "TRIBUTE", cards: THIS_CARD, pick: "THIS_CARD", reasons: ["COST", "RELEASE"] }],
      does: [
        {
          part: 1,
          level: "EFFECT",
          optional: false,
          moves: [
            {
              move: "DRAW",
              amount: { number: "PREVIOUS_MATERIALS", of: THIS_CARD },
              player: "OWN",
              reasons: ["EFFECT"],
            },
          ],
        },
      ],
    },
  ]);

  const d = runDuel(
    { [DARK_HOLE]: attachLua, [UTOPIA]: xyzLua },
    [
      makeCard(UTOPIA, MZONE, 0, 0),
      makeCard(DARK_HOLE, HAND, 0, 0),
      makeCard(KOJIKOCY, 0x10, 0, 0),
      makeCard(SUMMONED_SKULL, 0x10, 1, 0),
    ],
    [],
    (msg, step) => {
      if (step === 0) {
        const spell = msg.activatableCards.find((c) => c.code === DARK_HOLE);
        assert.ok(spell, "expected attach spell to be activatable");
        return msg.prepareResponse(IDLE.ACTIVATE, spell);
      }
      if (step === 1) {
        const act = msg.activatableCards.find((c) => c.code === UTOPIA);
        assert.ok(act, "expected UTOPIA ignition effect to be activatable");
        return msg.prepareResponse(IDLE.ACTIVATE, act);
      }
      return undefined;
    },
  );
  assert.equal(hand(d, 0), 2, "should draw 2 cards equal to PREVIOUS_MATERIALS");
  d.endDuel();
});

test("duel 4: different by ORIGINAL_LEVEL distinguishes monsters by GetOriginalLevel", () => {
  const spellLua = written(
    DARK_HOLE,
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
        requires: [
          {
            compare: {
              value: { countOf: { different: { cards: { all: { from: { own: ["MZONE"] }, card: {} } }, by: "ORIGINAL_LEVEL" } } },
              is: "AT_LEAST",
              to: 2,
            },
          },
        ],
        does: DRAW_1,
      },
    ],
    "SPELL",
  );

  // Two Level 4 monsters -> not activatable
  let activatable = false;
  const d1 = runDuel(
    { [DARK_HOLE]: spellLua },
    [makeCard(KOJIKOCY, MZONE, 0, 0), makeCard(KOJIKOCY, MZONE, 1, 0), makeCard(DARK_HOLE, HAND, 0, 0)],
    [],
    (msg, step) => {
      if (step === 0) activatable = msg.activatableCards.some((c) => c.code === DARK_HOLE);
      return undefined;
    },
  );
  assert.equal(activatable, false);
  d1.endDuel();

  // One Level 4 + one Level 6 -> activatable and draws 1
  activatable = false;
  const d2 = runDuel(
    { [DARK_HOLE]: spellLua },
    [makeCard(KOJIKOCY, MZONE, 0, 0), makeCard(SUMMONED_SKULL, MZONE, 1, 0), makeCard(DARK_HOLE, HAND, 0, 0)],
    [],
    (msg, step) => {
      if (step === 0) {
        const act = msg.activatableCards.find((c) => c.code === DARK_HOLE);
        activatable = Boolean(act);
        if (act) return msg.prepareResponse(IDLE.ACTIVATE, act);
      }
      return undefined;
    },
  );
  assert.equal(activatable, true);
  assert.equal(hand(d2, 0), 1);
  d2.endDuel();
});

test("duel 5: whenActivated snapshots condition at activation time even if field changes before resolution", () => {
  // CL1: if KOJIKOCY was on own field when this effect was activated, draw 1
  const cl1Lua = written(
    DARK_HOLE,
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
        does: [
          {
            part: 1,
            level: "EFFECT",
            optional: false,
            requires: [
              {
                whenActivated: {
                  exists: { all: { from: { own: ["MZONE"] }, card: { names: [KOJIKOCY] } } },
                },
              },
            ],
            moves: [{ move: "DRAW", amount: 1, player: "OWN", reasons: ["EFFECT"] }],
          },
        ],
      },
    ],
    "SPELL",
  );

  // CL2: opponent's Quick-Play Spell chains to CL1 and destroys all monsters on player 0's field
  const cl2Lua = written(
    MYSTICAL_SPACE_TYPHOON,
    [
      {
        kind: "ACTIVATE",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        speed: 2,
        event: "CHAINING",
        targets: false,
        offered: { own: [], opponent: [] },
        does: [
          {
            part: 1,
            level: "EFFECT",
            optional: false,
            moves: [
              {
                move: "DESTROY",
                cards: { ref: "ALL1" },
                pick: "ALL",
                count: "ALL",
                card: { types: ["MONSTER"] },
                from: { opponent: ["MZONE"] },
                reasons: ["EFFECT", "DESTROY"],
              },
            ],
          },
        ],
      },
    ],
    "SPELL",
    "QUICKPLAY",
  );

  // KOJIKOCY is on field at CL1 activation, destroyed at CL2 before CL1 resolves -> CL1 STILL draws 1
  const d1 = runDuel(
    { [DARK_HOLE]: cl1Lua, [MYSTICAL_SPACE_TYPHOON]: cl2Lua },
    [
      makeCard(KOJIKOCY, MZONE, 0, 0),
      makeCard(DARK_HOLE, HAND, 0, 0),
      makeCard(MYSTICAL_SPACE_TYPHOON, SZONE, 0, 1, POS_FACEDOWN_DEFENSE),
    ],
    [chainCard(MYSTICAL_SPACE_TYPHOON)],
    (msg, step) => {
      if (step === 0) {
        const act = msg.activatableCards.find((c) => c.code === DARK_HOLE);
        assert.ok(act, "expected DARK_HOLE activatable");
        return msg.prepareResponse(IDLE.ACTIVATE, act);
      }
      return undefined;
    },
  );
  assert.equal(mzoneCount(d1, 0), 0, "CL2 should have destroyed KOJIKOCY");
  assert.equal(hand(d1, 0), 1, "CL1 should still draw 1 because KOJIKOCY was on field when activated");
  d1.endDuel();

  // KOJIKOCY is NOT on field at CL1 activation -> CL1 does NOT draw
  const d2 = runDuel({ [DARK_HOLE]: cl1Lua }, [makeCard(DARK_HOLE, HAND, 0, 0)], [], (msg, step) => {
    if (step === 0) {
      const act = msg.activatableCards.find((c) => c.code === DARK_HOLE);
      assert.ok(act);
      return msg.prepareResponse(IDLE.ACTIVATE, act);
    }
    return undefined;
  });
  assert.equal(hand(d2, 0), 0, "CL1 should not draw when condition was false at activation");
  d2.endDuel();
});

test("duel 6: effect #1 protects only effect #1 from CANNOT_INACTIVATE / CANNOT_DISEFFECT", () => {
  const protectedLua = written(EFFECT_VEILER, [
    {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      speed: 1,
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      does: DRAW_1,
    },
    {
      kind: "CONDITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      from: ["MZONE"],
      targets: false,
      flags: ["CANNOT_DISABLE", "UNCOPYABLE"],
      offered: { own: [], opponent: [] },
      applies: [
        {
          effect: "CANNOT_INACTIVATE",
          to: "DUEL",
          requires: [{ sameEffect: ["CHAIN_LINK", 1] }],
        },
        {
          effect: "CANNOT_DISEFFECT",
          to: "DUEL",
          requires: [{ sameEffect: ["CHAIN_LINK", 1] }],
        },
      ],
    },
  ]);

  // Opponent's Quick-Play Spell attempts to negate the resolving chain link effect
  const negaterLua = written(
    MYSTICAL_SPACE_TYPHOON,
    [
      {
        kind: "ACTIVATE",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        speed: 2,
        event: "CHAINING",
        targets: false,
        offered: { own: [], opponent: [] },
        does: [
          {
            part: 1,
            level: "EFFECT",
            optional: false,
            moves: [{ move: "NEGATE_EFFECT", cards: { who: "CHAIN_LINK" }, pick: "CHAIN_LINK", reasons: ["EFFECT"] }],
          },
        ],
      },
    ],
    "SPELL",
    "QUICKPLAY",
  );

  const d = runDuel(
    { [EFFECT_VEILER]: protectedLua, [MYSTICAL_SPACE_TYPHOON]: negaterLua },
    [
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(MYSTICAL_SPACE_TYPHOON, SZONE, 0, 1, POS_FACEDOWN_DEFENSE),
    ],
    [chainCard(MYSTICAL_SPACE_TYPHOON)],
    (msg, step) => {
      if (step === 0) {
        const act = msg.activatableCards.find((c) => c.code === EFFECT_VEILER);
        assert.ok(act, "expected EFFECT_VEILER ignition effect to be activatable");
        return msg.prepareResponse(IDLE.ACTIVATE, act);
      }
      return undefined;
    },
  );
  assert.equal(hand(d, 0), 1, "effect #1 should not be negated because CANNOT_DISEFFECT protects effect #1");
  d.endDuel();
});

test("duel 7: self-relative happenedTo (Topologic Zeroboros) triggers next Standby Phase only when banished by its own effect", () => {
  const zeroLua = written(EFFECT_VEILER, [
    {
      kind: "IGNITION",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      speed: 1,
      from: ["MZONE"],
      targets: false,
      offered: { own: [], opponent: [] },
      does: [
        {
          part: 1,
          level: "EFFECT",
          optional: false,
          moves: [{ move: "BANISH", cards: THIS_CARD, pick: "THIS_CARD", position: ["FACEUP"], reasons: ["EFFECT"] }],
        },
      ],
    },
    {
      kind: "TRIGGER",
      fromProcedure: false,
      inSummons: false,
      mandatory: true,
      speed: 1,
      event: "PHASE_STANDBY",
      eventOf: "ANY",
      from: ["REMOVED"],
      limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
      targets: false,
      offered: { own: [], opponent: [] },
      requires: [
        {
          contains: {
            group: {
              happened: {
                events: ["REMOVE"],
                turnsAgo: 1,
                card: {
                  reasons: ["EFFECT"],
                  reasonCard: { among: [THIS_CARD] },
                },
              },
            },
            card: THIS_CARD,
          },
        },
      ],
      does: DRAW_1,
    },
  ]);

  const banishOtherLua = written(
    DARK_HOLE,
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
        does: [
          {
            part: 1,
            level: "EFFECT",
            optional: false,
            moves: [
              {
                move: "BANISH",
                cards: { ref: "ALL1" },
                pick: "ALL",
                count: "ALL",
                card: { types: ["MONSTER"] },
                from: { own: ["MZONE"] },
                position: ["FACEUP"],
                reasons: ["EFFECT"],
              },
            ],
          },
        ],
      },
    ],
    "SPELL",
  );

  // Banished by its OWN effect -> triggers on next turn's Standby Phase and draws 1
  const d1 = runDuel({ [EFFECT_VEILER]: zeroLua }, [makeCard(EFFECT_VEILER, MZONE, 0, 0)], [], (msg, step) => {
    if (step === 0) {
      const act = msg.activatableCards.find((c) => c.code === EFFECT_VEILER);
      assert.ok(act, "expected EFFECT_VEILER to banish itself");
      return msg.prepareResponse(IDLE.ACTIVATE, act);
    }
    if (step === 1) return msg.prepareResponse(IDLE.TO_EP);
    return undefined;
  });
  assert.equal(hand(d1, 0), 1, "should draw 1 during next turn Standby Phase when banished by own effect");
  d1.endDuel();

  // Banished by DARK_HOLE (not its own effect) -> does NOT trigger next turn
  const d2 = runDuel(
    { [EFFECT_VEILER]: zeroLua, [DARK_HOLE]: banishOtherLua },
    [makeCard(EFFECT_VEILER, MZONE, 0, 0), makeCard(DARK_HOLE, HAND, 0, 0)],
    [],
    (msg, step) => {
      if (step === 0) {
        const act = msg.activatableCards.find((c) => c.code === DARK_HOLE);
        assert.ok(act);
        return msg.prepareResponse(IDLE.ACTIVATE, act);
      }
      if (step === 1) return msg.prepareResponse(IDLE.TO_EP);
      return undefined;
    },
  );
  assert.equal(hand(d2, 0), 0, "should not trigger when banished by another card's effect");
  d2.endDuel();
});
