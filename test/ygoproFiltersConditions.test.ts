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
import { Bindings } from "../src/builders/scriptWriters/library/bindings.js";
import {
  cardRefExpr,
  compareExpr,
  condition,
  conditions,
  type ConditionContext,
  valueExpr,
} from "../src/builders/scriptWriters/library/conditions.js";
import { Script, Unwritten } from "../src/builders/scriptWriters/library/emit.js";
import {
  expression,
  filterFunction,
  filterWithArgs,
  subgroupCheck,
  targetFunction,
} from "../src/builders/scriptWriters/library/filters.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import type { CardFilter, Need } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

function assertConstantsValid(label: string, lua: string) {
  const body = lua
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  for (const name of body.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${label}: missing constant ${name}`);
  }
}

function makeScript(code = 99990001, name = "TestCard") {
  return new Script(code, name, YGOPRO_DIALECT);
}

// ---- Unit tests: filters.ts ----

test("filters compile all documented states, keeping ACTIVATED_THIS_TURN Unwritten", () => {
  const script = makeScript();
  const ctx = { card: "c", self: "e:GetHandler()", tp: "tp", effect: "e", script };
  const expr = expression(
    {
      states: [
        "FACEUP",
        "NEGATED",
        "REVEALED",
        "FORBIDDEN",
        "IN_BATTLE",
        "LINKED",
        "LINKED_TO_THIS",
        "GEMINI_STATUS",
        "STILL_ON_CHAIN",
        "IMMUNE_TO_THIS",
        "HAS_FUSION_MATERIALS",
        "NOT_SELF",
        "LEAVES_FREE_MZONE",
        "ARRIVED_THIS_TURN",
      ],
    },
    ctx,
  );
  assert.match(expr, /c:IsFaceup\(\)/);
  assert.match(expr, /c:IsDisabled\(\)/);
  assert.match(expr, /c:IsPublic\(\)/);
  assert.match(expr, /c:IsForbidden\(\)/);
  assert.match(expr, /c:IsRelateToBattle\(\)/);
  assert.match(expr, /c:IsLinkState\(\)/);
  assert.match(expr, /e:GetHandler\(\):GetLinkedGroup\(\):IsContains\(c\)/);
  assert.match(expr, /c:IsDualState\(\)/);
  assert.match(expr, /c:IsRelateToChain\(\)/);
  assert.match(expr, /c:IsImmuneToEffect\(e\)/);
  assert.match(expr, /c:CheckFusionMaterial\(\)/);
  assert.match(expr, /c~=e:GetHandler\(\)/);
  assert.match(expr, /Duel\.GetMZoneCount\(tp,c\)>0/);
  assert.match(expr, /c:GetTurnID\(\)==Duel\.GetTurnCount\(\)/);
  assertConstantsValid("states", expr);

  assert.throws(() => expression({ states: ["ACTIVATED_THIS_TURN"] }, ctx), Unwritten);
  assert.throws(() => expression({ states: ["ONLY_ONE_ALLOWS"] }, ctx), Unwritten);
});

test("filters compile able, CardNumbers, metadata, flags, counters, detachable, and special summon modifiers", () => {
  const script = makeScript();
  const ctx = { card: "c", self: "e:GetHandler()", tp: "tp", effect: "e", script, dialect: YGOPRO_DIALECT };
  const expr = expression(
    {
      exactTypes: ["SPELL", "CONTINUOUS"],
      originalTypes: ["MONSTER"],
      fusionTypes: ["EFFECT"],
      fusionArchetypes: [0x1bc],
      mentions: [68468459],
      mentionedBy: [{ who: "THIS_CARD" }],
      listsAsMaterial: [68468459],
      wasIn: ["MZONE", "ONFIELD"],
      wasPositions: ["FACEUP"],
      wasController: "OWN",
      summonedFrom: ["EXTRA"],
      summonedByPlayer: "OPPONENT",
      reasons: ["EFFECT", "DESTROY"],
      reasonPlayer: "OPPONENT",
      statuses: ["SPSUMMON_TURN"],
      hasEffects: ["NECRO_VALLEY"],
      flags: [{ flag: "THIS_CARD", set: true }, { flag: "THIS_CARD+1", set: false }],
      counters: ["0x100e"],
      detachable: { count: 1, reasons: ["COST"] },
      able: [
        "HAND",
        "GRAVE_AS_COST",
        "REMOVE",
        "DISCARD",
        "TRIBUTE",
        "SET",
        "TARGET",
        "NEGATE",
        "CHANGE_POSITION",
        "FUSION_MATERIAL",
        "XYZ_SUMMON_NOW",
        "SPECIAL_SUMMON_AS_FUSION_IGNORING_CONDITIONS_IGNORING_REVIVE_LIMIT_IN_FACEUP_DEFENSE_TO_OPPONENT",
      ],
      numbers: {
        PRINTED_ATTACK: { min: 1000, max: 2500 },
        PRINTED_DEFENSE: { is: [0] },
        MATERIALS: { min: 1 },
        BATTLED: { max: 0 },
        ATTACKS_DECLARED: { is: [0] },
        ATTACKS: { max: 1 },
      },
    },
    ctx,
  );
  assert.match(expr, /c:GetType\(\)==TYPE_SPELL\+TYPE_CONTINUOUS/);
  assert.match(expr, /c:GetOriginalType\(\)&\(TYPE_MONSTER\)~=0/);
  assert.match(expr, /c:IsFusionType\(TYPE_EFFECT\)/);
  assert.match(expr, /c:IsFusionSetCard\(0x1bc\)/);
  assert.match(expr, /aux\.IsCodeListed\(c,68468459\)/);
  assert.match(expr, /aux\.IsCodeListed\(e:GetHandler\(\),c:GetCode\(\)\)/);
  assert.match(expr, /aux\.IsMaterialListCode\(c,68468459\)/);
  assert.match(expr, /c:IsPreviousLocation\(LOCATION_MZONE\+LOCATION_ONFIELD\)/);
  assert.match(expr, /c:IsPreviousPosition\(POS_FACEUP\)/);
  assert.match(expr, /c:IsPreviousControler\(tp\)/);
  assert.match(expr, /c:IsSummonLocation\(LOCATION_EXTRA\)/);
  assert.match(expr, /c:IsSummonPlayer\(1-tp\)/);
  assert.match(expr, /c:IsReason\(REASON_EFFECT\+REASON_DESTROY\)/);
  assert.match(expr, /c:GetReasonPlayer\(\)==1-tp/);
  assert.match(expr, /c:IsStatus\(STATUS_SPSUMMON_TURN\)/);
  assert.match(expr, /c:IsHasEffect\(EFFECT_NECRO_VALLEY\)/);
  assert.match(expr, /c:GetFlagEffect\(id\)>0/);
  assert.match(expr, /c:GetFlagEffect\(id\+o\)==0/);
  assert.match(expr, /c:GetCounter\(0x100e\)>0/);
  assert.match(expr, /c:CheckRemoveOverlayCard\(tp,1,REASON_COST\)/);
  assert.match(expr, /c:IsCanBeSpecialSummoned\(e,SUMMON_TYPE_FUSION,tp,true,true,POS_FACEUP_DEFENSE,1-tp\)/);
  assert.match(expr, /c:GetTextAttack\(\)>=1000/);
  assert.match(expr, /c:GetOverlayCount\(\)>=1/);
  assert.match(expr, /c:GetAttackAnnouncedCount\(\)==0/);
  assertConstantsValid("able-and-metadata", expr);

  assert.throws(() => expression({ able: ["SPECIAL_SUMMON_FOOBAR"] }, ctx), Unwritten);
});

test("filters never wrap dynamic e/tp expressions into aux.TargetBoolFunction or aux.FilterBoolFunction", () => {
  const script = makeScript();
  const tf = targetFunction(script, { controller: "OWN" }, "tg");
  assert.match(tf, /^s\.tg$/);
  const ff = filterWithArgs(script, { able: ["SPECIAL_SUMMON"] }, { tp: "tp", effect: "e" }, "spfilter");
  assert.equal(ff.fn, "s.spfilter");
  assert.deepEqual(ff.args, ["e", "tp"]);
  assert.match(script.render(), /function s\.spfilter\(c,e,tp\)/);
});

test("filters handle needs with nested ec binding, relations ORIGINAL_LEVEL_RANK_LINK, among COUNTED1, and except", () => {
  const script = makeScript(84031736, "RelTest");
  const need: Need = {
    count: 1,
    targetable: false,
    from: { own: ["MZONE"] },
    card: { numbers: { SEQUENCE: { is: [2] } } },
  };
  const { fn, args } = filterWithArgs(
    script,
    {
      archetypes: [0x1d8],
      able: ["GRAVE_AS_COST"],
      needs: [
        {
          count: 1,
          targetable: true,
          from: { own: ["GRAVE"] },
          card: {
            relations: [
              { property: "ORIGINAL_ATTRIBUTE", differsFrom: { who: "CHECKED_CARD" } },
              { property: "ORIGINAL_LEVEL_RANK_LINK", differsFrom: { who: "CHECKED_CARD" } },
            ],
            except: [{ who: "CHECKED_CARD" }],
          },
        },
      ],
      among: [{ ref: "COUNTED1" }],
    },
    { self: "e:GetHandler()", tp: "tp", effect: "e", counted: [need] },
    "costfilter",
  );
  const rendered = script.render();
  assert.match(rendered, /function s\.lvrklk\(c\)/);
  assert.match(rendered, /s\.cfilter\(c,ec\)/);
  assert.match(rendered, /c:GetOriginalAttribute\(\)&ec:GetOriginalAttribute\(\)==0/);
  assert.match(rendered, /c~=ec/);
  assert.match(rendered, /Duel\.GetMatchingGroup\(s\.cfilter\d*,tp,LOCATION_MZONE,0,nil\):IsContains\(c\)/);
  assert.ok(fn.startsWith("s.costfilter"));
  assert.deepEqual(args, ["tp"]);
  assertConstantsValid("nested-needs-relations", rendered);
});

test("subgroupCheck selects standard aux helpers and builds custom combined gcheck functions", () => {
  const script = makeScript();
  assert.deepEqual(subgroupCheck(script, { distinctBy: "NAME" }), { fn: "aux.dncheck", args: [] });
  assert.deepEqual(subgroupCheck(script, { distinctBy: "ATTRIBUTE" }), { fn: "aux.dabcheck", args: [] });
  assert.deepEqual(subgroupCheck(script, { distinctBy: "RACE" }), { fn: "aux.drccheck", args: [] });
  assert.deepEqual(subgroupCheck(script, { distinctBy: "LEVEL" }), { fn: "aux.dlvcheck", args: [] });
  assert.deepEqual(subgroupCheck(script, { distinctBy: "RANK" }), { fn: "aux.drkcheck", args: [] });
  assert.deepEqual(subgroupCheck(script, { sameBy: "ATTRIBUTE" }), { fn: "aux.SameValueCheck", args: ["Card.GetAttribute"] });
  assert.deepEqual(subgroupCheck(script, { freeMzone: true, tp: "tp" }), { fn: "aux.mzctcheck", args: ["tp"] });
  assert.deepEqual(subgroupCheck(script, { freeMzone: true, freeMzoneReason: "RELEASE", tp: "tp" }), {
    fn: "aux.mzctcheckrel",
    args: ["tp"],
  });
  assert.deepEqual(
    subgroupCheck(script, {
      pair: [{ attributes: ["DARK"] }, { attributes: ["LIGHT"] }],
    }),
    { fn: "aux.gfcheck", args: ["Card.IsAttribute", "ATTRIBUTE_DARK", "ATTRIBUTE_LIGHT"] },
  );

  const combined = subgroupCheck(script, {
    distinctBy: "NAME",
    freeMzone: true,
    sum: { number: "LEVEL", value: 8, cmp: "EQUAL" },
    tp: "tp",
  });
  assert.equal(combined.fn, "s.gcheck");
  assert.deepEqual(combined.args, ["tp"]);
  const rendered = script.render();
  assert.match(rendered, /aux\.dncheck\(sg\) and Duel\.GetMZoneCount\(tp,sg\)>0 and sg:GetSum\(Card\.GetLevel\)==8/);
  assertConstantsValid("subgroup-combined", rendered);
});

// ---- Unit tests: conditions.ts ----

test("conditions, values, cardRefs, and comparisons compile cleanly with valid constants", () => {
  const script = makeScript();
  const ctx: ConditionContext = {
    script,
    tp: "tp",
    e: "e",
    eg: "eg",
    ep: "ep",
    ev: "ev",
    re: "re",
    r: "r",
    rp: "rp",
    checked: "c",
    bindings: Bindings.fromRecord({
      TARGET: { expr: "tc", kind: "card", origin: "target" },
      CHOSEN1: { expr: "g1", kind: "group", origin: "part" },
    }),
    summonPlayer: "sp",
  };
  const lua = conditions(
    [
      { eventCards: { count: 1, card: { summonedByPlayer: "OWN", states: ["NOT_SELF"] } } },
      { phase: ["MAIN1", "BATTLE", "DAMAGE_CAL"] },
      { damageCalculated: true },
      { canEnterBattlePhase: true },
      { chainLinks: 1 },
      { chainNamesUnique: true },
      { fieldSpell: { name: 47355498, player: "OWN" } },
      { contains: { group: { who: "CHAIN_LINK_TARGETS" }, card: { who: "THIS_CARD" } } },
      { same: [{ who: "ATTACKER" }, { who: "THIS_CARD" }] },
      { reasons: ["EFFECT", "DESTROY"] },
      { player: { which: "REASON", is: "OPPONENT" } },
      { playerAffectedBy: { player: "OWN", effect: "59822133" } },
      { canDraw: { player: "OWN", count: 2 } },
      { canPayLP: { amount: 1000 } },
      { playerCan: { move: { move: "TO_GRAVE", cards: { deckTop: { count: 3 } } } } },
      { necroValley: "DOESNT_APPLY" },
      { costChecked: true },
      { effectIs: ["ACTIVATE"] },
      { stillOnChain: { ref: "TARGET" } },
      { stillOnChain: { who: "PREVIOUS_CHAIN_LINK_CARD" } },
      { oneOfEach: { in: { who: "EVENT_CARDS" }, attributes: ["EARTH", "WATER"] } },
      { chainLink: { link: "PREVIOUS", types: ["MONSTER"], from: ["MZONE"], negatable: "ACTIVATION", card: { archetypes: [0x10] } } },
      {
        compare: {
          value: {
            add: [
              { divide: [{ lifePoints: "OPPONENT" }, 2], round: "UP" },
              {
                when: [{ exists: { who: "EQUIPPED_MONSTER" } }],
                then: { sum: { cards: { all: { from: { own: ["MZONE"] }, card: { states: ["FACEUP"] } } }, number: "BASE_ATTACK" } },
                otherwise: { smallest: [{ countOf: { freeZones: { own: ["MZONE"] }, forExtraDeck: false } }, 2] },
              },
            ],
          },
          is: "AT_LEAST",
          to: {
            countOf: {
              different: { cards: { ref: "CHOSEN1" }, by: "ATTRIBUTE" },
            },
          },
        },
      },
      {
        compare: {
          value: { memory: { flag: "THIS_CARD" }, player: "SUMMONING_PLAYER", count: true },
          is: "EQUAL",
          to: 0,
        },
      },
    ],
    ctx,
  );
  assert.match(lua, /eg:IsExists\(s\.egfilter,1,e:GetHandler\(\),tp\)/);
  assert.match(lua, /Duel\.IsBattlePhase\(\)/);
  assert.match(lua, /Duel\.GetCurrentPhase\(\)==PHASE_DAMAGE_CAL/);
  assert.match(lua, /Duel\.IsDamageCalculated\(\)/);
  assert.match(lua, /Duel\.IsAbleToEnterBP\(\)/);
  assert.match(lua, /Duel\.GetCurrentChain\(\)<=1/);
  assert.match(lua, /Duel\.CheckChainUniqueness\(\)/);
  assert.match(lua, /Duel\.IsEnvironment\(47355498,tp,LOCATION_FZONE\)/);
  assert.match(lua, /Duel\.GetTargetsRelateToChain\(\):IsContains\(e:GetHandler\(\)\)/);
  assert.match(lua, /Duel\.GetAttacker\(\)==e:GetHandler\(\)/);
  assert.match(lua, /Duel\.CheckLPCost\(tp,1000\)/);
  assert.match(lua, /Duel\.IsPlayerCanDiscardDeck\(tp,3\)/);
  assert.match(lua, /not Duel\.IsPlayerAffectedByEffect\(tp,EFFECT_NECRO_VALLEY\)/);
  assert.match(lua, /tc:IsRelateToChain\(\)/);
  assert.match(lua, /math\.ceil\(Duel\.GetLP\(1-tp\)\/2\)/);
  assert.match(lua, /GetSum\(Card\.GetBaseAttack\)/);
  assert.match(lua, /g1:GetClassCount\(Card\.GetAttribute\)/);
  assert.match(lua, /Duel\.GetFlagEffect\(sp,id\)==0/);
  assert.equal(compareExpr({ value: { holds: [{ turn: "OWN" }] }, is: "EQUAL", to: 1 }, ctx), "(((Duel.GetTurnPlayer()==tp) and 1 or 0))==1");
  assert.equal(valueExpr({ fieldId: { ref: "TARGET" } }, ctx), "tc:GetFieldID()");
  assert.equal(cardRefExpr({ cards: [{ who: "THIS_CARD" }, { ref: "TARGET" }] }, ctx), "Group.FromCards(e:GetHandler(),tc)");
  assertConstantsValid("conditions", `${lua}\n${script.render()}`);
});

// ---- koishipro-core.js duel harness ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, TO_M2: 2, TO_EP: 3 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
  desc?: number;
}

interface IdleMsg {
  activatableCards: IdleCard[];
  battlePhase?: boolean;
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (const player of [0, 1]) {
        for (let i = 0; i < 10; i++) d.newCard({ ...makeCard(1184620, DECK, i, player), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) =>
        "spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++) : undefined;
      const advancor = CombinedAdvancor(idleAdv, ...advancors, SummonPlaceAdvancor(), NoEffectAdvancor());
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

// Card codes from cards.cdb
const LANPHORHYNCHUS = 77637979; // Link-2 (Bottom-Left, Bottom-Right arrows)
const KOJIKOCY = 1184620; // EARTH Warrior 1500/1200
const ALEXANDRITE = 43096270; // LIGHT Dragon 2000/100
const SUMMONED_SKULL = 70781052; // DARK Fiend 2500/1200
const FLAME_MANIPULATOR = 34460851; // FIRE Spellcaster 900/1000
const WATER_OMOTICS = 2483611; // WATER Aqua 1400/1200
const ROTA = 32807846; // Normal Spell ID
const DARK_HOLE = 53129443; // Normal Spell ID
const KURIBOH = 40640057; // Quick-effect / trigger host ID
const ASH_HOST = 14558127;

// ---- 5 live koishipro-core.js duels ----

test("duel 1: LINKED_TO_THIS and LINKED identify monsters linked to a Link Monster in EMZ", () => {
  // Put Lanphorhyncus in EMZ sequence 5 (points to MMZ 0 and MMZ 2), Kojikocy in MMZ 0 (linked) & MMZ 1 (unlinked).
  // Give Kojikocy #1 (seq 0) vs #2 (seq 1) check via Lanphorhyncus boosting LINKED_TO_THIS+LINKED by +500 ATK.
  const s = makeScript(LANPHORHYNCHUS, "LanphTest");
  const tgFn = targetFunction(s, { states: ["LINKED", "LINKED_TO_THIS"] }, "atktg");
  s.effect([
    "SetType(EFFECT_TYPE_FIELD)",
    "SetCode(EFFECT_UPDATE_ATTACK)",
    "SetRange(LOCATION_MZONE)",
    "SetTargetRange(LOCATION_MZONE,0)",
    `SetTarget(${tgFn})`,
    "SetValue(500)",
  ]);
  const script = s.render();
  assertConstantsValid("duel1", script);

  const { duel, errors } = runDuel(
    { [LANPHORHYNCHUS]: script },
    [
      makeCard(LANPHORHYNCHUS, MZONE, 5),
      makeCard(ALEXANDRITE, MZONE, 0),
      makeCard(KOJIKOCY, MZONE, 1),
      makeCard(KOJIKOCY, MZONE, 2),
    ],
    [],
    () => undefined,
  );
  try {
    assert.deepEqual(errors, []);
    const field = duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0xffff });
    const bySeq = Object.fromEntries((field.cards ?? []).map((c, i) => [i, c]));
    assert.equal(bySeq[0]?.attack, 2500, "MMZ 0 linked to EMZ 5 gains +500");
    assert.equal(bySeq[1]?.attack, 1500, "MMZ 1 unlinked stays base 1500");
    assert.equal(bySeq[2]?.attack, 2000, "MMZ 2 linked to EMZ 5 gains +500");
  } finally {
    duel.endDuel();
  }
});

test("duel 2: chainLink.declaredFrom catches a Deck-search SetOperationInfo in live chain response", () => {
  const sSearcher = makeScript(ROTA, "SearchSpell");
  sSearcher.effect([
    "SetCategory(CATEGORY_TOHAND+CATEGORY_SEARCH)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${sSearcher.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return Duel.IsExistingMatchingCard(Card.IsAbleToHand,tp,LOCATION_DECK,0,1,nil) end",
      "Duel.SetOperationInfo(0,CATEGORY_TOHAND,nil,1,tp,LOCATION_DECK)",
    ])})`,
    `SetOperation(${sSearcher.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local g=Duel.SelectMatchingCard(tp,Card.IsAbleToHand,tp,LOCATION_DECK,0,1,1,nil)",
      "if #g>0 then Duel.SendtoHand(g,nil,REASON_EFFECT) end",
    ])})`,
  ]);

  const sGYGrab = makeScript(DARK_HOLE, "NonDeckSpell");
  sGYGrab.effect([
    "SetCategory(CATEGORY_TOHAND)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${sGYGrab.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return true end",
      "Duel.SetOperationInfo(0,CATEGORY_TOHAND,nil,1,tp,LOCATION_GRAVE)",
    ])})`,
    `SetOperation(${sGYGrab.fn("op", "e,tp,eg,ep,ev,re,r,rp", [])})`,
  ]);

  const sAsh = makeScript(ASH_HOST, "DeclTest");
  const condExpr = conditions(
    [{ chainLink: { declaredFrom: { category: ["TOHAND"], places: ["DECK"] } } }],
    { script: sAsh, tp: "tp", e: "e", eg: "eg", ep: "ep", ev: "ev", re: "re", r: "r", rp: "rp" },
  );
  sAsh.effect([
    "SetCategory(CATEGORY_DISABLE)",
    "SetType(EFFECT_TYPE_QUICK_O)",
    "SetCode(EVENT_CHAINING)",
    "SetRange(LOCATION_HAND)",
    `SetCondition(${sAsh.fn("discon", "e,tp,eg,ep,ev,re,r,rp", [`return ${condExpr}`])})`,
    `SetTarget(${sAsh.fn("distg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return true end",
      "Duel.SetOperationInfo(0,CATEGORY_DISABLE,eg,1,0,0)",
    ])})`,
    `SetOperation(${sAsh.fn("op", "e,tp,eg,ep,ev,re,r,rp", ["Duel.NegateEffect(ev)"])})`,
  ]);

  const ashChainTracker: number[] = [];
  let chainedOnDeck = false;
  const chainAdv: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: IdleCard[];
        prepareResponse(opt?: IdleCard | null): Uint8Array;
      };
      ashChainTracker.push(m.chains.length);
      const ash = at(m.chains, ASH_HOST);
      if (ash) {
        chainedOnDeck = true;
        return m.prepareResponse(ash);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };

  // Non-Deck spell should NOT trigger Ash condition
  const gyRes = runDuel(
    { [DARK_HOLE]: sGYGrab.render(), [ASH_HOST]: sAsh.render() },
    [makeCard(DARK_HOLE, HAND, 0, 0), makeCard(ASH_HOST, HAND, 0, 1)],
    [chainAdv, SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, DARK_HOLE)!) : undefined),
  );
  gyRes.duel.endDuel();
  assert.deepEqual(gyRes.errors, []);
  assert.equal(chainedOnDeck, false, "GY search must NOT satisfy declaredFrom DECK");

  // Deck search spell SHOULD trigger Ash condition & negate the search
  const deckRes = runDuel(
    { [ROTA]: sSearcher.render(), [ASH_HOST]: sAsh.render() },
    [makeCard(ROTA, HAND, 0, 0), makeCard(ASH_HOST, HAND, 0, 1)],
    [chainAdv, SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(deckRes.errors, []);
    assert.equal(chainedOnDeck, true, "Deck search MUST trigger declaredFrom DECK");
    const hand0 = deckRes.duel.queryFieldCard({ player: 0, location: HAND, queryFlag: 0x1 });
    assert.equal((hand0.cards ?? []).filter(Boolean).length, 0, "search negated by Ash");
  } finally {
    deckRes.duel.endDuel();
  }
});

test("duel 3: subgroupCheck aux.dabcheck enforces selecting monsters with different Attributes", () => {
  const s = makeScript(ROTA, "SubgroupTest");
  const { fn, args } = subgroupCheck(s, { distinctBy: "ATTRIBUTE" });
  const extra = args.length ? `,${args.join(",")}` : "";
  const filterArg: CardFilter = { types: ["MONSTER"] };
  const f = filterFunction(s, filterArg, {}, "mfilter");
  s.effect([
    "SetCategory(CATEGORY_DESTROY)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      `local g=Duel.GetMatchingGroup(${f},tp,LOCATION_MZONE,0,nil)`,
      `if chk==0 then return g:CheckSubGroup(${fn},2,2${extra}) end`,
      `Duel.Hint(HINT_SELECTMSG,tp,HINTMSG_DESTROY)`,
      `local sg=g:SelectSubGroup(tp,${fn},false,2,2${extra})`,
      "Duel.SetTargetCard(sg)",
      "Duel.SetOperationInfo(0,CATEGORY_DESTROY,sg,#sg,0,0)",
    ])})`,
    `SetOperation(${s.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local g=Duel.GetTargetsRelateToChain()",
      "if #g>0 then Duel.Destroy(g,REASON_EFFECT) end",
    ])})`,
  ]);

  // Only 2 EARTH monsters -> cannot activate (needs 2 different attributes)
  const failRes = runDuel(
    { [ROTA]: s.render() },
    [makeCard(ROTA, HAND, 0), makeCard(KOJIKOCY, MZONE, 0), makeCard(KOJIKOCY, MZONE, 1)],
    [],
    (idle) => {
      assert.equal(!!at(idle.activatableCards, ROTA), false);
      return undefined;
    },
  );
  failRes.duel.endDuel();
  assert.deepEqual(failRes.errors, []);

  // 1 EARTH + 1 LIGHT -> activates and destroys both
  const okRes = runDuel(
    { [ROTA]: s.render() },
    [makeCard(ROTA, HAND, 0), makeCard(KOJIKOCY, MZONE, 0), makeCard(ALEXANDRITE, MZONE, 1)],
    [SelectCardAdvancor({ code: KOJIKOCY }, { code: ALEXANDRITE })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(okRes.errors, []);
    const mzone = okRes.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.equal((mzone.cards ?? []).filter((c) => c?.code).length, 0);
  } finally {
    okRes.duel.endDuel();
  }
});

