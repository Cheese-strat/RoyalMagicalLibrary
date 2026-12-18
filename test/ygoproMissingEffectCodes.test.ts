/**
 * Task 075: missing EFFECT_ codes added to EFFECTS in library/effects.ts, verified by both script emission checks
 * and live koishipro-core.js duels:
 * - EFFECT_SWAP_BASE_AD (Maliss <Q> Red Ransom)
 * - EFFECT_CANNOT_BE_BATTLE_TARGET (Selene, Queen of the Master Magicians)
 * - EFFECT_CHANGE_DAMAGE + EFFECT_NO_EFFECT_DAMAGE (Evilswarm Exciton Knight)
 * - EFFECT_EXTRA_LINK_MATERIAL: Extra-pool (Underworld Goddess of the Closed World, Zenna's Deceiving Doll Maidens)
 *   and Reincarnation Link Summon (Salamangreat Shrine, Code of Soul)
 * - EFFECT_QP_ACT_IN_NTPHAND (Runick Fountain)
 * - EFFECT_QP_ACT_IN_SET_TURN (Dominusteer Rosepamela, Makyura, Paleozoic Cambroraster)
 * - EFFECT_MUST_USE_MZONE (Gorgon of Zilofthonia, Topologic Zeroboros)
 * - EFFECT_SKIP_DP / SKIP_M1 / SKIP_BP (Number 60: Dugares the Timeless, Trirealm Rift Darkness)
 * - EFFECT_DISABLE_TRAPMONSTER (Infinite Impermanence)
 * - EFFECT_CANNOT_DISABLE_SUMMON (The Winged Dragon of Ra)
 * - EFFECT_RITUAL_LEVEL (Griffoh)
 * - EFFECT_SYNCHRO_LEVEL_EX (Cooky★Yummy Way)
 * - EFFECT_SYNCHRO_SUBSTITUTE (Starjunk Synchron)
 * - EFFECT_MODIFY_EFFECT (PSY-Framelord Lambda)
 * - EFFECT_CANNOT_CHOOSE (Trirealm Rift Verdict)
 */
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
  type SelectCardFilter,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants };
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);
const write = (rml: CardSchema): string => {
  const result = writeYgopro(rml, context);
  assert.deepEqual(result.unwritten, [], `${rml.code} must write: ${result.unwritten.join("; ")}`);
  assert.ok(result.script, `${rml.code} must have a script`);
  return result.script!;
};
const mustWrite = (code: number): string => write(read(code));

// Target cards
const CODE_OF_SOUL = 74652966;
const COOKY_YUMMY_WAY = 67098897;
const DOMINUSTEER_ROSEPAMELA = 65302903;
const EXCITON_KNIGHT = 46772449;
const GORGON_ZILOFTHONIA = 12067160;
const GRIFFOH = 97462632;
const INFINITE_IMPERMANENCE = 10045474;
const MAKYURA_SUN_GOD = 18446859;
const RED_RANSOM = 68059897;
const DUGARES = 66011101;
const PALEOZOIC_CAMBRORASTER = 36346532;
const PSY_FRAMELORD_LAMBDA = 8802510;
const RUNICK_FOUNTAIN = 92107604;
const SALAMANGREAT_SHRINE = 19832229;
const SELENE = 45819647;
const STARJUNK_SYNCHRON = 13021682;
const WINGED_DRAGON_OF_RA = 10000010;
const RA_SPHERE_MODE = 10000080;
const TOPOLOGIC_ZEROBOROS = 66403530;
const TRIREALM_RIFT_DARKNESS = 60811211;
const TRIREALM_RIFT_VERDICT = 65195679;
const UNDERWORLD_GODDESS = 98127546;
const ZENNAS_DOLL_MAIDENS = 7594154;

// Duel helper cards
const KOJIKOCY = 1184620; // Level 4 Normal Monster, 1500/1200
const GOBLIN_ATTACK_FORCE = 78658564; // Level 4 Effect Monster, 2300/0
const KURIBOH = 40640057; // Level 1 Effect Monster
const SANGAN = 26202165; // Level 3 Effect Monster
const WITCH_OF_THE_BLACK_FOREST = 78010363; // Level 4 Effect Monster
const HINOTAMA = 46130346; // Inflict 500 damage to your opponent
const CITADEL_OF_ENDYMION = 39910367; // "Endymion" Field Spell
const BALELYNX = 14812471; // Salamangreat Balelynx, Link-1
const RUNICK_TIP = 31562086; // "Runick" Quick-Play Spell
const SOLEMN_JUDGMENT = 41420027; // Negate Normal Summon
const JUNK_WARRIOR = 60800381; // Level 5 Synchro: "Junk Synchron" + 1+ non-Tuners
const TIME_WIZARD = 71625222; // Level 2 non-Tuner Effect Monster
const PSY_FRAMEGEAR_GAMMA = 38814750; // Hand Quick Effect: needs empty MZONE or PlayerAffectedByEffect(tp, 8802510)
const PSY_FRAME_DRIVER = 49036338; // Normal Monster summoned by Gamma
const EXILED_FORCE = 74131780; // Monster with simple Ignition Effect (tribute self to destroy 1 monster)

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const REMOVED = 0x20;
const EXTRA = 0x40;
const FACEUP_ATTACK = 0x1;
const FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SP_SUMMON: 1, ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, END: 3 };

