// Task 034: Live koishipro-core.js duel tests for Special Summon activation legality,
// Extra Deck zone checks at activation and resolution, and "monsters Special Summoned from X" locks.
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
  for (const name of constantsIn(res.script!)) {
    assert.ok(library.constants.has(name), `${card.code}: constant.lua missing ${name}`);
  }
  return res.script!;
}

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Normal (1 Tribute)
const CAPPELLO = 19491080; // Clown Crew Cappello (Pendulum)
const CLOWN_BIANCAVISO = 82159583; // Clown Crew Biancaviso (Main Deck non-Pendulum)
const CLOWN_DRISTY = 30109445; // Clown Crew Dristy (Link-2 Extra Deck non-Pendulum)
const ALEISTER_REMINISCENT = 57294268; // Aleister the Reminiscent
const CRIMSON_DRAGON = 63436931; // Crimson Dragon (Lv 12 Synchro)
const STARDUST_DRAGON = 44508094; // Lv 8 Dragon Synchro
const SCARLIGHT_RDA = 80666118; // Lv 8 Dragon Synchro
const LINK_SPIDER = 98978921; // Link-1 Cyberse (Ignition: Special Summon Lv 4 or lower Normal from hand)
const DARK_MAGICIAN = 46986414; // Lv 7 Normal Spellcaster

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, ACTIVATE: 5, TO_EP: 7 };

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
  position: position ?? (location === MZONE || location === SZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const placed = (d: Duel, location: number, player = 0): [number, number][] =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).flatMap((c, i) => (c?.code ? [[c.code, i]] : []));
const has = (d: Duel, location: number, code: number, player = 0) => placed(d, location, player).some(([c]) => c === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const fallback: Advancor = (msg) => {
  if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
  if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
  if ("options" in msg) {
    const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
    return m.prepareResponse(m.options[0]);
  }
  return undefined;
};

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

function withScripts<T>(scripts: Record<number, string>, fn: () => T): T {
  const entries = Object.entries(scripts);
  const run = (i: number): T =>
    i >= entries.length ? fn() : library.withScript(Number(entries[i][0]), entries[i][1], () => run(i + 1));
  return run(0);
}

test("Clown Crew Cappello e1 is not offered with 5 monsters in Main Monster Zones, and resolves when a zone is free", () => {
  const script = mustWrite(readCard(CAPPELLO));

  // 5 monsters in MMZ: activate Cappello from hand as Pendulum Spell (step 0), then check PZone Ignition is NOT offered (step 1)
  scriptErrors = [];
  withScripts({ [CAPPELLO]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) d.newCard(makeCard(KOJIKOCY, DECK, i, 1));
      d.newCard(makeCard(CLOWN_BIANCAVISO, DECK, 0, 0));
      for (let i = 0; i < 5; i++) d.newCard(makeCard(KOJIKOCY, MZONE, i, 0));
      d.newCard(makeCard(CAPPELLO, HAND, 0, 0));
      d.startDuel({ rule: 5 });

      let step = 0;
      let offeredInPzone = false;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        const m = msg as unknown as IdleMsg;
        if (step === 0) {
          step++;
          const cap = m.activatableCards.find((c) => c.code === CAPPELLO);
          return cap ? m.prepareResponse(IDLE.ACTIVATE, cap) : undefined;
        }
        offeredInPzone = m.activatableCards.some((c) => c.code === CAPPELLO);
        return undefined;
      };
      for (const _ of d.advance(CombinedAdvancor(idle, fallback, SummonPlaceAdvancor(), NoEffectAdvancor())));
      assert.equal(offeredInPzone, false, "Cappello e1 must not be offered with 5 MMZ monsters");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);

  // 4 monsters in MMZ: activate Cappello from hand as Pendulum Spell (step 0), then activate e1 in PZone (step 1)
  scriptErrors = [];
  withScripts({ [CAPPELLO]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) d.newCard(makeCard(KOJIKOCY, DECK, i, 1));
      d.newCard(makeCard(CLOWN_BIANCAVISO, DECK, 0, 0));
      for (let i = 0; i < 4; i++) d.newCard(makeCard(KOJIKOCY, MZONE, i, 0));
      d.newCard(makeCard(CAPPELLO, HAND, 0, 0));
      d.startDuel({ rule: 5 });

      let step = 0;
      let offeredInPzone = false;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        const m = msg as unknown as IdleMsg;
        if (step === 0) {
          step++;
          const cap = m.activatableCards.find((c) => c.code === CAPPELLO);
          return cap ? m.prepareResponse(IDLE.ACTIVATE, cap) : undefined;
        }
        if (step === 1) {
          step++;
          const cap = m.activatableCards.find((c) => c.code === CAPPELLO);
          if (!cap) return undefined;
          offeredInPzone = true;
          return m.prepareResponse(IDLE.ACTIVATE, cap);
        }
        return undefined;
      };
      for (const _ of d.advance(
        CombinedAdvancor(idle, SelectCardAdvancor({ code: CLOWN_BIANCAVISO }), fallback, SummonPlaceAdvancor(), NoEffectAdvancor()),
      ));
      assert.equal(offeredInPzone, true, "Cappello e1 should be offered with 4 MMZ monsters");
      assert.equal(has(d, GRAVE, CLOWN_BIANCAVISO, 0), true, "Biancaviso should be sent to GY");
      assert.equal(has(d, MZONE, CAPPELLO, 0), true, "Cappello should be Special Summoned to MZONE");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);
});

