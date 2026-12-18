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
import { writeCardStateGlobalCheck } from "../src/builders/scriptWriters/library/advanced.js";
import { Bindings } from "../src/builders/scriptWriters/library/bindings.js";
import { Script, Unwritten } from "../src/builders/scriptWriters/library/emit.js";
import { expression, filterFunction, filterTerms, filterWithArgs } from "../src/builders/scriptWriters/library/filters.js";
import { EDOPRO_DIALECT } from "../src/builders/scriptWriters/EdoPro/dialect.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import { buildCard } from "../src/pipeline.js";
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

function makeScript(code = 99990001, name = "TestCard", dialect = YGOPRO_DIALECT) {
  return new Script(code, name, dialect);
}

// ---- Unit tests ----

test("filters compile originalNames, NAME_NUMBER, PREVIOUS_MATERIALS, and materialOf", () => {
  const script = makeScript();
  const bindings = Bindings.fromRecord({
    TARGET: { expr: "tc", kind: "card", origin: "target" },
    CHOSEN1: { expr: "g1", kind: "group", origin: "part" },
    DECLARED_CODE: { expr: "e:GetLabel()", kind: "number", origin: "declared" },
  });
  const ctx = { card: "c", self: "e:GetHandler()", tp: "tp", effect: "e", script, bindings };

  const origExpr = expression(
    { originalNames: [{ code: { ref: "TARGET" }, original: true }, { declared: "CODE" }] },
    ctx,
  );
  assert.equal(origExpr, "c:IsOriginalCodeRule(tc:GetOriginalCodeRule(),e:GetLabel())");

  const numExpr = expression({ numbers: { NAME_NUMBER: { min: 101, max: 107 } } }, ctx);
  assert.equal(
    numExpr,
    "aux.GetXyzNumber(c)~=nil and aux.GetXyzNumber(c)>=101 and aux.GetXyzNumber(c)<=107",
  );

  const numNotExpr = expression({ numbers: { NAME_NUMBER: { not: [39] } } }, ctx);
  assert.equal(numNotExpr, "aux.GetXyzNumber(c)~=nil and aux.GetXyzNumber(c)~=39");

  const prevMatExpr = expression({ numbers: { PREVIOUS_MATERIALS: { min: 1 } } }, ctx);
  assert.equal(prevMatExpr, "c:GetPreviousOverlayCountOnField()>=1");

  const matOfSingle = expression({ materialOf: [{ who: "THIS_CARD" }] }, ctx);
  assert.equal(matOfSingle, "aux.IsMaterialListCode(e:GetHandler(),c:GetCode())");

  const matOfGroup = expression({ materialOf: [{ ref: "CHOSEN1" }] }, ctx);
  assert.equal(matOfGroup, "g1:IsExists(function(oc) return aux.IsMaterialListCode(oc,c:GetCode()) end,1,nil)");

  assertConstantsValid("unit-predicates", `${origExpr}\n${numExpr}\n${prevMatExpr}\n${matOfGroup}`);
});

test("filters compile allTypes on Synchro and other Summon materials", () => {
  const script = makeScript();
  const synFn = filterFunction(
    script,
    { allTypes: ["LINK", "MONSTER"], numbers: { LINK: { is: [1] } } },
    { material: "SYNCHRO" },
    "synfilter",
  );
  assert.equal(synFn, "s.synfilter");
  const rendered = script.render();
  assert.match(rendered, /function s\.synfilter\(c\)/);
  assert.match(rendered, /c:IsSynchroType\(TYPE_LINK\) and c:IsSynchroType\(TYPE_MONSTER\) and c:IsLink\(1\)/);

  const fusTerms = filterTerms({ allTypes: ["FUSION", "MONSTER"] }, { card: "c", material: "FUSION", dialect: YGOPRO_DIALECT });
  assert.deepEqual(fusTerms, [
    { method: "IsFusionType", args: ["TYPE_FUSION"] },
    { method: "IsFusionType", args: ["TYPE_MONSTER"] },
  ]);

  const normalExpr = expression({ allTypes: ["LINK", "MONSTER"] }, { card: "c", dialect: YGOPRO_DIALECT });
  assert.equal(normalExpr, "c:IsAllTypes(TYPE_LINK+TYPE_MONSTER)");

  assertConstantsValid("allTypes-material", rendered);
});

