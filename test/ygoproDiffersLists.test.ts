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
import { BRIDGE_DECISIONS } from "../src/builders/scriptWriters/YGOPRO/bridgeDecisions.js";
import { checkScript, equivalent, explainCard } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";
import { buildCard } from "../src/pipeline.js";

const library = await openLibrary();

const builtExplained = (code: number) => {
  const card = buildCard(library, code, { check: true });
  assert.ok(card.rml, `${code}: expected RML`);
  assert.ok(card.ygopro, `${code}: expected written script`);
  assert.ok(card.check, `${code}: expected check`);
  if (card.check.status === "DIFFERS") {
    explainCard(library, card.check, card.rml.ruled, (rulings) => buildCard(library, code, { check: true, rulings }).check);
  }
  return card;
};

const RESOLVED_EXPLAINED = [
  30983281, // Accel Synchro Stardust Dragon
  97973962, // Aleister the Invoker of Madness
  84539520, // Amazoness Princess
  27184601, // Artmage Diactorus
  23599634, // Artmage Pact -Awakening-
  23829452, // Artmage Power Patron
  21899906, // Elegant Tri-Mirror
  12375297, // Elfnote Power Patron
  34041788, // Empire of Endymion
  19144622, // Fairy Tail - Matchgiru
  57283005, // Harpie & Amazoness Rakshasa Formation
  43871165, // Jupredo the Shademachine Power Patron
  76072561, // Sky Striker Ace = Zero
  36709484, // Theorealize Past Lull
] as const;

const DOCUMENTED_DIFFERS = [
  50486289, // Amazoness War Chief (MyCard omits 24094653)
  37654623, // Hideout in the Sky, Coulomb (token 37654624)
  10266279, // Junoldo the Shadespirit Power Patron (MyCard adds self 10266279)
  17473466, // Nervedo the Shadebeast Power Patron (MyCard adds self 17473466)
  49456901, // Number C104: Umbral Horror Masquerade (MyCard omits 2061963)
  20357457, // Pillar of the Future - Cyanos (MyCard omits 37351133)
  57134592, // Salamangreat Raging Phoenix (self 57134592)
  52340444, // Sky Striker Mecha - Hornet Drones (token 52340445)
  11587414, // The True Sun God (MyCard omits 10000090)
  31786629, // Thunder Dragon (self 31786629)
  56713174, // Thunder Dragondark (self 56713174)
  20318029, // Thunder Dragonmatrix (self 20318029)
  77894049, // Vanquish Soul Rocks (MyCard AddCodeList vs AddMaterialCodeList 28168628)
] as const;