test("Clown Crew Cappello e1 lock blocks monsters Special Summoned from Extra Deck on field", () => {
  const cappelloScript = mustWrite(readCard(CAPPELLO));
  const linkSpiderScript = mustWrite(readCard(LINK_SPIDER));

  scriptErrors = [];
  withScripts({ [CAPPELLO]: cappelloScript, [LINK_SPIDER]: linkSpiderScript }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) d.newCard(makeCard(KOJIKOCY, DECK, i, 1));
      d.newCard(makeCard(CLOWN_BIANCAVISO, DECK, 0, 0));
      d.newCard(makeCard(KOJIKOCY, MZONE, 0, 0)); // material for Link Spider
      d.newCard(makeCard(KOJIKOCY, HAND, 0, 0)); // target for Link Spider's effect
      d.newCard(makeCard(LINK_SPIDER, EXTRA, 0, 0));
      d.newCard(makeCard(CAPPELLO, HAND, 1, 0));
      d.startDuel({ rule: 5 });

      let step = 0;
      let spiderOfferedAfterLock = false;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        const m = msg as unknown as IdleMsg;
        if (step === 0) {
          step++;
          const cap = m.activatableCards.find((c) => c.code === CAPPELLO);
          return cap ? m.prepareResponse(IDLE.ACTIVATE, cap) : undefined;
        }
        if (step === 1) {
          step++;
          const cap = m.activatableCards.find((c) => c.code === CAPPELLO);
          return cap ? m.prepareResponse(IDLE.ACTIVATE, cap) : undefined;
        }
        if (step === 2) {
          step++;
          const sp = m.spSummonableCards.find((c) => c.code === LINK_SPIDER);
          return sp ? m.prepareResponse(IDLE.SPSUMMON, sp) : undefined;
        }
        spiderOfferedAfterLock = m.activatableCards.some((c) => c.code === LINK_SPIDER);
        return undefined;
      };
      for (const _ of d.advance(
        CombinedAdvancor(
          idle,
          SelectCardAdvancor({ code: CLOWN_BIANCAVISO }, { code: KOJIKOCY }),
          fallback,
          SummonPlaceAdvancor(),
          NoEffectAdvancor(),
        ),
      ));
      assert.equal(has(d, MZONE, LINK_SPIDER, 0), true, "Link Spider should be Link Summoned");
      assert.equal(spiderOfferedAfterLock, false, "Cappello lock must block Link Spider (Special Summoned from Extra Deck)");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);
});

