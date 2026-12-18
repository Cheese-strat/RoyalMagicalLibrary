// Task 042: the Summon variants, each written from its card's RML and run in a koishipro-core.js duel.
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
import type { CardSchema, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const writerContext = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const readCard = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(card: CardSchema): string {
  const res = writeYgopro(card, writerContext);
  assert.deepEqual(res.unwritten, [], `${card.code} (${card.name}) should write cleanly`);
  assert.equal(typeof res.script, "string");
  for (const name of constantsIn(res.script!)) assert.ok(library.constants.has(name), `constant.lua has no ${name}`);
  return res.script!;
}

/** The card with only its Summons: for a card whose other effects stop it for reasons of other tasks. */
const summonsOnly = (card: CardSchema): CardSchema => ({ ...card, effects: [] });

/**
 * The card with its effect that Summons from the Extra Deck as an Ignition Effect (of its Monster Zone, or the range
 * given), without its condition: a Quick Effect for the opponent's turn can't be activated in a test duel that stops
 * at the first choice.
 */
function asIgnition(card: CardSchema, move: string, from: EffectSchema["from"] = ["MZONE"]): CardSchema {
  const effects = (card.effects ?? []).filter((e) => JSON.stringify(e.does ?? []).includes(`"move":"${move}"`));
  assert.equal(effects.length, 1);
  const { requires: _requires, event: _event, ...rest } = effects[0];
  return { ...card, effects: [{ ...rest, kind: "IGNITION", speed: 1, from } as EffectSchema] };
}

const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Dragon Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal
const AVIAN = 21844576;
const BURSTINATRIX = 58932615;
const FLAME_WINGMAN = 35809262; // Avian + Burstinatrix
const MIRACLE_FUSION = 45906428;
const THUNDER_DRAGON = 31786629; // Lv 5 LIGHT Thunder, a "Thunder Dragon" monster
const THUNDER_DRAGON_TITAN = 41685633; // 3 "Thunder Dragon" monsters
const THUNDER_DRAGON_FUSION = 95238394;
const NECRO_SLIME = 72291412;
const KEPLER = 11609969; // D/D Savant Kepler
const GENGHIS = 74583607; // D/D/D Flame King Genghis: 2 "D/D" monsters
const INVOCATION = 74063034;
const ALEISTER = 86120751; // Aleister the Invoker
const MECHABA = 75286621; // Invoked Mechaba: Aleister + 1 LIGHT monster
const STEAM_SYNCHRON = 83295594; // Lv 3 Tuner
const BLACK_ROSE = 73580471; // Lv 7 Synchro
const HOP_EAR = 1980574; // Hop Ear Squadron, Lv 2 Tuner
const VIRGIL = 601193; // Lv 6 Synchro: 1 Tuner + 1+ non-Tuners
const LUPIS = 91025875; // K9-ØØ Lupis, Lv 5
const VOLCASAURUS = 29669359; // Number 61: Volcasaurus, 2 Level 5 monsters
const CONCOURS = 14283055;
const CHEF_DE_NOUVELLES = 29251488; // "Nouvelles" Pendulum
const PERFORMAPAL_LEBELLMAN = 3752422; // "Performapal" Pendulum
const METAL_REFLECT_SLIME = 26905245;
const ALEISTER_MADNESS = 97973962; // Link-2: 2 monsters with different Types and Attributes
const RA_TEN = 30163008; // Link-3: 2+ monsters with the same Type
const RILLIONA = 74689476; // Rank 4: 2 Level 4 Spellcasters with different Attributes
const SKILLED_DARK = 73752131; // Lv 4 DARK Spellcaster
const SKILLED_WHITE = 46363422; // Lv 4 LIGHT Spellcaster
const BREAKER = 71413901; // Lv 4 DARK Spellcaster
const KEWL_TUNE = 41069676; // Lv 6 Synchro: 2+ Tuners
const GHOTI_DEEP = 72309040; // Lv 10 Synchro: 1+ Tuner Fish monsters + 1+ non-Tuner monsters
const FISHBORG_HARPOONER = 57420265; // Lv 4 Fish Tuner
const PACES = 46037983; // Lv 2 Fish Tuner

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SPSUMMON: 1, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };
const BATTLE_TO_EP = 3;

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

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position:
    position ?? (location === MZONE || location === SZONE || location === GRAVE || location === REMOVED ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const codesIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code).map((c) => c.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** A duel from the given cards, its idle steps answered by onIdle, its other choices by advancors; as ygoproIntegration's. */
function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) {
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) => ("spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++) : undefined);
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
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

/** Activates `code` at the first idle step, and stops at the next. */
const activateOnce = (code: number) => (idle: IdleMsg, step: number) => {
  if (step !== 0) return undefined;
  const card = at(idle.activatableCards, code);
  assert.ok(card, `${code} should be activatable`);
  return idle.prepareResponse(IDLE.ACTIVATE, card);
};

/** Special Summons `code` by its procedure at the first idle step, and stops at the next. */
const procedureOnce = (code: number) => (idle: IdleMsg, step: number) => {
  if (step !== 0) return undefined;
  const card = at(idle.spSummonableCards, code);
  assert.ok(card, `${code} should be Special Summonable by its procedure`);
  return idle.prepareResponse(IDLE.SPSUMMON, card);
};

function check(run: ReturnType<typeof runDuel>, expect: (duel: Duel) => void) {
  try {
    assert.deepEqual(run.errors, []);
    expect(run.duel);
  } finally {
    run.duel.endDuel();
  }
}

// ---- FUSION_SUMMON using GY or banished materials, and materialMove ----

test("Miracle Fusion banishes Fusion Materials from the field and the GY (materialMove BANISH)", () => {
  const script = mustWrite(readCard(MIRACLE_FUSION));
  assert.match(script, /Duel\.Remove\(mat1,POS_FACEUP,REASON_EFFECT\+REASON_MATERIAL\+REASON_FUSION\)/);
  const run = runDuel(
    { [MIRACLE_FUSION]: script },
    [makeCard(MIRACLE_FUSION, HAND), makeCard(AVIAN, MZONE), makeCard(BURSTINATRIX, GRAVE), makeCard(FLAME_WINGMAN, EXTRA)],
    [SelectCardAdvancor({ code: FLAME_WINGMAN }, { code: AVIAN }, { code: BURSTINATRIX })],
    activateOnce(MIRACLE_FUSION),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(FLAME_WINGMAN), "Flame Wingman should be Fusion Summoned");
    assert.ok(codesIn(d, REMOVED).includes(AVIAN) && codesIn(d, REMOVED).includes(BURSTINATRIX), "its materials should be banished");
  });
});

