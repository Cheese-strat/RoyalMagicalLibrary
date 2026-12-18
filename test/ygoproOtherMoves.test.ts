// Task 040: the other moves and move options (DECLARE, DETACH, top or bottom of the Deck, OTHERWISE, oneOfEach,
// SET_LP, counters from the field, random picks, a cost from the top of the Deck, the owner and EQUIPS filters, resets
// until the next turn), written by writeYgopro and run in koishipro-core.js duels.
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
import type { CardSchema, Part } from "../src/lib/cardSchema.js";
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

/**
 * Raigeki's RML with its effect doing these parts instead: a Normal Spell whose resolution is the move tested (its
 * categories are the writer's, from these moves).
 */
function spellDoing(does: Part[]): CardSchema {
  const card = readCard(RAIGEKI);
  return { ...card, effects: [{ ...card.effects![0], does }] };
}

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Dragon Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Fiend Normal
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal
const RAIGEKI = 12580477;
const DARK_HOLE = 53129443;
const AXE_OF_DESPAIR = 40619825; // Equip Spell
const CROWLEY = 9505425; // declare 1 Attribute: this card becomes it
const REBIRTH_JUDGMENT = 45064756; // declare 1 Type: monsters in the GYs become it until the End Phase
const FAMILIARS = 45538320; // Spiritual Art Familiars: declare 1 Type and 1 Attribute
const JAR_OF_GENEROSITY = 22454453; // Normal Trap: top or bottom of the Deck
const ALLURE_OF_DARKNESS = 1475311;
const LIGHTPULSAR = 99365553; // Special Summon by banishing 1 LIGHT and 1 DARK monster from the GY
const CHARGE = 94886282; // Charge of the Light Brigade: send the top 3 cards of the Deck to the GY as a cost
const RYKO = 21502796; // Ryko, Lightsworn Hunter, Lv 2
const FIRE_SORCERER = 27132350; // FLIP: banish 2 random cards from your hand
const PURRELY_FRIEND = 56700100; // My Friend Purrely: the opponent picks 1 of 3 at random
const PURRELY = 25550531;
const PURRELY_SLEEPY = 21347668;
const PURRELY_SHARELY = 10780049;
const CHANGE_OF_HEART = 4031928;
const ENLISTED = 81797573; // Angelechy Enlisted: if its control changes, its owner Special Summons 1 Angelechy
const ANGELECHY_BASTION = 28904860; // an Angelechy Synchro Monster
const LIGHT_DRAGON = 61399402; // Light Dragon @Ignister: detach instead of a destruction
const TROUBLE_SUNNY = 93672138; // Evil★Twin's Trouble Sunny: up to 1 Ki-sikil and up to 1 Lil-la
const KISIKIL = 36326160; // Live☆Twin Ki-sikil (Evil★Twin Ki-sikil is a Link Monster: not revivable unless properly Summoned)
const LILLA = 73810864; // Live☆Twin Lil-la
const ARCANITE = 31924889; // Arcanite Magician: remove 1 Spell Counter from your field
const NIGHTMARE_HANDS = 25224340; // banish it during the End Phase of the next turn
const HECAHANDS_MANKIBUEL = 18321034; // Lv 6 Illusion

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
const lp = (d: Duel, player: number) => d.queryFieldInfo().field.players[player].lp;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/** Answers yes to every optional effect of these cards, and picks them in a chain. */
const yesTo = (...codes: number[]): Advancor => (msg) => {
  const m = msg as unknown as { code?: number; chains?: Array<{ code: number }>; prepareResponse(x: unknown): Uint8Array };
  if ("chains" in msg) {
    const mine = m.chains!.find((c) => codes.includes(c.code));
    return mine ? m.prepareResponse(mine) : undefined;
  }
  if ("desc" in msg && "position" in msg && m.code !== undefined && codes.includes(m.code)) return m.prepareResponse(true);
  return undefined;
};

/** Answers each announcement of a Type or an Attribute with these, and counts them. */
function announcer(answers: { race?: number; attribute?: number }) {
  const seen = { race: 0, attribute: 0 };
  const advancor: Advancor = (msg) => {
    const m = msg as unknown as { prepareResponse(x: number): Uint8Array };
    if ("availableRaces" in msg) {
      seen.race++;
      return m.prepareResponse(answers.race!);
    }
    if ("availableAttributes" in msg) {
      seen.attribute++;
      return m.prepareResponse(answers.attribute!);
    }
    return undefined;
  };
  return { advancor, seen };
}

/** Removes the counters asked for from the first card that has them. */
const removeCounters: Advancor = (msg) => {
  if (!("counterType" in msg)) return undefined;
  const m = msg as unknown as { counterCount: number; cards: Array<{ code: number; counterCount: number }>; prepareResponse(o: Array<{ card: { code: number }; count: number }>): Uint8Array };
  const card = m.cards.find((c) => c.counterCount >= m.counterCount)!;
  return m.prepareResponse([{ card: { code: card.code }, count: m.counterCount }]);
};