test("setname-monster-list bridge decision is documented with reason and source", () => {
  const decision = BRIDGE_DECISIONS["setname-monster-list"];
  assert.equal(decision.id, "setname-monster-list");
  assert.ok(decision.reason.length > 40);
  assert.match(decision.source, /test\/|README|ruling|notes\//);
});

test("check equivalent canonicalizes AddCodeList, AddMaterialCodeList, and AddSetNameMonsterList argument order", () => {
  const card = { code: 0 };
  assert.equal(equivalent("aux.AddCodeList(74063034,458748,47457347)", card), "aux.AddCodeList(458748,47457347,74063034)");
  assert.equal(equivalent("aux.AddCodeList(91957038,19144623,91957038)", card), "aux.AddCodeList(19144623,91957038)");
  assert.equal(equivalent("aux.AddMaterialCodeList(68231287,97556336)", card), "aux.AddMaterialCodeList(68231287,97556336)");
  assert.equal(equivalent("aux.AddMaterialCodeList(97556336,68231287)", card), "aux.AddMaterialCodeList(68231287,97556336)");
  assert.equal(equivalent("aux.AddSetNameMonsterList(483,72)", card), "aux.AddSetNameMonsterList(72,483)");
  // AddMaterialCodeList registers mt.material in addition to card_code_list, so it is not equated with AddCodeList
  assert.notEqual(equivalent("aux.AddMaterialCodeList(28168628)", card), equivalent("aux.AddCodeList(28168628)", card));
});

test("all 14 resolved list-diff cards are EXPLAINED with aligned bridge tags and no unexplained AddCodeList/AddSetNameMonsterList diffs", () => {
  for (const code of RESOLVED_EXPLAINED) {
    const card = builtExplained(code);
    const check = card.check!;
    assert.equal(check.bridge?.aligned, true, `${code}: bridge tags must align`);
    assert.equal(check.status, "EXPLAINED", `${code}: ${check.differences.join("; ")}`);
    const hasSetNameDiff = check.atoms.some((a) => a.atom === "setup only in ours: aux.AddSetNameMonsterList");
    if (code === 19144622) {
      assert.equal(hasSetNameDiff, false);
      assert.ok(!check.atoms.some((a) => a.atom.includes("AddCodeList")), "Matchgiru AddCodeList order diff is resolved");
    } else {
      assert.equal(hasSetNameDiff, true, `${code}: expected AddSetNameMonsterList bridge citation`);
      const setNameAtom = check.atoms.find((a) => a.atom === "setup only in ours: aux.AddSetNameMonsterList")!;
      assert.deepEqual(setNameAtom.bridges, ["setname-monster-list"]);
    }
    if (code === 97973962 || code === 57283005) {
      assert.ok(!check.atoms.some((a) => a.atom.includes("AddCodeList")), `${code}: AddCodeList order diff is resolved`);
    }
  }
});

test("the remaining 13 target cards have 0 engine errors and only their documented AddCodeList/AddMaterialCodeList diffs unexplained", () => {
  for (const code of DOCUMENTED_DIFFERS) {
    const card = builtExplained(code);
    const check = card.check!;
    assert.equal(check.bridge?.aligned, true, `${code}: bridge tags must align`);
    assert.notEqual(check.status, "ENGINE_ERROR");
    assert.equal(check.status, "DIFFERS");
    const unexplained = check.atoms.filter((a) => !a.rulings.length && !a.bridges.length).map((a) => a.atom);
    assert.ok(unexplained.length > 0, `${code}: expected documented unexplained atoms`);
    for (const atom of unexplained) {
      assert.match(atom, /^setup only in (MyCard's|ours): aux\.(AddCodeList|AddMaterialCodeList)$/, `${code}: unexpected atom ${atom}`);
    }
  }
  // Check without bridge table still sees raw AddSetNameMonsterList diff on Accel Synchro Stardust Dragon
  const accel = buildCard(library, 30983281, { check: false });
  const rawCheck = checkScript(library, 30983281, accel.ygopro!);
  assert.ok(rawCheck.atoms.some((a) => a.atom === "setup only in ours: aux.AddSetNameMonsterList"));
});

// ---- Live koishipro-core.js mini-duels ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, ACTIVATE: 5 };

const KOJIKOCY = 1184620;
const POLYMERIZATION = 24094653;
const FAIRY_TALE_TAILS = 91957038;
const MATCHGIRU = 19144622;
const WAR_CHIEF = 50486289;

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface Idle {
  summonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option: IdleCard): Uint8Array;
}

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function duel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  choose: (idle: Idle, turn: number) => Uint8Array | undefined,
  picks: Parameters<typeof SelectCardAdvancor> = [],
) {
  const run = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 1 });
      for (const player of [0, 1])
        for (let i = 0; i < 10; i++) d.newCard({ ...makeCard(KOJIKOCY, DECK, i, player), position: POS_FACEDOWN_DEFENSE });
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idles = 0;
      const acceptTrigger: Advancor = (message) =>
        typeof message === "object" &&
        message !== null &&
        "code" in message &&
        "prepareResponse" in message &&
        typeof (message as { prepareResponse?: unknown }).prepareResponse === "function" &&
        !("summonableCards" in message) &&
        !("cards" in message)
          ? (message as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(true)
          : undefined;
      const idle: Advancor = (message) => ("summonableCards" in message ? choose(message as unknown as Idle, idles++) : undefined);
      const advancor = CombinedAdvancor(idle, acceptTrigger, SelectCardAdvancor(...picks), SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      return d;
    } catch (error) {
      d.endDuel();
      throw error;
    }
  };
  scriptErrors = [];
  let withScripts = run;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = withScripts;
    withScripts = () => library.withScript(Number(code), text, inner);
  }
  const d = withScripts();
  return { duel: d, errors: scriptErrors };
}

const codesIn = (d: ReturnType<typeof duel>["duel"], location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0x1 }).cards ?? []).map((c) => c?.code);

test("in a duel, Fairy Tail - Matchgiru searches Fairy Tale Tails on Normal Summon with 0 script errors", () => {
  const matchgiru = buildCard(library, MATCHGIRU, { check: false }).ygopro!;
  const res = duel(
    { [MATCHGIRU]: matchgiru },
    [makeCard(MATCHGIRU, HAND, 0), makeCard(FAIRY_TALE_TAILS, DECK, 10)],
    (idle, turn) => {
      if (turn === 0) {
        const card = idle.summonableCards.find((c) => c.code === MATCHGIRU);
        return card && idle.prepareResponse(IDLE.SUMMON, card);
      }
      if (turn === 1) {
        const card = idle.activatableCards.find((c) => c.code === MATCHGIRU);
        return card && idle.prepareResponse(IDLE.ACTIVATE, card);
      }
      return undefined;
    },
    [{ code: FAIRY_TALE_TAILS }],
  );
  try {
    assert.deepEqual(res.errors, []);
    assert.ok(codesIn(res.duel, MZONE).includes(MATCHGIRU));
    assert.ok(codesIn(res.duel, HAND).includes(FAIRY_TALE_TAILS));
  } finally {
    res.duel.endDuel();
  }
});

test("in a duel, Amazoness War Chief Special Summons itself and Sets Polymerization from Deck with 0 script errors", () => {
  const warChief = buildCard(library, WAR_CHIEF, { check: false }).ygopro!;
  const res = duel(
    { [WAR_CHIEF]: warChief },
    [makeCard(WAR_CHIEF, HAND, 0), makeCard(POLYMERIZATION, DECK, 10)],
    (idle, turn) => {
      if (turn <= 1) {
        const card = idle.activatableCards.find((c) => c.code === WAR_CHIEF);
        return card && idle.prepareResponse(IDLE.ACTIVATE, card);
      }
      return undefined;
    },
    [{ code: POLYMERIZATION }],
  );
  try {
    assert.deepEqual(res.errors, []);
    assert.ok(codesIn(res.duel, MZONE).includes(WAR_CHIEF));
    assert.ok(codesIn(res.duel, SZONE).includes(POLYMERIZATION));
  } finally {
    res.duel.endDuel();
  }
});
