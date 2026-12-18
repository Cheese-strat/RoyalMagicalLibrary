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
import { checkScript, explainCard } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const read = (code: number) => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(code: number): { script: string; bridge: ReturnType<typeof writeYgopro>["bridge"] } {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.deepEqual(res.unwritten, [], `${card.name} (${code}): ${res.unwritten.join("; ")}`);
  assert.ok(res.script, `${card.name} (${code}) expected non-null script`);
  for (const name of res.script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: constant.lua missing ${name}`);
  }
  return { script: res.script, bridge: res.bridge };
}

function checkExplained(code: number) {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.ok(res.script);
  const check = checkScript(library, code, res.script, res.bridge);
  explainCard(library, check, card.ruled, (rulings) => {
    const without = konamiReader(library, code, "test", [], rulings);
    const w = writeYgopro(without, context);
    return w.script !== undefined ? checkScript(library, code, w.script, w.bridge) : undefined;
  });
  return check;
}

const TARGET_32 = [
  80181649, 1966438, 95294854, 87746184, 23965033, 31114334, 49202162, 93172951,
  21915012, 59400890, 14307929, 94145021, 72309040, 97300502, 27420823, 92248362,
  91025875, 42141493, 84192580, 46037983, 8129306, 87188910, 52155219, 79768885,
  51339637, 73421698, 93039339, 15291624, 41373230, 25311006, 22623509, 52806255,
];

const EXPLAINED_7 = [59400890, 14307929, 27420823, 92248362, 91025875, 93039339, 22623509];

test("all 32 target cards write cleanly with 0 ENGINE_ERRORs", () => {
  for (const code of TARGET_32) {
    const { script, bridge } = mustWrite(code);
    const check = checkScript(library, code, script, bridge);
    assert.notEqual(check.status, "ENGINE_ERROR", `${code} gave ENGINE_ERROR: ${check.differences.join("; ")}`);
  }
});

test("7 target cards are now EXPLAINED via global-check-listener / material-check-on-summon / XMATERIAL fix", () => {
  for (const code of EXPLAINED_7) {
    const check = checkExplained(code);
    assert.equal(check.status, "EXPLAINED", `${code} expected EXPLAINED, got ${check.status}: ${check.differences.join("; ")}`);
  }
});

test("MATERIAL_CHECK & XMATERIAL script structure regressions", () => {
  // BLS (49202162) and Augusta (23965033): FLAG_ON_SUMMON material check
  for (const code of [49202162, 23965033]) {
    const { script } = mustWrite(code);
    assert.match(script, /SetCode\(EFFECT_MATERIAL_CHECK\)/);
    assert.match(script, /SetProperty\(EFFECT_FLAG_CANNOT_DISABLE\)/);
    assert.match(script, /SetCode\(EVENT_SPSUMMON_SUCCESS\)/);
    assert.match(script, /RegisterFlagEffect\(/);
  }
  // Kusanagi (31114334): AUTO SPSUMMON_SUCCESS has CANNOT_DISABLE + MATERIAL_CHECK
  const kusanagi = mustWrite(31114334).script;
  assert.match(kusanagi, /SetCode\(EFFECT_MATERIAL_CHECK\)/);
  assert.match(kusanagi, /SetProperty\(EFFECT_FLAG_CANNOT_DISABLE\)/);
  // Titaniklad (41373230): AUTO SPSUMMON_SUCCESS has CANNOT_DISABLE
  const titaniklad = mustWrite(41373230).script;
  assert.match(titaniklad, /SetProperty\(EFFECT_FLAG_CANNOT_DISABLE\)/);
  // K9-ØØ Lupis (91025875): XMATERIAL has SINGLE_RANGE + LOCATION_MZONE
  const lupis = mustWrite(91025875).script;
  assert.match(lupis, /SetType\(EFFECT_TYPE_XMATERIAL\)/);
  assert.match(lupis, /SetProperty\(EFFECT_FLAG_SINGLE_RANGE\)/);
  assert.match(lupis, /SetRange\(LOCATION_MZONE\)/);
});

// ---- Live koishipro-core.js duel helpers ----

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

const fieldCards = (d: ReturnType<typeof library.wrapper.createDuel>, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0x3ffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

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
      for (let i = 0; i < 10; i++) {
        d.newCard(makeCard(1184620, DECK, i, 0)); // Kojikocy (Lv4 Warrior)
        d.newCard(makeCard(1184620, DECK, i, 1));
      }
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
      const adv = CombinedAdvancor(idleAdv, ...advancors, SummonPlaceAdvancor(), fallback, NoEffectAdvancor());
      scriptErrors = [];
      for (const _ of d.advance(adv));
      assert.deepEqual(scriptErrors, [], `ScriptErrors: ${scriptErrors.join("; ")}`);
    } finally {
      d.endDuel();
    }
  };
  const codes = Object.keys(scripts).map(Number);
  const nest = (i: number): void =>
    i === codes.length ? exec() : library.withScript(codes[i], scripts[codes[i]], () => nest(i + 1));
  nest(0);
}

const BOOK_OF_MOON = 14087893;
const MIND_CONTROL = 37520316;
const DARK_HOLE = 53129443;
const ROTA = 32807846;
const WARRIOR_LV4 = 1184620; // Kojikocy (Lv4 Warrior)
const DARK_MAGICIAN = 46986414; // Lv7
const BEWD = 89631139; // Lv8
const ALEXANDRITE = 43096270; // Lv4
const GENE_WARPED = 69247929; // Lv4

test("duel 1: Black Luster Soldier - Soldier of Chaos (49202162) gains protection via MATERIAL_CHECK only with Lv7+ material", () => {
  const BLS = 49202162;
  const blsScript = mustWrite(BLS).script;
  let bookActivatableWithLv7 = false;
  let blsDestroyedByDarkHole = false;

  // Case A: Link Summoned with Dark Magician (Lv7) + 2 Lv4s -> protected from targeting (Book of Moon) and destruction (Dark Hole)
  runDuel(
    { [BLS]: blsScript },
    [
      makeCard(BLS, EXTRA, 0, 0),
      makeCard(DARK_MAGICIAN, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(ALEXANDRITE, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(GENE_WARPED, MZONE, 2, 0, POS_FACEUP_ATTACK),
      makeCard(MIND_CONTROL, HAND, 0, 1),
      makeCard(DARK_HOLE, HAND, 1, 1),
    ],
    [SelectCardAdvancor({ code: DARK_MAGICIAN }, { code: ALEXANDRITE }, { code: GENE_WARPED })],
    (idle, step, duel) => {
      if (idle.player === 0 && step === 0) {
        const sp = idle.spSummonableCards.find((c) => c.code === BLS);
        assert.ok(sp, "BLS should be Link Summonable");
        return idle.prepareResponse(IDLE.SPSUMMON, sp);
      }
      if (idle.player === 0) return idle.prepareResponse(IDLE.END);
      if (idle.player === 1 && !blsDestroyedByDarkHole) {
        bookActivatableWithLv7 = idle.activatableCards.some((c) => c.code === MIND_CONTROL);
        const dh = idle.activatableCards.find((c) => c.code === DARK_HOLE);
        if (dh) {
          blsDestroyedByDarkHole = true; // mark that we activated Dark Hole
          return idle.prepareResponse(IDLE.ACTIVATE, dh);
        }
      }
      if (idle.player === 1) {
        assert.ok(
          fieldCards(duel, MZONE, 0).some((c) => c.code === BLS),
          "BLS summoned with Lv7 material must survive opponent's Dark Hole",
        );
        return undefined;
      }
      return undefined;
    },
  );
  assert.equal(bookActivatableWithLv7, false, "Opponent's Mind Control must not target BLS summoned with Lv7+ material");

  // Case B: Link Summoned with 3 Lv4 monsters -> Mind Control CAN target BLS
  let bookActivatableWithoutLv7 = false;
  runDuel(
    { [BLS]: blsScript },
    [
      makeCard(BLS, EXTRA, 0, 0),
      makeCard(WARRIOR_LV4, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(ALEXANDRITE, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(GENE_WARPED, MZONE, 2, 0, POS_FACEUP_ATTACK),
      makeCard(MIND_CONTROL, HAND, 0, 1),
    ],
    [SelectCardAdvancor({ code: WARRIOR_LV4 }, { code: ALEXANDRITE }, { code: GENE_WARPED })],
    (idle, step) => {
      if (idle.player === 0 && step === 0) {
        const sp = idle.spSummonableCards.find((c) => c.code === BLS);
        assert.ok(sp, "BLS should be Link Summonable with 3 Lv4s");
        return idle.prepareResponse(IDLE.SPSUMMON, sp);
      }
      if (idle.player === 0) return idle.prepareResponse(IDLE.END);
      if (idle.player === 1) {
        bookActivatableWithoutLv7 = idle.activatableCards.some((c) => c.code === MIND_CONTROL);
        return undefined;
      }
      return undefined;
    },
  );
  assert.equal(bookActivatableWithoutLv7, true, "Opponent's Mind Control must be able to target BLS summoned without Lv7+ material");
});

test("duel 2: Droll & Lock Bird (94145021) triggers directly on EVENT_TO_HAND and blocks subsequent Deck searches", () => {
  const DROLL = 94145021;
  const drollScript = mustWrite(DROLL).script;
  let drollActivated = false;
  let secondRotaActivatable = true;
  let rotaCount = 0;

  const activateDroll: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: { code: number }[];
        prepareResponse(c: { code: number } | null): Uint8Array;
      };
      const d = m.chains.find((c) => c.code === DROLL);
      if (d) {
        drollActivated = true;
        return m.prepareResponse(d);
      }
    }
    return undefined;
  };

  runDuel(
    { [DROLL]: drollScript },
    [
      makeCard(ROTA, HAND, 0, 0),
      makeCard(ROTA, HAND, 1, 0),
      makeCard(DROLL, HAND, 0, 1),
    ],
    [activateDroll, SelectCardAdvancor({ code: WARRIOR_LV4 })],
    (idle) => {
      if (idle.player === 0 && rotaCount === 0) {
        const r = idle.activatableCards.find((c) => c.code === ROTA);
        assert.ok(r, "First ROTA should be activatable");
        rotaCount++;
        return idle.prepareResponse(IDLE.ACTIVATE, r);
      }
      if (idle.player === 0 && rotaCount === 1) {
        secondRotaActivatable = idle.activatableCards.some((c) => c.code === ROTA);
        return undefined;
      }
      return undefined;
    },
  );
  assert.equal(drollActivated, true, "Droll & Lock Bird should trigger from hand on EVENT_TO_HAND");
  assert.equal(secondRotaActivatable, false, "Second ROTA must be blocked after Droll & Lock Bird resolves");
});

test("duel 3: K9-17 Izuna (92248362) global EVENT_CHAINING listener enables hand Quick Effect after opponent's hand monster effect", () => {
  const IZUNA = 92248362;
  const KURIBOH_HAND_MONSTER = 94145021; // Droll (activates in hand)
  const izunaScript = mustWrite(IZUNA).script;
  const drollScript = mustWrite(KURIBOH_HAND_MONSTER).script;

  let izunaBefore = false;
  let izunaAfter = false;
  let rotaDone = false;

  const activateDroll: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: { code: number }[];
        prepareResponse(c: { code: number } | null): Uint8Array;
      };
      const d = m.chains.find((c) => c.code === KURIBOH_HAND_MONSTER);
      if (d) return m.prepareResponse(d);
    }
    return undefined;
  };

  runDuel(
    { [IZUNA]: izunaScript, [KURIBOH_HAND_MONSTER]: drollScript },
    [
      makeCard(IZUNA, HAND, 0, 0),
      makeCard(ROTA, HAND, 1, 0),
      makeCard(KURIBOH_HAND_MONSTER, HAND, 0, 1),
    ],
    [activateDroll, SelectCardAdvancor({ code: WARRIOR_LV4 })],
    (idle) => {
      if (idle.player === 0 && !rotaDone) {
        izunaBefore = idle.activatableCards.some((c) => c.code === IZUNA);
        const r = idle.activatableCards.find((c) => c.code === ROTA);
        assert.ok(r);
        rotaDone = true;
        return idle.prepareResponse(IDLE.ACTIVATE, r);
      }
      if (idle.player === 0 && rotaDone) {
        izunaAfter = idle.activatableCards.some((c) => c.code === IZUNA);
        return undefined;
      }
      return undefined;
    },
  );
  assert.equal(izunaBefore, false, "Izuna must not be activatable before opponent activates a monster effect in hand/GY");
  assert.equal(izunaAfter, true, "Izuna must be activatable after opponent activates a monster effect in hand");
});

test("duel 4: Assault Blackwing - Kusanagi (31114334) becomes a Tuner via MATERIAL_CHECK only when Synchro Summoned with a Blackwing", () => {
  const KUSANAGI = 31114334;
  const BLACKWING_TUNER = 2009101; // Blackwing - Gale the Whirlwind (Lv3 Tuner)
  const NON_BW_TUNER = 97268402; // Effect Veiler (Lv1 Tuner)
  const kusanagiScript = mustWrite(KUSANAGI).script;

  const TYPE_TUNER = 0x1000;
  let tunerWithBW = false;
  runDuel(
    { [KUSANAGI]: kusanagiScript },
    [
      makeCard(KUSANAGI, EXTRA, 0, 0),
      makeCard(BLACKWING_TUNER, MZONE, 0, 0, POS_FACEUP_ATTACK), // Lv3 Blackwing Tuner
      makeCard(70781052, MZONE, 1, 0, POS_FACEUP_ATTACK), // Summoned Skull (Lv6)
    ],
    [SelectCardAdvancor({ code: BLACKWING_TUNER }, { code: 70781052 })],
    (idle, step, duel) => {
      if (step === 0) {
        const sp = idle.spSummonableCards.find((c) => c.code === KUSANAGI);
        assert.ok(sp, "Kusanagi should be Synchro Summonable with Gale + Summoned Skull");
        return idle.prepareResponse(IDLE.SPSUMMON, sp);
      }
      const k = fieldCards(duel, MZONE, 0).find((c) => c.code === KUSANAGI);
      assert.ok(k);
      tunerWithBW = Boolean((k.type ?? 0) & TYPE_TUNER);
      return undefined;
    },
  );
  assert.equal(tunerWithBW, true, "Kusanagi Synchro Summoned with a Blackwing monster must become a Tuner");

  let tunerWithoutBW = true;
  runDuel(
    { [KUSANAGI]: kusanagiScript },
    [
      makeCard(KUSANAGI, EXTRA, 0, 0),
      makeCard(NON_BW_TUNER, MZONE, 0, 0, POS_FACEUP_ATTACK), // Lv1 Tuner
      makeCard(BEWD, MZONE, 1, 0, POS_FACEUP_ATTACK), // Lv8 non-Tuner
    ],
    [SelectCardAdvancor({ code: NON_BW_TUNER }, { code: BEWD })],
    (idle, step, duel) => {
      if (step === 0) {
        const sp = idle.spSummonableCards.find((c) => c.code === KUSANAGI);
        assert.ok(sp, "Kusanagi should be Synchro Summonable with Veiler + BEWD");
        return idle.prepareResponse(IDLE.SPSUMMON, sp);
      }
      const k = fieldCards(duel, MZONE, 0).find((c) => c.code === KUSANAGI);
      assert.ok(k);
      tunerWithoutBW = Boolean((k.type ?? 0) & TYPE_TUNER);
      return undefined;
    },
  );
  assert.equal(tunerWithoutBW, false, "Kusanagi Synchro Summoned without a Blackwing monster must not become a Tuner");
});

test("duel 5: K9-ØØ Lupis (91025875) XMATERIAL effect grants targeting protection to its Xyz Monster", () => {
  const LUPIS = 91025875;
  const RIPPER = 27420823; // Rank 5 Xyz (2 Lv5 monsters)
  const lupisScript = mustWrite(LUPIS).script;
  const ripperScript = mustWrite(RIPPER).script;
  let bookActivatable = true;

  runDuel(
    { [LUPIS]: lupisScript, [RIPPER]: ripperScript },
    [
      makeCard(RIPPER, EXTRA, 0, 0),
      makeCard(LUPIS, MZONE, 0, 0, POS_FACEUP_ATTACK), // Lv5
      makeCard(92248362, MZONE, 1, 0, POS_FACEUP_ATTACK), // Lv5 (K9-17 Izuna)
      makeCard(BOOK_OF_MOON, HAND, 0, 1),
    ],
    [SelectCardAdvancor({ code: LUPIS }, { code: 92248362 })],
    (idle, step) => {
      if (idle.player === 0 && step === 0) {
        const sp = idle.spSummonableCards.find((c) => c.code === RIPPER);
        assert.ok(sp, "Ripper should be Xyz Summonable using Lupis");
        return idle.prepareResponse(IDLE.SPSUMMON, sp);
      }
      if (idle.player === 0) return idle.prepareResponse(IDLE.END);
      if (idle.player === 1) {
        bookActivatable = idle.activatableCards.some((c) => c.code === BOOK_OF_MOON);
        return undefined;
      }
      return undefined;
    },
  );
  assert.equal(bookActivatable, false, "Opponent's Book of Moon must not be able to target Xyz Monster with K9-ØØ Lupis as material");
});