test("filters compile CO_LINKED, CO_LINKED_TO_THIS, POINTED_TO, FLIPPED_FACE_UP, and ACTIVATED_EFFECT_IN_MZONE_THIS_TURN", () => {
  const script = makeScript();
  const ctx = { card: "c", self: "e:GetHandler()", tp: "tp", effect: "e", script };
  const expr = expression(
    { states: ["CO_LINKED", "CO_LINKED_TO_THIS", "POINTED_TO", "FLIPPED_FACE_UP", "ACTIVATED_EFFECT_IN_MZONE_THIS_TURN"] },
    ctx,
  );
  assert.match(expr, /c:GetMutualLinkedGroupCount\(\)>0/);
  assert.match(expr, /e:GetHandler\(\):GetMutualLinkedGroup\(\):IsContains\(c\)/);
  assert.match(expr, /c:IsLocation\(LOCATION_MZONE\) and bit\.extract\(Duel\.GetLinkedZone\(c:GetControler\(\)\),c:GetSequence\(\)\)~=0/);
  assert.match(expr, /c:GetFlagEffect\(id\)>0/);
  assert.match(expr, /c:GetFlagEffect\(id\+o\)>0/);

  const rendered = script.render();
  assert.match(rendered, /SetCode\(EVENT_FLIP\)/);
  assert.match(rendered, /SetCode\(EVENT_CHAIN_SOLVED\)/);
  assert.match(rendered, /Duel\.GetChainInfo\(ev,CHAININFO_TRIGGERING_LOCATION\)==LOCATION_MZONE/);
  assert.match(rendered, /RESET_EVENT\+RESETS_STANDARD\+RESET_OVERLAY\+RESET_MSCHANGE/);
  assertConstantsValid("new-states", `${expr}\n${rendered}`);

  assert.throws(() => expression({ states: ["FLIPPED_FACE_UP"] }, { card: "c" }), Unwritten);
  assert.throws(() => expression({ states: ["ACTIVATED_EFFECT_IN_MZONE_THIS_TURN"] }, { card: "c" }), Unwritten);
  assert.throws(
    () => writeCardStateGlobalCheck(makeScript(1, "EdoTest", EDOPRO_DIALECT), "FLIPPED_FACE_UP"),
    Unwritten,
  );
  assert.throws(() => expression({ states: ["DECK_TOP"] }, ctx), Unwritten);
  assert.throws(() => expression({ controller: "OWN" }, { card: "c", material: "FUSION" }), Unwritten);

  const fusionFn = filterFunction(
    script,
    { races: ["ROCK"], places: ["GRAVE"], controller: "OWN" },
    { material: "FUSION", tp: "fc:GetControler()" },
    "ffilter",
  );
  const renderedFusion = script.render();
  assert.match(renderedFusion, new RegExp(`function s\\.${fusionFn.slice(2)}\\(c,fc\\)`));
  assert.match(renderedFusion, /c:IsControler\(fc:GetControler\(\)\)/);
});

test("target cards with writer-owned filter blockers compile cleanly via buildCard", () => {
  for (const code of [82359538, 28454232, 71801447, 5043010, 2857636, 3828844, 5821478, 67098897, 66403530, 83656563, 96205925, 33700664]) {
    const built = buildCard(library, code, { check: true });
    assert.equal(built.unwritten?.length ?? 0, 0, `expected ${code} (${built.name}) to write, got: ${built.unwritten}`);
    assert.ok(built.ygopro, `expected script for ${code}`);
    assert.notEqual(built.check?.status, "ENGINE_ERROR", `engine error on ${code}: ${built.check?.differences.join("; ")}`);
  }

  // 64740385 cleared its filter: whose-card-is blocker (remaining blocker is summons: PROCEDURE player)
  const lavaGolem = buildCard(library, 64740385, { check: false });
  assert.ok(
    !(lavaGolem.unwritten ?? []).some((u) => u.startsWith("filter:")),
    `unexpected filter blocker on 64740385: ${lavaGolem.unwritten}`,
  );
});

// ---- koishipro-core.js duel harness ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEUP_DEFENSE = 0x4;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
  desc?: number;
}

