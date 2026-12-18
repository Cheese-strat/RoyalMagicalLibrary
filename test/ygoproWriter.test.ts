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
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript } from "../src/check.js";
import type { CardSchema, SummonMethod } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants };

/** A card read from its text, as the pipeline reads it. */
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);
/** A card's script as the writer writes it, which must be written. */
function written(card: CardSchema): string | null {
  const result = writeYgopro(card, context);
  assert.deepEqual(result.unwritten, [], `${card.name}: ${result.unwritten.join("; ")}`);
  return result.script!;
}

const BLUE_EYES = 89631139; // Normal Monster, Level 8
const FLASH_KNIGHT = 17390179; // Normal Pendulum Monster
const BLACK_LUSTER_SOLDIER = 5405694; // Ritual Monster without effects
const RARE_METAL_DRAGON = 25236056; // "Cannot be Normal Summoned or Set.", Level 4, TYPE_SPSUMMON
const GEM_KNIGHT_PEARL = 71594310; // 2 Level 4 monsters
const WIND_PEGASUS = 98506199; // Level 7: 1 Tuner + 1+ non-Tuner monsters
const LANPHORHYNCHUS = 77637979; // Link-2: 2 monsters
const BERSERKER_OF_THE_TENYI = 5402805; // Link-3: 2+ monsters, including a Link Monster
const LINKURIBOH = 41999284; // Link-1
const FUSIONIST = 1641882; // "Petit Angel" + "Mystical Sheep #2"
const ALLVAIN = 3544583; // 2 Normal Monsters
const GEM_KNIGHT_ZIRCONIA = 8692301; // 1 "Gem-Knight" monster + 1 Rock monster
const TUNE_WARRIOR = 74093656; // Normal Tuner, Level 3
const KOJIKOCY = 1184620; // Normal Monster, Level 4, Warrior, 1500 ATK
const INSECT_BARRIER = 23615409; // Continuous Trap: the opponent's Insects can't attack
const PROTO_CYBER_DRAGON = 26439287; // its name becomes "Cyber Dragon" on the field
const WILDHEART = 86188410; // unaffected by Trap effects
const TALAYA = 80190753; // a field effect with a condition, and one the opponent's effects can't destroy
const HARPIES_PET_DRAGON = 52040216; // gains ATK and DEF for each "Harpie Lady" on the field
const LANCEPHORHYNCHUS = 48940337; // Normal Pendulum Monster whose Pendulum Effect gives piercing
const KAISER_SEA_HORSE = 17444133; // 2 Tributes for a LIGHT monster: EFFECT_DOUBLE_TRIBUTE
const DARK_ENERGY = 4614116; // Equip Spell: a Fiend gains 300 ATK and DEF
const JURASSIC_WORLD = 10080320; // Field Spell: Dinosaurs gain 300 ATK and DEF
const HEADLESS_KNIGHT = 5434080; // Normal Monster, Fiend, 1450 ATK
const URABY = 1784619; // Normal Monster, Dinosaur, 1500 ATK

// ---- what the writer writes ----

test("a Normal Monster needs no script, as MyCard's have none", () => {
  assert.equal(written(read(BLUE_EYES)), null);
  assert.equal(checkScript(library, BLUE_EYES, null).status, "MATCHES");
});

test("cards that need only their setup register what MyCard's scripts do", () => {
  for (const code of [FLASH_KNIGHT, GEM_KNIGHT_PEARL, LANPHORHYNCHUS]) {
    const check = checkScript(library, code, written(read(code)));
    assert.equal(check.status, "MATCHES", `${code}: ${check.differences.join("; ")}`);
  }
});

test("Extra Deck procedures are written from the materials", () => {
  assert.match(written(read(GEM_KNIGHT_PEARL))!, /\taux\.AddXyzProcedure\(c,nil,4,2\)\n/);
  assert.match(written(read(WIND_PEGASUS))!, /\taux\.AddSynchroProcedure\(c,nil,aux\.NonTuner\(nil\),1\)\n/);
  // 2+ materials including a Link Monster: no filter, and a group check that one is a Link Monster
  const berserker = written(read(BERSERKER_OF_THE_TENYI))!;
  assert.match(berserker, /\taux\.AddLinkProcedure\(c,nil,2,nil,s\.lcheck\)\n/);
  assert.match(berserker, /function s\.lcheck\(g,lc\)\n\treturn g:IsExists\(Card\.IsLinkType,1,nil,TYPE_LINK\)\nend/);
});