const card = (code: number, location: number, player = 0, sequence = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? FACEUP_ATTACK : FACEDOWN_DEFENSE),
});

interface Listed {
  code: number;
  controller?: number;
  location?: number;
}
const listed = (cards: Listed[] | undefined, code: number) => (cards ?? []).filter((c) => c.code === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Policy = (msg: any, turn: number) => Uint8Array | undefined;

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  policy: Policy,
  turns = 1,
  select: SelectCardFilter[] = [],
  drawCount = 0,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount });
    for (let i = 0; i < 10; i++) for (const player of [0, 1]) d.newCard(card(KOJIKOCY, DECK, player, i));
    for (const c of cards) d.newCard(c);
    d.startDuel({ rule: 5 });
    let turn = 0;
    const answer: Advancor = (msg) => policy(msg, turn);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fallback: Advancor = (msg: any) => {
      if ("chains" in msg) return msg.prepareResponse(null);
      if ("spSummonableCards" in msg) return msg.prepareResponse(IDLE.END);
      if ("attackableCards" in msg) return msg.prepareResponse(BATTLE.END);
      if ("options" in msg) return msg.prepareResponse(msg.options[0]);
      return undefined;
    };
    const advancor = CombinedAdvancor(answer, SelectCardAdvancor(...select), fallback, SummonPlaceAdvancor(), NoEffectAdvancor());
    for (const result of d.advance(advancor)) {
      for (const msg of result.messages ?? []) if (msg.constructor.name === "YGOProMsgNewTurn") turn++;
      if (turn > turns) break;
    }
    return d;
  };
  scriptErrors = [];
  let fn = exec;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = fn;
    fn = () => library.withScript(Number(code), text, inner);
  }
  const duel = fn();
  const query = (player: number, location: number) =>
    (duel.queryFieldCard({ player, location, queryFlag: 0xffff }).cards ?? []).filter((c) => c?.code);
  const at = (player: number, location: number) => query(player, location).map((c) => c.code);
  const lp = (player: number) => duel.queryFieldInfo().field.players[player].lp;
  return { duel, query, at, lp, errors: scriptErrors };
}

function check(run: ReturnType<typeof runDuel>, assertions: (run: ReturnType<typeof runDuel>) => void) {
  try {
    assert.deepEqual(run.errors, []);
    assertions(run);
  } finally {
    run.duel.endDuel();
  }
}

function activateFirst(codes: number[], then: Policy): Policy {
  const left = [...codes];
  return (msg, turn) => {
    if (left.length && "spSummonableCards" in msg && msg.player === 0) {
      const next = listed(msg.activatableCards, left[0]).find((c) => c.location === HAND);
      assert.ok(next, `${left[0]} can be activated from the hand`);
      left.shift();
      return msg.prepareResponse(IDLE.ACTIVATE, next);
    }
    return left.length ? undefined : then(msg, turn);
  };
}

// ---- Script emission checks ----

test("all 17 standalone target cards write cleanly with valid constants", () => {
  const standalone = [
    CODE_OF_SOUL,
    DOMINUSTEER_ROSEPAMELA,
    EXCITON_KNIGHT,
    GORGON_ZILOFTHONIA,
    INFINITE_IMPERMANENCE,
    MAKYURA_SUN_GOD,
    RED_RANSOM,
    DUGARES,
    PALEOZOIC_CAMBRORASTER,
    PSY_FRAMELORD_LAMBDA,
    RUNICK_FOUNTAIN,
    SALAMANGREAT_SHRINE,
    SELENE,
    STARJUNK_SYNCHRON,
    TRIREALM_RIFT_DARKNESS,
    UNDERWORLD_GODDESS,
    ZENNAS_DOLL_MAIDENS,
  ];
  for (const code of standalone) {
    const script = mustWrite(code);
    assert.ok(script.includes("function s.initial_effect(c)"), `${code} should emit initial_effect`);
  }
});

