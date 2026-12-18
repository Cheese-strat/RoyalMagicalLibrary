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
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript, explainCard } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";
import { buildCard } from "../src/pipeline.js";

const library = await openLibrary();
const context = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const read = (code: number) => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(code: number): string {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.deepEqual(res.unwritten, [], `${card.name} (${code}): ${res.unwritten.join("; ")}`);
  assert.ok(res.script, `${card.name} (${code}) expected non-null script`);
  for (const name of res.script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: constant.lua missing ${name}`);
  }
  return res.script;
}

function checkedCard(code: number) {
  const card = buildCard(library, code, { check: true });
  if (card.check) {
    explainCard(library, card.check, card.rml?.ruled, (rulings) => buildCard(library, code, { check: true, rulings }).check);
  }
  return card.check!;
}

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const EXTRA = 0x40;

const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;

const IDLE = { SUMMON: 0, SPSUMMON: 1, POSCHANGE: 2, MSET: 3, SSET: 4, ACTIVATE: 5, BATTLE: 6, END: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
  effectDescription?: number;
}
interface IdleMsg {
  player: number;
  summonableCards: IdleCard[];
  spSummonableCards: IdleCard[];
  activatableCards: IdleCard[];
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

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const fieldCards = (d: ReturnType<typeof runDuel>["duel"], location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0x3ffff }).cards ?? []).filter((c) => c?.code);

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
      for (let i = 0; i < 12; i++) {
        d.newCard({ ...makeCard(15013468, DECK, i, 0), position: POS_FACEDOWN_DEFENSE }); // Kojikocy
        d.newCard({ ...makeCard(15013468, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idleStep = 0;
      const mainAdv: Advancor = (msg) => {
        if ("spSummonableCards" in msg) return onIdle(msg as unknown as IdleMsg, idleStep++);
        return undefined;
      };
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("positions" in msg) {
          const m = msg as unknown as { positions: number[]; prepareResponse(pos: number): Uint8Array };
          return m.prepareResponse(m.positions[0]);
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        return undefined;
      };
      const advancor = CombinedAdvancor(mainAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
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

// Card codes
const LEARNING_ELF = 32126000;
const ALTERGEIST_MANIFESTATION = 35146019;
const MIKANKO_SPIRITWALK = 53174748;
const ENDYMION_CRESCENT = 20714553;
const JUPITER_POWER_PATRON = 68231287;
const RILLIONA_MAGISTUS = 72498838;
const SPENTA_MAGISTUS = 42544773;
const DRAGUNITY_LEGION = 28927782;
const DARK_ENERGY = 4614116;
const KOJIKOCY = 15013468;

const TARGET_SLICE_CODES = [
  13068112, 29948294, 15982593, 93854893, 67723438,
  20714553, 75500286, 17101624, 1845204, 74063034,
  69191257, 68231287, 32995276, 27204311, 2061963,
  26523337, 72498838, 63926180, 3496543, 98338152,
  42544773, 54562327, 62173132, 27285068, 29596581,
];

test("CATEGORY_EQUIP is omitted in initial_effect SetCategory when equipping another card and kept when equipping THIS_CARD", () => {
  for (const code of [ENDYMION_CRESCENT, JUPITER_POWER_PATRON, RILLIONA_MAGISTUS, SPENTA_MAGISTUS, DRAGUNITY_LEGION, MIKANKO_SPIRITWALK]) {
    const script = mustWrite(code);
    assert.doesNotMatch(
      script,
      /\be\d+:SetCategory\([^)]*\bCATEGORY_EQUIP\b/,
      `${code} equips another card and must not declare CATEGORY_EQUIP on initial_effect`,
    );
  }

  for (const code of [ALTERGEIST_MANIFESTATION, DARK_ENERGY]) {
    const script = mustWrite(code);
    assert.match(
      script,
      /\be\d+:SetCategory\([^)]*\bCATEGORY_EQUIP\b/,
      `${code} equips THIS_CARD and must declare CATEGORY_EQUIP on initial_effect`,
    );
  }

  assert.equal(checkedCard(ENDYMION_CRESCENT).status, "EXPLAINED");
  assert.equal(checkedCard(JUPITER_POWER_PATRON).status, "EXPLAINED");
  assert.equal(checkedCard(MIKANKO_SPIRITWALK).status, "MATCHES");
  assert.equal(checkedCard(9482987).status, "MATCHES");
  assert.equal(checkedCard(18060565).status, "MATCHES");
  assert.equal(checkedCard(92868896).status, "MATCHES");
});

test("all 25 target cards write cleanly with zero ENGINE_ERROR and no Category +EQUIP diffs", () => {
  for (const code of TARGET_SLICE_CODES) {
    const script = mustWrite(code);
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code} must not produce ENGINE_ERROR`);
    assert.equal(
      chk.atoms.some((a) => a.atom === "Category +EQUIP"),
      false,
      `${code} must not have Category +EQUIP`,
    );
  }

  // Delayed PLAYER_EFFECT, modal union, and non-DECK_SPSUMMON checks match documented RML rules
  assert.ok(effectCategories(read(1845204), read(1845204).effects![0]).includes("DESTROY"));
  assert.ok(effectCategories(read(75500286), read(75500286).effects![0]).includes("TOHAND"));
  assert.ok(effectCategories(read(67723438), read(67723438).effects![0]).includes("REMOVE"));
  assert.deepEqual(effectCategories(read(15982593), read(15982593).effects![1]), ["DESTROY", "DRAW"]);
  assert.deepEqual(effectCategories(read(98338152), read(98338152).effects![0]), ["CONTROL", "DISABLE"]);
});

