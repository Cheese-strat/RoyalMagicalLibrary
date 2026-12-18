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
import { buildCard } from "../src/pipeline.js";
import { explainCard } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const read = (code: number) => konamiReader(library, code, "test", [], library.rulings);

function checkedStatus(code: number) {
  const card = buildCard(library, code, { check: true });
  if (card.check) {
    explainCard(library, card.check, card.rml?.ruled, (rulings) => buildCard(library, code, { check: true, rulings }).check);
  }
  return card.check?.status;
}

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

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;

const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;

const IDLE = { SUMMON: 0, SPSUMMON: 1, POSCHANGE: 2, MSET: 3, SSET: 4, ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, MAIN2: 2, END: 3 };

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
  activatableCards: IdleCard[];
  toBattlePhase: boolean;
  toEndPhase: boolean;
  prepareResponse(type: number, card?: IdleCard): Uint8Array;
}
interface BattleMsg {
  player: number;
  activatableCards: IdleCard[];
  attackableCards: IdleCard[];
  toMainPhase2: boolean;
  toEndPhase: boolean;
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
  onBattle?: (battle: BattleMsg, step: number) => Uint8Array | undefined,
  lp: [number, number] = [8000, 8000],
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: lp[player], startHand: 0, drawCount: 0 });
      for (let i = 0; i < 12; i++) {
        d.newCard({ ...makeCard(15013468, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(15013468, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idleStep = 0;
      let battleStep = 0;
      const mainAdv: Advancor = (msg) => {
        if ("spSummonableCards" in msg) return onIdle(msg as unknown as IdleMsg, idleStep++);
        if ("attackableCards" in msg) {
          if (onBattle) return onBattle(msg as unknown as BattleMsg, battleStep++);
          return (msg as unknown as BattleMsg).prepareResponse(BATTLE.END);
        }
        return undefined;
      };
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("positions" in msg) {
          const m = msg as unknown as { positions: number | number[]; prepareResponse(pos: number): Uint8Array };
          const pos = typeof m.positions === "number" ? m.positions & -m.positions : m.positions[0];
          return m.prepareResponse(pos);
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        return undefined;
      };
      const adv = CombinedAdvancor(mainAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(adv));
      return { duel: d, ended: false };
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  let out: { duel: ReturnType<typeof library.wrapper.createDuel>; ended: boolean } | undefined;
  const wrap = (entries: [number, string][], fn: () => void): void => {
    if (!entries.length) {
      fn();
      return;
    }
    const [[code, script], ...rest] = entries;
    library.withScript(code, script, () => wrap(rest, fn));
  };
  scriptErrors = [];
  wrap(Object.entries(scripts).map(([k, v]) => [Number(k), v]), () => {
    out = exec();
  });
  return out!;
}

/** Chain / EffectYN advancor that activates the first matching card `code`, else declines. */
function chainWith(code: number, onChain?: () => boolean): Advancor {
  return (msg) => {
    if ("code" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg) && !("positions" in msg)) {
      const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
      if (m.code === code && (!onChain || onChain())) return m.prepareResponse(true);
      return m.prepareResponse(false);
    }
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: IdleCard[];
        prepareResponse(card?: IdleCard | null): Uint8Array;
      };
      const hit = m.chains.find((c) => c.code === code);
      if (hit && (!onChain || onChain())) return m.prepareResponse(hit);
      return m.prepareResponse(null);
    }
    return undefined;
  };
}

// ---- 1. Spell Speed 2 Continuous Trap EVENT_CHAINING (Blitzclique Return Stroke & Mind Shuffle) ----

test("duel 1: Blitzclique Return Stroke chains to opponent's Spell as QUICK_O, negates and destroys it", () => {
  const stroke = 23526128; // Blitzclique Return Stroke
  const script = mustWrite(stroke);
  assert.match(script, /SetType\(EFFECT_TYPE_QUICK_O\)/);
  assert.equal(checkedStatus(stroke), "MATCHES");

  // Also verify Mind Shuffle's EVENT_CHAINING effect registers as QUICK_O
  const mindScript = mustWrite(24749710);
  assert.doesNotMatch(mindScript, /EFFECT_TYPE_FIELD\+EFFECT_TYPE_TRIGGER_O/);

  const darkHole = 53129443; // Dark Hole (Spell)
  const blitzMon = 59921227; // Blitzclique Alternator (Blitzclique monster)
  let chained = false;
  const { duel } = runDuel(
    { [stroke]: script },
    [
      makeCard(darkHole, HAND, 0, 0, POS_FACEUP_ATTACK),
      makeCard(stroke, SZONE, 0, 1, POS_FACEUP_ATTACK),
      makeCard(blitzMon, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [
      chainWith(stroke, () => {
        chained = true;
        return true;
      }),
      SelectCardAdvancor({ code: blitzMon }),
    ],
    (idle, step) => {
      if (step === 0) {
        const dh = at(idle.activatableCards, darkHole);
        assert.ok(dh, "Player 0 should be able to activate Dark Hole");
        return idle.prepareResponse(IDLE.ACTIVATE, dh);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.equal(chained, true, "Blitzclique Return Stroke should chain to Dark Hole as Spell Speed 2 QUICK_O");
    assert.ok(fieldCards(duel, HAND, 1).some((c) => c.code === blitzMon), "Blitzclique monster returned to hand as cost");
    assert.ok(fieldCards(duel, GRAVE, 0).some((c) => c.code === darkHole), "Dark Hole negated and destroyed to GY");
  } finally {
    duel.endDuel();
  }
});

// ---- 2. aux.nbtg (Invoked Mechaba) ----

test("duel 2: Invoked Mechaba uses aux.nbtg, chains to Spell, negates and banishes it", () => {
  const mechaba = 75286621;
  const script = mustWrite(mechaba);
  assert.match(script, /SetTarget\(aux\.nbtg\)/);
  assert.match(script, /Duel\.IsChainNegatable\(ev\)/);
  assert.equal(checkedStatus(mechaba), "MATCHES");

  const darkHole = 53129443;
  const potOfGreed = 55144522;
  let chained = false;
  const { duel } = runDuel(
    { [mechaba]: script },
    [
      makeCard(darkHole, HAND, 0, 0, POS_FACEUP_ATTACK),
      makeCard(mechaba, MZONE, 0, 1, POS_FACEUP_ATTACK),
      makeCard(potOfGreed, HAND, 0, 1, POS_FACEUP_ATTACK),
    ],
    [
      chainWith(mechaba, () => {
        chained = true;
        return true;
      }),
      SelectCardAdvancor({ code: potOfGreed }),
    ],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, darkHole));
      return undefined;
    },
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.equal(chained, true, "Invoked Mechaba should chain to Dark Hole");
    assert.ok(fieldCards(duel, GRAVE, 1).some((c) => c.code === potOfGreed), "Spell sent to GY as cost");
    assert.ok(fieldCards(duel, REMOVED, 0).some((c) => c.code === darkHole), "Dark Hole negated and banished");
  } finally {
    duel.endDuel();
  }
});

// ---- 3. aux.bdcon (Favorite HERO Shining Flare Wingman) ----

test("duel 3: Favorite HERO Shining Flare Wingman uses aux.bdcon — burns on win, not on mutual destruction", () => {
  const wingman = 87758525; // ATK 2500
  const script = mustWrite(wingman);
  assert.match(script, /SetCondition\(aux\.bdcon\)/);
  assert.equal(checkedStatus(wingman), "EXPLAINED");

  // Case A: destroys a weaker monster (Kuriboh, ATK 300) -> inflicts 300 effect damage on top of 2200 battle damage
  const kuriboh = 40640057; // 300 ATK
  let lpWin = 8000;
  let winAttacked = false;
  {
    const { duel } = runDuel(
      { [wingman]: script },
      [makeCard(kuriboh, MZONE, 0, 0, POS_FACEUP_ATTACK), makeCard(wingman, MZONE, 0, 1, POS_FACEUP_ATTACK)],
      [SelectCardAdvancor({ code: kuriboh })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.END); // turn 1 (p0 ends)
        if (step === 1) return idle.prepareResponse(IDLE.BATTLE); // turn 2 (p1 enters BP)
        return undefined;
      },
      (battle) => {
        if (battle.player === 1 && battle.attackableCards.length && !winAttacked) {
          winAttacked = true;
          return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
        }
        return battle.prepareResponse(BATTLE.END);
      },
    );
    try {
      assert.deepEqual(scriptErrors, []);
      lpWin = duel.queryFieldInfo().field.players[0].lp;
    } finally {
      duel.endDuel();
    }
  }
  assert.equal(lpWin, 8000 - 2200 - 300, "Should inflict 2200 battle + 300 original ATK burn");

  // Case B: mutual battle destruction against Dark Magician (ATK 2500) -> aux.bdcon prevents burn trigger
  const darkMagician = 46986414; // 2500 ATK
  let lpMutual = 8000;
  let mutualAttacked = false;
  {
    const { duel } = runDuel(
      { [wingman]: script },
      [makeCard(darkMagician, MZONE, 0, 0, POS_FACEUP_ATTACK), makeCard(wingman, MZONE, 0, 1, POS_FACEUP_ATTACK)],
      [SelectCardAdvancor({ code: darkMagician })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.END);
        if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
        return undefined;
      },
      (battle) => {
        if (battle.player === 1 && battle.attackableCards.length && !mutualAttacked) {
          mutualAttacked = true;
          return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
        }
        return battle.prepareResponse(BATTLE.END);
      },
    );
    try {
      assert.deepEqual(scriptErrors, []);
      lpMutual = duel.queryFieldInfo().field.players[0].lp;
    } finally {
      duel.endDuel();
    }
  }
  assert.equal(lpMutual, 8000, "Mutual destruction must not trigger aux.bdcon burn");
});

