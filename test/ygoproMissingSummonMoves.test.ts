// Task 081: Summon moves, extra materials, target zones, and NEGATE_SUMMON,
// verified by compilation, checkScript registration, and live koishipro-core.js duels.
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

function asIgnition(card: CardSchema, move: string, from: EffectSchema["from"] = ["MZONE"]): CardSchema {
  const effects = (card.effects ?? []).filter((e) => JSON.stringify(e.does ?? []).includes(`"move":"${move}"`));
  assert.equal(effects.length, 1);
  const { requires: _requires, event: _event, ...rest } = effects[0];
  return { ...card, effects: [{ ...rest, kind: "IGNITION", speed: 1, from } as EffectSchema] };
}

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, ACTIVATE: 5 };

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
const fieldCards = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);
const codesIn = (d: Duel, location: number, player = 0) => fieldCards(d, location, player).map((c) => c.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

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

const activateOnce = (code: number) => (idle: IdleMsg, step: number) => {
  if (step !== 0) return undefined;
  const card = at(idle.activatableCards, code);
  assert.ok(card, `${code} should be activatable`);
  return idle.prepareResponse(IDLE.ACTIVATE, card);
};

const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Dragon Normal
const LINK_SPIDER = 98978921; // Link-1: 1 Normal Monster

const ALLIED_CODE_TALKER = 39138610;
const DARK_MAGICAL_CURTAIN = 41350417;
const DOMINUS_SPARK = 6325660;
const PUZZLOMINO = 84271823;
const REINZWURM_AMURUSA = 39590415; // Lv 4 Insect Ritual
const REINZWURM_CARCASAS = 2083229; // Lv 4 Insect Ritual
const REINZWURM_CONQUEST = 84788710;
const REINZWURM_LUVIAN = 66589510;
const SOLEMN_STRIKE = 40605147;
const SUMMON_SORCERESS = 61665245;
const TAILS_OF_FAIRY_TAILS = 82119326;
const UNCHAINED_HUNGER = 93898740;
const UNCHAINED_ANGUISH = 93084621; // Link-3 DARK Fiend
const UNCHAINED_RAGE = 67680512; // Link-2 DARK Fiend
const UNCHAINED_ABOMINATION = 29479265; // Link-4 DARK Fiend (2+ monsters, including a Link Monster)
const SPHERE_MODE = 10000080;
const WP_FANCY_BALL = 4993187;
const ZEALANTIS = 45112597;
const PRINCE_OF_FAIRIES = 19144623;
const WEAVER_OF_FAIRY_TAILS = 78021082;
const TELLER_OF_FAIRY_TAILS = 4026187; // 1 LIGHT "Fairy Tail" monster + 1 Spellcaster monster
const FAIRY_TAIL_SNOW = 55623480; // LIGHT "Fairy Tail" monster
const DANMARI_IGNISTER = 66192538; // Main Deck 2300 ATK Cyberse monster

test("target summon-move cards write cleanly and register without ENGINE_ERROR", () => {
  const newlyWritten = [
    ALLIED_CODE_TALKER,
    DARK_MAGICAL_CURTAIN,
    DOMINUS_SPARK,
    PUZZLOMINO,
    REINZWURM_AMURUSA,
    REINZWURM_CARCASAS,
    REINZWURM_CONQUEST,
    REINZWURM_LUVIAN,
    SOLEMN_STRIKE,
    TAILS_OF_FAIRY_TAILS,
    UNCHAINED_HUNGER,
    UNCHAINED_ANGUISH,
    UNCHAINED_RAGE,
    SPHERE_MODE,
    WP_FANCY_BALL,
    ZEALANTIS,
  ];
  for (const code of newlyWritten) {
    const card = readCard(code);
    const script = mustWrite(card);
    const checked = checkScript(library, code, script);
    assert.notEqual(checked.status, "ENGINE_ERROR", `${code} (${card.name}) gave ENGINE_ERROR`);
  }

  // Summon Sorceress has its opponent-zone summon blocker cleared (only unrelated CHOSEN2 temp-effect ref remains)
  const sorc = writeYgopro(readCard(SUMMON_SORCERESS), writerContext);
  assert.ok(
    !sorc.unwritten.some((r) => r.includes("SPECIAL_SUMMON to particular zones")),
    `Summon Sorceress should no longer fail on opponent summon zones: ${sorc.unwritten.join("; ")}`,
  );
});

test("Reinzwurm Conquest Ritual Summons 2 Insect Ritual Monsters by shuffling Insect/Dragon from both GYs", () => {
  const script = mustWrite(readCard(REINZWURM_CONQUEST));
  const { duel, errors } = runDuel(
    { [REINZWURM_CONQUEST]: script },
    [
      makeCard(REINZWURM_CONQUEST, HAND, 0),
      makeCard(REINZWURM_AMURUSA, HAND, 1),
      makeCard(REINZWURM_CARCASAS, HAND, 2),
      makeCard(ALEXANDRITE_DRAGON, GRAVE, 0, 0),
      makeCard(ALEXANDRITE_DRAGON, GRAVE, 0, 1),
    ],
    [
      SelectCardAdvancor(
        { code: REINZWURM_AMURUSA },
        { code: REINZWURM_CARCASAS },
        { code: ALEXANDRITE_DRAGON },
        { code: ALEXANDRITE_DRAGON },
      ),
    ],
    activateOnce(REINZWURM_CONQUEST),
  );
  try {
    assert.deepEqual(errors, []);
    const field = codesIn(duel, MZONE, 0);
    assert.ok(field.includes(REINZWURM_AMURUSA), "Amurusa should be Ritual Summoned");
    assert.ok(field.includes(REINZWURM_CARCASAS), "Carcasas should be Ritual Summoned");
    assert.equal(codesIn(duel, GRAVE, 1).length, 0, "Opponent's GY Dragon should be shuffled into Deck");
  } finally {
    duel.endDuel();
  }
});

test("Reinzwurm Amurusa Ritual Summons using GY extraMaterials shuffled into the Deck", () => {
  const script = mustWrite(asIgnition(readCard(REINZWURM_AMURUSA), "RITUAL_SUMMON", ["GRAVE"]));
  const { duel, errors } = runDuel(
    { [REINZWURM_AMURUSA]: script },
    [
      makeCard(REINZWURM_AMURUSA, GRAVE, 0),
      makeCard(REINZWURM_CARCASAS, HAND, 0),
      makeCard(ALEXANDRITE_DRAGON, GRAVE, 1),
    ],
    [SelectCardAdvancor({ code: REINZWURM_CARCASAS }, { code: ALEXANDRITE_DRAGON })],
    activateOnce(REINZWURM_AMURUSA),
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(codesIn(duel, MZONE, 0).includes(REINZWURM_CARCASAS), "Carcasas should be Ritual Summoned via GY extraMaterials");
    assert.ok(codesIn(duel, DECK, 0).includes(ALEXANDRITE_DRAGON), "GY Dragon should be shuffled into the Deck");
  } finally {
    duel.endDuel();
  }
});

test("Unchained Soul of Anguish Link Summons using only itself and the targeted opponent monster", () => {
  const script = mustWrite(readCard(UNCHAINED_ANGUISH));
  const { duel, errors } = runDuel(
    { [UNCHAINED_ANGUISH]: script },
    [
      makeCard(UNCHAINED_ANGUISH, MZONE, 5, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(UNCHAINED_ABOMINATION, EXTRA, 0, 0),
    ],
    [
      SelectCardAdvancor(
        { code: KOJIKOCY },
        { code: UNCHAINED_ABOMINATION },
        { code: UNCHAINED_ANGUISH },
        { code: KOJIKOCY },
      ),
    ],
    activateOnce(UNCHAINED_ANGUISH),
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(codesIn(duel, MZONE, 0).includes(UNCHAINED_ABOMINATION), "Unchained Abomination should be Link Summoned");
    assert.equal(codesIn(duel, MZONE, 1).length, 0, "Opponent's monster should be used as Link Material");
  } finally {
    duel.endDuel();
  }
});

test("Unchained Hunger targets 2 monsters including an Unchained Soul Link and Link Summons using only them", () => {
  const script = mustWrite(asIgnition(readCard(UNCHAINED_HUNGER), "LINK_SUMMON", ["SZONE"]));
  const { duel, errors } = runDuel(
    { [UNCHAINED_HUNGER]: script },
    [
      makeCard(UNCHAINED_HUNGER, SZONE, 0, 0),
      makeCard(UNCHAINED_ANGUISH, MZONE, 5, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(UNCHAINED_ABOMINATION, EXTRA, 0, 0),
    ],
    [
      SelectCardAdvancor(
        { code: UNCHAINED_ANGUISH },
        { code: KOJIKOCY },
        { code: UNCHAINED_ABOMINATION },
        { code: UNCHAINED_ANGUISH },
        { code: KOJIKOCY },
      ),
    ],
    activateOnce(UNCHAINED_HUNGER),
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(codesIn(duel, MZONE, 0).includes(UNCHAINED_ABOMINATION), "Unchained Abomination should be Link Summoned");
    assert.equal(codesIn(duel, MZONE, 1).length, 0, "Opponent's monster should be used as Link Material");
  } finally {
    duel.endDuel();
  }
});

test("Puzzlomino Link Summon requires 2 monsters with different Levels", () => {
  const script = mustWrite(readCard(PUZZLOMINO));

  // Same Level (4 + 4): cannot Link Summon Puzzlomino
  let sameCanSummon = false;
  const { duel: dSame, errors: eSame } = runDuel(
    { [PUZZLOMINO]: script },
    [makeCard(PUZZLOMINO, EXTRA, 0), makeCard(KOJIKOCY, MZONE, 0), makeCard(ALEXANDRITE_DRAGON, MZONE, 1)],
    [],
    (idle) => {
      sameCanSummon = Boolean(at(idle.spSummonableCards, PUZZLOMINO));
      return undefined;
    },
  );
  try {
    assert.deepEqual(eSame, []);
    assert.equal(sameCanSummon, false, "Two Level 4 monsters cannot Link Summon Puzzlomino");
  } finally {
    dSame.endDuel();
  }

  // Different Levels (4 + 6): can Link Summon Puzzlomino
  let diffCanSummon = false;
  const { duel: dDiff, errors: eDiff } = runDuel(
    { [PUZZLOMINO]: script },
    [makeCard(PUZZLOMINO, EXTRA, 0), makeCard(KOJIKOCY, MZONE, 0), makeCard(SUMMONED_SKULL, MZONE, 1)],
    [],
    (idle) => {
      diffCanSummon = Boolean(at(idle.spSummonableCards, PUZZLOMINO));
      return undefined;
    },
  );
  try {
    assert.deepEqual(eDiff, []);
    assert.equal(diffCanSummon, true, "Level 4 + Level 6 monsters can Link Summon Puzzlomino");
  } finally {
    dDiff.endDuel();
  }
});

test("Allied Code Talker @Ignister Special Summons as many 2300 ATK Cyberse monsters as possible to its linked zones", () => {
  const script = mustWrite(asIgnition(readCard(ALLIED_CODE_TALKER), "SPECIAL_SUMMON", ["MZONE"]));

  const { duel, errors } = runDuel(
    { [ALLIED_CODE_TALKER]: script },
    [
      makeCard(ALLIED_CODE_TALKER, MZONE, 5, 0),
      makeCard(DANMARI_IGNISTER, GRAVE, 0, 0),
      makeCard(DANMARI_IGNISTER, GRAVE, 1, 0),
    ],
    [SelectCardAdvancor({ code: DANMARI_IGNISTER }, { code: DANMARI_IGNISTER })],
    activateOnce(ALLIED_CODE_TALKER),
  );
  try {
    assert.deepEqual(errors, []);
    const mzone = fieldCards(duel, MZONE, 0);
    const summoned = mzone.filter((c) => c.code === DANMARI_IGNISTER);
    assert.equal(summoned.length, 2, "Both 2300 ATK Cyberse monsters should be Special Summoned to linked zones");
    const allied = mzone.find((c) => c.code === ALLIED_CODE_TALKER);
    assert.equal(allied?.attack, 3300, "Allied Code Talker should gain 500 ATK for each (2300 + 1000 = 3300)");
  } finally {
    duel.endDuel();
  }
});

test("Dominus Spark banishes opponent monster then lets opponent Special Summon 1 monster from their hand", () => {
  const ignScript = mustWrite(asIgnition(readCard(DOMINUS_SPARK), "BANISH", ["SZONE"]));
  let yesNoPlayer = -1;
  let selectPlayer = -1;
  const trackOpp: Advancor = (msg) => {
    if ("desc" in msg && "player" in msg && "prepareResponse" in msg && !("cards" in msg) && !("chains" in msg) && !("options" in msg)) {
      const m = msg as unknown as { player: number; prepareResponse(yes: boolean): Uint8Array };
      yesNoPlayer = m.player;
      return m.prepareResponse(true);
    }
    if ("cards" in msg && "player" in msg && "min" in msg && !("chains" in msg)) {
      const m = msg as unknown as { player: number; cards: IdleCard[]; prepareResponse(cards: IdleCard[]): Uint8Array };
      selectPlayer = m.player;
      return m.prepareResponse([m.cards[0]]);
    }
    return undefined;
  };

  const { duel, errors } = runDuel(
    { [DOMINUS_SPARK]: ignScript },
    [
      makeCard(DOMINUS_SPARK, SZONE, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(SUMMONED_SKULL, HAND, 0, 1),
    ],
    [trackOpp],
    activateOnce(DOMINUS_SPARK),
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(yesNoPlayer, 1, "Opponent (player 1) should be asked SelectYesNo");
    assert.equal(selectPlayer, 1, "Opponent (player 1) should pick the monster to Special Summon");
    assert.ok(codesIn(duel, MZONE, 1).includes(SUMMONED_SKULL), "Opponent's hand monster should be Special Summoned");
  } finally {
    duel.endDuel();
  }
});

test("Solemn Strike negates a Special Summon and destroys the monster", () => {
  const script = mustWrite(readCard(SOLEMN_STRIKE));
  let strikeActivated = false;
  const chainStrike: Advancor = (msg) => {
    if (!("chains" in msg)) return undefined;
    const m = msg as unknown as {
      chains: Array<{ code: number }>;
      prepareResponse(opt: { code: number } | null): Uint8Array;
    };
    const found = m.chains.find((c) => c.code === SOLEMN_STRIKE);
    if (found) {
      strikeActivated = true;
      return m.prepareResponse(found);
    }
    return m.prepareResponse(null);
  };

  const { duel, errors } = runDuel(
    { [SOLEMN_STRIKE]: script },
    [
      makeCard(KOJIKOCY, MZONE, 0, 0),
      makeCard(LINK_SPIDER, EXTRA, 0, 0),
      makeCard(SOLEMN_STRIKE, SZONE, 0, 1, POS_FACEDOWN_DEFENSE),
    ],
    [chainStrike, SelectCardAdvancor({})],
    (idle, step) => {
      if (step !== 0) return undefined;
      const spider = at(idle.spSummonableCards, LINK_SPIDER);
      assert.ok(spider, "Link Spider should be Link Summonable");
      return idle.prepareResponse(IDLE.SPSUMMON, spider);
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(strikeActivated, "Solemn Strike should activate on Link Spider's Special Summon");
    assert.equal(codesIn(duel, MZONE, 0).length, 0, "Link Spider's Summon should be negated and destroyed");
    assert.ok(codesIn(duel, GRAVE, 0).includes(LINK_SPIDER), "Negated Link Spider should be destroyed and sent to GY");
  } finally {
    duel.endDuel();
  }
});

test("The Winged Dragon of Ra - Sphere Mode Tributes 3 opponent monsters to Normal Summon to opponent's field", () => {
  const script = mustWrite(readCard(SPHERE_MODE));
  let summoned = false;
  const { duel, errors } = runDuel(
    { [SPHERE_MODE]: script },
    [
      makeCard(SPHERE_MODE, HAND, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(KOJIKOCY, MZONE, 1, 1),
      makeCard(KOJIKOCY, MZONE, 2, 1),
    ],
    [
      (msg) => {
        if ("cards" in msg && "min" in msg && !("chains" in msg)) {
          const m = msg as unknown as { cards: IdleCard[]; min: number; prepareResponse(cards: IdleCard[]): Uint8Array };
          return m.prepareResponse(m.cards.slice(0, m.min));
        }
        return undefined;
      },
    ],
    (idle, step) => {
      if (step !== 0) return undefined;
      const sphere = at(idle.summonableCards, SPHERE_MODE);
      assert.ok(sphere, "Sphere Mode should be Normal Summonable");
      summoned = true;
      return idle.prepareResponse(IDLE.SUMMON, sphere);
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(summoned);
    assert.deepEqual(codesIn(duel, MZONE, 1), [SPHERE_MODE], "Sphere Mode should be Normal Summoned to opponent's field");
  } finally {
    duel.endDuel();
  }
});

test("Tails of the Fairy Tails Fusion Summons using own monster and opponent's Prince of Fairies", () => {
  const script = mustWrite(readCard(TAILS_OF_FAIRY_TAILS));
  // In a real duel, Weaver of Fairy Tails renames an opponent's monster to "Prince of Fairies" (19144623).
  // Give the opponent's Spellcaster (73752131) that name via EFFECT_CHANGE_CODE so it is a real Spellcaster monster.
  const SKILLED_DARK = 73752131;
  const renamedScript = [
    "local s,id=GetID()",
    "function s.initial_effect(c)",
    "\tlocal e1=Effect.CreateEffect(c)",
    "\te1:SetType(EFFECT_TYPE_SINGLE)",
    "\te1:SetProperty(EFFECT_FLAG_SINGLE_RANGE)",
    "\te1:SetRange(LOCATION_MZONE)",
    "\te1:SetCode(EFFECT_CHANGE_CODE)",
    `\te1:SetValue(${PRINCE_OF_FAIRIES})`,
    "\tc:RegisterEffect(e1)",
    "end",
  ].join("\n");
  const { duel, errors } = runDuel(
    {
      [TAILS_OF_FAIRY_TAILS]: script,
      [SKILLED_DARK]: renamedScript,
    },
    [
      makeCard(TAILS_OF_FAIRY_TAILS, SZONE, 0, 0),
      makeCard(FAIRY_TAIL_SNOW, HAND, 0, 0),
      makeCard(SKILLED_DARK, MZONE, 0, 1),
      makeCard(TELLER_OF_FAIRY_TAILS, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: TELLER_OF_FAIRY_TAILS }, { code: FAIRY_TAIL_SNOW }, { code: SKILLED_DARK })],
    activateOnce(TAILS_OF_FAIRY_TAILS),
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(codesIn(duel, MZONE, 0).includes(TELLER_OF_FAIRY_TAILS), "Teller of Fairy Tails should be Fusion Summoned");
    assert.equal(codesIn(duel, MZONE, 1).length, 0, "Opponent's Prince of Fairies should be used as Fusion Material");
  } finally {
    duel.endDuel();
  }
});