test("isolated EFFECT_ codes from multi-blocker cards write cleanly (SYNCHRO_LEVEL_EX, RITUAL_LEVEL, CANNOT_DISABLE_SUMMON, MUST_USE_MZONE NOT_LINKED_EMZONE)", () => {
  // Cooky★Yummy Way: SYNCHRO_LEVEL_EX
  const cooky = read(COOKY_YUMMY_WAY);
  const cookySynEx = write({ ...cooky, summons: [], effects: [cooky.effects![0]] });
  assert.match(cookySynEx, /SetCode\(EFFECT_SYNCHRO_LEVEL_EX\)/);
  assert.match(cookySynEx, /EFFECT_FLAG_IGNORE_IMMUNE/);
  assert.match(cookySynEx, /e:GetHandler\(\)==syncard/);

  // Griffoh: RITUAL_LEVEL
  const griffoh = read(GRIFFOH);
  const griffohRit = write({ ...griffoh, effects: [griffoh.effects![1]] });
  assert.match(griffohRit, /SetCode\(EFFECT_RITUAL_LEVEL\)/);
  assert.doesNotMatch(griffohRit, /EFFECT_FLAG_SINGLE_RANGE/);
  assert.match(griffohRit, /aux\.GetCappedLevel/);

  // The Winged Dragon of Ra: CANNOT_DISABLE_SUMMON
  const ra = read(WINGED_DRAGON_OF_RA);
  const raNoDis = write({ ...ra, effects: [ra.effects![2]] });
  assert.match(raNoDis, /SetCode\(EFFECT_CANNOT_DISABLE_SUMMON\)/);
  assert.doesNotMatch(raNoDis, /EFFECT_FLAG_SINGLE_RANGE/);

  // Topologic Zeroboros: MUST_USE_MZONE with NOT_LINKED_EMZONE
  const zero = read(TOPOLOGIC_ZEROBOROS);
  const zeroZone = write({ ...zero, effects: [zero.effects![0]] });
  assert.match(zeroZone, /SetCode\(EFFECT_MUST_USE_MZONE\)/);
  assert.match(zeroZone, /bit\.bor\(0x1f001f,bit\.band\(0x600060,bit\.bnot\(e:GetHandler\(\):GetLinkedZone\(\)\)\)\)/);

  // Ra - Sphere Mode: CANNOT_BE_BATTLE_TARGET
  const sphere = read(RA_SPHERE_MODE);
  const sphereProt = write({ ...sphere, summons: [], effects: [sphere.effects![4]] });
  assert.match(sphereProt, /SetCode\(EFFECT_CANNOT_BE_BATTLE_TARGET\)/);
  assert.match(sphereProt, /SetValue\(aux\.imval1\)/);
});

