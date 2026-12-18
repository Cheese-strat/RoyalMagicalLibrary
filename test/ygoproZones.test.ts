// Task 043: Special Summons to particular zones (LINKED, LINKED_BY_THIS, EMZONE) and the column, Link Arrow and
// previous-sequence filter states, written by writeYgopro and run in koishipro-core.js duels.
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
import type { CardFilter, CardSchema, Places } from "../src/lib/cardSchema.js";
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
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Dragon Normal
const LINK_SPIDER = 98978921; // Link-1, Bottom arrow: "Special Summon 1 Level 4 or lower Normal Monster from your hand to your zone this card points to"
const BALELYNX = 14812471; // Salamangreat Balelynx, Link-1
const WORLD_LEGACY_SUCCESSION = 99674361; // Normal Spell: to "your zone a Link Monster points to"
const RAYE = 26077387; // Sky Striker Ace - Raye: Tribute this card; Special Summon a "Sky Striker Ace" to the Extra Monster Zone
const KAGARI = 63288573; // Sky Striker Ace - Kagari, Link-1
const ROZE = 37351133; // Sky Striker Ace - Roze: an opponent's monster in the Extra Monster Zone leaves the field
const BASTION = 28904860; // Angelechy Bastion: "target 1 other card in this card's column; banish it"
const PRIMEBANSHEE = 93503294; // Altergeist Primebanshee, Link-3: Bottom, Bottom-Right, Right
const MELUSEEK = 25533642; // Altergeist Meluseek
const MULTIFAKER = 42790071; // Altergeist Multifaker

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { ACTIVATE: 5 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}
interface IdleMsg {
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}
type Duel = ReturnType<typeof library.wrapper.createDuel>;

const makeCard = (code: number, location: number, sequence = 0, player = 0): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: location === MZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE,
});

/** The sequence of each card of a player's in a location: [code, sequence] pairs. */
const placed = (d: Duel, location: number, player = 0): [number, number][] =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).flatMap((c, i) => (c?.code ? [[c.code, i]] : []));
const has = (d: Duel, location: number, code: number, player = 0) => placed(d, location, player).some(([c]) => c === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** Answers yes to every optional effect of these cards, and picks them in a chain. */
const yesTo = (...codes: number[]): Advancor => (msg) => {
  const m = msg as unknown as {
    code?: number;
    chains?: Array<{ code: number }>;
    prepareResponse(x: unknown): Uint8Array;
  };
  if ("chains" in msg) {
    const mine = m.chains!.find((c) => codes.includes(c.code));
    return mine ? m.prepareResponse(mine) : undefined;
  }
  if ("desc" in msg && "position" in msg && m.code !== undefined && codes.includes(m.code)) return m.prepareResponse(true);
  return undefined;
};

/**
 * Runs a duel with the written scripts from player 0's first Main Phase. `activate`: the card whose effect player 0
 * activates in its first idle, if it can (`activated` says whether it could); the duel then stops at the next idle.
 */
function runDuel(scripts: Record<number, string>, cards: OcgcoreNewCardParams[], activate: number, advancors: Advancor[] = []) {
  let activated = false;
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) for (const p of [0, 1]) d.newCard({ ...makeCard(KOJIKOCY, DECK, i, p) });
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        if (step++ > 0) return undefined;
        const card = (msg as unknown as IdleMsg).activatableCards.find((c) => c.code === activate);
        if (!card) return undefined;
        activated = true;
        return (msg as unknown as IdleMsg).prepareResponse(IDLE.ACTIVATE, card);
      };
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
  return { duel, errors: [...scriptErrors], activated };
}

function withDuel(run: ReturnType<typeof runDuel>, check: (d: Duel) => void) {
  try {
    assert.deepEqual(run.errors, []);
    check(run.duel);
  } finally {
    run.duel.endDuel();
  }
}

