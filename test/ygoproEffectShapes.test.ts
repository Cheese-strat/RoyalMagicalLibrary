/**
 * Task 041: live koishipro-core.js duels for every effect shape newly written (and policy check for refused COST_REPLACE):
 * - CONDITION with event, does: Marincess Blue Slug (43735670) — blocks a second Link Summon that turn, but still allows
 *   Monster Reborn from the GY (unlike SetSPSummonOnce, which blocks every Special Summon).
 * - CONDITION with cost (EFFECT_TRAP_ACT_IN_SET_TURN): Maliss <C> MTP-07 (94722358) and Traptrix Holeutea (74577599) —
 *   cannot be activated the turn Set without the cost, and can be activated the turn Set by paying it.
 * - UNCLASSIFIED DESTROY_REPLACE: Relinkuriboh (50185950, GY banish) and Chronomaly Acambaro Figures (24506253, hand discard).
 * - AUTO SEND_REPLACE: Madolche Chateau (14001430) — redirects Madolche Queen Tiaramisu's GY-to-Deck shuffle to hand while
 *   keeping repval=false so Tiaramisu's operated group still shuffles the opponent's card into the Deck.
 * - TRIGGER with replaces.normalDraw: Gearbreed (27979109) — during player 0's Draw Phase (EVENT_PREDRAW), adds an Equip
 *   Spell from Deck to hand instead of conducting the normal draw.
 * - Equip Spell activation with requires: Sky Striker Mecharmory - Hercules Base (97616504) — blocked while controlling a
 *   monster in a Main Monster Zone, activatable when controlling none.
 * - Equip Spell activation with onActivation (DECLARE ATTRIBUTE): Nephe Shaddoll Fusion (60226558, without its unrelated
 *   Fusion Ignition effect) — declares an Attribute other than the target's and changes the equipped monster's Attribute.
 * - cost: move with requires + CHANGE_POSITION cost: Deftero Enneacraft (92171126)'s Quick Effect — chains while face-down
 *   by flipping itself to face-up Defense Position as cost, and cannot activate while already face-up.
 * - Refused COST_REPLACE policy: all 8 archetype-coupled COST_REPLACE cards stop with one clear YGOPro reason.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkScript } from "../src/check.js";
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
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const tokenStats = createTokenStatsLookup(library.db);
const context = { constants: library.constants, tokenStats };
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);
const write = (rml: CardSchema): string => {
  const result = writeYgopro(rml, context);
  assert.deepEqual(result.unwritten, [], `${rml.code} must write: ${result.unwritten.join("; ")}`);
  assert.ok(result.script, `${rml.code} must have a script`);
  return result.script!;
};
const mustWrite = (code: number): string => write(read(code));

const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior, ATK 1500
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon, ATK 3000
const MONSTER_REBORN = 83764718;
const DARK_HOLE = 53129443;
const POT_OF_GREED = 55144522;
const TRAP_HOLE = 4206964;
const AXE_OF_DESPAIR = 40619825;

const BLUE_SLUG = 43735670;
const SEA_HORSE = 36492575; // Lv 4 WATER "Marincess"
const MTP_07 = 94722358;
const WHITE_RABBIT = 69272449; // "Maliss" monster
const HOLEUTEA = 74577599;
const RELINKURIBOH = 50185950;
const ACAMBARO = 24506253;
const GOLDEN_JET = 88552992; // "Chronomaly" monster
const CHATEAU = 14001430;
const MAGILEINE = 11868731; // "Madolche" monster
const TIARAMISU = 37164373; // "Madolche Queen Tiaramisu"
const GEARBREED = 27979109;
const HERCULES_BASE = 97616504;
const NEPHE_SHADDOLL = 60226558;
const SHADDOLL_BEAST = 3717252; // DARK Spellcaster "Shaddoll"
const DEFTERO = 92171126;

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const OVERLAY = 0x80;
const FACEUP_ATTACK = 0x1;
const FACEUP_DEFENSE = 0x4;
const FACEDOWN_DEFENSE = 0x8;
const ATTRIBUTE_LIGHT = 0x10;
const IDLE = { SPSUMMON: 1, SSET: 4, ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ATTACK: 1, END: 3 };

const card = (code: number, location: number, player = 0, sequence = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === GRAVE ? FACEUP_ATTACK : FACEDOWN_DEFENSE),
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
  opts: { drawCount?: number } = {},
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    const drawCount = opts.drawCount ?? 0;
    for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount });
    for (let i = 0; i < 10; i++) for (const player of [0, 1]) d.newCard(card(KOJIKOCY, DECK, player, i));
    for (const c of cards) d.newCard(c);
    d.startDuel({ rule: 5 });
    let turn = 0;
    const answer: Advancor = (msg) => policy(msg, turn);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fallback: Advancor = (msg: any) => {
      if ("chains" in msg) return msg.prepareResponse(null);
      if (msg.constructor.name === "YGOProMsgSelectEffectYn") return msg.prepareResponse(false);
      if ("spSummonableCards" in msg) return msg.prepareResponse(IDLE.END);
      if ("attackableCards" in msg) return msg.prepareResponse(BATTLE.END);
      if ("options" in msg) return msg.prepareResponse(msg.options[0]);
      return undefined;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const szonePlace: Advancor = (msg: any) => {
      if (msg.constructor.name === "YGOProMsgSelectPlace") {
        const places = msg.getSelectablePlaces();
        if (places.length && places.every((p: { location: number }) => p.location === SZONE)) {
          const valid = places.find((p: { sequence: number }) => p.sequence < 5);
          if (valid) return msg.prepareResponse([valid]);
        }
      }
      return undefined;
    };
    const advancor = CombinedAdvancor(answer, SelectCardAdvancor(...select), fallback, szonePlace, SummonPlaceAdvancor(), NoEffectAdvancor());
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
  const query = (player: number, location: number) =>
    (duel.queryFieldCard({ player, location, queryFlag: 0xffff }).cards ?? []).filter((c) => c?.code);
  return { duel, at, query, errors: scriptErrors };
}

function check(run: ReturnType<typeof runDuel>, assertions: (run: ReturnType<typeof runDuel>) => void) {
  try {
    assert.deepEqual(run.errors, []);
    assertions(run);
  } finally {
    run.duel.endDuel();
  }
}

// ---- 1. CONDITION with event, does: once-per-turn Link Summon limit ----

test("duel: Marincess Blue Slug (CONDITION event+does) blocks a 2nd Link Summon that turn, but still allows Monster Reborn from GY", () => {
  let step = 0;
  let canLinkSecond = true;
  let rebornUsed = false;
  const run = runDuel(
    { [BLUE_SLUG]: mustWrite(BLUE_SLUG) },
    [
      card(SEA_HORSE, MZONE, 0, 0),
      card(SEA_HORSE, MZONE, 0, 1),
      card(BLUE_SLUG, EXTRA, 0, 0),
      card(BLUE_SLUG, EXTRA, 0, 1),
      card(DARK_HOLE, HAND, 0, 0),
      card(MONSTER_REBORN, HAND, 0, 1),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        if (step === 0) {
          step = 1;
          const slug = listed(msg.spSummonableCards, BLUE_SLUG)[0];
          assert.ok(slug, "first Blue Slug can be Link Summoned");
          return msg.prepareResponse(IDLE.SPSUMMON, slug);
        }
        if (step === 1) {
          step = 2;
          canLinkSecond = listed(msg.spSummonableCards, BLUE_SLUG).length > 0;
          const dh = listed(msg.activatableCards, DARK_HOLE)[0];
          assert.ok(dh, "Dark Hole can send Blue Slug to GY");
          return msg.prepareResponse(IDLE.ACTIVATE, dh);
        }
        if (step === 2) {
          step = 3;
          const mr = listed(msg.activatableCards, MONSTER_REBORN)[0];
          assert.ok(mr, "Monster Reborn can revive Blue Slug from GY");
          rebornUsed = true;
          return msg.prepareResponse(IDLE.ACTIVATE, mr);
        }
      }
      return undefined;
    },
    1,
    [{ code: SEA_HORSE }, { code: BLUE_SLUG }],
  );
  check(run, ({ at }) => {
    assert.equal(canLinkSecond, false, "second Blue Slug cannot be Link Summoned the same turn");
    assert.equal(rebornUsed, true, "Monster Reborn activated");
    assert.ok(at(0, MZONE).includes(BLUE_SLUG), "Blue Slug was Special Summoned from GY by Monster Reborn");
  });
});

// ---- 2. CONDITION with cost (EFFECT_TRAP_ACT_IN_SET_TURN) ----

for (const hasMaliss of [false, true]) {
  test(`duel: Maliss <C> MTP-07 ${hasMaliss ? "activates the turn it was Set by banishing a Maliss monster" : "cannot activate the turn it was Set without a Maliss monster"}`, () => {
    let setDone = false;
    let canActivate = false;
    let activated = false;
    const run = runDuel(
      { [MTP_07]: mustWrite(MTP_07) },
      [
        card(MTP_07, HAND, 0, 0),
        card(WHITE_RABBIT, DECK, 0, 10),
        ...(hasMaliss ? [card(WHITE_RABBIT, MZONE, 0, 0)] : []),
      ],
      (msg) => {
        if ("spSummonableCards" in msg && msg.player === 0) {
          if (!setDone) {
            setDone = true;
            const s = listed(msg.ssetableCards, MTP_07)[0];
            assert.ok(s, "MTP-07 can be Set");
            return msg.prepareResponse(IDLE.SSET, s);
          }
          const act = listed(msg.activatableCards, MTP_07)[0];
          if (act) {
            canActivate = true;
            if (!activated) {
              activated = true;
              return msg.prepareResponse(IDLE.ACTIVATE, act);
            }
          }
        }
        return undefined;
      },
      1,
      [{ code: WHITE_RABBIT }, { code: WHITE_RABBIT }],
    );
    check(run, ({ at }) => {
      assert.equal(canActivate, hasMaliss);
      if (hasMaliss) {
        assert.ok(at(0, REMOVED).includes(WHITE_RABBIT), "White Rabbit banished as cost");
        assert.ok(at(0, HAND).includes(WHITE_RABBIT), "searched a Maliss monster to hand");
      }
    });
  });
}

test("duel: Traptrix Holeutea activates the turn it was Set by discarding a Normal Trap and Special Summons itself", () => {
  let setDone = false;
  let activated = false;
  const run = runDuel(
    { [HOLEUTEA]: mustWrite(HOLEUTEA) },
    [card(HOLEUTEA, HAND, 0, 0), card(TRAP_HOLE, HAND, 0, 1)],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        if (!setDone) {
          setDone = true;
          return msg.prepareResponse(IDLE.SSET, listed(msg.ssetableCards, HOLEUTEA)[0]);
        }
        if (!activated) {
          const act = listed(msg.activatableCards, HOLEUTEA)[0];
          assert.ok(act, "Holeutea can activate the turn it was Set");
          activated = true;
          return msg.prepareResponse(IDLE.ACTIVATE, act);
        }
      }
      return undefined;
    },
    1,
    [{ code: TRAP_HOLE }],
  );
  check(run, ({ at }) => {
    assert.ok(at(0, GRAVE).includes(TRAP_HOLE), "Trap Hole discarded as cost");
    assert.ok(at(0, MZONE).includes(HOLEUTEA), "Holeutea Special Summoned as a monster");
  });
});

// ---- 3. UNCLASSIFIED DESTROY_REPLACE ----

test("duel: Relinkuriboh (UNCLASSIFIED DESTROY_REPLACE from GY) banishes itself to save a monster from battle destruction", () => {
  let attacked = false;
  let replaced = false;
  const run = runDuel(
    { [RELINKURIBOH]: mustWrite(RELINKURIBOH) },
    [
      card(RELINKURIBOH, GRAVE, 0, 0),
      card(KOJIKOCY, MZONE, 0, 0),
      card(BLUE_EYES, MZONE, 1, 0),
    ],
    (msg, turn) => {
      if (turn === 2 && "spSummonableCards" in msg && msg.player === 1 && !attacked) {
        return msg.prepareResponse(IDLE.BATTLE);
      }
      if (turn === 2 && "attackableCards" in msg && msg.player === 1 && !attacked) {
        attacked = true;
        return msg.prepareResponse(BATTLE.ATTACK, listed(msg.attackableCards, BLUE_EYES)[0]);
      }
      if (msg.constructor.name === "YGOProMsgSelectEffectYn" && msg.code === RELINKURIBOH) {
        replaced = true;
        return msg.prepareResponse(true);
      }
      return undefined;
    },
    2,
    [{ code: KOJIKOCY, controller: 0 }],
  );
  check(run, ({ at }) => {
    assert.equal(replaced, true, "Relinkuriboh offered its replacement");
    assert.ok(at(0, REMOVED).includes(RELINKURIBOH), "Relinkuriboh was banished from GY");
    assert.ok(at(0, MZONE).includes(KOJIKOCY), "Kojikocy survived battle");
  });
});

test("duel: Chronomaly Acambaro Figures (UNCLASSIFIED DESTROY_REPLACE DISCARD from hand) discards itself to save a Chronomaly monster", () => {
  let activatedDarkHole = false;
  let replaced = false;
  const run = runDuel(
    { [ACAMBARO]: mustWrite(ACAMBARO) },
    [
      card(ACAMBARO, HAND, 0, 0),
      card(GOLDEN_JET, MZONE, 0, 0),
      card(DARK_HOLE, HAND, 1, 0),
    ],
    (msg, turn) => {
      if (turn === 2 && "spSummonableCards" in msg && msg.player === 1 && !activatedDarkHole) {
        activatedDarkHole = true;
        return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, DARK_HOLE)[0]);
      }
      if (msg.constructor.name === "YGOProMsgSelectEffectYn" && msg.code === ACAMBARO) {
        replaced = true;
        return msg.prepareResponse(true);
      }
      return undefined;
    },
    2,
  );
  check(run, ({ at }) => {
    assert.equal(replaced, true, "Acambaro Figures offered its replacement");
    assert.ok(at(0, GRAVE).includes(ACAMBARO), "Acambaro Figures was discarded to GY");
    assert.ok(at(0, MZONE).includes(GOLDEN_JET), "Chronomaly Golden Jet survived Dark Hole");
  });
});

// ---- 4. AUTO SEND_REPLACE (Madolche Chateau) ----

test("duel: Madolche Chateau (SEND_REPLACE) redirects Madolche Queen Tiaramisu's GY-to-Deck return to hand and still shuffles opponent's card", () => {
  let step = 0;
  let offeredYesNo = false;
  const run = runDuel(
    { [CHATEAU]: mustWrite(CHATEAU) },
    [
      card(CHATEAU, HAND, 0, 0),
      card(MAGILEINE, GRAVE, 0, 0),
      card(CHATEAU, GRAVE, 0, 1),
      card(MAGILEINE, MZONE, 0, 0),
      card(MAGILEINE, MZONE, 0, 1),
      card(TIARAMISU, EXTRA, 0, 0),
      card(KOJIKOCY, MZONE, 1, 0),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0) {
        if (step === 0) {
          step = 1;
          return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, CHATEAU)[0]);
        }
        if (step === 1) {
          step = 2;
          const tiar = listed(msg.spSummonableCards, TIARAMISU)[0];
          assert.ok(tiar, "Tiaramisu can be Xyz Summoned");
          return msg.prepareResponse(IDLE.SPSUMMON, tiar);
        }
        if (step === 2) {
          step = 3;
          const tiar = listed(msg.activatableCards, TIARAMISU)[0];
          assert.ok(tiar, "Tiaramisu can activate after Chateau is on field");
          return msg.prepareResponse(IDLE.ACTIVATE, tiar);
        }
      }
      if (msg.constructor.name === "YGOProMsgSelectYesNo" && msg.player === 0) {
        offeredYesNo = true;
        return msg.prepareResponse(true);
      }
      return undefined;
    },
    1,
    [{ code: MAGILEINE }, { code: MAGILEINE }, { code: MAGILEINE }, { code: MAGILEINE }, { code: KOJIKOCY }],
  );
  check(run, ({ at }) => {
    assert.equal(offeredYesNo, true, "Madolche Chateau offered SEND_REPLACE");
    assert.ok(at(0, HAND).includes(MAGILEINE), "Magileine was added to hand instead of returned to Deck");
    assert.ok(!at(1, MZONE).includes(KOJIKOCY), "opponent's monster was still shuffled into Deck by Tiaramisu");
  });
});

// ---- 5. TRIGGER with replaces.normalDraw (Gearbreed) ----

test("duel: Gearbreed (TRIGGER replaces.normalDraw) replaces normal draw with adding an Equip Spell from Deck", () => {
  let activatedGearbreed = false;
  let triggeredPredraw = false;
  const run = runDuel(
    { [GEARBREED]: mustWrite(GEARBREED) },
    [
      card(GEARBREED, HAND, 0, 0),
      card(AXE_OF_DESPAIR, DECK, 0, 10),
    ],
    (msg, turn) => {
      if (turn === 1 && "spSummonableCards" in msg && msg.player === 0 && !activatedGearbreed) {
        activatedGearbreed = true;
        return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, GEARBREED)[0]);
      }
      if (turn === 3 && msg.constructor.name === "YGOProMsgSelectEffectYn" && msg.code === GEARBREED && !triggeredPredraw) {
        triggeredPredraw = true;
        return msg.prepareResponse(true);
      }
      if (turn === 3 && "chains" in msg && msg.player === 0) {
        const gb = listed(msg.chains, GEARBREED)[0];
        if (gb && !triggeredPredraw) {
          triggeredPredraw = true;
          return msg.prepareResponse(gb);
        }
      }
      return undefined;
    },
    3,
    [{ code: AXE_OF_DESPAIR }],
    { drawCount: 1 },
  );
  check(run, ({ at }) => {
    assert.equal(triggeredPredraw, true, "Gearbreed triggered during Draw Phase (EVENT_PREDRAW)");
    assert.deepEqual(at(0, HAND), [AXE_OF_DESPAIR], "only Axe of Despair added; normal draw was given up");
  });
});

// ---- 6. Equip Spell activation with requires & onActivation ----

for (const ownMonster of [true, false]) {
  test(`duel: Sky Striker Mecharmory - Hercules Base ${ownMonster ? "cannot activate with a monster in your MMZ" : "activates and equips when you control no monsters in your MMZ"}`, () => {
    let canActivate = false;
    let activated = false;
    const run = runDuel(
      { [HERCULES_BASE]: mustWrite(HERCULES_BASE) },
      [
        card(HERCULES_BASE, HAND, 0, 0),
        card(BLUE_EYES, MZONE, 1, 0),
        ...(ownMonster ? [card(KOJIKOCY, MZONE, 0, 0)] : []),
      ],
      (msg) => {
        if ("spSummonableCards" in msg && msg.player === 0) {
          const hb = listed(msg.activatableCards, HERCULES_BASE)[0];
          if (hb) {
            canActivate = true;
            if (!activated) {
              activated = true;
              return msg.prepareResponse(IDLE.ACTIVATE, hb);
            }
          }
        }
        return undefined;
      },
      1,
      [{ code: BLUE_EYES }],
    );
    check(run, ({ at }) => {
      assert.equal(canActivate, !ownMonster);
      if (!ownMonster) {
        assert.ok(at(0, SZONE).includes(HERCULES_BASE), "Hercules Base equipped to opponent's monster");
      }
    });
  });
}

test("duel: Equip Spell with onActivation DECLARE ATTRIBUTE (Nephe Shaddoll Fusion) declares LIGHT and changes equipped monster's Attribute", () => {
  // Strip Nephe Shaddoll Fusion's unrelated Fusion Ignition effect (which stops on CHOSEN1) to test the Equip activation + CHANGE_ATTRIBUTE
  const rml = read(NEPHE_SHADDOLL);
  const trimmed: CardSchema = { ...rml, effects: rml.effects?.filter((e) => e.kind !== "IGNITION") };
  let activated = false;
  let announcedAttr = false;
  const run = runDuel(
    { [NEPHE_SHADDOLL]: write(trimmed) },
    [
      card(NEPHE_SHADDOLL, HAND, 0, 0),
      card(SHADDOLL_BEAST, MZONE, 0, 0),
    ],
    (msg) => {
      if ("spSummonableCards" in msg && msg.player === 0 && !activated) {
        activated = true;
        return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, NEPHE_SHADDOLL)[0]);
      }
      if (msg.constructor.name === "YGOProMsgAnnounceAttrib") {
        announcedAttr = true;
        return msg.prepareResponse(ATTRIBUTE_LIGHT);
      }
      return undefined;
    },
    1,
    [{ code: SHADDOLL_BEAST }],
  );
  check(run, ({ query }) => {
    assert.equal(announcedAttr, true, "declared an Attribute on activation");
    const beast = query(0, MZONE).find((c) => c.code === SHADDOLL_BEAST);
    assert.ok(beast, "Shaddoll Beast is on the field");
    assert.equal(beast.attribute, ATTRIBUTE_LIGHT, "Shaddoll Beast became LIGHT");
  });
});

// ---- 7. cost: move with requires + CHANGE_POSITION cost ----

for (const faceDown of [true, false]) {
  test(`duel: Deftero Enneacraft Quick Effect (cost CHANGE_POSITION with requires FACEDOWN) ${faceDown ? "chains while face-down, flips to face-up Defense, and searches" : "cannot chain while already face-up"}`, () => {
    // Keep only the Quick Effect (strip unrelated summonPosition Ignition Effect)
    const rml = read(DEFTERO);
    const trimmed: CardSchema = { ...rml, effects: rml.effects?.filter((e) => e.kind === "QUICK") };
    let oppActivated = false;
    let chained = false;
    const run = runDuel(
      { [DEFTERO]: write(trimmed) },
      [
        card(DEFTERO, MZONE, 0, 0, faceDown ? FACEDOWN_DEFENSE : FACEUP_DEFENSE),
        card(DEFTERO, DECK, 0, 10),
        card(POT_OF_GREED, HAND, 1, 0),
      ],
      (msg, turn) => {
        if (turn === 2 && "spSummonableCards" in msg && msg.player === 1 && !oppActivated) {
          oppActivated = true;
          return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, POT_OF_GREED)[0]);
        }
        if ("chains" in msg && msg.player === 0) {
          const def = listed(msg.chains, DEFTERO)[0];
          if (def && !chained) {
            chained = true;
            return msg.prepareResponse(def);
          }
        }
        return undefined;
      },
      2,
      [{ code: DEFTERO }],
    );
    check(run, ({ at, query }) => {
      assert.equal(chained, faceDown);
      if (faceDown) {
        const def = query(0, MZONE).find((c) => c.code === DEFTERO);
        assert.ok(def, "Deftero is on the field");
        assert.equal(def.position, FACEUP_DEFENSE, "Deftero flipped to face-up Defense Position as cost");
        assert.ok(at(0, HAND).includes(DEFTERO), "added an Enneacraft card from Deck to hand");
      }
    });
  });
}

// ---- 8. COST_REPLACE cards: generic EFFECT_COST_REPLACE (84012625) + SetCode(id) compat marker ----

test("COST_REPLACE cards write cleanly via EFFECT_COST_REPLACE (84012625) + SetCode(id), and unsupported shapes stop cleanly", () => {
  const writtenCostReplace = [29942771, 16471775, 83289866, 19673561, 32353566, 55049722, 25725326];
  for (const code of writtenCostReplace) {
    const res = writeYgopro(read(code), context);
    assert.deepEqual(res.unwritten, [], `${code} should write cleanly`);
    assert.match(res.script!, /SetCode\(84012625\)/, `${code} should register EFFECT_COST_REPLACE (84012625)`);
    assert.match(res.script!, /SetCode\(id\)/, `${code} should register SetCode(id) compat marker`);
    const chk = checkScript(library, code, res.script!);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code} gave ENGINE_ERROR: ${chk.differences.join("; ")}`);
  }
  const res = writeYgopro(read(18319762), context);
  assert.equal(res.script, undefined, "18319762 should remain unwritten");
  assert.deepEqual(
    res.unwritten,
    ["effects: COST_REPLACE isn't written for YGOPro (ocgcore has no generic cost-replacement hook; MyCard's workaround couples every card in the archetype)"],
  );
});