test("Thunder Dragon Fusion shuffles materials from the field, GY and banishment into the Deck (materialMove TO_DECK)", () => {
  const script = mustWrite(readCard(THUNDER_DRAGON_FUSION));
  const run = runDuel(
    { [THUNDER_DRAGON_FUSION]: script },
    [
      makeCard(THUNDER_DRAGON_FUSION, HAND),
      makeCard(THUNDER_DRAGON, MZONE),
      makeCard(THUNDER_DRAGON, GRAVE),
      makeCard(THUNDER_DRAGON, REMOVED),
      makeCard(THUNDER_DRAGON_TITAN, EXTRA),
    ],
    [SelectCardAdvancor({ code: THUNDER_DRAGON_TITAN }, { code: THUNDER_DRAGON }, { code: THUNDER_DRAGON }, { code: THUNDER_DRAGON })],
    activateOnce(THUNDER_DRAGON_FUSION),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(THUNDER_DRAGON_TITAN), "Thunder Dragon Titan should be Fusion Summoned");
    for (const place of [MZONE, GRAVE, REMOVED]) assert.ok(!codesIn(d, place).includes(THUNDER_DRAGON), "no material should be left");
    assert.equal(codesIn(d, DECK).filter((c) => c === THUNDER_DRAGON).length, 3, "all 3 should be in the Deck");
  });
});

