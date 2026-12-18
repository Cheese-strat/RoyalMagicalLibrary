// Task 031: the rulings settled on 2026-12-09, written by writeYgopro and run in koishipro-core.js duels. checkScript
// compares only what initial_effect registers, so each change to a target, an operation or a value is shown here.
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
import { writeEdopro } from "../src/builders/scriptWriters/EdoPro/edoproWriter.js";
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
  return res.script!;
}

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal, 1500/1200
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Dragon Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal, 3000
const POT_OF_GREED = 55144522;
const DRAGONS_GUNFIRE = 55991637; // modal: 800 damage to the opponent, or destroy a monster with 800 or less DEF
const MYSTICAL_REFPANEL = 35563539; // Normal Trap: a Spell that targets a player targets the other player instead
const ARTMAGE_FINMEL = 34541940; // Warrior; halves the ATK of the opponent's monsters
const RUSH_RECKLESSLY = 70046172; // Quick-Play: a face-up monster gains 700 ATK until the end of the turn
const AXE_OF_DESPAIR = 40619825; // Equip Spell: the equipped monster gains 1000 ATK
const SARI = 99801464; // Sari of the Silverwing Axe
const IMPERIAL_ORDER = 61740673; // Continuous Trap: negate all Spell effects on the field
const BUBBLEMAN = 79979666; // Elemental HERO Bubbleman, Lv 4 WATER
const MASK_CHANGE = 21143940;
const MASK_CHANGE_II = 93600443;
const MASKED_HERO_VAPOR = 10920352; // Lv 6 WATER
const MONSTER_REBIRTH = 54564198; // Normal Spell: its Special Summon is treated as one by "Monster Reborn"
const EVO_FORCE = 5338223; // Normal Spell: Tribute 1 "Evoltile" monster; Special Summon 1 "Evolsaur" monster from the Deck
const EVOLTILE_LAGOSUCHO = 3283679; // Lv 3 "Evoltile"
const EVOLSAUR_TERIAS = 69633792; // 2400 ATK: Special Summoned by an "Evoltile" monster's effect, it loses 500 ATK (aux.evospcon)
const DRAGUNITY_PRIMUS_PILUS = 18060565; // Lv 5 Winged Beast: equips a Dragunity from the Deck to a Winged Beast Dragunity
const DRAGUNITY_PILUM = 52977572; // Lv 3 Dragon "Dragunity"

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const TYPE_SPELL = 0x2;
const TYPE_EQUIP = 0x40000;
const IDLE = { SUMMON: 0, ACTIVATE: 5 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
interface IdleMsg {
  player: number;
  summonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}
type Duel = ReturnType<typeof library.wrapper.createDuel>;

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);
const lp = (d: Duel, player: number) => d.queryFieldInfo().field.players[player].lp;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** Answers yes to every optional effect of these cards, and picks them in a chain, for either player. */
const yesTo = (...codes: number[]): Advancor => (msg) => {
  const m = msg as unknown as { code?: number; chains?: Array<{ code: number }>; prepareResponse(x: unknown): Uint8Array };
  if ("chains" in msg) {
    const chosen = m.chains!.find((c) => codes.includes(c.code));
    return chosen ? m.prepareResponse(chosen) : undefined;
  }
  if ("desc" in msg && "position" in msg && m.code !== undefined && codes.includes(m.code)) return m.prepareResponse(true);
  return undefined;
};

/**
 * Runs a duel with the written scripts from player 0's first Main Phase: `onIdle` answers each of player 0's idles in
 * turn (undefined stops the duel there).
 */
function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: Duel) => Uint8Array | undefined,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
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

/** Player 0 activates these cards' effects, one in each of its first idles, then the duel stops. */
const activateInTurn = (...codes: number[]) => (idle: IdleMsg, step: number) => {
  if (step >= codes.length) return undefined;
  const card = idle.activatableCards.find((c) => c.code === codes[step]);
  assert.ok(card, `${codes[step]} should be activatable at idle ${step}`);
  return idle.prepareResponse(IDLE.ACTIVATE, card);
};

function withDuel(run: ReturnType<typeof runDuel>, check: (d: Duel) => void) {
  try {
    assert.deepEqual(run.errors, []);
    check(run.duel);
  } finally {
    run.duel.endDuel();
  }
}

