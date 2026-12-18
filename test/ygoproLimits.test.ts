// Task 036: limits, run in koishipro-core.js duels. checkScript compares only what initial_effect registers, so each
// limit is shown counting (and giving its count back) where it should, in MyCard's scripts where they show what ocgcore
// does, and in ours.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  PlayerViewAdvancor,
  SelectCardAdvancor,
  SummonPlaceAdvancor,
  type Advancor,
  type OcgcoreNewCardParams,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const writerContext = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };

/** Our script for a card, read from its text: it must be written, with constants constant.lua has. */
function ours(code: number): string {
  const res = writeYgopro(konamiReader(library, code, "test", [], library.rulings), writerContext);
  assert.deepEqual(res.unwritten, [], `${code} should be written`);
  for (const name of constantsIn(res.script!)) assert.ok(library.constants.has(name), `${code}: constant.lua has no ${name}`);
  return res.script!;
}

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const HARPIE_LADY = 76812113; // Lv 4 WIND Winged Beast Normal
const SPEEDROID_TAKETOMBORG = 53932291; // "You can only Special Summon "Speedroid Taketomborg(s)" once per turn."
const BLACK_HORN = 50323155; // Counter Trap: negates the Special Summon of exactly 1 monster
const SOLEMN_STRIKE = 40605147; // Counter Trap: negates a Summon or a monster effect's activation
const BOOK_OF_MOON = 14087893; // Quick-Play: change 1 face-up monster to face-down Defense Position
const POT_OF_GREED = 55144522; // Normal Spell: draw 2
const POLYMERIZATION = 24094653;
const GEM_KNIGHT_LAPIS = 99645428; // Normal "Gem-Knight"
const GEM_KNIGHT_GARNET = 91731841; // Normal "Gem-Knight"
const SUMMONED_SKULL = 70781052; // Lv 6 Normal: 1 Tribute
const LINK_SPIDER = 98978921; // Link-1: 1 Normal Monster
const LAPIS_LAZULI = 47611119; // Gem-Knight Lady Lapis Lazuli: ""Gem-Knight Lapis" + 1 "Gem-Knight" monster", "You can only Special Summon "Gem-Knight Lady Lapis Lazuli(s)" once per turn."
const ASCATOR = 71821687; // "You cannot Special Summon monsters from the Extra Deck the turn you activate this effect, except Synchro Monsters."
const WIND_UP_KITTEN = 25716180; // "Once while face-up on the field: You can target 1 monster your opponent controls; return that target to the hand."
const BARONNE_DE_FLEUR = 84815190; // "Once while face-up on the field, when a card or effect is activated (Quick Effect): ... You can only use the previous effect of "Baronne de Fleur" once per turn."
const UNENDING_NIGHTMARE = 69452756; // "You can only activate this effect of "Unending Nightmare" once per Chain."
const DOTSCAPER = 18789533; // "You can only use 1 "Dotscaper" effect per turn, and only once that turn. You can only use each effect of "Dotscaper" once per Duel."
const ARTMAGE_NON_FINITO = 74631897; // "Must be either Fusion Summoned, or Special Summoned (from your Extra Deck) by discarding 1 Spell/Trap and Tributing 1 Level 7 or higher "Artmage" monster from your hand or field. You can only Special Summon "Artmage Non-Finito" once per turn this way, no matter which method you use."
const ARTMAGE_FINMEL = 34541940; // Lv 7 "Artmage"
const ARTMAGE_GRAFLARE = 60946049; // Lv 5 "Artmage"
const MELFFY_HIDE_AND_SEEK = 63644830; // "The first time each Beast monster you control would be destroyed by card effect each turn, it is not destroyed."
const MELFFY_RABBY = 20129614; // Lv 2 Beast Normal (0 ATK)
const PREVENT_RAT = 549481; // Lv 4 Beast Normal (500 ATK)
const ROSE_DIAMOND = 55610199; // Gem-Knight Lady Rose Diamond (2700 ATK): "Once per opponent's turn, the first time a "Gem-Knight" monster(s) you control would be destroyed by card effect, it is not destroyed."
const FISSURE = 66788016; // Normal Spell: destroy 1 face-up monster opponent controls with lowest ATK
const DARK_HOLE = 53129443; // Normal Spell: destroy all monsters on the field
const ARS_MAGNA_PURIFICATION = 62368221; // TCG dropped "each turn" ("the first three times each 'Power Patron' Link Monster you control would be destroyed by battle, it is not destroyed")

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const POS_FACEUP_ATTACK = 0x1;
const EXTRA = 0x40;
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

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === SZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** Picks a card matching the filter whenever player is asked to choose among cards (SelectCardAdvancor answers once). */
const pick =
  (player: number, filter: { code?: number; location?: number; controller?: number; sequence?: number }): Advancor =>
  (msg) =>
    PlayerViewAdvancor(player, SelectCardAdvancor(filter))(msg);