test("D/D Necro Slime Fusion Summons using itself from the GY (requires: its materials contain this card)", () => {
  const script = mustWrite(readCard(NECRO_SLIME));
  assert.match(script, /CheckFusionMaterial\(m,gc,chkf\)/);
  const run = runDuel(
    { [NECRO_SLIME]: script },
    [makeCard(NECRO_SLIME, GRAVE), makeCard(KEPLER, GRAVE), makeCard(GENGHIS, EXTRA)],
    [SelectCardAdvancor({ code: GENGHIS }, { code: NECRO_SLIME }, { code: KEPLER })],
    activateOnce(NECRO_SLIME),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(GENGHIS), "Genghis should be Fusion Summoned");
    assert.ok(codesIn(d, REMOVED).includes(NECRO_SLIME) && codesIn(d, REMOVED).includes(KEPLER), "both should be banished");
  });
});

test("D/D Necro Slime can't be activated without a material to go with it", () => {
  const script = mustWrite(readCard(NECRO_SLIME));
  let offered = true;
  const run = runDuel(
    { [NECRO_SLIME]: script },
    [makeCard(NECRO_SLIME, GRAVE), makeCard(KEPLER, HAND), makeCard(GENGHIS, EXTRA)],
    [],
    (idle, step) => {
      if (step === 0) offered = Boolean(at(idle.activatableCards, NECRO_SLIME));
      return undefined;
    },
  );
  check(run, () => assert.equal(offered, false, "Kepler in the hand isn't in the GY pool"));
});

// ---- FUSION_SUMMON with extraMaterials ----

test("Invocation sends hand materials to the GY and banishes the extra pool's (the opponent's GY) for an Invoked monster", () => {
  const script = mustWrite(readCard(INVOCATION));
  const run = runDuel(
    { [INVOCATION]: script },
    [makeCard(INVOCATION, HAND), makeCard(ALEISTER, HAND, 1), makeCard(ALEXANDRITE_DRAGON, GRAVE, 0, 1), makeCard(MECHABA, EXTRA)],
    [SelectCardAdvancor({ code: MECHABA }, { code: ALEISTER }, { code: ALEXANDRITE_DRAGON })],
    activateOnce(INVOCATION),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(MECHABA), "Invoked Mechaba should be Fusion Summoned");
    assert.ok(codesIn(d, GRAVE).includes(ALEISTER), "Aleister, from the hand, goes to the GY");
    assert.ok(codesIn(d, REMOVED, 1).includes(ALEXANDRITE_DRAGON), "the opponent's GY material is banished");
  });
});

// ---- SYNCHRO_SUMMON and XYZ_SUMMON using this card ----

test("Steam Synchron's Synchro Summon uses this card (to: THIS_CARD)", () => {
  const card = asIgnition(readCard(STEAM_SYNCHRON), "SYNCHRO_SUMMON");
  const script = mustWrite(card);
  assert.match(script, /Duel\.SynchroSummon\(tp,tc,c\)/);
  const run = runDuel(
    { [STEAM_SYNCHRON]: script },
    [makeCard(STEAM_SYNCHRON, MZONE), makeCard(KOJIKOCY, MZONE, 1), makeCard(BLACK_ROSE, EXTRA)],
    [SelectCardAdvancor({ code: BLACK_ROSE }, { code: KOJIKOCY })],
    activateOnce(STEAM_SYNCHRON),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(BLACK_ROSE), "Black Rose Dragon should be Synchro Summoned");
    assert.ok(codesIn(d, GRAVE).includes(STEAM_SYNCHRON), "Steam Synchron should be a material");
  });
});

test("K9-ØØ Lupis's Xyz Summon uses this card, through a subgroup containing it (to: THIS_CARD)", () => {
  const card = asIgnition(readCard(LUPIS), "XYZ_SUMMON");
  const script = mustWrite(card);
  assert.match(script, /SelectSubGroup/);
  const run = runDuel(
    { [LUPIS]: script },
    [makeCard(LUPIS, MZONE), makeCard(THUNDER_DRAGON, MZONE, 1), makeCard(VOLCASAURUS, EXTRA)],
    [SelectCardAdvancor({ code: VOLCASAURUS }, { code: THUNDER_DRAGON }, { code: LUPIS }, { code: LUPIS }, { code: THUNDER_DRAGON })],
    activateOnce(LUPIS),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(VOLCASAURUS), "Volcasaurus should be Xyz Summoned");
    assert.ok(!codesIn(d, MZONE).includes(LUPIS) && !codesIn(d, MZONE).includes(THUNDER_DRAGON), "both are its materials");
  });
});

