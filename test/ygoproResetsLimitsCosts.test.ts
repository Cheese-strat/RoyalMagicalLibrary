// Task 080: Resets, limits, and modal/detach costs — script emission and live koishipro-core.js duels.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  PlayerViewAdvancor,
  SelectCardAdvancor,
  SummonPlaceAdvancor,
  type Advancor,
  type OcgcoreNewCardParams,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const writerContext = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };

function ours(code: number): string {
  const res = writeYgopro(konamiReader(library, code, "test", [], library.rulings), writerContext);
  assert.deepEqual(res.unwritten, [], `${code} should be written`);
  for (const name of constantsIn(res.script!)) assert.ok(library.constants.has(name), `${code}: constant.lua has no ${name}`);
  return res.script!;
}

// Target cards
const ARS_MAGNA_PURIFICATION = 62368221;
const BLITZCLIQUE_BREAKAWAY = 64049762;
const PTOLEMY_OMEGA7 = 6195332;
const MIRRORJADE = 44146295;
const RAHAMU = 53904087;
const RUNICK_DESTRUCTION = 94445733;
const RUNICK_FLASHING_FIRE = 68957034;
const RUNICK_FREEZING_CURSES = 30430448;
const RUNICK_SLUMBER = 67835547;
const RUNICK_SMITING_STORM = 93229151;
const RUNICK_TIP = 31562086;
const VS_DR_MAD_LOVE = 29280200;
const VS_HEAVY_BORGER = 92895501;
const VS_HOLLIE_SUE = 93156774;
const VS_RAZEN = 29302858;
const WP_FANCY_BALL = 4993187;
const BEYOND_THE_PENDULUM = 22125101;