const spy: Advancor = (msg) => {
  if (process.env.DEBUG_LIMITS) console.log(msg.constructor.name, JSON.stringify(msg).slice(0, 300));
  return undefined;
};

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
 * Runs a duel with the written scripts from player 0's first Main Phase: `onIdle` answers each idle of either player in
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
      for (const _ of d.advance(CombinedAdvancor(spy, idle, ...advancors, fallback, SummonPlaceAdvancor(), NoEffectAdvancor())));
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

function withDuel(run: ReturnType<typeof runDuel>, check: (d: Duel) => void) {
  try {
    assert.deepEqual(run.errors, []);
    check(run.duel);
  } finally {
    run.duel.endDuel();
  }
}

// ---- an oath Summon limit ----

// MyCard's script for "You can only Special Summon "Speedroid Taketomborg(s)" once per turn" (c:SetSPSummonOnce): ocgcore
// counts the Summon, but gives the count back when the Summon is negated, so SetSPSummonOnce is an oath limit (Limit.oath).
test("ocgcore gives a SetSPSummonOnce count back when the Summon is negated", () => {
  for (const negate of [false, true]) {
    let secondOffered: boolean | undefined;
    const run = runDuel(
      {},
      [
        makeCard(HARPIE_LADY, MZONE, 0, 0),
        makeCard(SPEEDROID_TAKETOMBORG, HAND, 0, 0),
        makeCard(SPEEDROID_TAKETOMBORG, HAND, 1, 0),
        ...(negate ? [makeCard(BLACK_HORN, SZONE, 0, 1, POS_FACEDOWN_DEFENSE)] : []),
      ],
      [yesTo(BLACK_HORN)],
      (idle, step) => {
        if (step === 0) {
          const t = idle.spSummonableCards.find((c) => c.code === SPEEDROID_TAKETOMBORG);
          assert.ok(t, "Taketomborg's procedure should be offered");
          return idle.prepareResponse(IDLE.SPSUMMON, t);
        }
        secondOffered = idle.spSummonableCards.some((c) => c.code === SPEEDROID_TAKETOMBORG);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      const summoned = cardsIn(d, MZONE, 0).some((c) => c.code === SPEEDROID_TAKETOMBORG);
      assert.equal(summoned, !negate, negate ? "Black Horn negated the Summon" : "the first copy was Summoned");
      assert.equal(secondOffered, negate, negate ? "a negated Summon gives the count back" : "the second copy can't be Special Summoned");
    });
  }
});

// Our "You can only Special Summon "Speedroid Taketomborg(s)" once per turn" (summonLimit, oath): SetSPSummonOnce, the same
// limit as MyCard's, with its count given back when the Summon is negated.
test("our oath summonLimit is SetSPSummonOnce: counted, and given back when the Summon is negated", () => {
  const script = ours(SPEEDROID_TAKETOMBORG);
  assert.match(script, /c:SetSPSummonOnce\(id\)/);
  for (const negate of [false, true]) {
    let secondOffered: boolean | undefined;
    const run = runDuel(
      { [SPEEDROID_TAKETOMBORG]: script },
      [
        makeCard(HARPIE_LADY, MZONE, 0, 0),
        makeCard(SPEEDROID_TAKETOMBORG, HAND, 0, 0),
        makeCard(SPEEDROID_TAKETOMBORG, HAND, 1, 0),
        ...(negate ? [makeCard(BLACK_HORN, SZONE, 0, 1, POS_FACEDOWN_DEFENSE)] : []),
      ],
      [yesTo(BLACK_HORN)],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.SPSUMMON, idle.spSummonableCards.find((c) => c.code === SPEEDROID_TAKETOMBORG));
        secondOffered = idle.spSummonableCards.some((c) => c.code === SPEEDROID_TAKETOMBORG);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).some((c) => c.code === SPEEDROID_TAKETOMBORG), !negate);
      assert.equal(secondOffered, negate, negate ? "a negated Summon gives the count back" : "the second copy can't be Special Summoned");
    });
  }
});

// The same limit counts a Fusion Summon by a card's effect: with materials for a second Gem-Knight Lady Lapis Lazuli left,
// a second Polymerization can't be activated.
test("our SetSPSummonOnce counts a Fusion Summon: no second Gem-Knight Lady Lapis Lazuli that turn", () => {
  const script = ours(LAPIS_LAZULI);
  const offered: boolean[] = [];
  const run = runDuel(
    { [LAPIS_LAZULI]: script },
    [
      makeCard(GEM_KNIGHT_LAPIS, MZONE, 0, 0),
      makeCard(GEM_KNIGHT_GARNET, MZONE, 1, 0),
      makeCard(GEM_KNIGHT_LAPIS, MZONE, 2, 0),
      makeCard(GEM_KNIGHT_GARNET, MZONE, 3, 0),
      makeCard(POLYMERIZATION, HAND, 0, 0),
      makeCard(POLYMERIZATION, HAND, 1, 0),
      makeCard(LAPIS_LAZULI, EXTRA, 0, 0),
      makeCard(LAPIS_LAZULI, EXTRA, 1, 0),
    ],
    [pick(0, { code: LAPIS_LAZULI }), pick(0, { code: GEM_KNIGHT_LAPIS }), pick(0, { code: GEM_KNIGHT_GARNET })],
    (idle, step) => {
      const poly = idle.activatableCards.find((c) => c.code === POLYMERIZATION);
      offered.push(poly !== undefined);
      return step === 0 && poly ? idle.prepareResponse(IDLE.ACTIVATE, poly) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, MZONE, 0).filter((c) => c.code === LAPIS_LAZULI).length, 1, "the first Polymerization Fusion Summoned it");
    assert.equal(cardsIn(d, MZONE, 0).length, 3, "materials for a second one are still on the field");
    assert.deepEqual(offered, [true, false], "the second Polymerization has nothing it can Fusion Summon");
  });
});