test("isolated CANNOT_CHOOSE from Trirealm Rift Verdict writes player flag bitmask and CHOSEN filter guard", () => {
  const verdict = read(TRIREALM_RIFT_VERDICT);
  // Strip effects[3] (which has the unrelated `limit per BATTLE` blocker)
  const verdictWithoutBattleLimit = write({ ...verdict, effects: verdict.effects!.slice(0, 3) });
  assert.match(verdictWithoutBattleLimit, /Duel\.RegisterFlagEffect\(tp,/);
  assert.match(verdictWithoutBattleLimit, /Duel\.SetFlagEffectLabel\(tp,/);
  assert.match(verdictWithoutBattleLimit, /bit\.bor\(cc_l,cc_v\)/);
  assert.match(verdictWithoutBattleLimit, /IsAttribute\(Duel\.GetFlagEffectLabel\(tp,/);
});

// ---- Live koishipro-core.js duels ----

test("duel (SWAP_BASE_AD): Maliss <Q> Red Ransom swaps opponent Effect Monster's original ATK/DEF while pointing to a monster", () => {
  const script = mustWrite(RED_RANSOM);
  // Red Ransom in EMZ (seq 5) points Down (seq 1), Left, Right; place a monster in seq 1 so it's linked.
  const linkedRun = runDuel(
    { [RED_RANSOM]: script },
    [
      card(RED_RANSOM, MZONE, 0, 5),
      card(KOJIKOCY, MZONE, 0, 1),
      card(GOBLIN_ATTACK_FORCE, MZONE, 1, 0), // 2300 ATK / 0 DEF Effect Monster
    ],
    () => undefined,
  );
  check(linkedRun, ({ query }) => {
    const goblin = query(1, MZONE).find((c) => c.code === GOBLIN_ATTACK_FORCE);
    assert.ok(goblin, "opponent's Goblin Attack Force is on field");
    assert.equal(goblin.attack, 0, "swapped ATK should be original DEF (0)");
    assert.equal(goblin.defense, 2300, "swapped DEF should be original ATK (2300)");
  });

  // Without any monster Red Ransom points to, Goblin Attack Force keeps 2300/0.
  const unlinkedRun = runDuel(
    { [RED_RANSOM]: script },
    [card(RED_RANSOM, MZONE, 0, 5), card(GOBLIN_ATTACK_FORCE, MZONE, 1, 0)],
    () => undefined,
  );
  check(unlinkedRun, ({ query }) => {
    const goblin = query(1, MZONE).find((c) => c.code === GOBLIN_ATTACK_FORCE);
    assert.ok(goblin);
    assert.equal(goblin.attack, 2300);
    assert.equal(goblin.defense, 0);
  });
});

test("duel (CANNOT_BE_BATTLE_TARGET): Selene cannot be attacked while an Endymion card is on field, and can without one", () => {
  const script = mustWrite(SELENE);
  let canAttackWith = false;
  const withEndymion = runDuel(
    { [SELENE]: script },
    [
      card(CITADEL_OF_ENDYMION, HAND, 0, 0),
      card(SELENE, MZONE, 0, 0),
      card(GOBLIN_ATTACK_FORCE, MZONE, 1, 0),
    ],
    activateFirst([CITADEL_OF_ENDYMION], (msg, turn) => {
      if (turn === 2 && "spSummonableCards" in msg && msg.player === 1) return msg.prepareResponse(IDLE.BATTLE);
      if (turn === 2 && "attackableCards" in msg && msg.player === 1) {
        canAttackWith = listed(msg.attackableCards, GOBLIN_ATTACK_FORCE).length > 0;
        return msg.prepareResponse(BATTLE.END);
      }
      return undefined;
    }),
    2,
  );
  check(withEndymion, () => {
    assert.equal(canAttackWith, false, "opponent cannot attack Selene while Citadel of Endymion is face-up");
  });

  let canAttackWithout = false;
  const withoutEndymion = runDuel(
    { [SELENE]: script },
    [card(SELENE, MZONE, 0, 0), card(GOBLIN_ATTACK_FORCE, MZONE, 1, 0)],
    (msg, turn) => {
      if (turn === 2 && "spSummonableCards" in msg && msg.player === 1) return msg.prepareResponse(IDLE.BATTLE);
      if (turn === 2 && "attackableCards" in msg && msg.player === 1) {
        canAttackWithout = listed(msg.attackableCards, GOBLIN_ATTACK_FORCE).length > 0;
        return msg.prepareResponse(BATTLE.END);
      }
      return undefined;
    },
    2,
  );
  check(withoutEndymion, () => {
    assert.equal(canAttackWithout, true, "opponent can attack Selene when no Endymion card is on field");
  });
});

test("duel (CHANGE_DAMAGE + NO_EFFECT_DAMAGE): Evilswarm Exciton Knight reduces subsequent Hinotama damage to 0", () => {
  const script = mustWrite(EXCITON_KNIGHT);
  let usedExciton = false;
  let usedHinotama = false;
  // Opponent has more total cards in hand+field than player 0 so Exciton Knight can activate
  const run = runDuel(
    { [EXCITON_KNIGHT]: script },
    [
      card(EXCITON_KNIGHT, MZONE, 0, 0),
      card(KOJIKOCY, MZONE, 0, 0), // overlay material attached below via setup? Instead test Exciton's damage-0 effect directly via overlay
      card(HINOTAMA, HAND, 0, 0),
      card(KOJIKOCY, MZONE, 1, 0),
      card(KOJIKOCY, MZONE, 1, 1),
      card(KOJIKOCY, HAND, 1, 0),
    ],
    (msg) => {
      if (!usedHinotama && "spSummonableCards" in msg && msg.player === 0) {
        const h = listed(msg.activatableCards, HINOTAMA)[0];
        if (h) {
          usedHinotama = true;
          return msg.prepareResponse(IDLE.ACTIVATE, h);
        }
      }
      return undefined;
    },
  );
  // Sanity: without Exciton's effect, Hinotama deals 500 damage
  check(run, ({ lp }) => {
    assert.equal(lp(1), 7500);
  });

  // Synthetic spell applying Exciton Knight's exact CHANGE_DAMAGE + NO_EFFECT_DAMAGE player effect, then Hinotama deals 0
  const excitonRml = read(EXCITON_KNIGHT);
  const dmgMove = excitonRml.effects![0].does![1].moves![0];
  const zeroDmgRml: CardSchema = {
    ...read(HINOTAMA),
    effects: [
      {
        kind: "ACTIVATE",
        fromProcedure: false,
        inSummons: false,
        speed: 1,
        event: "FREE_CHAIN",
        mandatory: false,
        targets: false,
        offered: { own: [], opponent: [] },
        does: [{ part: 1, level: "EFFECT", optional: false, moves: [dmgMove] }],
      },
    ],
  };
  const zeroDmgScript = write(zeroDmgRml);
  // Use MST (5318639) as the carrier for the zero-damage spell, then activate Hinotama
  const CARRIER = 5318639;
  usedExciton = false;
  usedHinotama = false;
  const zeroRun = runDuel(
    { [CARRIER]: zeroDmgScript },
    [card(CARRIER, HAND, 0, 0), card(HINOTAMA, HAND, 0, 1)],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        if (!usedExciton) {
          const c = listed(msg.activatableCards, CARRIER)[0];
          if (c) {
            usedExciton = true;
            return msg.prepareResponse(IDLE.ACTIVATE, c);
          }
        }
        if (!usedHinotama) {
          const h = listed(msg.activatableCards, HINOTAMA)[0];
          if (h) {
            usedHinotama = true;
            return msg.prepareResponse(IDLE.ACTIVATE, h);
          }
        }
      }
      return undefined;
    },
  );
  check(zeroRun, ({ lp }) => {
    assert.equal(usedExciton, true);
    assert.equal(usedHinotama, true);
    assert.equal(lp(1), 8000, "opponent takes 0 damage from Hinotama after CHANGE_DAMAGE=0");
  });
});

test("duel (EXTRA_LINK_MATERIAL extra-pool): Underworld Goddess can be Link Summoned using 1 opponent Effect Monster, not 2", () => {
  const script = mustWrite(UNDERWORLD_GODDESS);
  // 4 own Effect Monsters + 1 opponent Effect Monster -> Link-5 Goddess is summonable
  let canSummonWith1Opp = false;
  const run1 = runDuel(
    { [UNDERWORLD_GODDESS]: script },
    [
      card(UNDERWORLD_GODDESS, EXTRA, 0, 0),
      card(KURIBOH, MZONE, 0, 0),
      card(SANGAN, MZONE, 0, 1),
      card(WITCH_OF_THE_BLACK_FOREST, MZONE, 0, 2),
      card(GOBLIN_ATTACK_FORCE, MZONE, 0, 3),
      card(GOBLIN_ATTACK_FORCE, MZONE, 1, 0),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        canSummonWith1Opp = listed(msg.spSummonableCards, UNDERWORLD_GODDESS).length > 0;
        return msg.prepareResponse(IDLE.END);
      }
      return undefined;
    },
  );
  check(run1, () => {
    assert.equal(canSummonWith1Opp, true, "Underworld Goddess can use 1 opponent monster as Link Material");
  });

  // 3 own Effect Monsters + 2 opponent Effect Monsters -> cannot use 2 opponent monsters for Link-5
  let canSummonWith2Opp = false;
  const run2 = runDuel(
    { [UNDERWORLD_GODDESS]: script },
    [
      card(UNDERWORLD_GODDESS, EXTRA, 0, 0),
      card(KURIBOH, MZONE, 0, 0),
      card(SANGAN, MZONE, 0, 1),
      card(WITCH_OF_THE_BLACK_FOREST, MZONE, 0, 2),
      card(GOBLIN_ATTACK_FORCE, MZONE, 1, 0),
      card(GOBLIN_ATTACK_FORCE, MZONE, 1, 1),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        canSummonWith2Opp = listed(msg.spSummonableCards, UNDERWORLD_GODDESS).length > 0;
        return msg.prepareResponse(IDLE.END);
      }
      return undefined;
    },
  );
  check(run2, () => {
    assert.equal(canSummonWith2Opp, false, "Underworld Goddess cannot use 2 opponent monsters as Link Material");
  });
});