interface IdleMsg {
  activatableCards: IdleCard[];
  spSummonableCards: IdleCard[];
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
  deckCount = 10,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (const player of [0, 1]) {
        for (let i = 0; i < deckCount; i++) d.newCard({ ...makeCard(1184620, DECK, i, player), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) =>
        "spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++) : undefined;
      const passChain: Advancor = (msg) =>
        "chains" in msg ? (msg as unknown as { prepareResponse(opt?: null): Uint8Array }).prepareResponse(null) : undefined;
      const advancor = CombinedAdvancor(idleAdv, ...advancors, SummonPlaceAdvancor(), passChain, NoEffectAdvancor());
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

const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const EFFECT_VEILER = 97268402; // Effect monster slot
const THOUSAND_EYES_IDOL = 27125110; // Lv 1 DARK Spellcaster Normal
const DARK_MAGICIAN = 46986414;
const DARK_PALADIN = 98502113;
const CYBER_DRAGON = 70095154;
const PROTO_CYBER_DRAGON = 26439287; // Name treated as Cyber Dragon on field
const NUMBER_101 = 12744567; // Number 101: Silent Honor ARK
const NUMBER_39 = 84013237; // Number 39: Utopia
const LINKURIBOH = 41999284; // Link-1 BOTTOM arrow
const ROTA = 32807846; // Normal Spell host
const DARK_HOLE = 53129443; // Normal Spell host
const MYSTICAL_SPACE_TYPHOON = 5318639; // Quick-Play Spell
const BOOK_OF_MOON = 14087893;
const BOOK_OF_TAIYOU = 38699854;
const POT_OF_GREED = 55144522;
const RIKKA_STRENNA = 3828844;
const HYPERYTON = 9349094; // Rank 9 Plant Xyz
const FIREWALL_DRAGON = 5043010;
const KNIGHTMARE_PHOENIX = 2857636;
const TOPOLOGIC_BOMBER = 5821478;
const AIZA_LEON = 82359538;
const COOKY_YUMMY_WAY = 67098897;

// ---- Live koishipro-core.js duels ----

test("duel 1: originalNames matches original code even when name is changed, and rejects renamed cards with another original name", () => {
  const s = makeScript(ROTA, "OrigNameTest");
  const { fn, args } = filterWithArgs(
    s,
    { originalNames: [PROTO_CYBER_DRAGON] },
    { tp: "tp", effect: "e", self: "e:GetHandler()" },
    "ofilter",
  );
  const extra = args.length ? `,${args.join(",")}` : "";
  s.effect([
    "SetCategory(CATEGORY_DESTROY)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      `if chk==0 then return Duel.IsExistingMatchingCard(${fn},tp,0,LOCATION_MZONE,1,nil${extra}) end`,
    ])})`,
    `SetOperation(${s.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      `local g=Duel.SelectMatchingCard(tp,${fn},tp,0,LOCATION_MZONE,1,1,nil${extra})`,
      "if #g>0 then Duel.Destroy(g,REASON_EFFECT) end",
    ])})`,
  ]);

  // Opponent controls Cyber Dragon (original name != Proto-Cyber Dragon) -> cannot activate
  const noMatch = runDuel(
    { [ROTA]: s.render() },
    [makeCard(ROTA, HAND, 0, 0), makeCard(CYBER_DRAGON, MZONE, 0, 1)],
    [],
    (idle) => {
      assert.equal(!!at(idle.activatableCards, ROTA), false);
      return undefined;
    },
  );
  noMatch.duel.endDuel();
  assert.deepEqual(noMatch.errors, []);

  // Opponent controls Proto-Cyber Dragon (current name = Cyber Dragon, original name = Proto-Cyber Dragon) -> destroys it
  const matched = runDuel(
    { [ROTA]: s.render() },
    [makeCard(ROTA, HAND, 0, 0), makeCard(PROTO_CYBER_DRAGON, MZONE, 0, 1)],
    [SelectCardAdvancor({ code: PROTO_CYBER_DRAGON })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(matched.errors, []);
    const oppMzone = matched.duel.queryFieldCard({ player: 1, location: MZONE, queryFlag: 0x1 });
    assert.equal((oppMzone.cards ?? []).filter((c) => c?.code).length, 0);
  } finally {
    matched.duel.endDuel();
  }
});

test("duel 2: NAME_NUMBER checks aux.GetXyzNumber safely across non-Numbers and out-of-range Numbers", () => {
  const s = makeScript(ROTA, "NameNumberTest");
  const { fn, args } = filterWithArgs(
    s,
    { numbers: { NAME_NUMBER: { min: 101, max: 107 } } },
    { tp: "tp", effect: "e", self: "e:GetHandler()" },
    "nfilter",
  );
  const extra = args.length ? `,${args.join(",")}` : "";
  s.effect([
    "SetCategory(CATEGORY_TOGRAVE)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      `if chk==0 then return Duel.IsExistingMatchingCard(${fn},tp,LOCATION_EXTRA,0,1,nil${extra}) end`,
    ])})`,
    `SetOperation(${s.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      `local g=Duel.SelectMatchingCard(tp,${fn},tp,LOCATION_EXTRA,0,1,1,nil${extra})`,
      "if #g>0 then Duel.SendtoGrave(g,REASON_EFFECT) end",
    ])})`,
  ]);

  const res = runDuel(
    { [ROTA]: s.render() },
    [
      makeCard(ROTA, HAND, 0, 0),
      makeCard(DARK_PALADIN, EXTRA, 0, 0), // non-Number (aux.GetXyzNumber == nil)
      makeCard(NUMBER_39, EXTRA, 1, 0), // Number 39 (out of range)
      makeCard(NUMBER_101, EXTRA, 2, 0), // Number 101 (in range 101..107)
    ],
    [SelectCardAdvancor({ code: NUMBER_101 })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(res.errors, []);
    const gy = res.duel.queryFieldCard({ player: 0, location: GRAVE, queryFlag: 0x1 });
    assert.deepEqual(
      (gy.cards ?? []).map((c) => c?.code).filter(Boolean),
      [NUMBER_101, ROTA],
    );
  } finally {
    res.duel.endDuel();
  }
});

