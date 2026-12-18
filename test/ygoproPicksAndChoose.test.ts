// Task 082: pickRequires variants (contains, any, compare, oneOfEach > 2, dynamic count),
// CHOOSE, optional TRIBUTE cost (Rikka), opponent picks (TO_GRAVE / ATTACH), and ALL pick DISCARD,
// written by writeYgopro and verified in koishipro-core.js duels.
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
  return res.script!;
}

const WRITTEN_TARGET_CODES = [
  27519978, // Charmer Quartet in Bloom
  86937530, // Fairy Tail - Luna
  2665273,  // Jormungandr, Generaider Boss of Eternity
  59128241, // King of Beasts, Risen from the Valley of Flames
  65289956, // Like the Diabell
  22011594, // Necromancer of Dragon Magic
  30194529, // Ningirsu the World Chalice Warrior
  39881252, // Play the Diabell
  20508881, // Radiant Typhoon Vision
  38478224, // Reinzwurm Gigalovendra
  69164989, // Rikka Glamour
  81611932, // Rikka Moonlit Waters
  32557233, // Rikka Tranquility
  24010609, // Sky Striker Mecha Modules - Multirole
  34433770, // Sky Striker Special Maneuver - Lemnisgate!
  43266500, // Sun God Domination
  91073013, // Vanquish Soul Caesar Valius
];

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Dragon Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal
const GREAT_ANGUS = 11813953; // Lv 4 FIRE Beast Normal
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal
const SHINING_ANGEL = 95956346; // Lv 4 LIGHT Fairy
const DARK_HOLE = 53129443;
const RAIGEKI = 12580477;
const LIKE_THE_DIABELL = 65289956;
const DIABELLSTAR = 72270339; // Diabellstar the Black Witch ("Diabell" monster)
const NINGIRSU = 30194529;
const CHARMER_QUARTET = 27519978;
const CAESAR_VALIUS = 91073013;
const RIKKA_GLAMOUR = 69164989;
const RIKKA_MOONLIT = 81611932;
const RIKKA_PRIMULA = 8129306; // Lv 4 Plant "Rikka" (Primula the Rikka Fairy)
const RIKKA_MUDAN = 7407724; // Lv 6 Plant "Rikka" (Erica the Rikka Fairy)
const RIKKA_PRINCESS = 132308; // Lv 4 Plant "Rikka" (Rikka Princess)
const LONEFIRE_BLOSSOM = 48686504; // Lv 3 Plant
const JORMUNGANDR = 2665273;
const RADIANT_TYPHOON_VISION = 20508881;
const LEMNISGATE = 34433770;
const RAYE = 26077387; // Sky Striker Ace - Raye
const MOBILIZE_ENGAGE = 63166095; // Sky Striker Mobilize - Engage!
const MULTIROLE = 24010609;
const POT_OF_PROSPERITY = 84211599;
const DEEP_SPACE_CRUISER_IX = 1586457; // Lv 9 Monster (Xyz material for Jormungandr)

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SPSUMMON: 1, REPOS: 2, ACTIVATE: 5, TO_EP: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
interface IdleMsg {
  player: number;
  spSummonableCards: IdleCard[];
  reposableCards: IdleCard[];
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
const count = (d: Duel, location: number, code: number, player = 0) => cardsIn(d, location, player).filter((c) => c.code === code).length;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const answerYesNo = (answer: boolean): Advancor => (msg) => {
  if ("desc" in msg && "player" in msg && !("position" in msg) && !("chains" in msg)) {
    return (msg as unknown as { prepareResponse(b: boolean): Uint8Array }).prepareResponse(answer);
  }
  return undefined;
};

const pickOption = (index: number): Advancor => (msg) => {
  if (!("options" in msg) || "chains" in msg) return undefined;
  const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
  return m.prepareResponse(m.options[index]);
};

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: Duel) => Uint8Array | undefined,
  deck = 10,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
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

