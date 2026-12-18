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
import { explainCard } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";
import { buildCard } from "../src/pipeline.js";

const library = await openLibrary();

const TARGET_CODES = [
  37675907, 5059914, 70612015, 90139089, 80565021, 34541940, 44654994, 73391962, 84815190, 59921227,
  40366667, 97045737, 64491754, 54020393, 19504025, 80015408, 28373620, 23656668, 55990317, 14965712,
  54757758, 12744567, 25661743, 78432667, 60303245, 11962031, 89851827, 98462037, 8491308, 90673288,
  49415281, 55591586, 83107873, 7428507, 14883228, 29479265, 31531914, 26236560, 53624265, 31588572,
  70636044, 81839663, 71384012, 5614808, 6958567,
];

const EXPECTED_MATCHES = new Set([59921227, 54020393]);
const EXPECTED_EXPLAINED = new Set([
  5059914, 70612015, 90139089, 80565021, 44654994, 73391962, 84815190, 40366667, 97045737, 64491754,
  28373620, 25661743, 78432667, 60303245, 11962031, 8491308, 55591586, 14883228, 31531914, 26236560,
  53624265, 71384012, 5614808,
]);

function mustBuild(code: number) {
  const b = buildCard(library, code, { check: true });
  assert.ok(b.ygopro, `${b.name} (${code}) expected written script`);
  assert.ok(b.check, `${b.name} (${code}) expected check result`);
  assert.notEqual(b.check.status, "ENGINE_ERROR", `${b.name} (${code}): ${b.check.differences.join("; ")}`);
  explainCard(library, b.check, b.rml?.ruled, (rulings) => buildCard(library, code, { check: true, rulings }).check);
  return b;
}

test("all 45 target cards load with 0 ENGINE_ERRORs, aligned bridge tags, and expected MATCHES/EXPLAINED status", () => {
  for (const code of TARGET_CODES) {
    const b = mustBuild(code);
    assert.equal(b.check!.bridge?.aligned, true, `${b.name} (${code}): bridge side-table misaligned`);
    if (EXPECTED_MATCHES.has(code)) {
      assert.equal(b.check!.status, "MATCHES", `${b.name} (${code}): ${b.check!.differences.join("; ")}`);
    } else if (EXPECTED_EXPLAINED.has(code)) {
      assert.equal(b.check!.status, "EXPLAINED", `${b.name} (${code}): ${b.check!.differences.join("; ")}`);
    }
  }
});

test("writer fixes emit expected property flags and helpers", () => {
  const alternator = mustBuild(59921227).ygopro!;
  assert.match(alternator, /SetProperty\(EFFECT_FLAG_DAMAGE_STEP\)/);
  assert.match(alternator, /SetCondition\(aux\.dscon\)/);

  const welcomeHome = mustBuild(64491754).ygopro!;
  assert.match(welcomeHome, /SetProperty\(EFFECT_FLAG_SET_AVAILABLE\)/);

  const release = mustBuild(54020393).ygopro!;
  assert.match(release, /SetProperty\(EFFECT_FLAG_LIMIT_ZONE\)/);
  assert.match(release, /SetValue\(s\.zones\)/);
});

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const PZONE = 0x200;
const GRAVE = 0x10;

const POS_FACEUP_ATTACK = 0x1;
const POS_FACEUP_DEFENSE = 0x4;
const POS_FACEDOWN_DEFENSE = 0x8;

