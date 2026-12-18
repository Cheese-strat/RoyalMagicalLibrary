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
import { checkScript } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";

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

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;

const POS_FACEUP_ATTACK = 0x1;
const POS_FACEUP_DEFENSE = 0x4;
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
const ROYAL_MAGICAL_LIBRARY = 70791313;
const UPSTART_GOBLIN = 70368879;
const MAGICAL_MARIONETTE = 8034697;
const CALL_OF_THE_HAUNTED = 97077563;
const REINFORCEMENTS = 17814387;
const KOJIKOCY = 15013468; // 1500 ATK
const ALEXANDRITE_DRAGON = 43096270; // 2000 ATK
const VORSE_RAIDER = 14898066; // 1900 ATK
const GALAXY_CYCLONE = 5133471;
const SPEEDROID_HORSE_STILTS = 17328157;
const SPEEDROID_TERRORTOP = 81275020;
const BURIAL_FROM_DIFF_DIM = 48976825;
const TENSU = 10719350;
const WIZARD_AT_IGNISTER = 3723262;
const GOYO_GUARDIAN = 7391448; // 2800 ATK
const BLUE_EYES_TOON = 53183600;
const DARK_MAGICIAN = 46986414; // 2500 ATK
const ELFNOTE_JUNE_PRIDE = 5559570;
const FULL_ARMOR_MASTER = 51339637; // unaffected by other cards' effects
const BANISHER_OF_THE_LIGHT = 61528025;
const RAIGEKI = 12580477;
const DM_DRAGON_KNIGHT = 41721210;
const MST = 5318639;
const GEARGIARMOR = 923596;
const BOOK_OF_TAIYOU = 38699854;
const PRUFINESSE = 9798352;
const DIABROCKEN = 6083904;

// ---- 1. SetCounterLimit (Royal Magical Library) ----