test("the cards this task changes register without an engine error", () => {
  for (const code of [POT_OF_GREED, DRAGONS_GUNFIRE, ARTMAGE_FINMEL, SARI, MASKED_HERO_VAPOR, DRAGUNITY_PRIMUS_PILUS, EVO_FORCE, MONSTER_REBIRTH]) {
    const chk = checkScript(library, code, mustWrite(readCard(code)));
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code}: ${chk.differences.join("; ")}`);
  }
});

// ---- which-effects-target-a-player ----

test("which-effects-target-a-player: Pot of Greed names its player, and draws for the chain's target player", () => {
  const script = mustWrite(readCard(POT_OF_GREED));
  assert.match(script, /e1:SetProperty\(EFFECT_FLAG_PLAYER_TARGET\)/);
  assert.match(script, /Duel\.SetTargetPlayer\(tp\)/);
  assert.match(script, /Duel\.Draw\(Duel\.GetChainInfo\(0,CHAININFO_TARGET_PLAYER\),2,REASON_EFFECT\)/);
  // Alone, its player draws 2
  withDuel(runDuel({ [POT_OF_GREED]: script }, [makeCard(POT_OF_GREED, HAND)], [], activateInTurn(POT_OF_GREED)), (d) => {
    assert.equal(cardsIn(d, HAND, 0).length, 2, "player 0 draws 2");
    assert.equal(cardsIn(d, HAND, 1).length, 0);
  });
  // Mystical Refpanel responds to it, as it does only to a Spell that targets a player, and its opponent draws instead
  const run = runDuel(
    { [POT_OF_GREED]: script },
    [makeCard(POT_OF_GREED, HAND), makeCard(MYSTICAL_REFPANEL, SZONE, 0, 1)],
    [yesTo(MYSTICAL_REFPANEL)],
    activateInTurn(POT_OF_GREED),
  );
  withDuel(run, (d) => {
    assert.ok(cardsIn(d, GRAVE, 1).some((c) => c.code === MYSTICAL_REFPANEL), "Mystical Refpanel was activated");
    assert.equal(cardsIn(d, HAND, 0).length, 0, "player 0 draws nothing");
    assert.equal(cardsIn(d, HAND, 1).length, 2, "player 1 draws 2 instead");
  });
});

test("which-effects-target-a-player: Dragon's Gunfire's damage mode targets a player, its destruction mode doesn't", () => {
  const script = mustWrite(readCard(DRAGONS_GUNFIRE));
  assert.match(script, /e:SetProperty\(EFFECT_FLAG_PLAYER_TARGET\)\n(\t.*\n)*?\t\tDuel\.SetTargetPlayer\(1-tp\)/);
  assert.match(script, /e:SetProperty\(EFFECT_FLAG_CARD_TARGET\)/);
  const run = runDuel(
    { [DRAGONS_GUNFIRE]: script },
    [makeCard(DRAGONS_GUNFIRE, HAND), makeCard(ALEXANDRITE_DRAGON, MZONE), makeCard(MYSTICAL_REFPANEL, SZONE, 0, 1)],
    [yesTo(MYSTICAL_REFPANEL)],
    activateInTurn(DRAGONS_GUNFIRE),
  );
  withDuel(run, (d) => {
    assert.ok(cardsIn(d, GRAVE, 1).some((c) => c.code === MYSTICAL_REFPANEL), "Mystical Refpanel was activated");
    assert.equal(lp(d, 0), 7200, "the 800 damage goes to player 0 instead");
    assert.equal(lp(d, 1), 8000);
  });
});

// ---- a-halved-atk-is-set-or-final ----

test("a-halved-atk-is-set-or-final: Artmage Finmel halves the ATK over earlier changes, and a later change adds to it", () => {
  const script = mustWrite(readCard(ARTMAGE_FINMEL));
  assert.match(script, /SetCode\(EFFECT_SET_ATTACK_FINAL\)/);
  /** Blue-Eyes White Dragon's ATK after player 0 activates these, in turn, beside Finmel and 2 other Types. */
  const blueEyesAtk = (...order: number[]) => {
    const field = [
      makeCard(ARTMAGE_FINMEL, MZONE, 0),
      makeCard(ALEXANDRITE_DRAGON, MZONE, 1),
      makeCard(SUMMONED_SKULL, MZONE, 2),
      ...order.filter((code) => code !== ARTMAGE_FINMEL).map((code, i) => makeCard(code, HAND, i)),
      makeCard(BLUE_EYES, MZONE, 0, 1),
    ];
    let atk: number | undefined;
    withDuel(
      runDuel({ [ARTMAGE_FINMEL]: script }, field, [SelectCardAdvancor({ code: BLUE_EYES })], (idle, step, d) => {
        atk = cardsIn(d, MZONE, 1).find((c) => c.code === BLUE_EYES)?.attack;
        return activateInTurn(...order)(idle, step);
      }),
      () => {},
    );
    return atk;
  };
  // Axe of Despair's +1000 is part of the ATK halved, and isn't added again while it stays equipped: 4000 / 2
  assert.equal(blueEyesAtk(AXE_OF_DESPAIR, ARTMAGE_FINMEL), 2000);
  // A change after it is applied to the halved ATK: 1500 + 1000, and 1500 + 700
  assert.equal(blueEyesAtk(ARTMAGE_FINMEL, AXE_OF_DESPAIR), 2500);
  assert.equal(blueEyesAtk(ARTMAGE_FINMEL, RUSH_RECKLESSLY), 2200);
  // ocgcore's SET_ATTACK adds the earlier Axe's 1000 again, which the ruling doesn't
  const set = script.replace("EFFECT_SET_ATTACK_FINAL", "EFFECT_SET_ATTACK");
  withDuel(
    runDuel(
      { [ARTMAGE_FINMEL]: set },
      [
        makeCard(ARTMAGE_FINMEL, MZONE, 0),
        makeCard(ALEXANDRITE_DRAGON, MZONE, 1),
        makeCard(SUMMONED_SKULL, MZONE, 2),
        makeCard(AXE_OF_DESPAIR, HAND),
        makeCard(BLUE_EYES, MZONE, 0, 1),
      ],
      [SelectCardAdvancor({ code: BLUE_EYES })],
      activateInTurn(AXE_OF_DESPAIR, ARTMAGE_FINMEL),
    ),
    (d) => assert.equal(cardsIn(d, MZONE, 1).find((c) => c.code === BLUE_EYES)?.attack, 3000),
  );
});

// ---- what-an-equip-by-effect-gives-the-monster ----

test("what-an-equip-by-effect-gives-the-monster: Sari of the Silverwing Axe equips itself, and the monster gains 100 ATK/DEF", () => {
  const script = mustWrite(readCard(SARI));
  // The card's own effect on the monster it equips, which ocgcore stops applying while the card's effects are negated
  assert.match(script, /SetType\(EFFECT_TYPE_EQUIP\)\n\te2:SetCode\(EFFECT_UPDATE_ATTACK\)\n\te2:SetValue\(100\)/);
  const run = runDuel(
    { [SARI]: script },
    [makeCard(SARI, HAND), makeCard(KOJIKOCY, MZONE)],
    [SelectCardAdvancor({ code: KOJIKOCY })],
    activateInTurn(SARI),
  );
  withDuel(run, (d) => {
    assert.ok(cardsIn(d, SZONE).some((c) => c.code === SARI), "Sari is equipped, in the Spell & Trap Zone");
    const kojikocy = cardsIn(d, MZONE).find((c) => c.code === KOJIKOCY);
    assert.equal(kojikocy?.attack, 1600);
    assert.equal(kojikocy?.defense, 1300);
  });
});

test("what-an-equip-by-effect-gives-the-monster: equipped, Sari is a Spell, so Imperial Order negates it and the gain stops", () => {
  const script = mustWrite(readCard(SARI));
  /** Kojikocy's ATK/DEF, and Sari's type, after Sari equips itself to it, beside a face-up Imperial Order or not. */
  const equipped = (order: boolean) => {
    let seen: { atk?: number; def?: number; type?: number } = {};
    withDuel(
      runDuel(
        { [SARI]: script },
        [makeCard(SARI, HAND), makeCard(KOJIKOCY, MZONE), ...(order ? [makeCard(IMPERIAL_ORDER, SZONE, 1, 0, POS_FACEUP_ATTACK)] : [])],
        // Imperial Order's maintenance in the Standby Phase is forced (it pays 700 LP)
        [yesTo(IMPERIAL_ORDER), SelectCardAdvancor({ code: KOJIKOCY })],
        activateInTurn(SARI),
      ),
      (d) => {
        const kojikocy = cardsIn(d, MZONE).find((c) => c.code === KOJIKOCY);
        const sari = cardsIn(d, SZONE).find((c) => c.code === SARI);
        assert.ok(sari, "Sari is equipped, in the Spell & Trap Zone");
        seen = { atk: kojikocy?.attack, def: kojikocy?.defense, type: sari.type };
      },
    );
    return seen;
  };
  // ocgcore gives a monster card equipped in a Spell & Trap Zone the Equip Spell's types
  const alone = equipped(false);
  assert.deepEqual([alone.atk, alone.def], [1600, 1300]);
  assert.equal(alone.type! & (TYPE_SPELL | TYPE_EQUIP), TYPE_SPELL | TYPE_EQUIP, `equipped, Sari is an Equip Spell (type ${alone.type?.toString(16)})`);
  // Imperial Order negates every Spell's effects on the field, Sari's among them: Kojikocy gains nothing while it does
  const negated = equipped(true);
  assert.deepEqual([negated.atk, negated.def], [1500, 1200]);
});

test("an equipped monster gets an equip limit: Dragunity Primus Pilus equips the 1 monster it picks from the Deck, and it stays", () => {
  const script = mustWrite(readCard(DRAGUNITY_PRIMUS_PILUS));
  assert.match(script, /local ec=g:GetFirst\(\)\n\t*if Duel\.Equip\(tp,ec,tc\) then/);
  const run = runDuel(
    { [DRAGUNITY_PRIMUS_PILUS]: script },
    // Level 5: Tribute Summoned by Tributing Kojikocy
    [makeCard(DRAGUNITY_PRIMUS_PILUS, HAND), makeCard(KOJIKOCY, MZONE), makeCard(DRAGUNITY_PILUM, DECK, 10)],
    [yesTo(DRAGUNITY_PRIMUS_PILUS), SelectCardAdvancor({ code: KOJIKOCY }, { code: DRAGUNITY_PRIMUS_PILUS }, { code: DRAGUNITY_PILUM })],
    (idle, step) => {
      if (step > 0) return undefined;
      const card = idle.summonableCards.find((c) => c.code === DRAGUNITY_PRIMUS_PILUS);
      assert.ok(card, "Dragunity Primus Pilus should be Normal Summonable");
      return idle.prepareResponse(IDLE.SUMMON, card);
    },
  );
  withDuel(run, (d) => {
    assert.ok(cardsIn(d, MZONE).some((c) => c.code === DRAGUNITY_PRIMUS_PILUS));
    assert.ok(cardsIn(d, SZONE).some((c) => c.code === DRAGUNITY_PILUM), "Dragunity Pilum is equipped to it, in the Spell & Trap Zone");
  });
});

// ---- a-summon-treated-as-with-a-card-is-with-it ----

test("a-summon-treated-as-with-a-card-is-with-it: Masked HERO Vapor is Special Summoned with Mask Change, and with Mask Change II", () => {
  const script = mustWrite(readCard(MASKED_HERO_VAPOR));
  assert.match(script, /SetValue\(aux\.MaskChangeLimit\)/);
  // EDOPro has no such helper: its Mask Change cards Summon ignoring the condition, which checks for Mask Change
  const edopro = writeEdopro(readCard(MASKED_HERO_VAPOR), writerContext).script!;
  assert.match(edopro, /se:GetHandler\(\):IsCode\(21143940\)/);
  for (const [spell, extra] of [
    [MASK_CHANGE, []],
    [MASK_CHANGE_II, [makeCard(KOJIKOCY, HAND, 1)]], // its cost: discard 1 card
  ] as const) {
    const run = runDuel(
      { [MASKED_HERO_VAPOR]: script },
      [makeCard(spell, HAND), ...extra, makeCard(BUBBLEMAN, MZONE), makeCard(MASKED_HERO_VAPOR, EXTRA)],
      [SelectCardAdvancor({ code: KOJIKOCY }, { code: BUBBLEMAN }, { code: MASKED_HERO_VAPOR })],
      activateInTurn(spell),
    );
    withDuel(run, (d) => {
      assert.ok(cardsIn(d, GRAVE).some((c) => c.code === BUBBLEMAN), `${spell}: Bubbleman is sent to the GY`);
      assert.ok(cardsIn(d, MZONE).some((c) => c.code === MASKED_HERO_VAPOR), `${spell}: Masked HERO Vapor is Special Summoned`);
    });
  }
});

/** A card read with this text in place of its own (its frame and stats stay the database's). */
function readAs(code: number, text: string): CardSchema {
  const exec = library.db.exec.bind(library.db);
  const db = {
    ...library.db,
    exec: (sql: string) => {
      const rows = exec(sql);
      if (sql.includes(`FROM texts WHERE id = ${code}`)) rows[0].values[0][2] = text;
      return rows;
    },
  };
  return konamiReader({ ...library, db } as typeof library, code, "test", [], library.rulings);
}

test("a-summon-treated-as-with-a-card-is-with-it: our Spell whose Special Summon is treated as one with Mask Change Summons Masked HERO Vapor", () => {
  const vapor = mustWrite(readCard(MASKED_HERO_VAPOR));
  // Mask Change II's code, with its effect cut to the Summon (its full text doesn't read yet)
  const summon = 'Special Summon 1 "Masked HERO" monster from your Extra Deck.';
  const treated = mustWrite(readAs(MASK_CHANGE_II, `${summon} (This is treated as a Special Summon with "Mask Change".)`));
  assert.match(treated, /c:IsCanBeSpecialSummoned\(e,SUMMON_VALUE_MASK_CHANGE,tp,false,false\)/);
  assert.match(treated, /Duel\.SpecialSummon\(g,SUMMON_VALUE_MASK_CHANGE,tp,tp,false,false,POS_FACEUP\)/);
  /** Whether player 0 can activate the Spell, and Masked HERO Vapor is then on the field. */
  const summons = (spell: string) => {
    let activatable = false;
    withDuel(
      runDuel(
        { [MASKED_HERO_VAPOR]: vapor, [MASK_CHANGE_II]: spell },
        [makeCard(MASK_CHANGE_II, HAND), makeCard(MASKED_HERO_VAPOR, EXTRA)],
        [SelectCardAdvancor({ code: MASKED_HERO_VAPOR })],
        (idle, step) => {
          activatable ||= idle.activatableCards.some((c) => c.code === MASK_CHANGE_II);
          return step === 0 && activatable ? activateInTurn(MASK_CHANGE_II)(idle, step) : undefined;
        },
      ),
      (d) => assert.equal(cardsIn(d, MZONE).some((c) => c.code === MASKED_HERO_VAPOR), activatable),
    );
    return activatable;
  };
  assert.equal(summons(treated), true, "treated as a Special Summon with Mask Change: Vapor's condition is met");
  // The same Summon not treated so: Vapor's condition stops it, so the Spell has nothing to Summon
  assert.equal(summons(mustWrite(readAs(MASK_CHANGE_II, summon))), false);
  // EDOPro marks no such Summon (its Mask Change cards ignore the condition instead)
  assert.deepEqual(writeEdopro(readAs(MASK_CHANGE_II, `${summon} (This is treated as a Special Summon with "Mask Change".)`), writerContext).unwritten, [
    "edopro: a Special Summon treated as done by another card",
  ]);
});

test("a-summon-treated-as-with-a-card-is-with-it: Evo-Force's Summon is by an Evoltile monster's effect, so Evolsaur Terias's trigger sees it", () => {
  const script = mustWrite(readCard(EVO_FORCE));
  assert.match(script, /Duel\.SpecialSummon\(g,SUMMON_VALUE_EVOLTILE,tp,tp,false,false,POS_FACEUP\)/);
  /** Evolsaur Terias's ATK after Evo-Force Tributes Evoltile Lagosucho and Summons it, with MyCard's Terias. */
  const teriasAtk = (evoForce: string) => {
    let atk: number | undefined;
    withDuel(
      runDuel(
        { [EVO_FORCE]: evoForce },
        [makeCard(EVO_FORCE, HAND), makeCard(EVOLTILE_LAGOSUCHO, MZONE), makeCard(EVOLSAUR_TERIAS, DECK, 10)],
        [SelectCardAdvancor({ code: EVOLTILE_LAGOSUCHO }, { code: EVOLSAUR_TERIAS })],
        activateInTurn(EVO_FORCE),
      ),
      (d) => (atk = cardsIn(d, MZONE).find((c) => c.code === EVOLSAUR_TERIAS)?.attack),
    );
    return atk;
  };
  // aux.evospcon sees the mark: Terias loses 500 ATK
  assert.equal(teriasAtk(script), 1900);
  // Summoned without it, by a Spell, nothing marks the Summon as an Evoltile monster's
  assert.equal(teriasAtk(script.replaceAll("SUMMON_VALUE_EVOLTILE", "0")), 2400);
});