/** Picks the option at this index of every option message. */
const option = (index: number): Advancor => (msg) => {
  if (!("options" in msg) || "chains" in msg) return undefined;
  const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
  return m.prepareResponse(m.options[index]);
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

/** Player 0 activates this card's effect in its first idle, then the duel stops. */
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

test("the cards this task writes register without an engine error", () => {
  for (const code of [CROWLEY, FAMILIARS, REBIRTH_JUDGMENT, JAR_OF_GENEROSITY, ALLURE_OF_DARKNESS, LIGHTPULSAR, CHARGE, FIRE_SORCERER, PURRELY_FRIEND, LIGHT_DRAGON, TROUBLE_SUNNY, ARCANITE, NIGHTMARE_HANDS]) {
    const script = mustWrite(readCard(code));
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code}: ${chk.differences.join("; ")}`);
  }
});

// ---- DECLARE ----

test("DECLARE: Crowley declares 1 Attribute once and becomes it", () => {
  const script = mustWrite(readCard(CROWLEY));
  // With no cost, what is done on activation is written in the target only: in both, it would be declared twice
  assert.doesNotMatch(script, /e2:SetCost/);
  // Not the Attribute it already is (task 049's general ruling): MyCard's ATTRIBUTE_ALL&~e:GetHandler():GetAttribute()
  assert.match(script, /local att=Duel\.AnnounceAttribute\(tp,1,ATTRIBUTE_ALL&~dc:GetAttribute\(\)\)\n\te:SetLabel\(att\)/);
  assert.match(script, /e1:SetValue\(e:GetLabel\(\)\)/);
  const { advancor, seen } = announcer({ attribute: 0x4 });
  const run = runDuel({ [CROWLEY]: script }, [makeCard(CROWLEY, MZONE)], [advancor], activateOnce(CROWLEY));
  withDuel(run, (d) => {
    assert.equal(seen.attribute, 1, "the Attribute is declared once, on activation");
    assert.equal(cardsIn(d, MZONE).find((c) => c.code === CROWLEY)?.attribute, 0x4, "Crowley becomes FIRE");
  });
});

test("DECLARE: Spiritual Art Familiars declares a Type, then an Attribute, kept together in its label", () => {
  const script = mustWrite(readCard(FAMILIARS));
  assert.match(script, /e:SetLabel\(race,att\)/);
  const { advancor, seen } = announcer({ race: 0x2000, attribute: 0x2 });
  const run = runDuel({ [FAMILIARS]: script }, [makeCard(FAMILIARS, MZONE)], [advancor], activateOnce(FAMILIARS));
  withDuel(run, (d) => {
    assert.deepEqual(seen, { race: 1, attribute: 1 });
    const familiars = cardsIn(d, MZONE).find((c) => c.code === FAMILIARS);
    assert.equal(familiars?.race, 0x2000, "it becomes a Dragon");
    assert.equal(familiars?.attribute, 0x2, "it becomes WATER");
  });
});

test("DECLARE read by an effect it gives: Rebirth Judgment's monsters in the GY become the declared Type", () => {
  const script = mustWrite(readCard(REBIRTH_JUDGMENT));
  // What was declared doesn't change once declared: the given effect's value is set as it is given
  assert.match(script, /e1:SetCode\(EFFECT_CHANGE_RACE\)\n(\t.*\n)*\te1:SetValue\(e:GetLabel\(\)\)/);
  const { advancor, seen } = announcer({ race: 0x2000 });
  const run = runDuel(
    { [REBIRTH_JUDGMENT]: script },
    [makeCard(REBIRTH_JUDGMENT, SZONE, 0, 0, 0, POS_FACEUP_ATTACK), makeCard(SUMMONED_SKULL, GRAVE), makeCard(KOJIKOCY, GRAVE, 0, 1)],
    [advancor],
    activateOnce(REBIRTH_JUDGMENT),
  );
  withDuel(run, (d) => {
    assert.equal(seen.race, 1);
    assert.equal(cardsIn(d, GRAVE).find((c) => c.code === SUMMONED_SKULL)?.race, 0x2000, "its player's monster becomes a Dragon");
    assert.equal(cardsIn(d, GRAVE, 1).find((c) => c.code === KOJIKOCY)?.race, 0x2000, "so does its opponent's");
  });
});

// ---- Top or bottom of the Deck ----

test("deckPlace DECKTOP or DECKBOT: Jar of Generosity puts the card where its player chooses", () => {
  const script = mustWrite(readCard(JAR_OF_GENEROSITY));
  assert.match(script, /Duel\.SelectOption\(tp,aux\.Stringid\(id,0\),aux\.Stringid\(id,1\)\)==0 and SEQ_DECKTOP or SEQ_DECKBOTTOM/);
  for (const [choice, where] of [[0, "top"], [1, "bottom"]] as const) {
    const run = runDuel(
      { [JAR_OF_GENEROSITY]: script },
      [makeCard(JAR_OF_GENEROSITY, SZONE), makeCard(BLUE_EYES, HAND)],
      [SelectCardAdvancor({ code: BLUE_EYES }), option(choice)],
      activateOnce(JAR_OF_GENEROSITY),
    );
    withDuel(run, (d) => {
      const deck = cardsIn(d, DECK);
      // The Deck is listed from its bottom card up
      const placed = where === "top" ? deck[deck.length - 1] : deck[0];
      assert.equal(placed?.code, BLUE_EYES, `Blue-Eyes goes to the ${where} of the Deck`);
    });
  }
});

// ---- OTHERWISE ----

test("OTHERWISE: Allure of Darkness banishes a DARK monster, or else sends the whole hand to the GY", () => {
  const script = mustWrite(readCard(ALLURE_OF_DARKNESS));
  assert.match(script, /\t\telse\n/);
  const withDark = runDuel(
    { [ALLURE_OF_DARKNESS]: script },
    [makeCard(ALLURE_OF_DARKNESS, HAND), makeCard(SUMMONED_SKULL, HAND)],
    [SelectCardAdvancor({ code: SUMMONED_SKULL })],
    activateOnce(ALLURE_OF_DARKNESS),
  );
  withDuel(withDark, (d) => {
    assert.ok(has(d, REMOVED, SUMMONED_SKULL), "the DARK monster is banished");
    assert.equal(count(d, HAND, KOJIKOCY), 2, "the 2 cards drawn stay in the hand");
  });
  const withoutDark = runDuel({ [ALLURE_OF_DARKNESS]: script }, [makeCard(ALLURE_OF_DARKNESS, HAND)], [], activateOnce(ALLURE_OF_DARKNESS));
  withDuel(withoutDark, (d) => {
    assert.equal(cardsIn(d, HAND).length, 0, "no DARK monster: the whole hand goes to the GY");
    assert.equal(count(d, GRAVE, KOJIKOCY), 2);
  });
});

// ---- pickRequires ----

test("pickRequires oneOfEach: Lightpulsar Dragon is Special Summoned by banishing 1 LIGHT and 1 DARK monster", () => {
  const script = mustWrite(readCard(LIGHTPULSAR));
  assert.match(script, /aux\.gfcheck,2,2,Card\.IsAttribute,ATTRIBUTE_LIGHT,ATTRIBUTE_DARK/);
  let offered = false;
  const run = runDuel(
    { [LIGHTPULSAR]: script },
    [makeCard(LIGHTPULSAR, HAND), makeCard(ALEXANDRITE_DRAGON, GRAVE), makeCard(SUMMONED_SKULL, GRAVE, 1)],
    [SelectCardAdvancor({ code: ALEXANDRITE_DRAGON }, { code: SUMMONED_SKULL })],
    (idle, step) => {
      if (step > 0) return undefined;
      const card = idle.spSummonableCards.find((c) => c.code === LIGHTPULSAR);
      offered = Boolean(card);
      return card ? idle.prepareResponse(IDLE.SPSUMMON, card) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(offered);
    assert.ok(has(d, MZONE, LIGHTPULSAR));
    assert.ok(has(d, REMOVED, ALEXANDRITE_DRAGON) && has(d, REMOVED, SUMMONED_SKULL));
  });
  // 2 LIGHT monsters aren't 1 of each
  let offeredTwoLight = false;
  const twoLight = runDuel(
    { [LIGHTPULSAR]: script },
    [makeCard(LIGHTPULSAR, HAND), makeCard(ALEXANDRITE_DRAGON, GRAVE), makeCard(BLUE_EYES, GRAVE, 1)],
    [],
    (idle, step) => {
      if (step === 0) offeredTwoLight = idle.spSummonableCards.some((c) => c.code === LIGHTPULSAR);
      return undefined;
    },
  );
  withDuel(twoLight, () => assert.equal(offeredTwoLight, false));
});

test("pickRequires not: Trouble Sunny Special Summons up to 1 Ki-sikil and up to 1 Lil-la", () => {
  const script = mustWrite(readCard(TROUBLE_SUNNY));
  assert.match(script, /not sg:IsExists\(s\.subfilter,2,nil\) and not sg:IsExists\(s\.subfilter2,2,nil\)/);
  // Its player tries to pick both Ki-sikil: the second can't be picked, so Lil-la is
  const run = runDuel(
    { [TROUBLE_SUNNY]: script },
    [makeCard(TROUBLE_SUNNY, MZONE, 5), makeCard(KISIKIL, GRAVE), makeCard(KISIKIL, GRAVE, 1), makeCard(LILLA, GRAVE, 2)],
    [SelectCardAdvancor({ code: KISIKIL }, { code: KISIKIL }, { code: LILLA })],
    activateOnce(TROUBLE_SUNNY),
  );
  withDuel(run, (d) => {
    assert.ok(has(d, GRAVE, TROUBLE_SUNNY), "Trouble Sunny is Tributed");
    assert.equal(count(d, MZONE, KISIKIL), 1, "only 1 Ki-sikil is Special Summoned");
    assert.equal(count(d, MZONE, LILLA), 1);
    assert.equal(count(d, GRAVE, KISIKIL), 1);
  });
});

// ---- Costs ----

test("cost TO_GRAVE DECK_TOP: Charge of the Light Brigade sends the top 3 cards of the Deck to the GY", () => {
  const script = mustWrite(readCard(CHARGE));
  assert.match(script, /Duel\.IsPlayerCanDiscardDeckAsCost\(tp,3\)/);
  const run = runDuel(
    { [CHARGE]: script },
    [makeCard(CHARGE, HAND), makeCard(RYKO, DECK, 1), makeCard(RYKO, DECK, 1)],
    [SelectCardAdvancor({ code: RYKO })],
    activateOnce(CHARGE),
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, GRAVE).filter((c) => c.code !== CHARGE).length, 3, "3 cards are sent from the Deck");
    assert.ok(has(d, HAND, RYKO), "a Lightsworn is added to the hand");
  });
  // With 2 cards in the Deck, it can't be paid
  const activated = { done: false };
  const short = runDuel({ [CHARGE]: script }, [makeCard(CHARGE, HAND), makeCard(RYKO, DECK)], [], activateOnce(CHARGE, activated), 1);
  withDuel(short, () => assert.equal(activated.done, false));
});

test("cost BANISH RANDOM: Fire Sorcerer's FLIP banishes 2 random cards from the hand", () => {
  const script = mustWrite(readCard(FIRE_SORCERER));
  assert.match(script, /:RandomSelect\(tp,2\)\n\tDuel\.Remove\(g,POS_FACEUP,REASON_COST\)/);
  const run = runDuel(
    { [FIRE_SORCERER]: script },
    [makeCard(FIRE_SORCERER, MZONE, 0, 0, 0, POS_FACEDOWN_DEFENSE), makeCard(BLUE_EYES, HAND), makeCard(SUMMONED_SKULL, HAND), makeCard(ALEXANDRITE_DRAGON, HAND)],
    [],
    (idle, step) => {
      if (step > 0) return undefined;
      const card = idle.reposableCards.find((c) => c.code === FIRE_SORCERER);
      return card ? idle.prepareResponse(IDLE.REPOS, card) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, REMOVED).length, 2, "2 cards of the hand are banished");
    assert.equal(cardsIn(d, HAND).length, 1);
  });
});

test("cost REMOVE_COUNTER from the field: Arcanite Magician removes a Spell Counter from another card", () => {
  const script = mustWrite(readCard(ARCANITE));
  assert.match(script, /Duel\.IsCanRemoveCounter\(tp,1,0,0x1,1,REASON_COST\)/);
  // An Effect Monster that places 2 Spell Counters on itself, so the counter isn't on Arcanite Magician (ocgcore runs
  // no initial_effect for a Normal Monster)
  const holder = [
    "local s,id,o=GetID()",
    "function s.initial_effect(c)",
    "\tc:EnableCounterPermit(0x1)",
    "\tlocal e1=Effect.CreateEffect(c)",
    "\te1:SetType(EFFECT_TYPE_IGNITION)",
    "\te1:SetRange(LOCATION_MZONE)",
    "\te1:SetCountLimit(1)",
    "\te1:SetOperation(function(e) e:GetHandler():AddCounter(0x1,2) end)",
    "\tc:RegisterEffect(e1)",
    "end",
  ].join("\n");
  const run = runDuel(
    { [ARCANITE]: script, [HECAHANDS_MANKIBUEL]: holder },
    [makeCard(ARCANITE, MZONE), makeCard(HECAHANDS_MANKIBUEL, MZONE, 1), makeCard(BLUE_EYES, MZONE, 0, 1)],
    [removeCounters, SelectCardAdvancor({ code: BLUE_EYES })],
    (idle, step) => {
      const code = step === 0 ? HECAHANDS_MANKIBUEL : step === 1 ? ARCANITE : undefined;
      const card = idle.activatableCards.find((c) => c.code === code);
      return card ? idle.prepareResponse(IDLE.ACTIVATE, card) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(has(d, GRAVE, BLUE_EYES, 1), "Arcanite Magician destroys its target");
    assert.deepEqual(cardsIn(d, MZONE).find((c) => c.code === HECAHANDS_MANKIBUEL)?.counters?.map((c) => c.count), [1], "1 of its 2 counters is removed");
    assert.deepEqual(cardsIn(d, MZONE).find((c) => c.code === ARCANITE)?.counters ?? [], [], "Arcanite Magician had none to remove");
  });
});

// ---- Random picks, DETACH, SET_LP ----

test("RANDOM picked by OPPONENT: My Friend Purrely's opponent picks 1 of the 3 revealed for its hand", () => {
  const script = mustWrite(readCard(PURRELY_FRIEND));
  assert.match(script, /local rg=Duel\.GetMatchingGroup\(s\.filter2,tp,LOCATION_DECK,0,nil,g\):RandomSelect\(1-tp,1\)/);
  const run = runDuel(
    { [PURRELY_FRIEND]: script },
    [makeCard(PURRELY_FRIEND, SZONE, 0, 0, 0, POS_FACEUP_ATTACK), makeCard(PURRELY, DECK), makeCard(PURRELY_SLEEPY, DECK), makeCard(PURRELY_SHARELY, DECK)],
    [SelectCardAdvancor({ code: PURRELY }, { code: PURRELY_SLEEPY }, { code: PURRELY_SHARELY })],
    activateOnce(PURRELY_FRIEND),
  );
  withDuel(run, (d) => {
    assert.equal(lp(d, 0), 7500, "500 LP are paid");
    assert.equal(cardsIn(d, HAND).length, 1, "1 of the 3 is added to the hand");
    assert.ok([PURRELY, PURRELY_SLEEPY, PURRELY_SHARELY].includes(cardsIn(d, HAND)[0].code!));
    assert.equal(cardsIn(d, DECK).filter((c) => [PURRELY, PURRELY_SLEEPY, PURRELY_SHARELY].includes(c.code!)).length, 2, "the other 2 stay in the Deck");
  });
});

test("DETACH as a move: Light Dragon @Ignister detaches a material instead of a monster being destroyed", () => {
  const script = mustWrite(readCard(LIGHT_DRAGON));
  assert.match(script, /e:GetHandler\(\):RemoveOverlayCard\(tp,1,1,REASON_EFFECT\+REASON_REPLACE\)/);
  const run = runDuel(
    { [LIGHT_DRAGON]: script },
    [
      makeCard(LIGHT_DRAGON, EXTRA),
      makeCard(KOJIKOCY, MZONE, 0),
      makeCard(ALEXANDRITE_DRAGON, MZONE, 1),
      makeCard(KOJIKOCY, MZONE, 2),
      makeCard(DARK_HOLE, HAND),
      makeCard(BLUE_EYES, MZONE, 0, 1),
    ],
    // Its 2 materials, then the material it detaches
    [yesTo(LIGHT_DRAGON), SelectCardAdvancor({ code: KOJIKOCY }, { code: ALEXANDRITE_DRAGON }, { code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) {
        const card = idle.spSummonableCards.find((c) => c.code === LIGHT_DRAGON);
        return card ? idle.prepareResponse(IDLE.SPSUMMON, card) : undefined;
      }
      if (step === 1) {
        const card = idle.activatableCards.find((c) => c.code === DARK_HOLE);
        return card ? idle.prepareResponse(IDLE.ACTIVATE, card) : undefined;
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(has(d, GRAVE, BLUE_EYES, 1), "Dark Hole destroys the opponent's monster");
    const dragon = cardsIn(d, MZONE).find((c) => c.code === LIGHT_DRAGON);
    assert.ok(dragon, "Light Dragon @Ignister isn't destroyed");
    assert.equal(dragon?.overlayCards?.length, 1, "1 of its 2 materials is detached instead");
    assert.ok(has(d, MZONE, KOJIKOCY), "the other monster it controls isn't destroyed either");
  });
});

test("DETACH as an effect: an Xyz Monster detaches 1 material as its effect resolves, then draws", () => {
  // Light Dragon @Ignister's second effect, with the detach moved from its cost to what it does
  const card = readCard(LIGHT_DRAGON);
  const ignition = card.effects![1];
  const detach = { ...ignition.cost![0], reasons: ["EFFECT" as const] };
  const synthetic: CardSchema = {
    ...card,
    effects: [
      card.effects![0],
      {
        ...ignition,
        cost: undefined,
        does: [
          { part: 1, level: "EFFECT", optional: false, moves: [detach] },
          { part: 2, link: "THEN", level: "EFFECT", optional: false, moves: [{ move: "DRAW", player: "OWN", amount: 1, reasons: ["EFFECT"] }] },
        ],
      },
    ],
  };
  const script = mustWrite(synthetic);
  assert.match(script, /if e:GetHandler\(\):IsRelateToEffect\(e\) then\n\t\tres1=e:GetHandler\(\):RemoveOverlayCard\(tp,1,1,REASON_EFFECT\)/);
  const run = runDuel(
    { [LIGHT_DRAGON]: script },
    [makeCard(LIGHT_DRAGON, EXTRA), makeCard(KOJIKOCY, MZONE, 0), makeCard(ALEXANDRITE_DRAGON, MZONE, 1)],
    // Its 2 materials, then the material it detaches
    [SelectCardAdvancor({ code: KOJIKOCY }, { code: ALEXANDRITE_DRAGON }, { code: ALEXANDRITE_DRAGON })],
    (idle, step) => {
      const card = step === 0 ? idle.spSummonableCards.find((c) => c.code === LIGHT_DRAGON) : step === 1 ? idle.activatableCards.find((c) => c.code === LIGHT_DRAGON) : undefined;
      return card ? idle.prepareResponse(step === 0 ? IDLE.SPSUMMON : IDLE.ACTIVATE, card) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, MZONE).find((c) => c.code === LIGHT_DRAGON)?.overlayCards?.length, 1, "1 of its 2 materials is detached");
    assert.ok(has(d, GRAVE, ALEXANDRITE_DRAGON), "the detached material goes to the GY");
    assert.equal(cardsIn(d, HAND).length, 1, "then it draws 1");
  });
});

test("SET_LP: the opponent's LP become half, rounded up", () => {
  const card = spellDoing([
    {
      part: 1,
      level: "EFFECT",
      optional: false,
      moves: [{ move: "SET_LP", player: "OPPONENT", amount: { divide: [{ lifePoints: "OPPONENT" }, 2], round: "UP" }, reasons: ["EFFECT"] }],
    },
    { part: 2, link: "AND", level: "EFFECT", optional: false, moves: [{ move: "DAMAGE", player: "OPPONENT", amount: 1, reasons: ["EFFECT"] }] },
  ]);
  const script = mustWrite(card);
  assert.match(script, /Duel\.SetLP\(1-tp,math\.ceil\(Duel\.GetLP\(1-tp\)\/2\)\)/);
  const run = runDuel({ [RAIGEKI]: script }, [makeCard(RAIGEKI, HAND)], [], activateOnce(RAIGEKI));
  withDuel(run, (d) => assert.equal(lp(d, 1), 3999, "8000 halved, then 1 damage"));
});

test("SPECIAL_SUMMON ofOwner: Angelechy Enlisted's owner Special Summons from their own Extra Deck", () => {
  // Its second effect alone: its first moves it to adjacent columns, which the writer doesn't write
  const card = readCard(ENLISTED);
  const script = mustWrite({ ...card, effects: [card.effects![1]] });
  assert.match(script, /local p=e:GetHandler\(\):GetOwner\(\)\n\t\tDuel\.Hint\(HINT_SELECTMSG,p,HINTMSG_SPSUMMON\)\n\t\tlocal g=Duel\.SelectMatchingCard\(p,s\.spfilter,p,LOCATION_EXTRA,0,1,1,nil,e,p\)/);
  assert.match(script, /Duel\.SpecialSummon\(g,0,p,p,false,false,POS_FACEUP\)/);
  // Player 0 takes control of the opponent's Enlisted: it goes back to its owner's Extra Deck, then they Summon
  const run = runDuel(
    { [ENLISTED]: script },
    [makeCard(CHANGE_OF_HEART, HAND), makeCard(ENLISTED, MZONE, 0, 1), makeCard(ANGELECHY_BASTION, EXTRA, 0, 1)],
    [SelectCardAdvancor({ code: ENLISTED }, { code: ANGELECHY_BASTION })],
    activateOnce(CHANGE_OF_HEART),
  );
  withDuel(run, (d) => {
    assert.ok(has(d, EXTRA, ENLISTED, 1), "Enlisted is back in its owner's Extra Deck");
    assert.ok(has(d, MZONE, ANGELECHY_BASTION, 1), "its owner Special Summons Bastion to their field");
    assert.equal(cardsIn(d, MZONE).length, 0, "nothing comes to its controller's field");
  });
});

// ---- Filters ----

test("filter owner: a monster its player controls but doesn't own isn't destroyed", () => {
  const card = spellDoing([
    {
      part: 1,
      level: "EFFECT",
      optional: false,
      moves: [{ move: "DESTROY", cards: { ref: "ALL1" }, pick: "ALL", count: "ALL", card: { owner: "OWN" }, from: { own: ["MZONE"] }, reasons: ["EFFECT", "DESTROY"] }],
    },
  ]);
  const script = mustWrite(card);
  assert.match(script, /c:GetOwner\(\)==tp/);
  // The duel gives each card to its owner as it starts: Change of Heart takes control of the opponent's monster
  const run = runDuel(
    { [RAIGEKI]: script },
    [makeCard(RAIGEKI, HAND), makeCard(CHANGE_OF_HEART, HAND), makeCard(ALEXANDRITE_DRAGON, MZONE, 0), makeCard(SUMMONED_SKULL, MZONE, 0, 1)],
    [SelectCardAdvancor({ code: SUMMONED_SKULL })],
    (idle, step) => {
      const code = step === 0 ? CHANGE_OF_HEART : step === 1 ? RAIGEKI : undefined;
      const c = idle.activatableCards.find((x) => x.code === code);
      return c ? idle.prepareResponse(IDLE.ACTIVATE, c) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(has(d, GRAVE, ALEXANDRITE_DRAGON), "the monster it owns is destroyed");
    assert.ok(has(d, MZONE, SUMMONED_SKULL, 0), "the one its opponent owns isn't");
  });
});

test("filter EQUIPS: a monster equipped with an Equip Card", () => {
  const card = spellDoing([
    {
      part: 1,
      level: "EFFECT",
      optional: false,
      moves: [{ move: "DESTROY", cards: { ref: "ALL1" }, pick: "ALL", count: "ALL", card: { numbers: { EQUIPS: { min: 1 } } }, from: { own: ["MZONE"] }, reasons: ["EFFECT", "DESTROY"] }],
    },
  ]);
  const script = mustWrite(card);
  assert.match(script, /c:GetEquipCount\(\)>=1/);
  const run = runDuel(
    { [RAIGEKI]: script },
    [makeCard(RAIGEKI, HAND), makeCard(AXE_OF_DESPAIR, HAND), makeCard(ALEXANDRITE_DRAGON, MZONE, 0), makeCard(SUMMONED_SKULL, MZONE, 1)],
    [SelectCardAdvancor({ code: ALEXANDRITE_DRAGON })],
    (idle, step) => {
      const code = step === 0 ? AXE_OF_DESPAIR : step === 1 ? RAIGEKI : undefined;
      const c = idle.activatableCards.find((x) => x.code === code);
      return c ? idle.prepareResponse(IDLE.ACTIVATE, c) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(has(d, GRAVE, ALEXANDRITE_DRAGON), "the equipped monster is destroyed");
    assert.ok(has(d, MZONE, SUMMONED_SKULL), "the other isn't");
  });
});

// ---- Until the next turn ----

test("until NEXT_TURN_END_PHASE: Nightmare Hands' monster is banished in the next turn's End Phase, not this turn's", () => {
  const script = mustWrite(readCard(NIGHTMARE_HANDS));
  assert.match(script, /e1:SetReset\(RESET_PHASE\+PHASE_END,2\)/);
  assert.match(script, /if Duel\.GetTurnCount\(\)==select\(2,e:GetLabel\(\)\) then return false end/);
  // Where the Summoned monster is at each Main Phase: [turn player, place]
  const seen: Array<[number, string]> = [];
  let activated = false;
  const run = runDuel(
    { [NIGHTMARE_HANDS]: script },
    [makeCard(NIGHTMARE_HANDS, GRAVE), makeCard(HECAHANDS_MANKIBUEL, MZONE), makeCard(SUMMONED_SKULL, GRAVE, 0, 1)],
    [SelectCardAdvancor({ code: SUMMONED_SKULL })],
    (idle, _step, d) => {
      if (!activated) {
        const card = idle.activatableCards.find((c) => c.code === NIGHTMARE_HANDS);
        if (!card) return undefined;
        activated = true;
        return idle.prepareResponse(IDLE.ACTIVATE, card);
      }
      seen.push([idle.player, has(d, MZONE, SUMMONED_SKULL) ? "field" : has(d, REMOVED, SUMMONED_SKULL, 1) ? "banished" : "elsewhere"]);
      return seen.length < 3 ? idle.prepareResponse(IDLE.TO_EP) : undefined;
    },
  );
  withDuel(run, () => {
    assert.deepEqual(seen, [
      [0, "field"], // Summoned
      [1, "field"], // still there after this turn's End Phase
      [0, "banished"], // banished in the End Phase of the next turn
    ]);
  });
});

// ---- Task 049: the remaining DECLARE shapes, a given TRIGGER effect, and the player's next Standby Phase ----

const THEOREALIZE = 48739627; // banish it from the GY, target 1 monster: declare a Type and an Attribute for it
const DNA_SURGERY = 74701381; // declare 1 Type: face-up monsters on the field become it
const BOOMPOLINE = 14839621; // choose an unused Monster Zone; an Effect Monster Summoned there returns, with this card
const ACROPOLIS = 74733322; // Artmage Academic Arcane Arts Acropolis: declare an Artmage monster name once per turn
const FINMEL = 34541940; // Artmage Finmel
const GRAFLARE = 60946049; // Artmage Graflare
const LITERA = 97434754; // Artmage Litera
const QUANTUM_CAT = 87772572; // Trap Monster: declare a Type and an Attribute, Summon it as them
const SWAMP_MIRRORER = 50277973;
const STARDUST = 44508094;
const ANGEL_TRUMPETER = 87979586; // Lv 4 Normal Tuner
const REVIVAL_JAM = 31709826;
const CYBER_DRAGON = 70095154; // Special Summoned from the hand while only the opponent controls a monster
const MUDRAGON = 54757758; // Fusion Monster: declare 1 Attribute (now written since task 030)
const MIXOUSIA = 80843006; // Fusion Monster: declare 1 Attribute on target and on self in GY
const SLIP_OF_THE_TONGUE = 85640370; // MyCard script: chains to CATEGORY_ANNOUNCE and reads CHAININFO_TARGET_PARAM
const RACE_WARRIOR = 0x1;
const RACE_DRAGON = 0x2000;
const RACE_REPTILE = 0x80000;
const ATTRIBUTE_EARTH = 0x1;
const ATTRIBUTE_WATER = 0x2;
const ATTRIBUTE_DARK = 0x20;
const OPCODE_ISCODE = 0x40000100;
const OPCODE_NOT = 0x40000007;
const POS_FACEUP_DEFENSE = 0x4;

/** Answers each announcement with these, and keeps what each offered: a mask of Types or Attributes. */
function offering(answers: { race?: number; attribute?: number }) {
  const offered = { races: [] as number[], attributes: [] as number[] };
  const advancor: Advancor = (msg) => {
    const m = msg as unknown as { availableRaces?: number; availableAttributes?: number; prepareResponse(x: number): Uint8Array };
    if ("availableRaces" in msg) {
      offered.races.push(m.availableRaces!);
      return m.prepareResponse(answers.race!);
    }
    if ("availableAttributes" in msg) {
      offered.attributes.push(m.availableAttributes!);
      return m.prepareResponse(answers.attribute!);
    }
    return undefined;
  };
  return { advancor, offered };
}

test("the cards task 049 writes register without an engine error", () => {
  for (const code of [THEOREALIZE, DNA_SURGERY, BOOMPOLINE, ACROPOLIS, QUANTUM_CAT, SWAMP_MIRRORER, STARDUST, REVIVAL_JAM, MUDRAGON, MIXOUSIA]) {
    const script = mustWrite(readCard(code));
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code}: ${chk.differences.join("; ")}`);
  }
});

