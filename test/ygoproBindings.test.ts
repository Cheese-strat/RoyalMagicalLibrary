// Task 033: Unified Bindings mechanism across cost, target, operation, parts, events, chain links,
// and delayed AUTO effects — live koishipro-core.js duel tests.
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

// Card codes from cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal (1 Tribute)
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal (3000 ATK)
const GIANT_SOLDIER = 13039848; // Lv 3 EARTH Rock Normal
const BLAZING_INPACHI = 5464695; // Lv 4 FIRE Pyro Normal (1850 ATK)
const GHOST_OGRE = 59438930; // Lv 3 LIGHT Psychic Tuner
const BOOK_OF_MOON = 14087893;
const DARK_HOLE = 53129443;
const CARD_TROOPER = 85087012; // Lv 3 EARTH Machine Ignition on field
const STARDUST_DRAGON = 44508094; // Lv 8 Synchro
const BLACK_ROSE_DRAGON = 73580471; // Lv 7 Synchro
const CLEAR_WING = 82044279; // Lv 7 Synchro
const ELFNOTE_LUCINA = 13597785; // FIRE Elfnote monster
const ELFNOTE_FORTUNA = 85976588; // WIND Elfnote monster
const RHAPSODIA = 24092792; // Elfnotes: Rhapsodia of Madness
const FYDRAULIS = 70088809; // Fydraulis Harmonia
const DRISTY = 30109445; // Clown Crew Dristy
const E_TELE = 67723438; // Emergency Teleport
const DRAGITE = 9464441; // Adamancipator Risen - Dragite
const KURENAI = 42945701; // Spiritual Fire Art - Kurenai
const DEFENDER = 2525268; // Defender, the Magical Knight
const ENNEACRAFT_REVERTH = 80015408; // Enneacraft Reverth
const ENNEACRAFT_ATORI = 54842941; // Enneacraft monster
const MAYAKASHI_WINTER = 51225407; // Mayakashi Winter
const HAJUN = 41729254; // Hajun, the Winged Mayakashi (Monster, 0x121)
const DAKKI = 42542842; // Dakki, the Graceful Mayakashi (Monster, 0x121)

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, REPOS: 2, ACTIVATE: 5, TO_EP: 7 };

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
const lp = (d: Duel, player: number) => d.queryFieldInfo().field.players[player].lp;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const yesTo = (...codes: number[]): Advancor => (msg) => {
  const m = msg as unknown as { code?: number; chains?: Array<{ code: number }>; prepareResponse(x: unknown): Uint8Array };
  if ("chains" in msg) {
    const mine = m.chains!.find((c) => codes.includes(c.code));
    return mine ? m.prepareResponse(mine) : undefined;
  }
  if ("desc" in msg && "position" in msg && m.code !== undefined && codes.includes(m.code)) return m.prepareResponse(true);
  return undefined;
};

const option = (index: number): Advancor => (msg) => {
  if (!("options" in msg) || "chains" in msg) return undefined;
  const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
  return m.prepareResponse(m.options[index]);
};

const selectCount = (n: number): Advancor => (msg) => {
  if (!("cards" in msg) || !("min" in msg) || !("max" in msg) || "counterType" in msg) return undefined;
  const m = msg as unknown as { min: number; max: number; cards: unknown[]; prepareResponse(cards: unknown[]): Uint8Array };
  const take = Math.max(m.min, Math.min(m.max, n));
  return m.prepareResponse(m.cards.slice(0, take));
};