test("Hop Ear Squadron Special Summons itself, then Synchro Summons using only itself and the target (to: { cards })", () => {
  const script = mustWrite(asIgnition(readCard(HOP_EAR), "SYNCHRO_SUMMON", ["HAND"]));
  assert.match(script, /local mg=Group\.FromCards\(e:GetHandler\(\),tc\)/);
  assert.match(script, /Duel\.SynchroSummon\(tp,tc,nil,mg\)/);
  assert.match(script, /Duel\.IsPlayerCanSpecialSummonCount\(tp,2\)/);
  const run = runDuel(
    { [HOP_EAR]: script },
    [makeCard(HOP_EAR, HAND), makeCard(KOJIKOCY, MZONE), makeCard(SUMMONED_SKULL, MZONE, 1), makeCard(VIRGIL, EXTRA)],
    [SelectCardAdvancor({ code: KOJIKOCY }, { code: VIRGIL }, { code: HOP_EAR }, { code: KOJIKOCY })],
    activateOnce(HOP_EAR),
  );
  check(run, (d) => {
    assert.deepEqual(codesIn(d, MZONE).sort(), [SUMMONED_SKULL, VIRGIL].sort(), "Virgil, from Hop Ear and Kojikocy only");
    assert.ok(codesIn(d, GRAVE).includes(HOP_EAR) && codesIn(d, GRAVE).includes(KOJIKOCY));
  });
});

test("Hop Ear Squadron can't be activated when no Synchro Monster can be made with it and a target (Cheesestrat's rule)", () => {
  const script = mustWrite(asIgnition(readCard(HOP_EAR), "SYNCHRO_SUMMON", ["HAND"]));
  // Hop Ear (Level 2) and Kojikocy (Level 4) make Level 6; Black Rose Dragon is Level 7, and Summoned Skull (Level 6)
  // would make Level 8
  let offered = true;
  const run = runDuel(
    { [HOP_EAR]: script },
    [makeCard(HOP_EAR, HAND), makeCard(KOJIKOCY, MZONE), makeCard(SUMMONED_SKULL, MZONE, 1), makeCard(BLACK_ROSE, EXTRA)],
    [],
    (idle, step) => {
      if (step === 0) offered = Boolean(at(idle.activatableCards, HOP_EAR));
      return undefined;
    },
  );
  check(run, () => assert.equal(offered, false));
});

// ---- SPECIAL_SUMMON to both fields ----

