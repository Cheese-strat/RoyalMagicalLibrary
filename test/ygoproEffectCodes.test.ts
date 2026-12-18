/**
 * Task 039: the EFFECT_ codes and value forms the writer's EFFECTS table gained, each run in a live koishipro-core.js
 * duel with the script the writer writes from the reader's RML (checkScript compares only what initial_effect
 * registers, never a value or target function):
 * - TRAP_ACT_IN_HAND: a Trap activated from the hand while its condition holds (Synchro Emergency).
 * - REVERSE_DAMAGE: damage gained as LP, its value given (e,re,r,rp,rc) (Rainbow Life, Muscle Medic).
 * - CANNOT_ACTIVATE with no value: every activation, SetValue(1) (Armades, Keeper of Boundaries).
 * - CANNOT_BE_SYNCHRO_MATERIAL / _XYZ_MATERIAL with a FILTER: given the monster being Summoned, or nil where none is
 *   named (Majestic Dragon, "Synchro Material", Gimmick Puppet Dreary Doll).
 * - CANNOT_INACTIVATE with checks: given the number of a chain link (Magical Meltdown).
 * - CANNOT_SPECIAL_SUMMON, CANNOT_SUMMON, CANNOT_MSET and CANNOT_ATTACK_ANNOUNCE: RML's checks in the target function
 *   (Shaddoll Zefracore, Ice Knight, Revealer of the Ice Barrier, Invoked Caliga).
 * - BATTLE_DESTROY_REDIRECT (Mementotlan Twin Dragon) and ADD_FUSION_SETCODE (Artmage Vandalism -Assault-).
 * - ACTIVATE_AS_QUICK, which no engine has an EFFECT_ for: Ars Magna - "Citrinitas" with the Ars Magna monster's own
 *   script as RML writes it (nothing in it checks for Citrinitas).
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

const SYNCHRO_EMERGENCY = 49415281;
const RAINBOW_LIFE = 34002992;
const MUSCLE_MEDIC = 4848423; // ATK 2200
const HINOTAMA = 46130346; // inflict 500 damage to your opponent
const ARMADES = 88033975;
const MIRROR_FORCE = 44095762;
const MAJESTIC_DRAGON = 21159309; // Level 1 Tuner
const GLOW_UP_BULB = 67441435; // Level 1 Tuner
const DARK_MAGICIAN = 46986414; // Level 7
const STARDUST_DRAGON = 44508094; // Level 8: 1 Tuner + 1+ non-Tuners
const SYNCHRO_MATERIAL = 14507213; // targets a face-up monster that IsCanBeSynchroMaterial() with no monster named
const DREARY_DOLL = 92418590; // Level 8
const BLUE_EYES = 89631139; // Level 8
const GIANT_GRINDER = 88120966; // "Gimmick Puppet" Rank 8: 2 Level 8 monsters
const FELGRAND = 1639384; // Rank 8: 2 Level 8 monsters
const MAGICAL_MELTDOWN = 47679935;
const POLYMERIZATION = 24094653;
const FLAME_SWORDSMAN = 45231177; // Flame Manipulator + Masaki the Legendary Swordsman
const FLAME_MANIPULATOR = 34460851;
const MASAKI = 44287299;
const MAGIC_JAMMER = 77414722; // discard 1 card: negate the activation of a Spell
// Our Magical Meltdown's activation needs one in the Deck, though "When this card is activated: You can add" is optional
const ALEISTER = 86120751;
const ZEFRACORE = 95401059; // Pendulum Scale 7
const SILVERD = 7868571; // Metalfoes Silverd: Pendulum Scale 1, with no effect on scales
const SHADDOLL_FALCO = 37445295; // Level 2 "Shaddoll"
const CYBER_DRAGON = 70095154; // Special Summoned from the hand by its own procedure
const ICE_KNIGHT = 99328137;
const MOTHER_GRIZZLY = 57839750; // Level 4 WATER
const REVEALER = 18319762;
const CRYOMANCER = 23950192; // an "Ice Barrier" monster
const SUMMONED_SKULL = 70781052; // Level 6: 1 Tribute, ATK 2500
const CALIGA = 13529466;
const MEMENTOTLAN = 19181420; // a "Memento" monster, ATK 2800
const VANDALISM = 1122030;
const MEDIUS = 97556336; // Medius the Pure
const DIACTORUS = 27184601; // Medius the Pure + 1 "Artmage" monster
const KOJIKOCY = 1184620; // Level 4 EARTH, ATK 1500: Deck filler
const CITRINITAS = 37279096;
const ARS_MAGNA = 36270527; // Ars Magna of Infinity and Finity: Ignition Effects in the hand and the Monster Zone
const ARS_MAGNA_DRAW = 99753860; // Ars Magna of Unification and Separation: MZONE Ignition Effect needs no Power Patron Link Monster
const POWER_PATRON = 31822037; // Purification Power Patron, a "Power Patron" Link Monster
const KURIBOH = 40640057;
const MST = 5318639; // Mystical Space Typhoon

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const FACEUP_ATTACK = 0x1;
const FACEDOWN_DEFENSE = 0x8;
const IDLE = { ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, END: 3 };

/**
 * A card for newCard. newCard drops a card given the Field Zone or a Pendulum Zone, and one placed in their Spell &
 * Trap Zones isn't in them, so such cards are activated from the hand (activateFirst).
 */