const removeCounters: Advancor = (msg) => {
  if (!("counterType" in msg)) return undefined;
  const m = msg as unknown as {
    counterCount: number;
    cards: Array<{ code: number; counterCount: number }>;
    prepareResponse(o: Array<{ card: { code: number }; count: number }>): Uint8Array;
  };
  let left = m.counterCount;
  const picks: Array<{ card: { code: number }; count: number }> = [];
  for (const card of m.cards) {
    if (left <= 0) break;
    const take = Math.min(left, card.counterCount);
    if (take > 0) {
      picks.push({ card: { code: card.code }, count: take });
      left -= take;
    }
  }
  return m.prepareResponse(picks);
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
        if ("yesno" in msg || ("desc" in msg && !("cards" in msg))) {
          return (msg as unknown as { prepareResponse(v: boolean): Uint8Array }).prepareResponse(false);
        }
        return undefined;
      };
      const adv = CombinedAdvancor(idle, ...advancors, selectCount(1), SummonPlaceAdvancor(), fallback, NoEffectAdvancor());
      scriptErrors = [];
      for (const _ of d.advance(adv)) {
        // advance until onIdle returns undefined
      }
      assert.deepEqual(scriptErrors, [], "unexpected Lua ScriptErrors");
    } finally {
      d.endDuel();
    }
  };
  const entries = Object.entries(scripts);
  const nest = (i: number): void => {
    if (i >= entries.length) return exec();
    const [code, lua] = entries[i];
    library.withScript(Number(code), lua, () => nest(i + 1));
  };
  nest(0);
}

test("Tier 1 (single-card cost → target/op): Elfnotes: Rhapsodia of Madness (24092792)", () => {
  const lua = mustWrite(readCard(RHAPSODIA));

  // Positive: send FIRE Lucina from hand as cost, target WIND Fortuna in GY (different original Attribute) -> Special Summoned
  let summoned = false;
  let costSent = false;
  runDuel(
    { [RHAPSODIA]: lua },
    [
      makeCard(RHAPSODIA, SZONE, 0, 0, 0, POS_FACEUP_ATTACK),
      makeCard(ELFNOTE_LUCINA, HAND, 0, 0),
      makeCard(ELFNOTE_FORTUNA, GRAVE, 0, 0),
    ],
    [],
    (idle, step, d) => {
      if (step === 0) {
        const card = idle.activatableCards.find((c) => c.code === RHAPSODIA);
        assert.ok(card, "Rhapsodia should be activatable when GY has an Elfnote with a different original Attribute");
        return idle.prepareResponse(IDLE.ACTIVATE, card);
      }
      summoned = has(d, MZONE, ELFNOTE_FORTUNA, 0);
      costSent = has(d, GRAVE, ELFNOTE_LUCINA, 0);
      return undefined;
    },
  );
  assert.equal(costSent, true, "cost monster (Lucina) should be sent to GY");
  assert.equal(summoned, true, "targeted Elfnote (Fortuna) with different Attribute should be Special Summoned");

  // Negative: only FIRE Lucina in hand AND only FIRE Lucina in GY -> CANNOT activate
  let canActivateSameAttr = false;
  runDuel(
    { [RHAPSODIA]: lua },
    [
      makeCard(RHAPSODIA, SZONE, 0, 0, 0, POS_FACEUP_ATTACK),
      makeCard(ELFNOTE_LUCINA, HAND, 0, 0),
      makeCard(ELFNOTE_LUCINA, GRAVE, 0, 0),
    ],
    [],
    (idle) => {
      canActivateSameAttr = idle.activatableCards.some((c) => c.code === RHAPSODIA);
      return undefined;
    },
  );
  assert.equal(canActivateSameAttr, false, "Rhapsodia must not activate when only same-Attribute Elfnote is in GY");
});