test("Concours de Cuisine Special Summons 2 monsters, 1 to each field", () => {
  // No "Recette" Pendulum Monster is in the Main Deck, so the card's second archetype is a "Performapal" here
  const card = JSON.parse(JSON.stringify(readCard(CONCOURS)).replaceAll('"archetypes":[415]', '"archetypes":[159]')) as CardSchema;
  const script = mustWrite(card);
  assert.match(script, /SpecialSummonStep\(oc,0,tp,1-tp/);
  const run = runDuel(
    { [CONCOURS]: script },
    [makeCard(CONCOURS, HAND), makeCard(CHEF_DE_NOUVELLES, HAND, 1), makeCard(PERFORMAPAL_LEBELLMAN, HAND, 2)],
    [SelectCardAdvancor({ code: CHEF_DE_NOUVELLES }, { code: PERFORMAPAL_LEBELLMAN })],
    activateOnce(CONCOURS),
  );
  check(run, (d) => {
    assert.deepEqual(codesIn(d, MZONE, 0), [CHEF_DE_NOUVELLES], "the first goes to its player's field");
    assert.deepEqual(codesIn(d, MZONE, 1), [PERFORMAPAL_LEBELLMAN], "the other to the opponent's");
  });
});

test("Concours de Cuisine can't be activated with 2 monsters of the same archetype (the pick's requires)", () => {
  const card = JSON.parse(JSON.stringify(readCard(CONCOURS)).replaceAll('"archetypes":[415]', '"archetypes":[159]')) as CardSchema;
  let offered = true;
  const run = runDuel(
    { [CONCOURS]: mustWrite(card) },
    [makeCard(CONCOURS, HAND), makeCard(CHEF_DE_NOUVELLES, HAND, 1), makeCard(CHEF_DE_NOUVELLES, HAND, 2)],
    [],
    (idle, step) => {
      if (step === 0) offered = Boolean(at(idle.activatableCards, CONCOURS));
      return undefined;
    },
  );
  check(run, () => assert.equal(offered, false));
});

// ---- summonedBy SELF ----

test("Metal Reflect Slime Special Summoned by its own effect can't attack (SUMMON_VALUE_SELF)", () => {
  const script = mustWrite(readCard(METAL_REFLECT_SLIME));
  assert.match(script, /GetSummonType\(\)==SUMMON_TYPE_SPECIAL\+SUMMON_VALUE_SELF/);
  let attackers: number[] | undefined;
  let activated = false;
  let wentToBattle = false;
  let opponentTurns = 0;
  const battle: Advancor = (msg) => {
    if (!("attackableCards" in msg)) return undefined;
    const m = msg as unknown as { attackableCards: IdleCard[]; prepareResponse(type: number): Uint8Array };
    attackers = m.attackableCards.map((c) => c.code);
    return m.prepareResponse(BATTLE_TO_EP);
  };
  const run = runDuel(
    { [METAL_REFLECT_SLIME]: script },
    [makeCard(METAL_REFLECT_SLIME, SZONE, 0, 0, POS_FACEDOWN_DEFENSE), makeCard(KOJIKOCY, MZONE)],
    [battle],
    (idle) => {
      // Turn 1 has no Battle Phase: each player ends a turn, then the Slime is activated and its player goes to battle
      if (idle.player === 0 && !activated) {
        const slime = at(idle.activatableCards, METAL_REFLECT_SLIME);
        if (!slime || !opponentTurns) return idle.prepareResponse(IDLE.TO_EP);
        activated = true;
        return idle.prepareResponse(IDLE.ACTIVATE, slime);
      }
      if (idle.player === 0 && !wentToBattle) {
        wentToBattle = true;
        return idle.prepareResponse(IDLE.TO_BP);
      }
      if (idle.player === 1) {
        opponentTurns++;
        return idle.prepareResponse(IDLE.TO_EP);
      }
      return undefined;
    },
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(METAL_REFLECT_SLIME), "the Slime should be a monster");
    assert.ok(attackers, "its player should reach the Battle Phase");
    assert.ok(attackers!.includes(KOJIKOCY), "another monster can attack");
    assert.ok(!attackers!.includes(METAL_REFLECT_SLIME), "the Slime can't");
  });
});

// ---- materialsRequire of Link and Xyz Summons ----

