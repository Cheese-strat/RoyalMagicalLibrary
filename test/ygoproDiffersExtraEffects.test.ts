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

const TARGET_CODES = [
  37279096, // Ars Magna "Citrinitas"
  60344723, // Ars Magna Artmage
  99753860, // Ars Magna the Division and the Union
  36270527, // Ars Magna the Finite and the Infinite
  17749468, // Azamina
  12496261, // Dragunity Knight - Luin
  31321471, // Illusion of the Winter Raven Witch
  13529466, // Invoked Caliga
  69272449, // Maliss <P> White Rabbit
  45227328, // Salamangreat Gearblade
  74997493, // Saryuja Skull Dread
];

function checkCard(code: number) {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.deepEqual(res.unwritten, [], `${card.name} (${code}): ${res.unwritten.join("; ")}`);
  assert.ok(res.script, `${card.name} (${code}) expected non-null script`);
  for (const name of res.script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: constant.lua missing ${name}`);
  }
  const check = checkScript(library, code, res.script, res.bridge);
  explainCard(library, check, card.ruled, (rulings) => {
    try {
      const altCard = konamiReader(library, code, "test", [], rulings);
      const altRes = writeYgopro(altCard, context);
      if (altRes.unwritten.length || altRes.script === undefined) return undefined;
      return checkScript(library, code, altRes.script, altRes.bridge);
    } catch {
      return undefined;
    }
  });
  return { card, res, check };
}

test("all 11 target cards write cleanly with 0 ENGINE_ERRORs and aligned bridge tags", () => {
  for (const code of TARGET_CODES) {
    const { card, check } = checkCard(code);
    assert.notEqual(check.status, "ENGINE_ERROR", `${card.name} (${code}) gave ENGINE_ERROR: ${check.differences.join("; ")}`);
    if (check.bridge) {
      assert.equal(check.bridge.aligned, true, `${card.name} (${code}) bridge side-table misaligned`);
    }
  }
});

test("Ars Magna Citrinitas, Division and Union, and Finite and Infinite are EXPLAINED via bridge decisions", () => {
  for (const code of [37279096, 99753860, 36270527]) {
    const { card, check } = checkCard(code);
    assert.equal(
      check.status,
      "EXPLAINED",
      `${card.name} (${code}) expected EXPLAINED, got ${check.status}: ${check.atoms.filter((a) => !explained(a)).map((a) => a.atom).join("; ")}`,
    );
  }
  const artmage = checkCard(60344723);
  const artmageUnexplained = artmage.check.atoms.filter((a) => !explained(a)).map((a) => a.atom);
  assert.ok(!artmageUnexplained.includes("effect only in MyCard's: Type=QUICK_O Code=FREE_CHAIN"));
  assert.ok(!artmageUnexplained.includes("Condition s.function / (none)"));
});

test("bonus cards Baronne de Fleur (84815190), Beautunaful Princess (6625096), and Paidra (39931513) are EXPLAINED", () => {
  for (const code of [84815190, 6625096, 39931513]) {
    const { card, check } = checkCard(code);
    assert.equal(
      check.status,
      "EXPLAINED",
      `${card.name} (${code}) expected EXPLAINED, got ${check.status}: ${check.atoms.filter((a) => !explained(a)).map((a) => a.atom).join("; ")}`,
    );
  }
});

test("Maliss <P> White Rabbit (69272449) emits both AVOID_BATTLE_DAMAGE (own) and NO_BATTLE_DAMAGE (opponent)", () => {
  const { check } = checkCard(69272449);
  const unexplained = check.atoms.filter((a) => !explained(a)).map((a) => a.atom);
  assert.ok(!unexplained.some((a) => a.includes("NO_BATTLE_DAMAGE")), `unexpected NO_BATTLE_DAMAGE diff: ${unexplained.join("; ")}`);
  assert.ok(!unexplained.some((a) => a.includes("TargetRange")), `unexpected TargetRange diff: ${unexplained.join("; ")}`);
  assert.ok(check.ours.some((l) => l.includes("Code=AVOID_BATTLE_DAMAGE") && l.includes("TargetRange=MZONE, 0")));
  assert.ok(check.ours.some((l) => l.includes("Code=NO_BATTLE_DAMAGE") && l.includes("TargetRange=0, MZONE")));
});

test("Azamina (17749468) explains aux.chainreg via bridge:chainreg-helper", () => {
  const { check } = checkCard(17749468);
  const unexplained = check.atoms.filter((a) => !explained(a)).map((a) => a.atom);
  assert.ok(!unexplained.includes("Operation s.function / aux.chainreg"));
  assert.ok(check.atoms.some((a) => a.atom === "Operation s.function / aux.chainreg" && a.bridges.includes("chainreg-helper")));
});

// ---- Live koishipro-core.js duels ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const EXTRA = 0x40;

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
  spSummonableCards: IdleCard[];
  repositionableCards: IdleCard[];
  monsterSetableCards: IdleCard[];
  spellSetableCards: IdleCard[];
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
      let battleStep = 0;
      const mainAdv: Advancor = (msg) => {
        if ("spSummonableCards" in msg) return onIdle(msg as unknown as IdleMsg, idleStep++);
        if ("attackableCards" in msg) {
          if (onBattle) return onBattle(msg as unknown as BattleMsg, battleStep++);
          return (msg as unknown as BattleMsg).prepareResponse(BATTLE.END);
        }
        return undefined;
      };
      const selectUnselect: Advancor = (msg) => {
        if (msg.constructor.name === "YGOProMsgSelectUnselectCard") {
          const m = msg as unknown as {
            finishable: number;
            selectableCards: unknown[];
            prepareResponse(card: unknown | null): Uint8Array;
          };
          return m.prepareResponse(m.finishable ? null : m.selectableCards[0]);
        }
        return undefined;
      };
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if (msg.constructor.name === "YGOProMsgSelectPosition") {
          return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if (msg.constructor.name === "YGOProMsgSelectEffectYn") {
          return (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(false);
        }
        if ("chains" in msg) {
          const m = msg as unknown as { forced?: number; chains: IdleCard[]; prepareResponse(opt: IdleCard | null): Uint8Array };
          return m.prepareResponse(m.forced ? m.chains[0] : null);
        }
        return undefined;
      };
      const adv = CombinedAdvancor(mainAdv, selectUnselect, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      const lp = [8000, 8000];
      let steps = 0;
      for (const msg of d.advance(adv)) {
        if ("player" in msg && "amount" in msg && "type" in msg) {
          const m = msg as { player: number; amount: number; type: number };
          // MSG_DAMAGE (91)
          if (m.type === 91) lp[m.player] -= m.amount;
        }
        if (++steps > 400) break;
      }
      return { duel: d, lp };
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  let result!: { duel: ReturnType<typeof library.wrapper.createDuel>; lp: number[] };
  const entries = Object.entries(scripts);
  const wrap = (idx: number) => {
    if (idx === entries.length) {
      result = exec();
      return;
    }
    const [code, script] = entries[idx];
    library.withScript(Number(code), script, () => wrap(idx + 1));
  };
  scriptErrors = [];
  wrap(0);
  assert.deepEqual(scriptErrors, [], `ScriptErrors: ${scriptErrors.join("; ")}`);
  return result;
}

test("Duel 1: Maliss <P> White Rabbit (69272449) prevents battle damage to YOU from an opponent's pointing Maliss Link Monster", () => {
  // Opponent's Maliss <Q> White Binder (95454996, 2300 ATK, TOP arrow) in Opponent's EMZ (seq 5)
  // points directly across to Player 0's MMZ seq 3 where White Rabbit (69272449, 1200 ATK) sits.
  // When Opponent's White Binder attacks Player 0's White Rabbit on Turn 2, Player 0 must take 0 battle damage
  // (requiring EFFECT_NO_BATTLE_DAMAGE on 0, MZONE — previously Player 0 took 1100 damage!).
  const rabbitScript = checkCard(69272449).res.script!;
  let attacked = false;
  const { duel, lp } = runDuel(
    { 69272449: rabbitScript },
    [
      makeCard(69272449, MZONE, 3, 0, POS_FACEUP_ATTACK), // Player 0's White Rabbit in MMZ seq 3
      makeCard(95454996, MZONE, 5, 1, POS_FACEUP_ATTACK), // Player 1's Maliss <Q> White Binder in EMZ seq 5 (TOP arrow -> P0 seq 3)
    ],
    [SelectCardAdvancor({ code: 69272449 })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
      return undefined;
    },
    (battle) => {
      if (!attacked) {
        const binder = at(battle.attackableCards, 95454996);
        if (binder) {
          attacked = true;
          return battle.prepareResponse(BATTLE.ATTACK, binder);
        }
      }
      return undefined;
    },
  );
  // White Rabbit was destroyed by battle, so it is no longer in P0 MZONE, yet P0 took 0 battle damage!
  const p0Monsters = fieldCards(duel, MZONE, 0);
  duel.endDuel();
  assert.equal(attacked, true, "White Binder should have declared an attack");
  assert.equal(p0Monsters.length, 0, "White Rabbit should have been destroyed by battle with 2300 ATK White Binder");
  assert.equal(lp[0], 8000, "Player 0 should take 0 battle damage from opponent's pointing Maliss Link Monster");
});

test("Duel 2: Ars Magna Citrinitas (37279096) upgrades Ars Magna the Finite and the Infinite (36270527) to a Quick Effect on opponent's turn", () => {
  // Player 0 controls Citrinitas (37279096), Purification Power Patron (31822037, Link), and Finite & Infinite (36270527).
  // Player 1 controls Kojikocy (15013468) on Turn 2.
  // Because Citrinitas's EVENT_ADJUST switches 36270527's Ignition Effect to QUICK_O, Player 0 can activate it
  // during Player 1's Main Phase and banish Kojikocy!
  const citrinitasScript = checkCard(37279096).res.script!;
  const finiteScript = checkCard(36270527).res.script!;
  let activatedOnOppoTurn = false;
  let onOppoTurn = false;
  const quickChainAdv: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as { player: number; chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      if (onOppoTurn && m.player === 0 && !activatedOnOppoTurn) {
        const finite = at(m.chains, 36270527);
        if (finite) {
          activatedOnOppoTurn = true;
          return m.prepareResponse(finite);
        }
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };
  const { duel } = runDuel(
    { 37279096: citrinitasScript, 36270527: finiteScript },
    [
      makeCard(37279096, SZONE, 0, 0, POS_FACEUP_ATTACK), // Citrinitas face-up
      makeCard(31822037, MZONE, 5, 0, POS_FACEUP_ATTACK), // Purification Power Patron (Power Patron Link)
      makeCard(36270527, MZONE, 0, 0, POS_FACEUP_ATTACK), // Ars Magna the Finite and the Infinite
      makeCard(15013468, MZONE, 0, 1, POS_FACEUP_ATTACK), // Opponent's Kojikocy to banish
    ],
    [quickChainAdv, SelectCardAdvancor({ code: 15013468 })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) {
        onOppoTurn = true;
        return idle.prepareResponse(IDLE.END);
      }
      return undefined;
    },
  );
  const p1Monsters = fieldCards(duel, MZONE, 1);
  duel.endDuel();
  assert.equal(activatedOnOppoTurn, true, "36270527 should be activatable as a Quick Effect on opponent's turn via Citrinitas");
  assert.equal(p1Monsters.length, 0, "Opponent's Kojikocy should have been banished by 36270527's Quick Effect");
});

test("Duel 3: Saryuja Skull Dread (74997493) direct condition-gated 3+ Ignition Effect Special Summons from hand", () => {
  // Link Summon Saryuja Skull Dread using 4 monsters with different names:
  // Kojikocy (15013468), Blue-Eyes (89631139), Dark Magician (46986414), Summoned Skull (70781052),
  // plus Beaver Warrior (32452818) in hand to Special Summon via Saryuja's 3+ Ignition Effect!
  const saryujaScript = checkCard(74997493).res.script!;
  let summonedSaryuja = false;
  let usedIgnition = false;
  let idleLog = "";
  const { duel } = runDuel(
    { 74997493: saryujaScript },
    [
      makeCard(74997493, EXTRA, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(15013468, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(89631139, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(46986414, MZONE, 2, 0, POS_FACEUP_ATTACK),
      makeCard(70781052, MZONE, 3, 0, POS_FACEUP_ATTACK),
      makeCard(14898066, HAND, 0, 0), // Vorse Raider to SS from hand
    ],
    [SelectCardAdvancor({ code: 14898066 })],
    (idle, step) => {
      idleLog += `[step=${step},p=${idle.player},sp=${idle.spSummonableCards.map((c) => c.code)},act=${idle.activatableCards.map((c) => c.code)}]`;
      if (idle.player !== 0) return undefined;
      if (!summonedSaryuja) {
        const saryuja = at(idle.spSummonableCards, 74997493);
        if (saryuja) {
          summonedSaryuja = true;
          return idle.prepareResponse(IDLE.SPSUMMON, saryuja);
        }
      }
      if (!usedIgnition) {
        const saryujaAct = at(idle.activatableCards, 74997493);
        if (saryujaAct) {
          usedIgnition = true;
          return idle.prepareResponse(IDLE.ACTIVATE, saryujaAct);
        }
      }
      return undefined;
    },
  );
  const p0Monsters = fieldCards(duel, MZONE, 0);
  const vorse = p0Monsters.find((c) => c.code === 14898066);
  duel.endDuel();
  assert.equal(summonedSaryuja, true, `Saryuja should be Link Summoned with 4 materials (${idleLog})`);
  assert.equal(usedIgnition, true, `Saryuja's 3+ Ignition Effect should be activatable directly (${idleLog})`);
  assert.ok(vorse, `Vorse Raider should be Special Summoned from hand by Saryuja (${idleLog})`);
  assert.equal(vorse.attack, 2200, "Vorse Raider (1900 ATK) summoned to a zone Saryuja points to should gain 300 ATK from Saryuja's 2+ effect");
});