// ---- 4. PHASE_ trigger CountLimit(1) (Psychic End Punisher) ----

test("duel 4: Psychic End Punisher's PHASE_BATTLE_START trigger activates at most once per Battle Phase", () => {
  const pep = 60465049; // Psychic End Punisher (3500 ATK)
  const script = mustWrite(pep);
  assert.match(script, /EVENT_PHASE\+PHASE_BATTLE_START[\s\S]*?SetCountLimit\(1\)/);

  let activations = 0;
  const { duel } = runDuel(
    { [pep]: script },
    [makeCard(pep, MZONE, 0, 0, POS_FACEUP_ATTACK)],
    [
      chainWith(pep, () => {
        if (activations < 5) {
          activations++;
          return true;
        }
        return false;
      }),
    ],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.END);
      if (step === 2) return idle.prepareResponse(IDLE.BATTLE);
      return undefined;
    },
    (battle) => battle.prepareResponse(BATTLE.MAIN2),
    [6000, 8000],
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.equal(activations, 1, "PHASE_BATTLE_START trigger must fire only once, not infinitely");
    const mon = fieldCards(duel, MZONE, 0).find((c) => c.code === pep);
    assert.equal(mon?.attack, 3500 + 2000, "Psychic End Punisher should gain 2000 ATK once");
  } finally {
    duel.endDuel();
  }
});