test("Clown Crew Cappello e3 mode 2 respects Extra Deck zones at activation and resolution", () => {
  const script = mustWrite(readCard(CAPPELLO));

  // Case 1: EMZ occupied by non-Link Stardust Dragon, MMZ free, Deck has no Clown Crew, Extra Deck has Link-2 Dristy.
  // When Cappello is Tributed, Cappello itself goes face-up to Extra Deck so Mode 1 is legal,
  // but Mode 2 must NOT be offered (Dristy needs an EMZ or Linked MMZ), so e3 resolves Mode 1 directly without asking for a mode!
  scriptErrors = [];
  withScripts({ [CAPPELLO]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      d.newCard(makeCard(STARDUST_DRAGON, MZONE, 5, 0)); // occupies EMZ, non-Link
      d.newCard(makeCard(CAPPELLO, MZONE, 1, 0)); // will be Tributed for Summoned Skull
      d.newCard(makeCard(SUMMONED_SKULL, HAND, 0, 0));
      d.newCard(makeCard(CLOWN_DRISTY, EXTRA, 0, 0)); // Link-2 in Extra Deck
      d.startDuel({ rule: 5 });

      let step = 0;
      let optionCount = 0;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        if (step++ > 0) return undefined;
        const m = msg as unknown as IdleMsg;
        const skull = m.summonableCards.find((c) => c.code === SUMMONED_SKULL);
        return skull ? m.prepareResponse(IDLE.SUMMON, skull) : undefined;
      };
      const watchOptions: Advancor = (msg) => {
        if ("options" in msg) optionCount = (msg as unknown as { options: unknown[] }).options.length;
        return undefined;
      };
      for (const _ of d.advance(
        CombinedAdvancor(
          idle,
          yesTo(CAPPELLO),
          watchOptions,
          SelectCardAdvancor({ code: CAPPELLO }),
          fallback,
          SummonPlaceAdvancor(),
          NoEffectAdvancor(),
        ),
      ));
      assert.equal(has(d, MZONE, SUMMONED_SKULL, 0), true, "Summoned Skull should be Tribute Summoned");
      assert.equal(optionCount, 1, "Only Mode 1 should be offered when Extra Deck Link has no valid zone");
      assert.equal(has(d, DECK, CAPPELLO, 0), true, "Mode 1 should shuffle Cappello into Deck");
      assert.equal(has(d, EXTRA, CLOWN_DRISTY, 0), true, "Dristy must remain in Extra Deck");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);

  // Case 2: Same board (EMZ occupied by non-Link Stardust Dragon, MMZ free), BOTH Dristy (Extra) and Biancaviso (Deck).
  // Cappello e3 mode 2 IS offered, and at resolution SelectMatchingCard must NOT offer Dristy (only Biancaviso)!
  scriptErrors = [];
  withScripts({ [CAPPELLO]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) d.newCard(makeCard(KOJIKOCY, DECK, i, 1));
      d.newCard(makeCard(CLOWN_BIANCAVISO, DECK, 0, 0));
      d.newCard(makeCard(STARDUST_DRAGON, MZONE, 5, 0)); // occupies EMZ, non-Link
      d.newCard(makeCard(CAPPELLO, MZONE, 1, 0));
      d.newCard(makeCard(SUMMONED_SKULL, HAND, 0, 0));
      d.newCard(makeCard(CLOWN_DRISTY, EXTRA, 0, 0));
      d.startDuel({ rule: 5 });

      let step = 0;
      let offeredCodes: number[] = [];
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        if (step++ > 0) return undefined;
        const m = msg as unknown as IdleMsg;
        const skull = m.summonableCards.find((c) => c.code === SUMMONED_SKULL);
        return skull ? m.prepareResponse(IDLE.SUMMON, skull) : undefined;
      };
      const inspectSelect: Advancor = (msg) => {
        const m = msg as unknown as {
          cards?: Array<{ code: number }>;
          options?: Array<number>;
          prepareResponse(x: unknown): Uint8Array;
        };
        if ("options" in msg && m.options?.length) {
          return m.prepareResponse(m.options[m.options.length - 1]);
        }
        if ("cards" in msg && m.cards?.some((c) => c.code === CLOWN_BIANCAVISO || c.code === CLOWN_DRISTY)) {
          offeredCodes = m.cards.map((c) => c.code);
        }
        return undefined;
      };
      for (const _ of d.advance(
        CombinedAdvancor(
          idle,
          yesTo(CAPPELLO),
          inspectSelect,
          SelectCardAdvancor({ code: CAPPELLO }, { code: CLOWN_BIANCAVISO }),
          fallback,
          SummonPlaceAdvancor(),
          NoEffectAdvancor(),
        ),
      ));
      assert.deepEqual(offeredCodes, [CLOWN_BIANCAVISO], "e3 mode 2 must only offer Deck monster when Extra Deck Link has no zone");
      assert.equal(has(d, MZONE, CLOWN_BIANCAVISO, 0), true, "Biancaviso should be Special Summoned");
      assert.equal(has(d, MZONE, CLOWN_DRISTY, 0), false, "Dristy must not be Special Summoned");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);
});