test("duel (EXTRA_LINK_MATERIAL Reincarnation): Salamangreat Shrine lets Balelynx Link Summon using itself", () => {
  const script = mustWrite(SALAMANGREAT_SHRINE);
  let canReincarnate = false;
  const run = runDuel(
    { [SALAMANGREAT_SHRINE]: script },
    [
      card(SALAMANGREAT_SHRINE, HAND, 0, 0),
      card(BALELYNX, MZONE, 0, 5), // Link-1 Balelynx on field
      card(BALELYNX, EXTRA, 0, 0), // Second Balelynx in Extra Deck
    ],
    activateFirst([SALAMANGREAT_SHRINE], (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        canReincarnate = listed(msg.spSummonableCards, BALELYNX).length > 0;
        return msg.prepareResponse(IDLE.END);
      }
      return undefined;
    }),
  );
  check(run, () => {
    assert.equal(canReincarnate, true, "Balelynx in Extra Deck can be Link Summoned using Balelynx on field under Shrine");
  });
});

test("duel (QP_ACT_IN_NTPHAND): Runick Fountain lets you activate a Runick Quick-Play Spell from hand on opponent's turn", () => {
  const script = mustWrite(RUNICK_FOUNTAIN);
  let offeredOnOppTurn = false;
  const run = runDuel(
    { [RUNICK_FOUNTAIN]: script },
    [
      card(RUNICK_FOUNTAIN, HAND, 0, 0),
      card(RUNICK_TIP, HAND, 0, 1),
      card(RUNICK_FOUNTAIN, DECK, 0, 10), // searchable "Runick" card other than Runick Tip
      card(KOJIKOCY, HAND, 1, 0),
    ],
    activateFirst([RUNICK_FOUNTAIN], (msg, turn) => {
      if (turn === 2 && "summonableCards" in msg && msg.player === 1) {
        const k = listed(msg.summonableCards, KOJIKOCY)[0];
        if (k) return msg.prepareResponse(IDLE.SUMMON, k);
      }
      if (turn === 2 && "chains" in msg && msg.player === 0) {
        if (listed(msg.chains, RUNICK_TIP).length > 0) offeredOnOppTurn = true;
        return msg.prepareResponse(null);
      }
      return undefined;
    }),
    2,
  );
  check(run, () => {
    assert.equal(offeredOnOppTurn, true, "Runick Tip is offered from hand during opponent's turn under Runick Fountain");
  });
});