const card = (code: number, location: number, player = 0, sequence = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? FACEUP_ATTACK : FACEDOWN_DEFENSE),
});

/** Activates these cards from player 0's hand, in order, at its first idle commands; then answers with the policy. */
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

interface Listed {
  code: number;
  controller?: number;
  location?: number;
}
/** A message's list of cards, by code. */
const listed = (cards: Listed[] | undefined, code: number) => (cards ?? []).filter((c) => c.code === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** What answers a message: the message and the turn (1 is player 0's first); undefined leaves it to the defaults. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Policy = (msg: any, turn: number) => Uint8Array | undefined;

/**
 * A duel to the end of the given turn. The policy answers first; then the cards to select, then the defaults: pass
 * every chain, go from the Main Phase to the End Phase, end the Battle Phase.
 */
function runDuel(scripts: Record<number, string>, cards: OcgcoreNewCardParams[], policy: Policy, turns = 1, select: SelectCardFilter[] = []) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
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
  const at = (player: number, location: number) =>
    (duel.queryFieldCard({ player, location, queryFlag: 0xffff }).cards ?? []).filter((c) => c?.code).map((c) => c.code);
  const lp = (player: number) => duel.queryFieldInfo().field.players[player].lp;
  return { duel, at, lp, errors: scriptErrors };
}

/** Runs a duel, checks it raised no script error, and ends it. */
function check(run: ReturnType<typeof runDuel>, assertions: (run: ReturnType<typeof runDuel>) => void) {
  try {
    assert.deepEqual(run.errors, []);
    assertions(run);
  } finally {
    run.duel.endDuel();
  }
}

/** The first idle message of a player in a turn, as the cards it lists. */
function idleOf(player: number, inTurn: number, seen: (msg: Record<string, Listed[]>) => void): Policy {
  let done = false;
  return (msg, turn) => {
    if (!done && turn === inTurn && "spSummonableCards" in msg && msg.player === player) {
      done = true;
      seen(msg);
    }
    return undefined;
  };
}

// ---- TRAP_ACT_IN_HAND ----

for (const ownMonster of [false, true]) {
  test(`duel: Synchro Emergency ${ownMonster ? "can't be activated from the hand while you control a monster too" : "is activated from the hand while only the opponent controls a monster"}`, () => {
    let inHand: Listed[] = [];
    const run = runDuel(
      { [SYNCHRO_EMERGENCY]: mustWrite(SYNCHRO_EMERGENCY) },
      [
        card(SYNCHRO_EMERGENCY, HAND),
        card(KOJIKOCY, HAND, 0, 1),
        card(SUMMONED_SKULL, MZONE, 1),
        ...(ownMonster ? [card(DARK_MAGICIAN, MZONE, 0)] : []),
      ],
      idleOf(0, 1, (msg) => (inHand = listed(msg.activatableCards, SYNCHRO_EMERGENCY).filter((c) => c.location === HAND))),
    );
    check(run, () => assert.equal(inHand.length, ownMonster ? 0 : 1));
  });
}

// ---- REVERSE_DAMAGE ----

for (const chained of [true, false]) {
  test(`duel: Rainbow Life ${chained ? "turns Hinotama's 500 damage into 500 LP" : "not activated, Hinotama inflicts 500 damage"}`, () => {
    let offered = false;
    const run = runDuel(
      { [RAINBOW_LIFE]: mustWrite(RAINBOW_LIFE) },
      [card(HINOTAMA, HAND), card(RAINBOW_LIFE, SZONE, 1), card(KOJIKOCY, HAND, 1)],
      (msg) => {
        if ("spSummonableCards" in msg && msg.player === 0 && listed(msg.activatableCards, HINOTAMA).length)
          return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, HINOTAMA)[0]);
        if ("chains" in msg && msg.player === 1 && listed(msg.chains, RAINBOW_LIFE).length && !offered) {
          offered = true;
          if (chained) return msg.prepareResponse(listed(msg.chains, RAINBOW_LIFE)[0]);
        }
        return undefined;
      },
      1,
      [{ code: KOJIKOCY, location: HAND }],
    );
    check(run, ({ lp, at }) => {
      assert.ok(offered, "Rainbow Life can be activated in response to Hinotama");
      assert.ok(at(0, GRAVE).includes(HINOTAMA));
      assert.equal(lp(1), chained ? 8500 : 7500);
    });
  });
}

