/**
 * A move's reasons (Move.reasons, written as its REASON_ mask by tables.ts's reasonMask) in live duels: each card is
 * read from Konami's text and written as a card is, and each duel is run again with the reason taken out of RML, to
 * show that what the duel does turns on it. The reason a card keeps is read back from ocgcore (queryFieldCard's
 * `reason`), so these also prove that Duel.Destroy and Duel.Release add DESTROY and RELEASE themselves, which is why
 * reasonMask leaves those two out of the calls' masks.
 */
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
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const writerContext = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const ARMORED_LIZARD = 15480588; // Lv 4 Reptile Normal
const SHI_EN = 29981921; // Legendary Six Samurai - Shi En
const SAJI = 18176525; // Mitsurugi no Mikoto, Saji
const MITSURUGI_PRAYERS = 45171524; // a "Mitsurugi" Spell, for Saji's search
const SPIRITUAL_ENTANGLEMENT = 28234578;
const TRIBUTE_TO_THE_DOOMED = 79759861; // MyCard's script: discard 1, destroy 1 targeted monster (Duel.Destroy(tc,REASON_EFFECT))

// constant.lua's REASON_ values
const REASON = { DESTROY: 0x1, RELEASE: 0x2, TEMPORARY: 0x4, EFFECT: 0x40, REPLACE: 0x1000000 };

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const GRAVE = 0x10;
const REMOVED = 0x20;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { ACTIVATE: 5, TO_EP: 7 };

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

const card = (code: number, location: number, sequence = 0, player = 0): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE,
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

/** RML as the reader gives it, with `reason` taken out of every move's reasons (not out of what a filter checks). */
function withoutReason(rml: CardSchema, reason: string): CardSchema {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    const out = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    if (typeof out.move === "string" && Array.isArray(out.reasons)) out.reasons = out.reasons.filter((r: string) => r !== reason);
    return out;
  };
  return walk(rml) as CardSchema;
}

function write(rml: CardSchema): string {
  const res = writeYgopro(rml, writerContext);
  assert.deepEqual(res.unwritten, [], `${rml.code} (${rml.name}) should be written`);
  assert.equal(typeof res.script, "string");
  return res.script!;
}

const read = (code: number) => konamiReader(library, code, "test", [], library.rulings);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

/**
 * Player 0 activates `activate` in their Main Phase, then ends the turn (`beforeEnd` sees the duel just before); whatever
 * else is asked is answered by `advancors`, then by default. The duel is returned as it stands when nothing answers.
 */
function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  activate: number,
  advancors: Advancor[],
  beforeEnd?: (d: Duel) => void,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) for (const player of [0, 1]) d.newCard({ ...card(KOJIKOCY, DECK, i, player) });
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        const m = msg as unknown as IdleMsg & { player: number };
        if (m.player !== 0) return undefined;
        const now = step++;
        if (now === 0) {
          const option = m.activatableCards.find((c) => c.code === activate);
          assert.ok(option, `${activate} should be activatable`);
          return m.prepareResponse(IDLE.ACTIVATE, option);
        }
        if (now !== 1) return undefined;
        beforeEnd?.(d);
        return m.prepareResponse(IDLE.TO_EP);
      };
      const fallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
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

/** Answers each "use this effect?" (SelectEffectYesNo, an optional trigger) with `answer(n)`, n counting them from 0; records each card asking. */
function yesNo(answer: (n: number) => boolean) {
  const asked: number[] = [];
  const advancor: Advancor = (msg) => {
    if (!("desc" in msg && "code" in msg && "prepareResponse" in msg) || "chains" in msg) return undefined;
    asked.push((msg as unknown as { code: number }).code);
    return (msg as unknown as { prepareResponse(yes: boolean): Uint8Array }).prepareResponse(answer(asked.length - 1));
  };
  return { advancor, asked };
}

test("REPLACE: a monster destroyed by Shi En's replacement keeps REASON_REPLACE, so the other Shi En can't replace that destruction", () => {
  const rml = read(SHI_EN);
  const script = write(rml);
  assert.match(script, /Duel\.Destroy\(g,REASON_EFFECT\+REASON_REPLACE\)/);
  assert.match(script, /not c:IsReason\(REASON_REPLACE\)/);
  const withoutReplace = write(withoutReason(rml, "REPLACE"));
  assert.match(withoutReplace, /Duel\.Destroy\(g,REASON_EFFECT\)/);

  // Shi En A (zone 0) is targeted by Tribute to the Doomed; its replacement destroys Shi En B (zone 1) instead.
  // The first "destroy another instead?" is accepted and any later one declined, so neither duel can loop.
  const duelWith = (shiEn: string) => {
    const prompts = yesNo((n) => n === 0);
    const { duel, errors } = runDuel(
      { [SHI_EN]: shiEn },
      [
        card(SHI_EN, MZONE, 0),
        card(SHI_EN, MZONE, 1),
        card(TRIBUTE_TO_THE_DOOMED, HAND, 0),
        card(KOJIKOCY, HAND, 1),
      ],
      TRIBUTE_TO_THE_DOOMED,
      [
        prompts.advancor,
        SelectCardAdvancor(
          { code: KOJIKOCY, location: HAND },
          { code: SHI_EN, location: MZONE, sequence: 0 },
          { code: SHI_EN, location: MZONE, sequence: 1 },
        ),
      ],
    );
    return { duel, errors, asked: prompts.asked };
  };

  const replaced = duelWith(script);
  try {
    assert.deepEqual(replaced.errors, []);
    assert.deepEqual(replaced.asked, [SHI_EN], "only Shi En A's replacement is offered");
    assert.deepEqual(cardsIn(replaced.duel, MZONE).map((c) => [c.code, c.sequence]), [[SHI_EN, 0]], "Shi En A stays");
    const [b] = cardsIn(replaced.duel, GRAVE).filter((c) => c.code === SHI_EN);
    // Duel.Destroy was given EFFECT+REPLACE and added DESTROY itself
    assert.equal(b?.reason, REASON.EFFECT | REASON.REPLACE | REASON.DESTROY);
  } finally {
    replaced.duel.endDuel();
  }

  const notReplaced = duelWith(withoutReplace);
  try {
    assert.deepEqual(notReplaced.errors, []);
    assert.deepEqual(notReplaced.asked, [SHI_EN, SHI_EN], "without REPLACE, Shi En B's replacement is offered for its own destruction");
    const [b] = cardsIn(notReplaced.duel, GRAVE).filter((c) => c.code === SHI_EN);
    assert.equal(b?.reason, REASON.EFFECT | REASON.DESTROY);
  } finally {
    notReplaced.duel.endDuel();
  }
});