test("Tier 1 (multi-card group cost → op with KeepAlive): Fydraulis Harmonia (70088809)", () => {
  const lua = mustWrite(readCard(FYDRAULIS));
  // Simple stub monster on P0's field with a 0-input Ignition effect to trigger Fydraulis Harmonia
  const triggerStub = [
    "local s,id,o=GetID()",
    "function s.initial_effect(c)",
    "\tlocal e1=Effect.CreateEffect(c)",
    "\te1:SetType(EFFECT_TYPE_IGNITION)",
    "\te1:SetRange(LOCATION_MZONE)",
    "\te1:SetOperation(function() end)",
    "\tc:RegisterEffect(e1)",
    "end",
  ].join("\n");

  // Player 0 activates stub monster on field; Player 1 chains Fydraulis Harmonia revealing itself + 3 Synchros (4 total)
  // Expect: Fydraulis Special Summoned to P1 MZONE AND 1 revealed Synchro sent from P1 Extra Deck to P1 GY
  let fydraulisOnField = false;
  let synchroInGy = false;
  runDuel(
    { [FYDRAULIS]: lua, [CARD_TROOPER]: triggerStub },
    [
      makeCard(CARD_TROOPER, MZONE, 0, 0, 0, POS_FACEUP_ATTACK),
      makeCard(FYDRAULIS, HAND, 0, 1),
      makeCard(STARDUST_DRAGON, EXTRA, 0, 1),
      makeCard(BLACK_ROSE_DRAGON, EXTRA, 1, 1),
      makeCard(CLEAR_WING, EXTRA, 2, 1),
    ],
    [yesTo(FYDRAULIS), selectCount(3)],
    (idle, step, d) => {
      if (step === 0) {
        const stub = idle.activatableCards.find((c) => c.code === CARD_TROOPER);
        assert.ok(stub, "Stub monster Ignition effect should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, stub);
      }
      fydraulisOnField = has(d, MZONE, FYDRAULIS, 1);
      synchroInGy = cardsIn(d, GRAVE, 1).some((c) => c.code !== undefined && [STARDUST_DRAGON, BLACK_ROSE_DRAGON, CLEAR_WING].includes(c.code));
      return undefined;
    },
  );
  assert.equal(fydraulisOnField, true, "Fydraulis Harmonia should Special Summon itself (2+ revealed)");
  assert.equal(synchroInGy, true, "1 revealed Synchro Monster should be sent to GY (4+ revealed)");
});

test("Tier 4 (ALL2 across THEN): Clown Crew Dristy (30109445)", () => {
  const lua = mustWrite(readCard(DRISTY));

  // Tribute Dristy to Tribute Summon Summoned Skull; trigger Dristy mode 2 (shuffle both hands, each draws same number)
  let p0Hand = -1;
  let p1Hand = -1;
  runDuel(
    { [DRISTY]: lua },
    [
      makeCard(DRISTY, MZONE, 0, 0, 0, POS_FACEUP_ATTACK),
      makeCard(SUMMONED_SKULL, HAND, 0, 0),
      makeCard(BLUE_EYES, HAND, 1, 0),
      makeCard(KOJIKOCY, HAND, 2, 0),
      makeCard(BLUE_EYES, HAND, 0, 1),
      makeCard(BLUE_EYES, HAND, 1, 1),
      makeCard(BLUE_EYES, HAND, 2, 1),
    ],
    [yesTo(DRISTY), option(1)], // option(1) selects mode 2 (shuffle hands & draw)
    (idle, step, d) => {
      if (step === 0) {
        const skull = idle.summonableCards.find((c) => c.code === SUMMONED_SKULL);
        assert.ok(skull, "Summoned Skull should be Tribute Summonable using Dristy");
        return idle.prepareResponse(IDLE.SUMMON, skull);
      }
      p0Hand = cardsIn(d, HAND, 0).length;
      p1Hand = cardsIn(d, HAND, 1).length;
      return undefined;
    },
  );
  // P0 had 2 cards left in hand after Tribute Summoning Summoned Skull; P1 had 3 cards in hand
  assert.equal(p0Hand, 2, "P0 should draw 2 cards equal to the 2 cards shuffled from hand");
  assert.equal(p1Hand, 3, "P1 should draw 3 cards equal to the 3 cards shuffled from hand");
});

test("Tier 5 (delayed AUTO + Q2 face-down reset): Emergency Teleport (67723438)", () => {
  const lua = mustWrite(readCard(E_TELE));

  // Part A: Special Summon Ghost Ogre from Deck -> banished during End Phase
  let onFieldBeforeEp = false;
  let banishedAfterEp = false;
  runDuel(
    { [E_TELE]: lua },
    [
      makeCard(E_TELE, HAND, 0, 0),
      makeCard(GHOST_OGRE, DECK, 0, 0),
    ],
    [],
    (idle, step, d) => {
      if (step === 0) {
        const etele = idle.activatableCards.find((c) => c.code === E_TELE);
        assert.ok(etele, "Emergency Teleport should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, etele);
      }
      if (step === 1) {
        onFieldBeforeEp = has(d, MZONE, GHOST_OGRE, 0);
        return idle.prepareResponse(IDLE.TO_EP);
      }
      banishedAfterEp = has(d, REMOVED, GHOST_OGRE, 0);
      return undefined;
    },
  );
  assert.equal(onFieldBeforeEp, true, "Ghost Ogre should be Special Summoned by Emergency Teleport");
  assert.equal(banishedAfterEp, true, "Ghost Ogre should be banished during the End Phase");

  // Part B (Q2): Flip Ghost Ogre face-down with Book of Moon -> NOT banished during End Phase
  let stayedOnField = false;
  let notBanished = false;
  runDuel(
    { [E_TELE]: lua },
    [
      makeCard(E_TELE, HAND, 0, 0),
      makeCard(BOOK_OF_MOON, HAND, 1, 0),
      makeCard(GHOST_OGRE, DECK, 0, 0),
    ],
    [],
    (idle, step, d) => {
      if (step === 0) {
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === E_TELE)!);
      }
      if (step === 1) {
        const bom = idle.activatableCards.find((c) => c.code === BOOK_OF_MOON);
        assert.ok(bom, "Book of Moon should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, bom);
      }
      if (step === 2) {
        return idle.prepareResponse(IDLE.TO_EP);
      }
      stayedOnField = has(d, MZONE, GHOST_OGRE, 0);
      notBanished = !has(d, REMOVED, GHOST_OGRE, 0);
      return undefined;
    },
  );
  assert.equal(stayedOnField, true, "Face-down Ghost Ogre should remain on the field (RESET_EVENT+RESETS_STANDARD)");
  assert.equal(notBanished, true, "Face-down Ghost Ogre must not be banished in the End Phase");
});

test("Tier 4 (DECK_TOP1): Adamancipator Risen - Dragite (9464441)", () => {
  const lua = mustWrite(readCard(DRAGITE));

  let oppoReturned = false;
  const sortOrder: Advancor = (msg) => {
    if ("cards" in msg && !("min" in msg)) {
      // MSG_SORT_CARD: return cards in existing order
      const m = msg as unknown as { cards: unknown[]; prepareResponse(o: number[]): Uint8Array };
      return m.prepareResponse(m.cards.map((_, i) => i));
    }
    return undefined;
  };
  const acceptYes: Advancor = (msg) => {
    if ("yesno" in msg || ("desc" in msg && !("cards" in msg))) {
      return (msg as unknown as { prepareResponse(v: boolean): Uint8Array }).prepareResponse(true);
    }
    return undefined;
  };
  runDuel(
    { [DRAGITE]: lua },
    [
      makeCard(DRAGITE, MZONE, 0, 0, 0, POS_FACEUP_ATTACK),
      // Fill entire P0 Deck with Rock monsters so top 5 are guaranteed Rock even after startDuel shuffle
      ...Array.from({ length: 5 }, (_, i) => makeCard(GIANT_SOLDIER, DECK, i, 0)),
      makeCard(BLUE_EYES, MZONE, 0, 1, 1, POS_FACEUP_ATTACK),
    ],
    [acceptYes, sortOrder],
    (idle, step, d) => {
      if (step === 0) {
        const dragite = idle.activatableCards.find((c) => c.code === DRAGITE);
        assert.ok(dragite, "Dragite should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, dragite);
      }
      oppoReturned = has(d, HAND, BLUE_EYES, 1) && !has(d, MZONE, BLUE_EYES, 1);
      return undefined;
    },
    0,
  );
  assert.equal(oppoReturned, true, "Dragite should bounce opponent's monster using excavated Rock count from DECK_TOP1");
});

test("Tier 1 (cost property remembered per Q2 FAQ cid:6441): Spiritual Fire Art - Kurenai (42945701)", () => {
  const lua = mustWrite(readCard(KURENAI));

  let oppoLp = 8000;
  runDuel(
    { [KURENAI]: lua },
    [
      makeCard(KURENAI, SZONE, 0, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(BLAZING_INPACHI, MZONE, 0, 0, 0, POS_FACEUP_ATTACK),
    ],
    [],
    (idle, step, d) => {
      if (step === 0) {
        const kurenai = idle.activatableCards.find((c) => c.code === KURENAI);
        assert.ok(kurenai, "Kurenai should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, kurenai);
      }
      oppoLp = lp(d, 1);
      return undefined;
    },
  );
  assert.equal(oppoLp, 8000 - 1850, "Kurenai should inflict damage equal to Tributed FIRE monster's original ATK (1850)");
});

test("Tier 3 (REPLACED_CARDS): Defender, the Magical Knight (2525268)", () => {
  const lua = mustWrite(readCard(DEFENDER));

  // Normal Summon Defender (gets 1 Spell Counter), then Dark Hole tries to destroy it -> remove 1 Spell Counter to save it
  let saved = false;
  runDuel(
    { [DEFENDER]: lua },
    [
      makeCard(DEFENDER, HAND, 0, 0),
      makeCard(DARK_HOLE, HAND, 1, 0),
    ],
    [yesTo(DEFENDER), removeCounters],
    (idle, step, d) => {
      if (step === 0) {
        return idle.prepareResponse(IDLE.SUMMON, idle.summonableCards.find((c) => c.code === DEFENDER)!);
      }
      if (step === 1) {
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === DARK_HOLE)!);
      }
      saved = has(d, MZONE, DEFENDER, 0);
      return undefined;
    },
  );
  assert.equal(saved, true, "Defender should remove 1 Spell Counter per REPLACED_CARDS to survive Dark Hole");
});

test("Tier 4 (moved count for TO_DECK + THEN): Enneacraft Reverth (80015408)", () => {
  const lua = mustWrite(readCard(ENNEACRAFT_REVERTH));

  let handCount = -1;
  runDuel(
    { [ENNEACRAFT_REVERTH]: lua },
    [
      makeCard(ENNEACRAFT_REVERTH, HAND, 0, 0),
      makeCard(ENNEACRAFT_ATORI, HAND, 1, 0),
      makeCard(ENNEACRAFT_ATORI, HAND, 2, 0),
    ],
    [selectCount(2)],
    (idle, step, d) => {
      if (step === 0) {
        const rev = idle.activatableCards.find((c) => c.code === ENNEACRAFT_REVERTH);
        assert.ok(rev, "Enneacraft Reverth should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, rev);
      }
      handCount = cardsIn(d, HAND, 0).length;
      return undefined;
    },
  );
  assert.equal(handCount, 2, "Enneacraft Reverth should draw 2 cards after shuffling 2 Enneacraft monsters into Deck");
});

test("Local AFFECTED_CARD in computed value: Mayakashi Winter (51225407)", () => {
  const lua = mustWrite(readCard(MAYAKASHI_WINTER));

  let oppoAtk = -1;
  runDuel(
    { [MAYAKASHI_WINTER]: lua },
    [
      makeCard(MAYAKASHI_WINTER, HAND, 0, 0),
      makeCard(DAKKI, GRAVE, 0, 0),
      makeCard(HAJUN, GRAVE, 1, 0),
      makeCard(BLUE_EYES, MZONE, 0, 1, 1, POS_FACEUP_ATTACK),
    ],
    [],
    (idle, step, d) => {
      if (step === 0) {
        const mw = idle.activatableCards.find((c) => c.code === MAYAKASHI_WINTER);
        assert.ok(mw, "Mayakashi Winter should be activatable from hand");
        return idle.prepareResponse(IDLE.ACTIVATE, mw);
      }
      oppoAtk = cardsIn(d, MZONE, 1)[0]?.attack ?? -1;
      return undefined;
    },
  );
  assert.equal(oppoAtk, 2800, "Blue-Eyes (3000 ATK) should lose 200 ATK for 2 Mayakashi monsters in GY");
});