// ---- an oath lock ----

// Ascator, Dawnwalker: "You cannot Special Summon monsters from the Extra Deck the turn you activate this effect, except
// Synchro Monsters." The lock is registered with EFFECT_FLAG_OATH as the effect is activated, so negating the activation
// (Solemn Strike) lifts it (ruling activation-turn-locks-are-oaths): Link Spider can be Link Summoned after, and not
// after an activation that resolved.
test("our oath lock applies once the effect is activated, and not when its activation is negated", () => {
  const script = ours(ASCATOR);
  assert.match(script, /SetProperty\(EFFECT_FLAG_OATH\+EFFECT_FLAG_PLAYER_TARGET\)/);
  for (const negate of [false, true]) {
    let spiderOffered: boolean | undefined;
    const run = runDuel(
      { [ASCATOR]: script },
      [
        makeCard(KOJIKOCY, MZONE, 0, 0),
        makeCard(ASCATOR, HAND, 0, 0),
        makeCard(HARPIE_LADY, HAND, 1, 0),
        makeCard(LINK_SPIDER, EXTRA, 0, 0),
        ...(negate ? [makeCard(SOLEMN_STRIKE, SZONE, 0, 1, POS_FACEDOWN_DEFENSE)] : []),
      ],
      [yesTo(SOLEMN_STRIKE), pick(0, { code: HARPIE_LADY, location: HAND })],
      (idle, step) => {
        if (step === 0) {
          assert.ok(idle.spSummonableCards.some((c) => c.code === LINK_SPIDER), "Link Spider can be Link Summoned before");
          return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === ASCATOR));
        }
        spiderOffered = idle.spSummonableCards.some((c) => c.code === LINK_SPIDER);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, GRAVE, 0).some((c) => c.code === HARPIE_LADY), true, "the discard was paid either way");
      assert.equal(cardsIn(d, MZONE, 0).some((c) => c.code === ASCATOR), !negate, negate ? "Solemn Strike negated it" : "it resolved");
      assert.equal(spiderOffered, negate, negate ? "a negated activation lifts the lock" : "the lock applies");
    });
  }
});

// ---- "Once while face-up on the field" ----

// Konami's Q&A 16839: an effect used "once while face-up" can be used again once the card is turned face-down and flipped
// face-up again. Ours keeps the use as a flag on the card (RESETS_STANDARD), as an effect with a second limit must (it has
// one count limit); MyCard's count limit with EFFECT_FLAG_NO_TURN_RESET gives the same results.
function kittenAfterFaceDown(script: string | undefined, bookOfMoon: boolean): boolean | undefined {
  let turn = 0;
  let lastPlayer = -1;
  let flipped = false;
  let used = false;
  let offeredAfter: boolean | undefined;
  // The opponent turns it face-down in response to its use (MyCard's Book of Moon targets it)
  const book: Advancor = (msg) => (used ? yesTo(BOOK_OF_MOON)(msg) : undefined);
  const run = runDuel(
    script ? { [WIND_UP_KITTEN]: script } : {},
    [
      makeCard(WIND_UP_KITTEN, MZONE, 0, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
      makeCard(KOJIKOCY, MZONE, 1, 1),
      ...(bookOfMoon ? [makeCard(BOOK_OF_MOON, SZONE, 0, 1, POS_FACEDOWN_DEFENSE)] : []),
    ],
    [book, pick(0, { code: KOJIKOCY, controller: 1 }), pick(1, { code: WIND_UP_KITTEN })],
    (idle) => {
      if (idle.player !== lastPlayer) [turn, lastPlayer] = [turn + 1, idle.player];
      const kitten = idle.activatableCards.find((c) => c.code === WIND_UP_KITTEN);
      if (turn === 1 && kitten && !used) {
        used = true;
        return idle.prepareResponse(IDLE.ACTIVATE, kitten);
      }
      if (turn === 1) return idle.prepareResponse(IDLE.TO_EP);
      if (turn === 2) return idle.prepareResponse(IDLE.TO_EP);
      // Turn 3: flip it face-up again (after Book of Moon), then see whether its effect is offered
      const faceDown = idle.reposableCards.find((c) => c.code === WIND_UP_KITTEN);
      if (bookOfMoon && !flipped && faceDown) {
        flipped = true;
        return idle.prepareResponse(IDLE.REPOS, faceDown);
      }
      offeredAfter = kitten !== undefined;
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, HAND, 1).length, 1, "the first use returned a monster");
    if (bookOfMoon) assert.ok(flipped, "Book of Moon turned it face-down, and it was flipped up on turn 3");
  });
  return offeredAfter;
}

