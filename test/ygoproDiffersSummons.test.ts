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
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript, explainCard, explained } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const read = (code: number) => konamiReader(library, code, "test", [], library.rulings);

const SLICE_CODES = [
  4731783, 3410461, 22850702, 87116928, 20448151, 72272462,
  70522875, 24915933, 33166263, 65741786, 11270236, 91251637,
  65961304, 33599853, 70534340, 66532962, 80843006, 31822037,
  28168628, 29301450, 76666602, 9603252, 4891376, 37260677,
];

const A_BAO_A_QU = 4731783;
const ALBA_LENATUS = 3410461;
const MEGAFLEET = 87116928;
const GEORGIUS = 70522875;
const IP_MASQUERENA = 65741786;
const LUBELLION = 70534340;
const PURIFICATION_POWER_PATRON = 31822037;
const SP_LITTLE_KNIGHT = 29301450;

// Duel fodder
const FALLEN_OF_ALBAZ = 68468459;
const ALEXANDRITE_DRAGON = 43096270;
const CYBER_DRAGON = 70095154;
const LINK_SPIDER = 98978921;
const KOJIKOCY = 1184620;
const KURIBOH = 40640057;
const SANGAN = 26202165;

const DECK = 0x01;
const MZONE = 0x04;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, POSCHANGE: 2, MSET: 3, SSET: 4, ACTIVATE: 5, BATTLE: 6, END: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
interface IdleMsg {
  player: number;
  spSummonableCards: IdleCard[];
  prepareResponse(type: number, card?: IdleCard): Uint8Array;
}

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