test("duel 1: Learning Elf ignores equip-other Trap Mikanko Spiritwalk and Sets self-equip Trap Altergeist Manifestation", () => {
  const spiritwalkScript = mustWrite(MIKANKO_SPIRITWALK);
  const manifestationScript = mustWrite(ALTERGEIST_MANIFESTATION);

  // (a) Deck contains only Mikanko Spiritwalk (equips opponent monster, not itself) -> Learning Elf cannot trigger
  let offeredSpiritwalk = false;
  const noSelfEquip = runDuel(
    { [MIKANKO_SPIRITWALK]: spiritwalkScript },
    [
      makeCard(LEARNING_ELF, HAND, 0, 0),
      makeCard(MIKANKO_SPIRITWALK, DECK, 0, 0, POS_FACEDOWN_DEFENSE),
    ],
    [
      (msg) => {
        if ("code" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg)) {
          const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
          if (m.code === LEARNING_ELF) {
            offeredSpiritwalk = true;
            return m.prepareResponse(true);
          }
        }
        return undefined;
      },
    ],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.SUMMON, at(idle.summonableCards, LEARNING_ELF)!) : undefined),
  );
  try {
    assert.deepEqual(noSelfEquip.errors, []);
    assert.equal(offeredSpiritwalk, false, "Learning Elf must NOT match Mikanko Spiritwalk (does not equip itself)");
    assert.equal(fieldCards(noSelfEquip.duel, SZONE, 0).length, 0);
  } finally {
    noSelfEquip.duel.endDuel();
  }

  // (b) Deck contains Altergeist Manifestation (equips itself) -> Learning Elf triggers and Sets it
  let offeredManifestation = false;
  const withSelfEquip = runDuel(
    { [ALTERGEIST_MANIFESTATION]: manifestationScript },
    [
      makeCard(LEARNING_ELF, HAND, 0, 0),
      makeCard(ALTERGEIST_MANIFESTATION, DECK, 0, 0, POS_FACEDOWN_DEFENSE),
    ],
    [
      (msg) => {
        if ("code" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg)) {
          const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
          if (m.code === LEARNING_ELF) {
            offeredManifestation = true;
            return m.prepareResponse(true);
          }
        }
        return undefined;
      },
      SelectCardAdvancor({ code: ALTERGEIST_MANIFESTATION }),
    ],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.SUMMON, at(idle.summonableCards, LEARNING_ELF)!) : undefined),
  );
  try {
    assert.deepEqual(withSelfEquip.errors, []);
    assert.equal(offeredManifestation, true, "Learning Elf must trigger when Altergeist Manifestation is in Deck");
    assert.equal(
      fieldCards(withSelfEquip.duel, SZONE, 0).some((c) => c.code === ALTERGEIST_MANIFESTATION),
      true,
      "Altergeist Manifestation Set to SZone",
    );
  } finally {
    withSelfEquip.duel.endDuel();
  }
});

test("duel 2: Endymion, the Crescent Magistus Link Summons and equips Rilliona from GY without CATEGORY_EQUIP", () => {
  const endymionScript = mustWrite(ENDYMION_CRESCENT);
  const rillionaScript = mustWrite(RILLIONA_MAGISTUS);
  assert.doesNotMatch(endymionScript, /SetCategory\([^)]*\bCATEGORY_EQUIP\b/);
  assert.match(endymionScript, /SetCategory\([^)]*\bCATEGORY_LEAVE_GRAVE\b/);

  let endymionTriggered = false;
  const { duel, errors } = runDuel(
    { [ENDYMION_CRESCENT]: endymionScript, [RILLIONA_MAGISTUS]: rillionaScript },
    [
      makeCard(RILLIONA_MAGISTUS, MZONE, 0, 0, POS_FACEUP_ATTACK), // Level 4 Spellcaster
      makeCard(KOJIKOCY, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(ENDYMION_CRESCENT, EXTRA, 0, 0, POS_FACEDOWN_DEFENSE),
    ],
    [
      (msg) => {
        if ("code" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg)) {
          const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
          if (m.code === ENDYMION_CRESCENT) {
            endymionTriggered = true;
            return m.prepareResponse(true);
          }
        }
        return undefined;
      },
      SelectCardAdvancor({ code: RILLIONA_MAGISTUS }, { code: KOJIKOCY }, { code: ENDYMION_CRESCENT }, { code: RILLIONA_MAGISTUS }),
    ],
    (idle, step) => {
      if (step === 0) {
        const end = at(idle.spSummonableCards, ENDYMION_CRESCENT);
        assert.ok(end, "Endymion should be Link Summonable");
        return idle.prepareResponse(IDLE.SPSUMMON, end);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(endymionTriggered, true, "Endymion on-Link-Summon trigger must activate");
    assert.equal(
      fieldCards(duel, SZONE, 0).some((c) => c.code === RILLIONA_MAGISTUS),
      true,
      "Rilliona equipped to Endymion in SZone",
    );
  } finally {
    duel.endDuel();
  }
});