test("our once while face-up comes back when the card is flipped face-up again, and not with the turn", () => {
  // MyCard's (SetCountLimit(1) with EFFECT_FLAG_NO_TURN_RESET) does the same
  assert.equal(kittenAfterFaceDown(undefined, false), false, "MyCard's: a later turn doesn't give it back");
  assert.equal(kittenAfterFaceDown(undefined, true), true, "MyCard's: flipped face-up again, it can be used again");
  const script = ours(WIND_UP_KITTEN);
  assert.match(script, /e:GetHandler\(\):RegisterFlagEffect\(id,RESET_EVENT\+RESETS_STANDARD,0,1\)/);
  assert.equal(kittenAfterFaceDown(script, false), false, "a later turn doesn't give it back");
  assert.equal(kittenAfterFaceDown(script, true), true, "turned face-down and flipped face-up again, it can be used again");
});

// ---- a second limit (alsoLimit) ----

// Baronne de Fleur: "Once while face-up on the field" (a flag on this copy) and "only use the previous effect of "Baronne
// de Fleur" once per turn" (SetCountLimit(1,id)). After copy A negates a Pot of Greed, neither copy can negate another
// that turn; on its controller's next turn, copy B can and copy A still can't.
test("our second limit holds as well: Baronne de Fleur once while face-up, and once per turn by name", () => {
  const script = ours(BARONNE_DE_FLEUR);
  assert.match(script, /SetCountLimit\(1,id\)/);
  let turn = 0;
  let lastPlayer = -1;
  let pending = false;
  const offered: string[][] = [];
  const baronnes: Advancor = (msg) => {
    if (!("chains" in msg) || !pending) return undefined;
    const m = msg as unknown as { player: number; chains: Array<{ code: number; sequence: number }>; prepareResponse(x: unknown): Uint8Array };
    if (m.player !== 0) return undefined;
    pending = false;
    const mine = m.chains.filter((c) => c.code === BARONNE_DE_FLEUR);
    offered.push(mine.map((c) => (c.sequence === 0 ? "A" : "B")));
    const a = mine.find((c) => c.sequence === 0);
    return turn === 1 && a ? m.prepareResponse(a) : m.prepareResponse(null);
  };
  const run = runDuel(
    { [BARONNE_DE_FLEUR]: script },
    [
      makeCard(BARONNE_DE_FLEUR, MZONE, 0, 0),
      makeCard(BARONNE_DE_FLEUR, MZONE, 1, 0),
      ...[0, 1, 2].map((i) => makeCard(POT_OF_GREED, HAND, i, 0)),
    ],
    [baronnes],
    (idle) => {
      if (idle.player !== lastPlayer) [turn, lastPlayer] = [turn + 1, idle.player];
      const pot = idle.activatableCards.find((c) => c.code === POT_OF_GREED);
      if (turn === 1 && offered.length < 2 && pot) {
        pending = true;
        return idle.prepareResponse(IDLE.ACTIVATE, pot);
      }
      if (turn < 3) return idle.prepareResponse(IDLE.TO_EP);
      if (offered.length < 3 && pot) {
        pending = true;
        return idle.prepareResponse(IDLE.ACTIVATE, pot);
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, GRAVE, 0).filter((c) => c.code === POT_OF_GREED).length, 3);
    // A chain prompt that offers nothing of Baronne's may not come at all
    while (offered.length < 3) offered.splice(1, 0, []);
    assert.deepEqual(offered, [["A", "B"], [], ["B"]]);
  });
});

// ---- once per chain, by name ----

// Unending Nightmare: SetCountLimit(1,id+EFFECT_COUNT_CODE_OATH+EFFECT_COUNT_CODE_CHAIN), as MyCard's script has it (but
// for the oath): after one of its controller's copies is activated, its other copies aren't offered in that chain, while
// the opponent's are; in the next chain they are again.
test("our once per chain by name holds for every copy of its player, until the chain ends", () => {
  const script = ours(UNENDING_NIGHTMARE);
  assert.match(script, /SetCountLimit\(1,id\+EFFECT_COUNT_CODE_OATH\+EFFECT_COUNT_CODE_CHAIN\)/);
  let activated = 0;
  const prompts: string[] = [];
  const chains: Advancor = (msg) => {
    if (!("chains" in msg) || !activated) return undefined;
    const m = msg as unknown as { player: number; chains: Array<{ code: number }>; prepareResponse(x: unknown): Uint8Array };
    prompts.push(`p${m.player}:${m.chains.filter((c) => c.code === UNENDING_NIGHTMARE).length}`);
    return m.prepareResponse(null);
  };
  const run = runDuel(
    { [UNENDING_NIGHTMARE]: script },
    [
      ...[0, 1, 2].map((i) => makeCard(UNENDING_NIGHTMARE, SZONE, i, 0)),
      ...[0, 1].map((i) => makeCard(UNENDING_NIGHTMARE, SZONE, i, 1)),
    ],
    [chains, pick(0, { code: UNENDING_NIGHTMARE, controller: 1 })],
    (idle) => {
      const un = idle.activatableCards.filter((c) => c.code === UNENDING_NIGHTMARE);
      if (activated === 0) {
        activated++;
        assert.equal(un.length, 3);
        return idle.prepareResponse(IDLE.ACTIVATE, un[0]);
      }
      prompts.push(`idle:${un.length}`);
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, SZONE, 1).length, 1, "it destroyed one of the opponent's");
    // The opponent may chain theirs; its controller can't chain another copy; after the chain, all 3 again (the one activated stays face-up)
    assert.deepEqual(prompts.filter((p) => p !== "p0:3"), ["p1:2", "p0:0", "p1:1", "idle:3"].filter((p) => p !== "p0:3"));
  });
});