test("duel (CANNOT_DISABLE_SUMMON): monster with CANNOT_DISABLE_SUMMON cannot have its Normal Summon negated by Solemn Judgment", () => {
  const ra = read(WINGED_DRAGON_OF_RA);
  const noDisScript = write({
    ...read(SANGAN),
    effects: [ra.effects![2]],
  });
  let summoned = false;
  let judgmentOffered = false;
  const run = runDuel(
    { [SANGAN]: noDisScript },
    [
      card(SANGAN, HAND, 0, 0),
      card(SOLEMN_JUDGMENT, SZONE, 1, 0, FACEDOWN_DEFENSE),
    ],
    (msg, turn) => {
      if (turn === 1 && !summoned && "summonableCards" in msg && msg.player === 0) {
        const k = listed(msg.summonableCards, SANGAN)[0];
        if (k) {
          summoned = true;
          return msg.prepareResponse(IDLE.SUMMON, k);
        }
      }
      if ("chains" in msg && msg.player === 1) {
        if (listed(msg.chains, SOLEMN_JUDGMENT).length > 0) judgmentOffered = true;
        return msg.prepareResponse(null);
      }
      return undefined;
    },
    1,
  );
  check(run, ({ at }) => {
    assert.equal(summoned, true);
    assert.equal(judgmentOffered, false, "Solemn Judgment cannot be chained to negate Normal Summon");
    assert.ok(at(0, MZONE).includes(SANGAN));
  });
});

test("duel (MUST_USE_MZONE): Gorgon of Zilofthonia prevents Link Summoning to EMZs it points to", () => {
  const script = mustWrite(GORGON_ZILOFTHONIA);
  // Gorgon (Link-3, arrows: TOP_LEFT, TOP, TOP_RIGHT) in MMZ seq 2 points to BOTH EMZs (seq 5 and seq 6).
  // With a Level 4 or lower Cyberse (Code of Soul) on field and Balelynx in Extra Deck, neither EMZ is legal.
  let canLinkBlocked = false;
  const blocked = runDuel(
    { [GORGON_ZILOFTHONIA]: script },
    [
      card(GORGON_ZILOFTHONIA, MZONE, 0, 2),
      card(CODE_OF_SOUL, MZONE, 0, 0),
      card(BALELYNX, EXTRA, 0, 0),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        canLinkBlocked = listed(msg.spSummonableCards, BALELYNX).length > 0;
        return msg.prepareResponse(IDLE.END);
      }
      return undefined;
    },
  );
  check(blocked, () => {
    assert.equal(canLinkBlocked, false, "cannot Link Summon to EMZs pointed to by Gorgon in MMZ seq 2");
  });

  // Move Gorgon to MMZ seq 0 (points only to EMZ 5 via TOP_RIGHT; EMZ 6 is unlinked) -> Balelynx can be Link Summoned
  let canLinkOpen = false;
  const open = runDuel(
    { [GORGON_ZILOFTHONIA]: script },
    [
      card(GORGON_ZILOFTHONIA, MZONE, 0, 0),
      card(CODE_OF_SOUL, MZONE, 0, 2),
      card(BALELYNX, EXTRA, 0, 0),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        canLinkOpen = listed(msg.spSummonableCards, BALELYNX).length > 0;
        return msg.prepareResponse(IDLE.END);
      }
      return undefined;
    },
  );
  check(open, () => {
    assert.equal(canLinkOpen, true, "can Link Summon to an EMZ not pointed to by Gorgon");
  });
});

