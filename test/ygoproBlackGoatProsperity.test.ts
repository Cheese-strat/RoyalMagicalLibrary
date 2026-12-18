// Live koishipro-core.js duel verification for The Black Goat Laughs (49299410),
// Pot of Prosperity (84211599), and Called by the Grave (24224830).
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
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript } from "../src/check.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const writerContext = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const readCard = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(card: CardSchema): string {
  const res = writeYgopro(card, writerContext);
  assert.deepEqual(res.unwritten, [], `${card.code} (${card.name}) should write cleanly`);
  assert.equal(typeof res.script, "string", `${card.code} (${card.name}) should emit a script`);
  for (const name of constantsIn(res.script!)) assert.ok(library.constants.has(name), `${card.code}: constant.lua missing ${name}`);
  const checked = checkScript(library, card.code, res.script!);
  assert.notEqual(checked.status, "ENGINE_ERROR", `${card.code}: ENGINE_ERROR: ${checked.differences.join("; ")}`);
  return res.script!;
}

const THE_BLACK_GOAT_LAUGHS = 49299410;
const POT_OF_PROSPERITY = 84211599;
const CALLED_BY_THE_GRAVE = 24224830;
const RIKKA_KONKON = 76869711;
const RIKKA_GLAMOUR = 69164989;
const RIKKA_PRIMULA = 8129306; // Lv 4 Plant "Rikka"
const RIKKA_PRINCESS = 132308; // Lv 4 Plant "Rikka"
const WITCHCRAFTER_WALPURGIS = 32353566;
const WITCHCRAFTER_BYSTREET = 83289866;
const WITCHCRAFTER_SCHMIETTA = 21744288;
const WITCHCRAFTER_VERRE = 21522601;

const KOJIKOCY = 1184620;
const BLUE_EYES = 89631139;
const BLUE_EYES_ULTIMATE = 23995346;
const ANCIENT_RULES = 10667321; // Special Summon 1 Level 5+ Normal Monster from hand
const MONSTER_REBORN = 83764718; // Special Summon 1 monster from either GY
const LONEFIRE_BLOSSOM = 48686504; // Ignition: Tribute 1 face-up Plant; SS 1 Plant from Deck
const COMMAND_KNIGHT = 10375182; // Continuous: All Warrior monsters you control gain 400 ATK (1200 printed -> 1600)
const BURIAL_DD = 48976825; // Burial from a Different Dimension: return up to 3 banished monsters to GY
const SPARKS = 76103675; // Inflict 200 damage to opponent
const POT_OF_GREED = 55144522; // Draw 2 cards
const DARK_HOLE = 53129443;
const RAIGEKI = 12580477;

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SPSUMMON: 1, ACTIVATE: 5, TO_EP: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
interface IdleMsg {
  player: number;
  spSummonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}
type Duel = ReturnType<typeof library.wrapper.createDuel>;