test("duel: Muscle Medic turns battle damage involving it into LP, not effect damage", () => {
  // Turn 1: Hinotama (effect damage, 500); turn 2: Muscle Medic (2200) attacks Summoned Skull (2500), 300 battle damage
  let attacked = false;
  const run = runDuel(
    { [MUSCLE_MEDIC]: mustWrite(MUSCLE_MEDIC) },
    [card(HINOTAMA, HAND), card(MUSCLE_MEDIC, MZONE, 1), card(SUMMONED_SKULL, MZONE, 0)],
    (msg, turn) => {
      if (turn === 1 && "spSummonableCards" in msg && msg.player === 0 && listed(msg.activatableCards, HINOTAMA).length)
        return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, HINOTAMA)[0]);
      if (turn === 2 && "spSummonableCards" in msg && msg.player === 1 && !attacked) return msg.prepareResponse(IDLE.BATTLE);
      if (turn === 2 && "attackableCards" in msg && !attacked && listed(msg.attackableCards, MUSCLE_MEDIC).length) {
        attacked = true;
        return msg.prepareResponse(BATTLE.ATTACK, listed(msg.attackableCards, MUSCLE_MEDIC)[0]);
      }
      return undefined;
    },
    2,
    [{ code: SUMMONED_SKULL }],
  );
  check(run, ({ lp, at }) => {
    assert.ok(attacked);
    assert.ok(at(1, GRAVE).includes(MUSCLE_MEDIC), "Muscle Medic was destroyed by battle");
    assert.equal(lp(1), 7500 + 300, "500 effect damage taken, then 300 battle damage gained");
    assert.equal(lp(0), 8000);
  });
});

// ---- CANNOT_ACTIVATE with no value ----

for (const attacker of [ARMADES, SUMMONED_SKULL]) {
  test(`duel: Mirror Force ${attacker === ARMADES ? "can't be activated when Armades attacks" : "can be activated when another monster attacks"}`, () => {
    let attacked = false;
    let offered = false;
    const run = runDuel(
      { [ARMADES]: mustWrite(ARMADES) },
      [card(attacker, MZONE, 1), card(MIRROR_FORCE, SZONE, 0)],
      (msg, turn) => {
        if (turn !== 2) return undefined;
        if ("spSummonableCards" in msg && msg.player === 1 && !attacked) return msg.prepareResponse(IDLE.BATTLE);
        if ("attackableCards" in msg && !attacked) {
          attacked = true;
          return msg.prepareResponse(BATTLE.ATTACK, listed(msg.attackableCards, attacker)[0]);
        }
        if ("chains" in msg && msg.player === 0 && listed(msg.chains, MIRROR_FORCE).length) offered = true;
        return undefined;
      },
      2,
    );
    check(run, ({ lp }) => {
      assert.ok(attacked);
      assert.equal(offered, attacker !== ARMADES);
      assert.ok(lp(0) < 8000, "the attack went through");
    });
  });
}

// ---- material restrictions with a FILTER ----