const activateOnce = (code: number, activated: { done: boolean } = { done: false }) => (idle: IdleMsg, step: number) => {
  if (step > 0) return undefined;
  const card = idle.activatableCards.find((c) => c.code === code);
  if (!card) return undefined;
  activated.done = true;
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

test("all 17 target cards with no other-task blockers write cleanly and register without engine errors", () => {
  for (const code of WRITTEN_TARGET_CODES) {
    const card = readCard(code);
    const script = mustWrite(card);
    const checked = checkScript(library, code, script);
    assert.notEqual(checked.status, "ENGINE_ERROR", `${code} (${card.name}) gave ENGINE_ERROR: ${checked.differences.join("; ")}`);
  }
  // Pot of Prosperity advances past pickRequires with any (remaining blocker is CANNOT_DRAW reason condition)
  const pot = writeYgopro(readCard(POT_OF_PROSPERITY), writerContext);
  assert.ok(
    !pot.unwritten.some((u) => u.includes("pickRequires")),
    `Pot of Prosperity should no longer be blocked on pickRequires: ${pot.unwritten.join("; ")}`,
  );
});

test("pickRequires with contains: Like the Diabell banishes 3 Spells/Traps from GY including itself and Summons a Diabell monster", () => {
  const script = mustWrite(readCard(LIKE_THE_DIABELL));
  assert.match(script, /sg:IsContains\(e:GetHandler\(\)\)/);

  // With only 2 Spells in GY (itself + 1 other), cannot activate
  const tooFew = { done: false };
  withDuel(
    runDuel(
      { [LIKE_THE_DIABELL]: script },
      [
        makeCard(LIKE_THE_DIABELL, GRAVE, 0, 0),
        makeCard(DARK_HOLE, GRAVE, 1, 0),
        makeCard(DIABELLSTAR, GRAVE, 2, 0),
      ],
      [],
      activateOnce(LIKE_THE_DIABELL, tooFew),
    ),
    () => {
      assert.equal(tooFew.done, false, "should not activate with fewer than 3 Spells/Traps in GY");
    },
  );

  // With 3 Spells in GY (itself + 2 others), banishes all 3 and Special Summons Diabellstar
  const ok = { done: false };
  withDuel(
    runDuel(
      { [LIKE_THE_DIABELL]: script },
      [
        makeCard(LIKE_THE_DIABELL, GRAVE, 0, 0),
        makeCard(DARK_HOLE, GRAVE, 1, 0),
        makeCard(RAIGEKI, GRAVE, 2, 0),
        makeCard(DIABELLSTAR, GRAVE, 3, 0),
      ],
      [SelectCardAdvancor({ code: LIKE_THE_DIABELL }, { code: DARK_HOLE }, { code: RAIGEKI }, { code: DIABELLSTAR })],
      activateOnce(LIKE_THE_DIABELL, ok),
    ),
    (d) => {
      assert.equal(ok.done, true);
      assert.equal(has(d, REMOVED, LIKE_THE_DIABELL, 0), true);
      assert.equal(has(d, REMOVED, DARK_HOLE, 0), true);
      assert.equal(has(d, REMOVED, RAIGEKI, 0), true);
      assert.equal(has(d, MZONE, DIABELLSTAR, 0), true);
    },
  );
});

test("pickRequires with compare (controller split): Ningirsu sends 1 card from each player's field to GY", () => {
  const script = mustWrite(readCard(NINGIRSU));
  assert.match(script, /sg:FilterCount\(/);

  // Without an opponent card on field, cannot activate
  const noOpp = { done: false };
  withDuel(
    runDuel(
      { [NINGIRSU]: script },
      [makeCard(NINGIRSU, MZONE, 0, 0)],
      [],
      activateOnce(NINGIRSU, noOpp),
    ),
    () => {
      assert.equal(noOpp.done, false, "should not activate without an opponent card on field");
    },
  );

  // With 1 own card + 1 opponent card, sends 1 from each field to GY
  const ok = { done: false };
  withDuel(
    runDuel(
      { [NINGIRSU]: script },
      [makeCard(NINGIRSU, MZONE, 0, 0), makeCard(KOJIKOCY, MZONE, 0, 1)],
      [SelectCardAdvancor({ code: NINGIRSU }, { code: KOJIKOCY })],
      activateOnce(NINGIRSU, ok),
    ),
    (d) => {
      assert.equal(ok.done, true);
      assert.equal(has(d, GRAVE, NINGIRSU, 0), true);
      assert.equal(has(d, GRAVE, KOJIKOCY, 1), true);
    },
  );
});

test("pickRequires with any: Charmer Quartet in Bloom targets 2 GY monsters with same Attribute/different Types, not same/same", () => {
  const script = mustWrite(readCard(CHARMER_QUARTET));
  assert.match(script, /aux\.SameValueCheck\(sg,Card\.GetAttribute\)/);
  assert.match(script, /aux\.SameValueCheck\(sg,Card\.GetRace\)/);

  // Two LIGHT Dragons (same Attribute AND same Type): cannot activate
  const sameBoth = { done: false };
  withDuel(
    runDuel(
      { [CHARMER_QUARTET]: script },
      [
        makeCard(CHARMER_QUARTET, MZONE, 0, 0),
        makeCard(ALEXANDRITE_DRAGON, GRAVE, 0, 0),
        makeCard(BLUE_EYES, GRAVE, 1, 0),
      ],
      [],
      activateOnce(CHARMER_QUARTET, sameBoth),
    ),
    () => {
      assert.equal(sameBoth.done, false, "should not activate when GY monsters share both Attribute and Type");
    },
  );

  // LIGHT Dragon + LIGHT Fairy (same Attribute, different Types): Special Summons both
  const ok = { done: false };
  withDuel(
    runDuel(
      { [CHARMER_QUARTET]: script },
      [
        makeCard(CHARMER_QUARTET, MZONE, 0, 0),
        makeCard(ALEXANDRITE_DRAGON, GRAVE, 0, 0),
        makeCard(SHINING_ANGEL, GRAVE, 1, 0),
      ],
      [SelectCardAdvancor({ code: ALEXANDRITE_DRAGON }, { code: SHINING_ANGEL })],
      activateOnce(CHARMER_QUARTET, ok),
    ),
    (d) => {
      assert.equal(ok.done, true);
      assert.equal(has(d, MZONE, ALEXANDRITE_DRAGON, 0), true);
      assert.equal(has(d, MZONE, SHINING_ANGEL, 0), true);
    },
  );
});

test("pickRequires oneOfEach (3 attributes): Vanquish Soul Caesar Valius reveals EARTH, FIRE, DARK to destroy 1 other card", () => {
  const script = mustWrite(readCard(CAESAR_VALIUS));
  assert.match(script, /CheckSubGroupEach\(aux\.CreateChecks\(Card\.IsAttribute,\{ATTRIBUTE_EARTH,ATTRIBUTE_FIRE,ATTRIBUTE_DARK\}\)\)/);

  const ok = { done: false };
  withDuel(
    runDuel(
      { [CAESAR_VALIUS]: script },
      [
        makeCard(CAESAR_VALIUS, MZONE, 0, 0),
        makeCard(KOJIKOCY, HAND, 0, 0),       // EARTH
        makeCard(GREAT_ANGUS, HAND, 1, 0),    // FIRE
        makeCard(SUMMONED_SKULL, HAND, 2, 0), // DARK
        makeCard(BLUE_EYES, MZONE, 0, 1),     // Opponent card to destroy
      ],
      [pickOption(1), SelectCardAdvancor({ code: KOJIKOCY }, { code: GREAT_ANGUS }, { code: SUMMONED_SKULL }, { code: BLUE_EYES })],
      activateOnce(CAESAR_VALIUS, ok),
    ),
    (d) => {
      assert.equal(ok.done, true);
      assert.equal(has(d, GRAVE, BLUE_EYES, 1), true);
    },
  );
});

test("optional TRIBUTE cost: Rikka Glamour searches 1 without Tribute, and searches 2 when Tributing a Plant monster", () => {
  const script = mustWrite(readCard(RIKKA_GLAMOUR));

  // Without a Plant monster on field: still activates and adds 1 Rikka monster
  const noTribute = { done: false };
  withDuel(
    runDuel(
      { [RIKKA_GLAMOUR]: script },
      [
        makeCard(RIKKA_GLAMOUR, HAND, 0, 0),
        makeCard(RIKKA_PRIMULA, DECK, 0, 0),
        makeCard(RIKKA_PRINCESS, DECK, 1, 0),
      ],
      [SelectCardAdvancor({ code: RIKKA_PRIMULA })],
      activateOnce(RIKKA_GLAMOUR, noTribute),
      0,
    ),
    (d) => {
      assert.equal(noTribute.done, true);
      const hand = cardsIn(d, HAND, 0);
      assert.equal(hand.length, 1, "without Tribute, should add exactly 1 Rikka monster");
    },
  );

  // With a Plant monster on field and choosing Yes to Tribute: Tributes it and adds 2 Lv 4 Plants
  const withTribute = { done: false };
  withDuel(
    runDuel(
      { [RIKKA_GLAMOUR]: script },
      [
        makeCard(RIKKA_GLAMOUR, HAND, 0, 0),
        makeCard(LONEFIRE_BLOSSOM, MZONE, 0, 0),
        makeCard(RIKKA_PRIMULA, DECK, 0, 0),
        makeCard(RIKKA_PRINCESS, DECK, 1, 0),
      ],
      [answerYesNo(true), SelectCardAdvancor({ code: LONEFIRE_BLOSSOM }, { code: RIKKA_PRIMULA }, { code: RIKKA_PRINCESS })],
      activateOnce(RIKKA_GLAMOUR, withTribute),
      0,
    ),
    (d) => {
      assert.equal(withTribute.done, true);
      assert.equal(has(d, GRAVE, LONEFIRE_BLOSSOM, 0), true, "Plant monster should be Tributed");
      assert.equal(has(d, HAND, RIKKA_PRIMULA, 0), true);
      assert.equal(has(d, HAND, RIKKA_PRINCESS, 0), true);
    },
  );
});

test("CHOOSE move: Rikka Moonlit Waters picks 2 same-Level different-name Rikka monsters, adds 1 to hand and sends the other to GY", () => {
  const script = mustWrite(readCard(RIKKA_MOONLIT));

  const ok = { done: false };
  withDuel(
    runDuel(
      { [RIKKA_MOONLIT]: script },
      [
        makeCard(RIKKA_MOONLIT, HAND, 0, 0),
        makeCard(RIKKA_PRIMULA, DECK, 0, 0),  // Lv 4 Rikka
        makeCard(RIKKA_PRINCESS, DECK, 1, 0), // Lv 4 Rikka
        makeCard(RIKKA_MUDAN, DECK, 2, 0),    // Lv 6 Rikka (cannot pair with Lv 4)
      ],
      [SelectCardAdvancor({ code: RIKKA_PRIMULA }, { code: RIKKA_PRINCESS }, { code: RIKKA_PRIMULA })],
      activateOnce(RIKKA_MOONLIT, ok),
      0,
    ),
    (d) => {
      assert.equal(ok.done, true);
      const handCodes = cardsIn(d, HAND, 0).map((c) => c.code);
      const gyCodes = cardsIn(d, GRAVE, 0).map((c) => c.code);
      const added = handCodes.filter((c) => c === RIKKA_PRIMULA || c === RIKKA_PRINCESS);
      const sent = gyCodes.filter((c) => c === RIKKA_PRIMULA || c === RIKKA_PRINCESS);
      assert.equal(added.length, 1, "1 of the 2 chosen Rikka monsters should be added to hand");
      assert.equal(sent.length, 1, "the other chosen Rikka monster should be sent to GY");
      assert.notEqual(added[0], sent[0]);
      assert.equal(has(d, DECK, RIKKA_MUDAN, 0), true, "Lv 6 Mudan should remain in Deck");
    },
  );
});

test("ATTACH picked by OPPONENT: Jormungandr lets both players attach 1 card from their own hand/field", () => {
  const script = mustWrite(readCard(JORMUNGANDR));
  assert.match(script, /Duel\.SelectMatchingCard\(1-tp,/);

  const ok = { done: false };
  withDuel(
    runDuel(
      { [JORMUNGANDR]: script },
      [
        makeCard(JORMUNGANDR, EXTRA, 0, 0),
        makeCard(DEEP_SPACE_CRUISER_IX, MZONE, 0, 0),
        makeCard(DEEP_SPACE_CRUISER_IX, MZONE, 1, 0),
      ],
      [SelectCardAdvancor({ code: DEEP_SPACE_CRUISER_IX }, { code: DEEP_SPACE_CRUISER_IX }, { code: DEEP_SPACE_CRUISER_IX }, { code: KOJIKOCY }, { code: KOJIKOCY })],
      (idle, step) => {
        if (step === 0) {
          const xyz = idle.spSummonableCards.find((c) => c.code === JORMUNGANDR);
          return xyz ? idle.prepareResponse(IDLE.SPSUMMON, xyz) : undefined;
        }
        if (step === 1) {
          const card = idle.activatableCards.find((c) => c.code === JORMUNGANDR);
          if (!card) return undefined;
          ok.done = true;
          return idle.prepareResponse(IDLE.ACTIVATE, card);
        }
        return undefined;
      },
      5,
    ),
    (d) => {
      assert.equal(ok.done, true);
      // Started with 2 materials, detached 1 (=1), then both players drew 1 and attached 1 (=3)
      const jorm = cardsIn(d, MZONE, 0).find((c) => c.code === JORMUNGANDR);
      assert.ok(jorm, "Jormungandr should remain on field");
      assert.equal(jorm.overlayCards?.length ?? 0, 3, "both players should have attached 1 card to Jormungandr");
    },
  );
});

test("boundsExpr on ALL pick: Radiant Typhoon Vision mode 1 draws 2 and discards entire hand when holding no Radiant Typhoon or Quick-Play Spell", () => {
  const script = mustWrite(readCard(RADIANT_TYPHOON_VISION));

  const ok = { done: false };
  withDuel(
    runDuel(
      { [RADIANT_TYPHOON_VISION]: script },
      [makeCard(RADIANT_TYPHOON_VISION, HAND, 0, 0), makeCard(BLUE_EYES, HAND, 1, 0)],
      [pickOption(0)],
      activateOnce(RADIANT_TYPHOON_VISION, ok),
      5,
    ),
    (d) => {
      assert.equal(ok.done, true);
      assert.equal(cardsIn(d, HAND, 0).length, 0, "entire hand should be discarded");
      assert.equal(count(d, GRAVE, KOJIKOCY, 0), 2, "the 2 drawn Kojikocys should be in GY");
      assert.equal(has(d, GRAVE, BLUE_EYES, 0), true, "existing Blue-Eyes in hand should also be discarded");
    },
  );
});

test("pickRequires compare (equal group counts) & dynamic count: Lemnisgate shuffles equal Sky Striker monsters/Spells, Multirole emits dynamic SelectSubGroup", () => {
  const lemnisScript = mustWrite(readCard(LEMNISGATE));
  assert.match(lemnisScript, /sg:FilterCount\([^)]+\)==sg:FilterCount\([^)]+\)/);

  const ok = { done: false };
  withDuel(
    runDuel(
      { [LEMNISGATE]: lemnisScript },
      [
        makeCard(LEMNISGATE, HAND, 0, 0),
        makeCard(RAYE, GRAVE, 0, 0),
        makeCard(MOBILIZE_ENGAGE, GRAVE, 1, 0),
      ],
      [SelectCardAdvancor({ code: RAYE }, { code: MOBILIZE_ENGAGE })],
      activateOnce(LEMNISGATE, ok),
      0,
    ),
    (d) => {
      assert.equal(ok.done, true);
      assert.equal(has(d, DECK, RAYE, 0), true, "Raye should be shuffled into Deck");
      assert.equal(has(d, DECK, MOBILIZE_ENGAGE, 0), true, "Engage should be shuffled into Deck");
    },
  );

  const multiroleScript = mustWrite(readCard(MULTIROLE));
  assert.match(multiroleScript, /SelectSubGroup\(tp,s\.gcheck,false,1,Duel\.GetFlagEffect\(tp,id\+o\),tp\)/);
  assert.match(multiroleScript, /aux\.dncheck\(sg\)/);
});