function mustWrite(code: number) {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.deepEqual(res.unwritten, [], `${card.name} (${code}): ${res.unwritten.join("; ")}`);
  assert.ok(res.script, `${card.name} (${code}) expected non-null script`);
  for (const name of res.script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: constant.lua missing ${name}`);
  }
  return { card, script: res.script, bridge: res.bridge! };
}

function checkWithRulings(code: number) {
  const { card, script, bridge } = mustWrite(code);
  const check = checkScript(library, code, script, bridge);
  explainCard(library, check, card.ruled, (rulings) => {
    const r2 = konamiReader(library, code, "test", [], rulings);
    const w2 = writeYgopro(r2, context);
    if (w2.unwritten.length) return undefined;
    return checkScript(library, code, w2.script ?? null, w2.bridge);
  });
  return { card, script, check };
}

const fieldCards = (d: ReturnType<typeof runDuel>["duel"], location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0x3ffff }).cards ?? []).filter((c) => c?.code);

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
      for (let i = 0; i < 6; i++) {
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idleStep = 0;
      const mainAdv: Advancor = (msg) => {
        if ("spSummonableCards" in msg) return onIdle(msg as unknown as IdleMsg, idleStep++);
        return undefined;
      };
      const promptFallback: Advancor = (msg) => {
        if (msg.constructor.name === "YGOProMsgSelectUnselectCard") {
          const m = msg as unknown as {
            finishable: number;
            selectableCards: unknown[];
            prepareResponse(card: unknown | null): Uint8Array;
          };
          return m.finishable ? m.prepareResponse(null) : m.prepareResponse(m.selectableCards[0]);
        }
        if (msg.constructor.name === "YGOProMsgSelectCard") {
          const m = msg as unknown as { min: number; cards: unknown[]; prepareResponse(cards: unknown[]): Uint8Array };
          return m.prepareResponse(m.cards.slice(0, m.min));
        }
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("positions" in msg) {
          const m = msg as unknown as { positions: number[]; prepareResponse(pos: number): Uint8Array };
          return m.prepareResponse(m.positions[0]);
        }
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        return undefined;
      };
      const advancor = CombinedAdvancor(mainAdv, ...advancors, SummonPlaceAdvancor(), promptFallback, NoEffectAdvancor());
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
  return { duel: d, errors: [...scriptErrors] };
}

test("all 24 summon-procedure slice cards write cleanly with 0 engine errors and aligned bridge tags", () => {
  for (const code of SLICE_CODES) {
    const { check } = checkWithRulings(code);
    assert.notEqual(check.status, "ENGINE_ERROR", `${code}: ${check.differences.join("; ")}`);
    assert.equal(check.bridge?.aligned, true, `${code}: bridge tags misaligned`);
  }
});

test("Lubellion the Searing Dragon emits aux.AddFusionProcCodeFun matching MyCard", () => {
  const { script, check } = checkWithRulings(LUBELLION);
  assert.match(
    script,
    /aux\.AddFusionProcCodeFun\(c,68468459,aux\.FilterBoolFunction\(Card\.IsFusionAttribute,ATTRIBUTE_DARK\),1,true,true\)/,
  );
  const unexp = check.atoms.filter((a) => !explained(a));
  assert.ok(
    !unexp.some((a) => a.atom.includes("AddFusionProc")),
    `Lubellion still has Fusion procedure diffs: ${unexp.map((a) => a.atom).join("; ")}`,
  );
});

test("S:P Little Knight and Purification Power Patron resolve to EXPLAINED via Link bridge decisions", () => {
  const sp = checkWithRulings(SP_LITTLE_KNIGHT);
  assert.equal(sp.check.status, "EXPLAINED", `S:P Little Knight: ${sp.check.differences.join("; ")}`);
  assert.ok(sp.check.atoms.some((a) => a.bridges.includes("link-material-type-check")));

  const ppp = checkWithRulings(PURIFICATION_POWER_PATRON);
  assert.equal(ppp.check.status, "EXPLAINED", `Purification Power Patron: ${ppp.check.differences.join("; ")}`);
  assert.ok(ppp.check.atoms.some((a) => a.bridges.includes("link-negated-type-filter")));
});

test("A Bao A Qu, Georgius, I:P Masquerena, and Alba-Lenatus summon procedure diffs are explained by bridge decisions", () => {
  for (const code of [A_BAO_A_QU, GEORGIUS]) {
    const { check } = checkWithRulings(code);
    const unexp = check.atoms.filter((a) => !explained(a));
    assert.ok(!unexp.some((a) => a.atom.includes("Link")), `${code}: unexplained Link diff`);
    assert.ok(check.atoms.some((a) => a.bridges.includes("link-max-default")));
  }

  const ip = checkWithRulings(IP_MASQUERENA);
  assert.ok(!ip.check.atoms.filter((a) => !explained(a)).some((a) => a.atom.includes("Link")));
  assert.ok(ip.check.atoms.some((a) => a.bridges.includes("link-negated-type-filter")));

  const alba = checkWithRulings(ALBA_LENATUS);
  assert.match(alba.script, /aux\.AddContactFusionProcedure\(c,Card\.IsAbleToGraveAsCost,LOCATION_MZONE,LOCATION_MZONE,Duel\.SendtoGrave,REASON_COST\)/);
  assert.ok(alba.check.atoms.some((a) => a.bridges.includes("fusion-rep-max")));

  const mega = checkWithRulings(MEGAFLEET);
  assert.match(mega.script, /aux\.AddContactFusionProcedure\(c,Card\.IsAbleToGraveAsCost,LOCATION_ONFIELD,LOCATION_ONFIELD,Duel\.SendtoGrave,REASON_COST\)/);
});

test("duel: Alba-Lenatus Contact Fusions using Fallen of Albaz and opponent's Dragon", () => {
  const { script } = mustWrite(ALBA_LENATUS);
  let summoned = false;
  const { duel, errors } = runDuel(
    { [ALBA_LENATUS]: script },
    [
      makeCard(ALBA_LENATUS, EXTRA, 0, 0),
      makeCard(FALLEN_OF_ALBAZ, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(ALEXANDRITE_DRAGON, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [],
    (idle) => {
      if (idle.player === 0 && !summoned) {
        const alba = idle.spSummonableCards.find((c) => c.code === ALBA_LENATUS);
        if (alba) {
          summoned = true;
          return idle.prepareResponse(IDLE.SPSUMMON, alba);
        }
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(summoned, true, "Alba-Lenatus should be Contact Fusion summonable using opponent's Dragon");
    const p0Mzone = fieldCards(duel, MZONE, 0);
    const p1Mzone = fieldCards(duel, MZONE, 1);
    assert.ok(p0Mzone.some((c) => c.code === ALBA_LENATUS), "Alba-Lenatus should be on player 0's field");
    assert.equal(p1Mzone.length, 0, "Opponent's Dragon should have been sent to GY as Contact Fusion material");
  } finally {
    duel.endDuel();
  }
});

test("duel: Chimeratech Megafleet Dragon Contact Fusions using Cyber Dragon and opponent's EMZ monster", () => {
  const { script } = mustWrite(MEGAFLEET);
  let summoned = false;
  const { duel, errors } = runDuel(
    { [MEGAFLEET]: script },
    [
      makeCard(MEGAFLEET, EXTRA, 0, 0),
      makeCard(CYBER_DRAGON, MZONE, 0, 0, POS_FACEUP_ATTACK),
      // Sequence 5 is an Extra Monster Zone
      makeCard(LINK_SPIDER, MZONE, 5, 1, POS_FACEUP_ATTACK),
    ],
    [],
    (idle) => {
      if (idle.player === 0 && !summoned) {
        const mega = idle.spSummonableCards.find((c) => c.code === MEGAFLEET);
        if (mega) {
          summoned = true;
          return idle.prepareResponse(IDLE.SPSUMMON, mega);
        }
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(summoned, true, "Chimeratech Megafleet Dragon should be Contact Fusion summonable using opponent's EMZ monster");
    const p0Mzone = fieldCards(duel, MZONE, 0);
    const p1Mzone = fieldCards(duel, MZONE, 1);
    assert.ok(p0Mzone.some((c) => c.code === MEGAFLEET), "Megafleet should be on player 0's field");
    assert.equal(p1Mzone.length, 0, "Opponent's EMZ monster should have been sent to GY");
  } finally {
    duel.endDuel();
  }
});

test("duel: S:P Little Knight Link Summons with 2 Effect Monsters using Card.IsLinkType", () => {
  const { script } = mustWrite(SP_LITTLE_KNIGHT);
  let summoned = false;
  const { duel, errors } = runDuel(
    { [SP_LITTLE_KNIGHT]: script },
    [
      makeCard(SP_LITTLE_KNIGHT, EXTRA, 0, 0),
      makeCard(KURIBOH, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(SANGAN, MZONE, 1, 0, POS_FACEUP_ATTACK),
    ],
    [SelectCardAdvancor({ code: KURIBOH }, { code: SANGAN })],
    (idle) => {
      if (idle.player === 0 && !summoned) {
        const sp = idle.spSummonableCards.find((c) => c.code === SP_LITTLE_KNIGHT);
        if (sp) {
          summoned = true;
          return idle.prepareResponse(IDLE.SPSUMMON, sp);
        }
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(summoned, true, "S:P Little Knight should be Link Summonable with 2 Effect Monsters");
    const p0Mzone = fieldCards(duel, MZONE, 0);
    assert.ok(p0Mzone.some((c) => c.code === SP_LITTLE_KNIGHT), "S:P Little Knight should be on player 0's field");
  } finally {
    duel.endDuel();
  }
});