// Dotscaper: "1 Dotscaper effect per turn" (SetCountLimit(1,id)) and "each effect once per Duel" (a player flag, never
// reset, counted in its cost). Tributed on turn 1, it Special Summons itself; Tributed again on turn 3, its GY effect
// isn't offered.
test("our second limit kept as a player flag: Dotscaper's GY effect once per Duel", () => {
  const script = ours(DOTSCAPER);
  assert.match(script, /Duel\.RegisterFlagEffect\(tp,id\+o,0,0,1\)/);
  let turn = 0;
  let lastPlayer = -1;
  const triggered: number[] = [];
  const dotscaper: Advancor = (msg) => {
    const m = msg as unknown as { code?: number; chains?: Array<{ code: number }>; prepareResponse(x: unknown): Uint8Array };
    if ("chains" in msg) {
      const mine = m.chains!.find((c) => c.code === DOTSCAPER);
      if (mine) triggered.push(turn);
      return mine ? m.prepareResponse(mine) : undefined;
    }
    if ("desc" in msg && "position" in msg && m.code === DOTSCAPER) {
      triggered.push(turn);
      return m.prepareResponse(true);
    }
    return undefined;
  };
  const summoned = new Set<number>();
  const run = runDuel(
    { [DOTSCAPER]: script },
    [makeCard(DOTSCAPER, MZONE, 0, 0), makeCard(SUMMONED_SKULL, HAND, 0, 0), makeCard(SUMMONED_SKULL, HAND, 1, 0)],
    [dotscaper, pick(0, { code: DOTSCAPER })],
    (idle) => {
      if (idle.player !== lastPlayer) [turn, lastPlayer] = [turn + 1, idle.player];
      const skull = idle.summonableCards.find((c) => c.code === SUMMONED_SKULL);
      if ((turn === 1 || turn === 3) && !summoned.has(turn) && skull) {
        summoned.add(turn);
        return idle.prepareResponse(IDLE.SUMMON, skull);
      }
      return turn < 3 ? idle.prepareResponse(IDLE.TO_EP) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.deepEqual([...summoned], [1, 3], "Summoned Skull was Tribute Summoned with Dotscaper on turns 1 and 3");
    assert.deepEqual(triggered, [1], "its GY effect on turn 1 only");
    assert.equal(cardsIn(d, GRAVE, 0).some((c) => c.code === DOTSCAPER), true, "it stays in the GY on turn 3");
  });
});

// ---- Artmage Non-Finito: Fusion + multi-cost PROCEDURE shared summonLimit (flag idiom) ----