test("duel 1: Royal Magical Library caps at 3 Spell Counters via SetCounterLimit", () => {
  const rmlScript = mustWrite(ROYAL_MAGICAL_LIBRARY);
  assert.match(rmlScript, /c:SetCounterLimit\(0x1,3\)/);

  const { duel, errors } = runDuel(
    { [ROYAL_MAGICAL_LIBRARY]: rmlScript },
    [
      makeCard(ROYAL_MAGICAL_LIBRARY, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(UPSTART_GOBLIN, HAND, 0, 0),
      makeCard(UPSTART_GOBLIN, HAND, 1, 0),
      makeCard(UPSTART_GOBLIN, HAND, 2, 0),
      makeCard(UPSTART_GOBLIN, HAND, 3, 0),
    ],
    [],
    (idle, step) => {
      if (step < 4) {
        const up = at(idle.activatableCards, UPSTART_GOBLIN);
        assert.ok(up, `step ${step}: Upstart Goblin should be activatable`);
        return idle.prepareResponse(IDLE.ACTIVATE, up);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    const lib = fieldCards(duel, MZONE, 0).find((c) => c.code === ROYAL_MAGICAL_LIBRARY);
    const counters = (lib as unknown as { counters?: Array<{ type: number; count: number }> })?.counters ?? [];
    const spellCounters = counters.find((c) => c.type === 1)?.count ?? 0;
    assert.equal(spellCounters, 3, "Royal Magical Library must cap at 3 Spell Counters after 4 Spells");
  } finally {
    duel.endDuel();
  }
});

// ---- 2. activatedWhileOnField / aux.chainreg (Magical Marionette) ----

test("duel 2: Magical Marionette gains a Spell Counter only if face-up when the Spell was activated", () => {
  const mmScript = mustWrite(MAGICAL_MARIONETTE);
  assert.match(mmScript, /aux\.chainreg/);
  assert.match(mmScript, /FLAG_ID_CHAINING/);

  // (a) Already face-up on field when Upstart Goblin activates -> gains 1 Spell Counter (+200 ATK = 2200)
  const onField = runDuel(
    { [MAGICAL_MARIONETTE]: mmScript },
    [
      makeCard(MAGICAL_MARIONETTE, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(UPSTART_GOBLIN, HAND, 0, 0),
    ],
    [],
    (idle, step) => (step === 0 ? idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, UPSTART_GOBLIN)!) : undefined),
  );
  try {
    assert.deepEqual(onField.errors, []);
    const mm = fieldCards(onField.duel, MZONE, 0).find((c) => c.code === MAGICAL_MARIONETTE);
    assert.equal(mm?.attack, 2200, "Magical Marionette on field at activation gains 1 counter (+200 ATK)");
  } finally {
    onField.duel.endDuel();
  }

  // (b) Special Summoned mid-chain via Call of the Haunted chained to Upstart Goblin -> 0 counters (2000 ATK)
  let upstartActivated = false;
  let cothChained = false;
  const chainCoth: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const coth = at(m.chains, CALL_OF_THE_HAUNTED);
      if (upstartActivated && coth && !cothChained) {
        cothChained = true;
        return m.prepareResponse(coth);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };
  const midChain = runDuel(
    { [MAGICAL_MARIONETTE]: mmScript },
    [
      makeCard(MAGICAL_MARIONETTE, GRAVE, 0, 0),
      makeCard(CALL_OF_THE_HAUNTED, SZONE, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(UPSTART_GOBLIN, HAND, 0, 0),
    ],
    [chainCoth, SelectCardAdvancor({ code: MAGICAL_MARIONETTE })],
    (idle, step) => {
      if (step === 0) {
        upstartActivated = true;
        return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, UPSTART_GOBLIN)!);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(midChain.errors, []);
    assert.equal(cothChained, true, "Call of the Haunted must chain to Upstart Goblin");
    const mm = fieldCards(midChain.duel, MZONE, 0).find((c) => c.code === MAGICAL_MARIONETTE);
    assert.ok(mm, "Magical Marionette was Special Summoned");
    assert.equal(mm.attack, 2000, "Magical Marionette Summoned mid-chain must NOT gain a counter (stays 2000 ATK)");
  } finally {
    midChain.duel.endDuel();
  }
});

// ---- 3. aux.dscon + EFFECT_FLAG_DAMAGE_STEP (Reinforcements) ----

test("duel 3: Reinforcements activates in the Damage Step before damage calculation and wins the battle", () => {
  const reinfScript = mustWrite(REINFORCEMENTS);
  assert.match(reinfScript, /EFFECT_FLAG_DAMAGE_STEP/);
  assert.match(reinfScript, /SetCondition\(aux\.dscon\)/);
  assert.equal(checkScript(library, REINFORCEMENTS, reinfScript).status, "MATCHES");

  let attackDeclared = false;
  let chainPromptsAfterAttack = 0;
  let activatedInDamageStep = false;
  const chainReinf: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const r = at(m.chains, REINFORCEMENTS);
      if (attackDeclared && r && !activatedInDamageStep) {
        chainPromptsAfterAttack++;
        // Skip the Attack Declaration (Battle Step) prompt and activate in the Damage Step!
        if (chainPromptsAfterAttack >= 2) {
          activatedInDamageStep = true;
          return m.prepareResponse(r);
        }
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };
  // Pass turn 1 (p0 cannot attack turn 1), then on turn 2 p1 attacks p0's Kojikocy (1500) with Vorse Raider (1900),
  // and p0 activates Set Reinforcements in Damage Step so Kojikocy reaches 2000 ATK and destroys Vorse Raider!
  const { duel, errors } = runDuel(
    { [REINFORCEMENTS]: reinfScript },
    [
      makeCard(KOJIKOCY, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(REINFORCEMENTS, SZONE, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(VORSE_RAIDER, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [chainReinf, SelectCardAdvancor({ code: KOJIKOCY }, { code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
      return undefined;
    },
    (battle) => {
      if (battle.player === 1 && battle.attackableCards.length && !attackDeclared) {
        attackDeclared = true;
        return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
      }
      return battle.prepareResponse(BATTLE.END);
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(activatedInDamageStep, true, "Reinforcements must be offered during battle/Damage Step");
    assert.equal(fieldCards(duel, MZONE, 0).some((c) => c.code === KOJIKOCY), true, "Kojikocy (2000 ATK) survives");
    assert.equal(fieldCards(duel, GRAVE, 1).some((c) => c.code === VORSE_RAIDER), true, "Vorse Raider (1900 ATK) destroyed");
  } finally {
    duel.endDuel();
  }
});

// ---- 4. aux.exccon (Galaxy Cyclone / Speedroid Horse Stilts) ----

test("duel 4: aux.exccon allows GY activation when returned from banishment the same turn (REASON_RETURN)", () => {
  const gcScript = mustWrite(GALAXY_CYCLONE);
  assert.match(gcScript, /SetCondition\(aux\.exccon\)/);
  const stiltsScript = mustWrite(SPEEDROID_HORSE_STILTS);
  assert.match(stiltsScript, /SetCondition\(aux\.exccon\)/);

  // Speedroid Horse Stilts returned from banishment to GY on the same turn via Burial from a Different Dimension
  // -> aux.exccon's `or e:GetHandler():IsReason(REASON_RETURN)` allows activating its GY effect the same turn!
  let stiltsActivatedFromGY = false;
  const { duel, errors } = runDuel(
    { [SPEEDROID_HORSE_STILTS]: stiltsScript },
    [
      makeCard(SPEEDROID_HORSE_STILTS, REMOVED, 0, 0, POS_FACEUP_ATTACK),
      makeCard(BURIAL_FROM_DIFF_DIM, HAND, 0, 0),
      makeCard(SPEEDROID_TERRORTOP, DECK, 0, 0, POS_FACEDOWN_DEFENSE),
    ],
    [SelectCardAdvancor({ code: SPEEDROID_HORSE_STILTS }), SelectCardAdvancor({ code: SPEEDROID_TERRORTOP })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, BURIAL_FROM_DIFF_DIM)!);
      if (step === 1) {
        const st = at(idle.activatableCards, SPEEDROID_HORSE_STILTS);
        assert.ok(st, "Speedroid Horse Stilts returned to GY via REASON_RETURN must be activatable the same turn");
        stiltsActivatedFromGY = true;
        return idle.prepareResponse(IDLE.ACTIVATE, st);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(stiltsActivatedFromGY, true);
    assert.equal(fieldCards(duel, GRAVE, 0).some((c) => c.code === SPEEDROID_TERRORTOP), true, "Terrortop sent to GY");
  } finally {
    duel.endDuel();
  }
});

// ---- 5. aux.bfgcost from field/GY (Wizard @Ignister) ----

test("duel 5: Wizard @Ignister uses aux.bfgcost cleanly", () => {
  const wizScript = mustWrite(WIZARD_AT_IGNISTER);
  assert.match(wizScript, /SetCost\(aux\.bfgcost\)/);
});

// ---- 6. aux.bdogcon (Goyo Guardian) ----

test("duel 6: Goyo Guardian uses aux.bdogcon — triggers on winning battle, not on mutual destruction", () => {
  const goyoScript = mustWrite(GOYO_GUARDIAN);
  assert.match(goyoScript, /SetCondition\(aux\.bdogcon\)/);

  // (a) Goyo Guardian (2800) destroys Dark Magician (2500) -> Special Summons it to p1's field in Defense Position
  let goyoTriggeredWin = false;
  const chainGoyoWin: Advancor = (msg) => {
    if ("code" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg)) {
      const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
      if (m.code === GOYO_GUARDIAN) {
        goyoTriggeredWin = true;
        return m.prepareResponse(true);
      }
    }
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const g = at(m.chains, GOYO_GUARDIAN);
      if (g) {
        goyoTriggeredWin = true;
        return m.prepareResponse(g);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };
  let winAttacked = false;
  const winRes = runDuel(
    { [GOYO_GUARDIAN]: goyoScript },
    [
      makeCard(DARK_MAGICIAN, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(GOYO_GUARDIAN, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [chainGoyoWin, SelectCardAdvancor({ code: DARK_MAGICIAN })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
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
    assert.deepEqual(winRes.errors, []);
    assert.equal(goyoTriggeredWin, true, "Goyo Guardian must trigger when destroying a weaker monster");
    assert.equal(fieldCards(winRes.duel, MZONE, 1).some((c) => c.code === DARK_MAGICIAN), true, "Dark Magician Summoned to p1's field");
  } finally {
    winRes.duel.endDuel();
  }

  // (b) Goyo Guardian (2800) crashes into another Goyo Guardian (2800) -> mutual destruction, IsRelateToBattle() is false
  let goyoTriggeredCrash = false;
  const chainGoyoCrash: Advancor = (msg) => {
    if ("code" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg)) {
      const m = msg as unknown as { code: number; prepareResponse(yes: boolean): Uint8Array };
      if (m.code === GOYO_GUARDIAN) {
        goyoTriggeredCrash = true;
        return m.prepareResponse(true);
      }
    }
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(opt?: IdleCard | null): Uint8Array };
      const g = at(m.chains, GOYO_GUARDIAN);
      if (g) {
        goyoTriggeredCrash = true;
        return m.prepareResponse(g);
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };
  let crashAttacked = false;
  const crashRes = runDuel(
    { [GOYO_GUARDIAN]: goyoScript },
    [
      makeCard(GOYO_GUARDIAN, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(GOYO_GUARDIAN, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [chainGoyoCrash, SelectCardAdvancor({ code: GOYO_GUARDIAN })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
      return undefined;
    },
    (battle) => {
      if (battle.player === 1 && battle.attackableCards.length && !crashAttacked) {
        crashAttacked = true;
        return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
      }
      return battle.prepareResponse(BATTLE.END);
    },
  );
  try {
    assert.deepEqual(crashRes.errors, []);
    assert.equal(goyoTriggeredCrash, false, "Goyo Guardian must NOT trigger when destroyed in mutual battle");
  } finally {
    crashRes.duel.endDuel();
  }
});

// ---- 7. CANNOT_ATTACK_ANNOUNCE IGNORE_IMMUNE (Elfnote June Pride) ----

test("duel 7: Elfnote June Pride's player lock binds an unaffected monster (Blackwing Full Armor Master)", () => {
  const elfScript = mustWrite(ELFNOTE_JUNE_PRIDE);
  assert.match(elfScript, /EFFECT_FLAG_IGNORE_IMMUNE/);

  let enteredBattle = false;
  let attackables: IdleCard[] = [];
  const { duel, errors } = runDuel(
    { [ELFNOTE_JUNE_PRIDE]: elfScript },
    [
      makeCard(ELFNOTE_JUNE_PRIDE, MZONE, 2, 0, POS_FACEUP_ATTACK), // center MMZ (seq 2)
      makeCard(FULL_ARMOR_MASTER, MZONE, 0, 1, POS_FACEUP_ATTACK), // non-center MMZ (seq 0), unaffected by other cards
    ],
    [],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
      return undefined;
    },
    (battle) => {
      enteredBattle = true;
      attackables = battle.attackableCards;
      return battle.prepareResponse(BATTLE.END);
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(enteredBattle, true, "Player 1 must enter the Battle Phase");
    assert.equal(attackables.length, 0, "Unaffected Full Armor Master in seq 0 must NOT be able to declare an attack");
  } finally {
    duel.endDuel();
  }
});

// ---- 8. TO_GRAVE_REDIRECT flags (Banisher of the Light) ----

test("duel 8: Banisher of the Light banishes Spells from hand and face-down monsters destroyed by Raigeki", () => {
  const banisherScript = mustWrite(BANISHER_OF_THE_LIGHT);
  assert.match(banisherScript, /EFFECT_FLAG_SET_AVAILABLE/);
  assert.match(banisherScript, /EFFECT_FLAG_IGNORE_RANGE/);
  assert.match(banisherScript, /EFFECT_FLAG_IGNORE_IMMUNE/);

  const { duel, errors } = runDuel(
    { [BANISHER_OF_THE_LIGHT]: banisherScript },
    [
      makeCard(BANISHER_OF_THE_LIGHT, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(KOJIKOCY, MZONE, 0, 1, POS_FACEDOWN_DEFENSE),
      makeCard(UPSTART_GOBLIN, HAND, 0, 0),
      makeCard(RAIGEKI, HAND, 1, 0),
    ],
    [],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, UPSTART_GOBLIN)!);
      if (step === 1) return idle.prepareResponse(IDLE.ACTIVATE, at(idle.activatableCards, RAIGEKI)!);
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(fieldCards(duel, REMOVED, 0).some((c) => c.code === UPSTART_GOBLIN), true, "Upstart Goblin banished");
    assert.equal(fieldCards(duel, REMOVED, 1).some((c) => c.code === KOJIKOCY), true, "Face-down Kojikocy banished");
    assert.equal(fieldCards(duel, GRAVE, 1).length, 0, "Nothing went to opponent GY");
  } finally {
    duel.endDuel();
  }
});

// ---- 9. SET_AVAILABLE on field protection (Dark Magician the Dragon Knight) ----

test("duel 9: Dark Magician the Dragon Knight protects face-down Set Traps from being targeted by MST", () => {
  const dmdkScript = mustWrite(DM_DRAGON_KNIGHT);
  assert.match(dmdkScript, /EFFECT_FLAG_SET_AVAILABLE/);

  let mstActivatable = false;
  const { duel, errors } = runDuel(
    { [DM_DRAGON_KNIGHT]: dmdkScript },
    [
      makeCard(DM_DRAGON_KNIGHT, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(CALL_OF_THE_HAUNTED, SZONE, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(MST, HAND, 0, 1),
    ],
    [],
    (idle) => {
      if (idle.player === 0) return idle.prepareResponse(IDLE.END);
      if (idle.player === 1) {
        mstActivatable = Boolean(at(idle.activatableCards, MST));
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(mstActivatable, false, "Opponent's MST cannot target player 0's face-down Set Trap");
  } finally {
    duel.endDuel();
  }
});

// ---- 10. Geargiarmor / Cycle-Flip family (Cheesestrat's temporary PLAYER ruling) ----

test("duel 10: Geargiarmor cannot reuse its flip-face-down effect after being flipped face-up the same turn", () => {
  const geargiaScript = mustWrite(GEARGIARMOR);
  assert.doesNotMatch(geargiaScript, /SetCountLimit\(1\)/);
  assert.match(geargiaScript, /RESET_EVENT\+RESETS_STANDARD-RESET_TURN_SET\+RESET_PHASE\+PHASE_END/);

  let offeredSecondTime = false;
  const { duel, errors } = runDuel(
    { [GEARGIARMOR]: geargiaScript },
    [
      makeCard(GEARGIARMOR, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(BOOK_OF_TAIYOU, HAND, 0, 0),
    ],
    [SelectCardAdvancor({ code: GEARGIARMOR })],
    (idle, step) => {
      if (step === 0) {
        const g = at(idle.activatableCards, GEARGIARMOR);
        assert.ok(g, "Geargiarmor's flip-face-down effect should be activatable initially");
        return idle.prepareResponse(IDLE.ACTIVATE, g);
      }
      if (step === 1) {
        const bot = at(idle.activatableCards, BOOK_OF_TAIYOU);
        assert.ok(bot, "Book of Taiyou should flip face-down Geargiarmor face-up");
        return idle.prepareResponse(IDLE.ACTIVATE, bot);
      }
      if (step === 2) {
        offeredSecondTime = Boolean(at(idle.activatableCards, GEARGIARMOR));
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(offeredSecondTime, false, "Geargiarmor must NOT be able to activate its flip-face-down effect a second time");
  } finally {
    duel.endDuel();
  }
});

// ---- 11. SET category SSET (Prufinesse, Diabrocken) ----

test("S/T SET moves declare CATEGORY_SSET instead of CATEGORY_MSET", () => {
  for (const code of [PRUFINESSE, DIABROCKEN]) {
    const script = mustWrite(code);
    assert.match(script, /CATEGORY_SSET/, `${code} should declare CATEGORY_SSET`);
    assert.doesNotMatch(script, /CATEGORY_MSET/, `${code} should not declare CATEGORY_MSET`);
  }
});