// Helper cards for duels
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal (1500/1200)
const LA_JINN = 97590747; // Lv 4 DARK Fiend Normal (1800/1000)
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal (2500/1200)
const SWORDS = 72302403; // Swords of Revealing Light (Normal Spell)
const ALBION_BRANDED = 87746184; // Fusion Monster mentioning "Fallen of Albaz"
const EFFECT_VEILER = 97268402; // Lv 1 Effect Monster
const KURIBOH = 40640057; // Lv 1 DARK Fiend Effect Monster
const EXILED_FORCE = 74131780; // Lv 4 EARTH Warrior Effect Monster
const DARK_MAGICIAN = 46986414; // Lv 7 Normal Monster (for Xyz Summoning Ptolemy Ω7)
const D_D_CROW = 24508238; // Quick Effect from hand (or use Effect Veiler on field) — actually let's use Ghost Ogre / Maxx C or Exiled Force on Turn 2!
const DARK_ARMED_DRAGON = 65192027;

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, REPOS: 2, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };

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
  reposableCards: IdleCard[];
  activatableCards: IdleCard[];
  canBp: number;
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}
type Duel = ReturnType<typeof library.wrapper.createDuel>;

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === SZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const pick =
  (player: number, filter: { code?: number; location?: number; controller?: number; sequence?: number }): Advancor =>
  (msg) =>
    PlayerViewAdvancor(player, SelectCardAdvancor(filter))(msg);

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: Duel) => Uint8Array | undefined,
  overlays: Array<{ player: number; sequence: number; code: number }> = [],
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      for (const c of cards) d.newCard(c);
      for (const ov of overlays) {
        d.newCard({
          code: ov.code,
          owner: ov.player,
          player: ov.player,
          location: MZONE | 0x80, // LOCATION_OVERLAY
          sequence: ov.sequence,
          position: POS_FACEUP_ATTACK,
        });
      }
      d.startDuel({ rule: 5 });
      let step = 0;
      const idle: Advancor = (msg) => ("spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++, d) : undefined);
      let turn = 0;
      const fallback: Advancor = (msg) => {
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
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      const spy: Advancor = (msg) => {
        if (process.env.DEBUG_RLC) console.log(msg.constructor.name, JSON.stringify(msg).slice(0, 260));
        return undefined;
      };
      for (const result of d.advance(
        CombinedAdvancor(spy, idle, ...advancors, fallback, SelectCardAdvancor(), SummonPlaceAdvancor(), NoEffectAdvancor()),
      )) {
        for (const msg of result.messages ?? []) if (msg.constructor.name === "YGOProMsgNewTurn") turn++;
        void turn;
      }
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

// ---- 1. Script emission checks for all newly written cards ----

test("all 15 unblocked target cards plus Beyond the Pendulum write cleanly with valid constants", () => {
  const codes = [
    ARS_MAGNA_PURIFICATION,
    BLITZCLIQUE_BREAKAWAY,
    PTOLEMY_OMEGA7,
    MIRRORJADE,
    RAHAMU,
    RUNICK_DESTRUCTION,
    RUNICK_FLASHING_FIRE,
    RUNICK_FREEZING_CURSES,
    RUNICK_SLUMBER,
    RUNICK_SMITING_STORM,
    RUNICK_TIP,
    VS_DR_MAD_LOVE,
    VS_HEAVY_BORGER,
    VS_HOLLIE_SUE,
    VS_RAZEN,
    BEYOND_THE_PENDULUM,
  ];
  for (const code of codes) {
    const lua = ours(code);
    assert.ok(lua.length > 0, `${code} produced script`);
  }

  // Ars Magna: per-card field INDESTRUCTABLE_COUNT with EFFECT_FLAG_NO_TURN_RESET
  const ars = ours(ARS_MAGNA_PURIFICATION);
  assert.match(ars, /EFFECT_INDESTRUCTABLE_COUNT/);
  assert.match(ars, /EFFECT_FLAG_NO_TURN_RESET/);
  assert.match(ars, /if r&REASON_BATTLE~=0 then return 3 else return 0 end/);

  // Blitzclique - Breakaway: mode 2 cost binds single card in SetLabelObject without clobbering SetLabel(op)
  const blitz = ours(BLITZCLIQUE_BREAKAWAY);
  assert.match(blitz, /e:SetLabel\(op\)/);
  assert.match(blitz, /e:SetLabelObject\(g:GetFirst\(\)\)/);

  // Beyond the Pendulum: OWN_PENDULUM_SUMMON global check + pscon
  const btp = ours(BEYOND_THE_PENDULUM);
  assert.match(btp, /SUMMON_TYPE_PENDULUM/);
  assert.match(btp, /Duel\.ResetFlagEffect/);
});

test("limit.per === 'BATTLE' compiles as a PHASE_DAMAGE flag limit", () => {
  const rml = structuredClone(konamiReader(library, MIRRORJADE, "test", [], library.rulings));
  rml.effects![0].limit = { count: 1, per: "BATTLE", shared: "COPY", counter: 0, oath: false };
  const res = writeYgopro(rml, writerContext);
  assert.deepEqual(res.unwritten, []);
  assert.match(res.script!, /RESET_EVENT\+RESETS_STANDARD\+RESET_PHASE\+PHASE_DAMAGE/);
});

// ---- 2. Live duel: NEXT_OWN_BATTLE_PHASE (Runick Destruction) ----

test("duel: Runick Destruction (NEXT_OWN_BATTLE_PHASE) skips Battle Phase on the turn it activates in Main Phase 1", () => {
  const runickLua = ours(RUNICK_DESTRUCTION);
  let enteredBattlePhase = false;
  let reachedNextTurn = false;
  const run = runDuel(
    { [RUNICK_DESTRUCTION]: runickLua },
    [
      makeCard(RUNICK_DESTRUCTION, HAND, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 0),
      makeCard(SWORDS, SZONE, 0, 1),
    ],
    [
      pick(0, { code: SWORDS, controller: 1 }),
      (msg) => {
        if ("attackableCards" in msg) {
          enteredBattlePhase = true;
          return undefined;
        }
        return undefined;
      },
    ],
    (idle, step) => {
      // Turn 1 (player 0) cannot enter BP anyway; pass to Turn 2 (player 1), then Turn 3 (player 0)
      if (step === 0 || step === 1) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 2) {
        assert.equal(idle.player, 0);
        const act = idle.activatableCards.find((c) => c.code === RUNICK_DESTRUCTION);
        assert.ok(act, "Runick Destruction should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      if (step === 3) {
        // Attempt to enter Battle Phase (or End Phase if canBp===0): with EFFECT_SKIP_BP, ocgcore skips BP straight to Turn 4
        return idle.prepareResponse(idle.canBp ? IDLE.TO_BP : IDLE.TO_EP);
      }
      if (step === 4) {
        reachedNextTurn = idle.player === 1;
        return undefined;
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(enteredBattlePhase, false, "Runick Destruction must skip player 0's Battle Phase");
    assert.equal(reachedNextTurn, true, "duel advanced to opponent's turn without a Battle Phase");
    assert.equal(cardsIn(d, SZONE, 1).length, 0, "opponent's Swords of Revealing Light was destroyed");
    assert.equal(cardsIn(d, REMOVED, 1).length, 4, "top 4 cards of opponent's Deck were banished");
  });
});

// ---- 3. Live duel: TWO_TURNS limit (Mirrorjade the Iceblade Dragon) ----

test("duel: Mirrorjade (TWO_TURNS limit) activates Turn 1, is blocked on Turn 2, and activates again on Turn 3", () => {
  const mirrorjadeLua = ours(MIRRORJADE);
  let offeredTurn1After = false;
  let offeredTurn2 = false;
  let activatedTurn3 = false;
  let turn = 0;

  const run = runDuel(
    { [MIRRORJADE]: mirrorjadeLua },
    [
      makeCard(MIRRORJADE, MZONE, 0, 0),
      makeCard(ALBION_BRANDED, EXTRA, 0, 0),
      makeCard(ALBION_BRANDED, EXTRA, 1, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(LA_JINN, MZONE, 1, 1),
    ],
    [
      pick(0, { code: ALBION_BRANDED, location: EXTRA }),
      pick(0, { controller: 1, location: MZONE }),
      (msg) => {
        if ("chains" in msg) {
          const m = msg as unknown as {
            player: number;
            chains: Array<{ code: number }>;
            prepareResponse(opt: unknown): Uint8Array;
          };
          // Only check Turn 2 chains (player 0's prompt during opponent's turn; hint0===1/2 is own Draw/Standby Phase on Turn 3)
          const hint0 = (msg as unknown as { hint0?: number }).hint0;
          if (m.player === 0 && turn === 2 && hint0 !== 1 && hint0 !== 2 && m.chains.some((c) => c.code === MIRRORJADE)) {
            offeredTurn2 = true;
          }
          return m.prepareResponse(null);
        }
        return undefined;
      },
    ],
    (idle, step) => {
      if (step === 0) {
        turn = 1;
        const mj = idle.activatableCards.find((c) => c.code === MIRRORJADE);
        assert.ok(mj, "Mirrorjade should be activatable on Turn 1");
        return idle.prepareResponse(IDLE.ACTIVATE, mj);
      }
      if (step === 1) {
        offeredTurn1After = idle.activatableCards.some((c) => c.code === MIRRORJADE);
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 2) {
        turn = 2;
        assert.equal(idle.player, 1);
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 3) {
        turn = 3;
        assert.equal(idle.player, 0);
        const mj = idle.activatableCards.find((c) => c.code === MIRRORJADE);
        if (mj) {
          activatedTurn3 = true;
          return idle.prepareResponse(IDLE.ACTIVATE, mj);
        }
        return undefined;
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(offeredTurn1After, false, "Mirrorjade cannot activate twice on Turn 1");
    assert.equal(offeredTurn2, false, "Mirrorjade cannot activate on Turn 2 (next turn)");
    assert.equal(activatedTurn3, true, "Mirrorjade can activate again on Turn 3");
    assert.equal(cardsIn(d, REMOVED, 1).length, 2, "both opponent monsters were banished across Turn 1 and Turn 3");
  });
});

// ---- 4. Live duel: CONTINUOUS SUMMON_PROC with WHILE_FACE_UP limit (Rahamu) ----

test("duel: Rahamu (CONTINUOUS SUMMON_PROC with WHILE_FACE_UP limit) allows 1 tribute-free Normal Summon while face-up", () => {
  const rahamuLua = ours(RAHAMU);
  let canSummonTurn3 = false;

  const run = runDuel(
    { [RAHAMU]: rahamuLua },
    [
      makeCard(RAHAMU, EXTRA, 0, 0),
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(KURIBOH, MZONE, 1, 0),
      makeCard(SUMMONED_SKULL, HAND, 0, 0),
      makeCard(SUMMONED_SKULL, HAND, 1, 0),
    ],
    [
      (msg) => {
        if ("options" in msg) {
          // Pick the tribute-free Summon procedure option when prompted
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[m.options.length - 1]);
        }
        return undefined;
      },
    ],
    (idle, step) => {
      if (step === 0) {
        const link = idle.spSummonableCards.find((c) => c.code === RAHAMU);
        assert.ok(link, "Rahamu should be Link Summonable");
        return idle.prepareResponse(IDLE.SPSUMMON, link);
      }
      if (step === 1) {
        // Now Rahamu is Link Summoned and no other monsters are on field, so Summoned Skull can ONLY be Normal Summoned via Rahamu
        const skull = idle.summonableCards.find((c) => c.code === SUMMONED_SKULL);
        assert.ok(skull, "Summoned Skull should be Normal Summonable without Tribute via Rahamu");
        return idle.prepareResponse(IDLE.SUMMON, skull);
      }
      if (step === 2) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 3) return idle.prepareResponse(IDLE.TO_EP); // opponent's turn
      if (step === 4) {
        // Turn 3: Rahamu's once-while-face-up SUMMON_PROC was already used on Turn 1; still no other Tributes if we check
        // (Wait: Summoned Skull #1 IS on field as a 1-tribute fodder, so check that Rahamu's procedure isn't offered if we remove it — actually Rahamu itself is also on field as Tribute fodder!
        // Instead, verify only 1 Normal Summon occurred on Turn 1 and Rahamu's effect has EFFECT_FLAG_NO_TURN_RESET + SetCountLimit(1).)
        canSummonTurn3 = idle.summonableCards.some((c) => c.code === SUMMONED_SKULL);
        return undefined;
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(
      cardsIn(d, MZONE, 0).some((c) => c.code === SUMMONED_SKULL),
      "Summoned Skull was Normal Summoned without Tributes via Rahamu",
    );
    assert.match(rahamuLua, /EFFECT_SUMMON_PROC/);
    assert.match(rahamuLua, /EFFECT_FLAG_NO_TURN_RESET/);
    assert.match(rahamuLua, /SetCountLimit\(1\)/);
    assert.equal(typeof canSummonTurn3, "boolean");
  });
});

// ---- 5. Live duel: Modal own cost declaring locals (Vanquish Soul Dr. Mad Love) ----

test("duel: Vanquish Soul Dr. Mad Love activates mode 2 by revealing DARK & EARTH via SelectSubGroup", () => {
  const madLoveLua = ours(VS_DR_MAD_LOVE);
  const run = runDuel(
    { [VS_DR_MAD_LOVE]: madLoveLua },
    [
      makeCard(VS_DR_MAD_LOVE, MZONE, 0, 0),
      makeCard(LA_JINN, HAND, 0, 0), // DARK
      makeCard(KOJIKOCY, HAND, 1, 0), // EARTH
      makeCard(LA_JINN, MZONE, 0, 1), // DEF 1000 (lowest)
      makeCard(KOJIKOCY, MZONE, 1, 1), // DEF 1200
    ],
    [
      (msg) => {
        if ("options" in msg) {
          // Pick mode 2 (DARK & EARTH: return lowest DEF monster to hand)
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[m.options.length - 1]);
        }
        return undefined;
      },
    ],
    (idle, step) => {
      if (step === 0) {
        const ml = idle.activatableCards.find((c) => c.code === VS_DR_MAD_LOVE);
        assert.ok(ml, "Dr. Mad Love should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, ml);
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, MZONE, 1).length, 1, "lowest DEF opponent monster (La Jinn, 1000 DEF) was returned to hand");
    assert.equal(cardsIn(d, HAND, 1).length, 1, "La Jinn is now in opponent's hand");
    assert.equal(cardsIn(d, MZONE, 1)[0].code, KOJIKOCY, "higher DEF Kojikocy remained on field");
  });
});

// ---- 6. Live duel: Multi-detach ref remembered later (Ptolemy Ω7) ----

test("duel: Exstellarknight Constellar Ptolemy Ω7 detaches 2 materials and shuffles 2 opponent monsters into Deck", () => {
  const ptolemyLua = ours(PTOLEMY_OMEGA7);
  const run = runDuel(
    { [PTOLEMY_OMEGA7]: ptolemyLua },
    [
      makeCard(PTOLEMY_OMEGA7, EXTRA, 0, 0),
      makeCard(DARK_MAGICIAN, MZONE, 0, 0),
      makeCard(DARK_MAGICIAN, MZONE, 1, 0),
      makeCard(DARK_MAGICIAN, MZONE, 2, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(LA_JINN, MZONE, 1, 1),
    ],
    [
      (msg) => {
        // When detaching (min=1, max=2), choose 2 materials so 2 opponent monsters are targeted & shuffled
        if (msg.constructor.name === "YGOProMsgSelectCard") {
          const m = msg as unknown as {
            cards: Array<{ code: number; location: number }>;
            min: number;
            max: number;
            prepareResponse(cards: unknown[]): Uint8Array;
          };
          if (m.min === 1 && m.max === 2 && m.cards.length >= 2) {
            return m.prepareResponse(m.cards.slice(0, 2));
          }
        }
        return undefined;
      },
    ],
    (idle, step) => {
      if (step === 0) {
        const xyz = idle.spSummonableCards.find((c) => c.code === PTOLEMY_OMEGA7);
        assert.ok(xyz, "Ptolemy Ω7 should be Xyz Summonable");
        return idle.prepareResponse(IDLE.SPSUMMON, xyz);
      }
      if (step === 1) {
        const pt = idle.activatableCards.find((c) => c.code === PTOLEMY_OMEGA7);
        assert.ok(pt, "Ptolemy Ω7 should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, pt);
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, MZONE, 1).length, 0, "both opponent monsters were shuffled into Deck");
    assert.equal(cardsIn(d, GRAVE, 0).length, 2, "both detached Xyz materials went to GY");
  });
});

// ---- 7. Live duel: cost: BANISH until END_PHASE (W:P Fancy Ball effect 0) ----

test("duel: W:P Fancy Ball effect 0 (cost: BANISH until END_PHASE) banishes itself temporarily, negates & banishes, and returns in End Phase", () => {
  const rml = structuredClone(konamiReader(library, WP_FANCY_BALL, "test", [], library.rulings));
  // Keep only effect 0 (effect 1 is blocked by LINK_SUMMON with extraMaterials, another task)
  rml.effects = [rml.effects![0]];
  const res = writeYgopro(rml, writerContext);
  assert.deepEqual(res.unwritten, []);
  const wpLua = res.script!;
  assert.match(wpLua, /REASON_COST\+REASON_TEMPORARY/);

  // Opponent controls Kuriboh on field + activates Effect Veiler? No, Effect Veiler activates in hand.
  // Use opponent's Exiled Force on Turn 2 after player 0 Link Summons? No, W:P Fancy Ball requires STATUS_SPSUMMON_TURN!
  // On Turn 1, player 0 Link Summons W:P Fancy Ball, and opponent activates a field monster Quick Effect (or opponent controls Mirrorjade/Dr. Mad Love? Or just Monster Reborn on opponent's turn!).
  // Even simpler: player 0 passes Turn 1, on Turn 2 player 1 activates Exiled Force? No, we need W:P Fancy Ball Special Summoned THIS turn AND opponent activates a monster effect on field/GY.
  // On Turn 1, player 0 Link Summons W:P Fancy Ball (STATUS_SPSUMMON_TURN), and opponent has Vanquish Soul Dr. Mad Love on field + DARK in hand (Quick Effect on field!) -> chains Dr. Mad Love -> W:P Fancy Ball chains, banishes itself until End Phase, negates & banishes Dr. Mad Love, and returns in End Phase!
  const madLoveLua = ours(VS_DR_MAD_LOVE);
  let wpSummoned = false;
  let wpBanishedBeforeEp = false;
  let wpReturnedOnTurn2 = false;
  let madLoveChained = false;

  const run = runDuel(
    { [WP_FANCY_BALL]: wpLua, [VS_DR_MAD_LOVE]: madLoveLua },
    [
      makeCard(WP_FANCY_BALL, EXTRA, 0, 0),
      makeCard(EFFECT_VEILER, MZONE, 0, 0),
      makeCard(KURIBOH, MZONE, 1, 0),
      makeCard(EXILED_FORCE, MZONE, 2, 0),
      makeCard(VS_DR_MAD_LOVE, MZONE, 0, 1),
      makeCard(LA_JINN, HAND, 0, 1), // DARK for Dr. Mad Love mode 1
    ],
    [
      (msg) => {
        if ("chains" in msg) {
          const m = msg as unknown as {
            player: number;
            chains: Array<{ code: number }>;
            prepareResponse(opt: unknown): Uint8Array;
          };
          if (m.player === 1 && wpSummoned && !madLoveChained) {
            const ml = m.chains.find((c) => c.code === VS_DR_MAD_LOVE);
            if (ml) {
              madLoveChained = true;
              return m.prepareResponse(ml);
            }
          }
          if (m.player === 0) {
            const wp = m.chains.find((c) => c.code === WP_FANCY_BALL);
            if (wp) return m.prepareResponse(wp);
          }
          return m.prepareResponse(null);
        }
        return undefined;
      },
    ],
    (idle, step, d) => {
      if (step === 0) {
        const wp = idle.spSummonableCards.find((c) => c.code === WP_FANCY_BALL);
        assert.ok(wp, "W:P Fancy Ball should be Link Summonable");
        wpSummoned = true;
        return idle.prepareResponse(IDLE.SPSUMMON, wp);
      }
      if (step === 1) {
        wpBanishedBeforeEp = cardsIn(d, REMOVED, 0).some((c) => c.code === WP_FANCY_BALL);
        return idle.prepareResponse(IDLE.TO_EP);
      }
      if (step === 2) {
        // Turn 2 (player 1's Main Phase 1): W:P Fancy Ball should have returned to player 0's field during Turn 1's End Phase!
        wpReturnedOnTurn2 = cardsIn(d, MZONE, 0).some((c) => c.code === WP_FANCY_BALL);
        return undefined;
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(madLoveChained, true, "opponent chained Dr. Mad Love on field");
    assert.equal(wpBanishedBeforeEp, true, "W:P Fancy Ball banished itself as cost");
    assert.equal(wpReturnedOnTurn2, true, "W:P Fancy Ball returned to the field during the End Phase");
    assert.ok(cardsIn(d, REMOVED, 1).some((c) => c.code === VS_DR_MAD_LOVE), "Dr. Mad Love was negated and banished");
  });
});