test("RELEASE: Saji Tributed by its replacement keeps REASON_RELEASE, which Duel.Release adds, and its 'if this card is Tributed' trigger activates", () => {
  const script = write(read(SAJI));
  assert.match(script, /Duel\.Release\(e:GetHandler\(\),REASON_EFFECT\+REASON_REPLACE\)/);
  assert.match(script, /EVENT_RELEASE/);

  const prompts = yesNo(() => true);
  const { duel, errors } = runDuel(
    { [SAJI]: script },
    [
      card(SAJI, MZONE, 0),
      card(ARMORED_LIZARD, MZONE, 1),
      card(TRIBUTE_TO_THE_DOOMED, HAND, 0),
      card(KOJIKOCY, HAND, 1),
      card(MITSURUGI_PRAYERS, DECK, 10),
    ],
    TRIBUTE_TO_THE_DOOMED,
    [
      prompts.advancor,
      SelectCardAdvancor({ code: KOJIKOCY, location: HAND }, { code: ARMORED_LIZARD, location: MZONE }, { code: MITSURUGI_PRAYERS }),
    ],
  );
  try {
    assert.deepEqual(errors, []);
    assert.deepEqual(prompts.asked, [SAJI, SAJI], "Saji's replacement, then its Tributed trigger");
    assert.ok(cardsIn(duel, MZONE).some((c) => c.code === ARMORED_LIZARD), "Armored Lizard isn't destroyed");
    const saji = cardsIn(duel, GRAVE).find((c) => c.code === SAJI);
    assert.equal(saji?.reason, REASON.EFFECT | REASON.REPLACE | REASON.RELEASE);
    assert.ok(cardsIn(duel, HAND).some((c) => c.code === MITSURUGI_PRAYERS), "the Tributed trigger searched");
  } finally {
    duel.endDuel();
  }
});

test("TEMPORARY: a monster banished until the End Phase returns only when it was banished with REASON_TEMPORARY (Duel.ReturnToField)", () => {
  const rml = read(SPIRITUAL_ENTANGLEMENT);
  const script = write(rml);
  assert.match(script, /Duel\.Remove\(rg,0,REASON_EFFECT\+REASON_TEMPORARY\)/);
  const withoutTemporary = write(withoutReason(rml, "TEMPORARY"));
  assert.match(withoutTemporary, /Duel\.Remove\(rg,0,REASON_EFFECT\)/);

  const duelWith = (entanglement: string) => {
    let banished: number | undefined;
    const run = runDuel(
      { [SPIRITUAL_ENTANGLEMENT]: entanglement },
      [card(SPIRITUAL_ENTANGLEMENT, HAND, 0), card(KOJIKOCY, MZONE, 0, 1)],
      SPIRITUAL_ENTANGLEMENT,
      [SelectCardAdvancor({ code: KOJIKOCY, controller: 1, location: MZONE })],
      (d) => (banished = cardsIn(d, REMOVED, 1).find((c) => c.code === KOJIKOCY)?.reason),
    );
    return { ...run, banished };
  };

  const temporary = duelWith(script);
  try {
    assert.deepEqual(temporary.errors, []);
    assert.equal(temporary.banished, REASON.EFFECT | REASON.TEMPORARY, "banished until the End Phase");
    assert.equal(cardsIn(temporary.duel, REMOVED, 1).length, 0);
    assert.ok(cardsIn(temporary.duel, MZONE, 1).some((c) => c.code === KOJIKOCY), "returned in the End Phase");
  } finally {
    temporary.duel.endDuel();
  }

  const notTemporary = duelWith(withoutTemporary);
  try {
    assert.deepEqual(notTemporary.errors, []);
    assert.equal(notTemporary.banished, REASON.EFFECT);
    const kept = cardsIn(notTemporary.duel, REMOVED, 1).find((c) => c.code === KOJIKOCY);
    assert.equal(kept?.reason, REASON.EFFECT, "without REASON_TEMPORARY, Duel.ReturnToField leaves it banished");
    assert.equal(cardsIn(notTemporary.duel, MZONE, 1).length, 0);
  } finally {
    notTemporary.duel.endDuel();
  }
});