test("duel 4: nested needs and relations ORIGINAL_ATTRIBUTE resolve ec without shadowing c", () => {
  const s = makeScript(ROTA, "NeedsRelTest");
  const { fn, args } = filterWithArgs(
    s,
    {
      types: ["MONSTER"],
      needs: [
        {
          count: 1,
          targetable: false,
          from: { own: ["GRAVE"] },
          card: {
            types: ["MONSTER"],
            relations: [{ property: "ORIGINAL_ATTRIBUTE", differsFrom: { who: "CHECKED_CARD" } }],
          },
        },
      ],
    },
    { self: "e:GetHandler()", tp: "tp", effect: "e" },
    "cfilter",
  );
  const extra = args.length ? `,${args.join(",")}` : "";
  s.effect([
    "SetCategory(CATEGORY_TOGRAVE)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      `if chk==0 then return Duel.IsExistingMatchingCard(${fn},tp,LOCATION_MZONE,0,1,nil${extra}) end`,
    ])})`,
    `SetOperation(${s.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      `local g=Duel.SelectMatchingCard(tp,${fn},tp,LOCATION_MZONE,0,1,1,nil${extra})`,
      "if #g>0 then Duel.SendtoGrave(g,REASON_EFFECT) end",
    ])})`,
  ]);

  // FIRE on field, FIRE in GY -> same original attribute -> cannot activate
  const sameAttr = runDuel(
    { [ROTA]: s.render() },
    [makeCard(ROTA, HAND, 0), makeCard(FLAME_MANIPULATOR, MZONE, 0), makeCard(FLAME_MANIPULATOR, GRAVE, 0)],
    [],
    (idle) => {
      assert.equal(!!at(idle.activatableCards, ROTA), false);
      return undefined;
    },
  );
  sameAttr.duel.endDuel();
  assert.deepEqual(sameAttr.errors, []);

  // FIRE on field, WATER in GY -> different original attribute -> activates & sends FIRE to GY
  const diffAttr = runDuel(
    { [ROTA]: s.render() },
    [makeCard(ROTA, HAND, 0), makeCard(FLAME_MANIPULATOR, MZONE, 0), makeCard(WATER_OMOTICS, GRAVE, 0)],
    [SelectCardAdvancor({ code: FLAME_MANIPULATOR })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(diffAttr.errors, []);
    const mzone = diffAttr.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.equal((mzone.cards ?? []).filter((c) => c?.code).length, 0);
  } finally {
    diffAttr.duel.endDuel();
  }
});

test("duel 5: phase BATTLE with OWN_BATTLING_MONSTER, OPPONENT_BATTLING_MONSTER, and compareExpr works on attack", () => {
  const s = makeScript(KURIBOH, "BattleCondTest");
  const condLua = conditions(
    [
      { phase: ["BATTLE"] },
      { exists: { who: "OWN_BATTLING_MONSTER" } },
      { exists: { who: "OPPONENT_BATTLING_MONSTER" } },
      {
        compare: {
          value: { number: "ATTACK", of: { who: "OPPONENT_BATTLING_MONSTER" } },
          is: "MORE",
          to: { number: "ATTACK", of: { who: "OWN_BATTLING_MONSTER" } },
        },
      },
    ],
    { script: s, tp: "tp", e: "e", eg: "eg", ep: "ep", ev: "ev", re: "re", r: "r", rp: "rp" },
  );
  s.effect([
    "SetType(EFFECT_TYPE_QUICK_O)",
    "SetCode(EVENT_ATTACK_ANNOUNCE)",
    "SetRange(LOCATION_MZONE)",
    "SetCountLimit(1)",
    `SetCondition(${s.fn("atkcon", "e,tp,eg,ep,ev,re,r,rp", [`return ${condLua}`])})`,
    `SetOperation(${s.fn("atkop", "e,tp,eg,ep,ev,re,r,rp", ["Duel.NegateAttack()"])})`,
  ]);

  let attacked = false;
  let negated = false;
  const battleAdv: Advancor = (msg) => {
    if ("attackableCards" in msg) {
      const m = msg as unknown as { attackableCards: IdleCard[]; prepareResponse(t: number, opt?: IdleCard): Uint8Array };
      const koji = at(m.attackableCards, KOJIKOCY);
      if (!attacked && koji) {
        attacked = true;
        return m.prepareResponse(BATTLE.ATTACK, koji);
      }
      return m.prepareResponse(BATTLE.TO_M2);
    }
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const k = at(m.chains, KURIBOH);
      if (k) {
        negated = true;
        return m.prepareResponse(k);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };

  // Player 0 has Kuriboh + Kojikocy (1500) attacking Player 1's Summoned Skull (2500) -> opp ATK > own ATK -> triggers & negates!
  const { duel, errors } = runDuel(
    { [KURIBOH]: s.render() },
    [
      makeCard(KURIBOH, MZONE, 0, 0),
      makeCard(KOJIKOCY, MZONE, 1, 0),
      makeCard(SUMMONED_SKULL, MZONE, 0, 1),
    ],
    [battleAdv, SelectCardAdvancor({ code: SUMMONED_SKULL })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.TO_EP); // Turn 1 cannot enter BP
      if (step === 1) return idle.prepareResponse(IDLE.TO_EP); // Turn 2 Opp ends turn
      if (step === 2) return idle.prepareResponse(IDLE.TO_BP); // Turn 3 enters BP
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(attacked, true);
    assert.equal(negated, true, "Battle Condition triggered when opponent battling monster ATK > own");
  } finally {
    duel.endDuel();
  }
});