for (const tuner of [MAJESTIC_DRAGON, GLOW_UP_BULB]) {
  test(`duel: ${tuner === MAJESTIC_DRAGON ? "Majestic Dragon can't be Synchro Material for Stardust Dragon" : "another Level 1 Tuner can be Synchro Material for Stardust Dragon"}`, () => {
    let synchro: Listed[] = [];
    const run = runDuel(
      { [MAJESTIC_DRAGON]: mustWrite(MAJESTIC_DRAGON) },
      [card(tuner, MZONE), card(DARK_MAGICIAN, MZONE, 0, 1), card(STARDUST_DRAGON, EXTRA, 0, 0, FACEDOWN_DEFENSE)],
      idleOf(0, 1, (msg) => (synchro = listed(msg.spSummonableCards, STARDUST_DRAGON))),
    );
    check(run, () => assert.equal(synchro.length, tuner === MAJESTIC_DRAGON ? 0 : 1));
  });
}

test('duel: "Synchro Material" can target the opponent\'s Majestic Dragon: with no Synchro Monster named, it can be material', () => {
  let activatable: Listed[] = [];
  const run = runDuel(
    { [MAJESTIC_DRAGON]: mustWrite(MAJESTIC_DRAGON) },
    [card(SYNCHRO_MATERIAL, SZONE), card(MAJESTIC_DRAGON, MZONE, 1)],
    idleOf(0, 1, (msg) => (activatable = listed(msg.activatableCards, SYNCHRO_MATERIAL))),
  );
  check(run, () => assert.equal(activatable.length, 1));
});

for (const material of [DREARY_DOLL, BLUE_EYES]) {
  test(`duel: 2 ${material === DREARY_DOLL ? "Gimmick Puppet Dreary Doll are Xyz Material only for a \"Gimmick Puppet\" monster" : "Blue-Eyes White Dragon are Xyz Material for either Rank 8"}`, () => {
    let grinder: Listed[] = [];
    let felgrand: Listed[] = [];
    const run = runDuel(
      { [DREARY_DOLL]: mustWrite(DREARY_DOLL) },
      [
        card(material, MZONE),
        card(material, MZONE, 0, 1),
        card(GIANT_GRINDER, EXTRA, 0, 0, FACEDOWN_DEFENSE),
        card(FELGRAND, EXTRA, 0, 1, FACEDOWN_DEFENSE),
      ],
      idleOf(0, 1, (msg) => {
        grinder = listed(msg.spSummonableCards, GIANT_GRINDER);
        felgrand = listed(msg.spSummonableCards, FELGRAND);
      }),
    );
    check(run, () => {
      assert.equal(grinder.length, 1);
      assert.equal(felgrand.length, material === DREARY_DOLL ? 0 : 1);
    });
  });
}

// ---- CANNOT_INACTIVATE with checks ----

for (const meltdown of [true, false]) {
  test(`duel: Magic Jammer chained to Polymerization ${meltdown ? "can't negate its activation under Magical Meltdown" : "negates its activation"}`, () => {
    let activated = false;
    let chained = false;
    const run = runDuel(
      { [MAGICAL_MELTDOWN]: mustWrite(MAGICAL_MELTDOWN) },
      [
        ...(meltdown ? [card(MAGICAL_MELTDOWN, HAND, 0, 3), card(ALEISTER, DECK, 0, 10)] : []),
        card(POLYMERIZATION, HAND),
        card(FLAME_MANIPULATOR, HAND, 0, 1),
        card(MASAKI, HAND, 0, 2),
        card(FLAME_SWORDSMAN, EXTRA, 0, 0, FACEDOWN_DEFENSE),
        card(MAGIC_JAMMER, SZONE, 1),
        card(KOJIKOCY, HAND, 1),
      ],
      activateFirst(meltdown ? [MAGICAL_MELTDOWN] : [], (msg) => {
        if ("spSummonableCards" in msg && msg.player === 0 && !activated) {
          activated = true;
          return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, POLYMERIZATION)[0]);
        }
        // Can't be negated isn't can't be responded to: Magic Jammer is activated, and its negation fails
        if (activated && !chained && "chains" in msg && msg.player === 1 && listed(msg.chains, MAGIC_JAMMER).length) {
          chained = true;
          return msg.prepareResponse(listed(msg.chains, MAGIC_JAMMER)[0]);
        }
        return undefined;
      }),
      1,
      [{ code: ALEISTER }, { code: KOJIKOCY, controller: 1 }, { code: FLAME_SWORDSMAN }, { code: FLAME_MANIPULATOR }, { code: MASAKI }],
    );
    check(run, ({ at }) => {
      assert.ok(activated);
      if (meltdown) assert.ok(at(0, SZONE).includes(MAGICAL_MELTDOWN), "Magical Meltdown is in the Field Zone");
      assert.ok(chained, "Magic Jammer was chained");
      assert.ok(at(1, GRAVE).includes(MAGIC_JAMMER));
      assert.equal(at(0, MZONE).includes(FLAME_SWORDSMAN), meltdown, "Flame Swordsman was Fusion Summoned");
    });
  });
}