test("Artmage Non-Finito (multi-cost PROCEDURE + flag idiom): procedure, negation, and Fusion share one limit", () => {
  const script = ours(ARTMAGE_NON_FINITO);
  assert.doesNotMatch(script, /SetSPSummonOnce/);
  assert.match(script, /SetCode\(EVENT_SPSUMMON_SUCCESS\)/);
  assert.match(script, /c:IsSummonType\(SUMMON_TYPE_FUSION\) or c:GetFlagEffect\(id\)>0/);
  assert.match(script, /st&SUMMON_TYPE_FUSION==SUMMON_TYPE_FUSION and Duel\.GetFlagEffect\(sp,id\)==0/);
  assert.match(script, /Duel\.GetFlagEffect\(tp,id\)==0/);
  assert.match(script, /RegisterFlagEffect\(id,RESET_EVENT\+RESETS_STANDARD-RESET_TOFIELD\+RESET_PHASE\+PHASE_END,0,1\)/);

  // 1. Procedure Summon (discarding Spell/Trap and Tributing Lv 7 Artmage from HAND) blocks a 2nd procedure and Polymerization
  {
    let secondProcOffered: boolean | undefined;
    let polyOffered: boolean | undefined;
    const run = runDuel(
      { [ARTMAGE_NON_FINITO]: script },
      [
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 0, 0),
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 1, 0),
        makeCard(ARTMAGE_FINMEL, HAND, 0, 0),
        makeCard(ARTMAGE_FINMEL, HAND, 1, 0),
        makeCard(POT_OF_GREED, HAND, 2, 0),
        makeCard(POT_OF_GREED, HAND, 3, 0),
        makeCard(POLYMERIZATION, HAND, 4, 0),
        makeCard(ARTMAGE_GRAFLARE, HAND, 5, 0),
        makeCard(ARTMAGE_GRAFLARE, HAND, 6, 0),
      ],
      [pick(0, { code: POT_OF_GREED }), pick(0, { code: ARTMAGE_FINMEL })],
      (idle, step) => {
        if (step === 0) {
          const proc = idle.spSummonableCards.find((c) => c.code === ARTMAGE_NON_FINITO);
          assert.ok(proc, "Non-Finito's procedure should be offered");
          return idle.prepareResponse(IDLE.SPSUMMON, proc);
        }
        secondProcOffered = idle.spSummonableCards.some((c) => c.code === ARTMAGE_NON_FINITO);
        polyOffered = idle.activatableCards.some((c) => c.code === POLYMERIZATION);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).filter((c) => c.code === ARTMAGE_NON_FINITO).length, 1);
      assert.equal(cardsIn(d, GRAVE, 0).some((c) => c.code === POT_OF_GREED), true, "Spell cost was discarded");
      assert.equal(cardsIn(d, GRAVE, 0).some((c) => c.code === ARTMAGE_FINMEL), true, "Artmage monster was Tributed from hand");
      assert.equal(secondProcOffered, false, "second copy cannot be Special Summoned by procedure");
      assert.equal(polyOffered, false, "Polymerization has no legal Fusion target after procedure Summon");
    });
  }

  // 2. Negated procedure Summon (Black Horn of Heaven, Tributing from MZONE) gives the count back
  {
    let secondProcOffered: boolean | undefined;
    const run = runDuel(
      { [ARTMAGE_NON_FINITO]: script },
      [
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 0, 0),
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 1, 0),
        makeCard(ARTMAGE_FINMEL, MZONE, 0, 0),
        makeCard(ARTMAGE_FINMEL, HAND, 0, 0),
        makeCard(POT_OF_GREED, HAND, 1, 0),
        makeCard(POT_OF_GREED, HAND, 2, 0),
        makeCard(BLACK_HORN, SZONE, 0, 1, POS_FACEDOWN_DEFENSE),
      ],
      [yesTo(BLACK_HORN), pick(0, { code: POT_OF_GREED }), pick(0, { code: ARTMAGE_FINMEL })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.SPSUMMON, idle.spSummonableCards.find((c) => c.code === ARTMAGE_NON_FINITO));
        secondProcOffered = idle.spSummonableCards.some((c) => c.code === ARTMAGE_NON_FINITO);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).some((c) => c.code === ARTMAGE_NON_FINITO), false, "Black Horn negated the Summon");
      assert.equal(secondProcOffered, true, "negated procedure Summon leaves flag unset so 2nd copy is offered");
    });
  }

  // 3. Fusion Summon via Polymerization blocks the procedure Summon that turn
  {
    let procOfferedAfterFusion: boolean | undefined;
    const run = runDuel(
      { [ARTMAGE_NON_FINITO]: script },
      [
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 0, 0),
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 1, 0),
        makeCard(ARTMAGE_GRAFLARE, HAND, 0, 0),
        makeCard(ARTMAGE_GRAFLARE, HAND, 1, 0),
        makeCard(POLYMERIZATION, HAND, 2, 0),
        makeCard(ARTMAGE_FINMEL, HAND, 3, 0),
        makeCard(POT_OF_GREED, HAND, 4, 0),
      ],
      [pick(0, { code: ARTMAGE_NON_FINITO }), pick(0, { code: ARTMAGE_GRAFLARE })],
      (idle, step) => {
        if (step === 0) {
          assert.ok(idle.spSummonableCards.some((c) => c.code === ARTMAGE_NON_FINITO));
          return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === POLYMERIZATION));
        }
        procOfferedAfterFusion = idle.spSummonableCards.some((c) => c.code === ARTMAGE_NON_FINITO);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).filter((c) => c.code === ARTMAGE_NON_FINITO).length, 1);
      assert.equal(procOfferedAfterFusion, false, "Fusion Summon sets the shared flag so procedure is blocked");
    });
  }
});