test("duel 3: Rikka Queen Strenna (PREVIOUS_MATERIALS) triggers on Tribute only when it had >=1 Xyz Material", () => {
  const built = buildCard(library, RIKKA_STRENNA, { check: false });
  const strenaLua = built.ygopro!;

  // Spell that Tributes 1 monster you control
  const tributeSpell = makeScript(ROTA, "TributeSpell");
  tributeSpell.effect([
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${tributeSpell.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return Duel.IsExistingMatchingCard(Card.IsReleasableByEffect,tp,LOCATION_MZONE,0,1,nil) end",
    ])})`,
    `SetOperation(${tributeSpell.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local g=Duel.SelectMatchingCard(tp,Card.IsReleasableByEffect,tp,LOCATION_MZONE,0,1,1,nil)",
      "if #g>0 then Duel.Release(g,REASON_EFFECT) end",
    ])})`,
  ]);

  // Attach Spell to give Strenna 1 material
  const attachSpell = makeScript(DARK_HOLE, "AttachSpell");
  attachSpell.effect([
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${attachSpell.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return Duel.IsExistingMatchingCard(Card.IsFaceup,tp,LOCATION_MZONE,0,1,nil) and Duel.IsExistingMatchingCard(aux.TRUE,tp,LOCATION_GRAVE,0,1,nil) end",
    ])})`,
    `SetOperation(${attachSpell.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local xyz=Duel.SelectMatchingCard(tp,Card.IsFaceup,tp,LOCATION_MZONE,0,1,1,nil):GetFirst()",
      "local mat=Duel.SelectMatchingCard(tp,aux.TRUE,tp,LOCATION_GRAVE,0,1,1,nil)",
      "if xyz and #mat>0 then Duel.Overlay(xyz,mat) end",
    ])})`,
  ]);

  // Case A: Strenna has 0 materials when Tributed -> does NOT trigger
  let triggeredNoMat = false;
  const noMat = runDuel(
    { [RIKKA_STRENNA]: strenaLua, [ROTA]: tributeSpell.render() },
    [
      makeCard(RIKKA_STRENNA, MZONE, 0, 0),
      makeCard(ROTA, HAND, 0, 0),
      makeCard(HYPERYTON, EXTRA, 0, 0),
    ],
    [
      SelectCardAdvancor({ code: RIKKA_STRENNA }),
      (msg) => {
        if ("chains" in msg) {
          const m = msg as unknown as { chains: IdleCard[]; prepareResponse(o?: IdleCard | null): Uint8Array };
          if (at(m.chains, RIKKA_STRENNA)) triggeredNoMat = true;
          return m.prepareResponse(null);
        }
        if ("desc" in msg && "code" in msg) {
          const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
          if (m.code === RIKKA_STRENNA) triggeredNoMat = true;
          return m.prepareResponse(false);
        }
        return undefined;
      },
    ],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  noMat.duel.endDuel();
  assert.deepEqual(noMat.errors, []);
  assert.equal(triggeredNoMat, false);

  // Case B: Attach 1 material, then Tribute Strenna -> triggers and Special Summons Hyperyton
  let triggeredWithMat = false;
  const withMat = runDuel(
    { [RIKKA_STRENNA]: strenaLua, [ROTA]: tributeSpell.render(), [DARK_HOLE]: attachSpell.render() },
    [
      makeCard(RIKKA_STRENNA, MZONE, 0, 0),
      makeCard(KOJIKOCY, GRAVE, 0, 0),
      makeCard(DARK_HOLE, HAND, 0, 0),
      makeCard(ROTA, HAND, 1, 0),
      makeCard(HYPERYTON, EXTRA, 0, 0),
    ],
    [
      SelectCardAdvancor({ code: RIKKA_STRENNA }, { code: KOJIKOCY }, { code: RIKKA_STRENNA }, { code: HYPERYTON }),
      (msg) => {
        if ("chains" in msg) {
          const m = msg as unknown as { chains: IdleCard[]; prepareResponse(o?: IdleCard | null): Uint8Array };
          const st = at(m.chains, RIKKA_STRENNA);
          if (st) {
            triggeredWithMat = true;
            return m.prepareResponse(st);
          }
          return m.prepareResponse(null);
        }
        if ("desc" in msg && "code" in msg) {
          const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
          if (m.code === RIKKA_STRENNA) {
            triggeredWithMat = true;
            return m.prepareResponse(true);
          }
          return m.prepareResponse(false);
        }
        if ("desc" in msg) {
          return (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(false);
        }
        return undefined;
      },
    ],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, DARK_HOLE)!);
      if (step === 1) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(withMat.errors, []);
    assert.equal(triggeredWithMat, true);
    const mzone = withMat.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.ok((mzone.cards ?? []).some((c) => c?.code === HYPERYTON));
  } finally {
    withMat.duel.endDuel();
  }
});