// ---- checks in a target: CANNOT_SPECIAL_SUMMON's Summon type ----

for (const shaddoll of [false, true]) {
  test(`duel: under Shaddoll Zefracore, ${shaddoll ? 'a "Shaddoll" monster can be Pendulum Summoned' : "a Level 4 Normal Monster can't be Pendulum Summoned, and Cyber Dragon can still be Special Summoned"}`, () => {
    let pendulum = -1;
    let cyberDragon = -1;
    const run = runDuel(
      { [ZEFRACORE]: mustWrite(ZEFRACORE) },
      [
        card(SILVERD, HAND, 0, 2),
        card(ZEFRACORE, HAND, 0, 3),
        card(shaddoll ? SHADDOLL_FALCO : KOJIKOCY, HAND),
        card(CYBER_DRAGON, HAND, 0, 1),
        card(SUMMONED_SKULL, MZONE, 1),
      ],
      activateFirst(
        [SILVERD, ZEFRACORE],
        idleOf(0, 1, (msg) => {
          pendulum = msg.spSummonableCards.filter((c) => c.code === SILVERD || c.code === ZEFRACORE).length;
          cyberDragon = listed(msg.spSummonableCards, CYBER_DRAGON).length;
        }),
      ),
    );
    check(run, () => {
      assert.equal(pendulum > 0, shaddoll, "Pendulum Summon");
      assert.equal(cyberDragon, 1, "Cyber Dragon's own Special Summon isn't a Pendulum Summon");
    });
  });
}

// ---- a lock on players with the cards it is about: CANNOT_SUMMON ----

test("duel: after Ice Knight's effect, you can Normal Summon only WATER monsters", () => {
  let activated = false;
  let summonable: number[] | undefined;
  const run = runDuel(
    { [ICE_KNIGHT]: mustWrite(ICE_KNIGHT) },
    [card(ICE_KNIGHT, MZONE), card(MOTHER_GRIZZLY, HAND), card(KOJIKOCY, HAND, 0, 1)],
    (msg) => {
      if (!("spSummonableCards" in msg) || msg.player !== 0) return undefined;
      if (!activated) {
        activated = true;
        return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, ICE_KNIGHT)[0]);
      }
      summonable ??= msg.summonableCards.map((c: Listed) => c.code);
      return undefined;
    },
  );
  check(run, () => {
    assert.ok(activated);
    assert.ok(summonable?.includes(MOTHER_GRIZZLY), "a WATER monster can be Normal Summoned");
    assert.ok(!summonable?.includes(KOJIKOCY), "an EARTH monster can't");
  });
});

// ---- checks in a target: CANNOT_SUMMON's and CANNOT_MSET's Summon type ----

/** Revealer of the Ice Barrier's first effect alone: its other effect stops the card on a reason of its own. */
const revealerLock = (): string => {
  const rml = read(REVEALER);
  const lock = rml.effects!.filter((effect) => effect.applies?.some((applied) => applied.effect === "CANNOT_SUMMON"));
  assert.equal(lock.length, 1);
  return write({ ...rml, effects: lock });
};

for (const otherIceBarrier of [true, false]) {
  test(`duel: Revealer of the Ice Barrier ${otherIceBarrier ? "with another \"Ice Barrier\" monster: the opponent can't Tribute Summon or Tribute Set, and can Normal Summon or Set a Level 4" : "alone: the opponent can Tribute Summon"}`, () => {
    let summonable: number[] = [];
    let setable: number[] = [];
    const run = runDuel(
      { [REVEALER]: revealerLock() },
      [
        card(REVEALER, MZONE, 1),
        ...(otherIceBarrier ? [card(CRYOMANCER, MZONE, 1, 1)] : []),
        card(DARK_MAGICIAN, MZONE, 0),
        card(SUMMONED_SKULL, HAND),
        card(KOJIKOCY, HAND, 0, 1),
      ],
      idleOf(0, 1, (msg) => {
        summonable = msg.summonableCards.map((c) => c.code);
        setable = msg.msetableCards.map((c) => c.code);
      }),
    );
    check(run, () => {
      assert.ok(summonable.includes(KOJIKOCY) && setable.includes(KOJIKOCY), "a Level 4 can be Normal Summoned and Set");
      assert.equal(summonable.includes(SUMMONED_SKULL), !otherIceBarrier, "Tribute Summon");
      assert.equal(setable.includes(SUMMONED_SKULL), !otherIceBarrier, "Tribute Set");
    });
  });
}