test("Aleister the Reminiscent e1 (targeted + self Special Summon) is blocked with 5 MMZ monsters and resolves when free", () => {
  const script = mustWrite(readCard(ALEISTER_REMINISCENT));

  scriptErrors = [];
  withScripts({ [ALEISTER_REMINISCENT]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      d.newCard(makeCard(DARK_MAGICIAN, MZONE, 0, 0));
      for (let i = 1; i < 5; i++) d.newCard(makeCard(KOJIKOCY, MZONE, i, 0));
      d.newCard(makeCard(ALEISTER_REMINISCENT, HAND, 0, 0));
      d.startDuel({ rule: 5 });

      let offered = false;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        offered = (msg as unknown as IdleMsg).activatableCards.some((c) => c.code === ALEISTER_REMINISCENT);
        return undefined;
      };
      for (const _ of d.advance(CombinedAdvancor(idle, fallback, NoEffectAdvancor())));
      assert.equal(offered, false, "Aleister e1 must not be offered with 5 MMZ monsters");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);

  scriptErrors = [];
  withScripts({ [ALEISTER_REMINISCENT]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      d.newCard(makeCard(DARK_MAGICIAN, MZONE, 0, 0));
      d.newCard(makeCard(ALEISTER_REMINISCENT, HAND, 0, 0));
      d.startDuel({ rule: 5 });

      let step = 0;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        if (step++ > 0) return undefined;
        const m = msg as unknown as IdleMsg;
        const aleister = m.activatableCards.find((c) => c.code === ALEISTER_REMINISCENT);
        return aleister ? m.prepareResponse(IDLE.ACTIVATE, aleister) : undefined;
      };
      for (const _ of d.advance(
        CombinedAdvancor(idle, SelectCardAdvancor({ code: DARK_MAGICIAN }), fallback, SummonPlaceAdvancor(), NoEffectAdvancor()),
      ));
      assert.equal(has(d, MZONE, ALEISTER_REMINISCENT, 0), true, "Aleister should be Special Summoned");
      const dm = d.queryFieldCard({ player: 0, location: MZONE, queryFlag: 0xffffff }).cards?.find((c) => c?.code === DARK_MAGICIAN);
      assert.equal(dm?.attack, 3500, "Dark Magician should gain 1000 ATK");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);
});

test("Crimson Dragon e2 checks Extra Deck candidate and freed EMZ at activation and resolution", () => {
  const script = mustWrite(readCard(CRIMSON_DRAGON));

  // Case 1: Crimson Dragon in EMZ, 5 MMZ occupied including Lv 8 Stardust Dragon, NO Lv 8 Dragon Synchro in Extra Deck -> NOT offered
  scriptErrors = [];
  withScripts({ [CRIMSON_DRAGON]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      d.newCard(makeCard(CRIMSON_DRAGON, MZONE, 5, 0));
      d.newCard(makeCard(STARDUST_DRAGON, MZONE, 0, 0));
      for (let i = 1; i < 5; i++) d.newCard(makeCard(KOJIKOCY, MZONE, i, 0));
      d.startDuel({ rule: 5 });

      let offered = false;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        offered = (msg as unknown as IdleMsg).activatableCards.some((c) => c.code === CRIMSON_DRAGON);
        return undefined;
      };
      for (const _ of d.advance(CombinedAdvancor(idle, fallback, NoEffectAdvancor())));
      assert.equal(offered, false, "Crimson Dragon e2 must not be offered without a matching Extra Deck Synchro");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);

  // Case 2: Same board WITH Scarlight Red Dragon Archfiend (Lv 8 Dragon Synchro) in Extra Deck:
  // Returning Crimson Dragon frees the EMZ (GetLocationCountFromEx(tp,tp,e:GetHandler(),c)>0), so e2 IS offered and summons Scarlight!
  scriptErrors = [];
  withScripts({ [CRIMSON_DRAGON]: script }, () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const p of [0, 1]) d.setPlayerInfo({ player: p, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 5; i++) for (const p of [0, 1]) d.newCard(makeCard(KOJIKOCY, DECK, i, p));
      d.newCard(makeCard(CRIMSON_DRAGON, MZONE, 5, 0));
      d.newCard(makeCard(STARDUST_DRAGON, MZONE, 0, 0));
      for (let i = 1; i < 5; i++) d.newCard(makeCard(KOJIKOCY, MZONE, i, 0));
      d.newCard(makeCard(SCARLIGHT_RDA, EXTRA, 0, 0));
      d.startDuel({ rule: 5 });

      let step = 0;
      const idle: Advancor = (msg) => {
        if (!("spSummonableCards" in msg)) return undefined;
        if (step++ > 0) return undefined;
        const m = msg as unknown as IdleMsg;
        const cd = m.activatableCards.find((c) => c.code === CRIMSON_DRAGON);
        return cd ? m.prepareResponse(IDLE.ACTIVATE, cd) : undefined;
      };
      for (const _ of d.advance(
        CombinedAdvancor(
          idle,
          SelectCardAdvancor({ code: STARDUST_DRAGON }, { code: SCARLIGHT_RDA }),
          fallback,
          SummonPlaceAdvancor(),
          NoEffectAdvancor(),
        ),
      ));
      assert.equal(has(d, EXTRA, CRIMSON_DRAGON, 0), true, "Crimson Dragon should return to Extra Deck");
      assert.equal(has(d, MZONE, SCARLIGHT_RDA, 0), true, "Scarlight should be Special Summoned into the freed EMZ");
    } finally {
      d.endDuel();
    }
  });
  assert.deepEqual(scriptErrors, []);
});