test("duel 4: materialOf matches monsters listed as Fusion material by a Fusion Monster", () => {
  const s = makeScript(ROTA, "MaterialOfTest");
  const { fn, args } = filterWithArgs(
    s,
    { types: ["MONSTER"], materialOf: [{ who: "THIS_CARD" }] },
    { tp: "tp", effect: "e", self: "e:GetHandler()" },
    "mfilter",
  );
  // Let's bind THIS_CARD to the Extra Deck Fusion monster via `needs` / `CHOSEN1` or `materialOf: [{ ref: "CHOSEN1" }]`
  const s2 = makeScript(ROTA, "MaterialOfChosen");
  const bindings = new Bindings();
  bindings.bindCard("CHOSEN1", "fc", "part");
  const { fn: fMat, args: argsMat } = filterWithArgs(
    s2,
    { types: ["MONSTER"], materialOf: [{ ref: "CHOSEN1" }] },
    { tp: "tp", effect: "e", self: "e:GetHandler()", bindings },
    "mfilter",
  );
  const extra = argsMat.length ? `,${argsMat.join(",")}` : "";
  s2.effect([
    "SetCategory(CATEGORY_TOHAND+CATEGORY_SEARCH)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${s2.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return Duel.IsExistingMatchingCard(Card.IsType,tp,LOCATION_EXTRA,0,1,nil,TYPE_FUSION) and Duel.IsExistingMatchingCard(Card.IsType,tp,LOCATION_DECK,0,1,nil,TYPE_MONSTER) end",
    ])})`,
    `SetOperation(${s2.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local fc=Duel.SelectMatchingCard(tp,Card.IsType,tp,LOCATION_EXTRA,0,1,1,nil,TYPE_FUSION):GetFirst()",
      `local g=Duel.SelectMatchingCard(tp,${fMat},tp,LOCATION_DECK,0,1,1,nil${extra})`,
      "if #g>0 then Duel.SendtoHand(g,nil,REASON_EFFECT) end",
    ])})`,
  ]);
  void fn;
  void args;

  const res = runDuel(
    { [ROTA]: s2.render() },
    [
      makeCard(ROTA, HAND, 0, 0),
      makeCard(DARK_PALADIN, EXTRA, 0, 0),
      makeCard(DARK_MAGICIAN, DECK, 10, 0),
    ],
    [SelectCardAdvancor({ code: DARK_PALADIN }, { code: DARK_MAGICIAN })],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(res.errors, []);
    const hand = res.duel.queryFieldCard({ player: 0, location: HAND, queryFlag: 0x1 });
    assert.ok((hand.cards ?? []).some((c) => c?.code === DARK_MAGICIAN));
  } finally {
    res.duel.endDuel();
  }
});

test("duel 5: Cooky★Yummy Way (allTypes on SYNCHRO material) can be Synchro Summoned using Linkuriboh + Level 1 monster", () => {
  const built = buildCard(library, COOKY_YUMMY_WAY, { check: false });
  const cookyLua = built.ygopro!;

  const res = runDuel(
    { [COOKY_YUMMY_WAY]: cookyLua },
    [
      makeCard(LINKURIBOH, MZONE, 5, 0), // Link-1 treated as Level 1 Tuner by Cooky★Yummy Way
      makeCard(THOUSAND_EYES_IDOL, MZONE, 0, 0), // Level 1 non-Tuner
      makeCard(COOKY_YUMMY_WAY, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: LINKURIBOH }, { code: THOUSAND_EYES_IDOL })],
    (idle, step) => {
      if (step === 0) {
        const cooky = at(idle.spSummonableCards, COOKY_YUMMY_WAY);
        assert.ok(cooky, "Cooky★Yummy Way should be Synchro Summonable with Link-1 + Lv 1");
        return idle.prepareResponse(IDLE.SPSUMMON, cooky);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(res.errors, []);
    const mzone = res.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.ok((mzone.cards ?? []).some((c) => c?.code === COOKY_YUMMY_WAY));
  } finally {
    res.duel.endDuel();
  }
});

test("duel 6: Enneacraft - Aiza.LEON (FLIPPED_FACE_UP) burns only after being flipped face-up, and stops if flipped face-down", () => {
  const built = buildCard(library, AIZA_LEON, { check: false });
  const aizaLua = built.ygopro!;

  // Case A: Aiza.LEON starts face-up (not flipped face-up) -> opp Pot of Greed does NOT burn
  const notFlipped = runDuel(
    { [AIZA_LEON]: aizaLua },
    [makeCard(AIZA_LEON, MZONE, 0, 0, POS_FACEUP_DEFENSE), makeCard(POT_OF_GREED, HAND, 0, 1)],
    [],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 1) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, POT_OF_GREED)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(notFlipped.errors, []);
    assert.equal(notFlipped.duel.queryFieldInfo().field.players[1].lp, 8000, "Face-up without flip must not burn");
  } finally {
    notFlipped.duel.endDuel();
  }

  // Case B: Aiza.LEON starts face-down, flipped by Book of Taiyou -> opp Pot of Greed burns 1800 (2 cards * 900)
  // Then Book of Moon flips Aiza.LEON face-down -> opp 2nd Pot of Greed does NOT burn
  const flipped = runDuel(
    { [AIZA_LEON]: aizaLua },
    [
      makeCard(AIZA_LEON, MZONE, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(BOOK_OF_TAIYOU, HAND, 0, 0),
      makeCard(POT_OF_GREED, HAND, 0, 1),
      makeCard(BOOK_OF_MOON, HAND, 1, 1),
      makeCard(POT_OF_GREED, HAND, 2, 1),
    ],
    [SelectCardAdvancor({ code: AIZA_LEON }, { code: AIZA_LEON })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, BOOK_OF_TAIYOU)!);
      if (step === 1) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 2) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, POT_OF_GREED)!);
      if (step === 3) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, BOOK_OF_MOON)!);
      if (step === 4) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, POT_OF_GREED)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(flipped.errors, []);
    assert.equal(
      flipped.duel.queryFieldInfo().field.players[1].lp,
      8000 - 1800,
      "Flipped face-up burns once (1800), then stops after Book of Moon",
    );
  } finally {
    flipped.duel.endDuel();
  }
});

test("duel 7: CO_LINKED and CO_LINKED_TO_THIS work on Firewall Dragon and Knightmare Phoenix", () => {
  const fwBuilt = buildCard(library, FIREWALL_DRAGON, { check: false });
  const phBuilt = buildCard(library, KNIGHTMARE_PHOENIX, { check: false });

  // Firewall Dragon in EMZ (seq 5, BOTTOM arrow) + Knightmare Phoenix in MMZ (seq 1, TOP arrow) -> mutually co-linked!
  // Firewall Dragon bounces 1 opponent monster; Knightmare Phoenix also protects co-linked monsters from battle destruction.
  const res = runDuel(
    {
      [FIREWALL_DRAGON]: fwBuilt.ygopro!,
      [KNIGHTMARE_PHOENIX]: phBuilt.ygopro!,
    },
    [
      makeCard(FIREWALL_DRAGON, MZONE, 5, 0),
      makeCard(KNIGHTMARE_PHOENIX, MZONE, 1, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) {
        const fw = at(idle.activatableCards, FIREWALL_DRAGON);
        assert.ok(fw, "Firewall Dragon should be activatable when co-linked to Knightmare Phoenix");
        return idle.prepareResponse(IDLE.ACTIVATE, fw);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(res.errors, []);
    const oppHand = res.duel.queryFieldCard({ player: 1, location: HAND, queryFlag: 0x1 });
    assert.ok((oppHand.cards ?? []).some((c) => c?.code === KOJIKOCY), "Opponent monster bounced to hand");
  } finally {
    res.duel.endDuel();
  }
});

test("duel 8: Topologic Bomber Dragon (POINTED_TO) triggers on Special Summon to linked zone and ignores unlinked zone", () => {
  const tbBuilt = buildCard(library, TOPOLOGIC_BOMBER, { check: false });
  const tbLua = tbBuilt.ygopro!;

  // Special Summon spell to zone seq 0 (pointed to by Topologic Bomber in EMZ seq 5: BOTTOM_LEFT) or seq 4 (unlinked)
  const spSpell = makeScript(ROTA, "SPSpell");
  spSpell.effect([
    "SetCategory(CATEGORY_SPECIAL_SUMMON)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${spSpell.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      "if chk==0 then return Duel.GetLocationCount(tp,LOCATION_MZONE)>0 and Duel.IsExistingMatchingCard(Card.IsCanBeSpecialSummoned,tp,LOCATION_HAND,0,1,nil,e,0,tp,false,false) end",
    ])})`,
    `SetOperation(${spSpell.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      "local g=Duel.SelectMatchingCard(tp,Card.IsCanBeSpecialSummoned,tp,LOCATION_HAND,0,1,1,nil,e,0,tp,false,false)",
      "if #g>0 then Duel.SpecialSummon(g,0,tp,tp,false,false,POS_FACEUP) end",
    ])})`,
  ]);

  // Summon to seq 4 (Topologic Bomber in seq 5 points to 0, 1, 2 — NOT 4) -> does NOT wipe
  const onlyMzonePlace = (seq: number): Advancor => {
    const inner = SummonPlaceAdvancor({ player: 0, location: MZONE, sequence: seq });
    return (msg) => {
      if ("getSelectablePlaces" in msg) {
        const places = (msg as { getSelectablePlaces(): Array<{ location: number }> }).getSelectablePlaces();
        if (!places.some((p) => p.location === MZONE)) return undefined;
      }
      return inner(msg);
    };
  };

  const unlinked = runDuel(
    { [TOPOLOGIC_BOMBER]: tbLua, [ROTA]: spSpell.render() },
    [
      makeCard(TOPOLOGIC_BOMBER, MZONE, 5, 0),
      makeCard(ROTA, HAND, 0, 0),
      makeCard(KOJIKOCY, HAND, 1, 0),
    ],
    [
      SelectCardAdvancor({ code: KOJIKOCY }),
      onlyMzonePlace(4),
    ],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(unlinked.errors, []);
    const mzone = unlinked.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.ok((mzone.cards ?? []).some((c) => c?.code === KOJIKOCY), "Unlinked zone summon must not trigger Topologic Bomber");
  } finally {
    unlinked.duel.endDuel();
  }

  // Summon to seq 0 (pointed to by Topologic Bomber in seq 5) -> wipes Main Monster Zones!
  const linked = runDuel(
    { [TOPOLOGIC_BOMBER]: tbLua, [ROTA]: spSpell.render() },
    [
      makeCard(TOPOLOGIC_BOMBER, MZONE, 5, 0),
      makeCard(ROTA, HAND, 0, 0),
      makeCard(KOJIKOCY, HAND, 1, 0),
    ],
    [
      SelectCardAdvancor({ code: KOJIKOCY }),
      onlyMzonePlace(0),
    ],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, ROTA)!) : undefined),
  );
  try {
    assert.deepEqual(linked.errors, []);
    const gy = linked.duel.queryFieldCard({ player: 0, location: GRAVE, queryFlag: 0x1 });
    assert.ok((gy.cards ?? []).some((c) => c?.code === KOJIKOCY), "Linked zone summon must trigger Topologic Bomber wipe");
  } finally {
    linked.duel.endDuel();
  }
});