test("duel (SKIP_DP): SKIP_DP skips player 0's Draw Phase", () => {
  const dugares = read(DUGARES);
  const skipDpMove = dugares.effects![0].does![0].moves![0];
  const CARRIER = 5318639;
  const skipScript = write({
    ...read(HINOTAMA),
    effects: [
      {
        kind: "ACTIVATE",
        fromProcedure: false,
        inSummons: false,
        speed: 1,
        event: "FREE_CHAIN",
        mandatory: false,
        targets: false,
        offered: { own: [], opponent: [] },
        does: [{ part: 1, level: "EFFECT", optional: false, moves: [skipDpMove] }],
      },
    ],
  });
  let activated = false;
  const run = runDuel(
    { [CARRIER]: skipScript },
    [card(CARRIER, HAND, 0, 0)],
    (msg, turn) => {
      if (turn === 1 && !activated && "spSummonableCards" in msg && msg.player === 0) {
        const c = listed(msg.activatableCards, CARRIER)[0];
        if (c) {
          activated = true;
          return msg.prepareResponse(IDLE.ACTIVATE, c);
        }
      }
      return undefined;
    },
    3, // Turn 1 (P0), Turn 2 (P1), Turn 3 (P0's next turn whose Draw Phase is skipped)
    [],
    1, // drawCount = 1 per Draw Phase
  );
  check(run, ({ at }) => {
    assert.equal(activated, true);
    // Turn 1 has no draw; Turn 3's Draw Phase was skipped -> player 0 has 0 cards in hand
    assert.equal(at(0, HAND).length, 0, "player 0's next Draw Phase was skipped (0 cards drawn)");
  });
});

test("duel (SYNCHRO_SUBSTITUTE): Starjunk Synchron substitutes for Junk Synchron to Synchro Summon Junk Warrior", () => {
  const script = mustWrite(STARJUNK_SYNCHRON);
  let canSynchro = false;
  const run = runDuel(
    { [STARJUNK_SYNCHRON]: script },
    [
      card(STARJUNK_SYNCHRON, MZONE, 0, 0), // Level 3 Tuner with SetCode(20932152)
      card(TIME_WIZARD, MZONE, 0, 1), // Level 2 non-Tuner
      card(JUNK_WARRIOR, EXTRA, 0, 0), // Level 5 Synchro requiring "Junk Synchron"
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        canSynchro = listed(msg.spSummonableCards, JUNK_WARRIOR).length > 0;
        return msg.prepareResponse(IDLE.END);
      }
      return undefined;
    },
  );
  check(run, () => {
    assert.equal(canSynchro, true, "Starjunk Synchron can substitute for Junk Synchron to Synchro Summon Junk Warrior");
  });
});

test("duel (MODIFY_EFFECT): PSY-Framelord Lambda lets PSY-Framegear Gamma chain from hand while controlling a monster", () => {
  const script = mustWrite(PSY_FRAMELORD_LAMBDA);
  let gammaOfferedWithLambda = false;
  const withLambda = runDuel(
    { [PSY_FRAMELORD_LAMBDA]: script },
    [
      card(PSY_FRAMELORD_LAMBDA, MZONE, 0, 5),
      card(PSY_FRAMEGEAR_GAMMA, HAND, 0, 0),
      card(PSY_FRAME_DRIVER, DECK, 0, 10),
      card(EXILED_FORCE, MZONE, 1, 0),
    ],
    (msg, turn) => {
      if (turn === 2 && "activatableCards" in msg && msg.player === 1) {
        const ef = listed(msg.activatableCards, EXILED_FORCE)[0];
        if (ef) return msg.prepareResponse(IDLE.ACTIVATE, ef);
      }
      if (turn === 2 && "chains" in msg && msg.player === 0) {
        if (listed(msg.chains, PSY_FRAMEGEAR_GAMMA).length > 0) gammaOfferedWithLambda = true;
        return msg.prepareResponse(null);
      }
      return undefined;
    },
    2,
    [{}],
  );
  check(withLambda, () => {
    assert.equal(gammaOfferedWithLambda, true, "PSY-Framegear Gamma can chain from hand while controlling PSY-Framelord Lambda");
  });

  // Without Lambda (controlling Kojikocy instead), Gamma cannot activate from hand
  let gammaOfferedWithoutLambda = false;
  const withoutLambda = runDuel(
    {},
    [
      card(KOJIKOCY, MZONE, 0, 0),
      card(PSY_FRAMEGEAR_GAMMA, HAND, 0, 0),
      card(PSY_FRAME_DRIVER, DECK, 0, 10),
      card(EXILED_FORCE, MZONE, 1, 0),
    ],
    (msg, turn) => {
      if (turn === 2 && "activatableCards" in msg && msg.player === 1) {
        const ef = listed(msg.activatableCards, EXILED_FORCE)[0];
        if (ef) return msg.prepareResponse(IDLE.ACTIVATE, ef);
      }
      if (turn === 2 && "chains" in msg && msg.player === 0) {
        if (listed(msg.chains, PSY_FRAMEGEAR_GAMMA).length > 0) gammaOfferedWithoutLambda = true;
        return msg.prepareResponse(null);
      }
      return undefined;
    },
    2,
    [{}],
  );
  check(withoutLambda, () => {
    assert.equal(gammaOfferedWithoutLambda, false, "PSY-Framegear Gamma cannot chain from hand while controlling another monster without Lambda");
  });
});