test("a Ritual Monster only gets its revive limit and listed Ritual Spell: the database's TYPE_RITUAL stops a Normal Summon", () => {
  const script = written(read(BLACK_LUSTER_SOLDIER));
  assert.equal(
    script,
    "--Black Luster Soldier\nlocal s,id,o=GetID()\nfunction s.initial_effect(c)\n\tc:EnableReviveLimit()\n\taux.AddCodeList(c,55761792)\nend\n",
  );
  assert.equal(checkScript(library, BLACK_LUSTER_SOLDIER, script).status, "MATCHES");
});

/** A Fusion's summon with what the reader doesn't say yet said. */
function withFusion(code: number, said: Partial<SummonMethod>): CardSchema {
  const card = read(code);
  return { ...card, summons: card.summons!.map((s) => (s.method === "FUSION" ? { ...s, ...said } : s)) };
}

test("a Fusion isn't written while RML doesn't say whether Fusion Substitutes or no materials can be used", () => {
  // RML says it now (a-fusion-summon-can-use-no-materials, task 030): the field left out still stops the card
  assert.equal(read(FUSIONIST).summons![0].withoutMaterials, true);
  const card = withFusion(FUSIONIST, { withoutMaterials: undefined });
  assert.ok(writeYgopro(card, context).unwritten.some((reason) => reason.includes("withoutMaterials")));
  // Without named materials, substitutes isn't needed; with named materials & substitutes omitted, it still stops
  assert.deepEqual(writeYgopro(withFusion(FUSIONIST, { substitutes: undefined, withoutMaterials: true }), context).unwritten, [
    "summons: RML doesn't say whether a Fusion Substitute can replace a named material (substitutes)",
  ]);
  assert.deepEqual(writeYgopro(withFusion(ALLVAIN, { withoutMaterials: true }), context).unwritten, []);
});

test("a Fusion is written as RML says it, false included", () => {
  const fusionist = written(withFusion(FUSIONIST, { substitutes: true, withoutMaterials: true }))!;
  assert.equal(checkScript(library, FUSIONIST, fusionist).status, "MATCHES");
  assert.match(written(withFusion(FUSIONIST, { substitutes: false, withoutMaterials: false }))!, /AddFusionProcCode2\(c,38142739,83464209,false,false\)/);
  for (const code of [ALLVAIN, GEM_KNIGHT_ZIRCONIA]) {
    const check = checkScript(library, code, written(withFusion(code, { withoutMaterials: true })));
    assert.equal(check.status, "MATCHES", `${code}: ${check.differences.join("; ")}`);
  }
});

test("cards whose effects apply register what MyCard's scripts do", () => {
  for (const code of [INSECT_BARRIER, WILDHEART, TALAYA, LANCEPHORHYNCHUS]) {
    const check = checkScript(library, code, written(read(code)));
    assert.equal(check.status, "MATCHES", `${code}: ${check.differences.join("; ")}`);
  }
  // Proto-Cyber Dragon deduplicates aux.AddCodeList(70095154) against aux.EnableChangeCode; MyCard omits AddSetNameMonsterList(4243)
  const protoCheck = checkScript(library, PROTO_CYBER_DRAGON, written(read(PROTO_CYBER_DRAGON)));
  assert.equal(protoCheck.status, "DIFFERS");
  assert.deepEqual(protoCheck.differences, ["setup only in ours: aux.AddSetNameMonsterList(4243)"]);
  // Harpie's Pet Dragon matches EDOPro (s.listed_names={CARD_HARPIE_LADY}); MyCard added AddCodeList(76812113) and omits AddSetNameMonsterList(4196)
  const petCheck = checkScript(library, HARPIES_PET_DRAGON, written(read(HARPIES_PET_DRAGON)));
  assert.equal(petCheck.status, "DIFFERS");
  assert.deepEqual(petCheck.differences, [
    "setup only in ours: aux.AddSetNameMonsterList(4196)",
  ]);
});

test("YGOPro emits aux.AddSetNameMonsterList only for mentioned monsters, not archetype searches", () => {
  const eCall = written(read(213326))!;
  assert.ok(!eCall.includes("AddSetNameMonsterList"), "E - Emergency Call should not list 0x3008 as a mentioned monster archetype");
  assert.equal(checkScript(library, 213326, eCall).status, "MATCHES");

  const roseBud = written(read(25090294))!;
  assert.ok(roseBud.includes("aux.AddSetNameMonsterList(c,0x3008)"), "Rose Bud mentions Elemental HERO monsters so it emits 0x3008");
});