test("Aleister the Invoker of Madness: Link materials with different Types and Attributes", () => {
  const script = mustWrite(summonsOnly(readCard(ALEISTER_MADNESS)));
  assert.match(script, /g:GetClassCount\(Card\.GetLinkRace\)==#g and g:GetClassCount\(Card\.GetLinkAttribute\)==#g/);
  const run = runDuel(
    { [ALEISTER_MADNESS]: script },
    [makeCard(KOJIKOCY, MZONE), makeCard(ALEXANDRITE_DRAGON, MZONE, 1), makeCard(ALEISTER_MADNESS, EXTRA)],
    [SelectCardAdvancor({ code: KOJIKOCY }, { code: ALEXANDRITE_DRAGON })],
    procedureOnce(ALEISTER_MADNESS),
  );
  check(run, (d) => assert.ok(codesIn(d, MZONE).includes(ALEISTER_MADNESS)));

  let offered = true;
  const same = runDuel(
    { [ALEISTER_MADNESS]: script },
    [makeCard(KOJIKOCY, MZONE), makeCard(KOJIKOCY, MZONE, 1), makeCard(ALEISTER_MADNESS, EXTRA)],
    [],
    (idle, step) => {
      if (step === 0) offered = Boolean(at(idle.spSummonableCards, ALEISTER_MADNESS));
      return undefined;
    },
  );
  check(same, () => assert.equal(offered, false, "two EARTH Warriors aren't materials for it"));
});

test("Ra'ten, the Heavenly General: Link materials with the same Type", () => {
  const script = mustWrite(summonsOnly(readCard(RA_TEN)));
  assert.match(script, /aux\.SameValueCheck\(g,Card\.GetLinkRace\)/);
  const offeredWith = (third: number) => {
    let offered = false;
    const run = runDuel(
      { [RA_TEN]: script },
      [makeCard(SKILLED_DARK, MZONE), makeCard(SKILLED_WHITE, MZONE, 1), makeCard(third, MZONE, 2), makeCard(RA_TEN, EXTRA)],
      [],
      (idle, step) => {
        if (step === 0) offered = Boolean(at(idle.spSummonableCards, RA_TEN));
        return undefined;
      },
    );
    check(run, () => undefined);
    return offered;
  };
  assert.equal(offeredWith(BREAKER), true, "3 Spellcasters");
  assert.equal(offeredWith(KOJIKOCY), false, "2 Spellcasters and a Warrior");
});

test("Rilliona: Xyz materials with different Attributes (AddXyzProcedureLevelFree)", () => {
  const script = mustWrite(summonsOnly(readCard(RILLIONA)));
  assert.match(script, /aux\.AddXyzProcedureLevelFree\(c,s\.xyzfilter,s\.xyzcheck,2,2\)/);
  const run = runDuel(
    { [RILLIONA]: script },
    [makeCard(SKILLED_DARK, MZONE), makeCard(SKILLED_WHITE, MZONE, 1), makeCard(RILLIONA, EXTRA)],
    [SelectCardAdvancor({ code: SKILLED_DARK }, { code: SKILLED_WHITE })],
    procedureOnce(RILLIONA),
  );
  check(run, (d) => assert.ok(codesIn(d, MZONE).includes(RILLIONA)));

  let offered = true;
  const same = runDuel(
    { [RILLIONA]: script },
    [makeCard(SKILLED_DARK, MZONE), makeCard(BREAKER, MZONE, 1), makeCard(RILLIONA, EXTRA)],
    [],
    (idle, step) => {
      if (step === 0) offered = Boolean(at(idle.spSummonableCards, RILLIONA));
      return undefined;
    },
  );
  check(same, () => assert.equal(offered, false, "two DARK Spellcasters aren't materials for it"));
});

// ---- Synchro material clauses ----

test("Kewl Tune Loudness War: 2+ Tuners, as 1 Tuner then 1+ more", () => {
  const script = mustWrite(summonsOnly(readCard(KEWL_TUNE)));
  assert.match(script, /aux\.AddSynchroMixProcedure\(c,aux\.Tuner\(nil\),nil,nil,aux\.Tuner\(nil\),1,99\)/);
  const run = runDuel(
    { [KEWL_TUNE]: script },
    [makeCard(STEAM_SYNCHRON, MZONE), makeCard(STEAM_SYNCHRON, MZONE, 1), makeCard(KEWL_TUNE, EXTRA)],
    [SelectCardAdvancor({ code: STEAM_SYNCHRON }, { code: STEAM_SYNCHRON })],
    procedureOnce(KEWL_TUNE),
  );
  check(run, (d) => assert.ok(codesIn(d, MZONE).includes(KEWL_TUNE)));
});

test("Ghoti of the Deep Beyond: 1+ Tuner Fish + 1+ non-Tuners, with 2 Fish Tuners", () => {
  const script = mustWrite(summonsOnly(readCard(GHOTI_DEEP)));
  assert.match(script, /aux\.AddSynchroMixProcedure\(c,aux\.Tuner\(Card\.IsRace,RACE_FISH\),aux\.NonTuner\(nil\),nil,s\.matfilter,0,99\)/);
  const run = runDuel(
    { [GHOTI_DEEP]: script },
    [makeCard(FISHBORG_HARPOONER, MZONE), makeCard(PACES, MZONE, 1), makeCard(KOJIKOCY, MZONE, 2), makeCard(GHOTI_DEEP, EXTRA)],
    [SelectCardAdvancor({ code: FISHBORG_HARPOONER }, { code: KOJIKOCY }, { code: PACES })],
    procedureOnce(GHOTI_DEEP),
  );
  check(run, (d) => {
    assert.ok(codesIn(d, MZONE).includes(GHOTI_DEEP), "Ghoti of the Deep Beyond should be Synchro Summoned");
    assert.deepEqual(codesIn(d, MZONE).filter((c) => c !== GHOTI_DEEP), [], "with all 3 as materials");
  });
});