// ---- 5. freesMonsterZone on SINGLE SUMMON_SUCCESS self-banish (Beautunaful Princess) ----

test("duel 5: Beautunaful Princess activates on a full 5-monster board by freeing its own MZone", () => {
  const princess = 6625096; // Beautunaful Princess (Level 1 Fish)
  const script = mustWrite(princess);
  assert.match(script, /Duel\.GetMZoneCount\(tp,e:GetHandler\(\)\)>=1/);

  const sevenColoredFish = 23771716; // Level 4 Fish
  const kojikocy = 15013468;
  let activated = false;
  const { duel } = runDuel(
    { [princess]: script },
    [
      makeCard(princess, HAND, 0, 0, POS_FACEUP_ATTACK),
      // Fill 4 of 5 Main Monster Zones; Normal Summoning Beautunaful Princess fills all 5
      makeCard(kojikocy, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(kojikocy, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(kojikocy, MZONE, 2, 0, POS_FACEUP_ATTACK),
      makeCard(kojikocy, MZONE, 3, 0, POS_FACEUP_ATTACK),
      makeCard(sevenColoredFish, DECK, 12, 0, POS_FACEDOWN_DEFENSE),
    ],
    [
      chainWith(princess, () => {
        activated = true;
        return true;
      }),
      SelectCardAdvancor({ code: sevenColoredFish }),
    ],
    (idle, step) => {
      if (step === 0) {
        const ns = at(idle.summonableCards, princess);
        assert.ok(ns, "Player 0 should be able to Normal Summon Beautunaful Princess into the 5th zone");
        return idle.prepareResponse(IDLE.SUMMON, ns);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.equal(activated, true, "Beautunaful Princess should activate even when all 5 MMZs are full");
    assert.ok(fieldCards(duel, REMOVED, 0).some((c) => c.code === princess), "Beautunaful Princess banished as cost");
    assert.ok(
      fieldCards(duel, MZONE, 0).some((c) => c.code === sevenColoredFish),
      `Fish monster Special Summoned from Deck; MZONE=${JSON.stringify(fieldCards(duel, MZONE, 0).map((c) => c.code))}`,
    );
  } finally {
    duel.endDuel();
  }
});

// ---- 6. aux.bfgcost with onActivationAfterTarget (Theorealize) ----

test("registration 6: Theorealize emits aux.bfgcost when DECLARE runs in target", () => {
  const script = mustWrite(48739627);
  assert.match(script, /SetCost\(aux\.bfgcost\)/);
  assert.match(script, /Duel\.AnnounceRace/);
  assert.match(script, /Duel\.AnnounceAttribute/);
});

// ---- 7. CANNOT_DIRECT_ATTACK omits redundant SetValue(1) (Maliss in Underground & Hercules Base) ----

test("registration 7: CANNOT_DIRECT_ATTACK omits redundant SetValue(1)", () => {
  const maliss = mustWrite(68337209);
  assert.doesNotMatch(maliss, /EFFECT_CANNOT_DIRECT_ATTACK[\s\S]{0,80}SetValue\(1\)/);

  const hercules = mustWrite(97616504);
  assert.doesNotMatch(hercules, /EFFECT_CANNOT_DIRECT_ATTACK[\s\S]{0,80}SetValue\(1\)/);
  assert.equal(checkedStatus(97616504), "EXPLAINED");
});