const makeCard = (code: number, location: number, sequence = 0, player = 0, owner = player, position?: number): OcgcoreNewCardParams => ({
  code,
  owner,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);
const has = (d: Duel, location: number, code: number, player = 0) => cardsIn(d, location, player).some((c) => c.code === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const announceCode = (code: number): Advancor => (msg) => {
  if (!("opcodes" in msg)) return undefined;
  return (msg as unknown as { prepareResponse(c: number): Uint8Array }).prepareResponse(code);
};

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: Duel) => Uint8Array | undefined,
  opts: { deck?: number; drawCount?: number } = {},
) {
  const { deck = 10, drawCount = 0 } = opts;
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount });
      for (let i = 0; i < deck; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idle: Advancor = (msg) => ("spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++, d) : undefined);
      const fallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      for (const _ of d.advance(CombinedAdvancor(idle, ...advancors, fallback, SummonPlaceAdvancor(), NoEffectAdvancor())));
      return d;
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  scriptErrors = [];
  const duel = Object.entries(scripts).reduce<() => Duel>(
    (next, [code, script]) => () => library.withScript(Number(code), script, next),
    exec,
  )();
  return { duel, errors: [...scriptErrors] };
}

function withDuel(run: ReturnType<typeof runDuel>, check: (d: Duel) => void) {
  try {
    assert.deepEqual(run.errors, []);
    check(run.duel);
  } finally {
    run.duel.endDuel();
  }
}

test("The Black Goat Laughs (49299410) effect 1: blocks Special Summon of declared monster from hand, allows from GY", () => {
  const script = mustWrite(readCard(THE_BLACK_GOAT_LAUGHS));
  let goatActivated = false;
  let ancientRulesBlocked = false;
  let rebornSummoned = false;

  withDuel(
    runDuel(
      { [THE_BLACK_GOAT_LAUGHS]: script },
      [
        // Set on field: wait 1 turn? No, place on field in SZONE face-down — in ocgcore newCard in SZONE
        // can be activated immediately on turn 1 (was not Set this turn via SSet).
        makeCard(THE_BLACK_GOAT_LAUGHS, SZONE, 0, 0, 0, POS_FACEDOWN_DEFENSE),
        makeCard(ANCIENT_RULES, HAND, 0, 0),
        makeCard(BLUE_EYES, HAND, 1, 0),
        makeCard(MONSTER_REBORN, HAND, 2, 0),
        makeCard(BLUE_EYES, GRAVE, 0, 0),
      ],
      [
        announceCode(BLUE_EYES),
        SelectCardAdvancor({ code: BLUE_EYES }),
      ],
      (idle, step) => {
        if (step === 0) {
          const goat = idle.activatableCards.find((c) => c.code === THE_BLACK_GOAT_LAUGHS);
          assert.ok(goat, "The Black Goat Laughs should be activatable");
          goatActivated = true;
          return idle.prepareResponse(IDLE.ACTIVATE, goat);
        }
        if (step === 1) {
          // Ancient Rules should NOT be activatable because Blue-Eyes in hand cannot be Special Summoned
          ancientRulesBlocked = !idle.activatableCards.some((c) => c.code === ANCIENT_RULES);
          // Monster Reborn SHOULD be activatable because Special Summon from GY is allowed
          const reborn = idle.activatableCards.find((c) => c.code === MONSTER_REBORN);
          assert.ok(reborn, "Monster Reborn should still be activatable (GY SS is allowed)");
          rebornSummoned = true;
          return idle.prepareResponse(IDLE.ACTIVATE, reborn);
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(goatActivated);
      assert.ok(ancientRulesBlocked, "Ancient Rules should be blocked from Special Summoning declared Blue-Eyes from hand");
      assert.ok(rebornSummoned);
      assert.ok(has(d, MZONE, BLUE_EYES, 0), "Blue-Eyes should be Special Summoned from GY via Monster Reborn");
    },
  );
});

test("The Black Goat Laughs (49299410) effect 2: banishes from GY and blocks field monster effect activations of declared name", () => {
  const script = mustWrite(readCard(THE_BLACK_GOAT_LAUGHS));
  let lonefireActivatableBefore = false;
  let lonefireActivatableAfter = true;

  withDuel(
    runDuel(
      { [THE_BLACK_GOAT_LAUGHS]: script },
      [
        makeCard(THE_BLACK_GOAT_LAUGHS, GRAVE, 0, 0),
        makeCard(LONEFIRE_BLOSSOM, MZONE, 0, 0),
        makeCard(LONEFIRE_BLOSSOM, DECK, 0, 0),
      ],
      [announceCode(LONEFIRE_BLOSSOM)],
      (idle, step) => {
        if (step === 0) {
          lonefireActivatableBefore = idle.activatableCards.some((c) => c.code === LONEFIRE_BLOSSOM);
          const goat = idle.activatableCards.find((c) => c.code === THE_BLACK_GOAT_LAUGHS);
          assert.ok(goat, "The Black Goat Laughs GY effect should be activatable");
          return idle.prepareResponse(IDLE.ACTIVATE, goat);
        }
        if (step === 1) {
          lonefireActivatableAfter = idle.activatableCards.some((c) => c.code === LONEFIRE_BLOSSOM);
          return undefined;
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(lonefireActivatableBefore, "Lonefire Blossom should be activatable before Black Goat GY effect");
      assert.ok(!lonefireActivatableAfter, "Lonefire Blossom on the field should be blocked after Black Goat GY effect");
      assert.ok(has(d, REMOVED, THE_BLACK_GOAT_LAUGHS, 0), "The Black Goat Laughs should be banished as cost");
    },
  );
});

test("Pot of Prosperity (84211599): banishes 3 face-down, excavates 3, adds 1, bottoms rest, halves damage, locks effect draws", () => {
  const script = mustWrite(readCard(POT_OF_PROSPERITY));
  let potOfGreedBlocked = false;
  let opponentLp = 8000;

  // Deck: 10 Kojikocy base, then we add 3 distinct cards on top (highest sequences = top of deck in ocgcore)
  withDuel(
    runDuel(
      { [POT_OF_PROSPERITY]: script },
      [
        makeCard(POT_OF_PROSPERITY, HAND, 0, 0),
        makeCard(SPARKS, HAND, 1, 0),
        makeCard(POT_OF_GREED, HAND, 2, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 0, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 1, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 2, 0),
        makeCard(DARK_HOLE, DECK, 0, 0),
        makeCard(RAIGEKI, DECK, 1, 0),
        makeCard(MONSTER_REBORN, DECK, 2, 0),
        makeCard(KOJIKOCY, DECK, 0, 1),
      ],
      [
        SelectCardAdvancor(
          { code: BLUE_EYES_ULTIMATE },
          { code: BLUE_EYES_ULTIMATE },
          { code: BLUE_EYES_ULTIMATE },
          { code: RAIGEKI },
        ),
      ],
      (idle, step) => {
        if (step === 0) {
          const pot = idle.activatableCards.find((c) => c.code === POT_OF_PROSPERITY);
          assert.ok(pot, "Pot of Prosperity should be activatable");
          return idle.prepareResponse(IDLE.ACTIVATE, pot);
        }
        if (step === 1) {
          potOfGreedBlocked = !idle.activatableCards.some((c) => c.code === POT_OF_GREED);
          const sparks = idle.activatableCards.find((c) => c.code === SPARKS);
          assert.ok(sparks, "Sparks should be activatable");
          return idle.prepareResponse(IDLE.ACTIVATE, sparks);
        }
        return undefined;
      },
      { deck: 0 },
    ),
    (d) => {
      // Check banished Extra Deck cards (3 face-down)
      const removed = cardsIn(d, REMOVED, 0);
      assert.equal(removed.length, 3, "3 Extra Deck cards should be banished");
      // Check chosen card added to hand
      assert.ok(has(d, HAND, RAIGEKI, 0), "Chosen excavated card (Raigeki) should be added to hand");
      // Check the other 2 excavated cards are at the bottom of the Deck (sequences 0 and 1)
      const deckCards = cardsIn(d, DECK, 0).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      const bottomTwo = new Set([deckCards[0]?.code, deckCards[1]?.code]);
      assert.ok(
        bottomTwo.has(DARK_HOLE) && bottomTwo.has(MONSTER_REBORN),
        `Remaining excavated cards should be at bottom of Deck, got sequences 0,1 = ${[...bottomTwo]}`,
      );
      // Check Pot of Greed was blocked by CANNOT_DRAW oath
      assert.ok(potOfGreedBlocked, "Pot of Greed should be blocked the turn Pot of Prosperity is activated");
      // Check Sparks damage was halved (200 -> 100)
      opponentLp = d.queryFieldInfo().field.players[1].lp;
      assert.equal(opponentLp, 7900, "Opponent should take 100 damage (Sparks 200 halved)");
    },
  );
});

test("Pot of Prosperity (84211599): cannot be activated after drawing by a card effect, but normal Draw Phase draw is allowed", () => {
  const script = mustWrite(readCard(POT_OF_PROSPERITY));

  // Case A: Draw by Pot of Greed first -> Prosperity is blocked
  let prosperityBlockedAfterGreed = false;
  withDuel(
    runDuel(
      { [POT_OF_PROSPERITY]: script },
      [
        makeCard(POT_OF_GREED, HAND, 0, 0),
        makeCard(POT_OF_PROSPERITY, HAND, 1, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 0, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 1, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 2, 0),
      ],
      [],
      (idle, step) => {
        if (step === 0) {
          const greed = idle.activatableCards.find((c) => c.code === POT_OF_GREED);
          assert.ok(greed);
          return idle.prepareResponse(IDLE.ACTIVATE, greed);
        }
        if (step === 1) {
          prosperityBlockedAfterGreed = !idle.activatableCards.some((c) => c.code === POT_OF_PROSPERITY);
          return undefined;
        }
        return undefined;
      },
    ),
    () => {
      assert.ok(prosperityBlockedAfterGreed, "Pot of Prosperity should not be activatable after drawing by card effect");
    },
  );

  // Case B: Normal Draw Phase draw (drawCount: 1) -> Prosperity IS still activatable
  let prosperityActivatableAfterNormalDraw = false;
  withDuel(
    runDuel(
      { [POT_OF_PROSPERITY]: script },
      [
        makeCard(POT_OF_PROSPERITY, HAND, 0, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 0, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 1, 0),
        makeCard(BLUE_EYES_ULTIMATE, EXTRA, 2, 0),
      ],
      [],
      (idle, step) => {
        if (step === 0) {
          prosperityActivatableAfterNormalDraw = idle.activatableCards.some((c) => c.code === POT_OF_PROSPERITY);
          return undefined;
        }
        return undefined;
      },
      { drawCount: 1 },
    ),
    () => {
      assert.ok(prosperityActivatableAfterNormalDraw, "Normal Draw Phase draw should NOT block Pot of Prosperity");
    },
  );
});

test("Called by the Grave (24224830): banishes opponent GY monster and negates activated effects of same original name (even after banished monster leaves banishment)", () => {
  const script = mustWrite(readCard(CALLED_BY_THE_GRAVE));
  let lonefireActivated = false;

  withDuel(
    runDuel(
      { [CALLED_BY_THE_GRAVE]: script },
      [
        makeCard(CALLED_BY_THE_GRAVE, HAND, 0, 0),
        makeCard(BURIAL_DD, HAND, 1, 0),
        makeCard(LONEFIRE_BLOSSOM, MZONE, 0, 0),
        makeCard(LONEFIRE_BLOSSOM, DECK, 0, 0),
        makeCard(LONEFIRE_BLOSSOM, GRAVE, 0, 1),
      ],
      [
        SelectCardAdvancor(
          { code: LONEFIRE_BLOSSOM, controller: 1 },
          { code: LONEFIRE_BLOSSOM, controller: 1 },
          { code: LONEFIRE_BLOSSOM, controller: 0 },
        ),
      ],
      (idle, step) => {
        if (step === 0) {
          const cbtg = idle.activatableCards.find((c) => c.code === CALLED_BY_THE_GRAVE);
          assert.ok(cbtg, "Called by the Grave should be activatable");
          return idle.prepareResponse(IDLE.ACTIVATE, cbtg);
        }
        if (step === 1) {
          // Return the banished Lonefire Blossom back to opponent's GY via Burial from a Different Dimension
          const burial = idle.activatableCards.find((c) => c.code === BURIAL_DD);
          assert.ok(burial, "Burial from a Different Dimension should be activatable");
          return idle.prepareResponse(IDLE.ACTIVATE, burial);
        }
        if (step === 2) {
          // Now activate our own Lonefire Blossom on the field: it should still resolve negated!
          const lonefire = idle.activatableCards.find((c) => c.code === LONEFIRE_BLOSSOM);
          assert.ok(lonefire, "Lonefire Blossom can still activate (Called by the Grave negates at resolution)");
          lonefireActivated = true;
          return idle.prepareResponse(IDLE.ACTIVATE, lonefire);
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(lonefireActivated);
      assert.ok(has(d, GRAVE, LONEFIRE_BLOSSOM, 1), "Opponent's Lonefire was returned to GY by Burial");
      assert.ok(has(d, GRAVE, LONEFIRE_BLOSSOM, 0), "P0's Lonefire was Tributed as cost");
      assert.ok(!has(d, MZONE, LONEFIRE_BLOSSOM, 0), "P0's Lonefire effect should be negated (no Plant Special Summoned from Deck)");
    },
  );
});

test("Called by the Grave (24224830): negates continuous field effects of monsters with the same original name", () => {
  const script = mustWrite(readCard(CALLED_BY_THE_GRAVE));
  let atkBefore = 0;

  withDuel(
    runDuel(
      { [CALLED_BY_THE_GRAVE]: script },
      [
        makeCard(CALLED_BY_THE_GRAVE, HAND, 0, 0),
        makeCard(COMMAND_KNIGHT, MZONE, 0, 0),
        makeCard(COMMAND_KNIGHT, GRAVE, 0, 1),
      ],
      [SelectCardAdvancor({ code: COMMAND_KNIGHT, controller: 1 })],
      (idle, step, d) => {
        if (step === 0) {
          atkBefore = cardsIn(d, MZONE, 0).find((c) => c.code === COMMAND_KNIGHT)?.attack ?? 0;
          const cbtg = idle.activatableCards.find((c) => c.code === CALLED_BY_THE_GRAVE);
          assert.ok(cbtg);
          return idle.prepareResponse(IDLE.ACTIVATE, cbtg);
        }
        return undefined;
      },
    ),
    (d) => {
      const atkAfter = cardsIn(d, MZONE, 0).find((c) => c.code === COMMAND_KNIGHT)?.attack ?? 0;
      assert.equal(atkBefore, 1600, "Command Knight should boost its own ATK from 1200 to 1600 before Called by the Grave");
      assert.equal(atkAfter, 1200, "Command Knight's continuous field effect should be negated (ATK back to 1200)");
      assert.ok(has(d, REMOVED, COMMAND_KNIGHT, 1), "Opponent's Command Knight should be banished");
    },
  );
});

test("Rikka Konkon (76869711) + Rikka Glamour (69164989): both RML scripts let Glamour Tribute opponent's face-up non-Plant monster", () => {
  const konkonScript = mustWrite(readCard(RIKKA_KONKON));
  const glamourScript = mustWrite(readCard(RIKKA_GLAMOUR));

  const answerYes: Advancor = (msg) => {
    if ("desc" in msg && "player" in msg && !("position" in msg) && !("chains" in msg)) {
      return (msg as unknown as { prepareResponse(b: boolean): Uint8Array }).prepareResponse(true);
    }
    return undefined;
  };

  withDuel(
    runDuel(
      { [RIKKA_KONKON]: konkonScript, [RIKKA_GLAMOUR]: glamourScript },
      [
        makeCard(RIKKA_KONKON, HAND, 0, 0),
        makeCard(RIKKA_GLAMOUR, HAND, 1, 0),
        makeCard(BLUE_EYES, MZONE, 0, 1, 1, POS_FACEUP_ATTACK),
        makeCard(RIKKA_PRIMULA, DECK, 0, 0),
        makeCard(RIKKA_PRINCESS, DECK, 1, 0),
      ],
      [
        answerYes,
        SelectCardAdvancor(
          { code: BLUE_EYES, controller: 1 },
          { code: RIKKA_PRIMULA },
          { code: RIKKA_PRINCESS },
        ),
      ],
      (idle, step) => {
        if (step === 0) {
          const konkon = idle.activatableCards.find((c) => c.code === RIKKA_KONKON);
          assert.ok(konkon, "Rikka Konkon should be activatable from hand");
          return idle.prepareResponse(IDLE.ACTIVATE, konkon);
        }
        if (step === 1) {
          const glamour = idle.activatableCards.find((c) => c.code === RIKKA_GLAMOUR);
          assert.ok(glamour, "Rikka Glamour should be activatable");
          return idle.prepareResponse(IDLE.ACTIVATE, glamour);
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(has(d, GRAVE, BLUE_EYES, 1), "Opponent's face-up Blue-Eyes should be Tributed for Rikka Glamour's cost via Rikka Konkon");
      assert.ok(!has(d, MZONE, BLUE_EYES, 1), "Blue-Eyes should no longer be on opponent's field");
      assert.ok(has(d, HAND, RIKKA_PRIMULA, 0), "Rikka Glamour should add Primula to hand");
      assert.ok(has(d, HAND, RIKKA_PRINCESS, 0), "Rikka Glamour should also add same-Level Plant (Rikka Princess) because a monster was Tributed");
    },
  );
});

test("Witchcrafter Walpurgis (32353566) + Witchcrafter Schmietta (21744288): both RML scripts replace Schmietta's discard with Deck send (0 Spells in hand)", () => {
  const walpurgisScript = mustWrite(readCard(WITCHCRAFTER_WALPURGIS));
  const schmiettaScript = mustWrite(readCard(WITCHCRAFTER_SCHMIETTA));

  withDuel(
    runDuel(
      { [WITCHCRAFTER_WALPURGIS]: walpurgisScript, [WITCHCRAFTER_SCHMIETTA]: schmiettaScript },
      [
        makeCard(WITCHCRAFTER_WALPURGIS, HAND, 0, 0),
        makeCard(WITCHCRAFTER_SCHMIETTA, MZONE, 0, 0),
        makeCard(WITCHCRAFTER_BYSTREET, DECK, 0, 0),
        makeCard(WITCHCRAFTER_VERRE, DECK, 1, 0),
      ],
      [SelectCardAdvancor({ code: WITCHCRAFTER_BYSTREET }, { code: WITCHCRAFTER_VERRE })],
      (idle, step) => {
        if (step === 0) {
          const walp = idle.activatableCards.find((c) => c.code === WITCHCRAFTER_WALPURGIS);
          assert.ok(walp, "Witchcrafter Walpurgis should be activatable from hand");
          return idle.prepareResponse(IDLE.ACTIVATE, walp);
        }
        if (step === 1) {
          const schmietta = idle.activatableCards.find((c) => c.code === WITCHCRAFTER_SCHMIETTA);
          assert.ok(schmietta, "Schmietta should be activatable with 0 Spells in hand via Walpurgis EFFECT_COST_REPLACE");
          return idle.prepareResponse(IDLE.ACTIVATE, schmietta);
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(has(d, GRAVE, WITCHCRAFTER_SCHMIETTA, 0), "Schmietta should be Tributed");
      assert.ok(has(d, GRAVE, WITCHCRAFTER_BYSTREET, 0), "Bystreet should be sent from Deck to GY by Walpurgis cost replacement");
      assert.ok(has(d, MZONE, WITCHCRAFTER_VERRE, 0), "Verre should be Special Summoned from Deck");
    },
  );
});

test("Witchcrafter Walpurgis (32353566) solo drop-in with MyCard's stock Witchcrafter Schmietta (21744288)", () => {
  const walpurgisScript = mustWrite(readCard(WITCHCRAFTER_WALPURGIS));

  withDuel(
    runDuel(
      { [WITCHCRAFTER_WALPURGIS]: walpurgisScript }, // Schmietta uses MyCard's official script!
      [
        makeCard(WITCHCRAFTER_WALPURGIS, HAND, 0, 0),
        makeCard(WITCHCRAFTER_SCHMIETTA, MZONE, 0, 0),
        makeCard(WITCHCRAFTER_BYSTREET, DECK, 0, 0),
        makeCard(WITCHCRAFTER_VERRE, DECK, 1, 0),
      ],
      [SelectCardAdvancor({ code: WITCHCRAFTER_BYSTREET }, { code: WITCHCRAFTER_VERRE })],
      (idle, step) => {
        if (step === 0) {
          const walp = idle.activatableCards.find((c) => c.code === WITCHCRAFTER_WALPURGIS);
          assert.ok(walp);
          return idle.prepareResponse(IDLE.ACTIVATE, walp);
        }
        if (step === 1) {
          const schmietta = idle.activatableCards.find((c) => c.code === WITCHCRAFTER_SCHMIETTA);
          assert.ok(schmietta, "MyCard's stock Schmietta should see our Walpurgis SetCode(id) compat marker");
          return idle.prepareResponse(IDLE.ACTIVATE, schmietta);
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(has(d, GRAVE, WITCHCRAFTER_BYSTREET, 0), "Bystreet should be sent from Deck to GY");
      assert.ok(has(d, MZONE, WITCHCRAFTER_VERRE, 0), "Verre should be Special Summoned from Deck");
    },
  );
});

test("Witchcrafter Bystreet (83289866) + Witchcrafter Schmietta (21744288): sends Bystreet from SZone to GY instead of discarding", () => {
  const bystreetScript = mustWrite(readCard(WITCHCRAFTER_BYSTREET));
  const schmiettaScript = mustWrite(readCard(WITCHCRAFTER_SCHMIETTA));

  withDuel(
    runDuel(
      { [WITCHCRAFTER_BYSTREET]: bystreetScript, [WITCHCRAFTER_SCHMIETTA]: schmiettaScript },
      [
        makeCard(WITCHCRAFTER_BYSTREET, HAND, 0, 0),
        makeCard(WITCHCRAFTER_SCHMIETTA, MZONE, 0, 0),
        makeCard(WITCHCRAFTER_VERRE, DECK, 0, 0),
      ],
      [SelectCardAdvancor({ code: WITCHCRAFTER_VERRE })],
      (idle, step) => {
        if (step === 0) {
          const bs = idle.activatableCards.find((c) => c.code === WITCHCRAFTER_BYSTREET);
          assert.ok(bs);
          return idle.prepareResponse(IDLE.ACTIVATE, bs);
        }
        if (step === 1) {
          const schmietta = idle.activatableCards.find((c) => c.code === WITCHCRAFTER_SCHMIETTA);
          assert.ok(schmietta, "Schmietta should be activatable with 0 Spells in hand via Bystreet EFFECT_COST_REPLACE");
          return idle.prepareResponse(IDLE.ACTIVATE, schmietta);
        }
        return undefined;
      },
    ),
    (d) => {
      assert.ok(has(d, GRAVE, WITCHCRAFTER_BYSTREET, 0), "Bystreet should be sent from SZone to GY as cost replacement");
      assert.ok(has(d, MZONE, WITCHCRAFTER_VERRE, 0), "Verre should be Special Summoned from Deck");
    },
  );
});