// ---- checks in a target: CANNOT_ATTACK_ANNOUNCE ----

test("duel: under Invoked Caliga, once a monster of yours has attacked, your others can't attack", () => {
  let before: number[] = [];
  let after: number[] | undefined;
  let attacked = false;
  const run = runDuel(
    { [CALIGA]: mustWrite(CALIGA) },
    [card(CALIGA, MZONE, 1), card(SUMMONED_SKULL, MZONE, 1, 1), card(KOJIKOCY, MZONE, 1, 2)],
    (msg, turn) => {
      if (turn !== 2) return undefined;
      if ("spSummonableCards" in msg && msg.player === 1 && !attacked) return msg.prepareResponse(IDLE.BATTLE);
      if ("attackableCards" in msg) {
        const codes = msg.attackableCards.map((c: Listed) => c.code);
        if (!attacked) {
          before = codes;
          attacked = true;
          return msg.prepareResponse(BATTLE.ATTACK, listed(msg.attackableCards, SUMMONED_SKULL)[0]);
        }
        after ??= codes;
      }
      return undefined;
    },
    2,
  );
  check(run, ({ lp }) => {
    assert.deepEqual([...before].sort(), [CALIGA, SUMMONED_SKULL, KOJIKOCY].sort());
    assert.equal(lp(0), 8000 - 2500, "Summoned Skull attacked directly");
    assert.deepEqual(after, [], "no other monster can attack");
  });
});

// ---- BATTLE_DESTROY_REDIRECT ----

test("duel: a monster destroyed by battle with Mementotlan Twin Dragon is banished; one destroyed by another monster isn't", () => {
  const attacks = [MEMENTOTLAN, SUMMONED_SKULL];
  const run = runDuel(
    { [MEMENTOTLAN]: mustWrite(MEMENTOTLAN) },
    [card(MEMENTOTLAN, MZONE, 1), card(SUMMONED_SKULL, MZONE, 1, 1), card(KOJIKOCY, MZONE, 0), card(KOJIKOCY, MZONE, 0, 1)],
    (msg, turn) => {
      if (turn !== 2) return undefined;
      if ("spSummonableCards" in msg && msg.player === 1 && attacks.length) return msg.prepareResponse(IDLE.BATTLE);
      if ("attackableCards" in msg && attacks.length) {
        const attacker = listed(msg.attackableCards, attacks.shift()!)[0];
        return msg.prepareResponse(BATTLE.ATTACK, attacker);
      }
      return undefined;
    },
    2,
    // An attack target, once for each attack (a filter picks once)
    [{ code: KOJIKOCY, controller: 0 }, { code: KOJIKOCY, controller: 0 }],
  );
  check(run, ({ at }) => {
    assert.equal(attacks.length, 0);
    // Player 0's Deck is Kojikocy too: count only those that left the field
    assert.equal(at(0, REMOVED).filter((code) => code === KOJIKOCY).length, 1, "the one Mementotlan destroyed");
    assert.equal(at(0, GRAVE).filter((code) => code === KOJIKOCY).length, 1, "the one Summoned Skull destroyed");
  });
});

// ---- ADD_FUSION_SETCODE ----