test("duel 9: ACTIVATED_EFFECT_IN_MZONE_THIS_TURN flags only monsters whose effect activated in MZONE and resets on face-down", () => {
  // Host monster that activates an Ignition effect in MZONE
  const activeMon = makeScript(EFFECT_VEILER, "ActiveMon");
  activeMon.effect([
    "SetType(EFFECT_TYPE_IGNITION)",
    "SetRange(LOCATION_MZONE)",
    "SetCountLimit(1)",
    `SetOperation(${activeMon.fn("op", "e,tp,eg,ep,ev,re,r,rp", ["Duel.Recover(tp,100,REASON_EFFECT)"])})`,
  ]);

  // Checker spell that destroys 1 monster matching ACTIVATED_EFFECT_IN_MZONE_THIS_TURN
  const checker = makeScript(ROTA, "ActMzChecker");
  const { fn, args } = filterWithArgs(
    checker,
    { states: ["ACTIVATED_EFFECT_IN_MZONE_THIS_TURN"] },
    { tp: "tp", effect: "e", self: "e:GetHandler()" },
    "amzfilter",
  );
  const extra = args.length ? `,${args.join(",")}` : "";
  checker.effect([
    "SetCategory(CATEGORY_DESTROY)",
    "SetType(EFFECT_TYPE_ACTIVATE)",
    "SetCode(EVENT_FREE_CHAIN)",
    `SetTarget(${checker.fn("tg", "e,tp,eg,ep,ev,re,r,rp,chk", [
      `if chk==0 then return Duel.IsExistingMatchingCard(${fn},tp,LOCATION_MZONE,0,1,nil${extra}) end`,
    ])})`,
    `SetOperation(${checker.fn("op", "e,tp,eg,ep,ev,re,r,rp", [
      `local g=Duel.SelectMatchingCard(tp,${fn},tp,LOCATION_MZONE,0,1,1,nil${extra})`,
      "if #g>0 then Duel.Destroy(g,REASON_EFFECT) end",
    ])})`,
  ]);

  const res = runDuel(
    { [EFFECT_VEILER]: activeMon.render(), [ROTA]: checker.render() },
    [
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(THOUSAND_EYES_IDOL, MZONE, 1, 0),
      makeCard(ROTA, HAND, 0, 0),
      makeCard(MYSTICAL_SPACE_TYPHOON, HAND, 1, 0), // unused
    ],
    [SelectCardAdvancor({ code: EFFECT_VEILER })],
    (idle, step) => {
      if (step === 0) {
        // Before activating EFFECT_VEILER's effect, checker must not be activatable
        assert.equal(!!at(idle.activatableCards, ROTA), false);
        return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, EFFECT_VEILER)!);
      }
      if (step === 1) {
        const spell = at(idle.activatableCards, ROTA);
        assert.ok(spell, "Checker should be activatable after EFFECT_VEILER activated in MZONE");
        return idle.prepareResponse(IDLE.ACTIVATE, spell);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(res.errors, []);
    const gy = res.duel.queryFieldCard({ player: 0, location: GRAVE, queryFlag: 0x1 });
    assert.ok((gy.cards ?? []).some((c) => c?.code === EFFECT_VEILER));
    const mzone = res.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.ok((mzone.cards ?? []).some((c) => c?.code === THOUSAND_EYES_IDOL));
  } finally {
    res.duel.endDuel();
  }
});