test("DECLARE with requires: Crowley isn't offered the Attribute it already is", () => {
  const { advancor, offered } = offering({ attribute: 0x4 });
  const run = runDuel({ [CROWLEY]: mustWrite(readCard(CROWLEY)) }, [makeCard(CROWLEY, MZONE)], [advancor], activateOnce(CROWLEY));
  withDuel(run, (d) => {
    assert.equal(offered.attributes.length, 1);
    assert.equal(offered.attributes[0] & ATTRIBUTE_DARK, 0, "Crowley is DARK: DARK isn't offered");
    assert.equal(offered.attributes[0] & 0x4, 0x4, "FIRE is");
    assert.equal(cardsIn(d, MZONE).find((c) => c.code === CROWLEY)?.attribute, 0x4);
  });
});

test("DECLARE with requires: Spiritual Art Familiars declaring its own Type isn't offered its own Attribute; another Type, any", () => {
  const script = mustWrite(readCard(FAMILIARS));
  assert.match(script, /if dc:IsRace\(race\) then att=ATTRIBUTE_ALL&~dc:GetAttribute\(\) end/);
  // Its own Type (Reptile): the Attribute must differ from WATER
  const own = offering({ race: RACE_REPTILE, attribute: ATTRIBUTE_DARK });
  withDuel(runDuel({ [FAMILIARS]: script }, [makeCard(FAMILIARS, MZONE)], [own.advancor], activateOnce(FAMILIARS)), (d) => {
    assert.equal(own.offered.races[0] & RACE_REPTILE, RACE_REPTILE, "its own Type can be declared, with another Attribute");
    assert.equal(own.offered.attributes[0] & ATTRIBUTE_WATER, 0, "WATER isn't offered with Reptile");
    const familiars = cardsIn(d, MZONE).find((c) => c.code === FAMILIARS);
    assert.equal(familiars?.race, RACE_REPTILE);
    assert.equal(familiars?.attribute, ATTRIBUTE_DARK);
  });
  // Another Type (Dragon): its own Attribute too
  const other = offering({ race: RACE_DRAGON, attribute: ATTRIBUTE_WATER });
  withDuel(runDuel({ [FAMILIARS]: script }, [makeCard(FAMILIARS, MZONE)], [other.advancor], activateOnce(FAMILIARS)), (d) => {
    assert.equal(other.offered.attributes[0] & ATTRIBUTE_WATER, ATTRIBUTE_WATER, "WATER is offered with Dragon");
    assert.equal(cardsIn(d, MZONE).find((c) => c.code === FAMILIARS)?.race, RACE_DRAGON);
  });
});

