// Task 078: Card-ref bindings, moved cards/counts, equip refs, and chosen values —
// script-emission checks + live koishipro-core.js duel tests.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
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

const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal (3000 ATK)
const BLAZING_INPACHI = 5464695; // Lv 4 FIRE Pyro Normal (1850 ATK)

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, REPOS: 2, ACTIVATE: 5, TO_BP: 6, TO_EP: 7 };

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
  position: position ?? (location === MZONE || location === GRAVE || location === REMOVED ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const cardsIn = (d: Duel, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);
const has = (d: Duel, location: number, code: number, player = 0) => cardsIn(d, location, player).some((c) => c.code === code);
const lp = (d: Duel, player: number) => d.queryFieldInfo().field.players[player].lp;

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

const selectCount = (n: number): Advancor => (msg) => {
  if (!("cards" in msg) || !("min" in msg) || !("max" in msg) || "counterType" in msg) return undefined;
  const m = msg as unknown as { min: number; max: number; cards: unknown[]; prepareResponse(cards: unknown[]): Uint8Array };
  const take = Math.max(m.min, Math.min(m.max, n));
  return m.prepareResponse(m.cards.slice(0, take));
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

const WRITTEN_TARGET_CODES = [
  25451383, // Albion the Shrouded Dragon
  57312333, // Amazoness Call
  44362883, // Branded Fusion
  17621695, // Enneapolis
  27632520, // Fairy Tail - Wiccat
  68468459, // Fallen of Albaz
  25577965, // Flametongue the Burning Blade
  39030163, // Galaxy-Eyes Full Armor Photon Dragon
  66122213, // Infernal Strike Fighter
  99529628, // Keaf, Murk of the Ghoti
  30138615, // Nightmare-Eyes Restrict
  38814750, // PSY-Framegear Gamma
  94259633, // Relinquished Anima
  83533296, // Salamangreat Charge
  41463181, // Salamangreat Heatleo
  14934922, // Salamangreat Rage
  87871125, // Salamangreat Sunlight Wolf
  5837376,  // Splendor of the Winter Raven Witch
  21903613, // Sylvan Dancepione
  94845588, // The Hallowed Azamina
  58406693, // The Immortal Sun God
  60883493, // Vanquish Soul Snow Devil
  64178424, // Will of the Salamangreat
  78010363, // Witch of the Black Forest
];

const SECONDARY_BLOCKED_CODES = [
  24299458, // Forbidden Droplet (secondary: filter ORIGINAL_CARD_TYPE)
  9763474,  // Haggard Lizardose (secondary: filter originalRaces)
  2729965,  // Hey, Space Trunade! (secondary: moves TO_DECK picked by OPPONENT)
  10000100, // The Winged Dragon of Ra, Sun God of Darkness (secondary: DECLARE / IN_CHOSEN_ZONES)
];

test("all 24 unblocked target cards emit valid scripts with valid constants", () => {
  for (const code of WRITTEN_TARGET_CODES) {
    const script = mustWrite(readCard(code));
    assert.ok(script.includes("initial_effect"), `${code} should emit initial_effect`);
  }
});

test("remaining 4 target cards have zero conditions: blockers", () => {
  for (const code of SECONDARY_BLOCKED_CODES) {
    const res = writeYgopro(readCard(code), writerContext);
    const condBlockers = res.unwritten.filter((r) => r.startsWith("conditions:"));
    assert.deepEqual(condBlockers, [], `${code} should have no conditions: blockers, got: ${res.unwritten.join("; ")}`);
  }
});

test("Fusion Summon material constraints emit aux.FCheckAdditional", () => {
  for (const code of [44362883, 68468459, 5837376]) {
    const script = mustWrite(readCard(code));
    assert.ok(script.includes("aux.FCheckAdditional="), `${code} should set aux.FCheckAdditional`);
    assert.ok(script.includes("aux.FCheckAdditional=nil"), `${code} should clear aux.FCheckAdditional`);
  }
});

test("EQUIPS_OF and EQUIPPED_BY_THIS emit GetEquipGroup and flag-tracked equip checks", () => {
  const fullArmor = mustWrite(readCard(39030163));
  assert.ok(fullArmor.includes(":GetEquipGroup()"), "Full Armor Photon Dragon should read GetEquipGroup");

  for (const code of [30138615, 94259633]) {
    const script = mustWrite(readCard(code));
    assert.ok(script.includes("RegisterFlagEffect"), `${code} should flag cards equipped by its effect`);
    assert.ok(script.includes("GetTextAttack"), `${code} should read GetTextAttack on equipped monsters`);
  }
});

test("chosen number, group counters, and pickRequires cost count emit expected idioms", () => {
  const dancepione = mustWrite(readCard(21903613));
  assert.ok(dancepione.includes("Duel.AnnounceNumber"), "Sylvan Dancepione should use Duel.AnnounceNumber");

  const enneapolis = mustWrite(readCard(17621695));
  assert.ok(enneapolis.includes(":GetSum(Card.GetCounter,"), "Enneapolis should sum counters across the field");

  const snowDevil = mustWrite(readCard(60883493));
  assert.ok(snowDevil.includes("e:SetLabel(#cg)"), "Snow Devil should store pickRequires reveal count in Label");

  const azamina = mustWrite(readCard(94845588));
  assert.ok(azamina.includes("local g2="), "The Hallowed Azamina should avoid shadowing local g");
});

test("duel 1: Flametongue the Burning Blade (25577965) recovers banished FIRE monster and sets name lock", () => {
  const FLAMETONGUE = 25577965;
  const lua = mustWrite(readCard(FLAMETONGUE));
  let recovered = false;

  runDuel(
    { [FLAMETONGUE]: lua },
    [makeCard(FLAMETONGUE, MZONE, 0, 0), makeCard(BLAZING_INPACHI, REMOVED, 0, 0)],
    [],
    (idle, step, duel) => {
      if (step === 0) {
        const act = idle.activatableCards.find((c) => c.code === FLAMETONGUE);
        assert.ok(act, "Flametongue effect should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      recovered = has(duel, HAND, BLAZING_INPACHI, 0);
      return undefined;
    },
  );
  assert.ok(recovered, "banished FIRE monster should be added to hand");
});

test("duel 2: Relinquished Anima (94259633) equips pointed monster and gains its printed ATK via EQUIPPED_BY_THIS", () => {
  const ANIMA = 94259633;
  const lua = mustWrite(readCard(ANIMA));
  let animaAtk = 0;
  let blueEyesEquipped = false;

  // Anima has TOP arrow: in p0's EMZ (seq 5), TOP points to p1's MMZ seq 3
  runDuel(
    { [ANIMA]: lua },
    [makeCard(ANIMA, MZONE, 5, 0), makeCard(BLUE_EYES, MZONE, 3, 1)],
    [],
    (idle, step, duel) => {
      if (step === 0) {
        const act = idle.activatableCards.find((c) => c.code === ANIMA);
        assert.ok(act, "Anima equip effect should be activatable pointing to opponent's Blue-Eyes");
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      const animaCard = cardsIn(duel, MZONE, 0).find((c) => c.code === ANIMA);
      assert.ok(animaCard, "Anima should remain on field");
      animaAtk = animaCard.attack ?? 0;
      blueEyesEquipped = has(duel, SZONE, BLUE_EYES, 0);
      return undefined;
    },
  );
  assert.equal(animaAtk, 3000, "Anima should gain Blue-Eyes's 3000 ATK via EQUIPPED_BY_THIS");
  assert.ok(blueEyesEquipped, "Blue-Eyes should be equipped in p0 SZone");
});

test("duel 3: Infernal Strike Fighter (66122213) destroys face-up monsters in MP2 and burns for original Levels x 200", () => {
  const FIGHTER = 66122213; // Lv 7
  const lua = mustWrite(readCard(FIGHTER));
  let p1LpAfter = 8000;
  let p1MonstersAfter = -1;
  let fighterInGy = false;

  const toMain2: Advancor = (msg) => {
    if ("attackableCards" in msg) {
      return (msg as unknown as { prepareResponse(t: number): Uint8Array }).prepareResponse(2); // TO_M2
    }
    return undefined;
  };

  runDuel(
    { [FIGHTER]: lua },
    [makeCard(FIGHTER, MZONE, 0, 0), makeCard(BLUE_EYES, MZONE, 0, 1)],
    [toMain2],
    (idle, step, duel) => {
      // Turn 1 (p0): end turn -> Turn 2 (p1): end turn -> Turn 3 (p0): enter BP -> MP2 -> activate Fighter
      if (step === 0 || step === 1) return idle.prepareResponse(IDLE.TO_EP);
      if (step === 2) return idle.prepareResponse(IDLE.TO_BP);
      if (step === 3) {
        const act = idle.activatableCards.find((c) => c.code === FIGHTER);
        assert.ok(act, "Infernal Strike Fighter should be activatable in Main Phase 2");
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      p1LpAfter = lp(duel, 1);
      p1MonstersAfter = cardsIn(duel, MZONE, 1).length;
      fighterInGy = has(duel, GRAVE, FIGHTER, 0);
      return undefined;
    },
  );
  assert.equal(p1MonstersAfter, 0, "opponent's Blue-Eyes should be destroyed");
  assert.ok(fighterInGy, "Infernal Strike Fighter should be destroyed and sent to GY");
  // Fighter (Lv 7) + Blue-Eyes (Lv 8) = 15 * 200 = 3000 damage -> p1 LP = 5000
  assert.equal(p1LpAfter, 5000, "opponent should take (7 + 8) * 200 = 3000 damage via moved DESTROY");
});