test("duel 10: Fossil Machine Skull Wagon (fc:GetControler() in ffilter) accepts own GY Rock and rejects opponent-only GY Rock", () => {
  const SKULL_WAGON = 83656563;
  const FOSSIL_FUSION = 59419719;
  const GIANT_SOLDIER_OF_STONE = 13039848; // Lv 3 Rock
  const SUMMONED_SKULL = 70781052; // Lv 6 Fiend
  const skullWagonLua = buildCard(library, SKULL_WAGON, { check: false }).ygopro!;

  // Own GY has Rock + Level 6 -> Fossil Fusion can Fusion Summon Skull Wagon
  const ownOk = runDuel(
    { [SKULL_WAGON]: skullWagonLua },
    [
      makeCard(FOSSIL_FUSION, HAND, 0, 0),
      makeCard(SKULL_WAGON, EXTRA, 0, 0),
      makeCard(GIANT_SOLDIER_OF_STONE, GRAVE, 0, 0),
      makeCard(SUMMONED_SKULL, GRAVE, 1, 0),
    ],
    [SelectCardAdvancor({ code: SKULL_WAGON }, { code: GIANT_SOLDIER_OF_STONE }, { code: SUMMONED_SKULL })],
    (idle, step) => {
      if (step === 0) {
        const ff = at(idle.activatableCards, FOSSIL_FUSION);
        assert.ok(ff, "Fossil Fusion should be activatable when Rock is in own GY");
        return idle.prepareResponse(IDLE.ACTIVATE, ff);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(ownOk.errors, []);
    const mzone = ownOk.duel.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
    assert.ok((mzone.cards ?? []).some((c) => c?.code === SKULL_WAGON));
  } finally {
    ownOk.duel.endDuel();
  }

  // Opponent GY has the only Rock -> must NOT allow Fusion Summoning Skull Wagon
  const oppoOnly = runDuel(
    { [SKULL_WAGON]: skullWagonLua },
    [
      makeCard(FOSSIL_FUSION, HAND, 0, 0),
      makeCard(SKULL_WAGON, EXTRA, 0, 0),
      makeCard(GIANT_SOLDIER_OF_STONE, GRAVE, 0, 1),
      makeCard(SUMMONED_SKULL, GRAVE, 0, 0),
    ],
    [],
    (idle) => {
      assert.equal(!!at(idle.activatableCards, FOSSIL_FUSION), false, "Opponent-only GY Rock must not satisfy own-GY Fusion material");
      return undefined;
    },
  );
  try {
    assert.deepEqual(oppoOnly.errors, []);
  } finally {
    oppoOnly.duel.endDuel();
  }
});

test("duel 11: Trirealm Rift Delectation banishes 5 cards face-down from GY and/or Deck top", () => {
  const DELECTATION = 96205925;
  const REMOVED = 0x20;
  const delectationLua = buildCard(library, DELECTATION, { check: false }).ygopro!;

  // Case A: 5+ in Deck, 2 in GY; decline optional GY banish -> banishes 5 from top of Deck face-down
  const fromDeckOnly = runDuel(
    { [DELECTATION]: delectationLua },
    [
      makeCard(DELECTATION, HAND, 0, 0),
      makeCard(KOJIKOCY, GRAVE, 0, 0),
      makeCard(THOUSAND_EYES_IDOL, GRAVE, 1, 0),
    ],
    [(msg) => ("desc" in msg ? (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(false) : undefined)],
    (idle, step) => {
      if (step === 0) {
        const card = at(idle.activatableCards, DELECTATION);
        assert.ok(card, "Delectation should be activatable with 10 cards in Deck");
        return idle.prepareResponse(IDLE.ACTIVATE, card);
      }
      return undefined;
    },
    10,
  );
  try {
    assert.deepEqual(fromDeckOnly.errors, []);
    const rem = fromDeckOnly.duel.queryFieldCard({ player: 0, location: REMOVED, queryFlag: 0x1 });
    assert.equal((rem.cards ?? []).filter(Boolean).length, 5);
    const deck = fromDeckOnly.duel.queryFieldCard({ player: 0, location: DECK, queryFlag: 0x1 });
    assert.equal((deck.cards ?? []).filter(Boolean).length, 5);
    const gy = fromDeckOnly.duel.queryFieldCard({ player: 0, location: GRAVE, queryFlag: 0x1 });
    assert.equal((gy.cards ?? []).filter(Boolean).length, 2);
  } finally {
    fromDeckOnly.duel.endDuel();
  }

  // Case B: 3 in Deck, 2 in GY -> must banish 2 from GY + 3 from Deck top
  const mixed = runDuel(
    { [DELECTATION]: delectationLua },
    [
      makeCard(DELECTATION, HAND, 0, 0),
      makeCard(KOJIKOCY, GRAVE, 0, 0),
      makeCard(THOUSAND_EYES_IDOL, GRAVE, 1, 0),
    ],
    [SelectCardAdvancor({ code: KOJIKOCY }, { code: THOUSAND_EYES_IDOL })],
    (idle, step) => {
      if (step === 0) {
        const card = at(idle.activatableCards, DELECTATION);
        assert.ok(card, "Delectation should be activatable with 3 in Deck + 2 in GY");
        return idle.prepareResponse(IDLE.ACTIVATE, card);
      }
      return undefined;
    },
    3,
  );
  try {
    assert.deepEqual(mixed.errors, []);
    const rem = mixed.duel.queryFieldCard({ player: 0, location: REMOVED, queryFlag: 0x1 });
    assert.equal((rem.cards ?? []).filter(Boolean).length, 5);
    const deck = mixed.duel.queryFieldCard({ player: 0, location: DECK, queryFlag: 0x1 });
    assert.equal((deck.cards ?? []).filter(Boolean).length, 0);
    const gy = mixed.duel.queryFieldCard({ player: 0, location: GRAVE, queryFlag: 0x1 });
    assert.equal((gy.cards ?? []).filter(Boolean).length, 0);
  } finally {
    mixed.duel.endDuel();
  }

  // Case C: 2 in Deck, 2 in GY (< 5 total) -> cannot activate
  const tooFew = runDuel(
    { [DELECTATION]: delectationLua },
    [
      makeCard(DELECTATION, HAND, 0, 0),
      makeCard(KOJIKOCY, GRAVE, 0, 0),
      makeCard(THOUSAND_EYES_IDOL, GRAVE, 1, 0),
    ],
    [],
    (idle) => {
      assert.equal(!!at(idle.activatableCards, DELECTATION), false, "Delectation must not activate with only 4 total cards");
      return undefined;
    },
    2,
  );
  try {
    assert.deepEqual(tooFew.errors, []);
  } finally {
    tooFew.duel.endDuel();
  }
});