const IDLE = { SUMMON: 0, SPSUMMON: 1, POSCHANGE: 2, MSET: 3, SSET: 4, ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, MAIN2: 2, END: 3 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
  effectDescription?: number;
}
interface IdleMsg {
  player: number;
  activatableCards: IdleCard[];
  toBattlePhase: boolean;
  toEndPhase: boolean;
  prepareResponse(type: number, card?: IdleCard): Uint8Array;
}
interface BattleMsg {
  player: number;
  activatableCards: IdleCard[];
  attackableCards: IdleCard[];
  toMainPhase2: boolean;
  toEndPhase: boolean;
  prepareResponse(type: number, card?: IdleCard): Uint8Array;
}

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const fieldCards = (d: ReturnType<typeof library.wrapper.createDuel>, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0x3ffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
  onBattle?: (battle: BattleMsg, step: number) => Uint8Array | undefined,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 10; i++) {
        d.newCard({ ...makeCard(15013468, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(15013468, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idleStep = 0;
      let battleStep = 0;
      const mainAdv: Advancor = (msg) => {
        if ("spSummonableCards" in msg) return onIdle(msg as unknown as IdleMsg, idleStep++);
        if ("attackableCards" in msg) {
          if (onBattle) return onBattle(msg as unknown as BattleMsg, battleStep++);
          return (msg as unknown as BattleMsg).prepareResponse(BATTLE.END);
        }
        return undefined;
      };
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("positions" in msg) {
          const m = msg as unknown as { positions: number[]; prepareResponse(pos: number): Uint8Array };
          return m.prepareResponse(m.positions[0]);
        }
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        return undefined;
      };
      const advancor = CombinedAdvancor(mainAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      let steps = 0;
      for (const _ of d.advance(advancor)) {
        if (++steps > 200) break;
      }
      return {
        duel: d,
        mzone0: fieldCards(d, MZONE, 0),
        mzone1: fieldCards(d, MZONE, 1),
        szone0: fieldCards(d, SZONE, 0),
        szone1: fieldCards(d, SZONE, 1),
        grave0: fieldCards(d, GRAVE, 0),
        grave1: fieldCards(d, GRAVE, 1),
      };
    } finally {
      d.endDuel();
    }
  };
  scriptErrors = [];
  let fn = exec;
  for (const [code, script] of Object.entries(scripts)) {
    const prev = fn;
    fn = () => library.withScript(Number(code), script, prev);
  }
  const out = fn();
  assert.deepEqual(scriptErrors, [], `ScriptErrors: ${scriptErrors.join("; ")}`);
  return out;
}

test("duel 1: Blitzclique Alternator activates in the Damage Step before damage calculation and wins the battle", () => {
  const alternator = mustBuild(59921227).ygopro!;
  let offeredInDamageStep = false;
  let chainPromptsAfterAttack = 0;
  let attacked = false;

  // Player 0 has Thunder Dragonduo (2800 ATK, Thunder -> -300 ATK to opponent) and Set Alternator.
  // Player 1 has Blue-Eyes White Dragon (3000 ATK) which attacks Thunder Dragonduo on Turn 2.
  const chainAdv: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: IdleCard[];
        prepareResponse(opt?: IdleCard | null): Uint8Array;
      };
      const alt = at(m.chains, 59921227);
      if (attacked && alt && !offeredInDamageStep) {
        chainPromptsAfterAttack++;
        // Prompt 1 is Battle Step (attack declaration); prompt 2 is Damage Step.
        if (chainPromptsAfterAttack >= 2) {
          offeredInDamageStep = true;
          return m.prepareResponse(alt);
        }
      }
      return m.prepareResponse(null);
    }
    return undefined;
  };

  const out = runDuel(
    { 59921227: alternator },
    [
      makeCard(55591586, MZONE, 0, 0, POS_FACEUP_ATTACK), // Thunder Dragonduo (2800 ATK, Thunder)
      makeCard(59921227, SZONE, 0, 0, POS_FACEDOWN_DEFENSE), // Blitzclique Alternator (Set)
      makeCard(89631139, MZONE, 0, 1, POS_FACEUP_ATTACK), // Blue-Eyes White Dragon (3000 ATK)
    ],
    [chainAdv, SelectCardAdvancor({ code: 55591586 })],
    (idle, step) => {
      if (step === 0) return idle.prepareResponse(IDLE.END);
      if (step === 1) return idle.prepareResponse(IDLE.BATTLE);
      return undefined;
    },
    (battle) => {
      if (!attacked && battle.player === 1 && battle.attackableCards.length) {
        attacked = true;
        return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
      }
      return battle.prepareResponse(BATTLE.END);
    },
  );

  assert.equal(offeredInDamageStep, true, "Blitzclique Alternator should be offered in the Damage Step");
  assert.ok(out.grave1.some((c) => c.code === 89631139), "Blue-Eyes (3000 -> 2700) should be destroyed by Thunder Dragonduo (2800)");
  assert.equal(out.mzone0.length, 1, "Thunder Dragonduo should survive");
});