test("an Equip Spell's activation targets what its legality says and equips it; its equip limit has no range", () => {
  const script = written(read(DARK_ENERGY))!;
  assert.match(script, /\tif chkc then return chkc:IsLocation\(LOCATION_MZONE\) and chkc:IsRace\(RACE_FIEND\) and chkc:IsFaceup\(\) end\n/);
  assert.match(script, /\tif c:IsRelateToEffect\(e\) and tc:IsRelateToEffect\(e\) and tc:IsRace\(RACE_FIEND\) and tc:IsFaceup\(\) then\n\t\tDuel\.Equip\(tp,c,tc\)\n/);
  const limit = script.split("c:RegisterEffect").find((e) => e.includes("EFFECT_EQUIP_LIMIT"))!;
  assert.doesNotMatch(limit, /SetRange|SINGLE_RANGE/);
});

test("an EFFECT_ whose value isn't known yet stops the card", () => {
  const synthetic = {
    ...read(KAISER_SEA_HORSE),
    effects: [
      {
        ...read(KAISER_SEA_HORSE).effects![0],
        applies: [{ effect: "UNKNOWN_TEST_EFFECT", to: "THIS_CARD" as const }],
      },
    ],
  };
  const result = writeYgopro(synthetic, context);
  assert.ok(result.unwritten.includes("effects: EFFECT_UNKNOWN_TEST_EFFECT isn't written yet"), result.unwritten.join("; "));
});

test("every constant a written script uses is in constant.lua", () => {
  for (const code of [FLASH_KNIGHT, GEM_KNIGHT_PEARL, WIND_PEGASUS, BERSERKER_OF_THE_TENYI, GEM_KNIGHT_ZIRCONIA, DARK_ENERGY, TALAYA, WILDHEART]) {
    const card = code === GEM_KNIGHT_ZIRCONIA ? withFusion(code, { withoutMaterials: true }) : read(code);
    const script = written(card)!;
    for (const name of script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? [])
      assert.ok(library.constants.has(name), `${code}: ${name}`);
  }
});

// ---- in a duel ----

const HAND = 0x02;
const MZONE = 0x04;
const EXTRA = 0x40;
const DECK = 0x01;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, ACTIVATE: 5 };

/** One of player 0's cards to start the duel with. */
const card = (code: number, location: number, sequence = 0): OcgcoreNewCardParams => ({
  code,
  owner: 0,
  player: 0,
  location,
  sequence,
  position: location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE,
});

/** Where a card is, as the main phase offers it. */
interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
/** What player 0's first main phase offers. */
interface Idle {
  summonableCards: IdleCard[];
  spSummonableCards: IdleCard[];
  msetableCards: IdleCard[];
  activatableCards: (IdleCard & { desc: number })[];
  prepareResponse(type: number, option: IdleCard): Uint8Array;
}

/**
 * A duel of player 0's cards, with our scripts in place of these cards' own, run until player 0's first main phase;
 * then each main phase is given to choose, which returns what to do or nothing to stop. Selections pick the cards
 * given, places the first free zone; the ocgcore errors reported are returned.
 */
/** The script errors ocgcore reports while a duel runs (registration's handler reads the same messages, for its own). */
let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/**
 * A duel of player 0's cards, with our scripts in place of these cards' own, run until player 0's first main phase;
 * then each main phase is given to choose, which returns what to do or nothing to stop. Selections pick the cards
 * given (picks), places the first free zone. The duel is returned with the script errors ocgcore reported.
 */