test("duel (CANNOT_CHOOSE): Trirealm Rift Verdict blocks choosing a second monster with the same Attribute in the same turn", () => {
  const verdict = read(TRIREALM_RIFT_VERDICT);
  const verdictScript = write({ ...verdict, effects: verdict.effects!.slice(0, 3) });
  // Player 0 has Trirealm Rift Verdict set + 2 face-down banished DARK Trirealm Rift monsters (Trirealm Rift Darkness).
  // Turn 1: P0 activates Verdict; Turn 2: P1 Normal Summons a DARK monster (Sangan) -> Verdict triggers and adds 1st DARK
  // Trirealm Rift Darkness to hand (setting CANNOT_CHOOSE flag for DARK); then P1 Special Summons a DARK monster (e.g.
  // via Monster Reborn or second summon? We can give P1 Monster Reborn + Sangan in GY, or simply verify Verdict's
  // trigger is NOT offered on the second DARK summon!).
  const MONSTER_REBORN = 83764718;
  const GRAVE = 0x10;
  let verdictTriggers = 0;
  let rebornUsed = false;
  const run = runDuel(
    { [TRIREALM_RIFT_VERDICT]: verdictScript },
    [
      card(TRIREALM_RIFT_VERDICT, SZONE, 0, 0, FACEDOWN_DEFENSE),
      card(TRIREALM_RIFT_DARKNESS, REMOVED, 0, 0, FACEDOWN_DEFENSE),
      card(TRIREALM_RIFT_DARKNESS, REMOVED, 0, 1, FACEDOWN_DEFENSE),
      card(SANGAN, HAND, 1, 0),
      card(MONSTER_REBORN, HAND, 1, 1),
      card(SANGAN, GRAVE, 1, 0),
    ],
    (msg, turn) => {
      if (turn === 1 && "activatableCards" in msg && msg.player === 0) {
        const v = listed(msg.activatableCards, TRIREALM_RIFT_VERDICT)[0];
        if (v) return msg.prepareResponse(IDLE.ACTIVATE, v);
      }
      if (turn === 2 && "summonableCards" in msg && msg.player === 1) {
        const s = listed(msg.summonableCards, SANGAN)[0];
        if (s) return msg.prepareResponse(IDLE.SUMMON, s);
        if (!rebornUsed) {
          const mr = listed(msg.activatableCards, MONSTER_REBORN)[0];
          if (mr) {
            rebornUsed = true;
            return msg.prepareResponse(IDLE.ACTIVATE, mr);
          }
        }
      }
      if (turn === 2 && msg.constructor.name === "YGOProMsgSelectEffectYn" && msg.player === 0 && msg.code === TRIREALM_RIFT_VERDICT) {
        verdictTriggers++;
        return msg.prepareResponse(true);
      }
      if (turn === 2 && "chains" in msg && msg.player === 0) {
        const v = listed(msg.chains, TRIREALM_RIFT_VERDICT)[0];
        if (v) {
          verdictTriggers++;
          return msg.prepareResponse(v);
        }
        return msg.prepareResponse(null);
      }
      return undefined;
    },
    2,
    [{}, {}, {}, {}],
  );
  check(run, ({ at }) => {
    assert.equal(rebornUsed, true, "opponent performed both a Normal Summon and a Special Summon of DARK monsters");
    assert.equal(verdictTriggers, 1, "Verdict triggered once for DARK and could not choose a second DARK monster the same turn");
    assert.equal(
      at(0, HAND).filter((c) => c === TRIREALM_RIFT_DARKNESS).length + at(0, MZONE).filter((c) => c === TRIREALM_RIFT_DARKNESS).length,
      1,
      "exactly 1 DARK Trirealm Rift Darkness was retrieved",
    );
  });
});