test("DECLARE with requires about the target: Theorealize declares after it targets, not what the target already is", () => {
  const script = mustWrite(readCard(THEOREALIZE));
  // Declared in the target, after the target is chosen, though the effect has a cost (MyCard's Theorealize)
  assert.match(script, /Duel\.SelectTarget\(.*\n\tlocal dc=Duel\.GetFirstTarget\(\)/);
  assert.match(script, /s\.tgfilter2\(c,e,tp\)\n\treturn s\.tgfilter\(c,e\) and \(\(RACE_ALL&~c:GetRace\(\)~=0 or ATTRIBUTE_ALL&~c:GetAttribute\(\)~=0\)\)/);
  const { advancor, offered } = offering({ race: RACE_WARRIOR, attribute: ATTRIBUTE_WATER });
  const run = runDuel(
    { [THEOREALIZE]: script },
    [makeCard(THEOREALIZE, GRAVE), makeCard(KOJIKOCY, MZONE)],
    [advancor, SelectCardAdvancor({ code: KOJIKOCY })],
    activateOnce(THEOREALIZE),
  );
  withDuel(run, (d) => {
    assert.ok(has(d, REMOVED, THEOREALIZE), "banished as its cost");
    assert.equal(offered.attributes[0] & ATTRIBUTE_EARTH, 0, "the target is an EARTH Warrior: with Warrior, EARTH isn't offered");
    const target = cardsIn(d, MZONE).find((c) => c.code === KOJIKOCY);
    assert.equal(target?.race, RACE_WARRIOR);
    assert.equal(target?.attribute, ATTRIBUTE_WATER);
  });
});

test("DECLARE read by another effect: DNA Surgery keeps the Type in its field effect's label, and monsters become it", () => {
  const script = mustWrite(readCard(DNA_SURGERY));
  assert.match(script, /e1:SetLabelObject\(e2\)/);
  assert.match(script, /e:GetLabelObject\(\):SetLabel\(race\)/);
  assert.match(script, /e2:SetValue\(s\.val\)/);
  const { advancor } = offering({ race: RACE_DRAGON });
  const run = runDuel(
    { [DNA_SURGERY]: script },
    [makeCard(DNA_SURGERY, SZONE), makeCard(KOJIKOCY, MZONE), makeCard(SUMMONED_SKULL, MZONE, 0, 1)],
    [advancor],
    activateOnce(DNA_SURGERY),
  );
  withDuel(run, (d) => {
    assert.equal(cardsIn(d, MZONE).find((c) => c.code === KOJIKOCY)?.race, RACE_DRAGON, "its player's monster becomes a Dragon");
    assert.equal(cardsIn(d, MZONE, 1).find((c) => c.code === SUMMONED_SKULL)?.race, RACE_DRAGON, "so does the opponent's");
  });
});

test("DECLARE UNUSED_MZONE and IN_DECLARED_ZONE: Boompoline!! returns an Effect Monster Summoned to the zone it chose, with itself", () => {
  const script = mustWrite(readCard(BOOMPOLINE));
  assert.match(script, /local zone=Duel\.SelectDisableField\(tp,1,LOCATION_MZONE,LOCATION_MZONE,0\)/);
  assert.match(script, /bit\.extract\(e:GetLabel\(\),c:GetSequence\(\)\+\(c:IsControler\(1-tp\) and 16 or 0\)\)~=0/);
  // The first place chosen is the zone declared, the second where Cyber Dragon is Summoned
  for (const [summonedTo, returns] of [[2, true], [0, false]] as const) {
    let places = 0;
    // SelectDisableField's message isn't a SelectPlace (SummonPlaceAdvancor's): both are answered here, by their places
    const zones: Advancor = (msg) => {
      if (!("getSelectablePlaces" in msg)) return undefined;
      const m = msg as unknown as { getSelectablePlaces(): Array<{ player: number; location: number; sequence: number }>; prepareResponse(p: unknown[]): Uint8Array };
      const sequence = places++ === 0 ? 2 : summonedTo;
      const place = m.getSelectablePlaces().find((p) => p.player === 0 && p.location === MZONE && p.sequence === sequence);
      assert.ok(place, `zone ${sequence} can be chosen`);
      return m.prepareResponse([place]);
    };
    let step = 0;
    const run = runDuel(
      { [BOOMPOLINE]: script },
      [makeCard(BOOMPOLINE, SZONE), makeCard(CYBER_DRAGON, HAND), makeCard(KOJIKOCY, MZONE, 0, 1)],
      [zones],
      (idle) => {
        step++;
        if (step === 1) return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === BOOMPOLINE)!);
        if (step === 2) return idle.prepareResponse(IDLE.SPSUMMON, idle.spSummonableCards.find((c) => c.code === CYBER_DRAGON)!);
        return undefined;
      },
    );
    withDuel(run, (d) => {
      assert.equal(places, 2, "a zone declared, then one Summoned to");
      assert.equal(has(d, HAND, CYBER_DRAGON), returns, `Cyber Dragon Summoned to zone ${summonedTo}: ${returns ? "returned" : "stays"}`);
      assert.equal(has(d, MZONE, CYBER_DRAGON), !returns);
      assert.equal(has(d, HAND, BOOMPOLINE), returns, `Boompoline!! ${returns ? "returns with it" : "stays"}`);
      assert.equal(has(d, SZONE, BOOMPOLINE), !returns);
    });
  }
});