function duel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  choose: (idle: Idle, turn: number) => Uint8Array | undefined,
  picks: Parameters<typeof SelectCardAdvancor> = [],
) {
  const run = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 1 });
      // Decks to draw from, so neither player loses by drawing from an empty one
      for (const player of [0, 1])
        for (let i = 0; i < 10; i++) d.newCard({ ...card(KOJIKOCY, DECK, i), owner: player, player });
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idles = 0;
      const idle: Advancor = (message) =>
        "spSummonableCards" in message ? choose(message as unknown as Idle, idles++) : undefined;
      const advancor = CombinedAdvancor(idle, SelectCardAdvancor(...picks), SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      return d;
    } catch (error) {
      d.endDuel();
      throw error;
    }
  };
  scriptErrors = [];
  let withScripts = run;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = withScripts;
    withScripts = () => library.withScript(Number(code), text, inner);
  }
  const d = withScripts();
  return { duel: d, errors: scriptErrors };
}

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
/** The ATK of player 0's monster with this code. */
const attackOf = (d: ReturnType<typeof duel>["duel"], code: number) => {
  const field = d.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 | 0x100 });
  return (field.cards ?? []).find((c) => c?.code === code)?.attack;
};
const onField = (d: ReturnType<typeof duel>["duel"], code: number) => {
  const field = d.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0x1 });
  return (field.cards ?? []).some((c) => c?.code === code);
};