// Konami QA#24376 vs QA#7100: a Spell that Special Summons from the Extra Deck ignoring Summoning conditions neither
// consumes nor is blocked by Artmage Non-Finito's flag idiom, whereas SetSPSummonOnce (Lapis Lazuli) blocks it.
test("QA#24376 vs QA#7100: ignoring Summoning conditions bypasses Non-Finito's flag idiom, not SetSPSummonOnce", () => {
  const ignoreConditionsSpell = [
    "local s,id,o=GetID()",
    "function s.initial_effect(c)",
    "\tlocal e1=Effect.CreateEffect(c)",
    "\te1:SetCategory(CATEGORY_SPECIAL_SUMMON)",
    "\te1:SetType(EFFECT_TYPE_ACTIVATE)",
    "\te1:SetCode(EVENT_FREE_CHAIN)",
    "\te1:SetTarget(s.tg)",
    "\te1:SetOperation(s.op)",
    "\tc:RegisterEffect(e1)",
    "end",
    "function s.f(c,e,tp)",
    "\treturn c:IsType(TYPE_FUSION) and c:IsCanBeSpecialSummoned(e,0,tp,true,false) and Duel.GetLocationCountFromEx(tp,tp,nil,c)>0",
    "end",
    "function s.tg(e,tp,eg,ep,ev,re,r,rp,chk)",
    "\tif chk==0 then return Duel.IsExistingMatchingCard(s.f,tp,LOCATION_EXTRA,0,1,nil,e,tp) end",
    "\tDuel.SetOperationInfo(0,CATEGORY_SPECIAL_SUMMON,nil,1,tp,LOCATION_EXTRA)",
    "end",
    "function s.op(e,tp,eg,ep,ev,re,r,rp)",
    "\tlocal g=Duel.SelectMatchingCard(tp,s.f,tp,LOCATION_EXTRA,0,1,1,nil,e,tp)",
    "\tif #g>0 then Duel.SpecialSummon(g,0,tp,tp,true,false,POS_FACEUP) end",
    "end",
  ].join("\n");

  const nonFinito = ours(ARTMAGE_NON_FINITO);
  const lapisLazuli = ours(LAPIS_LAZULI);

  // A. Non-Finito Fusion Summoned -> ignore-conditions Spell still Special Summons a 2nd copy
  {
    const run = runDuel(
      { [ARTMAGE_NON_FINITO]: nonFinito, [POT_OF_GREED]: ignoreConditionsSpell },
      [
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 0, 0),
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 1, 0),
        makeCard(ARTMAGE_GRAFLARE, HAND, 0, 0),
        makeCard(ARTMAGE_GRAFLARE, HAND, 1, 0),
        makeCard(POLYMERIZATION, HAND, 2, 0),
        makeCard(POT_OF_GREED, HAND, 3, 0),
      ],
      [pick(0, { code: ARTMAGE_NON_FINITO }), pick(0, { code: ARTMAGE_GRAFLARE })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === POLYMERIZATION));
        if (step === 1) {
          const spell = idle.activatableCards.find((c) => c.code === POT_OF_GREED);
          assert.ok(spell, "ignore-conditions Spell should still be activatable after Fusion Summon");
          return idle.prepareResponse(IDLE.ACTIVATE, spell);
        }
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).filter((c) => c.code === ARTMAGE_NON_FINITO).length, 2);
    });
  }

  // B. Non-Finito Special Summoned ignoring conditions -> 2nd copy can still be Summoned by procedure
  {
    const run = runDuel(
      { [ARTMAGE_NON_FINITO]: nonFinito, [POT_OF_GREED]: ignoreConditionsSpell },
      [
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 0, 0),
        makeCard(ARTMAGE_NON_FINITO, EXTRA, 1, 0),
        makeCard(POT_OF_GREED, HAND, 0, 0),
        makeCard(FISSURE, HAND, 1, 0),
        makeCard(ARTMAGE_FINMEL, HAND, 2, 0),
      ],
      [pick(0, { code: ARTMAGE_NON_FINITO, location: EXTRA }), pick(0, { code: FISSURE }), pick(0, { code: ARTMAGE_FINMEL })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === POT_OF_GREED));
        if (step === 1) {
          const proc = idle.spSummonableCards.find((c) => c.code === ARTMAGE_NON_FINITO);
          assert.ok(proc, "procedure should still be offered after ignore-conditions Special Summon");
          return idle.prepareResponse(IDLE.SPSUMMON, proc);
        }
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).filter((c) => c.code === ARTMAGE_NON_FINITO).length, 2);
    });
  }

  // C. SetSPSummonOnce (Gem-Knight Lady Lapis Lazuli): Fusion Summoned -> ignore-conditions Spell cannot be activated
  {
    let ignoreOfferedAfterFusion: boolean | undefined;
    const run = runDuel(
      { [LAPIS_LAZULI]: lapisLazuli, [POT_OF_GREED]: ignoreConditionsSpell },
      [
        makeCard(GEM_KNIGHT_LAPIS, MZONE, 0, 0),
        makeCard(GEM_KNIGHT_GARNET, MZONE, 1, 0),
        makeCard(POLYMERIZATION, HAND, 0, 0),
        makeCard(POT_OF_GREED, HAND, 1, 0),
        makeCard(LAPIS_LAZULI, EXTRA, 0, 0),
        makeCard(LAPIS_LAZULI, EXTRA, 1, 0),
      ],
      [pick(0, { code: LAPIS_LAZULI }), pick(0, { code: GEM_KNIGHT_LAPIS }), pick(0, { code: GEM_KNIGHT_GARNET })],
      (idle, step) => {
        if (step === 0) return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === POLYMERIZATION));
        ignoreOfferedAfterFusion = idle.activatableCards.some((c) => c.code === POT_OF_GREED);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(cardsIn(d, MZONE, 0).filter((c) => c.code === LAPIS_LAZULI).length, 1);
      assert.equal(ignoreOfferedAfterFusion, false, "SetSPSummonOnce blocks even ignore-conditions Special Summon");
    });
  }
});