test("DECLARE a card name unique this turn: Acropolis offers no name of a face-up monster its player controls, nor one declared this turn", () => {
  const script = mustWrite(readCard(ACROPOLIS));
  // Checked as it is activated: an Artmage monster in the Deck whose name can be declared (MyCard's anfilter)
  assert.match(script, /not Duel\.IsExistingMatchingCard\(s\.anexfilter,tp,LOCATION_MZONE,0,1,nil,c:GetCode\(\)\) and not s\.declared\(tp,c:GetCode\(\)\)/);
  const opcodes: number[][] = [];
  const answers = [FINMEL, GRAFLARE];
  const announce: Advancor = (msg) => {
    if (!("opcodes" in msg)) return undefined;
    const m = msg as unknown as { opcodes: number[]; prepareResponse(code: number): Uint8Array };
    opcodes.push([...m.opcodes]);
    return m.prepareResponse(answers[opcodes.length - 1]);
  };
  const excludes = (ops: number[], code: number) =>
    ops.some((op, i) => op === code && ops[i + 1] === OPCODE_ISCODE && ops[i + 2] === OPCODE_NOT);
  let step = 0;
  const run = runDuel(
    { [ACROPOLIS]: script },
    [
      makeCard(ACROPOLIS, SZONE, 5, 0, 0, POS_FACEUP_ATTACK),
      makeCard(RAIGEKI, HAND),
      makeCard(DARK_HOLE, HAND, 1),
      makeCard(FINMEL, DECK, 10),
      makeCard(GRAFLARE, DECK, 11),
      makeCard(LITERA, MZONE),
    ],
    [announce, SelectCardAdvancor({ code: RAIGEKI }, { code: FINMEL }, { code: DARK_HOLE }, { code: GRAFLARE })],
    (idle) => {
      step++;
      if (step > 2) return undefined;
      const card = idle.activatableCards.find((c) => c.code === ACROPOLIS);
      return card ? idle.prepareResponse(IDLE.ACTIVATE, card) : undefined;
    },
  );
  withDuel(run, (d) => {
    assert.equal(opcodes.length, 2, "activated twice this turn");
    assert.ok(excludes(opcodes[0], LITERA), "Litera is a face-up monster its player controls");
    assert.ok(!excludes(opcodes[0], FINMEL), "Finmel isn't declared yet");
    assert.ok(excludes(opcodes[1], FINMEL), "Finmel was declared this turn");
    assert.ok(has(d, HAND, FINMEL) && has(d, HAND, GRAFLARE), "each name declared is added from the Deck");
  });
});