test("in a duel, our Xyz procedure Xyz Summons Gem-Knight Pearl with 2 Level 4 monsters", () => {
  const script = written(read(GEM_KNIGHT_PEARL))!;
  let offered = false;
  const { duel: d, errors } = duel(
    { [GEM_KNIGHT_PEARL]: script },
    [card(KOJIKOCY, MZONE, 0), card(KOJIKOCY, MZONE, 1), card(GEM_KNIGHT_PEARL, EXTRA)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const pearl = at(idle.spSummonableCards, GEM_KNIGHT_PEARL);
      offered = !!pearl;
      return pearl && idle.prepareResponse(IDLE.SPSUMMON, pearl);
    },
    [{ code: KOJIKOCY }, { code: KOJIKOCY }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(offered, "Pearl isn't offered as a Special Summon");
    assert.ok(onField(d, GEM_KNIGHT_PEARL), "Pearl isn't on the field");
  } finally {
    d.endDuel();
  }
});

test("in a duel, our Synchro procedure Synchro Summons Wind Pegasus @Ignister with a Level 3 Tuner and a Level 4", () => {
  const script = written(read(WIND_PEGASUS))!;
  let offered = false;
  const { duel: d, errors } = duel(
    { [WIND_PEGASUS]: script },
    [card(TUNE_WARRIOR, MZONE, 0), card(KOJIKOCY, MZONE, 1), card(WIND_PEGASUS, EXTRA)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const pegasus = at(idle.spSummonableCards, WIND_PEGASUS);
      offered = !!pegasus;
      return pegasus && idle.prepareResponse(IDLE.SPSUMMON, pegasus);
    },
    [{ code: TUNE_WARRIOR }, { code: KOJIKOCY }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(offered, "Wind Pegasus @Ignister isn't offered as a Special Summon");
    assert.ok(onField(d, WIND_PEGASUS), "Wind Pegasus @Ignister isn't on the field");
  } finally {
    d.endDuel();
  }
});

test("in a duel, our Link procedure's group check needs a Link Monster among Berserker of the Tenyi's materials", () => {
  const script = written(read(BERSERKER_OF_THE_TENYI))!;
  const offered = (materials: number[]) => {
    let found = false;
    const { duel: d, errors } = duel(
      { [BERSERKER_OF_THE_TENYI]: script },
      [...materials.map((code, i) => card(code, MZONE, i)), card(BERSERKER_OF_THE_TENYI, EXTRA)],
      (idle) => {
        found = !!at(idle.spSummonableCards, BERSERKER_OF_THE_TENYI);
        return undefined;
      },
    );
    d.endDuel();
    assert.deepEqual(errors, []);
    return found;
  };
  // Link-3: 3 monsters that count 1 each, which only a Link Monster among them lets it use
  assert.equal(offered([KOJIKOCY, KOJIKOCY, KOJIKOCY]), false, "offered without a Link Monster");
  // Linkuriboh's own script is MyCard's: only that it is a Link-1 matters here
  assert.equal(offered([LINKURIBOH, KOJIKOCY, KOJIKOCY]), true, "not offered with Linkuriboh and 2 monsters");
});

test("in a duel, our Link procedure Link Summons LANphorhynchus with 2 monsters", () => {
  const script = written(read(LANPHORHYNCHUS))!;
  const { duel: d, errors } = duel(
    { [LANPHORHYNCHUS]: script },
    [card(KOJIKOCY, MZONE, 0), card(TUNE_WARRIOR, MZONE, 1), card(LANPHORHYNCHUS, EXTRA)],
    (idle, turn) => {
      const link = turn === 0 && at(idle.spSummonableCards, LANPHORHYNCHUS);
      return link ? idle.prepareResponse(IDLE.SPSUMMON, link) : undefined;
    },
    [{ code: KOJIKOCY }, { code: TUNE_WARRIOR }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, LANPHORHYNCHUS), "LANphorhynchus isn't on the field");
  } finally {
    d.endDuel();
  }
});

test("in a duel, a Normal Pendulum Monster with our script can be activated as a Pendulum Spell from the hand", () => {
  const script = written(read(FLASH_KNIGHT))!;
  let activatable: { desc: number } | undefined;
  const { duel: d, errors } = duel({ [FLASH_KNIGHT]: script }, [card(FLASH_KNIGHT, HAND)], (idle) => {
    activatable = at(idle.activatableCards, FLASH_KNIGHT) as { desc: number } | undefined;
    return undefined;
  });
  d.endDuel();
  assert.deepEqual(errors, []);
  assert.equal(activatable?.desc, 1160, "not offered as a Pendulum Spell (string 1160)");
});

test("in a duel, a Ritual Monster or Special Summon Monster with our script can't be Normal Summoned or Set", () => {
  const offers = (code: number, script: string) => {
    let offer: { summon: boolean; set: boolean; control: boolean } | undefined;
    // Blue-Eyes, which 2 Tributes can Tribute Summon, shows Tributes are there to use
    const { duel: d, errors } = duel(
      { [code]: script },
      [card(KOJIKOCY, MZONE, 0), card(KOJIKOCY, MZONE, 1), card(code, HAND, 0), card(BLUE_EYES, HAND, 1)],
      (idle) => {
        offer = {
          summon: !!at(idle.summonableCards, code),
          set: !!at(idle.msetableCards, code),
          control: !!at(idle.summonableCards, BLUE_EYES),
        };
        return undefined;
      },
    );
    d.endDuel();
    assert.deepEqual(errors, []);
    return offer;
  };
  assert.deepEqual(offers(BLACK_LUSTER_SOLDIER, written(read(BLACK_LUSTER_SOLDIER))!), { summon: false, set: false, control: true });
  // Rare Metal Dragon's TYPE_SPSUMMON alone stops a Normal Summon or Set in ocgcore even with no script
  const none = "local s,id,o=GetID()\nfunction s.initial_effect(c)\nend\n";
  assert.deepEqual(offers(RARE_METAL_DRAGON, none), { summon: false, set: false, control: true });
});

test("in a duel, our Dark Energy equips a face-up Fiend, which gains 300 ATK, and isn't offered without one", () => {
  const script = written(read(DARK_ENERGY))!;
  const activate = (monster: number) => {
    let offered = false;
    const { duel: d, errors } = duel(
      { [DARK_ENERGY]: script },
      [card(monster, MZONE, 0), card(DARK_ENERGY, HAND)],
      (idle, turn) => {
        const spell = turn === 0 ? at(idle.activatableCards, DARK_ENERGY) : undefined;
        if (turn === 0) offered = !!spell;
        return spell && idle.prepareResponse(IDLE.ACTIVATE, spell);
      },
      [{ code: monster }],
    );
    try {
      assert.deepEqual(errors, []);
      return { offered, attack: attackOf(d, monster) };
    } finally {
      d.endDuel();
    }
  };
  assert.deepEqual(activate(HEADLESS_KNIGHT), { offered: true, attack: 1450 + 300 });
  assert.equal(activate(KOJIKOCY).offered, false, "offered with no Fiend to equip");
});

test("in a duel, our Jurassic World gives Dinosaurs 300 ATK and no other monster", () => {
  const script = written(read(JURASSIC_WORLD))!;
  const { duel: d, errors } = duel(
    { [JURASSIC_WORLD]: script },
    [card(URABY, MZONE, 0), card(KOJIKOCY, MZONE, 1), card(JURASSIC_WORLD, HAND)],
    (idle, turn) => {
      const spell = turn === 0 ? at(idle.activatableCards, JURASSIC_WORLD) : undefined;
      return spell && idle.prepareResponse(IDLE.ACTIVATE, spell);
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(attackOf(d, URABY), 1500 + 300);
    assert.equal(attackOf(d, KOJIKOCY), 1500);
  } finally {
    d.endDuel();
  }
});