test("the newly written zone and column cards register without an engine error", () => {
  for (const code of [LINK_SPIDER, WORLD_LEGACY_SUCCESSION, RAYE, ROZE, BASTION, PRIMEBANSHEE, 55393975, 5914858, 54171327, 32061192]) {
    const script = mustWrite(readCard(code));
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code}: ${chk.differences.join("; ")}`);
  }
});

// ---- Special Summons to particular zones ----

test("LINKED_BY_THIS: Link Spider in an Extra Monster Zone Summons to the Main Monster Zone it points to", () => {
  const script = mustWrite(readCard(LINK_SPIDER));
  assert.match(script, /IsCanBeSpecialSummoned\(e,0,tp,false,false,POS_FACEUP,tp,e:GetHandler\(\):GetLinkedZone\(tp\)\)/);
  // Left Extra Monster Zone, Bottom arrow: the zone below it, sequence 1
  const spider = runDuel({ [LINK_SPIDER]: script }, [makeCard(LINK_SPIDER, MZONE, 5), makeCard(KOJIKOCY, HAND)], LINK_SPIDER, [
    SelectCardAdvancor({ code: KOJIKOCY }),
  ]);
  withDuel(spider, (d) => {
    assert.deepEqual(
      placed(d, MZONE).find(([c]) => c === KOJIKOCY),
      [KOJIKOCY, 1],
      "Kojikocy goes to the zone Link Spider points to",
    );
  });
  // In a Main Monster Zone its Bottom arrow points to no Monster Zone: no zone, so it can't be activated
  const nowhere = runDuel({ [LINK_SPIDER]: script }, [makeCard(LINK_SPIDER, MZONE, 0), makeCard(KOJIKOCY, HAND)], LINK_SPIDER);
  withDuel(nowhere, (d) => {
    assert.equal(nowhere.activated, false, "Link Spider pointing to no zone can't activate");
    assert.ok(has(d, HAND, KOJIKOCY));
  });
  // The zone it points to is taken, though others are free: it can't be activated
  const full = runDuel(
    { [LINK_SPIDER]: script },
    [makeCard(LINK_SPIDER, MZONE, 5), makeCard(ALEXANDRITE_DRAGON, MZONE, 1), makeCard(KOJIKOCY, HAND)],
    LINK_SPIDER,
  );
  withDuel(full, () => assert.equal(full.activated, false, "Link Spider whose zone is taken can't activate"));
});

test("LINKED: World Legacy Succession Summons its target to a zone a Link Monster points to", () => {
  const script = mustWrite(readCard(WORLD_LEGACY_SUCCESSION));
  assert.match(script, /Duel\.GetLinkedZone\(tp\)/);
  assert.doesNotMatch(script, /local zone/);
  const run = runDuel(
    { [WORLD_LEGACY_SUCCESSION]: script },
    [makeCard(WORLD_LEGACY_SUCCESSION, HAND), makeCard(LINK_SPIDER, MZONE, 5), makeCard(KOJIKOCY, GRAVE)],
    WORLD_LEGACY_SUCCESSION,
    [SelectCardAdvancor({ code: KOJIKOCY })],
  );
  withDuel(run, (d) => {
    assert.equal(run.activated, true);
    assert.deepEqual(placed(d, MZONE).find(([c]) => c === KOJIKOCY), [KOJIKOCY, 1]);
  });
});

test("EMZONE: Raye Tributes itself and Summons a Sky Striker Ace to an Extra Monster Zone, if one is free for it", () => {
  const script = mustWrite(readCard(RAYE));
  assert.match(script, /GetLocationCountFromEx\(tp,tp,e:GetHandler\(\),c,0x60\)/);
  const run = runDuel({ [RAYE]: script }, [makeCard(RAYE, MZONE, 0), makeCard(KAGARI, EXTRA)], RAYE, [
    SelectCardAdvancor({ code: KAGARI }),
  ]);
  withDuel(run, (d) => {
    assert.equal(run.activated, true);
    assert.ok(has(d, GRAVE, RAYE), "Raye is Tributed");
    const kagari = placed(d, MZONE).find(([c]) => c === KAGARI);
    assert.ok(kagari && kagari[1] >= 5, `Kagari is in an Extra Monster Zone (${kagari})`);
  });
  // Player 0 already uses an Extra Monster Zone, so the other isn't free for them
  const taken = runDuel({ [RAYE]: script }, [makeCard(RAYE, MZONE, 0), makeCard(BALELYNX, MZONE, 5), makeCard(KAGARI, EXTRA)], RAYE);
  withDuel(taken, (d) => {
    assert.equal(taken.activated, false, "no Extra Monster Zone free: Raye can't activate");
    assert.ok(has(d, EXTRA, KAGARI));
  });
});

test("a cost that frees one of the zones: Primebanshee Tributes an Altergeist in a zone it points to", () => {
  const script = mustWrite(readCard(PRIMEBANSHEE));
  assert.match(script, /GetMZoneCount\(tp,c,tp,LOCATION_REASON_TOFIELD,e:GetHandler\(\):GetLinkedZone\(tp\)\)/);
  // Left Extra Monster Zone: Bottom and Bottom-Right point to sequences 1 and 2, both taken
  const freed = runDuel(
    { [PRIMEBANSHEE]: script },
    [
      makeCard(PRIMEBANSHEE, MZONE, 5),
      makeCard(MELUSEEK, MZONE, 1),
      makeCard(KOJIKOCY, MZONE, 2),
      makeCard(MULTIFAKER, DECK, 5),
    ],
    PRIMEBANSHEE,
    [SelectCardAdvancor({ code: MELUSEEK }, { code: MULTIFAKER })],
  );
  withDuel(freed, (d) => {
    assert.equal(freed.activated, true);
    assert.ok(has(d, GRAVE, MELUSEEK), "Meluseek is Tributed");
    assert.deepEqual(placed(d, MZONE).find(([c]) => c === MULTIFAKER), [MULTIFAKER, 1], "Multifaker goes to the zone Meluseek left");
  });
  // The Altergeist it could Tribute is in a zone it doesn't point to: Tributing it frees none of them
  const elsewhere = runDuel(
    { [PRIMEBANSHEE]: script },
    [
      makeCard(PRIMEBANSHEE, MZONE, 5),
      makeCard(KOJIKOCY, MZONE, 1),
      makeCard(ALEXANDRITE_DRAGON, MZONE, 2),
      makeCard(MELUSEEK, MZONE, 3),
      makeCard(MULTIFAKER, DECK, 5),
    ],
    PRIMEBANSHEE,
  );
  withDuel(elsewhere, () => assert.equal(elsewhere.activated, false, "no zone it points to would be free"));
});

// ---- Filter states ----

test("SAME_COLUMN and PREVIOUS_SEQUENCE: Bastion banishes the opponent's monster in its column's Extra Monster Zone, and Roze answers", () => {
  const bastion = mustWrite(readCard(BASTION));
  const roze = mustWrite(readCard(ROZE));
  assert.match(roze, /GetPreviousSequence\(\)>=5/);
  const scripts = { [BASTION]: bastion, [ROZE]: roze };
  // Bastion in column 1. The opponent's sequence 6 Extra Monster Zone is column 1 too; their sequence 5 is column 3
  const inColumn = runDuel(scripts, [makeCard(BASTION, MZONE, 1), makeCard(BALELYNX, MZONE, 6, 1), makeCard(ROZE, GRAVE)], BASTION, [
    yesTo(ROZE),
    SelectCardAdvancor({ code: BALELYNX }),
  ]);
  withDuel(inColumn, (d) => {
    assert.equal(inColumn.activated, true);
    assert.ok(has(d, REMOVED, BALELYNX, 1), "Balelynx is banished");
    assert.ok(has(d, MZONE, ROZE), "Roze is Special Summoned: a monster left the opponent's Extra Monster Zone");
  });
  const otherColumn = runDuel(scripts, [makeCard(BASTION, MZONE, 1), makeCard(BALELYNX, MZONE, 5, 1)], BASTION);
  withDuel(otherColumn, () => assert.equal(otherColumn.activated, false, "nothing in Bastion's column"));
  // A Main Monster Zone in its column: banished, but it wasn't in an Extra Monster Zone
  const mainZone = runDuel(scripts, [makeCard(BASTION, MZONE, 1), makeCard(KOJIKOCY, MZONE, 3, 1), makeCard(ROZE, GRAVE)], BASTION, [
    yesTo(ROZE),
    SelectCardAdvancor({ code: KOJIKOCY }),
  ]);
  withDuel(mainZone, (d) => {
    assert.ok(has(d, REMOVED, KOJIKOCY, 1), "the monster in Bastion's column is banished");
    assert.ok(has(d, GRAVE, ROZE), "Roze stays: no monster left an Extra Monster Zone");
  });
});

/**
 * Bastion's "target 1 other card in this card's column; banish it", with another filter: how a state no written card
 * uses alone is run in a duel. `from`: where it targets, both fields' cards when left out.
 */
function bastionTargeting(card: CardFilter, from?: Places): string {
  const rml = structuredClone(readCard(BASTION));
  const move = rml.effects![0].does![0].moves![0];
  move.card = card;
  if (from) move.from = from;
  return mustWrite(rml);
}

/** Whether the opponent's `code` is banished by Bastion in column 1 (sequence 1) with these cards. */
function banishedByBastion(script: string, cards: OcgcoreNewCardParams[], code: number, player = 1) {
  const run = runDuel({ [BASTION]: script }, [makeCard(BASTION, MZONE, 1), ...cards], BASTION, [SelectCardAdvancor({ code })]);
  let banished = false;
  withDuel(run, (d) => (banished = has(d, REMOVED, code, player)));
  return { activated: run.activated, banished };
}

test("ADJACENT_COLUMN: a monster in a column next to this card's", () => {
  const script = bastionTargeting({ states: ["ADJACENT_COLUMN"] });
  assert.match(script, /math\.abs\(aux\.GetColumn\(c\)-aux\.GetColumn\(e:GetHandler\(\)\)\)==1/);
  // The opponent's sequence 2 is column 2, next to column 1; their sequence 3 is column 1 itself
  assert.deepEqual(banishedByBastion(script, [makeCard(KOJIKOCY, MZONE, 2, 1)], KOJIKOCY), { activated: true, banished: true });
  assert.deepEqual(banishedByBastion(script, [makeCard(KOJIKOCY, MZONE, 3, 1)], KOJIKOCY).activated, false);
});

test("POINTS_TO_THIS: a Link Monster whose arrows point to this card, and no error for a monster with none", () => {
  const script = bastionTargeting({ states: ["POINTS_TO_THIS"] });
  assert.match(script, /c:GetLinkedGroup\(\):IsContains\(e:GetHandler\(\)\)/);
  // The opponent's Balelynx in their sequence 6 Extra Monster Zone (column 1) points down... to their own field: not to Bastion
  assert.equal(banishedByBastion(script, [makeCard(BALELYNX, MZONE, 6, 1), makeCard(KOJIKOCY, MZONE, 0, 1)], BALELYNX).activated, false);
  // Player 0's Link Spider in the left Extra Monster Zone points down to sequence 1: Bastion
  const run = runDuel({ [BASTION]: script }, [makeCard(BASTION, MZONE, 1), makeCard(LINK_SPIDER, MZONE, 5), makeCard(KOJIKOCY, MZONE, 3)], BASTION, [
    SelectCardAdvancor({ code: LINK_SPIDER }),
  ]);
  withDuel(run, (d) => assert.ok(has(d, REMOVED, LINK_SPIDER), "Link Spider points to Bastion"));
});

test("sameColumnAs: an opponent's monster in the same column as a Kojikocy you control", () => {
  const script = bastionTargeting(
    { sameColumnAs: { all: { from: { own: ["MZONE"] }, card: { names: [KOJIKOCY] } } } },
    { opponent: ["MZONE"] },
  );
  // Kojikocy in sequence 3 is column 3, as the opponent's sequence 1 is
  const inColumn = banishedByBastion(script, [makeCard(KOJIKOCY, MZONE, 3), makeCard(ALEXANDRITE_DRAGON, MZONE, 1, 1)], ALEXANDRITE_DRAGON);
  assert.deepEqual(inColumn, { activated: true, banished: true });
  const notInColumn = banishedByBastion(script, [makeCard(KOJIKOCY, MZONE, 3), makeCard(ALEXANDRITE_DRAGON, MZONE, 0, 1)], ALEXANDRITE_DRAGON);
  assert.equal(notInColumn.activated, false);
});

test("adjacentTo: a card in a zone next to this card's, Extra Monster Zone included", () => {
  const script = bastionTargeting({ adjacentTo: { who: "THIS_CARD" } }, { own: ["MZONE"] });
  assert.match(script, /aux\.AdjacentFilter\(c,aux\.GetFieldIndex\(e:GetHandler\(\)\)\)/);
  // Bastion in sequence 1: sequence 2 and the left Extra Monster Zone (above it) are next to it, sequence 3 isn't
  const next = runDuel({ [BASTION]: script }, [makeCard(BASTION, MZONE, 1), makeCard(KOJIKOCY, MZONE, 2)], BASTION, [
    SelectCardAdvancor({ code: KOJIKOCY }),
  ]);
  withDuel(next, (d) => assert.ok(has(d, REMOVED, KOJIKOCY)));
  const above = runDuel({ [BASTION]: script }, [makeCard(BASTION, MZONE, 1), makeCard(LINK_SPIDER, MZONE, 5)], BASTION, [
    SelectCardAdvancor({ code: LINK_SPIDER }),
  ]);
  withDuel(above, (d) => assert.ok(has(d, REMOVED, LINK_SPIDER)));
  const apart = runDuel({ [BASTION]: script }, [makeCard(BASTION, MZONE, 1), makeCard(KOJIKOCY, MZONE, 3)], BASTION);
  withDuel(apart, () => assert.equal(apart.activated, false));
});