test('duel: after Artmage Vandalism -Assault-\'s effect, a monster can be the "Artmage" Fusion Material of Artmage Diactorus', () => {
  let before: Listed[] | undefined;
  let after: Listed[] | undefined;
  let activated = false;
  const run = runDuel(
    { [VANDALISM]: mustWrite(VANDALISM) },
    [
      card(VANDALISM, SZONE, 0, 0, FACEUP_ATTACK),
      card(KOJIKOCY, MZONE),
      card(MEDIUS, HAND),
      card(POLYMERIZATION, HAND, 0, 1),
      card(DIACTORUS, EXTRA, 0, 0, FACEDOWN_DEFENSE),
    ],
    (msg) => {
      if (!("spSummonableCards" in msg) || msg.player !== 0) return undefined;
      if (!activated) {
        before = listed(msg.activatableCards, POLYMERIZATION);
        activated = true;
        return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, VANDALISM)[0]);
      }
      after ??= listed(msg.activatableCards, POLYMERIZATION);
      return undefined;
    },
    1,
    [{ code: KOJIKOCY, location: MZONE }],
  );
  check(run, () => {
    assert.ok(activated);
    assert.equal(before?.length, 0, "Polymerization: no Fusion Summon before");
    assert.equal(after?.length, 1, "Polymerization: Kojikocy is an \"Artmage\" Fusion Material after");
  });
});

// ---- ACTIVATE_AS_QUICK ----

/** Player 1 controls Citrinitas (or not), a "Power Patron" Link Monster and an "Ars Magna" monster; player 0 Kuriboh. */
function arsMagnaDuel(citrinitas: boolean, policy: Policy) {
  return runDuel(
    { [CITRINITAS]: mustWrite(CITRINITAS), [ARS_MAGNA]: mustWrite(ARS_MAGNA) },
    [
      ...(citrinitas ? [card(CITRINITAS, SZONE, 1, 0, FACEUP_ATTACK)] : []),
      card(POWER_PATRON, MZONE, 1),
      card(ARS_MAGNA, MZONE, 1, 1),
      card(KURIBOH, MZONE, 0),
    ],
    policy,
    2,
    [{ code: KURIBOH }],
  );
}

for (const citrinitas of [true, false]) {
  test(`duel: ${citrinitas ? "with Citrinitas, an Ars Magna monster's Ignition Effect is activated as a Quick Effect in the opponent's turn" : "without Citrinitas, an Ars Magna monster's Ignition Effect isn't offered in the opponent's turn"}`, () => {
    let offered = false;
    const run = arsMagnaDuel(citrinitas, (msg, turn) => {
      if (turn === 1 && !offered && "chains" in msg && msg.player === 1 && listed(msg.chains, ARS_MAGNA).length) {
        offered = true;
        return msg.prepareResponse(listed(msg.chains, ARS_MAGNA)[0]);
      }
      return undefined;
    });
    check(run, ({ at }) => {
      assert.equal(offered, citrinitas);
      assert.equal(at(0, REMOVED).includes(KURIBOH), citrinitas, "the effect resolves: Kuriboh is banished");
    });
  });
}

test("duel: the Quick copy shares its Ignition Effect's once per turn: used in the Standby Phase, not offered in Main Phase 1", () => {
  let used = false;
  let inMain: Listed[] | undefined;
  const run = arsMagnaDuel(true, (msg, turn) => {
    if (turn !== 2) return undefined;
    if (!used && "chains" in msg && msg.player === 1 && listed(msg.chains, ARS_MAGNA).length) {
      used = true;
      return msg.prepareResponse(listed(msg.chains, ARS_MAGNA)[0]);
    }
    if (used && "spSummonableCards" in msg && msg.player === 1) inMain ??= listed(msg.activatableCards, ARS_MAGNA);
    return undefined;
  });
  check(run, () => {
    assert.ok(used);
    assert.deepEqual(inMain, []);
  });
});

test("duel: the Ignition Effect used in Main Phase 1 isn't offered again as a Quick Effect that turn", () => {
  let listedInMain: Listed[] = [];
  let later = 0;
  const run = arsMagnaDuel(true, (msg, turn) => {
    if (turn !== 2) return undefined;
    if (!listedInMain.length && "spSummonableCards" in msg && msg.player === 1) {
      listedInMain = listed(msg.activatableCards, ARS_MAGNA);
      const ignition = listedInMain[0];
      return ignition ? msg.prepareResponse(IDLE.ACTIVATE, ignition) : undefined;
    }
    if (listedInMain.length && "chains" in msg && msg.player === 1 && listed(msg.chains, ARS_MAGNA).length) later++;
    return undefined;
  });
  check(run, ({ at }) => {
    // Listed once in the Main Phase: only the Quick copy (the original Ignition Effect is swapped off)
    assert.equal(listedInMain.length, 1);
    assert.ok(at(0, REMOVED).includes(KURIBOH));
    assert.equal(later, 0);
  });
});