// ---- EFFECT_INDESTRUCTABLE_COUNT: per-card field count vs shared count ----

test("field INDESTRUCTABLE_COUNT without effect.limit counts per monster, whereas with effect.limit it shares one count", () => {
  // 1. Melffy Hide-and-Seek (no effect.limit): no SetCountLimit, value returns 1/0 per monster each turn
  const melffy = ours(MELFFY_HIDE_AND_SEEK);
  assert.doesNotMatch(melffy, /SetCountLimit\(1\)/);
  assert.match(melffy, /if r&REASON_EFFECT~=0 then return 1 else return 0 end/);
  const countsAfterMelffy: number[] = [];
  {
    const run = runDuel(
      { [MELFFY_HIDE_AND_SEEK]: melffy },
      [
        makeCard(MELFFY_HIDE_AND_SEEK, SZONE, 0, 0),
        makeCard(MELFFY_RABBY, MZONE, 0, 0),
        makeCard(PREVENT_RAT, MZONE, 1, 0),
        makeCard(FISSURE, HAND, 0, 1),
        makeCard(DARK_HOLE, HAND, 1, 1),
        makeCard(DARK_HOLE, HAND, 2, 1),
      ],
      [],
      (idle, step, d) => {
        if (idle.player === 0) return idle.prepareResponse(IDLE.TO_EP);
        if (step >= 2) countsAfterMelffy.push(cardsIn(d, MZONE, 0).length);
        const fissure = idle.activatableCards.find((c) => c.code === FISSURE);
        if (fissure) return idle.prepareResponse(IDLE.ACTIVATE, fissure);
        const hole = idle.activatableCards.find((c) => c.code === DARK_HOLE);
        if (hole) return idle.prepareResponse(IDLE.ACTIVATE, hole);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.deepEqual(countsAfterMelffy, [2, 1, 0], "Fissure leaves both Beasts, 1st Dark Hole destroys Rabby only, 2nd destroys Prevent Rat");
      assert.equal(cardsIn(d, MZONE, 0).length, 0);
    });
  }

  // 2. Gem-Knight Lady Rose Diamond (effect.limit): SetCountLimit(1), shared once per opponent's turn
  const rose = ours(ROSE_DIAMOND);
  assert.match(rose, /SetCountLimit\(1\)/);
  const countsAfterRose: number[] = [];
  {
    const run = runDuel(
      { [ROSE_DIAMOND]: rose },
      [
        makeCard(ROSE_DIAMOND, MZONE, 0, 0),
        makeCard(GEM_KNIGHT_GARNET, MZONE, 1, 0),
        makeCard(FISSURE, HAND, 0, 1),
        makeCard(DARK_HOLE, HAND, 1, 1),
      ],
      [],
      (idle, step, d) => {
        if (idle.player === 0) return idle.prepareResponse(IDLE.TO_EP);
        if (step >= 2) countsAfterRose.push(cardsIn(d, MZONE, 0).length);
        const fissure = idle.activatableCards.find((c) => c.code === FISSURE);
        if (fissure) return idle.prepareResponse(IDLE.ACTIVATE, fissure);
        const hole = idle.activatableCards.find((c) => c.code === DARK_HOLE);
        if (hole) return idle.prepareResponse(IDLE.ACTIVATE, hole);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.deepEqual(countsAfterRose, [2, 0], "Fissure uses Rose Diamond's single shared count, then Dark Hole destroys both");
      assert.equal(cardsIn(d, MZONE, 0).length, 0);
    });
  }

  // 3. Ars Magna the Corruption and the Purification ("first three times each"): TCG text omits "each turn" (noTurnReset: true -> EFFECT_FLAG_NO_TURN_RESET), while both forms omit SetCountLimit(3) and return 3/0
  const parsedArsMagna = konamiReader(library, ARS_MAGNA_PURIFICATION, "test", [], library.rulings);
  const arsMagnaRes = writeYgopro(parsedArsMagna, writerContext);
  assert.deepEqual(arsMagnaRes.unwritten, []);
  assert.match(arsMagnaRes.script!, /EFFECT_FLAG_NO_TURN_RESET/);
  assert.doesNotMatch(arsMagnaRes.script!, /SetCountLimit\(3\)/);
  assert.match(arsMagnaRes.script!, /if r&REASON_BATTLE~=0 then return 3 else return 0 end/);
  const perTurnArsMagna = structuredClone(parsedArsMagna);
  delete perTurnArsMagna.effects![0].does![1].moves![0].effect!.applies![0].noTurnReset;
  const perTurnRes = writeYgopro(perTurnArsMagna, writerContext);
  assert.deepEqual(perTurnRes.unwritten, []);
  assert.doesNotMatch(perTurnRes.script!, /EFFECT_FLAG_NO_TURN_RESET/);
  assert.doesNotMatch(perTurnRes.script!, /SetCountLimit\(3\)/);
  assert.match(perTurnRes.script!, /if r&REASON_BATTLE~=0 then return 3 else return 0 end/);
});