test("DECLARE CODE sets CATEGORY_ANNOUNCE and TargetParam: MyCard's Tip of the Tinying Tongue chains to Acropolis and adds the declared card", () => {
  const script = mustWrite(readCard(ACROPOLIS));
  assert.match(script, /e3:SetCategory\(CATEGORY_TOHAND\+CATEGORY_SEARCH\+CATEGORY_ANNOUNCE\)/);
  assert.match(script, /Duel\.SetOperationInfo\(0,CATEGORY_ANNOUNCE,nil,0,tp,0\)/);
  assert.match(script, /Duel\.SetTargetParam\(code\)/);
  const announce: Advancor = (msg) => {
    if (!("opcodes" in msg)) return undefined;
    return (msg as unknown as { prepareResponse(code: number): Uint8Array }).prepareResponse(FINMEL);
  };
  const answerYes: Advancor = (msg) =>
    msg.constructor?.name === "YGOProMsgSelectYesNo" ? (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(true) : undefined;
  const run = runDuel(
    { [ACROPOLIS]: script },
    [
      makeCard(ACROPOLIS, SZONE, 5, 0, 0, POS_FACEUP_ATTACK),
      makeCard(RAIGEKI, HAND),
      makeCard(FINMEL, DECK, 10),
      makeCard(SLIP_OF_THE_TONGUE, SZONE, 0, 1),
      makeCard(FINMEL, DECK, 10, 1),
    ],
    [announce, yesTo(SLIP_OF_THE_TONGUE), answerYes, SelectCardAdvancor({ code: RAIGEKI }, { code: FINMEL })],
    activateOnce(ACROPOLIS),
  );
  withDuel(run, (d) => {
    assert.ok(has(d, GRAVE, SLIP_OF_THE_TONGUE, 1), "Tip of the Tinying Tongue saw CATEGORY_ANNOUNCE and activated");
    assert.ok(!has(d, HAND, FINMEL, 0), "Acropolis's search was negated");
    assert.ok(has(d, HAND, FINMEL, 1), "Tip of the Tinying Tongue read CHAININFO_TARGET_PARAM and added Finmel");
  });
});

test("Trap Monster with a declared Type and Attribute: Quantum Cat and Swamp Mirrorer are Summoned as them", () => {
  for (const code of [QUANTUM_CAT, SWAMP_MIRRORER]) {
    const script = mustWrite(readCard(code));
    // Only among those it can be Special Summoned as (MyCard's loops of IsPlayerCanSpecialSummonMonster)
    assert.match(script, /local race=Duel\.AnnounceRace\(tp,1,s\.trapraces\(tp\)\)/);
    assert.match(script, /c:AddMonsterAttribute\(TYPE_NORMAL\+TYPE_TRAP,\(select\(2,e:GetLabel\(\)\)\),\(select\(1,e:GetLabel\(\)\)\),0,0,0\)/);
    const { advancor, offered } = offering({ race: RACE_DRAGON, attribute: ATTRIBUTE_WATER });
    const run = runDuel({ [code]: script }, [makeCard(code, SZONE)], [advancor], activateOnce(code));
    withDuel(run, (d) => {
      assert.equal(offered.races.length, 1);
      const monster = cardsIn(d, MZONE).find((c) => c.code === code);
      assert.ok(monster, `${code} is Summoned`);
      assert.equal(monster.race, RACE_DRAGON);
      assert.equal(monster.attribute, ATTRIBUTE_WATER);
    });
  }
});

test("GIVE_EFFECT of a TRIGGER effect: Stardust Dragon, Tributed to negate, comes back from the GY in the End Phase", () => {
  const script = mustWrite(readCard(STARDUST));
  assert.match(script, /e:GetHandler\(\):RegisterFlagEffect\(id\+o,RESET_EVENT\+RESETS_STANDARD\+RESET_PHASE\+PHASE_END,0,1\)/);
  assert.match(script, /e1:SetRange\(LOCATION_GRAVE\)\n(\t.*\n)*\te1:SetCondition\(s\.flagcon\)/);
  let step = 0;
  let endPhase = false;
  const run = runDuel(
    { [STARDUST]: script },
    [makeCard(ANGEL_TRUMPETER, MZONE, 0), makeCard(KOJIKOCY, MZONE, 1), makeCard(STARDUST, EXTRA), makeCard(DARK_HOLE, HAND)],
    [yesTo(STARDUST), SelectCardAdvancor({ code: ANGEL_TRUMPETER }, { code: KOJIKOCY })],
    (idle, _s, d) => {
      step++;
      if (idle.player !== 0) return undefined;
      if (step === 1) return idle.prepareResponse(IDLE.SPSUMMON, idle.spSummonableCards.find((c) => c.code === STARDUST)!);
      if (step === 2) {
        assert.ok(has(d, MZONE, STARDUST), "Synchro Summoned");
        return idle.prepareResponse(IDLE.ACTIVATE, idle.activatableCards.find((c) => c.code === DARK_HOLE)!);
      }
      if (step === 3) {
        assert.ok(has(d, GRAVE, STARDUST), "Tributed to negate Dark Hole");
        endPhase = true;
        return idle.prepareResponse(IDLE.TO_EP);
      }
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.ok(endPhase);
    assert.ok(has(d, GRAVE, DARK_HOLE), "Dark Hole is negated and destroyed");
    assert.ok(has(d, MZONE, STARDUST), "Stardust Dragon comes back in the End Phase");
  });
});

test("until OWN_NEXT_STANDBY_PHASE: Revival Jam, destroyed by battle on the opponent's turn, comes back in its player's next Standby Phase", () => {
  const script = mustWrite(readCard(REVIVAL_JAM));
  assert.match(script, /e1:SetReset\(RESET_PHASE\+PHASE_STANDBY\+RESET_SELF_TURN,1\)/);
  // Player 0 ends its turn; on player 1's, Blue-Eyes attacks Revival Jam; on player 0's next, it is back
  const seen: string[] = [];
  const battle: Advancor = (msg) => {
    if (!("attackableCards" in msg)) return undefined;
    const m = msg as unknown as { attackableCards: Array<{ code: number }>; prepareResponse(type: number, option?: unknown): Uint8Array };
    const attacker = m.attackableCards.find((c) => c.code === BLUE_EYES);
    return attacker && !seen.includes("attacked") ? (seen.push("attacked"), m.prepareResponse(1, attacker)) : m.prepareResponse(3);
  };
  let turn = 0;
  const run = runDuel(
    { [REVIVAL_JAM]: script },
    [makeCard(REVIVAL_JAM, MZONE), makeCard(BLUE_EYES, MZONE, 0, 1)],
    [battle, yesTo(REVIVAL_JAM), SelectCardAdvancor({ code: REVIVAL_JAM })],
    (idle, _s, d) => {
      turn++;
      if (turn === 1) return idle.prepareResponse(IDLE.TO_EP);
      if (turn === 2 && idle.player === 1) return idle.prepareResponse(6); // to the Battle Phase
      if (idle.player === 1) return idle.prepareResponse(IDLE.TO_EP);
      seen.push(has(d, MZONE, REVIVAL_JAM) ? "back" : has(d, GRAVE, REVIVAL_JAM) ? "in the GY" : "elsewhere");
      return undefined;
    },
  );
  withDuel(run, (d) => {
    assert.deepEqual(seen, ["attacked", "back"]);
    const jam = cardsIn(d, MZONE).find((c) => c.code === REVIVAL_JAM);
    assert.equal(jam?.position, POS_FACEUP_DEFENSE, "in Defense Position");
    assert.equal(lp(d, 0), 8000 - 1500 - 1000, "1500 battle damage, and 1000 LP paid");
  });
});