test("duel: after Citrinitas is destroyed by MST in the opponent's turn, the Quick Effect stops and the Ignition Effect works again next Main Phase", () => {
  let mstActivated = false;
  let offeredBeforeDestroy = false;
  let passedMstChain = false;
  let offeredAfterDestroy = false;
  let listedInMain: Listed[] = [];
  const run = runDuel(
    { [CITRINITAS]: mustWrite(CITRINITAS), [ARS_MAGNA]: mustWrite(ARS_MAGNA) },
    [
      card(CITRINITAS, SZONE, 1, 0, FACEUP_ATTACK),
      card(POWER_PATRON, MZONE, 1),
      card(ARS_MAGNA, MZONE, 1, 1),
      card(KURIBOH, MZONE, 0),
      card(MST, HAND, 0),
    ],
    (msg, turn) => {
      if (turn === 1) {
        if (!mstActivated && "spSummonableCards" in msg && msg.player === 0) {
          const mst = listed(msg.activatableCards, MST).find((c) => c.location === HAND);
          assert.ok(mst, "MST can be activated from the hand");
          mstActivated = true;
          return msg.prepareResponse(IDLE.ACTIVATE, mst);
        }
        if ("chains" in msg && msg.player === 1) {
          const offered = listed(msg.chains, ARS_MAGNA).length > 0;
          if (!mstActivated) {
            if (offered) offeredBeforeDestroy = true;
          } else if (!passedMstChain) {
            // Chain window in response to MST: Citrinitas is still face-up until MST resolves
            if (offered) offeredBeforeDestroy = true;
            passedMstChain = true;
          } else if (offered) {
            offeredAfterDestroy = true;
          }
        }
        return undefined;
      }
      if (turn === 2 && !listedInMain.length && "spSummonableCards" in msg && msg.player === 1) {
        listedInMain = listed(msg.activatableCards, ARS_MAGNA);
        return listedInMain[0] ? msg.prepareResponse(IDLE.ACTIVATE, listedInMain[0]) : undefined;
      }
      return undefined;
    },
    2,
    [{ code: CITRINITAS }, { code: KURIBOH }],
  );
  check(run, ({ at }) => {
    assert.ok(mstActivated, "MST was activated");
    assert.ok(at(1, GRAVE).includes(CITRINITAS), "Citrinitas was destroyed by MST");
    assert.ok(offeredBeforeDestroy, "Quick Effect was offered while Citrinitas was face-up");
    assert.equal(offeredAfterDestroy, false, "Quick Effect is not offered for the rest of the turn after Citrinitas is destroyed");
    assert.equal(listedInMain.length, 1, "original Ignition Effect is listed once in the next Main Phase 1");
    assert.ok(at(0, REMOVED).includes(KURIBOH), "original Ignition Effect resolves and banishes Kuriboh");
  });
});

test("duel: with Citrinitas face-up and no Power Patron Link Monster, the effect isn't offered in the opponent's turn and is listed once in Main Phase 1", () => {
  let offeredInOppTurn = false;
  let listedInMain: Listed[] = [];
  const run = runDuel(
    { [CITRINITAS]: mustWrite(CITRINITAS), [ARS_MAGNA_DRAW]: mustWrite(ARS_MAGNA_DRAW) },
    [
      card(CITRINITAS, SZONE, 1, 0, FACEUP_ATTACK),
      card(ARS_MAGNA_DRAW, MZONE, 1, 1),
      card(ARS_MAGNA, GRAVE, 1),
    ],
    (msg, turn) => {
      if (turn === 1 && "chains" in msg && msg.player === 1 && listed(msg.chains, ARS_MAGNA_DRAW).length) offeredInOppTurn = true;
      if (turn === 2 && !listedInMain.length && "spSummonableCards" in msg && msg.player === 1) {
        listedInMain = listed(msg.activatableCards, ARS_MAGNA_DRAW);
      }
      return undefined;
    },
    2,
  );
  check(run, () => {
    assert.equal(offeredInOppTurn, false, "effect is not offered in the opponent's turn without a Power Patron Link Monster");
    assert.equal(listedInMain.length, 1, "effect is listed once in its controller's Main Phase 1");
  });
});