test("duel 2: Elfnotes: Welcome Home protects a face-down monster in the center MMZ from Raigeki (SET_AVAILABLE)", () => {
  const welcomeHome = mustBuild(64491754).ygopro!;
  let activated = false;

  const out = runDuel(
    { 64491754: welcomeHome },
    [
      makeCard(64491754, SZONE, 0, 0, POS_FACEUP_ATTACK), // Elfnotes: Welcome Home (face-up)
      makeCard(15013468, MZONE, 2, 0, POS_FACEDOWN_DEFENSE), // Face-down monster in center MMZ (seq 2)
      makeCard(15013468, MZONE, 0, 0, POS_FACEDOWN_DEFENSE), // Face-down monster in left MMZ (seq 0)
      makeCard(12580477, HAND, 0, 1, POS_FACEUP_ATTACK), // Raigeki in opponent's hand
    ],
    [],
    (idle) => {
      if (idle.player === 0) return idle.prepareResponse(IDLE.END);
      const raigeki = at(idle.activatableCards, 12580477);
      if (!activated && raigeki) {
        activated = true;
        return idle.prepareResponse(IDLE.ACTIVATE, raigeki);
      }
      return idle.prepareResponse(IDLE.END);
    },
  );

  assert.equal(activated, true, "Raigeki should activate");
  assert.equal(out.mzone0.length, 1, "Only the center MMZ face-down monster should survive Raigeki");
  assert.equal(out.mzone0[0].sequence, 2, "The surviving face-down monster must be in sequence 2");
  assert.equal(out.grave0.length, 1, "The non-center face-down monster should be destroyed");
});

test("duel 3: Enneacraft Release enforces LIMIT_ZONE when 1 Pendulum Zone is occupied and places into the open Pendulum Zone", () => {
  const release = mustBuild(54020393).ygopro!;
  let activated = false;

  const out = runDuel(
    { 54020393: release },
    [
      makeCard(54020393, HAND, 0, 0, POS_FACEUP_ATTACK), // Enneacraft Release in hand
      makeCard(82359538, SZONE, 0, 0, POS_FACEUP_ATTACK), // Left Pendulum Zone occupied (seq 0)
      makeCard(28454232, DECK, 0, 0, POS_FACEDOWN_DEFENSE), // Enneacraft - Asta.PIXEA in Deck
    ],
    [SelectCardAdvancor({ code: 28454232 })],
    (idle) => {
      const rel = at(idle.activatableCards, 54020393);
      if (!activated && rel) {
        activated = true;
        return idle.prepareResponse(IDLE.ACTIVATE, rel);
      }
      return idle.prepareResponse(IDLE.END);
    },
  );

  assert.equal(activated, true, "Enneacraft Release should activate");
  assert.ok(
    out.szone0.some((c) => c.code === 28454232 && (c.sequence === 0 || c.sequence === 4)),
    "Enneacraft - Asta.PIXEA should be placed in the open Pendulum Zone",
  );
});

test("duel 4: Typhoon activates from hand (TRAP_ACT_IN_HAND with CANNOT_DISABLE+UNCOPYABLE)", () => {
  const typhoon = mustBuild(14883228).ygopro!;
  let activated = false;

  const out = runDuel(
    { 14883228: typhoon },
    [
      makeCard(14883228, HAND, 0, 0, POS_FACEUP_ATTACK), // Typhoon in hand
      makeCard(59921227, SZONE, 0, 1, POS_FACEUP_ATTACK), // Opponent face-up Trap 1
      makeCard(64491754, SZONE, 1, 1, POS_FACEUP_ATTACK), // Opponent face-up Spell 2
    ],
    [SelectCardAdvancor({ code: 59921227 })],
    (idle) => {
      const typ = at(idle.activatableCards, 14883228);
      if (!activated && typ) {
        activated = true;
        return idle.prepareResponse(IDLE.ACTIVATE, typ);
      }
      return idle.prepareResponse(IDLE.END);
    },
  );

  assert.equal(activated, true, "Typhoon should activate directly from hand");
  assert.equal(out.grave1.length, 1, "Typhoon should destroy 1 face-up Spell/Trap");
});
